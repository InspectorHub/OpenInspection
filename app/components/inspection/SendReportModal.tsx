import type { useFetcher } from "react-router";
import { HubUiProvider, SendReportModal as HubSendReportModal, type DeliveryRow } from "@core/hub-ui";
import { useFetcherResult, useResultSinceMount } from "~/hooks/useFetcherResult";
import { useDeliveryResult } from "~/hooks/useDeliveryResult";
import { useEnsureHuman } from "~/components/OutboundVerification";
import { hubMessages } from "~/components/hub-ui-messages";
import type { action } from "~/routes/inspector-portal";
import type { PersonRow } from "./PeopleEditor";
// Grouped in vocabulary order — see the note in <PeopleEditor>.
import { DEFAULT_ROLE_PROFILES } from "../../../server/lib/people/default-role-profiles";

/**
 * The roles an ad-hoc recipient can be sent as: the `other`-kind system
 * profiles (attorney, coordinator, insurer, title company) — the same
 * profiles the People card assigns, and the only ones the server will mint a
 * link for.
 */
const AD_HOC_ROLES = DEFAULT_ROLE_PROFILES.filter((p) => p.kind === "other")
  .map((p) => ({ key: p.key, label: p.label }));

/**
 * Web adapter for the hub-ui Send-report dialog: this app owns the fetcher,
 * the human check and the Outbox load; the package owns the dialog. Only
 * mounted while open (the dialog always renders its Modal as open), so every
 * opening re-reads the current people.
 */
export function SendReportModal({
  people,
  fetcher,
  onClose,
  onAddPerson,
  inspectionId,
  publishedAtMs,
}: {
  people: PersonRow[];
  fetcher: ReturnType<typeof useFetcher<typeof action>>;
  onClose: () => void;
  /** Close this dialog and open the page's add-person dialog. */
  onAddPerson?: () => void;
  /**
   * The inspection, for the double-notify warning: the dialog loads the
   * Outbox delivery rows and warns when the automation already reached (or
   * queued) a ticked person for this version. Omitted (e.g. in tests), the
   * warning is off and the dialog behaves as before.
   */
  inspectionId?: string;
  /** Latest publish time, epoch-ms — the "this version" bound for the warning. */
  publishedAtMs?: number | null;
}) {
  const ensureHuman = useEnsureHuman();
  // Only an answer that arrived while this dialog is open: the fetcher outlives it (see useResultSinceMount).
  const result = useResultSinceMount(fetcher.data);
  const error =
    result?.intent === "send-report" && "ok" in result && !result.ok
      ? result.error
      : undefined;

  // Auto-close on a successful send. The fetcher belongs to the parent and outlives this modal, so only a
  // result delivered while the modal is open may close it (see useFetcherResult).
  useFetcherResult(fetcher, (d) => {
    if (d.intent === "send-report" && "ok" in d && d.ok) onClose();
  });

  const { delivery, back } = useDeliveryResult(fetcher, "send-report");

  return (
    <HubUiProvider messages={hubMessages}>
      <HubSendReportModal
        people={people}
        submitting={fetcher.state !== "idle"}
        error={error}
        delivery={delivery}
        onSend={async (recipients) => {
          // Inside a new company's first 24 hours the sender proves they are a
          // person first; closing the challenge sends nothing.
          if (!(await ensureHuman())) return;
          // busy-controls-allow: the hub-ui dialog latches the submit in its inFlight ref before calling onSend, so a same-frame double click reaches this once; the gate cannot see the latch across the package boundary
          fetcher.submit(
            {
              intent: "send-report",
              recipients: JSON.stringify(recipients),
              channels: JSON.stringify(["email"]),
            },
            { method: "post" },
          );
        }}
        onDeliveryBack={back}
        onClose={onClose}
        onAddPerson={onAddPerson}
        adHocRoles={AD_HOC_ROLES}
        // The double-notify warning loads the same Outbox payload the
        // Communication section reads (a plain fetch of the BFF resource,
        // which mints nothing and sends no mail).
        loadAutomationDeliveries={inspectionId ? async () => {
          const res = await fetch(`/resources/inspection-communication?inspectionId=${encodeURIComponent(inspectionId)}`);
          if (!res.ok) return [];
          const payload = await res.json().catch(() => null) as { deliveries?: DeliveryRow[] } | null;
          return Array.isArray(payload?.deliveries) ? payload.deliveries : [];
        } : undefined}
        publishedAtMs={publishedAtMs}
      />
    </HubUiProvider>
  );
}
