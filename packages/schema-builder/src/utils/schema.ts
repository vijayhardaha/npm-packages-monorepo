import { validateUrl } from './url';

/**
 * Builds a schema ID from a URL and ID fragment.
 * Validates the URL and appends the ID fragment with a hash.
 *
 * @param {string} url - The base URL.
 * @param {string} id - The ID fragment.
 *
 * @returns {string} The combined schema ID.
 *
 * @example
 * buildId('https://example.com/', 'person'); // 'https://example.com#person'
 * buildId('https://example.com', 'website'); // 'https://example.com#website'
 *
 * @throws {Error} If the URL is invalid.
 */
export function buildId(url: string, id: string): string {
  const validated = validateUrl(url);
  return `${validated}#${id}`;
}

/**
 * Wraps entities in a `@graph` structure for multiple schemas.
 * Used when you need to return multiple interconnected schemas.
 *
 * Accepts any object, including schema-dts types (`Person`, `WebSite`, etc.)
 * which do not structurally satisfy `Record<string, unknown>`.
 *
 * @template T - The schema entity tuple (inferred from the provided entities).
 *
 * @param {...T} entities - Schema entities to include in the graph.
 *
 * @returns {{ '@context': 'https://schema.org'; '@graph': T } & Record<string, unknown>} A JSON-LD graph object with `@context` and `@graph`.
 *
 * @throws {Error} If no entities are provided or any entity is not a plain object.
 */
export function toGraph<T extends object[]>(
  ...entities: T
): { '@context': 'https://schema.org'; '@graph': T } & Record<string, unknown> {
  if (entities.length === 0) {
    throw new Error('At least one schema entity is required');
  }

  for (const entity of entities) {
    if (typeof entity !== 'object' || entity === null || Array.isArray(entity)) {
      throw new Error('All entities must be plain objects');
    }
  }

  return { '@context': 'https://schema.org', '@graph': entities };
}
