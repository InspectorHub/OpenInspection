import { useFetcher } from "react-router";
import { useActionLatch } from "@core/shared-ui";
import type { AgreementSignPayload } from "@core/hub-ui";
import type { OnSiteAgreement } from "~/lib/inspector-portal-actions";
import { useModalFetcher } from "~/hooks/useModalFetcher";
import type { action } from "~/routes/inspector-portal";

/**
 * On-site agreement signing on the inspection hub: opening loads the signing
 * surface (which find-or-creates the envelope), the modal collects the
 * signature, and the sign intent records it. Load and sign get their own
 * fetchers, like every mutation; the latch refuses a second submit in the
 * same frame, before the modal's busy state lands.
 */
export function useSignOnSite() {
  const signOnSiteModal = useModalFetcher<typeof action>("sign-agreement");
  const loadAgreementFetcher = useFetcher<typeof action>();
  const signOnSiteLatch = useActionLatch(signOnSiteModal.busy);
  const openSignOnSite = () => {
    signOnSiteModal.setOpen(true);
    loadAgreementFetcher.submit({ intent: "load-agreement" }, { method: "post" });
  };
  const loadAgreementData = loadAgreementFetcher.data as
    | { intent?: string; ok?: boolean; error?: string; agreement?: OnSiteAgreement | null }
    | undefined;
  const onSiteAgreement =
    loadAgreementData?.intent === "load-agreement" ? loadAgreementData.agreement : undefined;
  const onSiteLoadError =
    loadAgreementData?.intent === "load-agreement" && loadAgreementData.ok === false
      ? loadAgreementData.error
      : undefined;
  const submitOnSiteSignature = (payload: AgreementSignPayload) => {
    signOnSiteLatch(() =>
      signOnSiteModal.fetcher.submit(
        {
          intent: "sign-agreement",
          signerId: payload.signerId,
          signatureBase64: payload.signatureBase64,
          ...(payload.onBehalfOf ? { onBehalfOf: payload.onBehalfOf } : {}),
          ...(payload.onBehalfDisclaimer
            ? { onBehalfDisclaimer: payload.onBehalfDisclaimer }
            : {}),
        },
        { method: "post" },
      ),
    );
  };
  return {
    signOnSiteModal,
    openSignOnSite,
    onSiteAgreement,
    onSiteLoadError,
    onSiteLoading: loadAgreementFetcher.state !== "idle",
    submitOnSiteSignature,
  };
}
