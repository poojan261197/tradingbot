import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateRawSync, inflateRawSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WideUniverseArchive } from "./wide-universe-archive";
import { runWideUniverseBuild } from "./wide-universe-build";
import { readZipCentralDirectory } from "./wide-universe-gate";
import { processZipMemberOffline } from "./wide-universe-offline";

vi.mock("node:fs", { spy: true });
vi.mock("node:zlib", { spy: true });
vi.mock("./wide-universe-archive", { spy: true });
vi.mock("./wide-universe-gate", { spy: true });
vi.mock("./wide-universe-offline", { spy: true });

const cik = "0000000001";
const member = "CIK0000000001-fixture.json";
const interval = { start: "2024-01-01", end: "2024-12-31" };
const rows = [{ date: "2024-02-01", value: "1.25" }];
const stores: string[] = [];

function zipEntry(
  name: string, localName: string, date: string, offset: number, dates = [date],
) {
  const centralName = Buffer.from(name);
  const local = Buffer.from(localName);
  const plain = Buffer.from(JSON.stringify(dates.map((date) => ({ date, value: rows[0].value, ignored: "omit me" }))));
  const compressed = deflateRawSync(plain);
  const header = Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50);
  header.writeUInt16LE(8, 8);
  header.writeUInt32LE(crc32(plain), 14);
  header.writeUInt32LE(compressed.length, 18);
  header.writeUInt32LE(plain.length, 22);
  header.writeUInt16LE(local.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(crc32(plain), 16);
  central.writeUInt32LE(compressed.length, 20);
  central.writeUInt32LE(plain.length, 24);
  central.writeUInt16LE(centralName.length, 28);
  central.writeUInt32LE(offset, 42);
  return {
    local: Buffer.concat([header, local, compressed]),
    central: Buffer.concat([central, centralName]),
  };
}

function makeZip(
  localName = member, date = rows[0].date, otherMembers: string[] = [], dates?: string[], memberName = member,
) {
  const selected = zipEntry(memberName, localName, date, 0, dates);
  const entries = [selected];
  let directoryOffset = selected.local.length;
  for (const name of otherMembers) {
    const entry = zipEntry(name, name, date, directoryOffset);
    entries.push(entry);
    directoryOffset += entry.local.length;
  }

  const directory = Buffer.concat(entries.map((entry) => entry.central));
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(directoryOffset, 16);
  return Buffer.concat([...entries.map((entry) => entry.local), directory, end]);
}

function fixture(zip = makeZip(), observed = interval) {
  const storeDir = mkdtempSync(join(tmpdir(), "wide-offline-"));
  stores.push(storeDir);
  return {
    storeDir,
    allowlist: new Map([[cik, interval]]),
    expectedAllowlistSha256: createHash("sha256").update(JSON.stringify([[cik, interval.start, interval.end]])).digest("hex"),
    priorDevelopmentCiks: new Set([cik]),
    expectedPartitionSha256: createHash("sha256").update(JSON.stringify([[cik, "development"]])).digest("hex"),
    reservedCiks: new Set(Array.from({ length: 48 }, (_, index) => String(index + 2).padStart(10, "0"))),
    verifiedMembers: new Map([[member, {
      ...observed,
      archiveSha256: createHash("sha256").update(zip).digest("hex"),
    }]]),
    fetchFn: vi.fn(async () => zip),
  };
}

afterEach(() => {
  for (const store of stores.splice(0)) rmSync(store, { recursive: true, force: true });
});

describe("wide-data build entry point", () => {
  it("stops at 44 of 48 before the member processor or any I/O", async () => {
    const options = fixture();
    options.reservedCiks = new Set(Array.from(options.reservedCiks).slice(0, 44));
    const summary = { verified_reserved_ranks: 44, unresolved: 4, allowlist_sha256: options.expectedAllowlistSha256, partition_sha256: options.expectedPartitionSha256 };
    vi.clearAllMocks();

    expect(await runWideUniverseBuild(summary, { ...options, memberName: member })).toEqual({
      decision: { allowed: false, reason: "incomplete reserved identity preflight" }, payload: null,
    });
    expect(processZipMemberOffline).not.toHaveBeenCalled();
    expect(WideUniverseArchive).not.toHaveBeenCalled();
    expect(options.fetchFn).not.toHaveBeenCalled();
    expect(readZipCentralDirectory).not.toHaveBeenCalled();
    expect(readFileSync).not.toHaveBeenCalled();
    expect(writeFileSync).not.toHaveBeenCalled();
    expect(renameSync).not.toHaveBeenCalled();
    expect(readdirSync(options.storeDir)).toEqual([]);
  });

  it("uses the verified digest from preflight and refuses a mismatched fixture", async () => {
    const options = fixture();
    const summary = { verified_reserved_ranks: 48, unresolved: 0, allowlist_sha256: "0".repeat(64), partition_sha256: options.expectedPartitionSha256 };

    expect((await runWideUniverseBuild(summary, { ...options, memberName: member })).decision).toEqual({
      allowed: false, reason: "allowlist digest mismatch",
    });
    expect(options.fetchFn).not.toHaveBeenCalled();
    expect(readdirSync(options.storeDir)).toEqual([]);
    expect((await runWideUniverseBuild({
      ...summary, allowlist_sha256: options.expectedAllowlistSha256,
    }, { ...options, memberName: member })).payload).toEqual(rows);
    expect(options.fetchFn).toHaveBeenCalledTimes(1);
  });

  it("only inflates the eligible member of a mixed archive", async () => {
    const denied = [
      { name: "CIK0000000002-class-a.json", reason: "reserved CIK not in allowlist" },
      { name: "CIK0000000002-former-name.json", reason: "reserved CIK not in allowlist" },
      { name: "CIK0000000099-unassigned.json", reason: "unresolved CIK not in allowlist" },
    ];
    const options = fixture(makeZip(member, rows[0].date, denied.map(({ name }) => name)));
    const provenance = options.verifiedMembers.get(member)!;
    const summary = { verified_reserved_ranks: 48, unresolved: 0, allowlist_sha256: options.expectedAllowlistSha256, partition_sha256: options.expectedPartitionSha256 };
    vi.clearAllMocks();

    for (const { name, reason } of denied) {
      options.verifiedMembers.set(name, provenance);
      expect((await runWideUniverseBuild(summary, { ...options, memberName: name })).decision).toEqual({
        allowed: false, reason,
      });
    }
    expect(options.fetchFn).not.toHaveBeenCalled();
    expect(WideUniverseArchive).not.toHaveBeenCalled();
    expect(inflateRawSync).not.toHaveBeenCalled();
    expect(readdirSync(options.storeDir)).toEqual([]);

    expect((await runWideUniverseBuild(summary, { ...options, memberName: member })).payload).toEqual(rows);
    expect(options.fetchFn).toHaveBeenCalledTimes(1);
    expect(inflateRawSync).toHaveBeenCalledTimes(1);
    const artifacts = readdirSync(options.storeDir).filter((name) => name.endsWith(".filtered"));
    expect(artifacts).toHaveLength(1);
    expect(JSON.parse(readFileSync(join(options.storeDir, artifacts[0], "development", "through-2025.json"), "utf8"))).toEqual(rows);
  });

  it("opens a valid fixture whose ZIP CRC has the high bit set", async () => {
    const date = "2024-02-02"; // Fixture payload CRC32 is 4223992075.
    const options = fixture(makeZip(member, date));
    const summary = { verified_reserved_ranks: 48, unresolved: 0, allowlist_sha256: options.expectedAllowlistSha256, partition_sha256: options.expectedPartitionSha256 };

    expect((await runWideUniverseBuild(summary, { ...options, memberName: member })).payload).toEqual([
      { date, value: rows[0].value },
    ]);
  });

  it("stays paused without a synthetic fixture even with a complete preflight", async () => {
    const summary = { verified_reserved_ranks: 48, unresolved: 0, allowlist_sha256: "1".repeat(64) };
    expect((await runWideUniverseBuild(summary)).decision).toEqual({
      allowed: false, reason: "wide-data acquisition paused",
    });
  });
});

describe("offline partition routing and leakage", () => {
  const dates = ["2025-12-31", "2026-01-01"];
  const boundaryInterval = { start: dates[0], end: dates[1] };
  const holdoutCik = "0000000059"; // Below the frozen issuer-holdout hash threshold.
  const holdoutMember = "CIK0000000059-fixture.json";

  function partitionFixture(cohort: "development" | "issuer-holdout", rowDates = dates) {
    // The prior-development override also keeps this fresh holdout CIK in development.
    const sourceCik = holdoutCik;
    const memberName = holdoutMember;
    const zip = makeZip(memberName, rowDates[0], [], rowDates, memberName);
    const options = fixture(zip);
    const end = rowDates.includes("2026-12-01") ? "2026-12-01" : boundaryInterval.end;
    const allowed = { ...boundaryInterval, end };
    const hash = (rows: string[][]) => createHash("sha256").update(JSON.stringify(rows)).digest("hex");
    const build = {
      ...options, memberName,
      allowlist: new Map([[sourceCik, allowed]]),
      priorDevelopmentCiks: new Set(cohort === "development" ? [sourceCik] : []),
      verifiedMembers: new Map([[memberName, { ...allowed, archiveSha256: createHash("sha256").update(zip).digest("hex") }]]),
    };
    const summary = {
      verified_reserved_ranks: 48, unresolved: 0,
      allowlist_sha256: hash([[sourceCik, allowed.start, allowed.end]]),
      partition_sha256: hash([[sourceCik, cohort]]),
    };
    return { build, summary };
  }

  it.each(["development", "issuer-holdout"] as const)(
    "routes both frozen time windows separately for %s",
    async (cohort) => {
      const { build, summary } = partitionFixture(cohort);
      const result = await runWideUniverseBuild(summary, build);
      expect(result).toMatchObject({
        decision: { allowed: true },
        payload: cohort === "development" ? [{ date: dates[0], value: rows[0].value }] : [],
      });
      const artifact = readdirSync(build.storeDir).find((name) => name.endsWith(".filtered"))!;
      const path = join(build.storeDir, artifact);
      expect(readdirSync(path)).toEqual([cohort]);
      expect(readdirSync(join(path, cohort)).sort()).toEqual(["2026.json", "through-2025.json"]);
      const expected = ["through-2025", "2026"].map((time, index) => {
        const bytes = readFileSync(join(path, cohort, time + ".json"));
        expect(JSON.parse(bytes.toString())).toEqual([{ date: dates[index], value: rows[0].value }]);
        return { issuer: cohort, time, count: 1, sha256: createHash("sha256").update(bytes).digest("hex") };
      });
      expect(result).toMatchObject({ partitions: expected });

      build.fetchFn.mockClear();
      expect(await runWideUniverseBuild(summary, build)).toEqual(result);
      expect(build.fetchFn).not.toHaveBeenCalled();
    },
  );

  it.each(["missing", "mismatch"])("denies a %s partition digest before I/O", async (caseName) => {
    const { build, summary } = partitionFixture("development");
    vi.clearAllMocks();
    const partition_sha256 = caseName === "missing" ? undefined : "0".repeat(64);
    expect((await runWideUniverseBuild({ ...summary, partition_sha256 }, build)).decision.allowed).toBe(false);
    expect(WideUniverseArchive).not.toHaveBeenCalled();
    expect(build.fetchFn).not.toHaveBeenCalled();
    expect(readdirSync(build.storeDir)).toEqual([]);
  });

  it.each(["issuer", "time"])("does not reuse a cached artifact with %s leakage", async (axis) => {
    const { build, summary } = partitionFixture("issuer-holdout", [dates[1]]);
    expect((await runWideUniverseBuild(summary, build)).decision.allowed).toBe(true);
    const artifact = readdirSync(build.storeDir).find((name) => name.endsWith(".filtered"))!;
    const path = join(build.storeDir, artifact);
    const holdout = join(path, "issuer-holdout");
    if (axis === "issuer") renameSync(holdout, join(path, "development"));
    else renameSync(join(holdout, "2026.json"), join(holdout, "through-2025.json"));

    vi.clearAllMocks();
    expect(await runWideUniverseBuild(summary, build)).toMatchObject({
      decision: { allowed: false }, payload: null,
    });
    expect(build.fetchFn).not.toHaveBeenCalled();
    expect(writeFileSync).not.toHaveBeenCalled();
    expect(renameSync).not.toHaveBeenCalled();
  });

  it("rejects dates beyond the sealed window without publishing any partition", async () => {
    const { build, summary } = partitionFixture("development", [dates[0], "2026-12-01"]);
    expect((await runWideUniverseBuild(summary, build)).decision.allowed).toBe(false);
    expect(readdirSync(build.storeDir)).toEqual(["attempt.json"]);
  });
});

describe("offline build process restart", () => {
  const childScript = `
    import { readFileSync } from "node:fs";
    import { runWideUniverseBuild } from "./server/research/wide-universe-build.ts";
    const input = JSON.parse(readFileSync(0, "utf8"));
    let fetches = 0;
    const build = await runWideUniverseBuild(input.summary, {
      memberName: input.memberName,
      storeDir: input.storeDir,
      allowlist: new Map(input.allowlist),
      priorDevelopmentCiks: new Set(input.priorDevelopmentCiks),
      reservedCiks: new Set(input.reservedCiks),
      verifiedMembers: new Map(input.verifiedMembers),
      fetchFn: async () => {
        fetches += 1;
        if (input.phase === "interrupt") process.exit(23);
        if (input.phase !== "seed") throw new Error("unexpected restart fetch");
        return Buffer.from(input.archive, "base64");
      },
    });
    console.log(JSON.stringify({ build, fetches }));
  `;

  it.each(["completed", "missing", "corrupt", "pending"] as const)(
    "uses zero fetches in a fresh process with a %s artifact",
    (state) => {
      const zip = makeZip();
      const options = fixture(zip);
      const summary = { verified_reserved_ranks: 48, unresolved: 0, allowlist_sha256: options.expectedAllowlistSha256, partition_sha256: options.expectedPartitionSha256 };
      const input = {
        summary, memberName: member, storeDir: options.storeDir,
        allowlist: Array.from(options.allowlist), reservedCiks: Array.from(options.reservedCiks),
        verifiedMembers: Array.from(options.verifiedMembers),
        priorDevelopmentCiks: Array.from(options.priorDevelopmentCiks),
      };
      const run = (payload: object) => spawnSync(
        process.execPath, ["--import", "tsx", "--input-type=module", "--eval", childScript],
        { input: JSON.stringify(payload), encoding: "utf8", timeout: 12_000 },
      );

      if (state === "pending") {
        const interrupted = run({ ...input, phase: "interrupt" });
        expect(interrupted.status, interrupted.stderr).toBe(23);
        expect(readdirSync(options.storeDir)).toEqual(["attempt.json"]);
      } else {
        const seed = run({ ...input, phase: "seed", archive: zip.toString("base64") });
        expect(seed.status, seed.stderr).toBe(0);
        expect(JSON.parse(seed.stdout)).toMatchObject({ build: { payload: rows }, fetches: 1 });
        const artifact = readdirSync(options.storeDir).find((name) => name.endsWith(".filtered"))!;
        const artifactPath = join(options.storeDir, artifact, "development", "through-2025.json");
        if (state === "missing") rmSync(artifactPath);
        if (state === "corrupt") {
          const bytes = readFileSync(artifactPath);
          bytes[bytes.indexOf("1.25")] = "9".charCodeAt(0);
          writeFileSync(artifactPath, bytes);
        }
      }

      const snapshot = () => readdirSync(options.storeDir, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name)).sort()
        .map((path) => [path, createHash("sha256").update(readFileSync(path)).digest("hex")]);
      const before = snapshot();
      const restarted = run({ ...input, phase: "restart" });
      expect(restarted.status, restarted.stderr).toBe(0);
      const expectedPayload = state === "completed" ? rows : null;
      expect(JSON.parse(restarted.stdout)).toMatchObject({
        build: { decision: { allowed: state === "completed" }, payload: expectedPayload },
        fetches: 0,
      });
      expect(snapshot()).toEqual(before);
    },
    30_000,
  );
});

describe("offline ZIP authorization and restart", () => {
  it.each([
    ["44 verified reserved identities", "incomplete reserved identity preflight"],
    ["a mismatched allowlist digest", "allowlist digest mismatch"],
  ])("blocks the whole build before I/O with %s", async (scenario, reason) => {
    const options = fixture();
    if (scenario === "44 verified reserved identities") {
      options.reservedCiks = new Set(Array.from(options.reservedCiks).slice(0, 44));
      expect(options.reservedCiks.size).toBe(44);
    } else {
      // Keep the original digest. The changed interval still contains the member.
      options.allowlist.set(cik, { ...interval, start: "2023-12-31" });
    }
    vi.clearAllMocks();

    expect(await processZipMemberOffline(member, options)).toEqual({
      decision: { allowed: false, reason }, payload: null,
    });
    expect(WideUniverseArchive).not.toHaveBeenCalled();
    expect(options.fetchFn).not.toHaveBeenCalled();
    expect(readZipCentralDirectory).not.toHaveBeenCalled();
    expect(readFileSync).not.toHaveBeenCalled();
    expect(writeFileSync).not.toHaveBeenCalled();
    expect(renameSync).not.toHaveBeenCalled();
    expect(readdirSync(options.storeDir)).toEqual([]);
  });

  it("rejects malformed fetched bytes even with valid fixture provenance", async () => {
    const options = fixture();
    options.fetchFn.mockResolvedValueOnce(Buffer.from([0, 1]));
    expect(await processZipMemberOffline(member, options)).toMatchObject({
      decision: { allowed: false }, payload: null,
    });
    expect(options.fetchFn).toHaveBeenCalledTimes(1);
    expect(readdirSync(options.storeDir)).toEqual(["attempt.json"]);
  });

  it("checks independent interval evidence and reserved identities before fetch", async () => {
    const outside = fixture(makeZip(), { start: "2023-12-31", end: interval.end });
    expect((await processZipMemberOffline(member, outside)).decision.reason).toBe("out-of-interval member");
    expect(outside.fetchFn).not.toHaveBeenCalled();
    const missing = fixture();
    missing.verifiedMembers.clear();
    expect((await processZipMemberOffline(member, missing)).decision.allowed).toBe(false);
    expect(missing.fetchFn).not.toHaveBeenCalled();
    const reserved = fixture();
    reserved.reservedCiks.delete(reserved.reservedCiks.values().next().value!);
    reserved.reservedCiks.add(cik);
    expect((await processZipMemberOffline(member, reserved)).decision.allowed).toBe(false);
    expect(reserved.fetchFn).not.toHaveBeenCalled();
  });

  it.each([makeZip("CIK0000000002-fixture.json"), makeZip(member, "2025-02-01")])(
    "rejects a mismatched local member or invalid row before publishing",
    async (zip) => {
      const options = fixture(zip);
      expect((await processZipMemberOffline(member, options)).decision.allowed).toBe(false);
      expect(readdirSync(options.storeDir)).toEqual(["attempt.json"]);
    },
  );

  it("publishes projected rows and restarts from a verified artifact without source bytes", async () => {
    const options = fixture();
    expect((await processZipMemberOffline(member, options)).payload).toEqual(rows);
    expect(options.fetchFn).toHaveBeenCalledTimes(1);
    const file = readdirSync(options.storeDir).find((name) => name.endsWith(".filtered"))!;
    expect(JSON.parse(readFileSync(join(options.storeDir, file, "development", "through-2025.json"), "utf8"))).toEqual(rows);
    const resumed = { ...options, fetchFn: vi.fn(async () => { throw new Error("unexpected fetch"); }) };
    expect((await processZipMemberOffline(member, resumed)).payload).toEqual(rows);
    expect(resumed.fetchFn).not.toHaveBeenCalled();
    options.reservedCiks.add(cik);
    expect((await processZipMemberOffline(member, resumed)).decision.allowed).toBe(false);
  });

  it.each(["missing", "corrupt"])("fails closed for a %s completed artifact", async (condition) => {
    const options = fixture();
    expect((await processZipMemberOffline(member, options)).decision.allowed).toBe(true);
    const file = readdirSync(options.storeDir).find((name) => name.endsWith(".filtered"))!;
    const artifact = join(options.storeDir, file, "development", "through-2025.json");
    if (condition === "missing") rmSync(artifact);
    else writeFileSync(artifact, readFileSync(artifact, "utf8").replace("1.25", "2.25"));
    options.fetchFn.mockClear();
    expect((await processZipMemberOffline(member, options)).decision.allowed).toBe(false);
    expect(options.fetchFn).not.toHaveBeenCalled();
  });

  it("blocks a fresh instance while the original fetch is pending", async () => {
    const zip = makeZip();
    const options = fixture(zip);
    let finish!: (bytes: Buffer) => void;
    options.fetchFn.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const first = processZipMemberOffline(member, options);
    const second = await processZipMemberOffline(member, options);
    expect(second.decision.reason).toContain("review required");
    expect(options.fetchFn).toHaveBeenCalledTimes(1);
    finish(zip);
    expect((await first).payload).toEqual(rows);
    expect((await processZipMemberOffline(member, options)).payload).toEqual(rows);
    expect(options.fetchFn).toHaveBeenCalledTimes(1);
  });
});
