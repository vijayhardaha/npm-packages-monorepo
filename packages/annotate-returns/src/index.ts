/**
 * CLI tool that adds missing TypeScript return type annotations by reading
 * `@returns {Type}` JSDoc tags and applying them as explicit return types.
 *
 * @module annotate-returns
 */

import { copyFileSync, existsSync, statSync, readFileSync, readdirSync } from 'node:fs';
import { resolve, join, dirname, relative, sep } from 'node:path';

import { Project, SyntaxKind, Node, type SourceFile, type FunctionDeclaration, type Diagnostic } from 'ts-morph';

import type { AnnotateOptions, AnnotateResult, Annotation, FileResult, AnnotateProgress } from './types.ts';

/** Module specifier that provides the React `JSX` namespace type. */
const REACT_MODULE_SPECIFIER = 'react';

/** TypeScript diagnostic code reported when a type namespace cannot be resolved. */
const MISSING_NAMESPACE_DIAGNOSTIC = 2503;

/**
 * Create a `.bak` copy of a file before modification.
 *
 * Silently skips if the source file does not exist or if the copy fails.
 *
 * @param {string} filePath - Absolute path to the file to back up.
 */
function backupFile(filePath: string): void {
  const bakPath = `${filePath}.bak`;

  try {
    copyFileSync(filePath, bakPath);
  } catch {
    // File does not exist or cannot be copied; skip silently.
  }
}

/**
 * Create a ts-morph Project instance configured for scanning.
 *
 * @param {string} tsconfigPath - Resolved absolute path to the tsconfig.json.
 *
 * @returns {Project} A configured Project instance for scanning.
 *
 * @throws {Error} If the tsconfig file is invalid or malformed.
 */
function createProject(tsconfigPath: string): Project {
  try {
    return new Project({ tsConfigFilePath: tsconfigPath, skipAddingFilesFromTsConfig: true });
  } catch {
    throw new Error(`Invalid or malformed tsconfig file: ${tsconfigPath}`);
  }
}

/**
 * Directories automatically excluded from scanning regardless of include patterns.
 */
const IGNORE_DIRS = new Set([
  '.cache',
  '.git',
  '.hg',
  '.next',
  '.nyc_output',
  '.pnp',
  '.svelte-kit',
  '.svn',
  '.turbo',
  '.vitest',
  '.yarn',
  'build',
  'coverage',
  'dist',
  'node_modules',
  'out',
  'vendor',
]);

/**
 * A `.gitignore` file's patterns together with the directory that owns it.
 *
 * @type {GitignoreConfig}
 * @property {string}   baseDir  - Absolute directory containing the `.gitignore`.
 * @property {string[]} patterns - Patterns parsed from the `.gitignore`.
 */
interface GitignoreConfig {
  baseDir: string;
  patterns: string[];
}

/**
 * Parse a `.gitignore` file into path-substring patterns for exclusion.
 *
 * Only handles basic directory/file patterns — comments, empty lines, and
 * negation lines are skipped. Trailing slashes (gitignore dir convention)
 * are stripped. Glob patterns (`*`, `?`) are converted to match against the
 * full file path.
 *
 * @param {string} dir - Directory to look for `.gitignore` in.
 *
 * @returns {string[]} List of path substrings to check against file paths.
 */
function parseGitignore(dir: string): string[] {
  const gitignorePath = join(dir, '.gitignore');
  try {
    const content = readFileSync(gitignorePath, 'utf-8');
    const patterns: string[] = [];

    for (const line of content.split('\n')) {
      const raw = line.trim();
      if (!raw || raw.startsWith('#')) continue;

      // Negation patterns would require re-including files — skip for simplicity.
      if (raw.startsWith('!')) continue;

      // Strip trailing slash (gitignore convention for directory-only rules)
      const stripped = raw.endsWith('/') ? raw.slice(0, -1) : raw;

      patterns.push(stripped);
    }

    return patterns;
  } catch {
    return [];
  }
}

/**
 * Resolve a file path to a slash-prefixed path relative to the directory that
 * owns the `.gitignore`, or null when the file lives outside that directory.
 *
 * Files outside the owning directory are never governed by its `.gitignore`,
 * which keeps patterns like `tmp/` from matching a `/tmp` ancestor elsewhere
 * on the filesystem.
 *
 * @param {string} filePath - Absolute file path to resolve.
 * @param {string} baseDir  - Absolute directory containing the `.gitignore`.
 *
 * @returns {string | null} Project-relative path prefixed with `/`, or null.
 */
function toProjectRelativePath(filePath: string, baseDir: string): string | null {
  const projectPath = relative(baseDir, filePath).split(sep).join('/');
  if (projectPath.startsWith('..')) return null;

  return `/${projectPath}`;
}

/**
 * Check if a file path should be ignored based on built-in rules and
 * parsed `.gitignore` patterns.
 *
 * @param {string}          filePath  - Absolute file path to check.
 * @param {GitignoreConfig} gitignore - Patterns parsed from `.gitignore` and their owning directory.
 *
 * @returns {boolean} True if the file should be excluded from processing.
 */
function isIgnored(filePath: string, gitignore: GitignoreConfig): boolean {
  // Built-in ignore directories. Unreachable via the public API: the negation
  // globs appended in resolveIncludeGlobs filter these files before loading.
  for (const dir of IGNORE_DIRS) {
    /* v8 ignore next */
    if (filePath.includes(`/${dir}/`) || filePath.endsWith(`/${dir}`)) return true;
  }

  if (gitignore.patterns.length === 0) return false;

  const projectPath = toProjectRelativePath(filePath, gitignore.baseDir);
  if (projectPath === null) return false;

  // .gitignore patterns
  for (const pattern of gitignore.patterns) {
    if (projectPath.includes(`/${pattern}/`)) return true;
    if (projectPath.endsWith(`/${pattern}`)) return true;
    if (projectPath.endsWith(`/${pattern}.ts`) || projectPath.endsWith(`/${pattern}.tsx`)) return true;
    // Handle file-level globs like *.tsbuildinfo, *.log
    if (pattern.startsWith('*.') && projectPath.endsWith(pattern.slice(1))) return true;
  }

  return false;
}

/**
 * Resolve include patterns by expanding directories and appending ts-morph
 * negation patterns for built-in ignore directories.
 *
 * @param {string[]} include - Raw include patterns from options.
 *
 * @returns {string[]} Glob patterns ready for ts-morph.
 *
 * @throws {Error} If a .js/.jsx file is explicitly included.
 */
function resolveIncludeGlobs(include: string[]): string[] {
  const tsIncludes = include.map((pattern) => {
    if (pattern.endsWith('.js') || pattern.endsWith('.jsx')) {
      throw new Error(`Tool works with TypeScript (.ts, .tsx) files only. Invalid input: ${pattern}`);
    }

    try {
      if (statSync(pattern).isDirectory()) {
        return pattern.endsWith('/') ? `${pattern}**/*.{ts,tsx}` : `${pattern}/**/*.{ts,tsx}`;
      }
    } catch {
      // Ignored: likely a glob pattern or non-existent path
    }

    return pattern;
  });

  // Append glob negation (!) patterns for built-in ignore directories so
  // ts-morph doesn't waste time loading files from node_modules etc.
  const globPatterns = [...tsIncludes];
  for (const dir of IGNORE_DIRS) {
    globPatterns.push(`!${dir}/**`, `!**/${dir}/**`);
  }

  return globPatterns;
}

/**
 * Validate that all loaded source files are TypeScript files.
 *
 * @param {SourceFile[]} sourceFiles - Files loaded by ts-morph.
 *
 * @throws {Error} If a JavaScript file is found in the loaded set.
 */
function validateNoJsFiles(sourceFiles: SourceFile[]): void {
  for (const sf of sourceFiles) {
    const fp = sf.getFilePath().toString();
    if (fp.endsWith('.js') || fp.endsWith('.jsx')) {
      throw new Error(`Tool works with TypeScript (.ts, .tsx) files only. Found JS file: ${fp}`);
    }
  }
}

/**
 * Check if a file path matches an exclude pattern (single file, directory, or simple glob).
 *
 * @param {string} filePath - Absolute path of the source file.
 * @param {string} pattern  - Exclude pattern to test against.
 *
 * @returns {boolean} True if the file matches the exclude pattern.
 */
function matchesExclude(filePath: string, pattern: string): boolean {
  const resolved = resolve(pattern);

  // Exact match (single file)
  if (filePath === resolved) return true;

  // Non-glob directory match
  if (!resolved.includes('*') && !resolved.includes('?')) {
    return filePath.startsWith(resolved + '/');
  }

  // Glob-to-regex conversion. `**/` is replaced with a placeholder first so
  // the later `*` and `?` replacements cannot corrupt the `(?:.*/)?` group
  // substituted at the end. The group matches zero or more directories, so
  // `**/*.test.ts` excludes test files at any depth, including the root.
  const regexStr = resolved
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*\//g, '\u0000')
    .replace(/\*\*/g, '.*')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '.')
    .replace(/\u0000/g, '(?:.*/)?');

  try {
    return new RegExp(`^${regexStr}$`).test(filePath);
  } catch {
    /* v8 ignore next */
    return false;
  }
}

/**
 * Determine the starting directories for `.gitignore` search.
 *
 * Resolves each include pattern to a filesystem path. Uses the directory
 * of the pattern (or CWD for glob patterns) as a search starting point.
 *
 * @param {string[]} include - Raw include patterns from options.
 *
 * @returns {string[]} List of directory paths to search from.
 */
function resolveGitignoreSearchDirs(include: string[]): string[] {
  const dirs: string[] = [];

  for (const pattern of include) {
    try {
      const p = resolve(pattern);
      const s = statSync(p);
      dirs.push(s.isDirectory() ? p : dirname(p));
    } catch {
      // glob pattern — skip, will use CWD as fallback
    }
  }

  return dirs.length > 0 ? dirs : [process.cwd()];
}

/**
 * Walk up from a directory looking for a `.gitignore` file.
 *
 * @param {string} startDir - Directory to start searching from.
 *
 * @returns {GitignoreConfig | null} Parsed patterns and their owning directory, or null if none found.
 */
function walkUpForGitignore(startDir: string): GitignoreConfig | null {
  let scanDir = startDir;

  while (true) {
    const patterns = parseGitignore(scanDir);
    if (patterns.length > 0) {
      return { baseDir: scanDir, patterns };
    }
    const parent = dirname(scanDir);
    if (parent === scanDir) break;
    scanDir = parent;
  }

  return null;
}

/**
 * Search for `.gitignore` files by walking up from include directories or CWD.
 *
 * @param {string[]} include - Raw include patterns from options.
 *
 * @returns {GitignoreConfig} Parsed patterns and their owning directory, empty when none found.
 */
function findGitignoreConfig(include: string[]): GitignoreConfig {
  const searchDirs = resolveGitignoreSearchDirs(include);

  for (const startDir of searchDirs) {
    const config = walkUpForGitignore(startDir);
    if (config) return config;
  }

  return { baseDir: process.cwd(), patterns: [] };
}

/**
 * Filter source files by gitignore patterns and explicit exclude patterns.
 *
 * @param {SourceFile[]}    sourceFiles - Files to filter.
 * @param {GitignoreConfig} gitignore   - Patterns parsed from .gitignore and their owning directory.
 * @param {string[]}        exclude     - Exclude glob patterns.
 *
 * @returns {SourceFile[]} Filtered list of source files.
 */
function filterSourceFiles(sourceFiles: SourceFile[], gitignore: GitignoreConfig, exclude: string[]): SourceFile[] {
  return sourceFiles.filter((sf) => {
    const fp = sf.getFilePath().toString();
    if (isIgnored(fp, gitignore)) return false;
    for (const pattern of exclude) {
      if (matchesExclude(fp, pattern)) return false;
    }
    return true;
  });
}

/**
 * Load source files from the project, applying include and exclude patterns.
 *
 * @param {Project}  project  - Initialized ts-morph Project instance.
 * @param {string[]} include  - Glob patterns for files to include.
 * @param {string[]} exclude  - Glob patterns for files to exclude.
 *
 * @returns {SourceFile[]} Array of source files ready to process.
 *
 * @throws {Error} If a JavaScript file is provided or matched by a glob.
 */
function loadSourceFiles(project: Project, include: string[], exclude: string[]): SourceFile[] {
  const globPatterns = resolveIncludeGlobs(include);
  project.addSourceFilesAtPaths(globPatterns);

  const allSourceFiles = project.getSourceFiles();
  validateNoJsFiles(allSourceFiles);

  const gitignore = findGitignoreConfig(include);

  return filterSourceFiles(allSourceFiles, gitignore, exclude);
}

/**
 * Build an empty early-return result for when no files match or tsconfig is
 * missing.
 *
 * @param {number} startTime - Timestamp (epoch ms) when the process started.
 *
 * @returns {AnnotateResult} A zeroed-out result with no files.
 */
function emptyResult(startTime: number): AnnotateResult {
  return {
    filesProcessed: 0,
    filesUpdated: 0,
    filesFailed: 0,
    typesAnnotated: 0,
    durationMs: Date.now() - startTime,
    files: [],
  };
}

/**
 * Reflow a JSDoc type block written across lines into a single line.
 *
 * Strips the leading `*` of each JSDoc continuation line so multi-line object
 * types extract as plain TypeScript.
 *
 * @param {string} typeBlock - Raw text between the tag's outer braces.
 *
 * @returns {string} The type text on one line.
 */
function normalizeJsDocType(typeBlock: string): string {
  return typeBlock
    .split('\n')
    .map((line) => line.replace(/^\s*\*\s?/, '').trim())
    .filter((line) => line.length > 0)
    .join(' ');
}

/**
 * Extract the type declared inside a JSDoc tag's braces.
 *
 * Balances nested braces so inline object type literals keep their closing
 * brace instead of being cut at the first `}`.
 *
 * @param {string} tagText - Full text of the JSDoc tag (e.g. `@returns {{ a: string }}`).
 *
 * @returns {string | null} The trimmed type text, or null when no balanced type block exists.
 */
function extractJsDocType(tagText: string): string | null {
  const start = tagText.indexOf('{');
  if (start === -1) return null;

  let depth = 0;

  for (let index = start; index < tagText.length; index++) {
    const char = tagText[index];

    if (char === '{') {
      depth++;
      continue;
    }

    if (char !== '}') continue;

    depth--;
    if (depth > 0) continue;

    const type = normalizeJsDocType(tagText.slice(start + 1, index));
    return type.length > 0 ? type : null;
  }

  return null;
}

/**
 * Annotates a single function if it has a valid `@returns` JSDoc tag.
 *
 * @param {FunctionDeclaration} fn - The function to check.
 *
 * @returns {Annotation | null} The applied annotation, or null if skipped.
 */
function annotateFunction(fn: FunctionDeclaration): Annotation | null {
  if (fn.getReturnTypeNode()) {
    return null;
  }

  for (const doc of fn.getJsDocs()) {
    const returnsTag = doc.getTags().find((tag) => tag.getTagName() === 'returns');

    if (!returnsTag) continue;

    const returnType = extractJsDocType(returnsTag.getText());
    if (!returnType) continue;

    fn.setReturnType(returnType);

    /* v8 ignore next */
    return { name: fn.getName() ?? '<anonymous>', returnType };
  }

  return null;
}

/**
 * Iterates through functions and attempts to annotate them.
 *
 * @param {FunctionDeclaration[]} functions - The functions to process.
 *
 * @returns {Annotation[]} List of successful annotations.
 */
function processFunctions(functions: FunctionDeclaration[]): Annotation[] {
  const fileAnnotations: Annotation[] = [];
  for (const fn of functions) {
    const annotation = annotateFunction(fn);
    if (annotation) {
      fileAnnotations.push(annotation);
    }
  }
  return fileAnnotations;
}

/**
 * Check whether a returned type text references the `JSX` type namespace.
 *
 * @param {string} typeText - Emitted return type text.
 *
 * @returns {boolean} True when the type uses `JSX.<Member>`.
 */
function referencesJsxNamespace(typeText: string): boolean {
  return /\bJSX\s*\./.test(typeText);
}

/**
 * Read a diagnostic's message as plain text.
 *
 * @param {Diagnostic} diagnostic - Diagnostic to read.
 *
 * @returns {string} The message text, flattened when it carries child messages.
 */
function diagnosticMessage(diagnostic: Diagnostic): string {
  const message = diagnostic.getMessageText();
  /* v8 ignore next */
  return typeof message === 'string' ? message : message.getMessageText();
}

/**
 * Check whether a file still reports a missing `JSX` type namespace.
 *
 * @param {SourceFile} sourceFile - File that received a `JSX.*` annotation.
 *
 * @returns {boolean} True when TypeScript cannot resolve the `JSX` namespace.
 */
function hasMissingJsxNamespace(sourceFile: SourceFile): boolean {
  return sourceFile
    .getPreEmitDiagnostics()
    .some(
      (diagnostic) =>
        diagnostic.getCode() === MISSING_NAMESPACE_DIAGNOSTIC && diagnosticMessage(diagnostic).includes(`'JSX'`)
    );
}

/**
 * Find the statement index where a new import keeps a file's directive
 * prologue (such as `'use client'`) first.
 *
 * @param {SourceFile} sourceFile - File receiving the import.
 *
 * @returns {number} Index to insert the import declaration at.
 */
function importInsertIndex(sourceFile: SourceFile): number {
  const statements = sourceFile.getStatements();
  let index = 0;

  while (index < statements.length && Node.isExpressionStatement(statements[index]!)) {
    index++;
  }

  return index;
}

/**
 * Add a type-only `JSX` import from React, merging into an existing type-only
 * React import when the file already declares one.
 *
 * @param {SourceFile} sourceFile - File that needs the `JSX` namespace.
 */
function addJsxTypeImport(sourceFile: SourceFile): void {
  const typeImport = sourceFile
    .getImportDeclarations()
    .find(
      (declaration) => declaration.isTypeOnly() && declaration.getModuleSpecifierValue() === REACT_MODULE_SPECIFIER
    );

  if (typeImport) {
    typeImport.addNamedImport('JSX');
    return;
  }

  sourceFile.insertImportDeclaration(importInsertIndex(sourceFile), {
    moduleSpecifier: REACT_MODULE_SPECIFIER,
    namedImports: ['JSX'],
    isTypeOnly: true,
  });
}

/**
 * Ensure a file that gained a `JSX.*` return annotation can resolve `JSX`.
 *
 * Does nothing when no annotation references `JSX` or when the namespace is
 * already available through a global declaration or an existing import.
 *
 * @param {SourceFile}   sourceFile  - File that was annotated.
 * @param {Annotation[]} annotations - Annotations applied to the file.
 */
function ensureJsxTypeImport(sourceFile: SourceFile, annotations: Annotation[]): void {
  if (!annotations.some((annotation) => referencesJsxNamespace(annotation.returnType))) return;
  if (!hasMissingJsxNamespace(sourceFile)) return;

  addJsxTypeImport(sourceFile);
}

/**
 * Saves modifications to the source file, optionally creating a backup.
 *
 * @param {SourceFile} sourceFile - The ts-morph source file to save.
 * @param {string} filePath - Path of the source file.
 * @param {boolean} dryRun - If true, skips saving.
 * @param {boolean} backup - If true, creates a backup before saving.
 */
async function saveModifications(
  sourceFile: SourceFile,
  filePath: string,
  dryRun: boolean,
  backup: boolean
): Promise<void> {
  if (!dryRun) {
    if (backup) {
      backupFile(filePath);
    }
    await sourceFile.save();
  }
}

/**
 * Scan a single source file for functions that have a `@returns {Type}` JSDoc
 * tag but are missing an explicit return type annotation, and apply them.
 *
 * @param {SourceFile} sourceFile - The ts-morph SourceFile to scan.
 * @param {boolean}    dryRun     - When true, annotate in-memory without saving.
 * @param {boolean}    backup     - When true, create `.bak` copies before modifying.
 *
 * @returns {Promise<FileResult>} The result for this file.
 */
async function processSourceFile(sourceFile: SourceFile, dryRun: boolean, backup: boolean): Promise<FileResult> {
  const filePath = sourceFile.getFilePath().toString();
  const result: FileResult = { filePath, updated: false, failed: false, annotations: [] };

  try {
    const functions = sourceFile.getDescendantsOfKind(SyntaxKind.FunctionDeclaration).filter((fn) => fn.getBody());

    const fileAnnotations = processFunctions(functions);

    if (fileAnnotations.length > 0) {
      ensureJsxTypeImport(sourceFile, fileAnnotations);

      await saveModifications(sourceFile, filePath, dryRun, backup);

      result.updated = true;
      result.annotations = fileAnnotations;
    }
  } catch (error) {
    result.failed = true;
    result.error = error instanceof Error ? error.message : String(error);
  }

  return result;
}

/**
 * Processes a list of source files, aggregating the results.
 *
 * @param {SourceFile[]} sourceFiles - The list of source files to process.
 * @param {boolean} dryRun - If true, skips saving.
 * @param {boolean}          backup     - If true, creates a backup before saving.
 * @param {AnnotateProgress} [onProgress] - Callback invoked before each file is processed.
 *
 * @returns {Promise<Pick<AnnotateResult, 'filesUpdated' | 'filesFailed' | 'typesAnnotated' | 'files'>>} The aggregated stats and results.
 */
async function processSourceFiles(
  sourceFiles: SourceFile[],
  dryRun: boolean,
  backup: boolean,
  onProgress?: AnnotateProgress
): Promise<Pick<AnnotateResult, 'filesUpdated' | 'filesFailed' | 'typesAnnotated' | 'files'>> {
  const files: FileResult[] = [];
  let filesUpdated = 0;
  let filesFailed = 0;
  let typesAnnotated = 0;

  for (let i = 0; i < sourceFiles.length; i++) {
    const sourceFile = sourceFiles[i]!;
    const filePath = sourceFile.getFilePath().toString();

    onProgress?.({ file: filePath, current: i + 1, total: sourceFiles.length });

    const result = await processSourceFile(sourceFile, dryRun, backup);

    if (result.updated) {
      filesUpdated++;
      typesAnnotated += result.annotations.length;
    }

    if (result.failed) {
      filesFailed++;
    }

    files.push(result);
  }

  return { filesUpdated, filesFailed, typesAnnotated, files };
}

/**
 * Walk up from a directory looking for tsconfig.json.
 *
 * @param {string} dir - Starting directory.
 *
 * @returns {string | null} Absolute tsconfig path or null if not found.
 */
function walkUpForTsconfig(dir: string): string | null {
  let current = dir;

  while (true) {
    const candidate = join(current, 'tsconfig.json');
    if (existsSync(candidate)) {
      return candidate;
    }
    const parent = dirname(current);
    if (parent === current) break; // reached filesystem root
    current = parent;
  }

  /* v8 ignore next */
  return null;
}

/**
 * Try to find tsconfig.json by walking up from include pattern directories.
 *
 * @param {string[]} include - Include patterns to search from.
 *
 * @returns {string | null} Absolute tsconfig path, or null if not found.
 */
function findTsconfigByWalkingUp(include: string[]): string | null {
  for (const pattern of include) {
    try {
      const p = resolve(pattern);
      let dir: string;
      /* c8 ignore start */
      const absStat = statSync(p);
      if (absStat.isDirectory()) {
        dir = p;
      } else if (absStat.isFile()) {
        dir = dirname(p);
      } else {
        continue;
      }
      /* c8 ignore stop */

      const result = walkUpForTsconfig(dir);
      if (result) {
        return result;
      }
    } catch {
      // skip glob/non-existent patterns
    }
  }

  /* v8 ignore next */
  return null;
}

/**
 * Scan CWD subdirectories for a tsconfig.json (monorepo-style layout).
 *
 * @returns {string | null} Absolute tsconfig path, or null if not found.
 */
function findTsconfigInSubdirectories(): string | null {
  const cwd = process.cwd();
  for (const entry of readdirSync(cwd)) {
    if (entry.startsWith('.') || IGNORE_DIRS.has(entry)) continue;
    const candidate = join(cwd, entry, 'tsconfig.json');
    if (!existsSync(candidate)) continue;
    return candidate;
  }
  /* v8 ignore next */
  return null;
}

/**
 * Resolve the tsconfig.json path, with fallback discovery when the default
 * path does not exist.
 *
 * @param {string}   tsconfig            - User-provided or default tsconfig path.
 * @param {string[]} include             - Include patterns.
 * @param {boolean}  userProvidedInclude - Whether the user explicitly provided include patterns.
 *
 * @returns {string | null} Resolved absolute tsconfig path, or null if not found.
 */
export function resolveTsconfigPath(tsconfig: string, include: string[], userProvidedInclude: boolean): string | null {
  const tsconfigPath = resolve(tsconfig);

  if (existsSync(tsconfigPath)) {
    return tsconfigPath;
  }

  if (tsconfig !== 'tsconfig.json') {
    return null;
  }

  // Walk up from include pattern directories
  const walked = findTsconfigByWalkingUp(include);
  if (walked) {
    return walked;
  }

  // Scan CWD subdirectories (default includes only)
  if (!userProvidedInclude) {
    return findTsconfigInSubdirectories();
  }

  /* v8 ignore next */
  return null;
}

/**
 * Run the annotation process with the provided options.
 *
 * Scans TypeScript source files for functions that have a `@returns {Type}`
 * JSDoc tag but lack an explicit return type annotation, and adds the
 * inferred return type to the function signature.
 *
 * @param {AnnotateOptions} options - Configuration for the scan (include, exclude,
 *                          dry-run, backup, etc.).
 *
 * @returns {Promise<AnnotateResult>} Per-file details and aggregate statistics.
 */
export async function annotate(options: AnnotateOptions = {}): Promise<AnnotateResult> {
  const startTime = Date.now();

  const userProvidedInclude = options?.include !== undefined;

  const { tsconfig = 'tsconfig.json', exclude = [], dryRun = false, backup = false } = options;

  const include: string[] = options.include ?? ['**/*.ts', '**/*.tsx'];

  const tsconfigPath = resolveTsconfigPath(tsconfig, include, userProvidedInclude);

  if (!tsconfigPath) {
    return emptyResult(startTime);
  }

  const project = createProject(tsconfigPath);
  const sourceFiles = loadSourceFiles(project, include, exclude);

  if (sourceFiles.length === 0) {
    return emptyResult(startTime);
  }

  const { filesUpdated, filesFailed, typesAnnotated, files } = await processSourceFiles(
    sourceFiles,
    dryRun,
    backup,
    options.onProgress
  );

  return {
    filesProcessed: sourceFiles.length,
    filesUpdated,
    filesFailed,
    typesAnnotated,
    durationMs: Date.now() - startTime,
    files,
  };
}
