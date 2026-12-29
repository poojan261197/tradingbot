import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";

export interface AttemptRecord {
  url: string;
  attemptedAt: string;
  attemptId: string;
  status: "pending" | "completed" | "interrupted" | "review-required";
  attemptPath?: string;
  attemptHash?: string;
  attemptSize?: number;
  bytesRead?: number;
  filteredMembers?: string[];
  reviewRequired?: boolean;
}

export interface ArchiveResult {
  attempts: AttemptRecord[];
  filteredMembers: string[];
}

const JOURNAL_FILE = "journal.json";
const ATTEMPT_FILE = "attempt.json";

function atomicWriteJson(filePath: string, data: unknown): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = filePath + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tmp, filePath);
}

type ReadResult<T> = { ok: true; value: T } | { ok: false; missing: boolean };

function readJsonFile<T>(filePath: string): ReadResult<T> {
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    return { ok: true, value: JSON.parse(raw) as T };
  } catch (err) {
    const nodeErr = err as NodeJS.ErrnoException & { code?: string };
    if (nodeErr.code === "ENOENT") {
      return { ok: false, missing: true };
    }
    return { ok: false, missing: false };
  }
}

function readJournal(dir: string): ReadResult<AttemptRecord[]> {
  return readJsonFile<AttemptRecord[]>(path.join(dir, JOURNAL_FILE));
}

function readAttempt(dir: string): ReadResult<AttemptRecord> {
  return readJsonFile<AttemptRecord>(path.join(dir, ATTEMPT_FILE));
}

function sha256Hex(bytes: Uint8Array): string {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

export class WideUniverseArchive {
  private attempts: AttemptRecord[] = [];
  private fetchCalls = 0;
  private readonly journalPath: string;
  private readonly attemptPath: string;
  private reviewBlocked = false;

  constructor(private readonly storeDir: string, private readonly fetchFn?: (url: string) => Promise<Uint8Array>) {
    this.journalPath = path.join(storeDir, JOURNAL_FILE);
    this.attemptPath = path.join(storeDir, ATTEMPT_FILE);

    const journal = readJournal(storeDir);
    if (!journal.ok && !journal.missing) {
      this.reviewBlocked = true;
      return;
    }
    if (journal.ok) {
      this.attempts = journal.value;
    }

    const attempt = readAttempt(storeDir);
    if (!attempt.ok && !attempt.missing) {
      this.reviewBlocked = true;
      return;
    }
    if (attempt.ok) {
      if (attempt.value.status === "pending" || attempt.value.status === "interrupted" || attempt.value.status === "review-required") {
        this.attempts.push({ ...attempt.value, status: "review-required", reviewRequired: true });
        this.reviewBlocked = true;
      } else if (attempt.value.status === "completed") {
        this.attempts.push({ ...attempt.value });
      }
    }
  }

  recordAttempt(url: string, attemptId: string, status: AttemptRecord["status"], extra?: Partial<AttemptRecord>): void {
    this.attempts.push({
      url,
      attemptedAt: new Date().toISOString(),
      attemptId,
      status,
      ...extra,
    });
  }

  private storedArtifactFor(url: string): AttemptRecord | null {
    for (let i = this.attempts.length - 1; i >= 0; i -= 1) {
      const a = this.attempts[i];
      if (
        a.url === url &&
        a.status === "completed" &&
        a.attemptPath &&
        a.attemptHash &&
        typeof a.attemptSize === "number"
      ) {
        return a;
      }
    }
    return null;
  }

  private incompleteWithoutArtifactFor(url: string): boolean {
    for (let i = this.attempts.length - 1; i >= 0; i -= 1) {
      const a = this.attempts[i];
      if (a.url === url && (a.status === "pending" || a.status === "interrupted") && !a.attemptPath) {
        return true;
      }
    }
    return false;
  }

  async fetchArchive(url: string, attemptId: string): Promise<Uint8Array> {
    if (this.reviewBlocked) {
      const failed: AttemptRecord = {
        url,
        attemptedAt: new Date().toISOString(),
        attemptId,
        status: "review-required",
        reviewRequired: true,
      };
      atomicWriteJson(this.attemptPath, failed);
      this.recordAttempt(url, attemptId, "review-required", { reviewRequired: true });
      throw new Error("review required: durable state is incomplete or malformed");
    }

    const stored = this.storedArtifactFor(url);
    if (stored !== null) {
      this.recordAttempt(url, attemptId, "completed", {
        attemptPath: stored.attemptPath,
        attemptHash: stored.attemptHash,
        attemptSize: stored.attemptSize,
        filteredMembers: stored.filteredMembers,
      });
      // Never returns raw input; the verified filtered artifact is reused instead.
      return new Uint8Array(0);
    }

    if (this.incompleteWithoutArtifactFor(url)) {
      const failed: AttemptRecord = {
        url,
        attemptedAt: new Date().toISOString(),
        attemptId,
        status: "review-required",
        reviewRequired: true,
      };
      atomicWriteJson(this.attemptPath, failed);
      this.recordAttempt(url, attemptId, "review-required", { reviewRequired: true });
      throw new Error("review required: prior attempt for URL is incomplete");
    }

    const pending: AttemptRecord = {
      url,
      attemptedAt: new Date().toISOString(),
      attemptId,
      status: "pending",
    };
    fs.mkdirSync(this.storeDir, { recursive: true });
    // Reserve before fetching. A concurrent or interrupted writer owns this attempt.
    fs.writeFileSync(this.attemptPath, JSON.stringify(pending), { flag: "wx" });
    const latest = readJournal(this.storeDir);
    if ((latest.ok && latest.value.some((record) => record.url === url))
      || (!latest.ok && !latest.missing)) {
      throw new Error("review required: journal changed before reservation");
    }
    this.recordAttempt(url, attemptId, "pending");

    if (!this.fetchFn) {
      const failed: AttemptRecord = { ...pending, status: "review-required", reviewRequired: true };
      atomicWriteJson(this.attemptPath, failed);
      this.recordAttempt(url, attemptId, "review-required", { reviewRequired: true });
      throw new Error("no fetch function configured");
    }

    this.fetchCalls++;
    let bytes: Uint8Array;
    try {
      bytes = await this.fetchFn(url);
    } catch (err) {
      const failed: AttemptRecord = { ...pending, status: "review-required", reviewRequired: true };
      atomicWriteJson(this.attemptPath, failed);
      this.recordAttempt(url, attemptId, "review-required", { reviewRequired: true });
      throw err;
    }

    // Source bytes are transient in bounded RAM only; never written to disk.
    const hash = sha256Hex(bytes);
    const size = bytes.byteLength;
    const idx = this.attempts.findLastIndex((a) => a.attemptId === attemptId);
    if (idx >= 0) {
      this.attempts[idx].bytesRead = size;
      this.attempts[idx].attemptHash = hash;
      this.attempts[idx].attemptSize = size;
    }
    atomicWriteJson(this.attemptPath, {
      ...pending,
      status: "pending",
      bytesRead: size,
      attemptHash: hash,
      attemptSize: size,
    });
    return bytes;
  }

  getAttempts(): AttemptRecord[] {
    return [...this.attempts];
  }

  getFetchCallCount(): number {
    return this.fetchCount();
  }

  private fetchCount(): number {
    return this.fetchCalls;
  }

  completeWithFiltered(
    members: string[],
    artifactPath: string,
    artifactHash: string,
    artifactSize: number,
  ): ArchiveResult {
    const last = this.attempts[this.attempts.length - 1];
    if (last) {
      last.status = "completed";
      last.filteredMembers = members;
      last.attemptPath = artifactPath;
      last.attemptHash = artifactHash;
      last.attemptSize = artifactSize;
      // Persist only filtered metadata in the journal; raw archive bytes stay out.
      atomicWriteJson(this.journalPath, this.attempts.map((a) => ({ ...a })));
      try { fs.unlinkSync(this.attemptPath); } catch {}
    }
    return { attempts: [...this.attempts], filteredMembers: members };
  }

  markInterrupted(url: string, attemptId: string, bytesRead: number): void {
    const idx = this.attempts.findIndex((a) => a.attemptId === attemptId);
    if (idx >= 0) {
      this.attempts[idx].status = "interrupted";
      this.attempts[idx].bytesRead = bytesRead;
      this.attempts[idx].reviewRequired = true;
      atomicWriteJson(this.attemptPath, this.attempts[idx]);
      this.reviewBlocked = true;
    }
  }

  requiresReview(): AttemptRecord[] {
    const review = this.attempts.filter(
      (a) =>
        a.status === "interrupted" ||
        a.status === "review-required" ||
        a.reviewRequired,
    );
    if (this.reviewBlocked && review.length === 0) {
      review.push({
        url: "",
        attemptedAt: new Date().toISOString(),
        attemptId: "review-blocked",
        status: "review-required",
        reviewRequired: true,
      });
    }
    return review;
  }

  static loadJournal(dir: string): WideUniverseArchive {
    const archive = new WideUniverseArchive(dir);
    return archive;
  }
}
