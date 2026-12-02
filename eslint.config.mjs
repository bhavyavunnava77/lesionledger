import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    ".next-build/**", // the production build (NEXT_DIST_DIR), generated
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Tools, Python and data are not part of the app.
    ".tools/**",
    ".venv/**",
    "webdata/**",
    "data/**",
    "results/**",
    // The competition film: its own package, with its own dependencies (video/README.md).
    "video/**",
    // The stage deck's build tooling (CommonJS, run by hand: docs/deck/build.js).
    "docs/deck/**",
  ]),
]);

export default eslintConfig;
