/**
 * `/inspections/trash` — the recycle bin for deleted inspections (#610).
 *
 * A deleted inspection stays here for the retention window, restorable
 * exactly as it was; after that it is permanently erased. Restoring and
 * deleting permanently take the same permission deleting took, which the
 * API enforces — this page only offers what the list returned.
 */
import { useState } from "react";
import { Link, useLoaderData } from "react-router";
import type { Route } from "./+types/inspections-trash";
import { requireToken } from "~/lib/session.server";
import { createApi } from "~/lib/api-client.server";
import { Button, Card, EmptyState, PageHeader } from "@core/shared-ui";
import { ConfirmDialog } from "@core/field-ui/components/ConfirmDialog";
import { formatDate } from "@core/field-ui/shared/format";
import { useGuardedSubmit } from "~/hooks/useGuardedSubmit";
import { useDisplayLocale, useDisplayTimeZone } from "~/hooks/useSessionContext";
import { m } from "~/paraglide/messages";

export function meta() {
  return [{ title: m.inspections_trash_meta_title() }];
}

interface TrashedInspection {
  id: string;
  propertyAddress: string;
  date: string;
  status: string;
  deletedAt: string;
  deletedByName: string | null;
  purgeAt: string;
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const token = await requireToken(context, request);
  const api = createApi(context, { token });
  const res = await api.inspections.trash.$get().catch(() => null);
  if (!res || !res.ok) return { inspections: [] as TrashedInspection[], retentionDays: 30, loadFailed: true };
  const body = (await res.json().catch(() => ({}))) as {
    data?: { inspections?: TrashedInspection[]; retentionDays?: number };
  };
  return {
    inspections: body.data?.inspections ?? [],
    retentionDays: body.data?.retentionDays ?? 30,
    loadFailed: false,
  };
}

export async function action({ request, context }: Route.ActionArgs) {
  const token = await requireToken(context, request);
  const formData = await request.formData();
  const intent = formData.get("intent");
  const id = String(formData.get("id") ?? "");
  const api = createApi(context, { token });
  if (intent === "restore" && id) {
    const res = await api.inspections.trash[":id"].restore.$post({ param: { id } }).catch(() => null);
    return { ok: !!res?.ok, intent: "restore" as const, id };
  }
  if (intent === "purge" && id) {
    const res = await api.inspections.trash[":id"].$delete({ param: { id } }).catch(() => null);
    return { ok: !!res?.ok, intent: "purge" as const, id };
  }
  return { ok: false, intent: "unknown" as const, id };
}

function TrashRow({ item }: { item: TrashedInspection }) {
  const locale = useDisplayLocale();
  const timeZone = useDisplayTimeZone();
  const { fetcher, submit, busy } = useGuardedSubmit<{ ok?: boolean; intent?: string }>();
  const [confirmingPurge, setConfirmingPurge] = useState(false);
  const settled = fetcher.state === "idle" ? fetcher.data : undefined;
  const error = settled && !settled.ok
    ? settled.intent === "purge" ? m.inspections_trash_purge_error() : m.inspections_trash_restore_error()
    : undefined;
  const day = (iso: string) => formatDate(iso, { locale, timeZone });

  return (
    <div className="flex flex-wrap items-center gap-3 px-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-bold text-ih-fg-1">{item.propertyAddress}</p>
        <p className="text-[12px] text-ih-fg-3">
          {item.deletedByName
            ? m.inspections_trash_deleted_by({ date: day(item.deletedAt), name: item.deletedByName })
            : m.inspections_trash_deleted_on({ date: day(item.deletedAt) })}
          {" · "}
          {m.inspections_trash_purge_on({ date: day(item.purgeAt) })}
        </p>
        {error && <p role="alert" className="mt-1 text-[12px] font-medium text-ih-bad-fg">{error}</p>}
      </div>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        pending={busy}
        onClick={() => submit({ intent: "restore", id: item.id }, { method: "post" })}
      >
        {busy ? m.inspections_trash_restore_working() : m.inspections_trash_restore()}
      </Button>
      <Button type="button" variant="danger-link" size="sm" pending={busy} onClick={() => setConfirmingPurge(true)}>
        {m.inspections_trash_purge()}
      </Button>
      <ConfirmDialog
        open={confirmingPurge}
        tone="danger"
        title={m.inspections_trash_purge_title()}
        message={m.inspections_trash_purge_message()}
        confirmLabel={busy ? m.inspections_trash_purge_working() : m.inspections_trash_purge_confirm()}
        busy={busy}
        onCancel={() => setConfirmingPurge(false)}
        onConfirm={() => {
          if (submit({ intent: "purge", id: item.id }, { method: "post" })) setConfirmingPurge(false);
        }}
      />
    </div>
  );
}

export default function InspectionsTrashPage() {
  const { inspections, retentionDays, loadFailed } = useLoaderData<typeof loader>();
  return (
    <div className="space-y-ih-list">
      <PageHeader title={m.inspections_trash_title()} />
      <p className="text-[13px] text-ih-fg-3">{m.inspections_trash_hint({ days: retentionDays })}</p>
      {loadFailed || inspections.length === 0 ? (
        <Card>
          <EmptyState title={loadFailed ? m.inspections_trash_load_error() : m.inspections_trash_empty()} />
        </Card>
      ) : (
        <Card className="overflow-hidden">
          <div className="divide-y divide-ih-border">
            {inspections.map((item) => <TrashRow key={item.id} item={item} />)}
          </div>
        </Card>
      )}
      <Link to="/inspections" className="text-[13px] font-bold text-ih-primary-text">
        {m.inspections_trash_back()}
      </Link>
    </div>
  );
}
