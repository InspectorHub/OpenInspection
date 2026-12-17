import { Card, Pill, EmptyState } from "@inspectorhub/shared-ui";
import { useHubMessages } from "./messages";
import type { ContactsTableProps } from "./ContactsTable";

/**
 * The contacts list as stacked cards — the narrow-host variant of
 * `ContactsTable` (a phone-width list where even the table's four always-on
 * columns crowd). Same data, same verbs, same empty copy; only the shape
 * changes, so the two lists cannot drift in what they offer.
 */
export function ContactCardList({
  filtered,
  onEdit,
  onArchive,
  onRestore,
  archivedView = false,
  onOpenContact,
  renderContactLink,
}: ContactsTableProps) {
  const messages = useHubMessages();
  if (filtered.length === 0) {
    return (
      <Card className="overflow-hidden">
        {archivedView ? (
          <EmptyState title={messages.contacts_archived_empty_title()} description={messages.contacts_archived_empty_desc()} />
        ) : (
          <EmptyState title={messages.contacts_table_empty_title()} description={messages.contacts_table_empty_desc()} />
        )}
      </Card>
    );
  }
  return (
    <ul className="space-y-2">
      {filtered.map((c) => (
        <li key={c.id}>
          <Card className="p-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                {renderContactLink ? (
                  renderContactLink(c, "font-medium text-ih-fg-1 hover:text-ih-primary-text hover:underline")
                ) : (
                  <button
                    type="button"
                    onClick={() => onOpenContact?.(c)}
                    className="font-medium text-ih-fg-1 hover:text-ih-primary-text hover:underline text-left"
                  >
                    {c.name}
                  </button>
                )}
                <div className="mt-0.5 space-y-0.5 text-[12px] text-ih-fg-3">
                  {c.email && <p className="wrap-anywhere">{c.email}</p>}
                  {c.phone && <p>{c.phone}</p>}
                  {c.agency && <p>{c.agency}</p>}
                </div>
              </div>
              <Pill tone="info">{c.type}</Pill>
            </div>
            <div className="mt-2 flex items-center justify-between">
              <span className="text-[12px] text-ih-fg-3 tabular-nums">
                {messages.contacts_field_inspections()}: {c.inspectionCount ?? 0}
                {c.type === "agent" && (
                  <>
                    {" · "}
                    {messages.contacts_agents_col_referrals()}: {c.referralCount ?? 0}
                  </>
                )}
              </span>
              {archivedView ? (
                <button type="button" onClick={() => onRestore?.(c)} className="text-ih-primary-text text-[12px] font-bold hover:underline min-h-9 px-1">{messages.contacts_action_restore()}</button>
              ) : (
                <span>
                  <button type="button" onClick={() => onEdit(c)} className="text-ih-primary-text text-[12px] font-bold hover:underline mr-3 min-h-9 px-1">{messages.common_edit()}</button>
                  <button type="button" onClick={() => onArchive(c)} className="text-ih-fg-3 text-[12px] font-bold hover:text-ih-fg-1 hover:underline min-h-9 px-1">{messages.contacts_action_archive()}</button>
                </span>
              )}
            </div>
          </Card>
        </li>
      ))}
    </ul>
  );
}
