/**
 * The closed vocabulary of audit actions.
 *
 * It lives apart from the writer (`audit.ts`) because it is a different kind of
 * thing: the writer is a handful of functions that rarely change, and this is a
 * list that grows every time the product learns to record something new. Kept
 * together they made one file whose size was governed entirely by the list.
 *
 * Re-exported from `audit.ts`, so every existing importer keeps its import.
 *
 * ⚠️ A member here needs an entry in `audit-registry.ts` — the registry is typed
 * `Record<AuditAction, AuditActionDef>`, so adding a name without one does not
 * compile, and `scripts/check-audit-registry.mjs` walks the other direction.
 */
export type AuditAction =
    // A manual date override removed from an inspector's availability. Records the date,
    // whether it blocked the day or added hours, and whose it was; never a name or address.
    | 'availability.override.delete'
    // A user disconnected their calendar. Records the provider ('all' when none was named) and how
    // many connections, imported busy blocks, read-calendar choices and event links were removed.
    | 'calendar.disconnect'
    | 'inspection.create'
    // A new inspection started from the findings of an earlier one. Records ids, the scope and counts only,
    // never note text, file names or an address.
    | 'inspection.copy_report'
    | 'inspection.delete'
    // A deleted inspection brought back from the recycle bin. Records the address, like the delete.
    | 'inspection.restore'
    | 'inspection.status_change'
    | 'inspection.complete'
    // The report actually shipped. Declared in this vocabulary from the start
    // and emitted by nothing, which left the delivery funnel unobservable: the
    // publish path writes `inspections.report_status` and `reports.published_at`,
    // and neither of those says WHO published, WHEN a publish was attempted, or
    // whether anyone was told. Without this row the only answerable question is
    // "is it published now", never "did publishing ever happen here".
    // `POST /{id}/publish` is the sole caller of `publishInspection`, so one
    // emitter on that route is the whole coverage.
    | 'inspection.published'
    | 'inspection.send_pdf'
    // The order-wide report gate released for one inspection, and put back.
    // Audited because an unlock hands a client a report the tenant's own rules
    // said to hold, and the reason for that is worth keeping.
    | 'inspection.report_unlocked'
    | 'inspection.report_relocked'
    // A published report reopened for editing (clients keep the last published version), and a
    // report withdrawn from clients. Both change who can see or edit client-facing content.
    | 'inspection.report_created'
    | 'inspection.report_reopened'
    | 'inspection.report_retracted'
    // The courtesy translation of one report, replaced or taken down. Audited
    // because regenerating spends money on a workspace's behalf and removing
    // takes something away from a client who was already sent it — and because
    // the row is the only record that either happened: neither action cuts a
    // report version, since neither changes an English byte.
    | 'inspection.report_translation_regenerated'
    | 'inspection.report_translation_removed'
    | 'inspection.send_sms'
    | 'inspection.rescheduled'
    | 'inspection.bulk_assign'
    // An office user edited order fields (address, price, requirements, ...). Names the
    // fields that changed and never their values.
    | 'inspection.order_updated'
    | 'inspection.bulk_status'
    | 'inspection.template_upgraded'
    // The inspector's drawn signature stored on a report. Audited with the actor
    // only: the image is evidence, not log content, and never enters the row.
    | 'inspection.inspector_signature.update'
    | 'inspection.results_batch_patched'
    | 'inspection.sync_conflict_resolved'
    // An offline client's Yjs update applied to the live results document. Audited
    // because it can change many findings at once and is the one write that
    // arrives from a device rather than from a person at the editor; the
    // snapshot it forces is what makes it undoable.
    | 'inspection.collab.import'
    | 'inspection.share_agent'
    | 'inspection.property_facts.update'
    | 'inspection.pca_narrative.update'
    // The inspector's report-level narrative on `reports`. Distinct from
    // `pca_narrative` above, which is the commercial PCA block set on
    // `inspections` — two different fields on two different tables.
    | 'inspection.report_narrative.update'
    | 'inspection.media.attach'
    | 'inspection.media.video.finalize'
    | 'inspection.media.video.delete'
    | 'template.create'
    | 'template.update'
    | 'template.delete'
    | 'template.marketplace.updated'
    | 'library.marketplace.updated'
    | 'user.invite'
    | 'user.join'
    | 'user.password_change'
    // Step-up re-authentication for a sensitive action. Payloads carry the action name and an enumerated reason or method only; never a password, code, token or address.
    | 'auth.step_up_granted'
    | 'auth.step_up_denied'
    | 'auth.step_up_code_sent'
    // A member taken off the team. Carries how many of their open inspections
    // were handed to someone else or left unassigned, so the record answers
    // "where did their work go".
    | 'user.removed'
    // A member's role or permission switches changed from the Team page or API.
    | 'user.update'
    // A manager tried to give a role or permission they do not hold themselves
    // (or to change their own permissions) and was refused. Nothing was written;
    // this row is the only trace of the attempt.
    | 'user.grant_refused'
    // An owner clearing ANOTHER member's second factor. Its own action rather
    // than a generic update, because it is the only one that lowers somebody
    // else's authentication requirement and it leaves no other trace: the
    // member's row afterwards is indistinguishable from one that never
    // enrolled, so the audit row is the whole record that it happened.
    | 'user.two_factor_reset'
    | 'agreement.create'
    | 'agreement.send'
    | 'agreement.remind'
    | 'agreement.sent'
    | 'agreement.viewed'
    | 'agreement.declined'
    | 'agreement.inspector_signed'
    // The tenant retired its e-signature key and minted a replacement. Nothing
    // already signed changes, but WHICH key covers which stretch of a company's
    // evidence is exactly the question a later reader will have, and only this
    // row answers it.
    | 'signing_key.rotate'
    | 'recommendation.created'
    | 'recommendation.updated'
    | 'recommendation.deleted'
    | 'contractor_type.created'
    | 'contractor_type.updated'
    | 'contractor_type.deleted'
    | 'credential.created'
    | 'credential.updated'
    | 'credential.deleted'
    | 'credential.image_uploaded'
    | 'defect_category.created'
    | 'defect_category.updated'
    | 'defect_category.deleted'
    | 'rating_system.created'
    | 'rating_system.updated'
    | 'rating_system.cloned'
    | 'rating_system.deleted'
    | 'rating_system.backfilled'
    | 'rating_system.bulk_applied'
    | 'data.export'
    | 'data.import'
    | 'data.import.preview'
    | 'data.import.apply'
    | 'data.import.revert'
    // Import runs. Ten, not one: a run is a sequence of separate decisions by
    // separate people, and a trail that recorded them all as 'data.import'
    // could not answer the question it exists for — who chose this. The last
    // THREE are OURS; the rest are the operator's.
    //
    // ⚠️ "OURS" now means something it did not when this list was written. Until
    // the actor column existed, only the event NAME was ours — the actor those
    // rows recorded was the customer's own administrator, because a support
    // session was signed in as one. `actor_kind` is what makes the sentence true.
    | 'migration.staged'
    | 'migration.assistance_requested'
    | 'migration.remapped'
    | 'migration.row_repaired'
    | 'migration.applied'
    | 'migration.reverted'
    | 'migration.abandoned'
    | 'migration.delivered'
    | 'migration.declined'
    | 'migration.acknowledged'
    // A person at the deployment operator opened the file a workspace uploaded.
    // The only one of these written by a route that REFUSES to answer unless the
    // row lands, because a served download with no row is the state it exists to
    // prevent.
    | 'migration.source_downloaded'
    | 'data.delete'
    | 'audit.view'
    | 'comment.created'
    | 'comment.updated'
    | 'comment.deleted'
    | 'config.integration.update'
    // Which source (Built-in or the company's own account) a service runs on. Carries the choice only, never a key.
    | 'config.integration_source.update'
    | 'config.secrets.update'
    | 'config.attention_thresholds.update'
    | 'config.dashboard_columns.update'
    | 'config.tenant_config.patch'
    // The ZIP territories that decide who is even OFFERED a booking. Audited
    // because clearing a list silently widens one inspector's reach and
    // narrowing one can make a workspace look closed in a whole postcode.
    | 'config.service_areas.replace'
    | 'tag.created'
    | 'tag.updated'
    | 'tag.deleted'
    | 'tag.linked'
    | 'tag.unlinked'
    | 'inspection.property_facts.autofill'
    | 'inspection.template_snapshot.update'
    | 'inspection.rating_system.switch'
    | 'admin.migrate_finding_keys'
    | 'sms.consent.attest'
    | 'sms.test_send'
    | 'sms.compliance.provision'
    | 'sms.compliance.resubmit'
    | 'mcp.grant.created'
    | 'native.grant.created'
    // An offline package imported by a member other than (or the same as) the one who
    // exported it. One entry per import: the package's contents change many
    // records at once, and `exportedBy` here is the exporter's claim, not authority.
    | 'native.offline_import'
    | 'mcp.grant.revoked'
    // Commercial PCA Phase M — ASTM compliance artifacts (dual sign-off / PSQ / doc-review).
    | 'inspection.compliance.signoff'
    | 'inspection.compliance.signoff_removed'
    | 'inspection.compliance.doc_review_seeded'
    | 'inspection.compliance.doc_review_updated'
    | 'inspection.compliance.psq_updated'
    | 'inspection.compliance.psq_status_changed'
    // Agent unified link (Spec 3, Task 2) — single-use magic-login code issue.
    | 'agent.magic_login.issued'
    // Written by fulfill-booking.ts through the slug writer, which until now
    // typed `action` as string — this entry and that type closed together.
    | 'booking.routing.applied'
    // IA-36 ④ — report-delivery credential lifecycle. Rotation destroys the old
    // secret in place (the (inspection, recipient) unique index leaves no dead
    // row behind), so these events are the ONLY durable answer to "the customer
    // says their old link still opens / stopped opening — what happened?".
    // Metadata carries the previous token's HASH; the plaintext is never logged.
    | 'portal_access.rotated'
    | 'portal_access.revoked'
    // A company's own permission template (a "custom role") saved, changed or
    // archived. Applying one is recorded on the invite or member update that used
    // it, not here. Metadata carries the template's name and base role.
    | 'permission_template.create'
    | 'permission_template.update'
    | 'permission_template.archive'
    // Two-layer role model — a role profile's capability overrides changed.
    // Metadata carries the RESOLVED before/after sets, so "who widened this,
    // and when" is answerable without replaying kind baselines by hand.
    | 'role_profile.capabilities_updated'
    // A contact was pointed at an existing QuickBooks customer by hand, and the
    // reverse. Audited because the pointer decides which customer's books later
    // invoices land in. Metadata carries ids only, never a token or a name.
    | 'qbo.customer.linked'
    | 'qbo.customer.unlinked';
