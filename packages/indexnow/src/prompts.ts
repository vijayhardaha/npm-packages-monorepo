/**
 * Interactive prompt helpers for the IndexNow CLI.
 *
 * Uses node:readline to read single-line input from a TTY. When stdin is
 * not a TTY (piped/CI input), all prompts auto-resolve to the default value
 * so scripted usage is never blocked.
 *
 * @module prompts
 */

import { createInterface } from 'node:readline';

import chalk from 'chalk';

import type { ValidationResult } from './types.ts';
import { validateSiteUrl } from './utils.ts';

/**
 * Normalize a user-entered site URL by prepending https:// when no scheme is given.
 *
 * @param {string} input - Raw input from the user.
 *
 * @returns {string} URL with http:// or https:// scheme.
 */
function normalizeSiteUrl(input: string): string {
  const trimmed = input.trim();
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return trimmed;
  }
  return `https://${trimmed}`;
}

/**
 * Read a single line of user input from stdin.
 *
 * Non-TTY stdin resolves immediately to the empty string so callers can
 * fall back to their default value.
 *
 * @param {string} question - The prompt text shown to the user.
 *
 * @returns {Promise<string>} The trimmed user input, or empty string when not a TTY.
 */
export function readLine(question: string): Promise<string> {
  if (!process.stdin.isTTY) {
    return Promise.resolve('');
  }

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolveInput) => {
    rl.question(question, (answer) => {
      rl.close();
      resolveInput(answer.trim());
    });
  });
}

/**
 * Prompt the user for a Y/n confirmation, defaulting to Y on empty input.
 *
 * Non-TTY stdin auto-confirms (`true`) so piped/CI usage is not blocked.
 *
 * @returns {Promise<boolean>} `true` when the user confirms (or stdin is non-interactive), `false` otherwise.
 */
export function confirm(): Promise<boolean> {
  if (!process.stdin.isTTY) {
    return Promise.resolve(true);
  }

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolvePrompt) => {
    rl.question(`${chalk.cyan('?')} Continue? ${chalk.dim('(Y/n)')} `, (answer) => {
      rl.close();
      const normalized = answer.trim().toLowerCase();
      resolvePrompt(normalized === '' || normalized === 'y' || normalized === 'yes');
    });
  });
}

/**
 * Prompt the user for a site URL until a valid one is entered.
 *
 * Accepts https://, http://, or a bare domain. Bare domains get https://
 * prepended automatically. Each entered value is validated for syntax and
 * re-prompted on failure. Caller can additionally validate reachability.
 *
 * @returns {Promise<string>} The normalized, syntactically valid site URL.
 */
export async function promptSiteUrl(): Promise<string> {
  while (true) {
    const input = await readLine(`${chalk.cyan('?')} Enter site URL ${chalk.dim('(https://example.com)')}: `);
    const normalized = normalizeSiteUrl(input);
    const validation: ValidationResult = validateSiteUrl(normalized);
    if (validation.valid) {
      return normalized;
    }
    console.log(chalk.red(`  ${validation.error}`));
  }
}

/**
 * Prompt the user to choose between the built-in default IndexNow key and a custom key.
 *
 * Y (or empty) selects the default; n prompts for a custom key (loops until non-empty).
 *
 * @param {string} defaultKey - The built-in default key string.
 *
 * @returns {Promise<string>} The chosen key (default or user-entered).
 */
export async function promptApiKey(defaultKey: string): Promise<string> {
  const choice = await readLine(`${chalk.cyan('?')} Use default IndexNow key? ${chalk.dim('(Y/n)')} `);
  const normalized = choice.toLowerCase();

  if (normalized === '' || normalized === 'y' || normalized === 'yes') {
    return defaultKey;
  }

  while (true) {
    const custom = await readLine(`${chalk.cyan('?')} Enter your IndexNow API key: `);
    if (custom.length > 0) {
      return custom;
    }
    console.log(chalk.red('  API key cannot be empty.'));
  }
}
