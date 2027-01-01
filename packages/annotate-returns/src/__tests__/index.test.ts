/**
 * Tests for the annotate() function and its internal helpers.
 *
 * Uses real temporary directories so ts-morph can read files from disk.
 * Covers all branches: missing tsconfig, no file matches, annotation
 * pipeline, dry-run, backup (including the silent-fail path), exclude
 * patterns, complex generic return types, JSDoc without `@returns`, and
 * the processSourceFile error-handling path.
 */

import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Project } from 'ts-morph';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import { annotate } from '../index.ts';

// ---------------------------------------------------------------------------
// Test fixtures
// ---------------------------------------------------------------------------

/** Minimal valid tsconfig content for test projects. */
const TSCONFIG = JSON.stringify({ compilerOptions: { target: 'ESNext', module: 'ESNext', strict: true } }, null, 2);

/** A function with a `@returns` tag and no explicit return type — should be annotated. */
const GREET_SRC = [
  '/**',
  ' * Say hello.',
  ' * @returns {string}',
  ' */',
  'export function greet() {',
  "  return 'hello';",
  '}',
].join('\n');

/** A function that already has an explicit return type — should be skipped. */
const ALREADY_SRC = [
  '/**',
  ' * Already typed.',
  ' * @returns {number}',
  ' */',
  'export function already(): number {',
  '  return 42;',
  '}',
].join('\n');

/** A function with no JSDoc at all — should be skipped. */
const NO_JSDOC_SRC = ['export function noop() {', '  return true;', '}'].join('\n');

/** A function with JSDoc that has no `@returns` tag at all — skips the returnsTag branch. */
const JSDOC_NO_RETURNS_SRC = [
  '/**',
  ' * A helper with only a @param tag.',
  ' * @param {string} name - The name.',
  ' */',
  'export function sayHi(name: string) {',
  '  return `Hi ${name}`;',
  '}',
].join('\n');

/** A function whose `@returns` tag has no {Type} block — regex match fails and should be skipped. */
const NO_TYPE_IN_RETURNS_SRC = [
  '/**',
  ' * Returns something.',
  ' * @returns The value',
  ' */',
  'export function getValue() {',
  '  return 1;',
  '}',
].join('\n');

// ---------------------------------------------------------------------------
// Setup / teardown
// ---------------------------------------------------------------------------

let tmpDir: string;

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), 'annotate-test-'));
});

afterEach(() => {
  rmSync(tmpDir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

/**
 * Writes a fixture file to the temporary directory and returns its path.
 *
 * @param {string} name - Filename relative to the temp directory.
 * @param {string} content - File content to write.
 *
 * @returns {string} Absolute path to the written file.
 */
function writeFixture(name: string, content: string): string {
  const path = join(tmpDir, name);
  writeFileSync(path, content, 'utf-8');
  return path;
}

/**
 * Type-check a fixture file in a fresh ts-morph project and collect its
 * diagnostic messages.
 *
 * @param {string} filePath - Absolute path to the file to type-check.
 *
 * @returns {string[]} Diagnostic messages, empty when the file type-checks cleanly.
 */
function auditDiagnostics(filePath: string): string[] {
  const project = new Project({ tsConfigFilePath: join(tmpDir, 'tsconfig.json'), skipAddingFilesFromTsConfig: true });
  project.addSourceFileAtPath(filePath);

  return project
    .getSourceFiles()
    .flatMap((sourceFile) => sourceFile.getPreEmitDiagnostics())
    .map((diagnostic) => diagnostic.getMessageText().toString());
}

// ---------------------------------------------------------------------------
// Edge cases
// ---------------------------------------------------------------------------

describe('annotate() — edge cases (missing configs)', () => {
  it('should return empty when tsconfig does not exist', async () => {
    const result = await annotate({ tsconfig: join(tmpDir, 'missing.json') });
    expect(result.filesProcessed).toBe(0);
    expect(result.filesUpdated).toBe(0);
    expect(result.filesFailed).toBe(0);
    expect(result.typesAnnotated).toBe(0);
    expect(result.files).toHaveLength(0);
  });

  it('should return empty when no files match the include patterns', async () => {
    writeFixture('tsconfig.json', TSCONFIG);
    const result = await annotate({
      tsconfig: join(tmpDir, 'tsconfig.json'),
      include: [join(tmpDir, 'nomatch/**/*.ts')],
    });
    expect(result.filesProcessed).toBe(0);
    expect(result.filesUpdated).toBe(0);
  });

  it('should throw if tsconfig is malformed', async () => {
    writeFixture('bad.json', '{ bad json }');
    await expect(annotate({ tsconfig: join(tmpDir, 'bad.json') })).rejects.toThrow(
      'Invalid or malformed tsconfig file'
    );
  });

  it('should throw if .js file is explicitly included', async () => {
    writeFixture('tsconfig.json', TSCONFIG);
    await expect(
      annotate({ tsconfig: join(tmpDir, 'tsconfig.json'), include: [join(tmpDir, 'foo.js')] })
    ).rejects.toThrow('Tool works with TypeScript (.ts, .tsx) files only.');
  });

  it('should throw if a .js file is matched by a glob (via allowJs)', async () => {
    writeFixture('tsconfig.json', JSON.stringify({ compilerOptions: { allowJs: true } }));
    writeFixture('test.js', 'function foo() {}');
    await expect(
      annotate({ tsconfig: join(tmpDir, 'tsconfig.json'), include: [join(tmpDir, '**/*.*')] })
    ).rejects.toThrow('Found JS file:');
  });

  it('should automatically append glob when a directory is passed in include', async () => {
    writeFixture('tsconfig.json', TSCONFIG);
    mkdirSync(join(tmpDir, 'mydir'), { recursive: true });
    writeFixture('mydir/test.ts', GREET_SRC);
    const result = await annotate({ tsconfig: join(tmpDir, 'tsconfig.json'), include: [join(tmpDir, 'mydir')] });
    expect(result.filesProcessed).toBe(1);
  });

  it('should append glob for directory includes ending with a trailing slash', async () => {
    writeFixture('tsconfig.json', TSCONFIG);
    mkdirSync(join(tmpDir, 'mydir'), { recursive: true });
    writeFixture('mydir/test.ts', GREET_SRC);
    const result = await annotate({ tsconfig: join(tmpDir, 'tsconfig.json'), include: [tmpDir + '/mydir/'] });
    expect(result.filesProcessed).toBe(1);
  });

  it('should cleanly ignore globs or non-existent paths when trying to expand directories', async () => {
    writeFixture('tsconfig.json', TSCONFIG);
    const result = await annotate({
      tsconfig: join(tmpDir, 'tsconfig.json'),
      include: [join(tmpDir, 'nonexistent/**/*.ts')],
    });
    expect(result.filesProcessed).toBe(0);
  });
});

describe('annotate() — edge cases (invalid tags)', () => {
  it('should skip functions with JSDoc that has no @returns tag', async () => {
    writeFixture('tsconfig.json', TSCONFIG);
    writeFixture('noreturn.ts', JSDOC_NO_RETURNS_SRC);

    const result = await annotate({ tsconfig: join(tmpDir, 'tsconfig.json'), include: [join(tmpDir, 'noreturn.ts')] });

    expect(result.filesProcessed).toBe(1);
    expect(result.filesUpdated).toBe(0);
    expect(result.typesAnnotated).toBe(0);
  });

  it('should skip functions whose @returns tag has no {Type} block', async () => {
    writeFixture('tsconfig.json', TSCONFIG);
    writeFixture('notype.ts', NO_TYPE_IN_RETURNS_SRC);

    const result = await annotate({ tsconfig: join(tmpDir, 'tsconfig.json'), include: [join(tmpDir, 'notype.ts')] });

    expect(result.filesProcessed).toBe(1);
    expect(result.filesUpdated).toBe(0);
    expect(result.typesAnnotated).toBe(0);
  });
});

describe('annotate() — edge cases (errors)', () => {
  it('should record filesFailed and an error message when processing throws', async () => {
    writeFixture('tsconfig.json', TSCONFIG);
    writeFixture('greet.ts', GREET_SRC);

    // Mock SourceFile.save to throw so the catch branch in processSourceFile is exercised.
    const tsMorph = await import('ts-morph');
    vi.spyOn(tsMorph.SourceFile.prototype, 'save').mockRejectedValue(new Error('disk full'));

    const result = await annotate({ tsconfig: join(tmpDir, 'tsconfig.json'), include: [join(tmpDir, 'greet.ts')] });

    expect(result.filesFailed).toBe(1);
    expect(result.files[0].failed).toBe(true);
    expect(result.files[0].error).toBe('disk full');
  });

  it('should stringify non-Error thrown values in the error message', async () => {
    writeFixture('tsconfig.json', TSCONFIG);
    writeFixture('greet.ts', GREET_SRC);

    const tsMorph = await import('ts-morph');
    vi.spyOn(tsMorph.SourceFile.prototype, 'save').mockRejectedValue('string error');

    const result = await annotate({ tsconfig: join(tmpDir, 'tsconfig.json'), include: [join(tmpDir, 'greet.ts')] });

    expect(result.filesFailed).toBe(1);
    expect(result.files[0].error).toBe('string error');
  });
});

// ---------------------------------------------------------------------------
// Annotation pipeline
// ---------------------------------------------------------------------------

describe('annotate() — annotation pipeline', () => {
  it('should add return type from @returns tag', async () => {
    writeFixture('tsconfig.json', TSCONFIG);
    writeFixture('greet.ts', GREET_SRC);

    const result = await annotate({ tsconfig: join(tmpDir, 'tsconfig.json'), include: [join(tmpDir, 'greet.ts')] });

    expect(result.filesProcessed).toBe(1);
    expect(result.filesUpdated).toBe(1);
    expect(result.typesAnnotated).toBe(1);
    expect(result.files[0].annotations[0].name).toBe('greet');
    expect(result.files[0].annotations[0].returnType).toBe('string');

    const modified = readFileSync(join(tmpDir, 'greet.ts'), 'utf-8');
    expect(modified).toContain('greet(): string');
  });

  it('should skip already-annotated functions', async () => {
    writeFixture('tsconfig.json', TSCONFIG);
    writeFixture('already.ts', ALREADY_SRC);

    const result = await annotate({ tsconfig: join(tmpDir, 'tsconfig.json'), include: [join(tmpDir, 'already.ts')] });

    expect(result.filesProcessed).toBe(1);
    expect(result.filesUpdated).toBe(0);
    expect(result.typesAnnotated).toBe(0);
  });

  it('should skip functions without JSDoc', async () => {
    writeFixture('tsconfig.json', TSCONFIG);
    writeFixture('nojsdoc.ts', NO_JSDOC_SRC);

    const result = await annotate({ tsconfig: join(tmpDir, 'tsconfig.json'), include: [join(tmpDir, 'nojsdoc.ts')] });

    expect(result.filesProcessed).toBe(1);
    expect(result.filesUpdated).toBe(0);
    expect(result.typesAnnotated).toBe(0);
  });

  it('should process multiple files and aggregate counts correctly', async () => {
    writeFixture('tsconfig.json', TSCONFIG);
    writeFixture('greet.ts', GREET_SRC);
    writeFixture('already.ts', ALREADY_SRC);
    writeFixture('nojsdoc.ts', NO_JSDOC_SRC);

    const result = await annotate({ tsconfig: join(tmpDir, 'tsconfig.json'), include: [join(tmpDir, '*.ts')] });

    expect(result.filesProcessed).toBe(3);
    expect(result.filesUpdated).toBe(1);
    expect(result.typesAnnotated).toBe(1);
  });

  it('should invoke onProgress callback for each file', async () => {
    writeFixture('tsconfig.json', TSCONFIG);
    writeFixture('greet.ts', GREET_SRC);
    writeFixture('already.ts', ALREADY_SRC);
    writeFixture('nojsdoc.ts', NO_JSDOC_SRC);

    const onProgress = vi.fn();

    await annotate({ tsconfig: join(tmpDir, 'tsconfig.json'), include: [join(tmpDir, '*.ts')], onProgress });

    expect(onProgress).toHaveBeenCalledTimes(3);

    // Each call should provide file, current, and total
    const calls = onProgress.mock.calls.map(([info]) => [info.current, info.total, info.file.split('/').pop()]);
    expect(calls).toEqual([
      [1, 3, 'already.ts'],
      [2, 3, 'greet.ts'],
      [3, 3, 'nojsdoc.ts'],
    ]);
  });
});

// ---------------------------------------------------------------------------
// Dry-run & backup
// ---------------------------------------------------------------------------

describe('annotate() — dry-run & backup', () => {
  it('should not modify files on disk in dry-run mode', async () => {
    writeFixture('tsconfig.json', TSCONFIG);
    writeFixture('greet.ts', GREET_SRC);
    const original = readFileSync(join(tmpDir, 'greet.ts'), 'utf-8');

    const result = await annotate({
      tsconfig: join(tmpDir, 'tsconfig.json'),
      include: [join(tmpDir, 'greet.ts')],
      dryRun: true,
    });

    expect(result.filesUpdated).toBe(1);
    const after = readFileSync(join(tmpDir, 'greet.ts'), 'utf-8');
    expect(after).toBe(original);
  });

  it('should create .bak files before modifying when backup is enabled', async () => {
    writeFixture('tsconfig.json', TSCONFIG);
    writeFixture('greet.ts', GREET_SRC);

    await annotate({ tsconfig: join(tmpDir, 'tsconfig.json'), include: [join(tmpDir, 'greet.ts')], backup: true });

    const bakPath = join(tmpDir, 'greet.ts.bak');
    expect(existsSync(bakPath)).toBe(true);

    const bakContent = readFileSync(bakPath, 'utf-8');
    expect(bakContent).toContain('@returns {string}');
    expect(bakContent).not.toContain('greet(): string');
  });
});

// ---------------------------------------------------------------------------
// Tsconfig discovery (walk-up and subdirectory scanning)
// ---------------------------------------------------------------------------

describe('annotate() — tsconfig discovery', () => {
  let walkDir: string;
  let originalCwd: string;

  beforeEach(() => {
    originalCwd = process.cwd();
    walkDir = mkdtempSync(join(tmpdir(), 'annotate-walk-'));
  });

  afterEach(() => {
    process.chdir(originalCwd);
    rmSync(walkDir, { recursive: true, force: true });
  });

  it('should find tsconfig by walking up from include directory', async () => {
    // Create subdir/ inside walkDir; put tsconfig at walkDir/ level
    const subDir = join(walkDir, 'subproject');
    mkdirSync(subDir, { recursive: true });
    writeFileSync(join(walkDir, 'tsconfig.json'), TSCONFIG, 'utf-8');
    writeFileSync(join(subDir, 'greet.ts'), GREET_SRC, 'utf-8');

    // chdir to subDir so tsconfig.json resolves to a nonexistent path
    process.chdir(subDir);

    // Include the file with a relative path — code will resolve it, fail to
    // find tsconfig at CWD, then walk up to walkDir/ where tsconfig.json lives
    const result = await annotate({ include: ['greet.ts'] });

    expect(result.filesProcessed).toBe(1);
    expect(result.filesUpdated).toBe(1);
    expect(result.typesAnnotated).toBe(1);
  });

  it('should find tsconfig in subdirectory when using default includes', async () => {
    // chdir to walkDir so tsconfig.json resolves to a nonexistent path
    process.chdir(walkDir);

    // Entries without a tsconfig exercise the skip branches of the scan:
    // hidden dirs and ignore dirs are skipped, and regular dirs without a
    // tsconfig fall through to the next entry. Named so they sort before the
    // matching directory, ensuring every branch is visited.
    mkdirSync(join(walkDir, '.hidden'), { recursive: true });
    mkdirSync(join(walkDir, 'node_modules'), { recursive: true });
    mkdirSync(join(walkDir, 'empty'), { recursive: true });

    // Create a subdirectory one level deep with its own tsconfig.json
    const appsDir = join(walkDir, 'zapps');
    mkdirSync(appsDir, { recursive: true });
    writeFileSync(join(appsDir, 'tsconfig.json'), TSCONFIG, 'utf-8');
    writeFileSync(join(appsDir, 'greet.ts'), GREET_SRC, 'utf-8');

    // Default includes (no include option) -> scans CWD subdirectories for tsconfig
    const result = await annotate({});

    expect(result.filesProcessed).toBe(1);
    expect(result.filesUpdated).toBe(1);
    expect(result.typesAnnotated).toBe(1);
  });

  it('should return empty when walking up from include dirs reaches the filesystem root', async () => {
    // chdir to walkDir (no tsconfig.json anywhere above it) and include a
    // real file there, so tsconfig discovery walks up to the root and gives up.
    process.chdir(walkDir);
    writeFileSync(join(walkDir, 'greet.ts'), GREET_SRC, 'utf-8');

    const result = await annotate({ include: [join(walkDir, 'greet.ts')] });

    expect(result.filesProcessed).toBe(0);
    expect(result.filesUpdated).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Exclude patterns & complex return types
// ---------------------------------------------------------------------------

describe('annotate() — exclude patterns', () => {
  it('should exclude files matching exclude patterns', async () => {
    writeFixture('tsconfig.json', TSCONFIG);
    writeFixture('greet.ts', GREET_SRC);
    writeFixture('already.ts', ALREADY_SRC);

    const result = await annotate({
      tsconfig: join(tmpDir, 'tsconfig.json'),
      include: [join(tmpDir, '*.ts')],
      exclude: [join(tmpDir, 'greet.ts')],
    });

    expect(result.filesProcessed).toBe(1);
    expect(result.filesUpdated).toBe(0);
  });

  it('should exclude nested files matching glob patterns at any depth', async () => {
    writeFixture('tsconfig.json', TSCONFIG);
    writeFixture('greet.ts', GREET_SRC);
    mkdirSync(join(tmpDir, 'src/nested/deep'), { recursive: true });
    writeFixture('src/util.test.ts', GREET_SRC);
    writeFixture('src/nested/deep/util.test.ts', GREET_SRC);

    const result = await annotate({
      tsconfig: join(tmpDir, 'tsconfig.json'),
      include: [join(tmpDir, '**/*.ts')],
      exclude: [join(tmpDir, 'src/**/*.test.ts')],
    });

    expect(result.filesProcessed).toBe(1);
    expect(result.filesUpdated).toBe(1);
  });
});

describe('annotate() — gitignore patterns', () => {
  it('should exclude files matching gitignore patterns', async () => {
    writeFixture('tsconfig.json', TSCONFIG);
    writeFixture('.gitignore', ['generated/', 'notes.ts', 'util', '*.test.ts'].join('\n'));
    writeFixture('greet.ts', GREET_SRC);
    writeFixture('notes.ts', GREET_SRC);
    writeFixture('util.ts', GREET_SRC);
    writeFixture('util.test.ts', GREET_SRC);
    mkdirSync(join(tmpDir, 'generated'), { recursive: true });
    writeFixture('generated/gen.ts', GREET_SRC);

    const result = await annotate({
      tsconfig: join(tmpDir, 'tsconfig.json'),
      include: [
        join(tmpDir, 'greet.ts'),
        join(tmpDir, 'notes.ts'),
        join(tmpDir, 'util.ts'),
        join(tmpDir, 'util.test.ts'),
        join(tmpDir, 'generated/gen.ts'),
      ],
    });

    expect(result.filesProcessed).toBe(1);
    expect(result.filesUpdated).toBe(1);
  });

  it('should not apply gitignore patterns to files outside the gitignore directory', async () => {
    const originalCwd = process.cwd();
    const projectDir = join(tmpDir, 'project');
    const outsideDir = join(tmpDir, 'tmp', 'outside');
    mkdirSync(projectDir, { recursive: true });
    mkdirSync(outsideDir, { recursive: true });
    writeFileSync(join(projectDir, '.gitignore'), 'tmp/\n', 'utf-8');
    writeFileSync(join(projectDir, 'tsconfig.json'), TSCONFIG, 'utf-8');
    writeFileSync(join(outsideDir, 'greet.ts'), GREET_SRC, 'utf-8');

    try {
      process.chdir(projectDir);

      // A glob include searches from CWD, so the owning `.gitignore` is
      // projectDir's. The fixture lives outside it under a `/tmp/` segment
      // that must not match the project's own `tmp/` rule.
      const result = await annotate({
        tsconfig: join(projectDir, 'tsconfig.json'),
        include: [join(outsideDir, '*.ts')],
      });

      expect(result.filesProcessed).toBe(1);
      expect(result.filesUpdated).toBe(1);
    } finally {
      process.chdir(originalCwd);
    }
  });
});

describe('annotate() — complex types', () => {
  it('should handle Promise<User[]> return type', async () => {
    writeFixture('tsconfig.json', TSCONFIG);
    writeFixture(
      'users.ts',
      [
        'interface User { id: number; }',
        '/**',
        ' * Get users.',
        ' * @returns {Promise<User[]>}',
        ' */',
        'export async function getUsers() {',
        '  return [];',
        '}',
      ].join('\n')
    );

    const result = await annotate({ tsconfig: join(tmpDir, 'tsconfig.json'), include: [join(tmpDir, 'users.ts')] });

    expect(result.filesUpdated).toBe(1);
    expect(result.files[0].annotations[0].returnType).toBe('Promise<User[]>');
    const modified = readFileSync(join(tmpDir, 'users.ts'), 'utf-8');
    expect(modified).toContain('getUsers(): Promise<User[]>');
  });

  it('should handle Record<string, number> return type', async () => {
    writeFixture('tsconfig.json', TSCONFIG);
    writeFixture(
      'data.ts',
      [
        '/**',
        ' * Get data.',
        ' * @returns {Record<string, number>}',
        ' */',
        'export function getData() {',
        '  return {};',
        '}',
      ].join('\n')
    );

    const result = await annotate({ tsconfig: join(tmpDir, 'tsconfig.json'), include: [join(tmpDir, 'data.ts')] });

    expect(result.filesUpdated).toBe(1);
    expect(result.files[0].annotations[0].returnType).toBe('Record<string, number>');
    const modified = readFileSync(join(tmpDir, 'data.ts'), 'utf-8');
    expect(modified).toContain('getData(): Record<string, number>');
  });
});

// ---------------------------------------------------------------------------
// Inline object return types (brace-balanced JSDoc extraction)
// ---------------------------------------------------------------------------

describe('annotate() — inline object return types', () => {
  it('should keep the closing brace of an inline object return type', async () => {
    writeFixture('tsconfig.json', TSCONFIG);
    const file = writeFixture(
      'job.ts',
      [
        'interface Job {',
        '  id: number;',
        '}',
        '/**',
        ' * Job detail hook.',
        ' * @returns {{ detail: Job | null; missing: boolean }}',
        ' */',
        'export function useJobDetail() {',
        '  return { detail: null, missing: false };',
        '}',
      ].join('\n')
    );

    const result = await annotate({ tsconfig: join(tmpDir, 'tsconfig.json'), include: [file] });

    expect(result.filesUpdated).toBe(1);
    expect(result.files[0].annotations[0].returnType).toBe('{ detail: Job | null; missing: boolean }');

    const modified = readFileSync(file, 'utf-8');
    expect(modified).toContain('useJobDetail(): { detail: Job | null; missing: boolean } {');
    expect(auditDiagnostics(file)).toEqual([]);
  });

  it('should keep the closing brace when an inline object type has a callback field', async () => {
    writeFixture('tsconfig.json', TSCONFIG);
    const file = writeFixture(
      'download.ts',
      [
        '/**',
        ' * Download state hook.',
        ' * @returns {{ busy: boolean; pct: number; error: string | null; start: () => Promise<void> }}',
        ' */',
        'export function useModelDownload() {',
        '  return { busy: false, pct: 0, error: null, start: async () => {} };',
        '}',
      ].join('\n')
    );

    const result = await annotate({ tsconfig: join(tmpDir, 'tsconfig.json'), include: [file] });

    expect(result.filesUpdated).toBe(1);
    expect(result.files[0].annotations[0].returnType).toBe(
      '{ busy: boolean; pct: number; error: string | null; start: () => Promise<void> }'
    );

    const modified = readFileSync(file, 'utf-8');
    expect(modified).toContain(
      'useModelDownload(): { busy: boolean; pct: number; error: string | null; start: () => Promise<void> } {'
    );
    expect(auditDiagnostics(file)).toEqual([]);
  });

  it('should extract a multi-line object type without leaking JSDoc asterisks', async () => {
    writeFixture('tsconfig.json', TSCONFIG);
    const file = writeFixture(
      'download-multiline.ts',
      [
        '/**',
        ' * Download state hook.',
        ' *',
        ' * @returns {{',
        ' *   busy: boolean;',
        ' *   pct: number;',
        ' *   error: string | null;',
        ' *   start: () => Promise<void>;',
        ' * }}',
        ' */',
        'export function useModelDownload() {',
        '  return { busy: false, pct: 0, error: null, start: async () => {} };',
        '}',
      ].join('\n')
    );

    const result = await annotate({ tsconfig: join(tmpDir, 'tsconfig.json'), include: [file] });

    expect(result.filesUpdated).toBe(1);
    expect(result.files[0].annotations[0].returnType).toBe(
      '{ busy: boolean; pct: number; error: string | null; start: () => Promise<void>; }'
    );

    const modified = readFileSync(file, 'utf-8');
    expect(modified).toContain(
      'useModelDownload(): { busy: boolean; pct: number; error: string | null; start: () => Promise<void>; } {'
    );
    expect(auditDiagnostics(file)).toEqual([]);
  });

  it('should skip an empty type block and an unbalanced one', async () => {
    writeFixture('tsconfig.json', TSCONFIG);
    writeFixture(
      'empty.ts',
      ['/**', ' * Empty type.', ' * @returns {}', ' */', 'export function empty() {', '  return null;', '}'].join('\n')
    );
    writeFixture(
      'unbalanced.ts',
      [
        '/**',
        ' * Unbalanced type.',
        ' * @returns {{ a: string }',
        ' */',
        'export function unbalanced() {',
        '  return { a: "x" };',
        '}',
      ].join('\n')
    );

    const result = await annotate({
      tsconfig: join(tmpDir, 'tsconfig.json'),
      include: [join(tmpDir, 'empty.ts'), join(tmpDir, 'unbalanced.ts')],
    });

    expect(result.filesUpdated).toBe(0);
    expect(result.typesAnnotated).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// React JSX return annotations
// ---------------------------------------------------------------------------

describe('annotate() — JSX return annotations', () => {
  it('should add a type-only JSX import from react when JSX is not in scope', async () => {
    writeFixture('tsconfig.json', TSCONFIG);
    const file = writeFixture(
      'badge.ts',
      [
        '/**',
        ' * Render a badge.',
        ' * @returns {JSX.Element}',
        ' */',
        'export function renderBadge() {',
        '  return null as unknown as JSX.Element;',
        '}',
      ].join('\n')
    );

    const result = await annotate({ tsconfig: join(tmpDir, 'tsconfig.json'), include: [file] });

    expect(result.filesUpdated).toBe(1);
    const modified = readFileSync(file, 'utf-8');
    expect(modified).toMatch(/import type \{ JSX \} from ['"]react['"];/);
    expect(modified).toContain('renderBadge(): JSX.Element {');
    expect(modified.match(/from ['"]react['"]/g)).toHaveLength(1);
  });

  it('should merge JSX into an existing type-only react import', async () => {
    writeFixture('tsconfig.json', TSCONFIG);
    const file = writeFixture(
      'panel.ts',
      [
        "import type { FC } from 'react';",
        '/**',
        ' * Render a panel.',
        ' * @returns {JSX.Element}',
        ' */',
        'export function renderPanel() {',
        '  return null as unknown as JSX.Element;',
        '}',
        '',
        'export const Panel: FC = renderPanel;',
      ].join('\n')
    );

    await annotate({ tsconfig: join(tmpDir, 'tsconfig.json'), include: [file] });

    const modified = readFileSync(file, 'utf-8');
    expect(modified).toContain("import type { FC, JSX } from 'react';");
    expect(modified.match(/from ['"]react['"]/g)).toHaveLength(1);
  });

  it('should not add an import when JSX is already imported', async () => {
    writeFixture('tsconfig.json', TSCONFIG);
    const file = writeFixture(
      'card.ts',
      [
        "import type { JSX } from 'react';",
        '/**',
        ' * Render a card.',
        ' * @returns {JSX.Element}',
        ' */',
        'export function renderCard() {',
        '  return null as unknown as JSX.Element;',
        '}',
      ].join('\n')
    );

    await annotate({ tsconfig: join(tmpDir, 'tsconfig.json'), include: [file] });

    const modified = readFileSync(file, 'utf-8');
    expect(modified.match(/import type \{ JSX \} from ['"]react['"]/g)).toHaveLength(1);
    expect(modified).toContain('renderCard(): JSX.Element {');
  });

  it('should not add an import when the global JSX namespace is available', async () => {
    writeFixture('tsconfig.json', TSCONFIG);
    writeFixture(
      'jsx-global.d.ts',
      [
        'export declare const jsxReady: true;',
        'declare global {',
        '  namespace JSX {',
        '    interface Element {',
        '      readonly __jsx: never;',
        '    }',
        '  }',
        '}',
      ].join('\n')
    );
    const file = writeFixture(
      'global.ts',
      [
        "import { jsxReady } from './jsx-global';",
        '/**',
        ' * Render with the global namespace.',
        ' * @returns {JSX.Element}',
        ' */',
        'export function renderGlobal() {',
        '  return jsxReady as unknown as JSX.Element;',
        '}',
      ].join('\n')
    );

    await annotate({ tsconfig: join(tmpDir, 'tsconfig.json'), include: [file] });

    const modified = readFileSync(file, 'utf-8');
    expect(modified).toContain('renderGlobal(): JSX.Element {');
    expect(modified).not.toMatch(/from ['"]react['"]/);
  });

  it('should insert the JSX import after a use client directive', async () => {
    writeFixture('tsconfig.json', TSCONFIG);
    const file = writeFixture(
      'widget.ts',
      [
        "'use client';",
        '',
        '/**',
        ' * Render a client widget.',
        ' * @returns {JSX.Element}',
        ' */',
        'export function renderWidget() {',
        '  return null as unknown as JSX.Element;',
        '}',
      ].join('\n')
    );

    await annotate({ tsconfig: join(tmpDir, 'tsconfig.json'), include: [file] });

    const modified = readFileSync(file, 'utf-8');
    expect(modified.startsWith("'use client';")).toBe(true);
    expect(modified).toMatch(/import type \{ JSX \} from ['"]react['"];/);
    expect(modified).toContain('renderWidget(): JSX.Element {');
  });

  it('should not add a react import to files without JSX annotations', async () => {
    writeFixture('tsconfig.json', TSCONFIG);
    const file = writeFixture('greet.ts', GREET_SRC);

    await annotate({ tsconfig: join(tmpDir, 'tsconfig.json'), include: [file] });

    const modified = readFileSync(file, 'utf-8');
    expect(modified).toContain('greet(): string {');
    expect(modified).not.toMatch(/from ['"]react['"]/);
  });
});
