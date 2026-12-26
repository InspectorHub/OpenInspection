import { Link, useLoaderData } from "react-router";
import { Banner, Button } from "@core/shared-ui";
import { SettingsCrumb } from "~/components/SettingsCrumb";
import type { Route } from "./+types/settings-data";
import { requireAdminLoader } from "~/lib/access.server";
import { requireToken } from "~/lib/session.server";
import { createApi } from "~/lib/api-client.server";
import { useGuardedSubmit } from "~/hooks/useGuardedSubmit";
import { AccessDenied } from "~/components/AccessDenied";
import { m } from "~/paraglide/messages";

export function meta() {
  return [{ title: m.settings_data_meta_title() }];
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const { forbidden } = await requireAdminLoader(context, request);
  return { forbidden };
}

/** The install-what's-new section's submit. Owner-only is enforced server-side. */
export async function action({ request, context }: Route.ActionArgs) {
  const token = await requireToken(context, request);
  try {
    const api = createApi(context, { token });
    const res = await api.admin.data["install-bundled-content"].$post();
    if (!res.ok) return { ok: false as const };
    const body = (await res.json()) as { data?: Record<string, number> };
    // One number, not ten: the operator's question is "did anything arrive?"
    // (new items, pristine starter templates upgraded, and refreshed
    // marketplace-library rows; the banner copy says "installed or updated"
    // for that reason).
    // Zero is a real answer and the copy says so rather than looking inert.
    const added = Object.values(body.data ?? {}).reduce((sum, n) => sum + n, 0);
    return { ok: true as const, added };
  } catch {
    return { ok: false as const };
  }
}

export default function SettingsData() {
  const { forbidden } = useLoaderData<typeof loader>();
  const install = useGuardedSubmit<{ ok: boolean; added?: number }>();
  const installResult = install.fetcher.data;
  if (forbidden) return <AccessDenied />;
  return (
    <div className="space-y-ih-list">
      <SettingsCrumb items={[{ label: m.settings_crumb_settings(), href: "/settings" }, { label: m.settings_data_crumb() }]} />
      <p className="text-[13px] text-ih-fg-3">
        {m.settings_data_subtitle()}
      </p>

      {/* Export section */}
      <section className="bg-ih-bg-card border border-ih-border rounded-lg p-5 space-y-4">
        <div>
          <h3 className="text-[13px] font-bold uppercase tracking-[0.15em] text-ih-fg-3">{m.settings_data_export_heading()}</h3>
          <p className="text-[12px] text-ih-fg-3 mt-1">{m.settings_data_export_subtitle()}</p>
        </div>
        {/* One route per file. These used to be `/api/admin/export?format=csv
            &type=…`, which reads NEITHER parameter — so all three buttons
            returned the same whole-tenant JSON blob under three labels, and
            the CSV routes that do produce those files had no consumer here at
            all. The full-JSON link below is the one that genuinely belongs to
            the admin route, and it keeps its parameter. */}
        <div className="flex gap-3 flex-wrap">
          <a
            href="/api/data/export/inspections"
            download
            className="h-9 px-4 rounded-md bg-ih-primary text-ih-fg-inverse font-bold text-[13px] hover:bg-ih-primary-600 transition-colors inline-flex items-center gap-2"
          >
            <DownloadIcon />
            {m.settings_data_export_inspections_csv()}
          </a>
          <a
            href="/api/data/export/contacts"
            download
            className="h-9 px-4 rounded-md border border-ih-border text-[13px] font-medium text-ih-fg-2 hover:bg-ih-bg-muted transition-colors inline-flex items-center gap-2"
          >
            <DownloadIcon />
            {m.settings_data_export_contacts_csv()}
          </a>
          <a
            href="/api/data/export/members"
            download
            className="h-9 px-4 rounded-md border border-ih-border text-[13px] font-medium text-ih-fg-2 hover:bg-ih-bg-muted transition-colors inline-flex items-center gap-2"
          >
            <DownloadIcon />
            {m.settings_data_export_members_csv()}
          </a>
          <a
            href="/api/admin/export?format=json"
            className="h-9 px-4 rounded-md border border-ih-border text-[13px] font-medium text-ih-fg-2 hover:bg-ih-bg-muted transition-colors inline-flex items-center gap-2"
          >
            <DownloadIcon />
            {m.settings_data_export_full_json()}
          </a>
        </div>
      </section>

      {/* Complete data package — the desktop app owns this export; the web only
          explains it, offers the app protocol link and shows job status. A
          browser driver was deliberately removed: every platform uses Electron. */}
      <section className="bg-ih-bg-card border border-ih-border rounded-lg p-5 space-y-4">
        <div>
          <h3 className="text-[13px] font-bold uppercase tracking-[0.15em] text-ih-fg-3">{m.settings_data_package_heading()}</h3>
          <p className="text-[12px] text-ih-fg-3 mt-1">{m.settings_data_package_subtitle()}</p>
        </div>
        <div className="flex gap-3 flex-wrap">
          <a
            href="io.inspectorhub.app://"
            className="h-9 px-4 rounded-md bg-ih-primary text-ih-fg-inverse font-bold text-[13px] hover:bg-ih-primary-600 transition-colors inline-flex items-center gap-2"
          >
            <DownloadIcon />
            {m.settings_data_package_open()}
          </a>
          <Link
            to="/settings/data/jobs"
            className="h-9 px-4 rounded-md border border-ih-border text-[13px] font-medium text-ih-fg-2 hover:bg-ih-bg-muted transition-colors inline-flex items-center gap-2"
          >
            {m.settings_data_package_jobs()}
          </Link>
        </div>
      </section>

      {/* Import section */}
      <section className="bg-ih-bg-card border border-ih-border rounded-lg p-5 space-y-4">
        <div>
          <h3 className="text-[13px] font-bold uppercase tracking-[0.15em] text-ih-fg-3">{m.settings_data_import_heading()}</h3>
          <p className="text-[12px] text-ih-fg-3 mt-1">
            {m.settings_data_import_subtitle()}
          </p>
        </div>
        {/* Was a file input with no onChange, no form and no action: it opened
            a picker and then did nothing with what it was given. Importing is
            now a page of its own, because a run outlives the click that
            started it — you can close the tab and come back to it. */}
        <Link
          to="/settings/imports"
          className="h-9 px-4 rounded-md border border-ih-border text-[13px] font-medium text-ih-fg-2 hover:bg-ih-bg-muted transition-colors inline-flex items-center gap-2 w-fit"
        >
          <UploadIcon />
          {m.imports_start_heading()}
        </Link>
      </section>

      {/* Install what's new — the bundled starter content this release ships.
          ADDS only; the rename caveat is stated ABOVE the button because an
          operator would otherwise discover it by pressing the button. */}
      <section className="bg-ih-bg-card border border-ih-border rounded-lg p-5 space-y-4">
        <div>
          <h3 className="text-[13px] font-bold uppercase tracking-[0.15em] text-ih-fg-3">{m.settings_data_bundled_heading()}</h3>
          <p className="text-[12px] text-ih-fg-3 mt-1">{m.settings_data_bundled_subtitle()}</p>
          <p className="text-[12px] text-ih-fg-3 mt-1">{m.settings_data_bundled_rename_note()}</p>
        </div>
        {installResult && (
          <Banner tone={!installResult.ok ? "danger" : installResult.added ? "success" : "info"}>
            {!installResult.ok
              ? m.settings_data_bundled_result_error()
              : installResult.added
                ? (installResult.added === 1
                    ? m.settings_data_bundled_result_added_one()
                    : m.settings_data_bundled_result_added_other({ count: installResult.added }))
                : m.settings_data_bundled_result_none()}
          </Banner>
        )}
        <Button
          variant="secondary"
          pending={install.busy}
          onClick={() => {
            // busy-controls-allow: install is useGuardedSubmit, whose submit drops a second call through a synchronous inFlight ref (and the server install is idempotent by name)
            install.submit({ intent: "install-bundled-content" }, { method: "post" });
          }}
        >
          {install.busy ? m.settings_data_bundled_button_busy() : m.settings_data_bundled_button()}
        </Button>
      </section>
    </div>
  );
}

function DownloadIcon() {
  return (
    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
    </svg>
  );
}

function UploadIcon() {
  return (
    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
    </svg>
  );
}
