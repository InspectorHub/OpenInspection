import { HubUiProvider, LifecycleCard as PackageLifecycleCard } from "@core/hub-ui";
import { hubMessages } from "~/components/hub-ui-messages";
import { useHubSubmitPort } from "~/components/hub-ui-submit";
import { CancelInspectionModal } from "./CancelInspectionModal";
import { RestoreInspectionAction } from "~/components/RestoreInspectionAction";

/**
 * Web adapter: the lifecycle card lives in @inspectorhub/hub-ui; this side
 * owns the guarded complete-fieldwork submit and supplies the cancel dialog
 * and restore control, which stay in the app.
 */
export function LifecycleCard(props: {
  status: string;
  inspectionId: string;
  canComplete?: boolean;
  canCancel?: boolean;
  canRestore?: boolean;
}) {
  const { port } = useHubSubmitPort((data) =>
    data.ok === false ? (data.error ?? "") : undefined,
  );
  return (
    <HubUiProvider messages={hubMessages}>
      <PackageLifecycleCard
        {...props}
        completePort={port}
        renderCancelModal={({ inspectionId, onClose }) => (
          <CancelInspectionModal open inspectionId={inspectionId} onClose={onClose} />
        )}
        renderRestoreAction={({ inspectionId }) => (
          <RestoreInspectionAction inspectionId={inspectionId} />
        )}
      />
    </HubUiProvider>
  );
}
