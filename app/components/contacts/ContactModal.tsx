import { useFetcher } from "react-router";
import { useForm, type SubmissionResult } from "@conform-to/react";
import { parseWithZod } from "@conform-to/zod/v4";
import { makeAddContactSchema } from "~/lib/forms/contacts.schema";
import { HubUiProvider, ContactModal as HubContactModal } from "@core/hub-ui";
import { SUPPORTED_CONTACT_LOCALES } from "../../../server/lib/i18n/contact-locale";
import { localeLabel } from "~/lib/locales";
import { useSubmitLatch } from "~/hooks/useSubmitLatch";
import { hubMessages } from "~/components/hub-ui-messages";
import type { Contact } from "./contacts-helpers";

/**
 * Web adapter for the hub-ui contact dialog: this app owns the fetcher, the
 * Conform validation and the submit latch; the package owns the dialog.
 */
export function ContactModal({
  open,
  onClose,
  contact,
}: {
  open: boolean;
  onClose: () => void;
  contact: Contact | null;
}) {
  const fetcher = useFetcher();
  const latch = useSubmitLatch(fetcher.state);

  // Conform: server validation flows back through fetcher.data (same as
  // useActionData but scoped to this fetcher). Cast to SubmissionResult<string[]>
  // so Conform's field accessor types are fully resolved (fields.*.errors is
  // string[] | undefined, not unknown[]).
  const lastResult =
    fetcher.data && typeof fetcher.data === "object" && "ok" in (fetcher.data as object)
      ? undefined // success sentinel — don't feed ok:true as a SubmissionResult
      : (fetcher.data as SubmissionResult<string[]> | undefined);

  const [form, fields] = useForm({
    lastResult,
    onValidate({ formData }) {
      return parseWithZod(formData, { schema: makeAddContactSchema() });
    },
    // eager-after-error: validate on blur first; once there's an error, switch
    // to real-time revalidation on every keystroke (project validation pattern).
    shouldValidate: "onBlur",
    shouldRevalidate: "onInput",
  });

  // Close after a successful submission (fetcher.data has ok:true).
  const fetcherOk = (fetcher.data as { ok?: boolean } | undefined)?.ok;

  const field = (f: { id: string; name: string; errors?: string[] }) => ({
    id: f.id,
    name: f.name,
    errors: f.errors,
  });

  return (
    <HubUiProvider messages={hubMessages}>
      <HubContactModal
        open={open}
        onClose={onClose}
        contact={contact}
        formId={form.id}
        submitting={fetcher.state !== "idle"}
        fields={{
          type: field(fields.type),
          name: field(fields.name),
          email: field(fields.email),
          phone: field(fields.phone),
          agency: field(fields.agency),
          locale: field(fields.locale),
        }}
        formError={form.errors?.[0]}
        localeOptions={SUPPORTED_CONTACT_LOCALES.map((tag) => ({ value: tag, label: localeLabel(tag) }))}
        onSubmit={(e) => {
          latch((ev) => {
            form.onSubmit(ev);
            if (fetcherOk) setTimeout(onClose, 200);
          })(e);
          // Conform leaves a valid submit alive and the latch leaves the first
          // one alive; the package renders a plain form, so the post goes
          // through the fetcher here instead of a fetcher.Form intercepting
          // the native submit. This preventDefault must stay OUTSIDE the
          // latched handler: the latch reads defaultPrevented to decide
          // whether the submit it just saw was real.
          if (!e.defaultPrevented) {
            e.preventDefault();
            fetcher.submit(e.currentTarget, { method: "post" });
          }
        }}
      />
    </HubUiProvider>
  );
}
