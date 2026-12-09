import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { Modal, Button, useActionLatch } from "@core/shared-ui";
import { m } from "~/paraglide/messages";

interface InspectionRow {
  id: string;
  propertyAddress?: string;
  date?: string;
  clientName?: string | null;
}

export interface ApplyTemplateModalProps {
  open: boolean;
  onClose: () => void;
  templateId: string;
  templateName: string;
}

/**
 * #519 — apply the current template to an inspection the author picks. The
 * inspection is never overwritten: the API adds an ancillary report, so one
 * inspection can carry several reports.
 */
export function ApplyTemplateModal({ open, onClose, templateId, templateName }: ApplyTemplateModalProps) {
  const navigate = useNavigate();
  const [rows, setRows] = useState<InspectionRow[]>([]);
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const latch = useActionLatch(busy);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setError("");
    setSelected("");
    fetch("/api/inspections?limit=50")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((body) => {
        const rows = (body as { data?: InspectionRow[] }).data ?? [];
        if (!cancelled) setRows(rows);
      })
      .catch(() => { if (!cancelled) setError(m.templates_apply_load_failed()); });
    return () => { cancelled = true; };
  }, [open]);

  const apply = () => {
    if (!selected) return;
    latch(async () => {
      setBusy(true);
      setError("");
      try {
        const res = await fetch(`/api/inspections/${encodeURIComponent(selected)}/reports`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ templateId, title: templateName }),
        });
        if (!res.ok) throw new Error(String(res.status));
        const body = (await res.json()) as { data?: { reportId?: string } };
        if (!body.data?.reportId) throw new Error("missing reportId");
        onClose();
        navigate(`/inspections/${selected}`);
      } catch {
        setError(m.templates_apply_failed());
      } finally {
        setBusy(false);
      }
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={m.templates_apply_title()}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>{m.common_cancel()}</Button>
          <Button variant="primary" onClick={apply} disabled={!selected} pending={busy}>
            {m.templates_apply_go()}
          </Button>
        </>
      }
    >
      <p className="text-[12px] text-ih-fg-3 mb-3">{m.templates_apply_help()}</p>
      {rows.length === 0 ? (
        <p className="text-[13px] text-ih-fg-3">{m.templates_apply_empty()}</p>
      ) : (
        <div className="max-h-72 overflow-y-auto space-y-1.5">
          {rows.map((row) => (
            <button
              key={row.id}
              type="button"
              onClick={() => setSelected(row.id)}
              className={`w-full text-left px-3 py-2 rounded-md border text-[13px] ${selected === row.id
                ? "border-ih-primary bg-ih-primary-tint text-ih-primary-text"
                : "border-ih-border text-ih-fg-2 hover:bg-ih-bg-muted"}`}
            >
              <span className="font-bold">{row.propertyAddress || row.id}</span>
              {row.date && <span className="ml-2 text-ih-fg-3">{row.date}</span>}
            </button>
          ))}
        </div>
      )}
      {error && <p className="mt-3 text-[12px] text-ih-bad-fg">{error}</p>}
    </Modal>
  );
}
