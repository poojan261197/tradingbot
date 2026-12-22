import "dotenv/config";
import { readFileSync } from "node:fs";
import { initStorage,storage } from "../storage";
import { runPaperBenchmark,restorePaperBenchmarkAfterExternalExit } from "../research/alpaca-paper-benchmark";

void (async()=>{
  await initStorage();
  const restore=process.argv[2]==="--restore-external";
  const evidence=!restore&&process.argv[2]?readFileSync(process.argv[2]):undefined;
  const state=restore?await restorePaperBenchmarkAfterExternalExit(storage,1,process.argv[3]):await runPaperBenchmark(storage,1,evidence);
  console.log(JSON.stringify(state,null,2));
})().catch(error=>{console.error(error instanceof Error?error.message:String(error));process.exitCode=1;});
