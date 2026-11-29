import { useState } from "react";
import { useLoaderData } from "react-router";
import { SettingsCrumb } from "~/components/SettingsCrumb";
import type { Route } from "./+types/settings-communication-templates";
import { requireToken } from "~/lib/session.server";
import { createApi } from "~/lib/api-client.server";
import { requireAdminLoader } from "~/lib/access.server";
import { AccessDenied } from "~/components/AccessDenied";
import { Button, TabStrip } from "@core/shared-ui";
import {
  TemplateEditorModal, smsSegmentsClient,
  type MessageTemplate, type EditorTarget,
} from "~/components/settings/TemplateEditorModal";
import { m } from "~/paraglide/messages";
import { LoadFailedNotice } from "~/components/LoadFailedNotice";
import {
  TemplateList,
  DeleteModal,
  ComplianceSmsSection,
  groupTemplateVariants,
  type ReferencingAutomation,
} from "./settings-communication-templates-sections";

// Re-exported so existing import sites keep working: the grouping helper lives
// in ./settings-communication-templates-sections.tsx with the list it feeds.
export { groupTemplateVariants, type TemplateGroup } from "./settings-communication-templates-sections";

// ─── Types ───────────────────────────────────────────────────────────────────

// Re-exported: the SMS segment estimate moved to the editor that uses it, and
// the co-located spec addresses it here.
export { smsSegmentsClient };



// ─── Meta ────────────────────────────────────────────────────────────────────

export function meta() {
  return [{ title: m.settings_msgtpl_meta_title() }];
}

// ─── Loader ──────────────────────────────────────────────────────────────────

export async function loader({ request, context }: Route.LoaderArgs) {
  const { forbidden, token } = await requireAdminLoader(context, request);
  if (forbidden) return { forbidden: true as const };
  const api = createApi(context, { token });
  const [emailRes, smsRes] = await Promise.all([
    api.messageTemplates.index.$get({ query: { channel: "email" } }).catch(() => null),
    api.messageTemplates.index.$get({ query: { channel: "sms" } }).catch(() => null),
  ]);
  const emailTemplates =
    (emailRes && emailRes.ok
      ? ((await emailRes.json()) as { data?: MessageTemplate[] }).data
      : []) ?? [];
  const smsTemplates =
    (smsRes && smsRes.ok
      ? ((await smsRes.json()) as { data?: MessageTemplate[] }).data
      : []) ?? [];
  // IA-118 — `.catch(() => null)` on each request means a failure arrives as an
  // empty template list, and this page's empty state reads as "you have no
  // templates", which is what an operator checks before trusting an automation
  // to send anything.
  const loadFailed = !emailRes?.ok || !smsRes?.ok;
  return { emailTemplates, smsTemplates, loadFailed };
}

// ─── Action ──────────────────────────────────────────────────────────────────

export async function action({ request, context }: Route.ActionArgs) {
  const token = await requireToken(context, request);
  const api = createApi(context, { token });
  const form = await request.formData();
  const intent = form.get("intent");

  if (intent === "create") {
    const channel = String(form.get("channel") ?? "") as "email" | "sms";
    const name = String(form.get("name") ?? "").trim();
    const subject = channel === "email" ? (String(form.get("subject") ?? "").trim() || null) : null;
    const body = String(form.get("body") ?? "");
    const variables = form.getAll("variables").map(String).filter(Boolean);
    // A version's language is set once, at create. There is deliberately no
    // update path for it: changing it would reassign copy to readers it was
    // not written for.
    const locale = String(form.get("locale") ?? "en");
    const res = await (
      api.messageTemplates.index.$post as unknown as (a: {
        json: { name: string; channel: "email" | "sms"; subject: string | null; body: string; variables: string[]; locale: string };
      }) => Promise<Response>
    )({ json: { name, channel, subject, body, variables, locale } });
    if (!res.ok) return { ok: false, error: m.settings_msgtpl_create_error(), intent };
    return { ok: true, intent };
  }

  if (intent === "update") {
    const id = String(form.get("id") ?? "");
    const channel = String(form.get("channel") ?? "") as "email" | "sms";
    const name = String(form.get("name") ?? "").trim();
    const subject = channel === "email" ? (String(form.get("subject") ?? "").trim() || null) : null;
    const body = String(form.get("body") ?? "");
    const variables = form.getAll("variables").map(String).filter(Boolean);
    const res = await (
      api.messageTemplates[":id"].$patch as unknown as (a: {
        param: { id: string };
        json: { name?: string; subject?: string | null; body?: string; variables?: string[] };
      }) => Promise<Response>
    )({ param: { id }, json: { name, subject, body, variables } });
    if (!res.ok) return { ok: false, error: m.settings_msgtpl_update_error(), intent };
    return { ok: true, intent };
  }

  if (intent === "duplicate") {
    const id = String(form.get("id") ?? "");
    const res = await (
      api.messageTemplates[":id"].duplicate.$post as unknown as (a: {
        param: { id: string };
      }) => Promise<Response>
    )({ param: { id } });
    if (!res.ok) return { ok: false, error: m.settings_msgtpl_duplicate_error(), intent };
    return { ok: true, intent };
  }

  if (intent === "delete") {
    const id = String(form.get("id") ?? "");
    const res = await (
      api.messageTemplates[":id"].$delete as unknown as (a: {
        param: { id: string };
      }) => Promise<Response>
    )({ param: { id } });
    if (res.status === 409) {
      const body = (await res.json().catch(() => null)) as {
        referencing?: ReferencingAutomation[];
        error?: string;
      } | null;
      return {
        ok: false,
        intent,
        conflict: true,
        referencing: body?.referencing ?? [],
        error: body?.error ?? m.settings_msgtpl_in_use(),
      };
    }
    if (!res.ok) return { ok: false, error: m.settings_msgtpl_delete_error(), intent };
    return { ok: true, intent };
  }

  if (intent === "preview") {
    const channel = String(form.get("channel") ?? "") as "email" | "sms";
    const subject = String(form.get("subject") ?? "");
    const body = String(form.get("body") ?? "");
    const res = await api.messageTemplates.preview.$post({
      json: { channel, subject: subject || null, body },
    });
    if (!res.ok) return { ok: false, error: m.settings_msgtpl_preview_error(), intent };
    const data = (
      (await res.json()) as { data?: { subject?: string; html?: string; text?: string } }
    ).data ?? {};
    return { ok: true, intent, preview: data };
  }

  if (intent === "test-send") {
    const channel = String(form.get("channel") ?? "") as "email" | "sms";
    const subject = String(form.get("subject") ?? "");
    const body = String(form.get("body") ?? "");
    const to = String(form.get("to") ?? "").trim();
    const res = await (
      api.messageTemplates["test-send"].$post as unknown as (a: {
        json: { channel: "email" | "sms"; subject?: string | null; body: string; to: string };
      }) => Promise<Response>
    )({ json: { channel, subject: channel === "email" ? (subject || null) : null, body, to } });
    const resBody = (await res.json().catch(() => null)) as {
      success?: boolean;
      error?: string;
    } | null;
    if (!resBody?.success) return { ok: false, error: resBody?.error ?? m.settings_msgtpl_test_send_error(), intent };
    return { ok: true, intent };
  }

  return { ok: true, intent: String(intent ?? "") };
}

// ─── Component ───────────────────────────────────────────────────────────────

export default function SettingsCommunicationTemplates() {
  const data = useLoaderData<typeof loader>();
  const [activeTab, setActiveTab] = useState<"email" | "sms">("email");
  const [editing, setEditing] = useState<EditorTarget | null>(null);
  const [deleting, setDeleting] = useState<MessageTemplate | null>(null);

  if ("forbidden" in data) return <AccessDenied />;
  const { emailTemplates, smsTemplates } = data;

  const templates = activeTab === "email" ? emailTemplates : smsTemplates;
  const groups = groupTemplateVariants(templates);

  return (
    <div className="space-y-ih-list">
      {"loadFailed" in data && data.loadFailed && <LoadFailedNotice />}
      <SettingsCrumb
        items={[
          { label: m.settings_crumb_root(), href: "/settings" },
          { label: m.settings_comms_crumb(), href: "/settings/communication" },
          { label: m.settings_msgtpl_crumb() },
        ]}
      />

      <div className="flex items-start justify-between gap-4">
        <p className="text-[13px] text-ih-fg-3">{m.settings_msgtpl_intro()}</p>
        <Button
          variant="primary"
          onClick={() => setEditing({ kind: "new", channel: activeTab, locale: "en", prefill: null })}
        >
          {m.settings_msgtpl_new_button()}
        </Button>
      </div>

      <TabStrip
        tabs={[
          { id: "email", label: m.settings_channel_email(), count: emailTemplates.length },
          { id: "sms", label: m.settings_channel_sms(), count: smsTemplates.length },
        ]}
        activeId={activeTab}
        onChange={(id) => setActiveTab(id as "email" | "sms")}
      />

      <TemplateList
        groups={groups}
        onEdit={(t) => setEditing({ kind: "edit", template: t })}
        onAddVariant={(g, locale) =>
          setEditing({ kind: "new", channel: g.channel, locale, prefill: g.base })
        }
        onDelete={setDeleting}
      />

      {/* Compliance SMS section */}
      <ComplianceSmsSection />

      {editing !== null && (
        <TemplateEditorModal
          target={editing}
          onClose={() => setEditing(null)}
        />
      )}

      {deleting !== null && (
        <DeleteModal template={deleting} onClose={() => setDeleting(null)} />
      )}
    </div>
  );
}
