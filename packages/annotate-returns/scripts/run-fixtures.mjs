#!/usr/bin/env node

/**
 * Run the built annotate-returns CLI against a temporary copy of the fixture
 * tree and diff every produced file against its committed `expected/` output.
 *
 * The committed fixture tree is never modified unless `--update` is passed,
 * which copies the CLI output back into `expected/` so the diff is reviewed
 * in git.
 *
 * Usage:
 *   node scripts/run-fixtures.mjs
 *   node scripts/run-fixtures.mjs --update
 */

import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const fixturesDir = join(packageDir, 'fixtures');
const cliPath = join(packageDir, 'dist', 'cli.js');
const updateMode = process.argv.includes('--update');

/**
 * Normalize line endings so comparisons work across Windows and POSIX.
 *
 * @param {string} content - Raw file content.
 *
 * @returns {string} Content with `\r\n` replaced by `\n`.
 */
function normalize(content) {
  return content.replace(/\r\n/g, '\n');
}

/**
 * List the fixture cases that contain an `input/` directory, sorted by name.
 *
 * @returns {string[]} Case directory names.
 */
function listCases() {
  return readdirSync(fixturesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => existsSync(join(fixturesDir, name, 'input')))
    .sort();
}

/**
 * Recursively list files under a directory as paths relative to it.
 *
 * @param {string} dir - Directory to walk.
 *
 * @returns {string[]} Sorted relative file paths.
 */
function listFiles(dir) {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => {
      const fullPath = join(dir, entry.name);
      return entry.isDirectory() ? listFiles(fullPath).map((child) => join(entry.name, child)) : [entry.name];
    })
    .sort();
}

/**
 * Collect the differences between expected and actual file contents.
 *
 * @param {string} expected - Committed expected content.
 * @param {string} actual   - Content produced by the CLI.
 *
 * @returns {string[]} Per-line diff lines, empty when the contents match.
 */
function diffLines(expected, actual) {
  const expectedLines = expected.split('\n');
  const actualLines = actual.split('\n');
  const length = Math.max(expectedLines.length, actualLines.length);
  const lines = [];

  for (let index = 0; index < length; index++) {
    if (expectedLines[index] === actualLines[index]) continue;

    lines.push(`    line ${index + 1}:`);
    lines.push(`      - ${expectedLines[index] ?? ''}`);
    lines.push(`      + ${actualLines[index] ?? ''}`);
  }

  return lines;
}

/**
 * Run the built CLI against a fresh temp copy of the fixture tree.
 *
 * @returns {string} Absolute path of the temp directory holding the output.
 */
function runCli() {
  const tempDir = mkdtempSync(join(tmpdir(), 'annotate-fixtures-'));
  cpSync(fixturesDir, tempDir, { recursive: true });

  execFileSync(process.execPath, [cliPath, '--tsconfig', 'tsconfig.json', '.'], { cwd: tempDir, stdio: 'pipe' });

  return tempDir;
}

/**
 * Write one produced file back into the committed `expected/` directory.
 *
 * @param {string} expectedPath - Destination path inside `expected/`.
 * @param {string} content      - CLI output to persist.
 */
function writeExpected(expectedPath, content) {
  mkdirSync(dirname(expectedPath), { recursive: true });
  writeFileSync(expectedPath, content, 'utf-8');
}

/**
 * Compare one produced input file against its expected counterpart.
 *
 * @param {string} caseName - Fixture case directory name.
 * @param {string} file     - File path relative to the case `input/` directory.
 * @param {string} tempDir  - Temp directory holding the annotated output.
 *
 * @returns {boolean} True when the case file passes (or was updated).
 */
function checkCaseFile(caseName, file, tempDir) {
  const label = `${caseName}/${file}`;
  const actualPath = join(tempDir, caseName, 'input', file);
  const expectedPath = join(fixturesDir, caseName, 'expected', file);
  const actual = normalize(readFileSync(actualPath, 'utf-8'));

  if (updateMode) {
    writeExpected(expectedPath, actual);
    console.log(`UPDATED ${label}`);
    return true;
  }

  if (!existsSync(expectedPath)) {
    console.log(`FAIL ${label} (missing expected/${file})`);
    return false;
  }

  const expected = normalize(readFileSync(expectedPath, 'utf-8'));
  if (expected !== actual) {
    console.log(`FAIL ${label}`);
    for (const line of diffLines(expected, actual)) {
      console.log(line);
    }
    return false;
  }

  console.log(`PASS ${label}`);
  return true;
}

/**
 * Verify that every expected file has a matching input file.
 *
 * @param {string} caseName - Fixture case directory name.
 *
 * @returns {boolean} True when no expected file is orphaned.
 */
function checkExpectedFiles(caseName) {
  const expectedDir = join(fixturesDir, caseName, 'expected');
  if (!existsSync(expectedDir)) return true;

  const inputDir = join(fixturesDir, caseName, 'input');
  let clean = true;

  for (const file of listFiles(expectedDir)) {
    if (existsSync(join(inputDir, file))) continue;
    console.log(`FAIL ${caseName}/expected/${file} (no matching input file)`);
    clean = false;
  }

  return clean;
}

// Run every fixture case against a shared CLI run and exit non-zero on a mismatch.
function main() {
  if (!existsSync(cliPath)) {
    console.error(`Built CLI not found at ${relative(packageDir, cliPath)}. Run "bun run build" first.`);
    process.exit(1);
  }

  if (!updateMode) {
    console.log('Diffing built CLI output against fixtures/expected:');
  }

  let tempDir;
  try {
    tempDir = runCli();

    let clean = true;
    for (const caseName of listCases()) {
      for (const file of listFiles(join(fixturesDir, caseName, 'input'))) {
        if (!checkCaseFile(caseName, file, tempDir)) {
          clean = false;
        }
      }
      if (!updateMode && !checkExpectedFiles(caseName)) {
        clean = false;
      }
    }

    if (!clean) {
      console.error('\nFixtures did not match. Run "bun run fixtures:update" to regenerate expected/.');
      process.exitCode = 1;
    }
  } finally {
    if (tempDir) {
      rmSync(tempDir, { recursive: true, force: true });
    }
  }
}

main();
