import { runMappingBenchmark } from "./run-mapping-benchmark";

try {
  await runMappingBenchmark(process.argv.slice(2), new URL("../golden-dataset.json", import.meta.url));
} catch (error) {
  console.error(error instanceof Error ? error.message : "Golden dataset evaluation failed");
  process.exitCode = 1;
}
