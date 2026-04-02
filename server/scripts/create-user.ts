import "dotenv/config";
import readline from "readline/promises";
import { stdin as input, stdout as output } from "process";
import { initStorage, storage } from "../storage.ts";
import { hashPassword } from "../auth/auth.ts";

async function prompt(label: string, mask = false): Promise<string> {
  const rl = readline.createInterface({ input, output });
  const suffix = mask ? " (input visible in terminal): " : "";
  const value = await rl.question(`${label}${suffix}`);
  rl.close();
  return value.trim();
}

async function main() {
  await initStorage();

  const argv = process.argv.slice(2);
  let username: string;
  let password: string;
  let alpacaKeyId: string;
  let alpacaSecretKey: string;
  let paperRaw: string;

  if (argv.length >= 4) {
    [username, password, alpacaKeyId, alpacaSecretKey] = argv;
    paperRaw = argv[4] ?? "y";
  } else {
    username = await prompt("Username: ");
    password = await prompt("Password: ", true);
    alpacaKeyId = await prompt("Alpaca key ID: ");
    alpacaSecretKey = await prompt("Alpaca secret: ", true);
    paperRaw = await prompt("Paper account? (y/n): ");
  }

  if (!username || !password || !alpacaKeyId || !alpacaSecretKey) {
    throw new Error("All fields are required");
  }

  const existing = await storage.getUserByUsername(username);
  if (existing) {
    throw new Error(`User already exists: ${username}`);
  }

  const user = await storage.createUser({
    username,
    passwordHash: await hashPassword(password),
    alpacaKeyId,
    alpacaSecretKey,
    alpacaPaper: paperRaw.toLowerCase().startsWith("y"),
    isActive: true,
    createdAt: new Date().toISOString(),
    lastLoginAt: null,
  });

  // Trading engine + WS read legacy `alpaca_credentials` (or env), not the user row.
  await storage.saveAlpacaCredentials({
    apiKeyId: alpacaKeyId,
    apiSecretKey: alpacaSecretKey,
  });

  console.log(`User created: ${user.username} (id=${user.id})`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
