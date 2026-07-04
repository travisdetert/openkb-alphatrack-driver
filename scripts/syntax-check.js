#!/usr/bin/env node
// "type-check equivalent" for a plain-JS project: parse every source file with
// `node --check` so syntax errors are caught in CI. Exits non-zero on first failure.
const { execFileSync } = require('child_process');
const { readdirSync, statSync } = require('fs');
const { join } = require('path');

const IGNORE = new Set(['node_modules', 'dist', '.git']);

function collect(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (IGNORE.has(entry)) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) collect(full, out);
    else if (entry.endsWith('.js')) out.push(full);
  }
  return out;
}

const files = collect(process.cwd());
let failed = 0;
for (const file of files) {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  } catch (e) {
    failed++;
    process.stderr.write(`✗ ${file}\n${e.stderr || e.message}\n`);
  }
}

if (failed) {
  console.error(`\nsyntax-check: ${failed} file(s) failed`);
  process.exit(1);
}
console.log(`syntax-check: ${files.length} file(s) OK`);
