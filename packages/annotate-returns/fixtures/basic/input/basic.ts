/**
 * Trim surrounding whitespace from a display name.
 *
 * @param {string} name - The raw name.
 *
 * @returns {string}
 */
export function formatName(name: string) {
  return name.trim();
}

/**
 * Pick a primitive label for any input value.
 *
 * @param {unknown} value - The value to inspect.
 *
 * @returns {string | number}
 */
export function pickPrimitive(value: unknown) {
  return typeof value === 'number' ? value : String(value);
}

/**
 * Load the ids of every active member.
 *
 * @returns {Promise<string[]>}
 */
export async function loadActiveIds() {
  return Promise.resolve(['1', '2']);
}

/**
 * Count entries by key.
 *
 * @returns {Record<string, number>}
 */
export function countByKey() {
  return { a: 1, b: 2 };
}
