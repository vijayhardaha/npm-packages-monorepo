/**
 * Build a compact user summary.
 *
 * @returns {{ id: string; name: string; active: boolean }}
 */
export function buildSummary(): { id: string; name: string; active: boolean } {
  return { id: '1', name: 'Ada', active: true };
}

/**
 * Create a job runner whose work is deferred.
 *
 * @returns {{
 *   id: string;
 *   status: string;
 *   run: () => Promise<void>;
 * }}
 */
export function createRunner(): { id: string; status: string; run: () => Promise<void>; } {
  return {
    id: 'job-1',
    status: 'idle',
    run: async () => {},
  };
}
