import "dotenv/config";
import { initStorage,storage } from "../storage";
import { runRaynerPaperSandbox } from "../research/rayner-paper-sandbox";

void (async()=>{
  await initStorage();
  const result=await runRaynerPaperSandbox(storage,1);
  console.log(JSON.stringify(result,null,2));
})().catch(error=>{console.error(error instanceof Error?error.message:String(error));process.exitCode=1;});
