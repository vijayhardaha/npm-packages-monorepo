import type { FAQPage } from 'schema-dts';

import { buildId, mergeWithType, resolveUrl, validateUrl } from '@/utils';

/** A single FAQ entry with a question and its answer. */
export type FaqPageItem = { question: string; answer: string };

/** Options for building a Schema.org FAQPage entity. */
export type FaqPageOptions = { rootUrl: string; path: string; items: FaqPageItem[] };

/**
 * Builds a Schema.org FAQPage structured data entity from a list of questions and answers.
 *
 * @param {FaqPageOptions} options - The root URL, page path, and FAQ items.
 * @param {Partial<FAQPage>} [overrides] - Optional property overrides to merge into the schema.
 *
 * @returns {FAQPage & Record<string, unknown>} A FAQPage schema entity with a mainEntity list of questions.
 */
export function faqPageSchema(
  options: FaqPageOptions,
  overrides?: Partial<FAQPage>
): FAQPage & Record<string, unknown> {
  const rootUrl = validateUrl(options.rootUrl);
  const canonicalUrl = resolveUrl(rootUrl, options.path);

  const schema: FAQPage = {
    '@type': 'FAQPage',
    '@id': buildId(canonicalUrl, 'faq'),
    url: canonicalUrl,
    mainEntityOfPage: { '@id': buildId(canonicalUrl, 'webpage') },
    mainEntity: options.items.map((item) => ({
      '@type': 'Question',
      name: item.question,
      acceptedAnswer: { '@type': 'Answer', text: item.answer },
    })),
  };

  return mergeWithType(schema, overrides);
}
