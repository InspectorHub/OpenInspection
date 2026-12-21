/**
 * §4 says the screen must let a reader answer two questions without help:
 * *what will you send me* and *what can I stop*. These assert the answers.
 *
 * Three surfaces render this model. The reason it is one function is that the
 * filtering — audience, recipient-facing, which channels a class can even use —
 * would otherwise be decided three times, and a class added later would appear
 * on two screens out of three with nothing to say which was right.
 */
import { describe, it, expect } from 'vitest';
import { buildScreenModel, classesFor } from '../../../server/lib/notifications/screen-model';

const noChoices = new Map<string, boolean>();

describe('notifications screen model', () => {
    it('never shows a reader something they cannot receive', () => {
        const clientIds = classesFor('client').map((c) => c.id);
        expect(clientIds).not.toContain('office-alert-new-booking');
        expect(clientIds).not.toContain('agent-new-referral');

        const staffIds = classesFor('staff').map((c) => c.id);
        expect(staffIds).toContain('office-alert-new-booking');
        expect(staffIds).not.toContain('review-request');
    });

    it('leaves the non-recipient-facing classes off every screen', () => {
        for (const a of ['client', 'agent', 'staff'] as const) {
            expect(classesFor(a).map((c) => c.id)).not.toContain('admin-test-send');
        }
    });

    it('leaves off the one class that belongs to nobody', () => {
        // A repair-request share goes to an address someone typed. There is no
        // account to show it on, which is the same fact that makes it required.
        for (const a of ['client', 'agent', 'staff'] as const) {
            expect(classesFor(a).map((c) => c.id)).not.toContain('repair-request-share');
        }
    });

    it('splits into what we always send and what you choose, with nothing in both', () => {
        const m = buildScreenModel('client', noChoices);
        const always = new Set(m.alwaysSent.map((r) => r.id));
        const choose = new Set(m.youChoose.map((r) => r.id));
        expect([...always].filter((id) => choose.has(id))).toEqual([]);
        // The reader must be able to see BOTH questions answered.
        expect(m.alwaysSent.length).toBeGreaterThan(0);
        expect(m.youChoose.length).toBeGreaterThan(0);
    });

    it('offers EVERY channel on every row, whatever the class declares today', () => {
        // A review request has no in-app form in the code right now. The screen
        // still offers the switch, because the reader's "not in-app, thanks" is
        // a true sentence today and the answer must not be lost between now and
        // whenever someone writes that form. The switch's meaningful direction
        // is OFF, and OFF always works.
        const row = buildScreenModel('client', noChoices).youChoose.find((r) => r.id === 'review-request')!;
        expect(row.channels.email).toBe('on');
        expect(row.channels.in_app).toBe('on');
        expect(row.channels.sms).toBe('on');
    });

    it('honours a choice made on a channel the class does not send on yet', () => {
        const off = buildScreenModel('client', new Map([['review-request:sms', false]]))
            .youChoose.find((r) => r.id === 'review-request')!;
        expect(off.channels.sms).toBe('off');
    });

    it('reads absence as the CLASS default, which is usually but not always on', () => {
        // agent-invoice-paid was a column that defaulted to FALSE. The default
        // moved with the data rather than being quietly dropped, so absence
        // there means off — and turning it on is what gets stored.
        const paid = buildScreenModel('agent', noChoices).youChoose.find((r) => r.id === 'agent-invoice-paid')!;
        expect(paid.channels.email).toBe('off');

        const on = buildScreenModel('agent', new Map([['agent-invoice-paid:email', true]]))
            .youChoose.find((r) => r.id === 'agent-invoice-paid')!;
        expect(on.channels.email).toBe('on');
    });

    it('reads absence as ON for everything else, and only an explicit row as off', () => {
        const on = buildScreenModel('client', noChoices).youChoose.find((r) => r.id === 'booking-confirmation')!;
        expect(on.channels.email).toBe('on');

        const off = buildScreenModel('client', new Map([['booking-confirmation:email', false]]))
            .youChoose.find((r) => r.id === 'booking-confirmation')!;
        expect(off.channels.email).toBe('off');
        // A mute is per CHANNEL — muting email must not silence the text.
        expect(off.channels.sms).toBe('on');
    });

    it('offers the push column to staff only', () => {
        expect(buildScreenModel('staff', noChoices).channels).toEqual(['email', 'sms', 'in_app', 'push']);
        expect(buildScreenModel('client', noChoices).channels).toEqual(['email', 'sms', 'in_app']);
        expect(buildScreenModel('agent', noChoices).channels).toEqual(['email', 'sms', 'in_app']);
        const row = buildScreenModel('staff', new Map([['message-received:push', false]]))
            .youChoose.find((r) => r.id === 'message-received')!;
        expect(row.channels.push).toBe('off');
        expect(row.channels.in_app).toBe('on');
    });

    it('carries a push switch on required office alerts, defaulting on', () => {
        const on = buildScreenModel('staff', noChoices).alwaysSent
            .find((r) => r.id === 'office-alert-new-booking')!;
        expect(on.push).toBe('on');
        const off = buildScreenModel('staff', new Map([['office-alert-new-booking:push', false]]))
            .alwaysSent.find((r) => r.id === 'office-alert-new-booking')!;
        expect(off.push).toBe('off');
        // A required class with no push form carries no switch to lie with.
        const password = buildScreenModel('staff', noChoices).alwaysSent
            .find((r) => r.id === 'password-reset')!;
        expect(password.push).toBeUndefined();
    });

    it('cannot be talked into switching off something required', () => {
        // Even with a mute row present. `alwaysSent` carries no state at all,
        // so there is nothing for a stale row to flip.
        const m = buildScreenModel('client', new Map([['report-ready:email', false]]));
        expect(m.alwaysSent.map((r) => r.id)).toContain('report-ready');
        expect(m.youChoose.map((r) => r.id)).not.toContain('report-ready');
    });
});
