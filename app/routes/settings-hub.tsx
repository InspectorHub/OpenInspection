import { HubCard, HUB_GRID_CLASS } from "~/components/HubCard";
import { useSessionContext } from "~/hooks/useSessionContext";
import { isAdminRole, isOwnerRole } from "~/lib/access";
import { m } from "~/paraglide/messages";

// F68 — with no `meta` this page's browser tab reads only "OpenInspection".
// Why it is a catalogue key and not a literal: settings-meta-titles.test.ts.
export function meta() {
  return [{ title: m.settings_hub_meta_title() }];
}

interface Tile {
  to: string;
  // Message-function references — called in the render (request ALS scope) so the
  // locale resolves per-request instead of freezing at module import.
  title: () => string;
  desc: () => string;
  icon: string; // SVG path d
  /**
   * #515 — the tile is shown to every signed-in member even when its group
   * is admin-only (the group itself then renders with just this tile).
   * For a page whose loader admits a wider audience than its group.
   */
  visibleToAll?: boolean;
}

interface Group {
  section: () => string;
  requiresAdmin: boolean;
  tiles: Tile[];
}

const GROUPS: Group[] = [
  {
    section: m.settings_hub_section_personal,
    requiresAdmin: false,
    tiles: [
      {
        to: "/settings/profile",
        title: m.settings_hub_profile_title,
        desc: m.settings_hub_profile_desc,
        icon: "M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z",
      },
      {
        to: "/settings/security",
        title: m.settings_hub_account_title,
        desc: m.settings_hub_account_desc,
        icon: "M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z",
      },
      {
        to: "/settings/connected-apps",
        title: m.settings_hub_connected_apps_title,
        desc: m.settings_hub_connected_apps_desc,
        icon: "M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1",
      },
      {
        to: "/settings/inspection",
        title: m.settings_hub_inspection_title,
        desc: m.settings_hub_inspection_desc,
        icon: "M4 6h16M4 12h10M4 18h7M18 14v6m-3-3h6",
      },
      {
        to: "/settings/schedule",
        title: m.settings_hub_schedule_title,
        desc: m.settings_hub_schedule_desc,
        icon: "M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z",
      },
    ],
  },
  {
    section: m.settings_hub_section_team_company,
    requiresAdmin: true,
    tiles: [
      {
        to: "/settings/workspace",
        title: m.settings_hub_company_title,
        desc: m.settings_hub_company_desc,
        icon: "M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4",
      },
      {
        to: "/settings/booking",
        title: m.settings_hub_booking_title,
        desc: m.settings_hub_booking_desc,
        icon: "M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z",
      },
      {
        to: "/settings/services",
        title: m.settings_hub_services_title,
        desc: m.settings_hub_services_desc,
        icon: "M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-3 7h3m-3 4h3m-6-4h.01M9 16h.01",
      },
      {
        to: "/settings/contractor-types",
        title: m.settings_hub_contractor_types_title,
        desc: m.settings_hub_contractor_types_desc,
        icon: "M11 4a2 2 0 114 0v1a1 1 0 001 1h3a1 1 0 011 1v3a1 1 0 01-1 1h-1a2 2 0 100 4h1a1 1 0 011 1v3a1 1 0 01-1 1h-3a1 1 0 01-1-1v-1a2 2 0 10-4 0v1a1 1 0 01-1 1H7a1 1 0 01-1-1v-3a1 1 0 00-1-1H4a2 2 0 110-4h1a1 1 0 001-1V7a1 1 0 011-1h3a1 1 0 001-1V4z",
      },
      {
        to: "/settings/event-types",
        title: m.settings_hub_event_types_title,
        desc: m.settings_hub_event_types_desc,
        icon: "M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z",
      },
      {
        to: "/settings/inspection-types",
        title: m.settings_hub_inspection_types_title,
        desc: m.settings_hub_inspection_types_desc,
        icon: "M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z",
      },
      {
        // IA-96 — moved off /contacts, where it was a configuration table
        // sitting in a tab strip beside two lists of people.
        to: "/settings/inspection-roles",
        title: m.settings_hub_inspection_roles_title,
        desc: m.settings_hub_inspection_roles_desc,
        icon: "M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z",
      },
      {
        to: "/settings/billing",
        title: m.settings_hub_billing_title,
        desc: m.settings_hub_billing_desc,
        icon: "M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z",
      },
    ],
  },
  {
    section: m.settings_hub_section_workflow_integrations,
    requiresAdmin: true,
    tiles: [
      {
        to: "/settings/integrations",
        title: m.settings_hub_integrations_title,
        desc: m.settings_hub_integrations_desc,
        icon: "M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1",
      },
      {
        to: "/settings/advanced",
        title: m.settings_hub_advanced_title,
        desc: m.settings_hub_advanced_desc,
        icon: "M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z M15 12a3 3 0 11-6 0 3 3 0 016 0z",
      },
      {
        to: "/settings/data",
        title: m.settings_hub_data_title,
        desc: m.settings_hub_data_desc,
        icon: "M4 7v10c0 2.21 3.582 4 8 4s8-1.79 8-4V7M4 7c0 2.21 3.582 4 8 4s8-1.79 8-4M4 7c0-2.21 3.582-4 8-4s8 1.79 8 4m0 5c0 2.21-3.582 4-8 4s-8-1.79-8-4",
      },
      {
        // #515 — the import page admits inspectors (and staff), not just
        // owners/managers, so the tile is visible to all: a field inspector
        // who returns with a package reaches it from Settings instead of
        // needing the URL from an owner. The page's own loader is the guard.
        to: "/settings/offline-packages",
        visibleToAll: true,
        title: m.settings_hub_offline_packages_title,
        desc: m.settings_hub_offline_packages_desc,
        icon: "M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4",
      },
    ],
  },
  {
    section: m.settings_hub_section_communication,
    requiresAdmin: true,
    tiles: [
      {
        to: "/settings/communication",
        title: m.settings_hub_communication_title,
        desc: m.settings_hub_communication_desc,
        icon: "M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z",
      },
      {
        to: "/settings/automations",
        title: m.settings_hub_automations_title,
        desc: m.settings_hub_automations_desc,
        icon: "M13 10V3L4 14h7v7l9-11h-7z",
      },
    ],
  },
  {
    section: m.settings_hub_section_compliance,
    requiresAdmin: true,
    tiles: [
      {
        to: "/settings/compliance",
        title: m.settings_hub_compliance_title,
        desc: m.settings_hub_compliance_desc,
        icon: "M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z",
      },
      {
        // Owner-only — the endpoint behind it is `requireRole('owner')`, so
        // the tile is filtered below rather than shown to every admin.
        to: "/settings/statutory-forms",
        title: m.settings_hub_statutory_forms_title,
        desc: m.settings_hub_statutory_forms_desc,
        icon: "M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z M9 13h6m-6 4h6",
      },
      {
        to: "/settings/usage",
        title: m.settings_hub_usage_title,
        desc: m.settings_hub_usage_desc,
        icon: "M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z",
      },
    ],
  },
];

export default function SettingsHub() {
  const session = useSessionContext();
  const admin = isAdminRole(session?.user?.role);
  // One tile is narrower than the admin tier: its API is owner-only, and a
  // manager who followed it would meet a 403 on every submission.
  const owner = isOwnerRole(session?.user?.role);
  // Billing tile is SaaS-only — surface it when this deployment bills tenants.
  const showBilling = session?.deployment?.hasBilling ?? session?.branding?.isSaas ?? false;
  // The Connected applications tile is shown when either OAuth consumer (remote MCP,
  // native clients) is on for this deployment; the grant routes serve both.
  const showConnectedApps = session?.deployment?.connectedAppsEnabled ?? false;

  return (
    <div className="space-y-2">
      {/* #515 — a group with a visibleToAll tile renders for non-admins too
          (with just that tile); the tile filter below drops the rest. */}
      {GROUPS.filter((g) => !g.requiresAdmin || admin || g.tiles.some((t) => t.visibleToAll)).map((group) => (
        <section key={group.section()}>
          <h2 className="text-[13px] font-semibold text-ih-fg-3 uppercase tracking-wide mt-6 mb-2">
            {group.section()}
          </h2>
          <div className={HUB_GRID_CLASS}>
            {group.tiles
              .filter((t) => !group.requiresAdmin || admin || t.visibleToAll)
              .filter((t) => t.to !== "/settings/billing" || showBilling)
              .filter((t) => t.to !== "/settings/connected-apps" || showConnectedApps)
              .filter((t) => t.to !== "/settings/statutory-forms" || owner)
              .map((tile) => (
                <HubCard
                  key={tile.to}
                  to={tile.to}
                  title={tile.title()}
                  desc={tile.desc()}
                  icon={tile.icon}
                />
              ))}
          </div>
        </section>
      ))}
    </div>
  );
}
