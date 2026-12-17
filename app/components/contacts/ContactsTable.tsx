import { Link } from "react-router";
import { HubUiProvider, ContactsTable as HubContactsTable } from "@core/hub-ui";
import { hubMessages } from "~/components/hub-ui-messages";
import type { Contact } from "./contacts-helpers";

/**
 * Web adapter for the hub-ui contacts table: this app owns the router link to
 * a contact's page (a real anchor, so long-press / open-in-new-tab work); the
 * package owns the table.
 */
export function ContactsTable(props: {
  filtered: Contact[];
  onEdit: (c: Contact) => void;
  onArchive: (c: Contact) => void;
  onRestore?: (c: Contact) => void;
  archivedView?: boolean;
}) {
  return (
    <HubUiProvider messages={hubMessages}>
      <HubContactsTable
        {...props}
        renderContactLink={(c, className) => (
          <Link to={`/contacts/${c.id}`} className={className}>
            {c.name}
          </Link>
        )}
      />
    </HubUiProvider>
  );
}
