import { createApi } from "~/lib/api-client.server";
import { parseSnapshot } from "./loader-snapshot.server";
import { resolveReportTier } from "../../../server/lib/report-tier";

type Api = ReturnType<typeof createApi>;


/**
 * Reads that exist only for some inspections. Each endpoint used to be called
 * for every inspection and answered empty or 404 for most; a null here is the
 * same value that answer left behind, so the editor reads it identically. The
 * row fields are read defensively: an unreadable inspection has none of them
 * and falls through to the defaults.
 */
export function readOptional(api: Api, id: string, body: Record<string, unknown>) {
 const data = (body.data ?? {}) as Record<string, unknown>;
 const row = (data.inspection ?? {}) as { propertyType?: string | null; reportTier?: "light_commercial" | "full_pca" | null; unitInspectionMode?: string; templateSnapshot?: unknown };
 // Units belong to multi-unit and commercial jobs, and to any per-unit job. An
 // inspection with no recorded property type is legacy (unclassified), not a
 // house, so it is still read.
 const mayHaveUnits = row.propertyType !== "single_family" || row.unitInspectionMode === "per_unit";
 // The compliance artifacts are a full PCA report's; the endpoint refuses any other tier.
 const wantsCompliance = resolveReportTier({ propertyType: row.propertyType, storedTier: row.reportTier }) === "full_pca";
 // The statutory endpoints answer 404 unless the snapshot declares a form. Same
 // snapshot choice as the loader below; an unparseable one declares nothing here
 // (the loader itself reports that failure).
 let declaresStatutoryForm = false;
 try {
  const raw = row.templateSnapshot || data.templateSnapshot || (data.template as { schema?: unknown } | undefined)?.schema;
  const snap = parseSnapshot(raw) as { statutoryForm?: unknown } | null | undefined;
  declaresStatutoryForm = !!snap?.statutoryForm;
 } catch { /* handled where the snapshot is parsed for real */ }
 const settledNull = async <R,>(call: () => Promise<R>, label: string): Promise<R | null> => {
  try {
   return await call();
  } catch (cause) {
   // try/catch, NOT `.catch()`: the typed-client chain throws SYNCHRONOUSLY the
   // moment any link in it is absent (an older build, a test stub), and that
   // throw would 500 the whole editor for a best-effort panel.
   console.error(`[${label}] could not be requested at all`, cause);
   return null;
  }
 };
 return Promise.all([
  mayHaveUnits ? settledNull(() => api.inspections[":id"].units.$get({ param: { id } }), "units") : null,
  mayHaveUnits ? settledNull(() => api.inspections[":id"]["unit-progress"].$get({ param: { id } }), "unit-progress") : null,
  wantsCompliance ? settledNull(() => api.inspections[":id"].compliance.$get({ param: { id } }), "compliance") : null,
  declaresStatutoryForm ? settledNull(() => api.inspections[":id"]["statutory-details"].$get({ param: { id } }), "statutory-details") : null,
  declaresStatutoryForm ? settledNull(() => api.inspections[":id"]["statutory-form"].coverage.$get({ param: { id } }), "statutory-coverage") : null,
 ] as const);
}
