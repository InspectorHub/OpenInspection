import type { FormEvent } from "react";
import { Modal, Button } from "@inspectorhub/shared-ui";
import { useHubMessages } from "./messages";
import type { Contact } from "./contacts";

/** One field's wiring, as the host's form library names it. */
export interface ContactFormField {
  id: string;
  name: string;
  errors?: string[];
}

export interface ContactModalProps {
  open: boolean;
  onClose: () => void;
  contact: Contact | null;
  /** The form element's id; the footer's Save button submits it by reference. */
  formId: string;
  /** A save is in flight (the host's mutation state). */
  submitting: boolean;
  fields: {
    type: ContactFormField;
    name: ContactFormField;
    email: ContactFormField;
    phone: ContactFormField;
    agency: ContactFormField;
    locale: ContactFormField;
  };
  /** A form-level error (the host's validation/mutation result), if any. */
  formError?: string;
  /** The language tags the host accepts, with their display labels. */
  localeOptions: Array<{ value: string; label: string }>;
  /**
   * The host owns the submit: it validates and posts. The dialog renders a
   * plain form whose fields carry the host's names, so the host reads the
   * values from the submit event exactly as it would its own form.
   */
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}

export function ContactModal({
  open,
  onClose,
  contact,
  formId,
  submitting,
  fields,
  formError,
  localeOptions,
  onSubmit,
}: ContactModalProps) {
  const messages = useHubMessages();
  const isEdit = !!contact;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={isEdit ? messages.contacts_modal_edit_title() : messages.contacts_action_add()}
      size="lg"
      footer={
        <>
          <Button variant="secondary" type="button" onClick={onClose}>{messages.common_cancel()}</Button>
          <Button variant="primary" type="submit" form={formId} pending={submitting}>{messages.common_save()}</Button>
        </>
      }
    >
      <form
        method="post"
        id={formId}
        onSubmit={onSubmit}
        noValidate
        className="space-y-4"
      >
        <input type="hidden" name="intent" value={isEdit ? "update" : "create"} />
        {isEdit && <input type="hidden" name="id" value={contact.id} />}

          <div>
            <label htmlFor={fields.type.id} className="block text-[10px] font-bold text-ih-fg-3 uppercase tracking-widest mb-1.5">{messages.contacts_modal_type_label()}</label>
            <select
              id={fields.type.id}
              name={fields.type.name}
              defaultValue={contact?.type || "client"}
              className="w-full px-3 py-2 rounded-md border border-ih-border bg-ih-bg-card focus:border-ih-primary focus:ring-1 focus:ring-ih-primary outline-none text-[16px]"
            >
              <option value="client">{messages.contacts_type_client()}</option>
              <option value="agent">{messages.contacts_type_agent()}</option>
              {/* IA-96 — matches the third `kind` an inspection role can have.
                  Without it, a contact created under a contractor role could
                  never be corrected here: the select had nothing to hold it. */}
              <option value="other">{messages.contacts_type_other()}</option>
            </select>
          </div>

          <div>
            <label htmlFor={fields.name.id} className="block text-[10px] font-bold text-ih-fg-3 uppercase tracking-widest mb-1.5">{messages.contacts_modal_name_label()}</label>
            <input
              id={fields.name.id}
              name={fields.name.name}
              type="text" autoCapitalize="words"
              defaultValue={contact?.name || ""}
              placeholder={messages.contacts_modal_name_placeholder()}
              aria-invalid={fields.name.errors ? true : undefined}
              className="w-full px-3 py-2 rounded-md border border-ih-border bg-ih-bg-card focus:border-ih-primary focus:ring-1 focus:ring-ih-primary outline-none text-[16px]"
            />
            {fields.name.errors && (
              <p className="mt-1 text-xs text-ih-bad-fg">{fields.name.errors[0]}</p>
            )}
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label htmlFor={fields.email.id} className="block text-[10px] font-bold text-ih-fg-3 uppercase tracking-widest mb-1.5">{messages.contacts_field_email()}</label>
              <input
                id={fields.email.id}
                name={fields.email.name}
                type="email" inputMode="email" autoCapitalize="none" autoCorrect="off" spellCheck={false}
                defaultValue={contact?.email || ""}
                placeholder={messages.contacts_modal_email_placeholder()}
                aria-invalid={fields.email.errors ? true : undefined}
                readOnly={isEdit && contact?.type === "agent"}
                className={`w-full px-3 py-2 rounded-md border border-ih-border bg-ih-bg-card focus:border-ih-primary focus:ring-1 focus:ring-ih-primary outline-none text-[16px] ${
                  isEdit && contact?.type === "agent" ? "opacity-60 cursor-not-allowed" : ""
                }`}
              />
              {isEdit && contact?.type === "agent" ? (
                <p className="mt-1 text-xs text-ih-fg-3">{messages.contacts_agent_email_locked_hint()}</p>
              ) : fields.email.errors ? (
                <p className="mt-1 text-xs text-ih-bad-fg">{fields.email.errors[0]}</p>
              ) : null}
            </div>
            <div>
              <label htmlFor={fields.phone.id} className="block text-[10px] font-bold text-ih-fg-3 uppercase tracking-widest mb-1.5">{messages.contacts_field_phone()}</label>
              <input
                id={fields.phone.id}
                name={fields.phone.name}
                type="tel" inputMode="tel"
                defaultValue={contact?.phone || ""}
                placeholder={messages.contacts_modal_phone_placeholder()}
                className="w-full px-3 py-2 rounded-md border border-ih-border bg-ih-bg-card focus:border-ih-primary focus:ring-1 focus:ring-ih-primary outline-none text-[16px]"
              />
            </div>
          </div>

          <div>
            <label htmlFor={fields.agency.id} className="block text-[10px] font-bold text-ih-fg-3 uppercase tracking-widest mb-1.5">{messages.contacts_field_agency()}</label>
            <input
              id={fields.agency.id}
              name={fields.agency.name}
              type="text" autoCapitalize="words"
              defaultValue={contact?.agency || ""}
              placeholder={messages.contacts_modal_agency_placeholder()}
              className="w-full px-3 py-2 rounded-md border border-ih-border bg-ih-bg-card focus:border-ih-primary focus:ring-1 focus:ring-ih-primary outline-none text-[16px]"
            />
          </div>

          {/* The language to address this person in. Staff set it as a
              CORRECTION — the client said so on the phone, or picked wrong on
              the booking form — so "Not set" has to be reachable again, and is
              the first option rather than a pre-selected English: a stored
              value is a stated preference, and only a stated preference is
              evidence anyone wants another language.

              Same three-state shape and the same option labels as the profile
              picker in Settings, over the same list of tags the host accepts
              (`localeOptions`). */}
          <div>
            <label htmlFor={fields.locale.id} className="block text-[10px] font-bold text-ih-fg-3 uppercase tracking-widest mb-1.5">{messages.contacts_field_language()}</label>
            <select
              id={fields.locale.id}
              name={fields.locale.name}
              defaultValue={contact?.locale ?? ""}
              className="w-full px-3 py-2 rounded-md border border-ih-border bg-ih-bg-card focus:border-ih-primary focus:ring-1 focus:ring-ih-primary outline-none text-[16px]"
            >
              <option value="">{messages.contacts_modal_language_unset_option()}</option>
              {localeOptions.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </div>

        {formError && (
          <div className="px-3 py-2 rounded-md bg-ih-bad-bg border border-ih-bad text-sm text-ih-bad-fg">
            {formError}
          </div>
        )}
      </form>
    </Modal>
  );
}
