/**
 * #505 — the Send report double-notify warning: which ticked people the
 * automation already reached (or queued) for THIS version.
 */
import { describe, it, expect } from "vitest";
import { automationWarningsForSelected } from "./automation-delivery-warning";
import type { DeliveryRow } from "./communication-view";
import type { PersonRow } from "~/components/inspection/PeopleEditor";

function row(overrides: Partial<DeliveryRow>): DeliveryRow {
    return {
        id: "d1",
        channel: "email",
        recipient: "alice@example.com",
        recipientContactId: "c1",
        roleKey: "client",
        roleLabel: "Client",
        status: "sent",
        reasonCode: null,
        source: "automation",
        automationId: "auto-1",
        automationName: "Report published",
        noticeId: "n1",
        sendAt: 1_700_000_000_000,
        deliveredAt: 1_700_000_000_000,
        ...overrides,
    };
}

function person(overrides: Partial<PersonRow>): PersonRow {
    return {
        id: "p1",
        contactId: "c1",
        roleProfileId: "rp1",
        roleKey: "client",
        roleLabel: "Client",
        kind: "client",
        name: "Alice Buyer",
        email: "alice@example.com",
        phone: null,
        agency: null,
        ...overrides,
    };
}

const PUBLISHED_AT = 1_700_000_000_000;

describe("automationWarningsForSelected", () => {
    it("warns for a ticked person the automation already emailed for this version", () => {
        expect(
            automationWarningsForSelected([row({})], [person({})], new Set(["p1"]), PUBLISHED_AT),
        ).toEqual([{ contactId: "c1", name: "Alice Buyer", state: "sent" }]);
    });

    it("warns as queued when the automation row is still pending", () => {
        expect(
            automationWarningsForSelected(
                [row({ status: "pending", deliveredAt: null })],
                [person({})],
                new Set(["p1"]),
                PUBLISHED_AT,
            ),
        ).toEqual([{ contactId: "c1", name: "Alice Buyer", state: "queued" }]);
    });

    it("prefers sent over queued when both exist for the same person", () => {
        expect(
            automationWarningsForSelected(
                [row({ status: "pending", deliveredAt: null }), row({ id: "d2", status: "sent" })],
                [person({})],
                new Set(["p1"]),
                PUBLISHED_AT,
            ),
        ).toEqual([{ contactId: "c1", name: "Alice Buyer", state: "sent" }]);
    });

    it("warns for a row enqueued just before the version stamp — the trigger fires during the publish", () => {
        expect(
            automationWarningsForSelected(
                [row({ sendAt: PUBLISHED_AT - 2_000 })],
                [person({})],
                new Set(["p1"]),
                PUBLISHED_AT,
            ),
        ).toEqual([{ contactId: "c1", name: "Alice Buyer", state: "sent" }]);
    });

    it("does not warn for a delivery from an earlier version", () => {
        expect(
            automationWarningsForSelected(
                [row({ sendAt: PUBLISHED_AT - 120_000 })],
                [person({})],
                new Set(["p1"]),
                PUBLISHED_AT,
            ),
        ).toEqual([]);
    });

    it("does not warn for a manual send — only automation can double-notify", () => {
        expect(
            automationWarningsForSelected(
                [row({ source: "manual", automationId: null, noticeId: null })],
                [person({})],
                new Set(["p1"]),
                PUBLISHED_AT,
            ),
        ).toEqual([]);
    });

    it("does not warn for a failed or skipped automation row — they never got it", () => {
        expect(
            automationWarningsForSelected(
                [row({ status: "failed" }), row({ id: "d2", status: "skipped" })],
                [person({})],
                new Set(["p1"]),
                PUBLISHED_AT,
            ),
        ).toEqual([]);
    });

    it("does not warn for an SMS row — a text is not a report delivery", () => {
        expect(
            automationWarningsForSelected(
                [row({ channel: "sms" })],
                [person({})],
                new Set(["p1"]),
                PUBLISHED_AT,
            ),
        ).toEqual([]);
    });

    it("does not warn for an unticked person", () => {
        expect(
            automationWarningsForSelected([row({})], [person({})], new Set([]), PUBLISHED_AT),
        ).toEqual([]);
    });

    it("matches by email when the row carries no contact id", () => {
        expect(
            automationWarningsForSelected(
                [row({ recipientContactId: null })],
                [person({})],
                new Set(["p1"]),
                PUBLISHED_AT,
            ),
        ).toEqual([{ contactId: "c1", name: "Alice Buyer", state: "sent" }]);
    });

    it("warns on any automation row when no publish time is known", () => {
        expect(
            automationWarningsForSelected([row({ sendAt: 1 })], [person({})], new Set(["p1"]), null),
        ).toEqual([{ contactId: "c1", name: "Alice Buyer", state: "sent" }]);
    });
});
