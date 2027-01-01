/**
 * End-to-end tests for the built annotate-returns CLI binary.
 *
 * Copies the committed fixture tree into a temporary directory, runs
 * `dist/cli.js` against the copy, asserts every produced file matches its
 * `expected/` counterpart, and type-checks the produced output with the
 * fixture's own tsconfig. Skips with a clear message when `dist/cli.js` has
 * not been built yet.
 */

import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const PACKAGE_DIR = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const FIXTURES_DIR = join(PACKAGE_DIR, 'fixtures');
const CLI_PATH = join(PACKAGE_DIR, 'dist', 'cli.js');
const TSC_PATH = createRequire(import.meta.url).resolve('typescript/lib/tsc.js');
const CLI_BUILT = existsSync(CLI_PATH);

if (!CLI_BUILT) {
  process.stderr.write(`Skipping CLI fixture tests: ${CLI_PATH} not found. Run "bun run build" first.\n`);
}

/**
 * List fixture case directories that contain an `input/` folder.
 *
 * @returns {string[]} Sorted case directory names.
 */
function listCases(): string[] {
  return readdirSync(FIXTURES_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => existsSync(join(FIXTURES_DIR, name, 'input')))
    .sort();
}

/**
 * Recursively list files under a directory as paths relative to it.
 *
 * @param {string} dir - Directory to walk.
 *
 * @returns {string[]} Sorted relative file paths.
 */
function listFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => {
      const fullPath = join(dir, entry.name);
      return entry.isDirectory() ? listFiles(fullPath).map((child) => join(entry.name, child)) : [entry.name];
    })
    .sort();
}

/**
 * Normalize line endings so comparisons work across platforms.
 *
 * @param {string} content - Raw file content.
 *
 * @returns {string} Content with `\r\n` replaced by `\n`.
 */
function normalize(content: string): string {
  return content.replace(/\r\n/g, '\n');
}

describe.skipIf(!CLI_BUILT)('built CLI against the fixture tree', () => {
  let tempDir: string;

  beforeAll(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'annotate-cli-'));
    cpSync(FIXTURES_DIR, tempDir, { recursive: true });
    execFileSync(process.execPath, [CLI_PATH, '--tsconfig', 'tsconfig.json', '.'], { cwd: tempDir, stdio: 'pipe' });
  });

  afterAll(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  it.each(listCases())('annotates every %s input to match expected/', (caseName) => {
    for (const file of listFiles(join(tempDir, caseName, 'input'))) {
      const produced = normalize(readFileSync(join(tempDir, caseName, 'input', file), 'utf-8'));
      const expected = normalize(readFileSync(join(FIXTURES_DIR, caseName, 'expected', file), 'utf-8'));

      expect(produced, `${caseName}/${file}`).toBe(expected);
    }
  });

  it('type-checks the annotated fixture', () => {
    expect(() =>
      execFileSync(process.execPath, [TSC_PATH, '--noEmit', '-p', join(tempDir, 'tsconfig.json')], { stdio: 'pipe' })
    ).not.toThrow();
  });
});
