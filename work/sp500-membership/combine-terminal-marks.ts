import { readFileSync, writeFileSync } from "node:fs";

const [output, ...paths] = process.argv.slice(2);
if (!output || paths.length < 2) throw Error("Supply output and at least two terminal evidence files");
type Evidence = {
  universeSha256: string; termsSha256: string | string[]; assumption: string;
  marks: { event: { security_id: string } }[]; failures: unknown[];
};
const inputs = paths.map(path => JSON.parse(readFileSync(path, "utf8")) as Evidence);
const first = inputs[0];
if (inputs.some(input => input.universeSha256 !== first.universeSha256 ||
  input.assumption !== first.assumption || input.failures.length)) throw Error("Incompatible terminal evidence");
const marks = inputs.flatMap(input => input.marks);
if (new Set(marks.map(mark => mark.event.security_id)).size !== marks.length) throw Error("Duplicate terminal evidence");
const evidence = { universeSha256: first.universeSha256, termsSha256: inputs.flatMap(input => input.termsSha256),
  marks, failures: [], assumption: first.assumption };
writeFileSync(output, JSON.stringify(evidence, null, 2));
console.log(JSON.stringify({ marks: marks.length }));
