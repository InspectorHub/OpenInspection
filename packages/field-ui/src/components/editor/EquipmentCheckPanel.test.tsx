// @vitest-environment happy-dom
/**
 * The equipment panel's silent-failure modes: a decoded year that writes
 * itself, a recall conclusion that survives a nameplate edit, a "no recalls"
 * result dressed in satisfactory green, a stale database still offering the
 * no-recalls comment, and a pre-checked comment the inspector cannot take
 * back. Recognition and serial decoding are other slices' contracts, so both
 * are mocked at that boundary here; what is pinned is this panel's behaviour
 * given their answers.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, screen, fireEvent, act, cleanup, waitFor } from "@testing-library/react";
import { FieldDataSourceProvider } from "../../context";
import {
  createEmptyEditorData,
  createFakeDataSource,
} from "../../testing/fake-data-source";
import type { EquipmentRecallResult } from "../../data-source-types";
import type { ItemAttribute } from "../../shared/types";
import type { CustomDefect } from "../../shared/custom-defects";
import { EquipmentCheckPanel } from "./EquipmentCheckPanel";
import { clearEquipmentSessionCache } from "./equipment-check-logic";

const decodeMock = vi.hoisted(() => vi.fn());

vi.mock("../../shared/equipment-attributes", () => ({
  recognizeEquipmentAttributes: (
    attributes: ItemAttribute[],
    values: Record<string, unknown>,
  ) => {
    const fields: Record<string, ItemAttribute> = {};
    const recognizedValues: Record<string, unknown> = {};
    for (const attr of attributes) {
      const name = attr.name.toLowerCase();
      const key =
        attr.id === "brand" || name.includes("brand") || name.includes("manufacturer")
          ? "brand"
          : attr.id === "model" || name.includes("model")
            ? "model"
            : attr.id === "serial" || name.includes("serial")
              ? "serial"
              : attr.id === "year" || name === "year"
                ? "year"
                : attr.id === "age"
                  ? "age"
                  : attr.id === "fdNumber"
                    ? "fdNumber"
                    : undefined;
      if (key && !fields[key]) {
        fields[key] = attr;
        recognizedValues[key] = values[attr.id];
      }
    }
    return { fields, values: recognizedValues };
  },
  inferEquipmentType: (label: string) =>
    label.toLowerCase().includes("water heater") ? "water_heater" : undefined,
}));

vi.mock("../../shared/serial-decode", () => ({
  decodeSerialAge: decodeMock,
}));

afterEach(cleanup);
beforeEach(() => {
  clearEquipmentSessionCache();
  decodeMock.mockReset();
  decodeMock.mockReturnValue({
    status: "decoded",
    candidates: [{ year: 2015, month: 6 }],
    confidence: "high",
    explanation: "The serial encodes the year and week.",
  });
});

const ATTRIBUTES: ItemAttribute[] = [
  { id: "brand", name: "Brand", type: "text" },
  { id: "model", name: "Model", type: "text" },
  { id: "serial", name: "Serial", type: "text" },
  { id: "year", name: "Year", type: "number" },
];
const VALUES = { brand: "Acme", model: "WH-50", serial: "S123" };
const CATEGORIES = [
  { id: "cat-rec", name: "recommendation", drivesSummary: false },
  { id: "cat-safe-9", name: "safety", drivesSummary: true },
];
const NOTICE = {
  id: "n1",
  number: "26-101",
  title: "Acme Water Heaters Recalled",
  date: "2026-01-15",
  hazard: "Fire hazard",
  remedy: "Contact Acme for a repair kit",
  url: "https://www.cpsc.gov/Recalls/2026/acme",
  match: "model" as const,
};

function resultFor(tier: "recall" | "possible" | "none" | "quiet" | "unavailable", stale = false): EquipmentRecallResult {
  return {
    ok: true,
    tier,
    dataAsOf: "2026-12-28",
    stale,
    notices: tier === "recall" || tier === "possible" ? [NOTICE] : [],
  };
}

function renderPanel(opts: {
  values?: Record<string, string | number>;
  attributes?: ItemAttribute[];
  online?: boolean;
  noResource?: boolean;
  answer?: EquipmentRecallResult;
  customDefects?: CustomDefect[];
  defectCategories?: typeof CATEGORIES;
  unitId?: string | null;
  sectionId?: string;
} = {}) {
  const run = vi.fn(async () => opts.answer ?? resultFor("none"));
  const onItemAttribute = vi.fn();
  const onAddCustomDefect = vi.fn();
  const onToggleCustomDefect = vi.fn();
  const ds = createFakeDataSource({
    data: createEmptyEditorData(),
    online: opts.online ?? true,
    resources: opts.noResource ? {} : { equipmentCheck: { run } },
  });
  const props = {
    inspectionId: "insp-1",
    unitId: opts.unitId ?? null,
    sectionId: opts.sectionId ?? "plumbing",
    itemId: "wh",
    itemLabel: "Water Heater",
    sectionTitle: "Plumbing",
    attributes: opts.attributes ?? ATTRIBUTES,
    values: opts.values ?? VALUES,
    customDefects: opts.customDefects ?? [],
    defectCategories: opts.defectCategories ?? CATEGORIES,
    onItemAttribute,
    onAddCustomDefect,
    onToggleCustomDefect,
  };
  const view = render(
    <FieldDataSourceProvider dataSource={ds}>
      <EquipmentCheckPanel {...props} />
    </FieldDataSourceProvider>,
  );
  const rerenderWith = (patch: Partial<typeof props>) =>
    view.rerender(
      <FieldDataSourceProvider dataSource={ds}>
        <EquipmentCheckPanel {...props} {...patch} />
      </FieldDataSourceProvider>,
    );
  return { run, onItemAttribute, onAddCustomDefect, onToggleCustomDefect, ds, rerenderWith };
}

const checkButton = () => screen.getByRole("button", { name: /check recalls|check again/i });

describe("EquipmentCheckPanel — age decoding", () => {
  it("shows a single decoded year and writes it only when tapped", () => {
    const { onItemAttribute } = renderPanel();
    expect(screen.getByText(/Manufactured 2015/)).toBeTruthy();
    expect(onItemAttribute).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Use 2015" }));
    expect(onItemAttribute).toHaveBeenCalledWith("wh", "year", 2015);
  });

  it("offers candidate years as buttons when the serial is ambiguous", () => {
    decodeMock.mockReturnValue({
      status: "multiple",
      candidates: [{ year: 2013 }, { year: 2025 }],
      confidence: "medium",
      explanation: "The year letter repeats every 12 years.",
    });
    const { onItemAttribute } = renderPanel();
    expect(screen.getByText(/one of these years/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Use 2025" }));
    expect(onItemAttribute).toHaveBeenCalledWith("wh", "year", 2025);
  });

  it("says so plainly when the serial cannot be decoded, and guesses nothing", () => {
    decodeMock.mockReturnValue({ status: "undecodable", candidates: [], confidence: "low" });
    renderPanel();
    expect(screen.getByText(/Couldn't decode/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Use \d{4}/ })).toBeNull();
  });

  it("stays quiet for an unsupported brand", () => {
    decodeMock.mockReturnValue({ status: "unsupported_brand", candidates: [], confidence: "low" });
    renderPanel();
    expect(screen.getByText(/not available for this brand/)).toBeTruthy();
  });

  it("shows the recorded year as state, without a Use button, when it already matches", () => {
    renderPanel({ values: { ...VALUES, year: 2015 } });
    expect(screen.getByText(/Manufactured 2015/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Use 2015" })).toBeNull();
  });

  it("renders nothing for an item with no equipment fields", () => {
    renderPanel({
      attributes: [{ id: "material", name: "Material", type: "text" }],
      values: { material: "Copper" },
    });
    expect(screen.queryByTestId("equipment-check-panel")).toBeNull();
  });
});

describe("EquipmentCheckPanel — recall check gating", () => {
  it("names what is missing instead of showing a dead button", () => {
    renderPanel({ values: { brand: "Acme", serial: "S123" } });
    expect(screen.getByText("Add the model to check recalls.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /check recalls/i })).toBeNull();
  });

  it("disables the check offline, keeps decoding, and recovers when back online", () => {
    const { ds } = renderPanel({ online: false });
    expect(screen.getByText(/Manufactured 2015/)).toBeTruthy();
    expect(checkButton()).toHaveProperty("disabled", true);
    expect(screen.getByText("Recall check needs a connection")).toBeTruthy();
    act(() => ds.setOnline(true));
    expect(checkButton()).toHaveProperty("disabled", false);
  });

  it("is decode-only when the host injects no equipmentCheck resource", () => {
    renderPanel({ noResource: true });
    expect(screen.getByText(/Manufactured 2015/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /check recalls/i })).toBeNull();
  });

  it("sends the nameplate once for two clicks in the same frame", async () => {
    const { run } = renderPanel();
    const button = checkButton();
    act(() => {
      button.click();
      button.click();
    });
    await waitFor(() => expect(screen.getByText("No recalls found")).toBeTruthy());
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith({
      brand: "Acme",
      model: "WH-50",
      serial: "S123",
      equipmentType: "water_heater",
    });
  });

  it("shows a failure inline with Retry and keeps the entered fields", async () => {
    const { run } = renderPanel({ answer: { ok: false, error: "Recall service unavailable" } });
    fireEvent.click(checkButton());
    expect(await screen.findByText("Recall service unavailable")).toBeTruthy();
    expect(screen.getByText(/Manufactured 2015/)).toBeTruthy();
    run.mockResolvedValue(resultFor("none"));
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("No recalls found")).toBeTruthy();
  });
});

describe("EquipmentCheckPanel — results and comment proposals", () => {
  it("pre-checks a confirmed recall, files it under the tenant safety category, and lets it be taken back", async () => {
    const { onAddCustomDefect, onToggleCustomDefect, rerenderWith } = renderPanel({
      answer: resultFor("recall"),
    });
    fireEvent.click(checkButton());
    expect(await screen.findByText("Recall")).toBeTruthy();
    expect(screen.getByText("Acme Water Heaters Recalled")).toBeTruthy();
    expect(screen.getByText("Hazard: Fire hazard")).toBeTruthy();
    await waitFor(() => expect(onAddCustomDefect).toHaveBeenCalledTimes(1));
    const added = onAddCustomDefect.mock.calls[0][0];
    expect(added.category).toBe("cat-safe-9");
    expect(added.title).toBe("Recall: Acme WH-50");
    expect(screen.getByText("In summary")).toBeTruthy();

    // The added defect arrives back through the result; unchecking excludes it.
    rerenderWith({
      customDefects: [
        { id: "cd-1", title: added.title, comment: added.comment, category: added.category, included: true },
      ],
    });
    const box = screen.getByRole("checkbox") as HTMLInputElement;
    expect(box.checked).toBe(true);
    fireEvent.click(box);
    expect(onToggleCustomDefect).toHaveBeenCalledWith("cd-1", false);
  });

  it("does not pre-check a possible recall", async () => {
    const { onAddCustomDefect } = renderPanel({ answer: resultFor("possible") });
    fireEvent.click(checkButton());
    expect(await screen.findByText("Possible recall")).toBeTruthy();
    const box = screen.getByRole("checkbox") as HTMLInputElement;
    expect(box.checked).toBe(false);
    expect(onAddCustomDefect).not.toHaveBeenCalled();
    fireEvent.click(box);
    expect(onAddCustomDefect).toHaveBeenCalledTimes(1);
    expect(onAddCustomDefect.mock.calls[0][0].category).toBe("cat-safe-9");
  });

  it("never dresses no-recalls in satisfactory green and does not pre-check it", async () => {
    const { onAddCustomDefect } = renderPanel({ answer: resultFor("none") });
    fireEvent.click(checkButton());
    const pill = await screen.findByText("No recalls found");
    expect(pill.className).not.toContain("ih-ok");
    expect(pill.className).toContain("ih-info");
    expect(screen.getByText("CPSC recall data as of 2026-12-28")).toBeTruthy();
    const box = screen.getByRole("checkbox") as HTMLInputElement;
    expect(box.checked).toBe(false);
    expect(onAddCustomDefect).not.toHaveBeenCalled();
  });

  it("withholds the no-recalls comment when the data is stale", async () => {
    renderPanel({ answer: resultFor("none", true) });
    fireEvent.click(checkButton());
    expect(await screen.findByText("No recalls found")).toBeTruthy();
    expect(screen.getByText(/may be out of date/)).toBeTruthy();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("shows no conclusion for quiet or unavailable results", async () => {
    const { rerenderWith } = renderPanel({ answer: resultFor("unavailable") });
    fireEvent.click(checkButton());
    expect(await screen.findByText(/still being prepared/)).toBeTruthy();
    expect(screen.queryByRole("checkbox")).toBeNull();
    rerenderWith({ values: { ...VALUES, model: "WH-40" } });
    expect(screen.queryByText(/still being prepared/)).toBeNull();
  });

  it("invalidates the conclusion when the nameplate changes, and restores it from the session cache", async () => {
    const { run, rerenderWith } = renderPanel({ answer: resultFor("none") });
    fireEvent.click(checkButton());
    expect(await screen.findByText("No recalls found")).toBeTruthy();
    rerenderWith({ values: { ...VALUES, model: "WH-40" } });
    expect(screen.queryByText("No recalls found")).toBeNull();
    rerenderWith({ values: VALUES });
    expect(screen.getByText("No recalls found")).toBeTruthy();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("renders a notice with null number, date and url, with no link and no null text", async () => {
    renderPanel({
      answer: {
        ok: true,
        tier: "recall",
        dataAsOf: "2026-12-28",
        stale: false,
        notices: [{ ...NOTICE, number: null, date: null, url: null }],
      },
    });
    fireEvent.click(checkButton());
    expect(await screen.findByText("Acme Water Heaters Recalled")).toBeTruthy();
    expect(screen.getByText("Model match")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /view cpsc notice/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /view cpsc notice/i })).toBeNull();
    expect(document.body.textContent).not.toContain("null");
  });

  it("offers no no-recalls comment when every category drives the summary", async () => {
    const { onAddCustomDefect } = renderPanel({
      answer: resultFor("none"),
      defectCategories: [
        { id: "cat-safe-9", name: "safety", drivesSummary: true },
        { id: "cat-urgent", name: "Urgent", drivesSummary: true },
      ],
    });
    fireEvent.click(checkButton());
    expect(await screen.findByText("No recalls found")).toBeTruthy();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getByText(/every defect category drives the report summary/i)).toBeTruthy();
    expect(onAddCustomDefect).not.toHaveBeenCalled();
  });

  it("does not carry a conclusion across units or sections sharing the item", async () => {
    const { rerenderWith } = renderPanel({ answer: resultFor("none"), unitId: "unit-1" });
    fireEvent.click(checkButton());
    expect(await screen.findByText("No recalls found")).toBeTruthy();
    rerenderWith({ unitId: "unit-2" });
    expect(screen.queryByText("No recalls found")).toBeNull();
    rerenderWith({ unitId: "unit-1", sectionId: "hvac" });
    expect(screen.queryByText("No recalls found")).toBeNull();
    rerenderWith({ unitId: "unit-1", sectionId: "plumbing" });
    expect(screen.getByText("No recalls found")).toBeTruthy();
  });

  it("drops the added-comment state when a recheck changes the tier", async () => {
    const { run, onAddCustomDefect, rerenderWith } = renderPanel({
      answer: resultFor("recall"),
    });
    fireEvent.click(checkButton());
    expect(await screen.findByText("Recall")).toBeTruthy();
    await waitFor(() => expect(onAddCustomDefect).toHaveBeenCalledTimes(1));
    const added = onAddCustomDefect.mock.calls[0][0];
    rerenderWith({
      customDefects: [
        { id: "cd-1", title: added.title, comment: added.comment, category: added.category, included: true },
      ],
    });
    expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(true);

    run.mockResolvedValue(resultFor("possible"));
    fireEvent.click(checkButton());
    expect(await screen.findByText("Possible recall")).toBeTruthy();
    // The recall comment stays on the item, but the new proposal is its
    // own unchecked row, not the stale added state.
    expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByRole("checkbox"));
    expect(onAddCustomDefect).toHaveBeenCalledTimes(2);
    expect(onAddCustomDefect.mock.calls[1][0].title).toBe("Possible recall: Acme WH-50");
  });

  it("adds the proposal once for two checkbox clicks in the same frame", async () => {
    const { onAddCustomDefect } = renderPanel({ answer: resultFor("possible") });
    fireEvent.click(checkButton());
    expect(await screen.findByText("Possible recall")).toBeTruthy();
    const box = screen.getByRole("checkbox") as HTMLInputElement;
    act(() => {
      box.click();
      box.click();
    });
    expect(onAddCustomDefect).toHaveBeenCalledTimes(1);
  });

  it("survives navigating to an item without equipment fields and back", () => {
    const { rerenderWith } = renderPanel();
    expect(screen.getByTestId("equipment-check-panel")).toBeTruthy();
    rerenderWith({
      attributes: [{ id: "material", name: "Material", type: "text" }],
      values: { material: "Copper" },
    });
    expect(screen.queryByTestId("equipment-check-panel")).toBeNull();
    rerenderWith({});
    expect(screen.getByTestId("equipment-check-panel")).toBeTruthy();
  });

  it("does not re-add a dismissed recall comment after a tier round trip", async () => {
    const { run, onAddCustomDefect, onToggleCustomDefect, rerenderWith } = renderPanel({
      answer: resultFor("recall"),
    });
    fireEvent.click(checkButton());
    expect(await screen.findByText("Recall")).toBeTruthy();
    await waitFor(() => expect(onAddCustomDefect).toHaveBeenCalledTimes(1));
    const added = onAddCustomDefect.mock.calls[0][0];
    // The added defect arrives back and the panel adopts its id; only
    // then does the inspector edit the wording and uncheck it.
    rerenderWith({
      customDefects: [
        { id: "cd-1", title: added.title, comment: added.comment, category: added.category, included: true },
      ],
    });
    rerenderWith({
      customDefects: [
        { id: "cd-1", title: "Edited by inspector", comment: added.comment, category: added.category, included: true },
      ],
    });
    fireEvent.click(screen.getByRole("checkbox"));
    expect(onToggleCustomDefect).toHaveBeenCalledWith("cd-1", false);
    rerenderWith({
      customDefects: [
        { id: "cd-1", title: "Edited by inspector", comment: added.comment, category: added.category, included: false },
      ],
    });

    run.mockResolvedValue(resultFor("possible"));
    fireEvent.click(checkButton());
    expect(await screen.findByText("Possible recall")).toBeTruthy();
    run.mockResolvedValue(resultFor("recall"));
    fireEvent.click(checkButton());
    expect(await screen.findByText("Recall")).toBeTruthy();
    // The dismissed, edited comment is remembered: no duplicate is added
    // and the proposal shows unchecked against it.
    expect(onAddCustomDefect).toHaveBeenCalledTimes(1);
    expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
  });
});
