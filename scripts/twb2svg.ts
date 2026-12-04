// Usage: npm run twb2svg -- <input.twb> [output.svg]
import { readFileSync, writeFileSync } from "node:fs";
import { parseTwb } from "../src/twb/parse.ts";
import { toSvg } from "../src/twb/svg.ts";

const [input, output = input?.replace(/\.twb$/i, "") + ".svg"] = process.argv.slice(2);
if (!input) {
  console.error("usage: twb2svg <input.twb> [output.svg]");
  process.exit(2);
}

const doc = parseTwb(new Uint8Array(readFileSync(input)));
writeFileSync(output, toSvg(doc));
for (const warning of doc.warnings) console.warn(`warning: ${warning}`);
console.log(`${output}: ${doc.strokes.length} strokes`);
