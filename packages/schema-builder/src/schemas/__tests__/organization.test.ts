import { describe, it, expect } from 'vitest';

import { organizationSchema } from '../organization';

// describe: Tests for organizationSchema
describe('organizationSchema', () => {
  // it: should create a valid Organization schema
  it('should create a valid Organization schema', () => {
    const result = organizationSchema({ rootUrl: 'https://example.com' });
    // expect: confirms schema type is Organization
    expect((result as unknown as Record<string, unknown>)['@type']).toBe('Organization');
  });

  // it: should throw error for invalid rootUrl
  it('should throw error for invalid rootUrl', () => {
    // expect: invalid rootUrl triggers error
    expect(() => organizationSchema({ rootUrl: '' })).toThrow();
  });

  // it: should not read the clock for foundingDate
  it('should omit foundingDate when not provided', () => {
    const result = organizationSchema({ rootUrl: 'https://example.com' }) as unknown as Record<string, unknown>;
    // expect: no unstable clock read is baked into the schema
    expect(result.foundingDate).toBeUndefined();
  });

  // it: should accept a caller-provided foundingDate
  it('should apply foundingDate overrides', () => {
    const result = organizationSchema(
      { rootUrl: 'https://example.com' },
      { foundingDate: '2024' }
    ) as unknown as Record<string, unknown>;
    // expect: foundingDate comes from the caller
    expect(result.foundingDate).toBe('2024');
  });
});
