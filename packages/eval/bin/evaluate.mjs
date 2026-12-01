// Node entry for the evaluation script (STY-FR-40). @sentry-ext/core is TypeScript that imports
// "?raw" text lists and JSON, exactly as the extension's Vite build does, so it is loaded through
// Vite's module runner rather than plain Node: the evaluation runs the same code, not a copy.
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const { module } = await runnerImport(cli, { configFile: false, logLevel: "error" });
process.exitCode = await module.main(process.argv.slice(2));
