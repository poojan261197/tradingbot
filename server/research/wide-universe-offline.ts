import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { crc32, inflateRawSync } from "node:zlib";
import { WideUniverseArchive } from "./wide-universe-archive";
import {
  authorizeMember, extractCikFromName, readZipCentralDirectory,
  type IntervalEntry, type ZipDirectoryEntry,
} from "./wide-universe-gate";

export const REQUIRED_RESERVED_CIKS = 48;
const MAX_ARCHIVE_BYTES = 32 * 1024 * 1024;
const MAX_MEMBER_BYTES = 1024 * 1024;

interface OfflineBuildOptions {
  storeDir: string;
  allowlist: Map<string, IntervalEntry>;
  // Expected SHA-256 from the verified preflight, over JSON rows [CIK, start, end] sorted by CIK.
  expectedAllowlistSha256: string;
  priorDevelopmentCiks: ReadonlySet<string>;
  // Preflight SHA-256 over JSON rows [CIK, issuer partition] sorted by CIK.
  expectedPartitionSha256: string;
  reservedCiks: Set<string>;
  // Identity-only fixture index. Each interval must come from verified
  // source metadata, independently of the allowlist.
  verifiedMembers: ReadonlyMap<string, IntervalEntry & { archiveSha256: string }>;
  fetchFn?: (url: string) => Promise<Uint8Array>;
}

interface FixtureRow {
  date: string;
  value: string;
}

function digest(bytes: Uint8Array | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function decodeRows(bytes: Uint8Array, interval: IntervalEntry): FixtureRow[] {
  const rows: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  if (!Array.isArray(rows) || rows.length === 0) throw new Error("invalid fixture rows");
  return rows.map((row: FixtureRow) => {
    if (!row || typeof row.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)
      || new Date(row.date).toISOString().slice(0, 10) !== row.date
      || row.date < interval.start || row.date > interval.end
      || typeof row.value !== "string" || !/^-?\d+(?:\.\d+)?$/.test(row.value)) {
      throw new Error("invalid fixture row");
    }
    return { date: row.date, value: row.value };
  });
}

type IssuerPartition = "development" | "issuer-holdout";
const TIME_PARTITIONS = ["through-2025", "2026"] as const;

function issuerPartition(cik: string, priorDevelopment: ReadonlySet<string>): IssuerPartition {
  if (priorDevelopment.has(cik)) return "development";
  const split = createHash("sha256").update("tradebot-wide-universe-issuer-holdout-v1|" + cik).digest();
  return split.readUInt32BE(0) < 858993459 ? "issuer-holdout" : "development";
}

function timePartition(date: string): typeof TIME_PARTITIONS[number] {
  if (date > "2026-11-30") throw new Error("outside frozen time partitions");
  return date < "2026-01-01" ? "through-2025" : "2026";
}

function partitionArtifact(rows: FixtureRow[], issuer: IssuerPartition, splitHash: string) {
  const grouped = new Map(TIME_PARTITIONS.map((time) => [time, [] as FixtureRow[]]));
  for (const row of rows) grouped.get(timePartition(row.date))!.push(row);

  const files = TIME_PARTITIONS.flatMap((time) => {
    const bucket = grouped.get(time)!;
    return bucket.length ? [{ time, count: bucket.length, bytes: Buffer.from(JSON.stringify(bucket)) }] : [];
  });
  const counts = files.map(({ time, count, bytes }) => ({ issuer, time, count, sha256: digest(bytes) }));
  return {
    files,
    rows: issuer === "development" ? grouped.get("through-2025")! : [],
    counts,
    hash: digest(JSON.stringify([splitHash, counts])),
    size: files.reduce((total, { bytes }) => total + bytes.length, 0),
  };
}

function readPartitionArtifact(path: string, issuer: IssuerPartition, interval: IntervalEntry, splitHash: string) {
  if (!lstatSync(path).isDirectory() || JSON.stringify(readdirSync(path)) !== JSON.stringify([issuer])) {
    throw new Error("unexpected issuer partition");
  }
  const issuerPath = join(path, issuer);
  if (!lstatSync(issuerPath).isDirectory()) throw new Error("invalid issuer partition");

  const rows: FixtureRow[] = [];
  let size = 0;
  for (const name of readdirSync(issuerPath)) {
    const time = TIME_PARTITIONS.find((partition) => name === partition + ".json");
    if (!time) throw new Error("unexpected time partition");
    const file = join(issuerPath, name);
    const stat = lstatSync(file);
    size += stat.size;
    if (!stat.isFile() || size > MAX_MEMBER_BYTES) throw new Error("invalid partition file");
    const bytes = readFileSync(file);
    if (bytes.length !== stat.size) throw new Error("changed partition file");
    const bucket = decodeRows(bytes, interval);
    if (bucket.some((row) => timePartition(row.date) !== time) || !bytes.equals(Buffer.from(JSON.stringify(bucket)))) {
      throw new Error("partition leakage");
    }
    rows.push(...bucket);
  }
  if (!rows.length) throw new Error("missing partitions");
  return partitionArtifact(rows, issuer, splitHash);
}

function writePartitionArtifact(path: string, issuer: IssuerPartition, files: ReturnType<typeof partitionArtifact>["files"]) {
  const staging = path + ".tmp";
  mkdirSync(staging);
  const issuerPath = join(staging, issuer);
  mkdirSync(issuerPath);
  for (const { time, bytes } of files) {
    writeFileSync(join(issuerPath, time + ".json"), bytes, { flag: "wx" });
  }
  renameSync(staging, path);
}

function inflateMember(zip: Uint8Array, entry: ZipDirectoryEntry): Uint8Array {
  const header = Buffer.from(zip.buffer, zip.byteOffset, zip.byteLength);
  const offset = entry.offset;
  if (offset + 30 > entry.directoryOffset || header.readUInt32LE(offset) !== 0x04034b50) {
    throw new Error("invalid local header");
  }
  const nameStart = offset + 30;
  const nameEnd = nameStart + header.readUInt16LE(offset + 26);
  const start = nameEnd + header.readUInt16LE(offset + 28);
  const end = start + entry.compressedSize;
  if (end > entry.directoryOffset || entry.uncompressedSize > MAX_MEMBER_BYTES
    || entry.flags !== header.readUInt16LE(offset + 6) || (entry.flags & ~0x800) !== 0
    || entry.method !== header.readUInt16LE(offset + 8)
    || entry.crc !== header.readUInt32LE(offset + 14)
    || entry.compressedSize !== header.readUInt32LE(offset + 18)
    || entry.uncompressedSize !== header.readUInt32LE(offset + 22)
    || !header.subarray(nameStart, nameEnd).equals(Buffer.from(entry.name))) {
    throw new Error("inconsistent local header");
  }
  const compressed = zip.subarray(start, end);
  if (entry.method !== 0 && entry.method !== 8) throw new Error("unsupported compression");
  const bytes = entry.method === 0 ? compressed : inflateRawSync(compressed, { maxOutputLength: MAX_MEMBER_BYTES });
  if (bytes.byteLength !== entry.uncompressedSize || crc32(bytes) !== entry.crc) {
    throw new Error("invalid member bytes");
  }
  return bytes;
}

function denied(reason: string) {
  return { decision: { allowed: false, reason }, payload: null };
}

/** Synthetic offline path. There is no default transport and it does not parse real SEC records. */
export async function processZipMemberOffline(memberName: string, options: OfflineBuildOptions) {
  const {
    storeDir, allowlist, expectedAllowlistSha256, priorDevelopmentCiks, expectedPartitionSha256,
    reservedCiks, fetchFn, verifiedMembers,
  } = options;
  // Require the whole reserved set before constructing the archive or accessing any payload.
  if (reservedCiks.size !== REQUIRED_RESERVED_CIKS || Array.from(reservedCiks).some((cik) => !/^\d{10}$/.test(cik))) {
    return denied("incomplete reserved identity preflight");
  }
  const allowlistRows = Array.from(allowlist.keys()).sort().map((cik) => {
    const { start, end } = allowlist.get(cik)!;
    return [cik, start, end];
  });
  if (digest(JSON.stringify(allowlistRows)) !== expectedAllowlistSha256) {
    return denied("allowlist digest mismatch");
  }

  if (!priorDevelopmentCiks || typeof priorDevelopmentCiks.has !== "function") {
    return denied("missing prior development register");
  }
  const split = new Map(allowlistRows.map(([cik]) => [cik, issuerPartition(cik, priorDevelopmentCiks)]));
  if (digest(JSON.stringify(Array.from(split.entries()))) !== expectedPartitionSha256) {
    return denied("partition digest mismatch");
  }
  if (allowlistRows.some(([cik]) => reservedCiks.has(cik))) {
    return denied("reserved CIK in build allowlist");
  }

  const source = verifiedMembers.get(memberName);
  const cik = extractCikFromName(memberName);
  const decision = authorizeMember({
    name: memberName, cik, parseable: cik !== null, intervalStart: source?.start, intervalEnd: source?.end,
  }, allowlist, reservedCiks);
  if (!decision.allowed) return { decision, payload: null };
  if (!source || !/^[a-f0-9]{64}$/.test(source.archiveSha256)) return denied("missing archive provenance");

  const issuer = split.get(cik!);
  if (!issuer) return denied("missing issuer partition");

  // Journal and artifact names never contain identifiers.
  const key = digest(JSON.stringify([memberName, source.archiveSha256, source.start, source.end]));
  const url = "offline://fixture/" + key;
  const artifactName = key + ".filtered";
  const artifactPath = join(storeDir, artifactName);
  try {
    const archive = new WideUniverseArchive(storeDir, fetchFn);
    if (archive.requiresReview().length) return denied("review required: durable state incomplete");
    const completed = archive.getAttempts().findLast((record) => record.url === url && record.status === "completed");
    if (completed) {
      if (completed.attemptPath !== artifactName || !completed.attemptSize
        || completed.attemptSize > MAX_MEMBER_BYTES) return denied("review required: invalid artifact metadata");
      const partitions = readPartitionArtifact(artifactPath, issuer, source, expectedPartitionSha256);
      if (partitions.size !== completed.attemptSize || partitions.hash !== completed.attemptHash) {
        return denied("review required: invalid partition digest");
      }
      return { decision, payload: partitions.rows, partitions: partitions.counts };
    }

    const zip = await archive.fetchArchive(url, key);
    if (zip.byteLength > MAX_ARCHIVE_BYTES || digest(zip) !== source.archiveSha256) {
      return denied("review required: archive provenance mismatch");
    }
    const directory = readZipCentralDirectory(zip);
    const entries = directory?.filter((entry) => entry.name === memberName);
    if (entries?.length !== 1) return denied("review required: malformed directory or ambiguous member");
    const rows = decodeRows(inflateMember(zip, entries[0]), source);
    const partitions = partitionArtifact(rows, issuer, expectedPartitionSha256);
    if (partitions.size > MAX_MEMBER_BYTES) return denied("review required: filtered member too large");
    writePartitionArtifact(artifactPath, issuer, partitions.files);
    archive.completeWithFiltered([], artifactName, partitions.hash, partitions.size);
    return { decision, payload: partitions.rows, partitions: partitions.counts };
  } catch {
    return denied("review required: offline artifact unavailable");
  }
}
