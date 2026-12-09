/**
 * Pure serialization for the template property-type fields (property type =
 * template identity). Kept separate from the React components so payload
 * building is unit-testable without a DOM.
 */
import type { PropertyType } from '../../components/template/types';

export function serializeTemplateMeta(
  propertyType?: PropertyType,
  commercialSubtype?: string,
): { propertyType?: PropertyType; commercialSubtype?: string } {
  const out: { propertyType?: PropertyType; commercialSubtype?: string } = {};
  if (propertyType) out.propertyType = propertyType;
  if (propertyType === 'commercial' && commercialSubtype) out.commercialSubtype = commercialSubtype;
  return out;
}

