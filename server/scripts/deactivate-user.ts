import "dotenv/config";
import { initStorage, storage } from "../storage.ts";

async function main() {
  const username = process.argv[2]?.trim();
  if (!username) {
    throw new Error("Usage: npx tsx server/scripts/deactivate-user.ts <username>");
  }

  await initStorage();
  const user = await storage.getUserByUsername(username);
  if (!user) {
    throw new Error(`User not found: ${username}`);
  }

  await storage.updateUser(user.id, { isActive: false });
  console.log(`User deactivated: ${username}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

