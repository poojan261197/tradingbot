import type { NextFunction, Request, Response } from "express";
import { randomBytes, scrypt, timingSafeEqual } from "crypto";
import { storage } from "../storage";

const SESSION_COOKIE = "tradebot_session";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SCRYPT_KEYLEN = 64;
const SCRYPT_SALT_BYTES = 32;

declare global {
  namespace Express {
    interface Request {
      userId?: number;
      user?: { id: number; username: string };
    }
  }
}

function scryptAsync(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, SCRYPT_KEYLEN, { N: 16384 }, (error, derivedKey) => {
      if (error) reject(error);
      else resolve(derivedKey as Buffer);
    });
  });
}

function parseCookies(header: string | undefined): Record<string, string> {
  if (!header) return {};
  return header
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean)
    .reduce<Record<string, string>>((acc, part) => {
      const idx = part.indexOf("=");
      if (idx <= 0) return acc;
      const key = decodeURIComponent(part.slice(0, idx).trim());
      const value = decodeURIComponent(part.slice(idx + 1).trim());
      acc[key] = value;
      return acc;
    }, {});
}

function useSecureSessionCookies(): boolean {
  const raw = process.env.SESSION_COOKIE_SECURE?.trim().toLowerCase();
  if (raw === "1" || raw === "true" || raw === "yes" || raw === "on") {
    return true;
  }
  if (raw === "0" || raw === "false" || raw === "no" || raw === "off") {
    return false;
  }
  return process.env.NODE_ENV === "production";
}

function buildCookie(token: string, expiresAt: Date): string {
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    `Expires=${expiresAt.toUTCString()}`,
  ];
  if (useSecureSessionCookies()) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

export function clearSessionCookie(res: Response): void {
  const parts = [
    `${SESSION_COOKIE}=`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    "Expires=Thu, 01 Jan 1970 00:00:00 GMT",
  ];
  if (useSecureSessionCookies()) {
    parts.push("Secure");
  }
  res.setHeader("Set-Cookie", parts.join("; "));
}

export function setSessionCookie(res: Response, token: string, expiresAtIso: string): void {
  res.setHeader("Set-Cookie", buildCookie(token, new Date(expiresAtIso)));
}

export async function hashPassword(password: string): Promise<string> {
  if (password.length < 8) {
    throw new Error("Password must be at least 8 characters long");
  }
  const salt = randomBytes(SCRYPT_SALT_BYTES);
  const derived = await scryptAsync(password, salt);
  return `${salt.toString("hex")}:${derived.toString("hex")}`;
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  const [saltHex, digestHex] = hash.split(":");
  if (!saltHex || !digestHex) return false;
  const salt = Buffer.from(saltHex, "hex");
  const expected = Buffer.from(digestHex, "hex");
  const actual = await scryptAsync(password, salt);
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

export function generateSessionToken(): string {
  return randomBytes(32).toString("hex");
}

export function readSessionToken(req: Request): string | null {
  return parseCookies(req.headers.cookie)[SESSION_COOKIE] ?? null;
}

export function createSessionExpiry(now = Date.now()): string {
  return new Date(now + SESSION_TTL_MS).toISOString();
}

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const token = readSessionToken(req);
  if (!token) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  await storage.deleteExpiredSessions(new Date().toISOString());
  const session = await storage.getSession(token);
  if (!session || new Date(session.expiresAt).getTime() <= Date.now()) {
    if (session) {
      await storage.deleteSession(token);
    }
    clearSessionCookie(res);
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  const user = await storage.getUserById(session.userId);
  if (!user || !user.isActive) {
    await storage.deleteSession(token);
    clearSessionCookie(res);
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  const nextExpiry = createSessionExpiry();
  await storage.updateSession(token, {
    expiresAt: nextExpiry,
    ipAddress: req.ip,
  });
  setSessionCookie(res, token, nextExpiry);
  req.userId = user.id;
  req.user = { id: user.id, username: user.username };
  next();
}

