import { useState } from "react";
import { Banner, Button } from "@core/shared-ui";
import { recognizeEquipmentAttributes } from "@core/field-ui/shared/equipment-attributes";
import { m } from "~/paraglide/messages";
import type { TemplateSection } from "./types";

/**
 * One-tap serial backfill for templates written before the equipment check
 * existed. An item that already records brand and model is equipment the
 * recall check can use — except it has nowhere to put the serial, which age
 * decoding needs. The banner offers to add a Serial attribute to exactly
 * those items; nothing changes until the owner taps, and the change then
 * saves through the editor's ordinary template save/autosave, like any other
 * structural edit. The template editor itself is the permission gate: only a
 * user who may edit the template ever sees this.
 */

interface RecognizedFields {
  fields: Partial<Record<"brand" | "model" | "serial", { id: string } | string>>;
}

const recognize = recognizeEquipmentAttributes as unknown as (
  attributes: NonNullable<TemplateSection["items"][number]["attributes"]>,
  values: Record<string, unknown>,
) => RecognizedFields;

function missingSerial(item: TemplateSection["items"][number]): boolean {
  const attributes = item.attributes ?? [];
  if (attributes.length === 0) return false;
  const { fields } = recognize(attributes, {});
  return Boolean(fields.brand && fields.model && !fields.serial);
}

/** How many items the one tap would touch. */
export function countEquipmentItemsMissingSerial(sections: TemplateSection[]): number {
  return sections.reduce(
    (count, section) => count + section.items.filter(missingSerial).length,
    0,
  );
}

/**
 * The sections with a Serial attribute added to every equipment item that
 * lacks one, directly after its model field so the nameplate fields stay
 * together. Items that already recognise a serial are untouched, so running
 * this twice changes nothing the second time.
 */
export function addSerialAttributes(sections: TemplateSection[]): TemplateSection[] {
  return sections.map((section) => ({
    ...section,
    items: section.items.map((item) => {
      if (!missingSerial(item)) return item;
      const attributes = [...(item.attributes ?? [])];
      const { fields } = recognize(attributes, {});
      const modelId = typeof fields.model === "string" ? fields.model : fields.model?.id;
      const modelIndex = attributes.findIndex((a) => a.id === modelId);
      attributes.splice(modelIndex + 1, 0, { id: "serial", name: "Serial", type: "text" });
      return { ...item, attributes };
    }),
  }));
}

export function SerialBackfillBanner({
  sections,
  onAdd,
}: {
  sections: TemplateSection[];
  onAdd: () => void;
}) {
  const [dismissed, setDismissed] = useState(false);
  const count = countEquipmentItemsMissingSerial(sections);
  if (dismissed || count === 0) return null;
  return (
    <Banner
      tone="info"
      dismissible
      onDismiss={() => setDismissed(true)}
      actions={
        <Button variant="secondary" size="sm" onClick={onAdd} className="min-h-11">
          {m.templates_edit_serial_backfill_add()}
        </Button>
      }
    >
      {count === 1
        ? m.templates_edit_serial_backfill_prompt_one({ count })
        : m.templates_edit_serial_backfill_prompt_other({ count })}
    </Banner>
  );
}
