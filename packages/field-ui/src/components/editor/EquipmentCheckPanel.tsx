import { useMemo } from "react";
import { EquipmentCheckGroup } from "./EquipmentCheckGroup";
import {
  recognize, type EquipmentCheckPanelProps, type RecognizedGroup,
} from "./equipment-check-types";
import { m } from "../../i18n";

export type { EquipmentCheckPanelProps } from "./equipment-check-types";

/**
 * Equipment age decoding and the CPSC recall check, inline under the item's
 * attributes.
 *
 * The two halves have different network needs and the panel keeps them
 * separate: age decoding is a local rule over the serial, so it answers
 * offline and on every keystroke; the recall check is a host resource
 * (`resources.equipmentCheck`, the `aiAssist` precedent), so an absent
 * resource or a lost connection degrades the panel to decoding only — no
 * toast, no blocked editing, no cleared fields.
 *
 * Nothing here writes on its own authority. A decoded year lands only when
 * the inspector taps it, through the same `onItemAttribute` path the
 * attribute grid uses. A recall conclusion becomes a report comment only
 * through the checkbox row (a confirmed recall starts checked, the other
 * tiers do not), added through the existing custom-defect path so it carries
 * a category and summary semantics like any other defect note. The rating is
 * never touched. Conclusions live in the session cache only; the comment the
 * inspector kept is the record.
 */

export function EquipmentCheckPanel(props: EquipmentCheckPanelProps) {
  const { attributes, values } = props;
  const recognized = useMemo(
    () => recognize(attributes, values),
    [attributes, values],
  );
  // One group per unit ("Condenser serial" + "Air handler serial" on one
  // item is two units); an ungrouped recognition is the single unit.
  const groups: RecognizedGroup[] =
    recognized.groups && recognized.groups.length > 0
      ? recognized.groups
      : [{ fields: recognized.fields, values: recognized.values }];
  const shown = groups.filter(
    (group) => group.fields.brand || group.fields.model || group.fields.serial,
  );
  if (shown.length === 0) return null;
  return (
    <section
      data-testid="equipment-check-panel"
      className="rounded-ih-card border border-ih-border px-3 py-2 space-y-2"
    >
      <h4 className="text-[11px] font-bold uppercase tracking-[0.1em] text-ih-fg-3">
        {m.editor_equipment_heading()}
      </h4>
      {shown.map((group) => (
        <EquipmentCheckGroup
          key={JSON.stringify([props.inspectionId ?? "", props.reportId ?? "", props.unitId ?? "", props.sectionId ?? "", props.itemId, group.unit ?? "_unit"])}
          {...props}
          group={group}
          showUnitHeading={shown.length > 1 && Boolean(group.unit)}
        />
      ))}
    </section>
  );
}

