/**
 * PSQ (pre-survey questionnaire) panel for the Compliance (Full PCA) editor
 * panel.
 *
 * Split out of `CompliancePanel.tsx` (file-size cap). Exported for that
 * panel only.
 */

import { useState } from "react";
import { Button, Modal, SegmentedControl } from "@core/shared-ui";
import { useFieldCommand } from "../../context";
import type { PsqView } from "../../data-source-types";
import { m } from "../../i18n";

// Keys are stable data; labels resolve per render via psqQuestions().
const PSQ_QUESTION_KEYS = [
  "knownDeficiencies",
  "pendingViolations",
  "environmentalConcerns",
  "plannedImprovements",
] as const;

function psqQuestions(): { key: string; label: string }[] {
  return [
    { key: "knownDeficiencies", label: m.editor_compliance_psq_q_known_deficiencies() },
    { key: "pendingViolations", label: m.editor_compliance_psq_q_pending_violations() },
    { key: "environmentalConcerns", label: m.editor_compliance_psq_q_environmental() },
    { key: "plannedImprovements", label: m.editor_compliance_psq_q_improvements() },
  ];
}

function normalizeResponses(raw: Record<string, unknown> | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of PSQ_QUESTION_KEYS) {
    const v = raw?.[key];
    out[key] = typeof v === "string" ? v : "";
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* PSQ (b)                                                            */
/* ------------------------------------------------------------------ */

function psqStatuses(): { value: "sent" | "received" | "declined"; label: string }[] {
  return [
    { value: "sent", label: m.editor_compliance_status_sent() },
    { value: "received", label: m.editor_compliance_received() },
    { value: "declined", label: m.editor_compliance_status_declined() },
  ];
}

export function PsqPanel({ inspectionId, psq }: { inspectionId: string; psq: PsqView | null }) {
  // Separate guard per mutation TYPE (responses vs status) — a status click
  // must not drop an in-flight responses save, and vice versa.
  // #106 - the responses save writes the questionnaire and the status write
  // records that it was sent, received or declined.
  const { run: runResponses, busy: savingResponses } = useFieldCommand(inspectionId);
  const { run: runStatus, busy: settingStatus } = useFieldCommand(inspectionId);
  const [responses, setResponses] = useState<Record<string, string>>(() => normalizeResponses(psq?.responses));
  const [status, setStatus] = useState<PsqView["status"] | null>(psq?.status ?? null);
  const [declineOpen, setDeclineOpen] = useState(false);
  const [declineReason, setDeclineReason] = useState("");


  const commitResponses = () => {
    void runResponses({ type: "compliance", op: "psq", responses });
  };

  const applyStatus = (next: "sent" | "received") => {
    setStatus(next);
    void runStatus({ type: "compliance", op: "psq-status", status: next });
  };

  const confirmDecline = () => {
    // Only move the local status and clear the dialog while no status write is
    // in flight - that click would send nothing, and showing "declined" for it
    // would be a claim about the record that is not true.
    if (settingStatus) return;
    void runStatus({
      type: "compliance",
      op: "psq-status",
      status: "declined",
      reason: declineReason.trim() || "(no reason provided)",
    });
    setStatus("declined");
    setDeclineOpen(false);
    setDeclineReason("");
  };

  return (
    <div className="rounded-ih-card border border-ih-border bg-ih-bg-card p-3 space-y-3" data-testid="psq-panel">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-bold uppercase tracking-wide text-ih-fg-3">{m.editor_compliance_status()}</span>
        <fieldset disabled={settingStatus} className="contents">
          <SegmentedControl
            ariaLabel={m.editor_compliance_psq_status()}
            value={status ?? ""}
            onChange={(v) => {
              const next = v as "sent" | "received" | "declined";
              if (next === "declined") setDeclineOpen(true);
              else applyStatus(next);
            }}
            options={psqStatuses().map((s) => ({ value: s.value, label: s.label }))}
          />
        </fieldset>
      </div>

      <div className="space-y-2">
        {psqQuestions().map((q) => (
          <label key={q.key} className="block">
            <span className="mb-1 block text-[11px] font-medium text-ih-fg-3">{q.label}</span>
            <textarea
              rows={2}
              value={responses[q.key] ?? ""}
              disabled={savingResponses}
              onChange={(e) => setResponses((r) => ({ ...r, [q.key]: e.target.value }))}
              onBlur={commitResponses}
              className="w-full rounded border border-ih-border bg-ih-bg-app p-2 text-[16px] text-ih-fg-1"
            />
          </label>
        ))}
      </div>

      <Modal
        open={declineOpen}
        onClose={() => setDeclineOpen(false)}
        title={m.editor_compliance_decline_psq_title()}
        size="sm"
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeclineOpen(false)}>
              {m.common_cancel()}
            </Button>
            <Button variant="danger" onClick={confirmDecline}>
              {m.editor_compliance_decline()}
            </Button>
          </>
        }
      >
        <label className="block">
          <span className="mb-1 block text-[12px] text-ih-fg-2">
            {m.editor_compliance_decline_body()}
          </span>
          <textarea
            rows={3}
            value={declineReason}
            onChange={(e) => setDeclineReason(e.target.value)}
            className="w-full rounded border border-ih-border bg-ih-bg-app p-2 text-[16px] text-ih-fg-1"
            placeholder={m.editor_compliance_decline_placeholder()}
          />
        </label>
      </Modal>
    </div>
  );
}
