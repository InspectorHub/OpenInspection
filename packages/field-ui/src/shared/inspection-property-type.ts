/**
 * The property-type vocabulary lives in shared-ui now (the hub wizard needs
 * it too); this re-export keeps every existing import site working, server
 * included.
 */
export {
  INSPECTION_PROPERTY_TYPES,
  type InspectionPropertyType,
} from "@core/shared-ui/inspection-property-type";
