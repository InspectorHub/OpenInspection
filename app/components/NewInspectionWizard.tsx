import type { ComponentProps } from "react";
import { Link, useFetcher } from "react-router";
import {
  HubUiProvider,
  NewInspectionWizard as HubNewInspectionWizard,
  type AgentResult,
  type ClientResult,
  type HolidayCheck,
  type ScheduleConflict,
  type WizardCreateResult,
} from "@core/hub-ui";
import { useFetcherBridge } from "~/hooks/useFetcherBridge";
import { useGuardedSubmit } from "~/hooks/useGuardedSubmit";
import {
  useDisplayLocale,
  useDisplayTimeZone,
  useInspectionDateTimeFormat,
  useSchedulingTimeZone,
  useSchedulingTimeZoneDeclared,
  useSessionContext,
  useViewerCanInspect,
} from "~/hooks/useSessionContext";
import { AddressAutocomplete, ADDRESS_DROPDOWN_OBSTACLE_ATTR } from "./address/AddressAutocomplete";
import { GoogleMap } from "./address/GoogleMap";
import { Breadcrumb } from "./Breadcrumb";
import { FindATimeLauncher } from "./new-inspection/FindATimeLauncher";
import { hubMessages } from "~/components/hub-ui-messages";
import { m } from "~/paraglide/messages";

// Re-exported so existing import sites keep working: the wizard's shared
// types live in hub-ui with the wizard itself.
export type {
  WizardTeamMember,
  AgentResult,
  ClientResult,
} from "@core/hub-ui";

/**
 * Web adapter for the hub-ui New Inspection wizard: this app owns the
 * session facts, the fetchers (contact search, conflict/holiday checks, the
 * guarded create post) and the surfaces only the web has (Places typeahead,
 * map, find-a-time, breadcrumb); the package owns the wizard.
 */
export function NewInspectionWizard(
  props: Omit<ComponentProps<typeof HubNewInspectionWizard>, "ports">,
) {
  const schedulingTimeZone = useSchedulingTimeZone();
  const schedulingTimeZoneDeclared = useSchedulingTimeZoneDeclared();
  const sessionCtx = useSessionContext();
  const viewerCanInspect = useViewerCanInspect();
  const displayLocale = useDisplayLocale();
  const displayTimeZone = useDisplayTimeZone();
  const dateTimeFormat = useInspectionDateTimeFormat();

  // Each search gets its OWN fetcher (B-17 convention): a shared one cancels
  // its own in-flight request, so typing in one field would blank the
  // other's results.
  const agentFetcher = useFetcher<{ intent: "search-agents"; agents: AgentResult[] }>();
  const clientFetcher = useFetcher<{ intent: "search-clients"; clients: ClientResult[] }>();
  const conflictFetcher = useFetcher<{ conflicts: ScheduleConflict[] }>();
  const holidayFetcher = useFetcher<HolidayCheck>();
  // submit-guard-allow-no-busy: the package wizard's own creating state drives the Create button; this guard only contains the double submit.
  const { fetcher: createFetcher, submit: submitCreate } = useGuardedSubmit<WizardCreateResult>();

  const bridgeAgents = useFetcherBridge(agentFetcher);
  const bridgeClients = useFetcherBridge(clientFetcher);
  const bridgeConflicts = useFetcherBridge(conflictFetcher);
  const bridgeHoliday = useFetcherBridge(holidayFetcher);
  const bridgeCreate = useFetcherBridge(createFetcher);

  return (
    <HubUiProvider messages={hubMessages}>
      <HubNewInspectionWizard
        {...props}
        ports={{
          schedulingTimeZone,
          schedulingTimeZoneDeclared,
          timeZoneSettingsHref: "/settings/workspace?setup=timezone",
          displayLocale,
          displayTimeZone,
          dateTimeFormat,
          viewerCanInspect,
          selfName: sessionCtx?.user.name ?? null,
          holidayRegion: sessionCtx?.branding?.holidayRegion ?? null,
          searchAgents: async (query) => {
            const data = await bridgeAgents(() => {
              // busy-controls-allow: read, not a mutation — a debounced contact search fired by typing, not a control
              agentFetcher.submit(
                { intent: "search-agents", search: query },
                { method: "post", action: "/inspections" },
              );
            });
            return data?.agents;
          },
          searchClients: async (query) => {
            const data = await bridgeClients(() => {
              // busy-controls-allow: read, not a mutation — a debounced contact search fired by typing, not a control
              clientFetcher.submit(
                { intent: "search-clients", search: query },
                { method: "post", action: "/inspections" },
              );
            });
            return data?.clients;
          },
          checkConflicts: async ({ dateIso, inspectorId }) => {
            const params = new URLSearchParams({ date: dateIso });
            if (inspectorId) params.set("inspectorId", inspectorId);
            const data = await bridgeConflicts(() => {
              conflictFetcher.load(`/resources/schedule-conflicts?${params.toString()}`);
            });
            return data?.conflicts;
          },
          checkHoliday: (date) =>
            bridgeHoliday(() => {
              holidayFetcher.load(`/resources/holiday-check?date=${encodeURIComponent(date)}`);
            }),
          createInspection: async (payload) => {
            // The create POST is guarded, not bare (duplicate-create guard): one
            // in-flight submit at a time, carrying an idempotency key the
            // server dedupes on.
            let refused = false;
            const data = await bridgeCreate(() => {
              const started = submitCreate(payload, { method: "post", action: "/inspections" });
              if (!started) refused = true;
              return started;
            });
            // A refused submit never reached the server; report it as a
            // failed create rather than a bodyless success.
            return refused ? { intent: "create", ok: false } : data;
          },
          renderAddressField: ({ value, onValueChange, onSelect, placeholder }) => (
            <AddressAutocomplete
              value={value}
              onValueChange={onValueChange}
              onSelect={onSelect}
              placeholder={placeholder}
            />
          ),
          renderAddressMap: (lat, lng) => (
            <GoogleMap
              lat={lat}
              lng={lng}
              className="w-full h-40 rounded-md border border-ih-border bg-ih-bg-muted overflow-hidden"
            />
          ),
          renderFindATime: ({ date, teamMembers, onPick }) => (
            <FindATimeLauncher date={date} teamMembers={teamMembers} onPick={onPick} />
          ),
          renderConflictLink: (conflict, className) => (
            <Link to={`/inspections/${conflict.inspectionId}`} className={className}>
              {conflict.propertyAddress}
            </Link>
          ),
          breadcrumb: (
            <Breadcrumb
              items={[
                { label: m.nav_item_inspections(), href: "/inspections" },
                { label: m.new_inspection_title() },
              ]}
            />
          ),
          footerObstacleAttr: ADDRESS_DROPDOWN_OBSTACLE_ATTR,
        }}
      />
    </HubUiProvider>
  );
}
