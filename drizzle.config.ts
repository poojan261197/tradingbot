import fs from "fs";
import { defineConfig } from "drizzle-kit";
import path from "path";

const raw =
  process.env.SQLITE_PATH?.trim().replace(/^file:/, "") ||
  path.join("data", "trading-agent.db");
const absFile = path.isAbsolute(raw) ? raw : path.join(process.cwd(), raw);
fs.mkdirSync(path.dirname(absFile), { recursive: true });

export default defineConfig({
  out: "./migrations",
  schema: "./shared/schema.ts",
  dialect: "sqlite",
  dbCredentials: {
    url: `file:${absFile}`,
  },
});
