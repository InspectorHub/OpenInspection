import type { ComponentProps } from "react";
import {
  HubUiProvider,
  VisitRow as PackageVisitRow,
  VisitsCard as PackageVisitsCard,
  visitActions as packageVisitActions,
} from "@core/hub-ui";
import type { VisitRowData, VisitStatus, VisitTypeOption } from "@core/hub-ui";
import { hubMessages } from "~/components/hub-ui-messages";
import { useHubSubmitPort } from "~/components/hub-ui-submit";
import { isAdminRole, isStaffRole } from "~/lib/access";

export type { VisitRowData, VisitStatus, VisitTypeOption };

const visitError = (data: { intent?: string; ok?: boolean; error?: string }) =>
  !data.ok && data.intent?.startsWith("visit-") ? data.error : undefined;

/** Which visit verbs this role may use; the verdicts themselves live in the package. */
export function visitActions(role: string, status: VisitStatus) {
  return packageVisitActions({ isAdmin: isAdminRole(role), isStaff: isStaffRole(role) }, status);
}

type RowProps = Omit<ComponentProps<typeof PackageVisitRow>, "viewer"> & { role: string };

export function VisitRow({ role, ...props }: RowProps) {
  return (
    <HubUiProvider messages={hubMessages}>
      <PackageVisitRow {...props} viewer={{ isAdmin: isAdminRole(role), isStaff: isStaffRole(role) }} />
    </HubUiProvider>
  );
}

type CardProps = Omit<ComponentProps<typeof PackageVisitsCard>, "viewer" | "statusPort" | "addPort"> & {
  role: string;
};

/**
 * Web adapter: the visits card lives in @inspectorhub/hub-ui; this side
 * derives the viewer verdicts from the role and owns the two guarded
 * submits (status and add — separate guards so neither aborts the other).
 */
export function VisitsCard({ role, ...props }: CardProps) {
  const { port: statusPort } = useHubSubmitPort(visitError);
  const { port: addPort } = useHubSubmitPort(visitError);
  return (
    <HubUiProvider messages={hubMessages}>
      <PackageVisitsCard
        {...props}
        viewer={{ isAdmin: isAdminRole(role), isStaff: isStaffRole(role) }}
        statusPort={statusPort}
        addPort={addPort}
      />
    </HubUiProvider>
  );
}
