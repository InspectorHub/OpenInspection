/**
 * Edit an existing team member's role and capabilities (IA-101).
 *
 * The Team page has always shown an "Edit" button beside every active member.
 * It had no onClick — a decoration. The only way to correct someone's role was
 * to remove them and re-invite, which throws away their history for what is
 * usually a typo at invite time.
 *
 * Reuses the invite drawer's shared pieces rather than restating them:
 * `computeOverrideDiff`, `CAP_LABELS`, and the capability toggle list all come
 * from InviteSeatDrawer, so a change to how capabilities are expressed cannot
 * apply to one drawer and miss the other.
 *
 * The differences from invite are real, not cosmetic, which is why this is a
 * separate component: there is no email field (the member exists), no seat
 * gate (no seat is being consumed), and the role list excludes `owner` —
 * transferring ownership is a distinct, riskier operation than adjusting a
 * colleague's access, and folding it in here would make it a two-click
 * accident.
 */
import { useState, useEffect, useRef, useId } from "react";
import { useFetcherResult } from "~/hooks/useFetcherResult";
import { useFetcher } from "react-router";
import { Drawer, PENDING_CLASS, pendingProps } from "@core/shared-ui";
import { getCapabilities, type CapabilitySet, type PermissionOverrides } from "../../../server/lib/auth/capabilities";
import { CAP_LABELS, CAP_GROUPS, computeOverrideDiff, isCapabilityLocked, isCapabilityBeyondActor, isCapabilityScopeLocked, offeredRoles, roleBeyondActor, toDrawerRole, type DrawerActor, type Role as EditableRole } from "./InviteSeatDrawer";
import { PermissionTemplatePicker } from "../team/PermissionTemplatePicker";
import { SaveAsTemplate } from "../team/SaveAsTemplate";
import { ScopeControl } from "../team/ScopeControl";
import { hasScopeChoice, withScope } from "../team/scope";
import { matchedTemplate, templateMatchesForm, type TemplateOption } from "../team/permission-template-ui";
import { isTemplateRole, MAX_COMPANY_TEMPLATES } from "../../../server/lib/auth/permission-templates";
import { m } from "~/paraglide/messages";

const FORM_ID = "edit-member-form";
const NO_TEMPLATES: readonly TemplateOption[] = [];

export interface EditableMember {
  id: string;
  name?: string | null;
  email: string;
  role: string;
  permissionOverrides?: Record<string, boolean> | null;
}

interface EditMemberDrawerProps {
  open: boolean;
  onClose: () => void;
  member: EditableMember | null;
  /** The signed-in person; decides which roles and switches the form offers. */
  actor: DrawerActor | null;
  /** Built-in and company permission templates to start from. Without any, the form is the plain role + switches form. */
  templates?: readonly TemplateOption[];
}

export function EditMemberDrawer({ open, onClose, member, actor, templates = NO_TEMPLATES }: EditMemberDrawerProps) {
  const scopeName = useId();
  const [role, setRole] = useState<EditableRole>("inspector");
  const [caps, setCaps] = useState<CapabilitySet>(() => getCapabilities("inspector", null));
  const [error, setError] = useState("");
  // The template the form shows ("" = none). Starts as the one the member already
  // matches; it is a starting point to copy from, never a link the member keeps.
  const [templateId, setTemplateId] = useState("");
  const chosenTemplate = templates.find((t) => t.id === templateId);
  const customized = chosenTemplate !== undefined && !templateMatchesForm(chosenTemplate, role, caps);

  const fetcher = useFetcher<{ ok: boolean; intent?: string | null; error: string | null }>();
  const submitting = fetcher.state !== "idle";
  // Synchronous latch: two submits in one frame both run before `submitting` has rendered.
  const inFlight = useRef(false);
  useEffect(() => {
    if (!submitting) inFlight.current = false;
  }, [submitting]);

  // Seed from the member every time the drawer opens. Keyed on `open` and the
  // member id — NOT on the member object, which the parent recreates on every
  // loader revalidation and would otherwise reset a half-finished edit.
  useEffect(() => {
    if (!open || !member) return;
    const seededRole: EditableRole = toDrawerRole(member.role);
    setRole(seededRole);
    setCaps(getCapabilities(seededRole, member.permissionOverrides ?? null));
    setTemplateId(matchedTemplate(seededRole, (member.permissionOverrides ?? null) as PermissionOverrides | null, templates)?.id ?? "");
    setError("");
  }, [open, member?.id]);

  // Changing the role re-seeds the toggles from the NEW role's template.
  // Carrying the old role's ticks across would silently express them as
  // overrides against a template that may already grant or deny them.
  function changeRole(next: EditableRole) {
    setRole(next);
    setCaps(getCapabilities(next, null));
  }

  function pickTemplate(id: string) {
    setTemplateId(id);
    const t = templates.find((x) => x.id === id);
    if (!t) return;
    setRole(toDrawerRole(t.baseRole));
    // Which inspections a person sees is chosen beside the template: applying one keeps the scope on screen,
    // unless the template states its own.
    const fromTemplate = getCapabilities(t.baseRole, t.overrides);
    const states = typeof t.overrides.viewAllInspections === "boolean";
    setCaps(hasScopeChoice(t.baseRole) && !states ? withScope(fromTemplate, caps.viewAllInspections) : fromTemplate);
  }

  // Only a result delivered while mounted acts: the fetcher keeps its last success after the drawer
  // closes, and `onClose` is a new function on every parent render (see useFetcherResult).
  useFetcherResult(fetcher, (d) => {
    if (!d.ok) {
      setError(d.error ?? m.modal_edit_member_error_failed());
      return;
    }
    if (d.intent === "update") onClose();
  });

  function submit(e?: React.FormEvent) {
    e?.preventDefault();
    if (submitting || inFlight.current || !member) return;
    inFlight.current = true;
    setError("");
    const diff = computeOverrideDiff(role, caps);
    const fd = new FormData();
    fd.append("intent", "update");
    fd.append("id", member.id);
    // A template the form still shows exactly is applied by id, so the edit is
    // recorded as made from it. Once edited it is plain role + switches.
    if (chosenTemplate !== undefined && !customized) {
      fd.append("templateId", chosenTemplate.id);
      // The template does not carry the scope, so the edit states what the screen shows rather than resetting it.
      if (hasScopeChoice(role)) fd.append("permissionOverrides", JSON.stringify({ viewAllInspections: caps.viewAllInspections }));
    } else {
      fd.append("role", role);
      // Always send the field, even when empty: an absent payload means "clear
      // every override" on the server, which is exactly what an all-default
      // capability set should do.
      fd.append("permissionOverrides", JSON.stringify(diff));
    }
    fetcher.submit(fd, { method: "POST", action: "/resources/team-members" });
  }

  const isOwner = member?.role === "owner";
  // What the member holds today. Keeping or removing it is never a grant, so a
  // switch the actor lacks stays usable only where the member already has it.
  const currentRole = toDrawerRole(member?.role ?? "inspector");
  const currentOverrides = member?.permissionOverrides ?? null;
  const held = getCapabilities(currentRole, currentOverrides);

  return (
    <Drawer
      open={open}
      onClose={onClose}
      title={m.modal_edit_member_title()}
      footer={
        isOwner ? undefined : (
          <>
            <button type="button" onClick={onClose} className="px-4 h-10 rounded-xl border border-ih-border text-sm font-semibold text-ih-fg-3 hover:bg-ih-bg-muted">
              {m.common_cancel()}
            </button>
            <button type="submit" form={FORM_ID} {...pendingProps(submitting)} className={`px-4 h-10 rounded-xl bg-ih-primary text-ih-fg-inverse text-sm font-semibold hover:bg-ih-primary-600 ${PENDING_CLASS}`}>
              {m.common_save()}
            </button>
          </>
        )
      }
    >
      {isOwner ? (
        // The API refuses to demote the last owner and refuses a self
        // role-change; rather than let someone fill in a form the server will
        // reject, say so up front. Ownership transfer is not a Team-page edit.
        <p className="text-sm text-ih-fg-3">{m.modal_edit_member_owner_notice()}</p>
      ) : (
        <form id={FORM_ID} onSubmit={submit} className="space-y-4">
          <p className="text-sm text-ih-fg-2">
            <span className="font-semibold text-ih-fg-1">{member?.name || member?.email}</span>
          </p>

          <PermissionTemplatePicker
            templates={templates}
            value={templateId}
            customized={customized}
            onChange={pickTemplate}
            actor={actor}
            from={isTemplateRole(member?.role) ? { role: member.role, overrides: (member.permissionOverrides ?? null) as PermissionOverrides | null } : null}
          />

          <label className="block">
            <span className="block text-[10px] font-bold uppercase tracking-widest text-ih-fg-3 mb-1">{m.modal_invite_role_label()}</span>
            <select
              className="w-full px-3 py-2 rounded-md border border-ih-border bg-ih-bg-card text-[16px] text-ih-fg-1"
              value={role}
              onChange={(e) => changeRole(e.target.value as EditableRole)}
            >
              {offeredRoles(actor).map((o) => {
                const beyond = o.value !== currentRole && roleBeyondActor(actor, o.value, { role: currentRole, overrides: currentOverrides });
                return <option key={o.value} value={o.value} disabled={beyond} title={beyond ? m.modal_invite_role_owner_only() : undefined}>{o.label()}</option>;
              })}
            </select>
          </label>

          {hasScopeChoice(role) && <ScopeControl name={scopeName} viewAll={caps.viewAllInspections} onChange={(v) => setCaps((prev) => withScope(prev, v))} />}

          <div className="border-t border-ih-border pt-3 space-y-3">
            <span className="block text-[10px] font-bold uppercase tracking-widest text-ih-fg-3">{m.modal_invite_advanced()}</span>
            {CAP_GROUPS.map((group) => (
              <div key={group.id} className="space-y-2">
                <span className="block text-[10px] font-bold uppercase tracking-widest text-ih-fg-3">{group.label()}</span>
                {group.caps.map((cap) => (
                  <label key={cap} className="flex items-center gap-2 text-sm text-ih-fg-3">
                    <input
                      type="checkbox"
                      checked={caps[cap]}
                      disabled={isCapabilityLocked(role, cap) || isCapabilityBeyondActor(actor, cap, held) || isCapabilityScopeLocked(caps, cap)}
                      title={isCapabilityLocked(role, cap) ? m.modal_invite_cap_pinned_read_only() : isCapabilityBeyondActor(actor, cap, held) ? m.modal_invite_cap_owner_only() : isCapabilityScopeLocked(caps, cap) ? m.team_scope_requires_all() : undefined}
                      onChange={(e) => setCaps((prev) => ({ ...prev, [cap]: e.target.checked }))}
                    />
                    {CAP_LABELS[cap]}
                    {!isCapabilityLocked(role, cap) && isCapabilityBeyondActor(actor, cap, held) && <span className="text-xs text-ih-fg-3">{m.modal_invite_cap_owner_only()}</span>}
                    {isCapabilityScopeLocked(caps, cap) && <span className="text-xs text-ih-fg-3">{m.team_scope_requires_all()}</span>}
                    {isCapabilityLocked(role, cap) && <span className="text-xs text-ih-fg-3">{m.modal_invite_cap_pinned_read_only()}</span>}
                  </label>
                ))}
              </div>
            ))}
          </div>

          {/* Capability overrides are read from the row on every request, so
              they bite immediately. A ROLE change cannot: the role is a JWT
              claim, so the server ends the member's sessions to make it real.
              Saying so beats having them wonder why they were logged out. */}
          <p className="text-xs text-ih-fg-3">{m.modal_edit_member_role_change_note()}</p>

          {templates.length > 0 && (
            <SaveAsTemplate role={role} overrides={computeOverrideDiff(role, caps)} savedCount={templates.filter((t) => !t.system).length} maxTemplates={MAX_COMPANY_TEMPLATES} />
          )}

          {error && <p className="text-xs text-ih-bad-fg font-semibold">{error}</p>}
        </form>
      )}
    </Drawer>
  );
}
