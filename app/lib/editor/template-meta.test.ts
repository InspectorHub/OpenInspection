// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { serializeTemplateMeta } from '~/lib/editor/template-meta';

describe('serializeTemplateMeta', () => {
  it('emits propertyType + subtype for commercial', () => {
    expect(serializeTemplateMeta('commercial', 'office')).toEqual({ propertyType: 'commercial', commercialSubtype: 'office' });
  });
  it('drops subtype for non-commercial', () => {
    expect(serializeTemplateMeta('single-family', 'office')).toEqual({ propertyType: 'single-family' });
  });
  it('emits nothing when unspecified', () => {
    expect(serializeTemplateMeta(undefined, undefined)).toEqual({});
  });
});
