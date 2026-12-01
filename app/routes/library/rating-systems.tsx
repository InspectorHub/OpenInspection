import { tintedChipStyle } from "@core/field-ui/lib/readable-text";
import { useEffect, useState } from "react";
import { useLoaderData, useFetcher } from "react-router";
import { useSubmitLatch } from "~/hooks/useSubmitLatch";
import { useGuardedSubmit } from "~/hooks/useGuardedSubmit";
import type { Route } from "./+types/rating-systems";
import { requireToken } from "~/lib/session.server";
import { createApi } from "~/lib/api-client.server";
import { PageHeader, Card, Button, EmptyState, pendingProps, PENDING_CLASS } from "@core/shared-ui";
import { Breadcrumb } from "~/components/Breadcrumb";
import { ActionFailureAlert } from "~/components/ActionFailureAlert";
import { RatingSystemEditor, type BackfillResultRow, type EditorSystem, type RatingDependent } from "~/components/RatingSystemEditor";
import type { Severity } from "@core/field-ui/lib/severity";
import { SEVERITY_LABEL } from "@core/field-ui/lib/severity";
import { m } from "~/paraglide/messages";
import { LoadFailedNotice } from "~/components/LoadFailedNotice";

export function meta() {
  return [{ title: m.library_rating_meta_title() }];
}

type Level = { id: string; abbreviation: string; label: string; color: string; severity: Severity; isDefect?: boolean; pausesAdvance?: boolean; hotkey?: string; order?: number };
type System = { id: string; name: string; slug: string; description?: string | null; isDefault?: boolean; isSeed?: boolean; orderDeviationConfirmed?: boolean; levels: Level[]; dependents: RatingDependent[] };

export async function loader({ request, context }: Route.LoaderArgs) {
  const token = await requireToken(context, request);
  try {
    const api = createApi(context, { token });
    const res = await api.ratingSystems.index.$get();
    const body = res.ok ? ((await res.json()) as Record<string, unknown>) : { data: [] };
    const systems = (body.data ?? []) as System[];
    // Rating-model scheme v11.6, §6 guardrail — each row carries the
    // templates that still resolve through it, so the card can block delete
    // and the editor can warn + offer a one-click backfill. A failed
    // dependents fetch degrades to "no dependents known" rather than
    // failing the whole page; the server 409 stays the backstop.
    // loader-budget-allow: one parallel dependents read per rating system (a tenant holds a handful at most), all consumed by the first paint
    const withDependents = await Promise.all(systems.map(async (sys) => {
      try {
        const depRes = await api.ratingSystems[":id"].dependents.$get({ param: { id: sys.id } });
        if (!depRes.ok) return { ...sys, dependents: [] as RatingDependent[] };
        const depBody = (await depRes.json()) as { data?: { dependents?: RatingDependent[] } };
        return { ...sys, dependents: depBody.data?.dependents ?? [] };
      } catch {
        return { ...sys, dependents: [] as RatingDependent[] };
      }
    }));
    return { systems: withDependents, loadFailed: false };
  } catch {
    return { systems: [] as System[], loadFailed: true };
  }
}

export async function action({ request, context }: Route.ActionArgs) {
  const token = await requireToken(context, request);
  const form = await request.formData();
  const intent = form.get("intent");
  const api = createApi(context, { token });

  if (intent === "delete") {
    const id = String(form.get("id") || "");
    const res = await api.ratingSystems[":id"].$delete({ param: { id } });
    return { ok: res.ok, intent: "delete" as const };
  }

  if (intent === "save") {
    const id = form.get("id") ? String(form.get("id")) : null;
    let levels: unknown;
    try { levels = JSON.parse(String(form.get("levels") || "[]")); } catch { return { ok: false, error: m.library_rating_err_invalid_levels() }; }
    const json = {
      name: String(form.get("name") || ""),
      slug: String(form.get("slug") || ""),
      description: String(form.get("description") || "") || undefined,
      isDefault: form.get("isDefault") === "true",
      // Rating-model scheme v11.6, §8/§6 — the order-deviation confirmation
      // lives on the standard object, and the guardrail save-confirm flag
      // passes through when the owner explicitly saved over un-backfilled
      // dependents.
      ...(form.get("orderDeviationConfirmed") === "true" ? { orderDeviationConfirmed: true } : {}),
      ...(form.get("confirmUnbackfilledDependents") === "true" ? { confirmUnbackfilledDependents: true } : {}),
      levels: levels as Level[],
    };
    const res = id
      ? await api.ratingSystems[":id"].$put({ param: { id }, json })
      : await api.ratingSystems.index.$post({ json });
    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      return { ok: false, error: errBody?.error?.message || m.library_rating_err_save_failed() };
    }
    return { ok: true, intent: "save" as const };
  }

  // Rating-model scheme v11.6, §6 — guardrail one-click backfill: mark the
  // listed templates' custom items, embed the resolved standard, and set the
  // pending-confirm flag where guessed words or order deviations remain.
  if (intent === "backfill") {
    const id = String(form.get("id") || "");
    let templateIds: string[];
    try {
      const parsed: unknown = JSON.parse(String(form.get("templateIds") || "[]"));
      templateIds = Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
    } catch { return { ok: false, error: m.library_rating_err_invalid_levels() }; }
    if (!id || templateIds.length === 0) return { ok: false, error: m.library_rating_err_save_failed() };
    const res = await api.ratingSystems[":id"].backfill.$post({ param: { id }, json: { templateIds } });
    if (!res.ok) {
      const errBody = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      return { ok: false, error: errBody?.error?.message || m.library_rating_err_save_failed() };
    }
    const body = (await res.json()) as { data?: { results?: BackfillResultRow[] } };
    return { ok: true, intent: "backfill" as const, results: body.data?.results ?? [] };
  }

  return { ok: false };
}

const SEVERITY_RING: Record<Severity, string> = {
  good: "ring-ih-ok/30", marginal: "ring-ih-watch/30", significant: "ring-ih-bad/30", minor: "ring-ih-border-strong/30",
};

export default function RatingSystemsPage() {
  const { systems, loadFailed } = useLoaderData<typeof loader>();
  const deleteFetcher = useFetcher();
  const latch = useSubmitLatch(deleteFetcher.state);
  const deleting = deleteFetcher.state !== "idle";
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<EditorSystem | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  // Guardrail one-click backfill (§6): the fetcher posts the backfill intent
  // and the results land here for the editor to display. A fetcher submit
  // revalidates the loader, so the dependents lists refresh on their own.
  // The submit goes through `useGuardedSubmit`: a double click must not
  // fire the backfill twice (busy-controls / submit-guard gates).
  const { submit: backfillSubmit, fetcher: backfillFetcher, busy: backfilling } =
    useGuardedSubmit<{ ok?: boolean; intent?: string; results?: BackfillResultRow[] }>();
  const [backfillResults, setBackfillResults] = useState<BackfillResultRow[] | null>(null);
  useEffect(() => {
    const data = backfillFetcher.data as { ok?: boolean; intent?: string; results?: BackfillResultRow[] } | undefined;
    if (data?.ok && data.intent === "backfill") {
      setBackfillResults(data.results ?? []);
    }
  }, [backfillFetcher.data]);

  // The dependents list is live: it is read off the revalidated `systems`
  // (not the snapshot taken when the editor opened), so a backfill narrows
  // it without reopening the modal.
  const editingDependents = editing
    ? (systems.find((s) => s.id === editing.id)?.dependents ?? [])
    : [];

  function backfillDependents() {
    if (!editing) return;
    backfillSubmit(
      { intent: "backfill", id: editing.id, templateIds: JSON.stringify(editingDependents.map((d) => d.id)) },
      { method: "post" },
    );
  }

  function openNew() {
    setEditing(null);
    setEditorOpen(true);
    setBackfillResults(null);
  }
  function openEdit(sys: System) {
    // Guard `levels`: a system row may arrive without a `levels` array (the card
    // render already defends with `?? []`). Without the same guard here, spreading
    // `undefined` throws inside the click handler, so the Edit button silently does
    // nothing — exactly the "unresponsive" symptom.
    const levels = [...(sys.levels ?? [])]
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
      .map((l) => ({
        id: l.id, abbreviation: l.abbreviation, label: l.label, color: l.color, severity: l.severity,
        isDefect: l.isDefect ?? false, pausesAdvance: l.pausesAdvance, hotkey: l.hotkey,
      }));
    setEditing({
      id: sys.id,
      name: sys.name,
      slug: sys.slug,
      description: sys.description ?? "",
      isDefault: sys.isDefault,
      // §8 — the order-deviation confirmation travels with the standard.
      orderDeviationConfirmed: sys.orderDeviationConfirmed === true,
      levels,
    });
    setEditorOpen(true);
    setBackfillResults(null);
  }

  return (
    <div className="space-y-ih-list">
      {/* IA-118 — an empty list here is a conclusion; say when it is not a real one. */}
      {loadFailed && <LoadFailedNotice />}

      <Breadcrumb items={[{ label: m.library_layout_title(), href: "/library" }, { label: m.library_rating_heading() }]} />
      <ActionFailureAlert result={deleteFetcher.data} intents={["delete"]} busy={deleting}>{m.common_delete_failed()}</ActionFailureAlert>
      <PageHeader
        title={m.library_rating_heading()}
        meta={systems.length === 1 ? m.library_rating_meta_one({ count: systems.length }) : m.library_rating_meta_other({ count: systems.length })}
        actions={<Button variant="primary" onClick={openNew}>{m.library_rating_new()}</Button>}
      />

      {systems.length === 0 ? (
        <Card>
          <EmptyState
            title={m.library_rating_empty_title()}
            description={m.library_rating_empty_desc()}
          />
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {systems.map((sys) => {
            const levels = [...(sys.levels ?? [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
            // Loader data always enriches with dependents, but a row without
            // the field (stale stub, older cached payload) is "no dependents
            // known", not a crash — same defensive read as levels above.
            const dependents = Array.isArray(sys.dependents) ? sys.dependents : [];
            const confirming = confirmId === sys.id;
            return (
              <Card key={sys.id} className="p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="text-[13px] font-semibold text-ih-fg-1 truncate">{sys.name}</p>
                      {sys.isDefault && (
                        <span className="shrink-0 inline-flex items-center h-4 px-1.5 rounded text-[9px] font-bold uppercase tracking-wide bg-ih-primary-tint text-ih-primary-text">{m.library_rating_default_badge()}</span>
                      )}
                    </div>
                    {sys.description && (
                      <p className="text-[13px] text-ih-fg-3 mt-1 line-clamp-2">{sys.description}</p>
                    )}
                    {/* §6 guardrail — a row with un-backfilled dependents
                        cannot be deleted until they are backfilled (the
                        server refuses with 409 too); the count is the link
                        to the editor, where the backfill lives. */}
                    {dependents.length > 0 && (
                      <p className="text-[12px] text-ih-watch-fg mt-1">
                        {dependents.length === 1
                          ? m.library_rating_used_by_one({ count: dependents.length })
                          : m.library_rating_used_by_other({ count: dependents.length })}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button onClick={() => openEdit(sys)} className="text-[13px] text-ih-primary-text hover:opacity-80 font-semibold px-1">
                      {m.common_edit()}
                    </button>
                    {!sys.isSeed && dependents.length === 0 && (
                      confirming ? (
                        <deleteFetcher.Form method="post" onSubmit={latch(() => setConfirmId(null))}>
                          <input type="hidden" name="intent" value="delete" />
                          <input type="hidden" name="id" value={sys.id} />
                          <button type="submit" {...pendingProps(deleting)} className={`text-[12px] font-bold text-ih-bad-fg hover:opacity-80 px-1 ${PENDING_CLASS}`}>{m.library_action_confirm()}</button>
                        </deleteFetcher.Form>
                      ) : (
                        <button onClick={() => setConfirmId(sys.id)} className="text-[13px] text-ih-fg-3 hover:text-ih-bad-fg font-semibold px-1" title={m.common_delete()}>{m.common_delete()}</button>
                      )
                    )}
                    {!sys.isSeed && dependents.length > 0 && (
                      <button
                        disabled
                        title={m.library_rating_delete_blocked()}
                        aria-disabled="true"
                        className="text-[13px] text-ih-fg-3 disabled:text-ih-fg-4 font-semibold px-1 cursor-not-allowed"
                      >
                        {m.common_delete()}
                      </button>
                    )}
                  </div>
                </div>

                {levels.length > 0 && (
                  <div className="flex items-center flex-wrap gap-1.5 mt-3">
                    {levels.map((l) => (
                      <span
                        key={l.id || l.abbreviation}
                        className={`inline-flex items-center h-6 px-2 rounded text-[11px] font-bold ring-1 ${SEVERITY_RING[l.severity] ?? "ring-ih-border-strong/30"}`}
                        style={tintedChipStyle(l.color)}
                        title={`${l.label} · ${SEVERITY_LABEL[l.severity]}`}
                      >
                        {l.abbreviation || l.label}
                      </span>
                    ))}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}

      <RatingSystemEditor
        open={editorOpen}
        onClose={() => { setEditorOpen(false); setBackfillResults(null); }}
        system={editing}
        dependents={editing ? editingDependents : undefined}
        backfillResults={backfillResults}
        backfilling={backfilling}
        onBackfillDependents={editing ? backfillDependents : undefined}
      />
    </div>
  );
}
