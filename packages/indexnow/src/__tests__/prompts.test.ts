/**
 * Tests for the interactive prompt helpers in src/prompts.ts.
 *
 * Branch coverage:
 * - readLine: non-TTY resolves empty; TTY uses readline.createInterface
 * - confirm: non-TTY returns true; TTY returns true for empty/y/yes, false otherwise
 * - promptSiteUrl: bare domain gets https:// prepended; re-prompts on invalid input
 * - promptApiKey: empty/y/yes returns default; n prompts for a custom key;
 *   re-prompts when the custom key is empty
 *
 * node:readline is mocked via vi.mock (hoisted above imports by vitest) so
 * that prompts.ts sees the mocked createInterface binding. ESM module
 * bindings are non-configurable, so vi.spyOn on a module export silently
 * no-ops and the real createInterface would attach to a real stream,
 * hanging the worker.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import * as prompts from '../prompts.ts';

const queue: string[] = [];

vi.mock('node:readline', () => ({
  createInterface: vi.fn(() => {
    const question = (_prompt: string, cb: (answer: string) => void): void => {
      const answer = queue.shift() ?? '';
      cb(answer);
    };
    return { question, close: vi.fn(), on: vi.fn(), once: vi.fn() } as unknown as import('node:readline').Interface;
  }),
}));

let originalIsTTY: boolean | undefined;

beforeEach(() => {
  queue.length = 0;
  originalIsTTY = process.stdin.isTTY;
});

afterEach(() => {
  if (originalIsTTY === undefined) {
    delete (process.stdin as { isTTY?: boolean }).isTTY;
  } else {
    (process.stdin as { isTTY?: boolean }).isTTY = originalIsTTY;
  }
  queue.length = 0;
});

/**
 * Push a batch of preset answers to the mocked readline queue.
 *
 * @param {string[]} answers - Answers to return from subsequent prompts.
 */
function queueAnswers(answers: string[]): void {
  for (const a of answers) queue.push(a);
}

// ---------------------------------------------------------------------------
// readLine
// ---------------------------------------------------------------------------

describe('readLine', () => {
  it('returns empty string when stdin is not a TTY', async () => {
    (process.stdin as { isTTY?: boolean }).isTTY = false;
    const result = await prompts.readLine('prompt? ');
    expect(result).toBe('');
  });

  it('returns the trimmed user input on a TTY', async () => {
    (process.stdin as { isTTY?: boolean }).isTTY = true;
    queueAnswers(['  hello world  ']);
    const result = await prompts.readLine('prompt? ');
    expect(result).toBe('hello world');
  });
});

// ---------------------------------------------------------------------------
// confirm
// ---------------------------------------------------------------------------

describe('confirm', () => {
  it('returns true when stdin is not a TTY', async () => {
    (process.stdin as { isTTY?: boolean }).isTTY = false;
    expect(await prompts.confirm()).toBe(true);
  });

  it('returns true on empty input', async () => {
    (process.stdin as { isTTY?: boolean }).isTTY = true;
    queueAnswers(['']);
    expect(await prompts.confirm()).toBe(true);
  });

  it('returns true when the user types yes', async () => {
    (process.stdin as { isTTY?: boolean }).isTTY = true;
    queueAnswers(['yes']);
    expect(await prompts.confirm()).toBe(true);
  });

  it('returns false when the user types n', async () => {
    (process.stdin as { isTTY?: boolean }).isTTY = true;
    queueAnswers(['n']);
    expect(await prompts.confirm()).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// promptSiteUrl
// ---------------------------------------------------------------------------

describe('promptSiteUrl', () => {
  it('prepends https:// to a bare domain', async () => {
    (process.stdin as { isTTY?: boolean }).isTTY = true;
    queueAnswers(['example.com']);
    expect(await prompts.promptSiteUrl()).toBe('https://example.com');
  });

  it('accepts an https URL verbatim', async () => {
    (process.stdin as { isTTY?: boolean }).isTTY = true;
    queueAnswers(['https://api.example.com']);
    expect(await prompts.promptSiteUrl()).toBe('https://api.example.com');
  });

  it('accepts an http URL verbatim', async () => {
    (process.stdin as { isTTY?: boolean }).isTTY = true;
    queueAnswers(['http://example.com']);
    expect(await prompts.promptSiteUrl()).toBe('http://example.com');
  });

  it('re-prompts when the entered value is invalid, then accepts a valid one', async () => {
    (process.stdin as { isTTY?: boolean }).isTTY = true;
    queueAnswers(['not a url with spaces', 'example.com']);
    expect(await prompts.promptSiteUrl()).toBe('https://example.com');
  });
});

// ---------------------------------------------------------------------------
// promptApiKey
// ---------------------------------------------------------------------------

describe('promptApiKey', () => {
  it('returns the default key on empty input', async () => {
    (process.stdin as { isTTY?: boolean }).isTTY = true;
    queueAnswers(['']);
    expect(await prompts.promptApiKey('default-key')).toBe('default-key');
  });

  it('returns the default key when the user types y', async () => {
    (process.stdin as { isTTY?: boolean }).isTTY = true;
    queueAnswers(['y']);
    expect(await prompts.promptApiKey('default-key')).toBe('default-key');
  });

  it('prompts for a custom key when the user declines, returning the entered value', async () => {
    (process.stdin as { isTTY?: boolean }).isTTY = true;
    queueAnswers(['n', 'my-secret-key']);
    const result = await prompts.promptApiKey('default-key');
    expect(result).toBe('my-secret-key');
  });

  it('re-prompts when the custom key is empty', async () => {
    (process.stdin as { isTTY?: boolean }).isTTY = true;
    queueAnswers(['no', '', 'valid-key']);
    const result = await prompts.promptApiKey('default-key');
    expect(result).toBe('valid-key');
  });
});
