import { useEffect } from "react";
import { Link, useFetcher } from "react-router";
import { Button, Pill, Card, Modal, EmptyState, pendingProps, PENDING_CLASS } from "@core/shared-ui";
import type { MessageTemplate } from "~/components/settings/TemplateEditorModal";
import { useSubmitLatch } from "~/hooks/useSubmitLatch";
import { m } from "~/paraglide/messages";
import { SUPPORTED_CONTACT_LOCALES } from "../../server/lib/i18n/contact-locale";
import { localeLabel } from "~/lib/locales";

// ─── Types ───────────────────────────────────────────────────────────────────

/** One template, in however many languages the tenant has written it. */
export interface TemplateGroup {
  key: string;
  name: string;
  channel: "email" | "sms";
  /** Oldest first — the same order the send path resolves duplicates in. */
  variants: MessageTemplate[];
  /** The row a new language version is seeded from. */
  base: MessageTemplate;
  /** Supported languages this template has NOT been written in yet. */
  missing: string[];
}

/**
 * Group rows into templates-with-versions.
 *
 * The tenant thinks "my reminder email, in Spanish" — one template they have
 * written twice. A flat list showing two unrelated rows called "Reminder"
 * invites deleting the wrong one, and hides the fact that a language is
 * missing, which is the thing they cannot otherwise see.
 *
 * Grouping is by (name, channel), matching how the send path finds a variant.
 * Nothing enforces uniqueness on (name, channel, locale), so a group can hold
 * two rows in one language; both are listed rather than silently collapsed, so
 * a duplicate is visible to the person who can fix it.
 */
export function groupTemplateVariants(templates: MessageTemplate[]): TemplateGroup[] {
  const groups = new Map<string, TemplateGroup>();
  for (const t of templates) {
    const key = `${t.channel}::${t.name}`;
    const g = groups.get(key);
    if (g) { g.variants.push(t); continue; }
    groups.set(key, { key, name: t.name, channel: t.channel, variants: [t], base: t, missing: [] });
  }
  for (const g of groups.values()) {
    g.variants.sort((a, b) => (a.createdAt - b.createdAt) || a.id.localeCompare(b.id));
    g.base = g.variants[0];
    const present = new Set(g.variants.map((v) => v.locale));
    g.missing = SUPPORTED_CONTACT_LOCALES.filter((l) => !present.has(l));
  }
  return [...groups.values()];
}

export interface ReferencingAutomation {
  id: string;
  name: string;
}

// ─── Template list ────────────────────────────────────────────────────────────

export function TemplateList({
  groups,
  onEdit,
  onAddVariant,
  onDelete,
}: {
  groups: TemplateGroup[];
  onEdit: (t: MessageTemplate) => void;
  onAddVariant: (g: TemplateGroup, locale: string) => void;
  onDelete: (t: MessageTemplate) => void;
}) {
  const fetcher = useFetcher<{ ok: boolean; error?: string }>();
  const latch = useSubmitLatch(fetcher.state);

  if (groups.length === 0) {
    return (
      <Card>
        <EmptyState
          title={m.settings_msgtpl_empty_title()}
          description={m.settings_msgtpl_empty_desc()}
        />
      </Card>
    );
  }

  return (
    <Card>
      <div className="divide-y divide-ih-border">
        {groups.map((g) => {
          const t = g.base;
          return (
          <div
            key={g.key}
            className="flex items-start gap-4 px-5 py-3.5 hover:bg-ih-bg-muted transition-colors"
          >
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[13px] font-bold text-ih-fg-1">{g.name}</span>
                {t.isSeeded && <Pill tone="info">{m.settings_msgtpl_builtin_pill()}</Pill>}
              </div>
              {t.subject && (
                <p className="text-[11px] text-ih-fg-3 mt-0.5 truncate">{m.settings_msgtpl_subject_prefix({ subject: t.subject })}</p>
              )}
              {t.variables.length > 0 && (
                <p className="text-[11px] text-ih-fg-3 mt-0.5">
                  {m.settings_msgtpl_variables_prefix({ vars: t.variables.map((v) => `{{${v}}}`).join(", ") })}
                </p>
              )}
              <VariantRow group={g} onEdit={onEdit} onAddVariant={onAddVariant} onDelete={onDelete} />
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <fetcher.Form method="post" onSubmit={latch()}>
                <input type="hidden" name="intent" value="duplicate" />
                <input type="hidden" name="id" value={t.id} />
                <button
                  type="submit"
                  {...pendingProps(fetcher.state !== "idle")}
                  className={`text-[12px] text-ih-fg-3 font-semibold hover:text-ih-fg-1 ${PENDING_CLASS}`}
                >
                  {m.settings_msgtpl_duplicate()}
                </button>
              </fetcher.Form>
            </div>
          </div>
          );
        })}
      </div>
    </Card>
  );
}

// ─── Language versions ────────────────────────────────────────────────────────

/**
 * Which languages this template has been written in, and which it has not.
 *
 * The missing ones are shown as an INVITATION, not an error: most companies
 * will only ever write one language, and a warning colour would tell them
 * something is broken when nothing is. Recipients in a language nobody wrote
 * still receive the message — that is the fallback, and saying so here is what
 * stops "my Spanish clients got English" being filed as a bug.
 */
function VariantRow({
  group,
  onEdit,
  onAddVariant,
  onDelete,
}: {
  group: TemplateGroup;
  onEdit: (t: MessageTemplate) => void;
  onAddVariant: (g: TemplateGroup, locale: string) => void;
  onDelete: (t: MessageTemplate) => void;
}) {
  return (
    <div className="mt-2 flex items-center gap-1.5 flex-wrap">
      <span className="text-[11px] text-ih-fg-3 mr-0.5">{m.settings_msgtpl_languages_label()}</span>
      {group.variants.map((v) => (
        <span key={v.id} className="inline-flex items-center rounded-md border border-ih-border bg-ih-bg-card">
          <button
            onClick={() => onEdit(v)}
            className="text-[11px] px-2 py-0.5 font-semibold text-ih-primary-text hover:underline"
          >
            {localeLabel(v.locale)}
          </button>
          {!v.isSeeded && (
            <button
              onClick={() => onDelete(v)}
              aria-label={m.settings_msgtpl_delete_variant_aria({ language: localeLabel(v.locale) })}
              className="text-[11px] pr-2 pl-0.5 text-ih-fg-3 hover:text-ih-bad-fg"
            >
              ×
            </button>
          )}
        </span>
      ))}
      {group.missing.map((loc) => (
        <button
          key={loc}
          onClick={() => onAddVariant(group, loc)}
          className="text-[11px] px-2 py-0.5 rounded-md border border-dashed border-ih-border text-ih-fg-3 hover:text-ih-fg-1 hover:border-ih-fg-3 transition-colors"
        >
          {m.settings_msgtpl_variant_add({ language: localeLabel(loc) })}
        </button>
      ))}
      {group.missing.length > 0 && (
        <span className="text-[11px] text-ih-fg-3 basis-full mt-0.5">
          {m.settings_msgtpl_variant_missing_note()}
        </span>
      )}
    </div>
  );
}

// ─── Delete modal ─────────────────────────────────────────────────────────────

export function DeleteModal({
  template,
  onClose,
}: {
  template: MessageTemplate;
  onClose: () => void;
}) {
  const fetcher = useFetcher<{
    ok: boolean;
    intent?: string;
    conflict?: boolean;
    referencing?: ReferencingAutomation[];
    error?: string;
  }>();

  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data?.ok) onClose();
  }, [fetcher.state, fetcher.data, onClose]);

  const latch = useSubmitLatch(fetcher.state);
  const isConflict = fetcher.data?.conflict === true;
  const referencing = fetcher.data?.referencing ?? [];

  return (
    <Modal
      open
      onClose={onClose}
      title={m.settings_msgtpl_delete_title()}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {m.common_cancel()}
          </Button>
          {!isConflict && (
            <fetcher.Form method="post" onSubmit={latch()}>
              <input type="hidden" name="intent" value="delete" />
              <input type="hidden" name="id" value={template.id} />
              <Button type="submit" variant="danger" pending={fetcher.state !== "idle"}>
                {m.common_delete()}
              </Button>
            </fetcher.Form>
          )}
        </>
      }
    >
      {isConflict ? (
        <div className="space-y-3">
          <p className="text-[13px] text-ih-fg-1">
            {m.settings_msgtpl_delete_conflict({ count: referencing.length, plural: referencing.length !== 1 ? "s" : "" })}
          </p>
          <ul className="space-y-1">
            {referencing.map((a) => (
              <li
                key={a.id}
                className="text-[13px] text-ih-fg-2 pl-3 border-l-2 border-ih-border"
              >
                {a.name}
              </li>
            ))}
          </ul>
          <p className="text-[12px] text-ih-fg-3">
            {m.settings_msgtpl_delete_conflict_hint()}
          </p>
        </div>
      ) : (
        <p className="text-[13px] text-ih-fg-2">
          {m.settings_msgtpl_delete_confirm_prefix()} <strong className="text-ih-fg-1">{template.name}</strong>{m.settings_msgtpl_delete_confirm_suffix()}
        </p>
      )}
    </Modal>
  );
}

// ─── Compliance SMS section ────────────────────────────────────────────────────

export function ComplianceSmsSection() {
  return (
    <section className="space-y-2">
      <h3 className="text-[13px] font-bold uppercase tracking-[0.15em] text-ih-fg-3">
        {m.settings_msgtpl_compliance_heading()}
      </h3>
      <Card className="p-4 space-y-3">
        <div>
          <p className="text-[13px] font-semibold text-ih-fg-1 mb-1">{m.settings_msgtpl_optin_heading()}</p>
          <p className="text-[12px] text-ih-fg-3">
            {m.settings_msgtpl_optin_desc_before()}{" "}
            <Link to="/settings/communication" className="text-ih-primary-text hover:underline">
              {m.settings_msgtpl_optin_link()}
            </Link>{" "}
            {m.settings_msgtpl_optin_desc_after()}
          </p>
        </div>
        <div>
          <p className="text-[13px] font-semibold text-ih-fg-1 mb-1">{m.settings_msgtpl_stopstart_heading()}</p>
          <p className="text-[12px] text-ih-fg-3">
            {m.settings_msgtpl_stopstart_desc()}
          </p>
        </div>
      </Card>
    </section>
  );
}
