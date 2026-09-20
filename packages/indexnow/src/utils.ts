/**
 * Validation and helper functions for the IndexNow CLI.
 *
 * @module utils
 */

import { existsSync, readFileSync, mkdirSync, writeFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

import xml2js from 'xml2js';

import {
  INDEXNOW_API_URL,
  NEXT_CONFIG_FILES,
  NEXT_SITEMAP_CONFIG_FILES,
  NEXT_BUILD_DIRS,
  KEY_FILE_EXTENSION,
  DEFAULT_SITEMAP_DIR,
  DEFAULT_SITEMAP_FILE,
} from './constants.ts';
import type { NextSitemapConfig, ValidationResult, SubmissionResult } from './types.ts';

/**
 * Fetch the site root with HEAD to verify the domain is reachable.
 *
 * @param {string} url - Absolute site URL with http:// or https:// scheme.
 *
 * @returns {ValidationResult} Valid if HEAD responds with status < 500; invalid otherwise.
 */
export async function validateSiteReachable(url: string): Promise<ValidationResult> {
  try {
    const response = await fetch(url, { method: 'HEAD' });
    if (response.status >= 500) {
      return { valid: false, error: `Site unreachable: ${url} responded with ${response.status}.` };
    }
    return { valid: true };
  } catch (error) {
    /* v8 ignore next 3 */
    return { valid: false, error: `Cannot reach site: ${error instanceof Error ? error.message : String(error)}` };
  }
}

/**
 * Validate that a URL string is a valid site domain with http:// or https:// scheme.
 *
 * Accepts standard domains (example.com), subdomains, and localhost with ports.
 *
 * @param {string} url - The URL string to validate.
 *
 * @returns {ValidationResult} Valid result on success, or invalid with an error message.
 */
export function validateSiteUrl(url: string): ValidationResult {
  if (!url || typeof url !== 'string') {
    return { valid: false, error: 'Site URL is required.' };
  }

  if (!url.startsWith('http://') && !url.startsWith('https://')) {
    return { valid: false, error: 'Site URL must start with http:// or https://' };
  }

  try {
    const parsed = new URL(url);

    /* v8 ignore next 3 */
    if (!parsed.hostname) {
      return { valid: false, error: 'Site URL must have a valid hostname.' };
    }

    // Reject URLs with path, query, or fragment beyond a single trailing slash
    /* v8 ignore next 2 */
    if ((parsed.pathname !== '/' && parsed.pathname !== '') || parsed.search || parsed.hash) {
      return { valid: false, error: 'Site URL should be a domain root (e.g. https://example.com).' };
    }
  } catch {
    return { valid: false, error: `Invalid URL: "${url}". Please provide a valid URL.` };
  }

  return { valid: true };
}

/**
 * Check if the current working directory is a Next.js project by looking for
 * a next.config.* file.
 *
 * @returns {ValidationResult} Valid result if a Next.js config file is found.
 */
export function validateNextProject(): ValidationResult {
  for (const configFile of NEXT_CONFIG_FILES) {
    if (existsSync(resolve(process.cwd(), configFile))) {
      return { valid: true };
    }
  }

  return { valid: false, error: 'No next.config.* file found. This command must be run from a Next.js project root.' };
}

/**
 * Check if the `.next` build directory exists and contains files.
 *
 * @returns {ValidationResult} Valid result if `.next` exists and is not empty.
 */
export function validateDotNext(): ValidationResult {
  for (const dir of NEXT_BUILD_DIRS) {
    const dotNextPath = resolve(process.cwd(), dir);

    if (!existsSync(dotNextPath)) {
      return { valid: false, error: `"${dir}" directory not found. Run "next build" first.` };
    }

    try {
      const entries = readdirSync(dotNextPath);
      if (entries.length === 0) {
        return { valid: false, error: `"${dir}" directory is empty. Run "next build" first.` };
      }
    } catch {
      /* v8 ignore next */
      return { valid: false, error: `Cannot read "${dir}" directory.` };
    }
  }

  return { valid: true };
}

/**
 * Check if a next-sitemap config file exists and is not empty.
 *
 * Searches for next-sitemap.config.{ts,mjs,cjs,js} in the current directory.
 *
 * @returns {ValidationResult & { filePath?: string }} Valid result with the config file path if found.
 */
export function validateNextSitemapConfig(): ValidationResult & { filePath?: string } {
  for (const configFile of NEXT_SITEMAP_CONFIG_FILES) {
    const configPath = resolve(process.cwd(), configFile);

    if (existsSync(configPath)) {
      const content = readFileSync(configPath, 'utf-8').trim();

      if (content.length === 0) {
        return { valid: false, error: `"${configFile}" exists but is empty.` };
      }

      return { valid: true, filePath: configPath };
    }
  }

  return { valid: false, error: 'No next-sitemap.config.* file found. Create one to configure your sitemap.' };
}

/**
 * Resolve a config value expression to a string literal.
 *
 * Handles plain literals ('https://...'), `process.env.NAME || 'fallback'`
 * / `?? 'fallback'` (prefers the live env value when set, otherwise the
 * fallback), bare `process.env.NAME`, and ternaries keyed on
 * `process.env.NODE_ENV === 'production'` (picks the branch matching the
 * current NODE_ENV).
 *
 * @param {string} expr - Raw right-hand-side expression text.
 *
 * @returns {string | undefined} The resolved string, or undefined when it cannot be determined.
 */
function resolveConfigExpression(expr: string): string | undefined {
  const trimmed = expr.trim().replace(/,$/, '').trim();

  const literalOnly = trimmed.match(/^['"`]([^'"`]+)['"`]$/);
  if (literalOnly?.[1]) {
    return literalOnly[1];
  }

  const envFallback = trimmed.match(/process\.env\.(\w+)\s*(?:\|\||\?\?)\s*['"`]([^'"`]+)['"`]/);
  if (envFallback) {
    const envValue = process.env[envFallback[1]!]?.trim();
    if (envValue) {
      return envValue;
    }
    return envFallback[2];
  }

  const envOnly = trimmed.match(/^process\.env\.(\w+)$/);
  if (envOnly) {
    return process.env[envOnly[1]!] || undefined;
  }

  const ternary = trimmed.match(/\?\s*['"`]([^'"`]+)['"`]\s*:\s*['"`]([^'"`]+)['"`]/);
  if (ternary) {
    if (/process\.env\.NODE_ENV/.test(trimmed)) {
      return process.env.NODE_ENV === 'production' ? ternary[1] : ternary[2];
    }
    return ternary[2];
  }

  const firstLiteral = trimmed.match(/['"`]([^'"`]+)['"`]/);
  if (firstLiteral?.[1] && !/^\w+$/.test(trimmed)) {
    return firstLiteral[1];
  }

  return undefined;
}

/**
 * Read the next-sitemap config file and extract the `siteUrl` and optional `outDir`.
 *
 * Parses the file to extract `siteUrl` from the config object, handling both
 * inline string literals (`siteUrl: 'https://...'`) and variable references
 * (`const siteDomain = 'https://...'; siteUrl: siteDomain`). Avoids the
 * complexity of dynamic module loading for mixed CJS/ESM configs.
 *
 * @param {string} configPath - Absolute path to the next-sitemap config file.
 *
 * @returns {NextSitemapConfig | null} Parsed config, or null if siteUrl could not be extracted.
 */
export function readSitemapConfig(configPath: string): NextSitemapConfig | null {
  try {
    const content = readFileSync(configPath, 'utf-8');

    // Build a map of variable names to their resolved string values,
    // supporting plain literals and `process.env.X || 'fallback'` patterns.
    const constMap = new Map<string, string>();
    for (const match of content.matchAll(/(?:export\s+)?(?:const|let|var)\s+(\w+)\s*=\s*([^;]+);/g)) {
      const resolved = resolveConfigExpression(match[2]!);
      if (resolved) {
        constMap.set(match[1]!, resolved);
      }
    }

    // Capture the full siteUrl expression (literal, variable, or env fallback),
    // then resolve it directly or via the variable map.
    const siteUrlExpr = content.match(/siteUrl\s*:\s*([^,\n}]+)/)?.[1]?.trim();
    let siteUrl = siteUrlExpr ? resolveConfigExpression(siteUrlExpr) : undefined;
    if (!siteUrl && siteUrlExpr && /^[_$a-zA-Z][\w$]*$/.test(siteUrlExpr.replace(/,$/, ''))) {
      siteUrl = constMap.get(siteUrlExpr.replace(/,$/, ''));
    }

    if (!siteUrl) {
      return null;
    }

    // Extract optional outDir value the same way (literal, variable, or ternary).
    const outDirExpr = content.match(/outDir\s*:\s*([^,\n}]+)/)?.[1]?.trim();
    const outDir = outDirExpr
      ? (resolveConfigExpression(outDirExpr)
        ?? (/^[_$a-zA-Z][\w$]*$/.test(outDirExpr.replace(/,$/, ''))
          ? constMap.get(outDirExpr.replace(/,$/, ''))
          : undefined))
      : undefined;

    return { siteUrl, outDir };
  } catch {
    return null;
  }
}

/**
 * Ensure the IndexNow verification key file exists at public/<key>.txt with the
 * correct content. Creates the file and directory if they don't exist.
 *
 * @param {string} key - The IndexNow API key.
 *
 * @returns {ValidationResult} Valid result if the key file exists or was created successfully.
 */
export function ensureKeyFile(key: string): ValidationResult {
  if (!key || typeof key !== 'string') {
    return { valid: false, error: 'IndexNow API key is required.' };
  }

  const publicDir = resolve(process.cwd(), DEFAULT_SITEMAP_DIR);
  const keyFilePath = resolve(publicDir, `${key}${KEY_FILE_EXTENSION}`);

  try {
    if (!existsSync(publicDir)) {
      mkdirSync(publicDir, { recursive: true });
    }

    if (existsSync(keyFilePath)) {
      const existingContent = readFileSync(keyFilePath, 'utf-8').trim();

      if (existingContent !== key) {
        writeFileSync(keyFilePath, key, 'utf-8');
      }
    } else {
      writeFileSync(keyFilePath, key, 'utf-8');
    }

    return { valid: true };
  } catch (error) {
    /* v8 ignore next 3 */
    return {
      valid: false,
      error: `Failed to create key file: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

/**
 * Resolve the sitemap file path.
 *
 * Uses the configured outDir (from next-sitemap.config) or falls back to
 * the default `public/` directory.
 *
 * @param {string}  [outDir]    - Custom output directory from next-sitemap config.
 * @param {string}  [sitemapFile] - Custom sitemap filename. Defaults to sitemap-0.xml.
 *
 * @returns {string} Absolute path to the sitemap file.
 */
export function resolveSitemapPath(outDir?: string, sitemapFile?: string): string {
  const dir = outDir ?? DEFAULT_SITEMAP_DIR;
  const file = sitemapFile ?? DEFAULT_SITEMAP_FILE;
  return resolve(process.cwd(), dir, file);
}

/**
 * Apply offset and limit options to a list of URLs.
 *
 * Skips the first `offset` URLs and keeps at most `limit` URLs from the
 * remaining list. Omitted options leave the corresponding bound unlimited.
 *
 * @param {string[]} urls     - The full list of URLs extracted from the sitemap.
 * @param {number}   [offset] - Number of URLs to skip from the start.
 * @param {number}   [limit]  - Maximum number of URLs to keep (after offset).
 *
 * @returns {string[]} The sliced list of URLs to submit.
 *
 * @throws {Error} If offset or limit is a negative or non-integer value.
 */
export function applyOffsetLimit(urls: string[], offset?: number, limit?: number): string[] {
  if (offset !== undefined && (!Number.isInteger(offset) || offset < 0)) {
    throw new Error('offset must be a non-negative integer');
  }

  if (limit !== undefined && (!Number.isInteger(limit) || limit < 0)) {
    throw new Error('limit must be a non-negative integer');
  }

  const start = offset ?? 0;
  const end = limit === undefined ? undefined : start + limit;

  return urls.slice(start, end);
}

/**
 * Fetch XML content from a remote sitemap URL.
 *
 * @param {string} url - The remote sitemap URL to fetch.
 *
 * @returns {Promise<string>} The XML content of the sitemap.
 *
 * @throws {Error} If the fetch fails or the response is not OK.
 */
async function fetchSitemapXml(url: string): Promise<string> {
  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(`Failed to fetch sitemap: ${url} (${response.status})`);
  }

  return response.text();
}

/**
 * Read and parse a sitemap XML file, extracting all `<loc>` URLs.
 *
 * Supports both regular sitemaps (`<urlset>`) and sitemap index files
 * (`<sitemapindex>`). For sitemap index files, each referenced sub-sitemap
 * is fetched and parsed to collect all URLs.
 *
 * @param {string} sitemapPath - Absolute path to the sitemap XML file.
 *
 * @returns {Promise<ValidationResult & { urls?: string[] }>} Valid result with URL list, or invalid with error.
 */
export async function readSitemap(sitemapPath: string): Promise<ValidationResult & { urls?: string[] }> {
  let content: string;

  try {
    content = await readFileSync(sitemapPath, 'utf-8');
  } catch {
    return { valid: false, error: `Sitemap file not found: ${sitemapPath}` };
  }

  let parsed: { urlset?: { url?: Array<{ loc?: string[] }> }; sitemapindex?: { sitemap?: Array<{ loc?: string[] }> } };

  try {
    parsed = await xml2js.parseStringPromise(content);
  } catch {
    return { valid: false, error: 'Failed to parse sitemap XML. Ensure the file is valid XML.' };
  }

  // Check if this is a sitemap index file
  if (parsed.sitemapindex) {
    const subSitemapUrls = (parsed.sitemapindex.sitemap ?? [])
      .map((entry) => entry.loc?.[0])
      .filter(Boolean) as string[];

    if (subSitemapUrls.length === 0) {
      return { valid: false, error: 'No sub-sitemap URLs found in the sitemap index.' };
    }

    const allUrls: string[] = [];

    for (const subSitemapUrl of subSitemapUrls) {
      try {
        const subContent = await fetchSitemapXml(subSitemapUrl);
        const subParsed: { urlset?: { url?: Array<{ loc?: string[] }> } } = await xml2js.parseStringPromise(subContent);

        const urls = subParsed.urlset?.url?.map((entry) => entry.loc?.[0]).filter(Boolean) as string[] | undefined;

        if (urls && urls.length > 0) {
          allUrls.push(...urls);
        }
      } catch {
        // Skip failed sub-sitemaps silently
      }
    }

    if (allUrls.length === 0) {
      return { valid: false, error: 'No URLs found in any of the sub-sitemaps.' };
    }

    return { valid: true, urls: allUrls };
  }

  // Regular sitemap
  const urls = parsed.urlset?.url?.map((entry) => entry.loc?.[0]).filter(Boolean) as string[] | undefined;

  if (!urls || urls.length === 0) {
    return { valid: false, error: 'No URLs found in the sitemap.' };
  }

  return { valid: true, urls };
}

/**
 * Submit a batch of URLs to the IndexNow API.
 *
 * @param {string}   host      - The site hostname (e.g. example.com).
 * @param {string}   key       - The IndexNow API key.
 * @param {string}   keyLocation - Public URL of the key verification file.
 * @param {string[]} urlList   - URLs to submit in this batch.
 *
 * @returns {Promise<SubmissionResult>} The submission result for this batch.
 */
export async function submitUrls(
  host: string,
  key: string,
  keyLocation: string,
  urlList: string[]
): Promise<SubmissionResult> {
  try {
    const response = await fetch(INDEXNOW_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ host, key, keyLocation, urlList }),
    });

    if (response.ok) {
      return { count: urlList.length, success: true };
    }

    const errorText = await response.text();
    return { count: urlList.length, success: false, error: errorText };
  } catch (error) {
    /* v8 ignore next 4 */
    return {
      count: urlList.length,
      success: false,
      error: `Network error: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}
