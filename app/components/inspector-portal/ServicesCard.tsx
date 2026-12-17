import { HubUiProvider, ServicesCard as PackageServicesCard } from "@core/hub-ui";
import type { CatalogService, ServiceLine } from "@core/hub-ui";
import { hubMessages } from "~/components/hub-ui-messages";
import { useHubSubmitPort } from "~/components/hub-ui-submit";

export type { CatalogService, ServiceLine };

const serviceError = (data: { intent?: string; ok?: boolean; error?: string }) =>
  !data.ok && data.intent?.startsWith("service-") ? data.error : undefined;

/**
 * Web adapter: the services card lives in @inspectorhub/hub-ui; this side
 * owns the three guarded submits (add, reprice, remove — separate guards so
 * one modal's write cannot abort another's).
 */
export function ServicesCard(props: {
  services: ServiceLine[];
  catalog: CatalogService[];
  canManage: boolean;
}) {
  const { port: addPort } = useHubSubmitPort(serviceError);
  const { port: pricePort } = useHubSubmitPort(serviceError);
  const { port: removePort } = useHubSubmitPort(serviceError);
  return (
    <HubUiProvider messages={hubMessages}>
      <PackageServicesCard {...props} addPort={addPort} pricePort={pricePort} removePort={removePort} />
    </HubUiProvider>
  );
}
