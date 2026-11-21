import { runMappingBenchmark } from "./run-mapping-benchmark";

try {
  await runMappingBenchmark(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : "Mapping evaluation failed");
  process.exitCode = 1;
}
