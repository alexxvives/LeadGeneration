#!/usr/bin/env node
/**
 * Bundle and run every scripts/tests/*.test.ts file.
 * Uses esbuild so `@/` aliases resolve the same way as the Next app.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const esbuild = require("esbuild");

const root = process.cwd();
const testDir = join(root, "scripts/tests");
const outDir = join(root, ".tmp-unit-tests");
mkdirSync(outDir, { recursive: true });

const files = readdirSync(testDir)
  .filter((f) => f.endsWith(".test.ts"))
  .sort();

if (files.length === 0) {
  console.error("No unit tests found in scripts/tests");
  process.exit(1);
}

let failed = 0;
for (const file of files) {
  const entry = join(testDir, file);
  const outfile = join(outDir, file.replace(/\.ts$/, ".mjs"));
  process.stdout.write(`\n── ${file} ──\n`);
  try {
    await esbuild.build({
      entryPoints: [entry],
      bundle: true,
      platform: "node",
      format: "esm",
      tsconfig: join(root, "tsconfig.json"),
      outfile,
      external: ["node:*", "cloudflare:*", "nodemailer"],
      logLevel: "error",
    });
  } catch (err) {
    failed++;
    console.error(`BUILD FAIL ${file}`);
    console.error(err);
    continue;
  }
  const run = spawnSync(
    process.execPath,
    ["--experimental-sqlite", outfile],
    { stdio: "inherit", env: process.env },
  );
  if (run.status !== 0) {
    failed++;
    console.error(`FAIL ${file} (exit ${run.status ?? "signal"})`);
  }
}

if (failed > 0) {
  console.error(`\n${failed} test file(s) failed`);
  process.exit(1);
}
console.log(`\nAll ${files.length} unit test files passed`);
