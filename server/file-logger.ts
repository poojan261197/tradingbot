import fs from "fs";
import path from "path";
import {
  formatTorontoLogTimestamp,
  torontoCalendarYmd,
} from "@shared/toronto-time";

const LOG_DIR = process.env.LOG_DIR || path.join(process.cwd(), "logs");
const logFileName =
  process.env.LOG_FILE || `app-${torontoCalendarYmd(new Date())}.log`;
const LOG_PATH = path.join(LOG_DIR, logFileName);

function ensureDir() {
  if (!fs.existsSync(LOG_DIR)) {
    fs.mkdirSync(LOG_DIR, { recursive: true });
  }
}

function serialize(arg: unknown): string {
  if (arg instanceof Error) {
    return arg.stack ?? arg.message;
  }
  if (typeof arg === "string") return arg;
  try {
    return JSON.stringify(arg);
  } catch {
    return String(arg);
  }
}

function writeLine(level: string, parts: unknown[]) {
  const msg = parts.map(serialize).join(" ");
  const line = `${formatTorontoLogTimestamp()} [${level}] ${msg}\n`;
  try {
    ensureDir();
    fs.appendFileSync(LOG_PATH, line, "utf8");
  } catch (e) {
    // Last resort — avoid recursive loop if disk full
    process.stderr.write(`[file-logger] failed to write: ${e}\n`);
  }
}

const orig = {
  log: console.log.bind(console),
  info: console.info.bind(console),
  warn: console.warn.bind(console),
  error: console.error.bind(console),
  debug: console.debug.bind(console),
};

console.log = (...args: unknown[]) => {
  writeLine("INFO", args);
  orig.log(...args);
};

console.info = (...args: unknown[]) => {
  writeLine("INFO", args);
  orig.info(...args);
};

console.warn = (...args: unknown[]) => {
  writeLine("WARN", args);
  orig.warn(...args);
};

console.error = (...args: unknown[]) => {
  writeLine("ERROR", args);
  orig.error(...args);
};

console.debug = (...args: unknown[]) => {
  writeLine("DEBUG", args);
  orig.debug(...args);
};

process.on("uncaughtException", (err, origin) => {
  writeLine("FATAL", [
    "uncaughtException",
    origin,
    err instanceof Error ? err : String(err),
  ]);
  orig.error("uncaughtException:", err, origin);
});

process.on("unhandledRejection", (reason, promise) => {
  writeLine("ERROR", [
    "unhandledRejection",
    reason instanceof Error ? reason : String(reason),
  ]);
  orig.error("unhandledRejection at", promise, "reason:", reason);
});

ensureDir();
writeLine("INFO", [
  "--- session start",
  { pid: process.pid, node: process.version, logFile: LOG_PATH },
]);
orig.log(`[file-logger] ${LOG_PATH}`);

export const fileLogger = {
  path: LOG_PATH,
  /** Log without duplicating to console (for noisy internal traces). */
  fileOnly(level: string, ...parts: unknown[]) {
    writeLine(level, parts);
  },
};
