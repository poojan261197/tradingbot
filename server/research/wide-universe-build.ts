import { processZipMemberOffline, REQUIRED_RESERVED_CIKS } from "./wide-universe-offline";

type OfflineFixture = Omit<Parameters<typeof processZipMemberOffline>[1], "expectedAllowlistSha256" | "expectedPartitionSha256"> & {
  memberName: string;
  fetchFn: (url: string) => Promise<Uint8Array>;
};

type PreflightSummary = {
  verified_reserved_ranks?: unknown;
  unresolved?: unknown;
  allowlist_sha256?: unknown;
  partition_sha256?: unknown;
};

function denied(reason: string) {
  return { decision: { allowed: false, reason }, payload: null };
}

/** Build entry point for the offline preflight and explicit synthetic fixtures. */
export async function runWideUniverseBuild(summary: unknown, fixture?: OfflineFixture) {
  const preflight = summary && typeof summary === "object" ? summary as PreflightSummary : null;
  if (preflight?.verified_reserved_ranks !== REQUIRED_RESERVED_CIKS || preflight.unresolved !== 0) {
    return denied("incomplete reserved identity preflight");
  }

  const expectedAllowlistSha256 = preflight.allowlist_sha256;
  if (typeof expectedAllowlistSha256 !== "string" || !/^[a-f0-9]{64}$/.test(expectedAllowlistSha256)) {
    return denied("missing verified allowlist digest");
  }

  if (!fixture) return denied("wide-data acquisition paused");
  const expectedPartitionSha256 = preflight.partition_sha256;
  if (typeof expectedPartitionSha256 !== "string" || !/^[a-f0-9]{64}$/.test(expectedPartitionSha256)) {
    return denied("missing verified partition digest");
  }
  const { memberName, ...options } = fixture;
  return processZipMemberOffline(memberName, { ...options, expectedAllowlistSha256, expectedPartitionSha256 });
}
