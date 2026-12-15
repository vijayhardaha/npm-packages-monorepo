import type { Organization } from 'schema-dts';

import { buildId, mergeWithType, validateUrl } from '@/utils';

/** Options for building a Schema.org Organization entity. */
export type OrganizationOptions = { rootUrl: string };

/**
 * Builds a Schema.org Organization structured data entity linked to the site creator.
 *
 * Date fields (such as `foundingDate`) are opt-in: pass them through `overrides`
 * so prerendered output stays deterministic. Reading the clock here would make
 * the entity unstable and break frameworks that forbid `new Date()` during
 * prerendering.
 *
 * @param {OrganizationOptions} options - The root URL for generating organization identifiers.
 * @param {Partial<Organization>} [overrides] - Optional property overrides to merge into the schema.
 *
 * @returns {Organization & Record<string, unknown>} An Organization schema entity with logo and founder references.
 */
export function organizationSchema(
  options: OrganizationOptions,
  overrides?: Partial<Organization>
): Organization & Record<string, unknown> {
  const rootUrl = validateUrl(options.rootUrl);
  const personId = buildId(rootUrl, 'person');
  const orgId = buildId(rootUrl, 'organization');

  const schema: Organization = {
    '@type': 'Organization',
    '@id': orgId,
    name: '', // Your Name or Organization
    description: '', // A brief description of your organization
    url: rootUrl,
    logo: { '@type': 'ImageObject', url: `${rootUrl}/logo.png`, width: '512', height: '512' },
    founder: { '@id': personId },
  };

  return mergeWithType(schema, overrides);
}
