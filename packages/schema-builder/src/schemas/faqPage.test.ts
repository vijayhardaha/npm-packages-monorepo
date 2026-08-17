/** Tests the FAQPage schema builder and its URL, item, and override behavior. */

import { describe, expect, it } from 'vitest';

import { faqPageSchema } from './faqPage';

describe('faqPageSchema', () => {
  it('builds an FAQPage schema from questions and answers', () => {
    const result = faqPageSchema({
      rootUrl: 'https://example.com',
      path: '/barcode-generator',
      items: [{ question: 'Is this tool free?', answer: 'Yes.' }],
    });

    expect(result).toMatchObject({
      '@type': 'FAQPage',
      '@id': 'https://example.com/barcode-generator#faq',
      url: 'https://example.com/barcode-generator',
      mainEntityOfPage: { '@id': 'https://example.com/barcode-generator#webpage' },
      mainEntity: [
        { '@type': 'Question', name: 'Is this tool free?', acceptedAnswer: { '@type': 'Answer', text: 'Yes.' } },
      ],
    });
  });

  it('builds an empty mainEntity list when there are no items', () => {
    const result = faqPageSchema({ rootUrl: 'https://example.com', path: 'faq', items: [] });

    expect(result.mainEntity).toEqual([]);
  });

  it('merges overrides into the schema', () => {
    const result = faqPageSchema(
      { rootUrl: 'https://example.com', path: 'faq', items: [] },
      { name: 'Frequently Asked Questions', about: 'Our product' }
    );

    expect(result).toMatchObject({ name: 'Frequently Asked Questions', about: 'Our product' });
  });

  it('throws for an invalid root URL', () => {
    expect(() => faqPageSchema({ rootUrl: '', path: 'faq', items: [] })).toThrow();
  });
});
