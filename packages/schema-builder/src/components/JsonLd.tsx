import { type JSX } from 'react';

// Relative imports (instead of the `@/` alias) so vite-plugin-dts emits correct
// declaration paths — the alias rewrite produced a broken '../../utils/merge'
// reference in the published 1.2.0 tarball, breaking TS consumers of the react entry.
import { toGraph } from '../utils/schema';

/**
 * Serializes data to JSON and escapes HTML script-closing tags to prevent XSS injection.
 *
 * @param {unknown} data - The data object to serialize as a safe JSON string.
 *
 * @returns {string} An escaped JSON string safe for embedding inside a script tag.
 */
export function safeJsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

/**
 * Renders a Schema.org JSON-LD script tag with a graph of structured data entities.
 *
 * Accepts schema-dts entities (Person, WebSite, etc.) as well as plain objects.
 *
 * @param {{ data: object[] }} props - An array of Schema.org entity objects to embed.
 *
 * @returns {JSX.Element} A script element containing the serialized JSON-LD graph.
 */
export default function JsonLd({ data }: { data: object[] }): JSX.Element {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(toGraph(...data)) }} />;
}
