import { createHash } from "node:crypto";
import { readFileSync, renameSync, lstatSync, writeFileSync } from "node:fs";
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
  const { storeDir, allowlist, expectedAllowlistSha256, reservedCiks, fetchFn, verifiedMembers } = options;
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

  const source = verifiedMembers.get(memberName);
  const cik = extractCikFromName(memberName);
  const decision = authorizeMember({
    name: memberName, cik, parseable: cik !== null, intervalStart: source?.start, intervalEnd: source?.end,
  }, allowlist, reservedCiks);
  if (!decision.allowed) return { decision, payload: null };
  if (!source || !/^[a-f0-9]{64}$/.test(source.archiveSha256)) return denied("missing archive provenance");

  // Journal and artifact names never contain identifiers.
  const key = digest(JSON.stringify([memberName, source.archiveSha256, source.start, source.end]));
  const url = "offline://fixture/" + key;
  const artifactName = key + ".filtered.json";
  const artifactPath = join(storeDir, artifactName);
  try {
    const archive = new WideUniverseArchive(storeDir, fetchFn);
    if (archive.requiresReview().length) return denied("review required: durable state incomplete");
    const completed = archive.getAttempts().findLast((record) => record.url === url && record.status === "completed");
    if (completed) {
      if (completed.attemptPath !== artifactName || !completed.attemptSize
        || completed.attemptSize > MAX_MEMBER_BYTES) return denied("review required: invalid artifact metadata");
      const stat = lstatSync(artifactPath);
      if (!stat.isFile() || stat.size !== completed.attemptSize) {
        return denied("review required: invalid filtered artifact");
      }
      const bytes = readFileSync(artifactPath);
      if (bytes.byteLength !== completed.attemptSize || digest(bytes) !== completed.attemptHash) {
        return denied("review required: invalid filtered artifact");
      }
      return { decision, payload: decodeRows(bytes, source) };
    }

    const zip = await archive.fetchArchive(url, key);
    if (zip.byteLength > MAX_ARCHIVE_BYTES || digest(zip) !== source.archiveSha256) {
      return denied("review required: archive provenance mismatch");
    }
    const directory = readZipCentralDirectory(zip);
    const entries = directory?.filter((entry) => entry.name === memberName);
    if (entries?.length !== 1) return denied("review required: malformed directory or ambiguous member");
    const payload = decodeRows(inflateMember(zip, entries[0]), source);
    const filtered = Buffer.from(JSON.stringify(payload));
    if (filtered.byteLength > MAX_MEMBER_BYTES) return denied("review required: filtered member too large");
    writeFileSync(artifactPath + ".tmp", filtered, { flag: "wx" });
    renameSync(artifactPath + ".tmp", artifactPath);
    archive.completeWithFiltered([], artifactName, digest(filtered), filtered.byteLength);
    return { decision, payload };
  } catch {
    return denied("review required: offline artifact unavailable");
  }
}
