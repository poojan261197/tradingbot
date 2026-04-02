import "dotenv/config";
import { initStorage, storage } from "../storage.ts";

/**
 * Permanently removes a user and all DB rows tied to user_id (sessions, trades, signals,
 * portfolio, ML, circuit breaker, etc.). Does not touch legacy alpaca_credentials or external_api_keys.
 *
 * Usage:
 *   npx tsx server/scripts/delete-user.ts <username> --yes
 */
async function main() {
  const username = process.argv[2]?.trim();
  const confirm = process.argv[3]?.trim();
  if (!username) {
    throw new Error("Usage: npx tsx server/scripts/delete-user.ts <username> --yes");
  }
  if (confirm !== "--yes") {
    throw new Error('Refusing to delete without confirmation. Append the flag: --yes');
  }

  await initStorage();
  const user = await storage.getUserByUsername(username);
  if (!user) {
    throw new Error(`User not found: ${username}`);
  }

  const ok = await storage.deleteUser(user.id);
  if (!ok) {
    throw new Error(`Delete failed for user id=${user.id}`);
  }

  console.log(`Deleted user ${username} (id=${user.id}) and all related rows.`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
