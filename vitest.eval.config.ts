import { defineConfig } from "vitest/config";
import path from "node:path";

// Evaluations, not tests: they read the built cases (webdata/, not in git), measure what the
// rules do and write a record to docs/. Run with `npm run evaluate`; they are not part of CI.
export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  test: { environment: "node", include: ["evaluation/**/*.eval.ts"], testTimeout: 120_000 },
});
