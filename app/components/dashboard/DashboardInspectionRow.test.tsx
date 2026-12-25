// @vitest-environment happy-dom
/**
 * The price on a dashboard row is integer CENTS and must be formatted as money.
 *
 * It used to be interpolated raw — `${insp.price}` — which is a units bug that
 * hid behind a data bug for as long as both existed. The row only ever received
 * `inspections.price_cents`, the denormalized cache, and that column reads 0 on
 * real data; "$0" looks identical whether you believe it is dollars or cents.
 * Resolving the real price server-side (IA-131) is what turned a $450 job into
 * "$45000" on screen.
 *
 * So this asserts the scale, not merely that something renders.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, act, fireEvent, cleanup } from "@testing-library/react";
import { createRoutesStub } from "react-router";

import { m } from "~/paraglide/messages";
import { DashboardInspectionRow } from "~/components/dashboard/DashboardInspectionRow";
import type { Inspection } from "~/lib/dashboard-schema";

vi.mock("~/hooks/useSessionContext", () => ({
  useDisplayLocale: () => "en-US",
  useDisplayCurrency: () => "USD",
  useDisplayTimeZone: () => "UTC",
  // #270 — the row renders an inspection date, whose SHAPE is the tenant's.
  useTenantFormatPrefs: () => ({ dateFormat: "us", timeFormat: "12h" }),
}));

const INSPECTION = {
  id: "i-1",
  propertyAddress: "742 Evergreen Terrace",
  address: "742 Evergreen Terrace",
  clientName: "Homer Simpson",
  date: "2026-07-23",
  status: "requested",
  reportStatus: null,
  price: 45_000,
  defectStats: { safety: 0, recommendation: 0, maintenance: 0 },
} as unknown as Inspection;

function renderRow(
  price: number | null,
  status = "requested",
  access: { canChangeStatus?: boolean; canOpenEditor?: boolean; orderStatusesOnly?: boolean; canRestore?: boolean } = {},
) {
  const Stub = createRoutesStub([
    {
      path: "/",
      Component: () => (
        <DashboardInspectionRow
          insp={{ ...INSPECTION, price, status } as Inspection}
          tenantSlug={null}
          selectedIds={new Set<string>()}
          isColumnVisible={() => true}
          toggleSelect={() => {}}
          transitionStatus={() => {}}
          timeZone="UTC"
          {...access}
        />
      ),
    },
  ]);
  return render(<Stub initialEntries={["/"]} />);
}

describe("DashboardInspectionRow — price scale", () => {
  it("renders 45000 cents as $450, not $45000", async () => {
    const { findByText, queryByText } = renderRow(45_000);
    expect(await findByText("$450")).toBeTruthy();
    expect(queryByText("$45000")).toBeNull();
  });

  it("keeps cents when the amount actually has them", async () => {
    const { findByText } = renderRow(45_050);
    expect(await findByText("$450.50")).toBeTruthy();
  });

  it("still renders a genuine zero", async () => {
    // A $0 price somebody set (a zero-value invoice) is a real state — it
    // must not disappear or read as unknown.
    const { findByText } = renderRow(0);
    expect(await findByText("$0")).toBeTruthy();
  });

  it("renders no price at all when the job is not priced yet", async () => {
    // Null is the server's "no invoice, no services, nothing cached" — the
    // row must not invent a $0 for it.
    const { findByText, queryByText } = renderRow(null);
    expect(await findByText("742 Evergreen Terrace")).toBeTruthy();
    expect(queryByText("$0")).toBeNull();
    // No amount of any kind: an invented $450 would pass the $0 check above.
    expect(queryByText(/\$\d/)).toBeNull();
  });

  it("aligns the checkbox with the first line and lets the address truncate", async () => {
    const { container, findByText } = renderRow(45_000);
    const address = await findByText("742 Evergreen Terrace");
    // The address block must be able to shrink inside the row, or its
    // truncate never engages and a long address pushes the row wide.
    expect(address.parentElement?.className).toContain("flex-1");
    expect(address.parentElement?.className).toContain("min-w-0");
    expect(address.getAttribute("title")).toBe("742 Evergreen Terrace");
    const checkbox = container.querySelector('input[type="checkbox"]');
    expect(checkbox?.parentElement?.className).toContain("items-start");
    expect(checkbox?.className).toContain("mt-1");
  });
});

/**
 * #78 — the row's status dropdown is a PATCH, and a PATCH cannot cancel.
 *
 * The fee, the refund and the recorded reason live only in
 * `POST /:id/cancel`, so "Cancelled" sitting in this list was a second door
 * into the same room that skipped the till. It is gone.
 *
 * #81 — AND THE DROPDOWN NO LONGER REACHES THE WAY BACK EITHER. Leaving
 * `cancelled` was a plain status write from here, which made this hover-only
 * control the product's only recovery — while the mis-click happens on the
 * hub's Lifecycle card, a page away. `POST /:id/uncancel` is the one door now
 * (it also restores the calendar entry, which this PATCH did and the bulk door
 * did not), the API refuses this write, and the row offers a Restore control
 * instead of four options the server would reject.
 */
function statusSelect(container: HTMLElement) {
  const select = container.querySelector("select");
  if (!select) throw new Error("no status select rendered");
  return {
    disabled: select.disabled,
    options: Array.from(select.options).map((o) => ({ value: o.value, disabled: o.disabled })),
  };
}

const restoreButton = (container: HTMLElement) =>
  Array.from(container.querySelectorAll("button")).find(
    (b) => b.textContent?.includes("Restore"),
  );

describe("DashboardInspectionRow — the status dropdown cannot cancel", () => {
  it("offers no Cancelled option on a live inspection", () => {
    const { container } = renderRow(0, "scheduled");
    expect(statusSelect(container).options.map((o) => o.value)).toEqual([
      "requested", "scheduled", "confirmed", "completed",
    ]);
  });

  it("offers no selectable status at all on a cancelled row", () => {
    // Every one of those four is a write the API now answers 400
    // USE_UNCANCEL_ENDPOINT. Offering a door the server has closed is the
    // exact failure #78 removed in the other direction.
    const select = statusSelect(renderRow(0, "cancelled").container);
    expect(select.disabled).toBe(true);
    expect(select.options.map((o) => o.value)).toEqual(["cancelled"]);
  });

  it("still says Cancelled rather than falling back to the first option", () => {
    // Without a matching option the browser renders "Requested" over a
    // cancelled inspection.
    const { container } = renderRow(0, "cancelled");
    expect(container.querySelector("select")?.value).toBe("cancelled");
  });
});

describe("DashboardInspectionRow — recovery is a control, not a status pick", () => {
  it("offers Restore on a cancelled row", () => {
    expect(restoreButton(renderRow(0, "cancelled").container)).toBeTruthy();
  });

  it("POSITIVE CONTROL — a live inspection is offered no recovery", () => {
    // Nothing to recover from, and a Restore button beside a scheduled job
    // would read as a claim that something went wrong with it.
    for (const status of ["requested", "scheduled", "confirmed", "completed"]) {
      expect(restoreButton(renderRow(0, status).container)).toBeUndefined();
    }
  });

  it("keeps the control out of the hover-only group", () => {
    // Load-bearing twice: the confirmation Modal renders INLINE, so an
    // ancestor at opacity-0 would both hide it and become the containing
    // block its `fixed inset-0` backdrop resolves against. And a hover-only
    // affordance is what made the old recovery undiscoverable.
    const { container } = renderRow(0, "cancelled");
    const button = restoreButton(container);
    expect(button?.closest(".opacity-0")).toBeNull();
  });
});

/**
 * An office user (staff) reschedules and reassigns; the server answers 403 to
 * any status write and the editor is where report content is written. The row
 * must not offer either, while an inspector (the defaults) still gets both.
 */
describe("DashboardInspectionRow - controls an office user is not offered", () => {
  const editorLink = (container: HTMLElement) =>
    container.querySelector('a[href="/inspections/i-1/edit"]');

  it("renders no status dropdown when the viewer cannot change status", () => {
    const { container } = renderRow(0, "scheduled", { canChangeStatus: false });
    expect(container.querySelector("select")).toBeNull();
  });

  it("POSITIVE CONTROL - the default viewer (an inspector) still gets the dropdown", () => {
    const { container } = renderRow(0, "scheduled");
    expect(container.querySelector("select")).not.toBeNull();
  });

  it("still shows the status as a pill when the dropdown is withheld", () => {
    const { getByText } = renderRow(0, "scheduled", { canChangeStatus: false });
    expect(getByText("scheduled")).toBeTruthy();
  });

  it("renders no editor link when the viewer cannot write report content", () => {
    expect(editorLink(renderRow(0, "scheduled", { canOpenEditor: false }).container)).toBeNull();
  });

  it("POSITIVE CONTROL - the default viewer still gets the editor link", () => {
    expect(editorLink(renderRow(0, "scheduled").container)).not.toBeNull();
  });

  it("a cancelled row offers no Restore to a viewer who cannot change status", () => {
    const { container } = renderRow(0, "cancelled", { canChangeStatus: false });
    expect(restoreButton(container)).toBeUndefined();
    expect(container.querySelector("select")?.value).toBe("cancelled");
  });

  describe("office staff (order statuses only)", () => {
    const options = (c: HTMLElement) => Array.from(c.querySelectorAll("select option")).map((o) => (o as HTMLOptionElement).value);

    it("lists the booking statuses and not completed", () => {
      const { container } = renderRow(0, "scheduled", { orderStatusesOnly: true });
      expect(options(container)).toEqual(["requested", "scheduled", "confirmed"]);
    });

    it("POSITIVE CONTROL - everyone else also gets completed", () => {
      const { container } = renderRow(0, "scheduled");
      expect(options(container)).toEqual(["requested", "scheduled", "confirmed", "completed"]);
    });

    it("withholds the dropdown from a completed job, which they cannot move", () => {
      expect(renderRow(0, "completed", { orderStatusesOnly: true }).container.querySelector("select")).toBeNull();
    });

    it("POSITIVE CONTROL - the same completed job keeps the dropdown for everyone else", () => {
      expect(renderRow(0, "completed").container.querySelector("select")).not.toBeNull();
    });

    it("a cancelled row offers staff no Restore (the list does not know the pre-cancel status the server requires)", () => {
      const { container } = renderRow(0, "cancelled", { orderStatusesOnly: true });
      expect(restoreButton(container)).toBeUndefined();
      expect(container.querySelector("select")?.value).toBe("cancelled");
    });

    it("a cancelled row offers no Restore to a viewer without scheduleOthers (the list cannot see whether they lead the job)", () => {
      expect(restoreButton(renderRow(0, "cancelled", { canRestore: false }).container)).toBeUndefined();
    });

    it("POSITIVE CONTROL - a cancelled row still offers Restore to everyone else", () => {
      expect(restoreButton(renderRow(0, "cancelled").container)).toBeDefined();
    });
  });
});

describe("DashboardInspectionRow - narrow layout", () => {
  it("stacks the text column over the badges on a phone so the address keeps the full width", () => {
    const { container } = renderRow(0);
    const link = container.querySelector('a[href="/inspections/i-1"]')!;
    expect(link.className).toContain("flex-col");
    expect(link.className).toContain("sm:flex-row");
    const badges = link.lastElementChild!;
    expect(badges.className).toContain("flex-wrap");
    expect(badges.className).toContain("sm:flex-nowrap");
    // Desktop keeps its fixed-width badge cluster.
    expect(badges.className).toContain("sm:shrink-0");
    expect(badges.className).not.toMatch(/(^|\s)shrink-0(\s|$)/);
  });
});

describe("DashboardInspectionRow - completing asks first", () => {
  afterEach(cleanup);

  function renderWith(transitionStatus: (id: string, status: string) => void, status = "scheduled") {
    const Stub = createRoutesStub([
      {
        path: "/",
        Component: () => (
          <DashboardInspectionRow
            insp={{ ...INSPECTION, price: 0, status } as Inspection}
            tenantSlug={null}
            selectedIds={new Set<string>()}
            isColumnVisible={() => true}
            toggleSelect={() => {}}
            transitionStatus={transitionStatus}
            timeZone="UTC"
          />
        ),
      },
    ]);
    const view = render(<Stub initialEntries={["/"]} />);
    return view;
  }

  const choose = (container: HTMLElement, value: string) =>
    fireEvent.change(container.querySelector("select")!, { target: { value } });

  it("choosing completed opens the confirmation and sends nothing", async () => {
    const send = vi.fn();
    const { container, findByText } = renderWith(send);
    choose(container, "completed");
    expect(await findByText("Finish fieldwork?")).toBeTruthy();
    expect(send).not.toHaveBeenCalled();
  });

  it("cancelling sends nothing and the select still shows the stored status", async () => {
    const send = vi.fn();
    const { container, findByText } = renderWith(send);
    choose(container, "completed");
    await findByText("Finish fieldwork?");
    fireEvent.click(screen.getByRole("button", { name: /^cancel$/i }));
    expect(screen.queryByText("Finish fieldwork?")).toBeNull();
    expect(send).not.toHaveBeenCalled();
    expect(container.querySelector("select")?.value).toBe("scheduled");
  });

  it("confirming sends exactly one request, even when the confirm button is hit twice in one frame", async () => {
    const send = vi.fn();
    const { container, findByText } = renderWith(send);
    choose(container, "completed");
    await findByText("Finish fieldwork?");
    const confirm = screen.getByRole("button", { name: "Mark fieldwork complete" });
    act(() => { confirm.click(); confirm.click(); });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith("i-1", "completed");
  });

  it("CONTROL - any other status goes out at once, with no dialog", () => {
    const send = vi.fn();
    const { container } = renderWith(send);
    choose(container, "confirmed");
    expect(send).toHaveBeenCalledWith("i-1", "confirmed");
    expect(screen.queryByText("Finish fieldwork?")).toBeNull();
  });
});

describe("DashboardInspectionRow - published state label", () => {
  function renderState(extra: Record<string, unknown>) {
    const Stub = createRoutesStub([
      {
        path: "/",
        Component: () => (
          <DashboardInspectionRow
            insp={{ ...INSPECTION, status: "completed", reportStatus: "published", ...extra } as Inspection}
            tenantSlug={null}
            selectedIds={new Set<string>()}
            isColumnVisible={() => true}
            toggleSelect={() => {}}
            transitionStatus={() => {}}
            timeZone="UTC"
            reportView
          />
        ),
      },
    ]);
    return render(<Stub initialEntries={["/"]} />);
  }

  it("shows 'Published vN, unpublished edits' for a report being edited again", async () => {
    const { findByTestId } = renderState({ publishedVersionNumber: 3, editingAgain: true });
    const label = await findByTestId("row-published-editing");
    expect(label.textContent).toBe(m.inspections_published_state_label({ version: 3 }));
    expect(label.textContent).toContain("v3");
  });

  it("CONTROL - a published report with no unpublished edits shows no such label", async () => {
    const { queryByTestId, container } = renderState({ publishedVersionNumber: 3, editingAgain: false });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(queryByTestId("row-published-editing")).toBeNull();
    expect(container.textContent).not.toContain("unpublished edits");
  });
});
