import { useEffect, useRef, useState } from "react";
import { Link, useFetcher } from "react-router";
import { useFetcherResult } from "~/hooks/useFetcherResult";
import { ConfirmDialog } from "@core/field-ui/components/ConfirmDialog";
import { formatDate } from "@core/field-ui/shared/format";
import { useDisplayLocale } from "~/hooks/useSessionContext";
import type { BlockConflict, BlockConflictsPayload } from "~/routes/resources/block-conflicts";
import { Drawer, Modal, PENDING_CLASS, pendingProps } from "@core/shared-ui";
import { blockFormSeed, type CalendarEvent } from "./calendar-helpers";
import { useGuardedSubmit } from "~/hooks/useGuardedSubmit";
import { m } from "~/paraglide/messages";

export interface CalendarMember {
  id: string;
  name: string;
  email: string;
  role: string;
  /** Google calendar-sync freshness, surfaced on the Team chips. */
  calendarConnected?: boolean;
  calendarLastSyncAt?: number | null;
}

interface BlockActionData {
  ok: boolean;
  intent?: string;
  message?: string | null;
}

interface BlockTimeDrawerProps {
  open: boolean;
  block: CalendarEvent | null;
  dateSeed: string | null;
  currentUserId: string;
  members: CalendarMember[];
  canManageTeam: boolean;
  onClose: () => void;
}

function eventValue(event: CalendarEvent | null, key: string): string | undefined {
  const value = event?.extendedProps?.[key];
  return typeof value === "string" ? value : undefined;
}

export function BlockTimeDrawer({
  open,
  block,
  dateSeed,
  currentUserId,
  members,
  canManageTeam,
  onClose,
}: BlockTimeDrawerProps) {
  // #106 - creating, updating or deleting a time block changes what the
  // public booking page will offer. Both controls are already
  // `pending`.
  const { fetcher, submit, busy: submitting } = useGuardedSubmit<BlockActionData>();
  const titleRef = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState("");
  const [date, setDate] = useState("");
  const [startTime, setStartTime] = useState("09:00");
  const [endTime, setEndTime] = useState("10:00");
  const [allDay, setAllDay] = useState(false);
  const [notes, setNotes] = useState("");
  const [userId, setUserId] = useState(currentUserId);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // Before saving, ask which booked inspections the block would cover. The server never requires the
  // answer; this is the person's chance to decide. A lookup that cannot be answered does not stop the save.
  const conflictsFetcher = useFetcher<BlockConflictsPayload>();
  const locale = useDisplayLocale();
  const [checking, setChecking] = useState(false);
  const [covered, setCovered] = useState<BlockConflict[] | null>(null);
  const checkInFlight = useRef(false);
  const lastAnswer = useRef<unknown>(null);

  useEffect(() => {
    if (!open) return;
    // Populate from the block's effective-tz civil fields (never the UTC instant).
    const seed = blockFormSeed(block ?? null, dateSeed ?? null);
    setTitle(block?.title ?? "");
    setDate(seed.date);
    setStartTime(seed.startTime);
    setEndTime(seed.endTime);
    setAllDay(seed.allDay);
    setNotes(eventValue(block, "notes") ?? "");
    setUserId(eventValue(block, "userId") ?? currentUserId);
    setConfirmDelete(false);
    setCovered(null);
  }, [block, currentUserId, dateSeed, open]);

  useFetcherResult(fetcher, (d) => {
    if (d.ok) onClose();
  });

  const error = fetcher.data?.ok === false ? fetcher.data.message : null;

  useEffect(() => {
    if (!checking || conflictsFetcher.state !== "idle" || conflictsFetcher.data === lastAnswer.current) return;
    lastAnswer.current = conflictsFetcher.data;
    checkInFlight.current = false;
    setChecking(false);
    const found = conflictsFetcher.data?.conflicts ?? [];
    if (found.length > 0) setCovered(found);
    else saveBlock();
    // saveBlock reads the form state of the render this answer arrived in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checking, conflictsFetcher.state, conflictsFetcher.data]);

  function submitBlock(event: React.FormEvent) {
    event.preventDefault();
    if (checkInFlight.current) return;
    checkInFlight.current = true;
    lastAnswer.current = conflictsFetcher.data;
    setChecking(true);
    const query = new URLSearchParams({ date, userId, allDay: String(allDay) });
    if (!allDay) { query.set("startTime", startTime); query.set("endTime", endTime); }
    conflictsFetcher.load(`/resources/block-conflicts?${query.toString()}`);
  }

  function saveBlock() {
    submit(
      {
        intent: block ? "block-update" : "block-create",
        ...(block ? { id: block.id } : {}),
        title,
        date,
        allDay: String(allDay),
        startTime: allDay ? "" : startTime,
        endTime: allDay ? "" : endTime,
        notes,
        userId,
      },
      { method: "post" },
    );
  }

  function deleteBlock() {
    if (!block) return;
    submit(
      { intent: "block-delete", id: block.id },
      { method: "post" },
    );
  }

  return (
    <>
      <Drawer
        open={open}
        onClose={onClose}
        title={block ? m.calendar_block_edit_heading() : m.calendar_block_time()}
        initialFocusRef={titleRef}
        footer={
          <>
            {block && (
              <button
                type="button"
                {...pendingProps(submitting, () => setConfirmDelete(true))}
                className={`mr-auto h-9 px-3 rounded-md border border-ih-bad text-[13px] font-bold text-ih-bad-fg hover:bg-ih-bad-bg ${PENDING_CLASS}`}
              >
                {m.common_delete()}
              </button>
            )}
            {/* #500 — tapping an empty day opens this drawer, not the wizard.
                The day just tapped is the booking the inspector was looking
                at, so offer it here with that date already seeded. */}
            {!block && (
              <Link
                to={`/inspections/new?date=${date}`}
                className="mr-auto h-9 px-3 rounded-md border border-ih-border text-[13px] font-medium text-ih-fg-3 hover:bg-ih-bg-muted inline-flex items-center"
              >
                {m.new_inspection_title()}
              </Link>
            )}
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-3 rounded-md border border-ih-border text-[13px] font-medium text-ih-fg-3 hover:bg-ih-bg-muted"
            >
              {m.common_cancel()}
            </button>
            <button
              type="submit"
              form="block-time-form"
              {...pendingProps(submitting || checking, undefined)}
              className={`h-9 px-4 rounded-md bg-ih-primary text-[13px] font-bold text-ih-fg-inverse hover:bg-ih-primary-600 ${PENDING_CLASS}`}
            >
              {submitting ? m.calendar_block_saving() : block ? m.calendar_block_save_changes() : m.calendar_block_time()}
            </button>
          </>
        }
      >
        <form id="block-time-form" onSubmit={submitBlock} className="space-y-4">
          <label className="block">
            <span className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-ih-fg-3">{m.calendar_block_field_title()}</span>
            <input
              ref={titleRef}
              required
              maxLength={200}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder={m.calendar_block_title_placeholder()}
              className="w-full rounded-md border border-ih-border bg-ih-bg-card px-3 py-2 text-[16px] text-ih-fg-1"
            />
          </label>

          {canManageTeam && members.length > 0 && (
            <label className="block">
              <span className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-ih-fg-3">{m.calendar_block_field_inspector()}</span>
              <select
                value={userId}
                onChange={(event) => setUserId(event.target.value)}
                className="w-full rounded-md border border-ih-border bg-ih-bg-card px-3 py-2 text-[16px] text-ih-fg-1"
              >
                {members.map((member) => (
                  <option key={member.id} value={member.id}>{member.name}</option>
                ))}
              </select>
            </label>
          )}

          <label className="block">
            <span className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-ih-fg-3">{m.calendar_block_field_date()}</span>
            {/* IA-88 ⑥ — see FiltersDrawer: the native picker reads `lang` off
                the control, not off `<html>`. */}
            <input
              type="date"
              lang="en"
              required
              value={date}
              onChange={(event) => setDate(event.target.value)}
              className="w-full rounded-md border border-ih-border bg-ih-bg-card px-3 py-2 text-[16px] text-ih-fg-1"
            />
          </label>

          <label className="flex items-center gap-2 text-[13px] font-medium text-ih-fg-2">
            <input type="checkbox" checked={allDay} onChange={(event) => setAllDay(event.target.checked)} />
            {m.calendar_all_day()}
          </label>

          {!allDay && (
            <div className="grid grid-cols-2 gap-3">
              <label>
                <span className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-ih-fg-3">{m.calendar_block_field_starts()}</span>
                <input
                  type="time"
                  required
                  value={startTime}
                  onChange={(event) => setStartTime(event.target.value)}
                  className="w-full rounded-md border border-ih-border bg-ih-bg-card px-3 py-2 text-[16px] text-ih-fg-1"
                />
              </label>
              <label>
                <span className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-ih-fg-3">{m.calendar_block_field_ends()}</span>
                <input
                  type="time"
                  required
                  value={endTime}
                  onChange={(event) => setEndTime(event.target.value)}
                  className="w-full rounded-md border border-ih-border bg-ih-bg-card px-3 py-2 text-[16px] text-ih-fg-1"
                />
              </label>
            </div>
          )}

          <label className="block">
            <span className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-ih-fg-3">{m.calendar_block_field_notes()}</span>
            <textarea
              rows={4}
              maxLength={2000}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              className="w-full rounded-md border border-ih-border bg-ih-bg-card px-3 py-2 text-[16px] text-ih-fg-1"
            />
          </label>
          {error && <p className="text-[12px] font-medium text-ih-bad-fg">{error}</p>}
        </form>
      </Drawer>

      <ConfirmDialog
        open={covered !== null}
        title={m.calendar_block_conflict_title()}
        message={(covered?.length ?? 0) === 1
          ? m.calendar_block_conflict_body_one({ count: 1 })
          : m.calendar_block_conflict_body_other({ count: covered?.length ?? 0 })}
        confirmLabel={m.calendar_block_conflict_keep()}
        cancelLabel={m.calendar_block_conflict_back()}
        busy={submitting}
        onConfirm={() => { setCovered(null); saveBlock(); }}
        onCancel={() => setCovered(null)}
      >
        <ul className="mt-3 space-y-1 text-[13px]">
          {(covered ?? []).map((c) => (
            <li key={c.id}>
              <Link to={`/inspections/${c.id}`} className="font-semibold text-ih-primary-text hover:underline">
                {c.startTime && c.endTime
                  ? m.calendar_block_conflict_item({ date: formatDate(c.date, { locale, timeZone: "UTC" }), start: c.startTime, end: c.endTime })
                  : m.calendar_block_conflict_item_untimed({ date: formatDate(c.date, { locale, timeZone: "UTC" }) })}
              </Link>
            </li>
          ))}
        </ul>
      </ConfirmDialog>

      <Modal
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={m.calendar_block_delete_confirm_title()}
        size="sm"
        footer={
          <>
            <button
              type="button"
              onClick={() => setConfirmDelete(false)}
              className="h-9 px-3 rounded-md border border-ih-border text-[13px] font-medium text-ih-fg-3"
            >
              {m.calendar_block_delete_keep()}
            </button>
            <button
              type="button"
              {...pendingProps(submitting, deleteBlock)}
              className={`h-9 px-3 rounded-md bg-ih-bad text-[13px] font-bold text-white ${PENDING_CLASS}`}
            >
              {m.common_delete()}
            </button>
          </>
        }
      >
        <p className="text-[13px] text-ih-fg-3">{m.calendar_block_delete_confirm_body()}</p>
      </Modal>
    </>
  );
}
