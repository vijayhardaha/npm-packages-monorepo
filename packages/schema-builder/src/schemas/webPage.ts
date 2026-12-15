import type { AboutPage, ContactPage, WebPage } from 'schema-dts';

import { buildId, mergeWithType, resolveUrl, validateUrl } from '@/utils';

/**
 * Options for building a Schema.org WebPage entity with routing and type information.
 */
export type WebPageOptions = {
  rootUrl: string;
  path: string;
  type?: 'WebPage' | 'AboutPage' | 'ContactPage';
  breadcrumb?: boolean;
  mainEntityId?: string;
};

/**
 * Internal function to build a WebPage schema with common properties.
 *
 * @param {WebPageOptions} options - Page metadata including URL, name, and type.
 * @param {Partial<WebPage>} [overrides] - Optional property overrides.
 *
 * @returns {WebPage & Record<string, unknown>} A WebPage schema entity.
 */
function buildWebPageSchema(options: WebPageOptions, overrides?: Partial<WebPage>): WebPage & Record<string, unknown> {
  const rootUrl = validateUrl(options.rootUrl);
  const canonicalUrl = resolveUrl(rootUrl, options.path);
  const personId = buildId(rootUrl, 'person');
  const orgId = buildId(rootUrl, 'organization');
  const webSiteID = buildId(rootUrl, 'website');
  const breadcrumbId = buildId(canonicalUrl, 'breadcrumb');

  const schema: WebPage = {
    '@type': options.type || 'WebPage',
    '@id': buildId(canonicalUrl, 'webpage'),

    name: '', // Your Page Name
    description: '', // A brief description of this page
    inLanguage: 'en',
    url: canonicalUrl,

    isPartOf: { '@id': webSiteID },
    publisher: { '@id': orgId },
    author: { '@id': personId },
    copyrightHolder: { '@id': personId },

    image: { '@type': 'ImageObject', url: `${canonicalUrl}/preview.png`, width: '1200', height: '630' },
  };

  if (options.mainEntityId) {
    schema.mainEntity = { '@id': options.mainEntityId };
  }

  if (options.breadcrumb) {
    schema.breadcrumb = { '@id': breadcrumbId };
  }

  return mergeWithType(schema, overrides);
}

/**
 * Builds a Schema.org WebPage structured data entity for a specific page.
 *
 * Date fields (`copyrightYear`, `dateModified`) are opt-in — pass them through
 * `overrides` so prerendered output stays deterministic.
 *
 * @param {WebPageOptions} options - Page metadata including URL, name, and type.
 * @param {Partial<WebPage>} [overrides] - Optional property overrides to merge into the schema.
 *
 * @returns {WebPage & Record<string, unknown>} A WebPage schema entity linked to the site, author, and publisher.
 */
export function webPageSchema(
  options: WebPageOptions,
  overrides?: Partial<WebPage>
): WebPage & Record<string, unknown> {
  return buildWebPageSchema(options, overrides);
}

/**
 * Builds a Schema.org AboutPage structured data entity.
 *
 * @param {WebPageOptions} options - Page metadata including URL, name, and description.
 * @param {Partial<AboutPage>} [overrides] - Optional property overrides to merge into the schema.
 *
 * @returns {AboutPage & Record<string, unknown>} An AboutPage schema entity.
 */
export function aboutPageSchema(
  options: WebPageOptions,
  overrides?: Partial<AboutPage>
): AboutPage & Record<string, unknown> {
  return buildWebPageSchema({ ...options, type: 'AboutPage' }, overrides) as AboutPage & Record<string, unknown>;
}

/**
 * Builds a Schema.org ContactPage structured data entity.
 *
 * @param {WebPageOptions} options - Page metadata including URL, name, and description.
 * @param {Partial<ContactPage>} [overrides] - Optional property overrides to merge into the schema.
 *
 * @returns {ContactPage & Record<string, unknown>} A ContactPage schema entity.
 */
export function contactPageSchema(
  options: WebPageOptions,
  overrides?: Partial<ContactPage>
): ContactPage & Record<string, unknown> {
  return buildWebPageSchema({ ...options, type: 'ContactPage' }, overrides) as ContactPage & Record<string, unknown>;
}
