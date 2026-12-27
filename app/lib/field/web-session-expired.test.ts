import { describe, expect, it, vi } from "vitest";
import { onSessionExpired, reportSessionExpired, signInUrl } from "./web-session-expired";

describe("web session-expired signal", () => {
    it("notifies subscribers until they unsubscribe", () => {
        const cb = vi.fn();
        const off = onSessionExpired(cb);
        reportSessionExpired();
        expect(cb).toHaveBeenCalledTimes(1);
        off();
        reportSessionExpired();
        expect(cb).toHaveBeenCalledTimes(1);
    });

    it("builds a login address that returns to the exact editor address", () => {
        expect(signInUrl("/inspections/abc/edit?section=s1&item=i1")).toBe(
            "/login?returnTo=%2Finspections%2Fabc%2Fedit%3Fsection%3Ds1%26item%3Di1",
        );
    });
});
