export {};

void (async () => {
  const module = await import("./research-backfill-earnings");
  await module.main(process.argv.slice(2));
})().catch((error: unknown) => {
  console.error("[research:backfill-earnings]", error instanceof Error ? error.message : String(error));
  process.exit(1);
});
