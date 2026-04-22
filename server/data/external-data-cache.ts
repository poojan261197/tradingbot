import { storage } from "../storage";

export async function getCachedJson<T>(params: {
  userId: number;
  kind: string;
  provider: string;
  subjectKey: string;
}): Promise<{ data: T; fetchedAt: string; expiresAt: string } | null> {
  const row = await storage.getExternalDataCache(
    params.userId,
    params.kind,
    params.provider,
    params.subjectKey,
  );
  if (!row) return null;
  try {
    return {
      data: JSON.parse(row.payloadJson) as T,
      fetchedAt: row.fetchedAt,
      expiresAt: row.expiresAt,
    };
  } catch {
    return null;
  }
}

export async function setCachedJson(params: {
  userId: number;
  kind: string;
  provider: string;
  subjectKey: string;
  payload: unknown;
  ttlMs: number;
  sourceVersion?: string;
  errorMessage?: string | null;
}): Promise<void> {
  const fetchedAt = new Date().toISOString();
  const expiresAt = new Date(Date.now() + params.ttlMs).toISOString();
  await storage.setExternalDataCache({
    userId: params.userId,
    kind: params.kind,
    provider: params.provider,
    subjectKey: params.subjectKey,
    payloadJson: JSON.stringify(params.payload),
    fetchedAt,
    expiresAt,
    sourceVersion: params.sourceVersion ?? null,
    errorMessage: params.errorMessage ?? null,
  });
}

export function isCacheFresh(expiresAt: string, nowMs = Date.now()): boolean {
  const expiresMs = new Date(expiresAt).getTime();
  return Number.isFinite(expiresMs) && expiresMs > nowMs;
}

export async function fetchJsonWithTimeout<T>(
  url: string,
  params: { timeoutMs: number; headers?: Record<string, string> },
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs);
  try {
    const response = await fetch(url, {
      headers: params.headers,
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`http_${response.status}`);
    }
    return (await response.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function round(value: number, digits = 4): number {
  const factor = Math.pow(10, digits);
  return Math.round(value * factor) / factor;
}
