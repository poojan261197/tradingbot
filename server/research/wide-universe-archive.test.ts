import { describe, expect, it, vi } from "vitest";
import { WideUniverseArchive } from "./wide-universe-archive";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

function tmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "wide-archive-"));
}
function removeDir(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {}
}
function readJson<T>(filePath: string): T {
  return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
}

describe("wide-data durable attempt record and restart (no raw archive bytes)", () => {
  it("fetchArchive writes no raw bytes to attempt.json before completion", async () => {
    const dir = tmpDir();
    try {
      const fetchFn = vi.fn(async () => new Uint8Array([1, 2, 3, 4, 5]));
      const archive = new WideUniverseArchive(dir, fetchFn);
      await archive.fetchArchive("https://example.com/submissions.zip", "attempt-1");
      expect(fetchFn).toHaveBeenCalledTimes(1);
      const attempt = readJson<{ status?: string; bytes?: unknown; attemptHash?: string; attemptSize?: number }>(
        path.join(dir, "attempt.json"),
      );
      // Raw archive bytes must be absent from attempt.json.
      expect(attempt.bytes).toBeUndefined();
      expect(attempt.status).toBe("pending");
      expect(typeof attempt.attemptHash).toBe("string");
      expect(typeof attempt.attemptSize).toBe("number");
    } finally {
      removeDir(dir);
    }
  });

  it("completeWithFiltered writes no raw bytes to journal.json", async () => {
    const dir = tmpDir();
    try {
      const fetchFn = vi.fn(async () => new Uint8Array([1, 2, 3, 4, 5]));
      const archive = new WideUniverseArchive(dir, fetchFn);
      await archive.fetchArchive("https://example.com/submissions.zip", "attempt-1");
      const artifactPath = path.join(dir, "filtered-submissions.json");
      fs.writeFileSync(artifactPath, JSON.stringify({ members: ["CIK0001378946-submissions-001.json"] }), "utf8");
      const result = archive.completeWithFiltered(
        ["CIK0001378946-submissions-001.json"],
        artifactPath,
        "deadbeef",
        123,
      );
      expect(result.filteredMembers).toEqual(["CIK0001378946-submissions-001.json"]);
      const journal = readJson<{ status?: string; bytes?: unknown; attemptHash?: string; attemptSize?: number }[]>(
        path.join(dir, "journal.json"),
      );
      const last = journal[journal.length - 1];
      // Raw archive bytes must be absent from journal.json.
      expect(last.bytes).toBeUndefined();
      expect(last.status).toBe("completed");
      expect(last.attemptPath).toBe(artifactPath);
      expect(typeof last.attemptHash).toBe("string");
      expect(typeof last.attemptSize).toBe("number");
    } finally {
      removeDir(dir);
    }
  });

  it("restart reuses verified filtered output with zero fake fetches", async () => {
    const dir = tmpDir();
    try {
      const fetchFn = vi.fn(async () => new Uint8Array([1, 2, 3]));
      const archive = new WideUniverseArchive(dir, fetchFn);
      const bytes = await archive.fetchArchive("https://example.com/submissions.zip", "attempt-1");
      expect(bytes).toEqual(new Uint8Array([1, 2, 3]));
      expect(fetchFn).toHaveBeenCalledTimes(1);
      const artifactPath = path.join(dir, "filtered.json");
      fs.writeFileSync(artifactPath, JSON.stringify({ members: ["CIK0001378946-submissions-001.json"] }), "utf8");
      archive.completeWithFiltered(
        ["CIK0001378946-submissions-001.json"],
        artifactPath,
        "hash-abc",
        456,
      );

      // Fresh instance over the same directory with a new mock fetch.
      const newFetch = vi.fn(async () => new Uint8Array([9, 9, 9]));
      const restarted = new WideUniverseArchive(dir, newFetch);
      const result = await restarted.fetchArchive("https://example.com/submissions.zip", "attempt-2");
      // No raw input returned; filtered artifact reused with zero fetches.
      expect(result).toEqual(new Uint8Array(0));
      expect(newFetch).toHaveBeenCalledTimes(0);
      expect(restarted.getFetchCallCount()).toBe(0);
      const attempts = restarted.getAttempts();
      expect(attempts.length).toBeGreaterThan(0);
      expect(attempts[attempts.length - 1].status).toBe("completed");
      expect(restarted.requiresReview().length).toBe(0);
    } finally {
      removeDir(dir);
    }
  });

  it("interrupted attempt surfaces review-required state with zero new fetches", async () => {
    const dir = tmpDir();
    try {
      const fetchFn = vi.fn(async () => new Uint8Array([1, 2, 3]));
      const archive = new WideUniverseArchive(dir, fetchFn);
      await archive.fetchArchive("https://example.com/submissions.zip", "attempt-2");
      archive.markInterrupted("https://example.com/submissions.zip", "attempt-2", 1234567);
      const review = archive.requiresReview();
      expect(review.length).toBe(1);
      expect(review[0].status).toBe("interrupted");
      expect(review[0].reviewRequired).toBe(true);
      const newFetch = vi.fn(async () => new Uint8Array([9, 9, 9]));
      const restarted = new WideUniverseArchive(dir, newFetch);
      expect(restarted.requiresReview().length).toBeGreaterThan(0);
      expect(newFetch).toHaveBeenCalledTimes(0);
    } finally {
      removeDir(dir);
    }
  });

  it("pending incomplete attempt on disk stops the fetch and surfaces review", async () => {
    const dir = tmpDir();
    try {
      fs.writeFileSync(
        path.join(dir, "attempt.json"),
        JSON.stringify({
          url: "https://example.com/submissions.zip",
          attemptedAt: "2026-12-27T00:00:00.000Z",
          attemptId: "attempt-3",
          status: "pending",
        }),
        "utf8",
      );
      const fetchFn = vi.fn(async () => new Uint8Array([1]));
      const archive = new WideUniverseArchive(dir, fetchFn);
      expect(archive.requiresReview().length).toBeGreaterThan(0);
      expect(fetchFn).toHaveBeenCalledTimes(0);
    } finally {
      removeDir(dir);
    }
  });

  it("malformed journal record blocks fetch (not treated as missing)", async () => {
    const dir = tmpDir();
    try {
      fs.writeFileSync(path.join(dir, "journal.json"), "{not valid json", "utf8");
      const fetchFn = vi.fn(async () => new Uint8Array([1]));
      const archive = new WideUniverseArchive(dir, fetchFn);
      expect(archive.requiresReview().length).toBeGreaterThan(0);
      expect(fetchFn).toHaveBeenCalledTimes(0);
    } finally {
      removeDir(dir);
    }
  });
});
