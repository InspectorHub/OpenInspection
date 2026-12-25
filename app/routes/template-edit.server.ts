// Loader + action for the template editor route. Split out of ./template-edit.tsx
// at the 400-line ceiling; the route file re-exports both (the same pattern as
// inspection-edit/loader.server.ts). Behavior-preserving move: no logic changed.
import type { Route } from "./+types/template-edit";
import { requireToken } from "~/lib/session.server";
import { createApi } from "~/lib/api-client.server";
import { m } from "~/paraglide/messages";
import type { TemplateSchema } from "~/components/template/types";
import { layoutFromCookieHeader } from "~/lib/field/editor-layout-cookie";

export async function loader({ request, params, context }: Route.LoaderArgs) {
  const token = await requireToken(context, request);
  const id = params.id;
  const api = createApi(context, { token });
  const [res, defectCatRes, ratingSystemsRes] = await Promise.all([
    api.inspections.templates[":id"].$get({ param: { id } }),
    // Authoring unification Plan-4 module K — the tenant's defect categories,
    // fetched ONCE here (seeded on first read) so the editor can build a
    // single name/id → color lookup for the defects-tab chip.
    api.defectCategories["defect-categories"].$get().catch(() => null),
    // Rating-model scheme v11.6, §6 — the library rows, for resolving the
    // standard of a legacy template with no embedded standard (below). A
    // failed fetch only means "no library resolution": the editor falls
    // back to the default five-level preset, exactly as before.
    api.ratingSystems.index.$get().catch(() => null),
  ]);
  // A non-OK response previously fell through to an empty `{}`, which rendered a
  // section-less editor that looks blank ("the editor never opened"). Surface the
  // failure to the ErrorBoundary instead so the user gets an actionable message.
  if (!res.ok) {
    // res.status is typed to the route's declared success code (200) by the
    // hono client, but the runtime value is the real HTTP status — read it as
    // a number to distinguish a permission failure from a missing template.
    throw new Response("Template not found", { status: (res.status as number) === 403 ? 403 : 404 });
  }
  const body = await res.json();
  const raw = ((body as Record<string, unknown>).data ?? {}) as Record<string, unknown>;
  const tpl = raw?.template ? (raw.template as Record<string, unknown>) : raw;
  const name = (tpl?.name as string) || m.templates_edit_untitled();
  const version = (tpl?.version as number) || 1;
  let schema = (tpl?.schema || { schemaVersion: 2, sections: [] }) as TemplateSchema;
  if (typeof schema === "string") {
    try { schema = JSON.parse(schema); } catch { schema = { schemaVersion: 2, sections: [] }; }
  }
  // Normalize name/title. Always coerce `items` to an array so the editor's
  // `section.items.length` / `.map` calls can never crash on a section whose
  // `items` key is absent (which renders as a blank screen via the root
  // ErrorBoundary).
  if (!Array.isArray(schema.sections)) {
    schema.sections = [];
  }
  schema.sections = schema.sections.map((sec) => {
    const s = { ...sec };
    if (!s.title && (s as unknown as Record<string, string>).name) {
      s.title = (s as unknown as Record<string, string>).name;
    }
    s.items = Array.isArray(s.items)
      ? s.items.map((item) => {
          const it = { ...item };
          if (!it.label && (it as unknown as Record<string, string>).name) {
            it.label = (it as unknown as Record<string, string>).name;
          }
          return it;
        })
      : [];
    return s;
  });
  // Authoring unification Plan-4 module K — tenant defect categories (id/name/color).
  let defectCategories: Array<{ id: string; name: string; color: string }> = [];
  if (defectCatRes?.ok) {
    const defectCatBody = await defectCatRes.json() as { data?: Array<{ id: string; name: string; color: string }> };
    defectCategories = defectCatBody.data ?? [];
  }
  // Rating-model scheme v11.6, §6 — a legacy template with no embedded
  // standard resolves its standard the template way (embedded → the
  // `ratingSystemId` library row → the tenant default row → the default
  // five-level preset) and the resolved standard is embedded here, so the
  // editor's first-load backfill (§9) compares items against the standard
  // the template actually resolves through — not the preset, which would
  // mark every imported item custom on first open. The resolution mirrors
  // `RatingSystemService.resolveForTemplate` server-side; it lives here
  // because the editor loads through the typed API client, not the service.
  // The preset fallback stays in the route (unchanged): a template with no
  // resolvable row still edits against Standard 5-Level.
  if (!schema.ratingSystem?.levels?.length) {
    const ratingSystemId = (tpl?.ratingSystemId as string | null) ?? null;
    let librarySystems: Array<{ id: string; name: string; slug: string; isDefault?: boolean; isSeed?: boolean; levels: Array<{ id: string; label: string; abbreviation?: string; color?: string; severity?: string; isDefect?: boolean; pausesAdvance?: boolean; order?: number }> }> = [];
    if (ratingSystemsRes?.ok) {
      const body = await ratingSystemsRes.json() as { data?: typeof librarySystems };
      librarySystems = body.data ?? [];
    }
    const row = (ratingSystemId ? librarySystems.find((s) => s.id === ratingSystemId) : undefined)
      ?? librarySystems.find((s) => s.isDefault)
      ?? librarySystems.find((s) => s.isSeed);
    if (row) {
      const levels = [...row.levels]
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
        .map((l) => ({
          id: l.id,
          label: l.label,
          ...(l.abbreviation ? { abbreviation: l.abbreviation } : {}),
          ...(l.color ? { color: l.color } : {}),
          ...(l.severity ? { severity: l.severity } : {}),
          ...(typeof l.isDefect === "boolean" ? { isDefect: l.isDefect } : {}),
          ...(typeof l.pausesAdvance === "boolean" ? { pausesAdvance: l.pausesAdvance } : {}),
        }));
      if (levels.length) {
        schema.ratingSystem = { name: row.name, levels };
      }
    }
  }
  const defaultProfileId = (tpl?.defaultProfileId as string | null) ?? null;
  // A platform-supplied template that produces an authority's own form. The
  // editor must say so, because every structural control on this page is about
  // to be refused by the server (`refuseStatutoryTemplateEdit`) and a control
  // that fails on click teaches nothing.
  const statutoryFormId =
    (schema as unknown as { statutoryForm?: { formId?: string } })?.statutoryForm?.formId ?? null;

  // #522 — the remembered layout band, so a phone/tablet is server-rendered
  // in its own layout instead of hydrating the desktop tree and swapping it
  // (the same cookie the inspection editor reads).
  return { id, name, version, schema, token, defectCategories, defaultProfileId, statutoryFormId, initialLayout: layoutFromCookieHeader(request.headers.get("cookie")) };
}

export async function action({ request, params, context }: Route.ActionArgs) {
  const token = await requireToken(context, request);
  const formData = await request.formData();
  const name = formData.get("name") as string;
  const schemaStr = formData.get("schema") as string;
  if (!schemaStr) return { error: m.templates_edit_error_no_schema() };
  const defaultProfileIdRaw = formData.get("defaultProfileId");
  const api = createApi(context, { token });
  const res = await api.inspections.templates[":id"].$put({
    param: { id: params.id },
    json: { name, schema: JSON.parse(schemaStr), defaultProfileId: defaultProfileIdRaw ? (defaultProfileIdRaw as string) : null },
  });
  if (res.ok) {
    // #524 — the PUT answer is `{ data: { template } }`; reading
    // `data.version` left the header showing the version from page load.
    const data = (await res.json()) as { data?: { template?: { version?: number } } };
    return { ok: true, version: data.data?.template?.version };
  }
  const err = await res.json().catch(() => ({}));
  return { error: (err as Record<string, unknown>)?.message || m.templates_edit_error_save_failed() };
}
