import type { ReactNode } from "react";
import type { InspectionDateTimeFormat } from "../format";
import type { WizardCreateResult } from "./useWizardCreate";
import type { WizardDraftStore } from "./wizard-draft";
import type { AddressSelection, AgentResult, ClientResult, WizardTeamMember } from "./wizard-types";
import type { HolidayCheck, ScheduleConflict } from "./useWizardSchedule";

/**
 * Everything the wizard needs from its host. Data arrives via the component
 * props; the session facts, the searches, the advisory checks and the create
 * post arrive here as ports the host implements with its own transport, and
 * the surfaces only the host has (address typeahead, map, find-a-time,
 * breadcrumb) arrive as render slots. A port that resolves `undefined`
 * leaves the wizard's previous answer standing.
 */
export interface WizardPorts {
  /** The zone the Schedule step names and the typed time is read in. */
  schedulingTimeZone: string;
  /**
   * Whether anybody actually declared that zone (the viewer's own, or the
   * workspace's), as opposed to the host falling back to this device's zone
   * because none is set. False shows a warning on the Schedule step — never
   * a block. Absent reads as declared, so hosts that cannot tell stay quiet.
   */
  schedulingTimeZoneDeclared?: boolean;
  /** Where "Set timezone" goes when none is declared. Absent: no link. */
  timeZoneSettingsHref?: string;
  /** The viewer's display locale (conflict times, renewal note). */
  displayLocale: string;
  /** The viewer's display zone (renewal note). */
  displayTimeZone: string;
  /** The viewer's locale + date/time shape for the review panel. */
  dateTimeFormat: InspectionDateTimeFormat;
  viewerCanInspect: boolean;
  /** The viewer's own name, for the review's assignee row. */
  selfName: string | null;
  /** The workspace's region (`US`, `US-TX`, …) for template ordering. */
  holidayRegion: string | null;
  searchAgents: (query: string) => Promise<AgentResult[] | undefined>;
  searchClients: (query: string) => Promise<ClientResult[] | undefined>;
  checkConflicts: (args: { dateIso: string; inspectorId: string }) => Promise<ScheduleConflict[] | undefined>;
  checkHoliday: (date: string) => Promise<HolidayCheck | undefined>;
  /**
   * Post the create payload through the host's guarded, idempotent submit.
   * Resolves the result body, or `undefined` for a success with no body
   * (a redirect the host followed).
   */
  createInspection: (payload: Record<string, string>) => Promise<WizardCreateResult | undefined>;
  /** Where the interrupted-booking draft lives. Defaults to localStorage. */
  draftStore?: WizardDraftStore;
  renderAddressField?: (props: {
    value: string;
    onValueChange: (v: string) => void;
    onSelect: (sel: AddressSelection) => void;
    placeholder: string;
  }) => ReactNode;
  renderAddressMap?: (lat: number, lng: number) => ReactNode;
  renderFindATime?: (props: {
    date: string;
    teamMembers: WizardTeamMember[];
    onPick: (pick: { date: string; time: string; inspectorId: string | null }) => void;
  }) => ReactNode;
  renderConflictLink?: (conflict: ScheduleConflict, className: string) => ReactNode;
  onOpenConflict?: (conflict: ScheduleConflict) => void;
  /** The host's breadcrumb row above the title. */
  breadcrumb?: ReactNode;
  /** Attribute marking the footer as an obstacle for the address typeahead. */
  footerObstacleAttr?: string;
}
