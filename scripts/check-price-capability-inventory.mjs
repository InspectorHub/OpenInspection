/**
 * Price-capability inventory for the price-capability gate.
 *
 * Extracted from ./check-price-capability.mjs so both files stay under the
 * large-file ceiling: every money-shaped thing the scans may find, and why
 * it is allowed to exist — plus the retired identifiers that must not come
 * back — live here; the scans and the CLI stay in that file.
 */

/**
 * ── THE INVENTORY ───────────────────────────────────────────────────────────
 *
 * Every money-shaped thing the scans can see, and why it is allowed to exist.
 *
 *   disposition: 'allowed'      — this money is legitimately here. Either it is
 *                                 the price of the ENGAGEMENT (booking,
 *                                 invoice, payment, pay split) or it is a
 *                                 figure the buyer/agent wrote themselves.
 *   disposition: 'legacy-read'  — a key that exists only on records written
 *                                 before repair pricing was removed. Nothing
 *                                 writes it; readers tolerate it. Removing the
 *                                 readers is a separate decision about existing
 *                                 data, not about capability.
 *
 * A `reason` is mandatory. An entry without one is indistinguishable from a
 * shrug, and the reason is the whole artifact.
 */
export const INVENTORY = [
    // ── COLUMNS: the price of the engagement ────────────────────────────────
    { kind: "column", id: "event_types.default_price_cents", disposition: "allowed",
      reason: "Booking: the default fee a tenant charges for this event type." },
    { kind: "column", id: "inspection_events.price_cents", disposition: "allowed",
      reason: "Booking: the fee agreed for this booking's event type." },
    { kind: "column", id: "inspections.price_cents", disposition: "allowed",
      reason: "Booking: denormalized cache of what the client is charged for the inspection." },
    { kind: "column", id: "inspections.discount_amount_cents", disposition: "allowed",
      reason: "Booking: a discount the tenant applied to their own fee." },
    { kind: "column", id: "inspections.deposit_required_cents", disposition: "allowed",
      reason: "Booking: the deposit the tenant asks for against their own fee." },
    { kind: "column", id: "services.price_cents", disposition: "allowed",
      reason: "Service catalogue: the tenant's list price for a service they perform." },
    { kind: "column", id: "inspection_services.price_override_cents", disposition: "allowed",
      reason: "Service catalogue: per-inspection override of the tenant's own list price." },
    { kind: "column", id: "inspection_services.price_snapshot_cents", disposition: "allowed",
      reason: "Service catalogue: the list price captured when the service was added." },

    // ── COLUMNS: invoicing, payment, pay splits ─────────────────────────────
    { kind: "column", id: "invoices.amount_cents", disposition: "allowed",
      reason: "Invoicing: what the tenant billed their client for the inspection." },
    { kind: "column", id: "invoices.amount_paid_cents", disposition: "allowed",
      reason: "Invoicing: how much of that invoice has been paid." },
    { kind: "column", id: "order_payments.amount_cents", disposition: "allowed",
      reason: "Payments: one ledger row per charge or refund against an order." },
    // `inspection_requests.total_amount_cents` was inventoried here as "the
    // quoted total on an inbound request". It was dropped: written at booking,
    // read only by its own accumulator, and never authoritative for anything —
    // the price of an order is `getEffectivePriceCents()`. The entry goes with
    // the column, because a stale permit is a permit waiting for the next thing
    // to land on that name.
    { kind: "column", id: "service_pay_rules.deduction_cents", disposition: "allowed",
      reason: "Pay splits: a fixed deduction from the inspector's share of the tenant's fee." },
    { kind: "column", id: "inspection_service_pay_splits.amount_cents", disposition: "allowed",
      reason: "Pay splits: what an inspector earned on one inspection service." },

    // ── COLUMNS: money the BUYER wrote ──────────────────────────────────────
    { kind: "column", id: "repair_request_items.requested_credit_cents", disposition: "allowed",
      reason: "The buyer's (or their agent's) own negotiation figure, typed by them in the "
            + "repair request. This is the one place a repair-related amount belongs, and it "
            + "is not the product's number." },

    // ── COLUMNS: commercial PCA, reviewed on its own terms ──────────────────
    { kind: "column", id: "cost_items.unit_cost_cents", disposition: "allowed",
      reason: "Commercial property-condition assessment: the cost table IS the deliverable and "
            + "the assessor writes every figure. A separate product answering a separate "
            + "question; not the residential repair-pricing surface this inventory governs." },
    { kind: "column", id: "cost_items.lump_sum_cents", disposition: "allowed",
      reason: "Commercial property-condition assessment: as above, assessor-authored." },

    // ── FIELDS: what an inspection persists ─────────────────────────────────
    { kind: "field", id: "packages/field-ui/src/shared/results-doc.types.ts#estimateSnapshotMin", disposition: "legacy-read",
      reason: "Repair-item snapshot from before repair items carried scope only. Optional and "
            + "never written; declared so an older finding still parses." },
    { kind: "field", id: "packages/field-ui/src/shared/results-doc.types.ts#estimateSnapshotMax", disposition: "legacy-read",
      reason: "Upper bound of the same retired repair-item snapshot range; same terms as the min." },
    // The four keys that used to sit here — `estimateLow` / `estimateHigh` on a
    // canned defect state and `estimateMin` / `estimateMax` on a result entry —
    // are GONE from the shape, not merely unwritten. They had no UI but were
    // still reachable by hand, and `projectResults` now drops them on the way
    // to D1 (there is no request boundary on the collab transport to refuse at).
    // The same is true of the template item's `defaultEstimateMin` /
    // `defaultEstimateMax` and an item attribute's `estimateMin` /
    // `estimateMax`: those had a request boundary, and it now REJECTS them —
    // `template.schema.ts` is `.strict()` and is scanned below.
    { kind: "field", id: "server/lib/validations/recommendation.schema.ts#estimateSnapshotMin", disposition: "legacy-read",
      reason: "Response shape of the aggregate repair-items read; mirrors the persisted key." },
    { kind: "field", id: "server/lib/validations/recommendation.schema.ts#estimateSnapshotMax", disposition: "legacy-read",
      reason: "Upper bound of the same aggregate response range; same terms as the min." },
    { kind: "field", id: "server/lib/validations/recommendation.schema.ts#estimateMinSum", disposition: "legacy-read",
      reason: "Sum of the legacy snapshots above. Zero on every finding written since repair "
            + "items became scope-only." },
    { kind: "field", id: "server/lib/validations/recommendation.schema.ts#estimateMaxSum", disposition: "legacy-read",
      reason: "Sum of the legacy upper bounds; zero for the same reason as the min sum." },
    { kind: "field", id: "server/lib/report-repair-items.ts#estimateMin", disposition: "legacy-read",
      reason: "Report projection of the legacy snapshot, in dollars. Emitted as null unless the "
            + "finding predates the change." },
    { kind: "field", id: "server/lib/report-repair-items.ts#estimateMax", disposition: "legacy-read",
      reason: "Upper bound of the same report projection; null on every post-change finding." },

    // ── CONTROLS: every screen with a money input ───────────────────────────
    { kind: "control", id: "packages/field-ui/src/components/editor/CostItemRow.tsx", disposition: "allowed",
      reason: "Commercial PCA cost table — assessor-authored, reviewed on its own terms. The MoneyInput render site moved here from CostItemsPanel.tsx in the file-size split; the panel still owns the rows." },
    { kind: "control", id: "app/components/inspector-portal/InvoiceCard.tsx", disposition: "allowed",
      reason: "Invoicing: what the tenant bills their client." },
    { kind: "control", id: "app/components/inspector-portal/ServicesCard.tsx", disposition: "allowed",
      reason: "Service catalogue pricing on an inspection." },
    { kind: "control", id: "app/components/invoices/NewInvoiceModal.tsx", disposition: "allowed",
      reason: "Invoicing: creating an invoice for the engagement." },
    { kind: "control", id: "app/components/new-inspection/ServicesStep.tsx", disposition: "allowed",
      reason: "Booking: the fee for the inspection being scheduled." },
    { kind: "control", id: "app/components/portal/sections/repair/RepairDefectRow.tsx", disposition: "allowed",
      reason: "The buyer's own credit request. This is the buyer typing their own number, which "
            + "is the only repair-related figure the product accepts. Since #275 the input is "
            + "REVEALED BY the `fund` action tag rather than always shown — a narrowing of when "
            + "it is offered, not a change to who authors it, so it stays allowed. Still no "
            + "prefill, no suggested figure and no report estimate anywhere near it." },
    { kind: "control", id: "app/components/settings/CollectPaymentPanel.tsx", disposition: "allowed",
      reason: "Booking policy: the deposit percentage or fixed amount against the tenant's own fee." },
    { kind: "control", id: "app/components/settings/services/DepositWidget.tsx", disposition: "allowed",
      reason: "Booking policy: deposit amount against the tenant's own fee." },
    { kind: "control", id: "app/components/settings/CancellationFeeRow.tsx", disposition: "allowed",
      reason: "Cancellation policy: a late-cancellation or no-show fee against the tenant's own "
            + "fee, published in advance and enforceable only through their agreement clause. Not "
            + "a repair cost and not a negotiation amount — the same category as the deposit." },
    { kind: "control", id: "app/components/settings/services/ServiceFields.tsx", disposition: "allowed",
      reason: "Service catalogue: the tenant's list price." },
    { kind: "control", id: "app/components/settings/EventTypeFields.tsx", disposition: "allowed",
      reason: "Booking: default fee per event type." },
    { kind: "control", id: "packages/field-ui/src/components/MoneyInput.test.tsx", disposition: "allowed",
      reason: "The control's own test." },
];

/**
 * Identifiers that were removed on purpose and must not reappear anywhere in
 * the source. Each line is a capability decision, not a naming preference.
 */
export const RETIRED = [
    { id: "estimateMinCents",
      reason: "Repair estimate on a canned comment / repair item. A library entry reused across "
            + "every property cannot know any property's repair cost, and the figure reached the "
            + "report as the inspection company's own. The columns are dropped; do not re-add "
            + "the field under this or any other name." },
    { id: "estimateMaxCents",
      reason: "Upper bound of the same retired canned-comment estimate range; removed on the "
            + "same terms and must not return." },
    { id: "estimate_min_cents",
      reason: "The dropped column behind estimateMinCents." },
    { id: "estimate_max_cents",
      reason: "The dropped column behind estimateMaxCents." },
];
