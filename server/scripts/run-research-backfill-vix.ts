export {};

void (async () => {
  const module = await import("./research-backfill-vix");
  await module.main(process.argv.slice(2));
})().catch((error: unknown) => {
  console.error("[research:backfill-vix]", error instanceof Error ? error.message : String(error));
  process.exit(1);
});
