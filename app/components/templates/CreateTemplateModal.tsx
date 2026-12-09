import { useRef } from "react";
import { Modal } from "@core/shared-ui";
import { m } from "~/paraglide/messages";
import type { Template } from "~/components/templates/types";

interface CreateTemplateModalProps {
  open: boolean;
  setCreateOpen: (open: boolean) => void;
  newName: string;
  setNewName: (name: string) => void;
  handleCreate: () => void;
  error?: unknown;
  /** #518 — templates already in this workspace offered as a starting point. */
  templates: Template[];
  startFromId: string;
  setStartFromId: (id: string) => void;
}

export function CreateTemplateModal({
  open,
  setCreateOpen,
  newName,
  setNewName,
  handleCreate,
  error,
  templates,
  startFromId,
  setStartFromId,
}: CreateTemplateModalProps) {
  const nameRef = useRef<HTMLInputElement>(null);

  return (
    <Modal
      open={open}
      onClose={() => setCreateOpen(false)}
      title={m.templates_create_title()}
      size="sm"
      initialFocusRef={nameRef}
      footer={
        <button
          type="button"
          onClick={handleCreate}
          disabled={!newName.trim()}
          className="h-8 px-4 rounded-md bg-ih-primary text-ih-fg-inverse font-bold text-[13px] hover:bg-ih-primary-600 disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {m.templates_create_submit()}
        </button>
      }
    >
      <div>
        <label className="block text-[12px] font-bold text-ih-fg-3 mb-1">{m.templates_name_label()}</label>
        <input
          ref={nameRef}
          value={newName} enterKeyHint="done"
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && handleCreate()}
          placeholder={m.templates_create_name_placeholder()}
          className="w-full h-9 px-3 rounded-md border border-ih-border bg-ih-bg-card text-[16px] outline-none focus:shadow-ih-focus"
        />
      </div>
      {/* #518 — a real template always starts from another real template.
          Offer the ones already loaded; "Blank" keeps the old behaviour. */}
      {templates.length > 0 && (
        <label className="block mt-3 text-[12px] font-bold text-ih-fg-3">
          {m.templates_create_start_from()}
          <select
            value={startFromId}
            onChange={(e) => setStartFromId(e.target.value)}
            className="mt-1 w-full h-9 px-2 rounded-md border border-ih-border bg-ih-bg-card text-[16px] outline-none"
            data-testid="create-template-start-from"
          >
            <option value="">{m.templates_create_blank()}</option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </select>
        </label>
      )}
      {typeof error === "string" && (
        <p className="mt-3 text-[12px] text-ih-bad-fg font-medium">{error}</p>
      )}
    </Modal>
  );
}
