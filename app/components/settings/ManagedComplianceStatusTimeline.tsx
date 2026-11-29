import { Pill, pendingProps, PENDING_CLASS } from "@core/shared-ui";
import { m } from "~/paraglide/messages";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type ComplianceStatus =
  | "not_started"
  | "profile_pending"
  | "brand_pending"
  | "campaign_pending"
  | "tfv_pending"
  | "approved"
  | "rejected";

type StepState = "done" | "pending" | "idle" | "rejected";

export interface ManagedComplianceData {
  complianceStatus: ComplianceStatus;
  rejectionReason: string | null;
  customerProfileStatus: string | null;
  brandStatus: string | null;
  campaignStatus: string | null;
  tfvStatus: string | null;
  messagingServiceSid: string | null;
  provisionedNumber: string | null;
}


// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function deriveStepState(status: string | null): StepState {
  if (!status) return "idle";
  const s = status.toLowerCase();
  if (s === "approved" || s === "active" || s === "completed") return "done";
  if (s === "rejected" || s === "failed" || s === "twilio-rejected") return "rejected";
  return "pending";
}

function pillToneForStep(s: StepState) {
  if (s === "done") return "sat" as const;
  if (s === "rejected") return "defect" as const;
  if (s === "pending") return "warning" as const;
  return "neutral" as const;
}

function stepLabel(s: StepState): string {
  if (s === "done") return m.settings_smsdelivery_compliance_approved();
  if (s === "rejected") return m.settings_smsdelivery_compliance_rejected();
  if (s === "pending") return m.settings_smsdelivery_compliance_pending();
  return m.settings_smsdelivery_compliance_not_started();
}

// Shared field class (mirrors SmsDeliveryPanel raw inputs).

// ---------------------------------------------------------------------------
// Sub-component: Status Timeline
// ---------------------------------------------------------------------------

export function StatusTimeline({
  compliance,
  saving,
}: {
  compliance: ManagedComplianceData;
  saving: boolean;
}) {
  const {
    complianceStatus,
    rejectionReason,
    customerProfileStatus,
    brandStatus,
    campaignStatus,
    tfvStatus,
    provisionedNumber,
  } = compliance;

  const profileStep = deriveStepState(customerProfileStatus);
  const brandStep = deriveStepState(brandStatus);
  const campaignStep = deriveStepState(campaignStatus);
  const tfvStep = deriveStepState(tfvStatus);
  const approvedStep: StepState = complianceStatus === "approved" ? "done" : "idle";

  const isRejected = complianceStatus === "rejected";

  function StepDot({ state, num }: { state: StepState; num: number }) {
    const base = "w-6 h-6 rounded-full flex items-center justify-center text-[10px] font-bold shrink-0";
    const cls =
      state === "done"
        ? `${base} bg-ih-ok text-ih-fg-inverse`
        : state === "rejected"
          ? `${base} bg-ih-bad text-ih-fg-inverse`
          : state === "pending"
            ? `${base} bg-ih-watch text-ih-fg-inverse`
            : `${base} bg-ih-bg-muted text-ih-fg-4 border border-ih-border`;
    return (
      <div className={cls}>
        {state === "done" ? "✓" : state === "rejected" ? "✗" : String(num)}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <h4 className="text-[12px] font-bold uppercase tracking-[0.15em] text-ih-fg-3">
        {m.settings_mcw_provisioning_status()}
      </h4>

      <ol className="space-y-2">
        <li className="flex items-center gap-3">
          <StepDot state={profileStep} num={1} />
          <span className="flex-1 text-[13px] text-ih-fg-2">{m.settings_mcw_step_business_profile()}</span>
          <Pill tone={pillToneForStep(profileStep)} dot>{stepLabel(profileStep)}</Pill>
        </li>

        <li className="flex items-center gap-3">
          <StepDot state={brandStep} num={2} />
          <span className="flex-1 text-[13px] text-ih-fg-2">{m.settings_mcw_step_brand()}</span>
          <Pill tone={pillToneForStep(brandStep)} dot>{stepLabel(brandStep)}</Pill>
        </li>

        {campaignStatus !== null ? (
          <li className="flex items-center gap-3">
            <StepDot state={campaignStep} num={3} />
            <span className="flex-1 text-[13px] text-ih-fg-2">{m.settings_mcw_step_campaign()}</span>
            <Pill tone={pillToneForStep(campaignStep)} dot>{stepLabel(campaignStep)}</Pill>
          </li>
        ) : tfvStatus !== null ? (
          <li className="flex items-center gap-3">
            <StepDot state={tfvStep} num={3} />
            <span className="flex-1 text-[13px] text-ih-fg-2">{m.settings_mcw_step_tfv()}</span>
            <Pill tone={pillToneForStep(tfvStep)} dot>{stepLabel(tfvStep)}</Pill>
          </li>
        ) : null}

        <li className="flex items-center gap-3">
          <StepDot state={approvedStep} num={4} />
          <span className="flex-1 text-[13px] text-ih-fg-2">{m.settings_mcw_step_number_active()}</span>
          <Pill tone={approvedStep === "done" ? "sat" : "neutral"} dot>
            {approvedStep === "done" ? m.settings_discount_active() : m.settings_mcw_waiting()}
          </Pill>
        </li>
      </ol>

      {/* Provisioned number */}
      {provisionedNumber && (
        <p className="text-[12px] text-ih-ok-fg font-medium">
          {m.settings_mcw_provisioned_number()} <span className="font-bold">{provisionedNumber}</span>
        </p>
      )}

      {/* Rejection notice */}
      {isRejected && (
        <div className="rounded-md bg-ih-bad-bg border border-ih-bad/30 p-3 space-y-2">
          <p className="text-[13px] font-bold text-ih-bad-fg">{m.settings_mcw_registration_rejected()}</p>
          {rejectionReason && (
            <p className="text-[12px] text-ih-bad-fg">{rejectionReason}</p>
          )}
          <p className="text-[11px] text-ih-fg-3">
            {m.settings_mcw_rejection_note()}
          </p>
        </div>
      )}

      {/* Approved banner */}
      {complianceStatus === "approved" && (
        <div className="rounded-md bg-ih-ok-bg border border-ih-ok/30 p-3">
          <p className="text-[13px] font-bold text-ih-ok-fg">
            {m.settings_mcw_active_banner()}
          </p>
        </div>
      )}

      {/* In-progress notice */}
      {(complianceStatus === "profile_pending" ||
        complianceStatus === "brand_pending" ||
        complianceStatus === "campaign_pending" ||
        complianceStatus === "tfv_pending") && (
        <p className="text-[12px] text-ih-watch-fg">
          {m.settings_mcw_in_progress()}
        </p>
      )}

      {/* Resubmit button (only when rejected) */}
      {isRejected && (
        <div className="pt-2">
          <button
            form="managed-compliance-form"
            name="intent"
            value="sms-compliance-resubmit"
            type="submit"
            {...pendingProps(saving)}
            className={`h-8 px-4 rounded-md bg-ih-bad text-ih-fg-inverse font-bold text-[13px] hover:opacity-90 transition-opacity disabled:opacity-60 ${PENDING_CLASS}`}
          >
            {saving ? m.settings_mcw_resubmitting() : m.settings_mcw_fix_resubmit()}
          </button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
