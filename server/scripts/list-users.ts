import "dotenv/config";
import { initStorage, storage } from "../storage.ts";

async function main() {
  await initStorage();
  const rows = (await storage.getAllUsers())
    .sort((a, b) => a.id - b.id)
    .map((user) => ({
      id: user.id,
      username: user.username,
      isActive: user.isActive,
      lastLoginAt: user.lastLoginAt,
      alpacaPaper: user.alpacaPaper,
    }));

  console.table(rows);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
