import { useState, useEffect, useRef } from "react";
import { Form, useLoaderData, useActionData, useFetcher, useNavigation } from "react-router";
import { SettingsCrumb } from "~/components/SettingsCrumb";
import { BrowserTimezoneHint } from "~/components/settings/BrowserTimezoneHint";
import { useSessionContext } from "~/hooks/useSessionContext";
import { useForm } from "@conform-to/react";
import { parseWithZod } from "@conform-to/zod/v4";
import type { Route } from "./+types/settings-profile";
import { requireToken } from "~/lib/session.server";
import { createApi } from "~/lib/api-client.server";
import { makeProfileSchema } from "~/lib/forms/settings.schema";
import { Select, pendingProps, PENDING_CLASS, useActionLatch } from "@core/shared-ui";
import { LOCALE_OPTIONS } from "~/lib/locales";
import { DateTimeFormatFields } from "~/components/settings/DateTimeFormatFields";
import { SectionNav } from "~/components/settings/SectionNav";
import { CredentialsEditor, type EditorCredential } from "~/components/settings/CredentialsEditor";
import { NotificationPreferencesCard } from "~/components/settings/NotificationPreferencesCard";
import { ProfilePhotoCard } from "~/components/settings/ProfilePhotoCard";
import { EmailSignatureCard, SavedSignatureCard } from "~/components/settings/SignatureCards";
import { InspectorIdentityFields } from "~/components/settings/InspectorIdentityFields";
import { useNotificationSaveToast } from "~/hooks/useNotificationSaveToast";
import { loadNotificationScreen } from "~/lib/settings-notifications.server";
import { useSubmitLatch } from "~/hooks/useSubmitLatch";
import { m } from "~/paraglide/messages";
import { useTimezoneOptions } from "~/hooks/useTimezoneOptions";
import { handleSettingsProfileAction } from "./settings-profile-action.server";

// Re-exported so existing import sites keep working: the helper lives in the
// client-safe ./settings-profile-signature.ts, not in the .server action module.
export { signatureEnabledFromForm } from "./settings-profile-signature";

export async function action(args: Route.ActionArgs) {
  return handleSettingsProfileAction(args);
}

// F68 — with no `meta` this page's browser tab reads only "OpenInspection".
// Why it is a catalogue key and not a literal: settings-meta-titles.test.ts.
export function meta() {
  return [{ title: m.settings_profile_meta_title() }];
}

/* ------------------------------------------------------------------ */
/*  Types                                                              */
/* ------------------------------------------------------------------ */

interface Profile {
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  // DB-12 / IA-26 — slug omitted; inspector booking slugs are frozen.
  photoUrl?: string | null;
  signatureEnabled?: boolean;
  signaturePreviewHtml?: string;
  savedSignature?: string | null;
  timezone?: string | null;
  locale?: string | null;
  dateFormat?: string | null;
  timeFormat?: string | null;
  statutoryLicenseType?: string | null; statutoryQualification?: string | null;
}

/* ------------------------------------------------------------------ */
/*  Loader                                                             */
/* ------------------------------------------------------------------ */

export async function loader({ request, context }: Route.LoaderArgs) {
  const token = await requireToken(context, request);
  const api = createApi(context, { token });
  const [res, credRes, notifications] = await Promise.all([
    api.profile.index.$get(),
    api.credentials.index.$get(),
    loadNotificationScreen(api),
  ]);
  const body = res.ok ? ((await res.json()) as Record<string, unknown>) : {};
  const credBody = credRes.ok ? ((await credRes.json()) as { data?: EditorCredential[] }) : { data: [] };
  return { profile: (body.data ?? {}) as Profile, credentials: credBody.data ?? [], notifications };
}

/* ------------------------------------------------------------------ */
/*  Action                                                             */
/* ------------------------------------------------------------------ */


/* ------------------------------------------------------------------ */
/*  Page                                                               */
/* ------------------------------------------------------------------ */

export default function SettingsProfilePage() {
  const { profile, credentials, notifications } = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  // DB-12 / IA-26 — useSessionContext / tenantSlug removed; slug section gone.

  // Conform owns the main profile form (default intent). The save-signature
  // intent is handled by a separate useFetcher below, so guard against feeding
  // a non-Conform actionData into useForm.
  const latch = useSubmitLatch();
  const [form, fields] = useForm({
    lastResult: actionData && "status" in actionData ? actionData : undefined,
    onValidate({ formData }) {
      return parseWithZod(formData, { schema: makeProfileSchema() });
    },
    shouldValidate: "onBlur",
    shouldRevalidate: "onInput",
  });

  // The profile form is the only thing left on this page that SUBMITS, so it is
  // the only thing that reads route navigation state.
  const savingProfile = useNavigation().state === "submitting";

  // Conform narrowing helpers (cat-7): actionData may be SubmissionResult or {success,error,...}
  const flashSuccess = actionData && "success" in actionData && actionData.success;
  const flashError = actionData && "error" in actionData && typeof actionData.error === "string" ? actionData.error : null;

  // Inspector credentials (Spec B) — mutations route through the action (BFF);
  // RR revalidates the loader afterward, so the editor re-renders with fresh rows.
  const credFetcher = useFetcher<{ success?: boolean; error?: string; intent?: string }>();
  const credImageFetcher = useFetcher<{ success?: boolean; error?: string; intent?: string }>();
  // Credentials save on BLUR — the most invisible save on the page, because
  // nothing moves when it works and nothing moves when it does not. Both
  // fetchers report, so leaving a field is a confirmable act.
  useNotificationSaveToast({
    data: credFetcher.data ?? null,
    failed: credFetcher.data?.success === false,
    error: credFetcher.data?.error ?? null,
  });
  useNotificationSaveToast({
    data: credImageFetcher.data ?? null,
    failed: credImageFetcher.data?.success === false,
    error: credImageFetcher.data?.error ?? null,
  });
  const [uploadingCredId, setUploadingCredId] = useState<string | null>(null);
  // The row the last upload was for, kept so a refusal can be shown ON it.
  const [lastUploadCredId, setLastUploadCredId] = useState<string | null>(null);
  const credUploadError = lastUploadCredId && credImageFetcher.data?.success === false
    ? { id: lastUploadCredId, message: credImageFetcher.data.error ?? m.settings_error_save_failed() }
    : null;
  useEffect(() => {
    if (credImageFetcher.state === "idle") setUploadingCredId(null);
  }, [credImageFetcher.state]);
  // A latch for the click-driven writes: a double click on Add would create two blank rows, and a
  // second Delete writes a second audit entry, all before the fetcher's pending state renders.
  const credLatch = useActionLatch(credFetcher.state !== "idle");
  // Label and member number save on blur, which a touch tap delivers in the same task as the click on
  // Add or Remove that moved the focus. Sharing one latch would swallow that click, so the blur save has its own.
  const credUpdateLatch = useActionLatch(credFetcher.state !== "idle");
  const onCredAdd = () => credLatch(() => credFetcher.submit({ intent: "credential-add" }, { method: "post" }));
  const onCredUpdate = (id: string, patch: { label?: string; memberNumber?: string }) =>
    credUpdateLatch(() => credFetcher.submit(
      {
        intent: "credential-update",
        id,
        ...(patch.label !== undefined ? { label: patch.label } : {}),
        ...(patch.memberNumber !== undefined ? { memberNumber: patch.memberNumber } : {}),
      },
      { method: "post" },
    ));
  const onCredDelete = (id: string) => credLatch(() => credFetcher.submit({ intent: "credential-delete", id }, { method: "post" }));
  const onCredReorder = (orderedIds: string[]) =>
    credLatch(() => credFetcher.submit({ intent: "credential-reorder", ids: orderedIds.join(",") }, { method: "post" }));
  // Each upload purges the row's old image then writes a new random-keyed one, so two uploads
  // started in one frame would both read the same old key and leave one object orphaned.
  const credImageLatch = useActionLatch(credImageFetcher.state !== "idle");
  const onCredUpload = (id: string, file: File) => credImageLatch(() => {
    setUploadingCredId(id);
    setLastUploadCredId(id);
    const f = new FormData();
    f.append("intent", "credential-image");
    f.append("id", id);
    f.append("image", file);
    credImageFetcher.submit(f, { method: "post", encType: "multipart/form-data" });
  });

  // Timezone field — the tenant's own display tz. The <select> stays
  // uncontrolled (Conform reparses its DOM value on submit); we mirror the
  // current value into state only so the browser-timezone hint knows whether to
  // show. Adopting the browser zone writes the DOM value (that is what gets
  // submitted) + fires a native change so Conform revalidates and the hint
  // re-evaluates. The submitted value comes from `el.value`, not from any dirty
  // flag — the save bar is always shown, not dirty-gated.
  const companyTz = useSessionContext()?.branding.defaultTimezone ?? null;
  const tzSelectRef = useRef<HTMLSelectElement>(null);
  const [selectedTz, setSelectedTz] = useState(profile.timezone ?? "");
  const timezoneOptions = useTimezoneOptions(profile.timezone);
  function adoptBrowserTz(zone: string) {
    const el = tzSelectRef.current;
    if (el) {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
      setter?.call(el, zone);
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }
    setSelectedTz(zone);
  }

  const navSections = [
    { id: "profile-details", label: m.settings_profile_crumb() },
    { id: "photo", label: m.settings_profile_photo_heading() },
    { id: "signature", label: m.settings_profile_signature_heading() },
    { id: "saved-signature", label: m.settings_profile_saved_signature_heading() },
    { id: "credentials", label: m.settings_profile_credentials_heading() },
    { id: "notifications", label: m.settings_notifications_eyebrow() },
  ];

  return (
    <div className="space-y-ih-list">
      <SettingsCrumb items={[{ label: m.settings_crumb_settings(), href: "/settings" }, { label: m.settings_profile_crumb() }]} />
      <p className="text-[13px] text-ih-fg-3">{m.settings_profile_subtitle()}</p>

      {/* In-page section navigation (sticky; scroll-spy). Shows only when ≥3 sections visible. */}
      <SectionNav sections={navSections} />

      {/* Flash */}
      {flashSuccess && (
        <div className="px-4 py-2.5 rounded-md bg-ih-ok-bg border border-ih-ok-fg/20 text-[13px] text-ih-ok-fg font-medium">
          {m.settings_profile_flash_saved()}
        </div>
      )}
      {flashError ? (
        <div className="px-4 py-2.5 rounded-md bg-ih-bad-bg border border-ih-bad text-[13px] text-ih-bad-fg font-medium">
          {flashError}
        </div>
      ) : null}

      <Form
        method="post"
        id={form.id}
        onSubmit={latch(form.onSubmit)}
        noValidate
        className="space-y-5"
      >
        {/* Identity fields */}
        <section id="profile-details" className="bg-ih-bg-card rounded-lg border border-ih-border p-6 space-y-6 scroll-mt-12">
          <InspectorIdentityFields
            nameField={fields.name}
            phoneField={fields.phone}
            name={profile.name ?? null}
            phone={profile.phone ?? null}
            statutoryLicenseType={profile.statutoryLicenseType ?? null}
            statutoryQualification={profile.statutoryQualification ?? null}
          />

          <div className="max-w-md">
            <Select
              ref={tzSelectRef}
              label={m.settings_profile_timezone_label()}
              name="timezone"
              defaultValue={profile.timezone ?? ""}
              onChange={(e) => setSelectedTz(e.target.value)}
              hint={m.settings_profile_timezone_hint()}
              options={[
                {
                  value: "",
                  label: companyTz
                    ? m.settings_profile_timezone_company_named({ zone: companyTz.replace(/_/g, " ") })
                    : m.settings_profile_timezone_inherit_option(),
                },
                ...timezoneOptions,
              ]}
            />
            <BrowserTimezoneHint
              effectiveValue={selectedTz || companyTz || ""}
              onUse={adoptBrowserTz}
            />
          </div>

          <div className="max-w-md">
            <Select
              label={m.settings_profile_locale_label()}
              name="locale"
              defaultValue={profile.locale ?? ""}
              hint={m.settings_profile_locale_hint()}
              options={[
                { value: "", label: m.settings_profile_locale_inherit_option() },
                ...LOCALE_OPTIONS,
              ]}
            />
          </div>

          {/* #270 — the hint states what this does NOT reach: an inspection is
              read out loud between three people who cannot see each other's
              screens, so its dates follow the COMPANY. */}
          <DateTimeFormatFields
            dateLabel={m.settings_profile_dateformat_label()}
            timeLabel={m.settings_profile_timeformat_label()}
            dateValue={profile.dateFormat}
            timeValue={profile.timeFormat}
            inheritLabel={m.settings_profile_locale_inherit_option()}
          />
          <p className="max-w-2xl text-[12px] text-ih-fg-3 leading-relaxed">
            {m.settings_profile_format_hint()}
          </p>

          {form.errors && (
            <div className="px-4 py-2.5 rounded-md bg-ih-bad-bg border border-ih-bad text-[13px] text-ih-bad-fg font-medium">
              {form.errors[0]}
            </div>
          )}

          {/* Save lives INSIDE the card it owns, and nowhere else on the page.
              It used to be a sticky bar spanning all six sections while owning
              one, which taught the wrong rule in both directions: a reader who
              edited a credential saw it and assumed nothing was saved yet (it
              was), and a reader who edited these fields watched it follow them
              down the page with no sign of what it belonged to. */}
          <div className="flex justify-end pt-2 border-t border-ih-border">
            <button
              type="submit"
              {...pendingProps(savingProfile)}
              className={`px-4 py-2 bg-ih-primary text-ih-fg-inverse rounded-md font-bold text-[13px] hover:bg-ih-primary-600 active:scale-[.98] transition-all disabled:opacity-60 disabled:pointer-events-none ${PENDING_CLASS}`}
            >
              {savingProfile ? m.common_saving() : m.settings_profile_save_button()}
            </button>
          </div>
        </section>
      </Form>

      {/* DB-12 / IA-26 — Booking slug section removed; the company booking link
          now lives in Settings → Booking ("Your links"). */}

      <ProfilePhotoCard photoUrl={profile.photoUrl ?? null} />

      {/* Email signature (business-card footer) — independent of Point of Contact */}
      <EmailSignatureCard
        enabled={profile.signatureEnabled ?? true}
        previewHtml={profile.signaturePreviewHtml ?? null}
      />

      <SavedSignatureCard savedSignature={profile.savedSignature ?? null} />

      <CredentialsEditor
        credentials={credentials}
        uploadingId={uploadingCredId}
        uploadError={credUploadError}
        onAdd={onCredAdd}
        onUpdate={onCredUpdate}
        onDelete={onCredDelete}
        onReorder={onCredReorder}
        onUpload={onCredUpload}
      />

      <div id="notifications">
        <NotificationPreferencesCard
          alwaysSent={notifications.alwaysSent}
          youChoose={notifications.youChoose}
          channels={notifications.channels}
          loadError={notifications.error}
          smsConsent={notifications.smsConsent}
        />
      </div>

    </div>
  );
}
