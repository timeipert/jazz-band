// Reads a file of irealb:// links the way the Library view does and reports what is playable.
import { readFileSync } from "node:fs";
import { readIreal } from "../src/songs/ireal";
import { chartToPiece } from "../src/songs/library";

const result = readIreal(readFileSync(process.argv[2], "utf8"));
const failed: { title: string; reason: string }[] = [...result.skipped];
let ok = 0;
for (const chart of result.charts) {
  try {
    chartToPiece(chart, []);
    ok++;
  } catch (err) {
    failed.push({ title: chart.title, reason: err instanceof Error ? err.message : String(err) });
  }
}
console.log(`${ok} playable, ${failed.length} not read, ${result.charts.length} charts read`);
const reasons = new Map<string, number>();
for (const f of failed) {
  const key = f.reason.replace(/^Bar \d+/, "Bar n");
  reasons.set(key, (reasons.get(key) ?? 0) + 1);
}
console.log([...reasons].sort((a, b) => b[1] - a[1]).slice(0, 15));
console.log(failed.slice(0, 12));
