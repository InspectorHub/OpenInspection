/**
 * #515 — resolve held-back inspection ids to names for the import result.
 *
 * A package manifest holds only opaque ids, so a held-back row used to read
 * as a UUID the inspector could not map to a house without cross-referencing
 * elsewhere. This route is the relay: the import page asks for the names of
 * the ids it just held back, and the server answers only the ones the caller
 * may see. An id outside the caller's scope answers 404/403 and resolves to
 * no name — the row keeps showing its id, and a restricted member learns
 * nothing about an inspection outside their assignments.
 *
 * No UI — resource route (loader only).
 */
import type { Route } from "./+types/inspection-names";
import { getToken } from "~/lib/session.server";
import { createApi } from "~/lib/api-client.server";
import { mapLimit } from "~/lib/concurrency";

export interface InspectionName {
    id: string;
    /** Property address, with the client name appended when one is recorded. */
    label: string;
}

/** Most ids one lookup resolves: a held-back list is small, and each id is its own API read. */
const MAX_IDS = 50;

export async function loader({ request, context }: Route.LoaderArgs) {
    const token = await getToken(context, request);
    if (!token) return { names: [] as InspectionName[] };

    const ids = (new URL(request.url).searchParams.get("ids") ?? "")
        .split(",").map((s) => s.trim()).filter(Boolean).slice(0, MAX_IDS);
    if (ids.length === 0) return { names: [] as InspectionName[] };

    const api = createApi(context, { token });
    // One read per id at bounded concurrency; a failure or a refusal for one
    // id resolves to no name for it rather than failing the whole lookup.
    const resolved = await mapLimit(ids, 5, async (id): Promise<InspectionName | null> => {
        try {
            // The typed read route is the whole inspection payload; only the
            // address and client name matter here (same cast as
            // inspection-delete.server.ts).
            const read = api.inspections[":id"].$get as unknown as (args: { param: { id: string } }) => Promise<Response>;
            const res = await read({ param: { id } });
            if (!res.ok) return null;
            const body = (await res.json()) as {
                data?: { inspection?: { propertyAddress?: string; clientName?: string | null } };
            };
            const inspection = body.data?.inspection;
            const address = inspection?.propertyAddress?.trim();
            if (!address) return null;
            const client = inspection?.clientName?.trim();
            return { id, label: client && client !== address ? `${address} — ${client}` : address };
        } catch {
            return null;
        }
    });
    return { names: resolved.filter((n): n is InspectionName => n !== null) };
}
