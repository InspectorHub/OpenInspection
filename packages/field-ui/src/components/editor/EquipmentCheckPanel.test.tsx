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
import type { EquipmentRecallInput, EquipmentRecallResult } from "../../data-source-types";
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
                    : name.includes("manufacture date")
                      ? "manufactureDate"
                      : name.includes("fuel")
                        ? "fuel"
                        : undefined;
      if (key && !fields[key]) {
        fields[key] = attr;
        recognizedValues[key] = values[attr.id];
      }
    }
    const units = [...new Set(attributes
      .map((attr) => attr.name.match(/^(Condenser|Air handler) /)?.[1])
      .filter(Boolean))] as string[];
    const groups = units.length > 0
      ? units.map((unit) => {
          const groupFields: Record<string, ItemAttribute> = {};
          const groupValues: Record<string, unknown> = {};
          for (const attr of attributes) {
            if (!attr.name.startsWith(`${unit} `)) continue;
            const rest = attr.name.slice(unit.length + 1).toLowerCase();
            const key = rest.includes("brand") ? "brand"
              : rest.includes("model") ? "model"
              : rest.includes("serial") ? "serial" : undefined;
            if (key && !groupFields[key]) {
              groupFields[key] = attr;
              groupValues[key] = values[attr.id];
            }
          }
          return { unit, fields: groupFields, values: groupValues };
        })
      : undefined;
    return { fields, values: recognizedValues, groups };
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
  reportNotMatch?: (input: unknown) => Promise<boolean>;
} = {}) {
  const run = vi.fn(async (_input: EquipmentRecallInput) => opts.answer ?? resultFor("none"));
  const reportNotMatch = vi.fn(opts.reportNotMatch ?? (async () => true));
  const onItemAttribute = vi.fn();
  const onAddCustomDefect = vi.fn();
  const onUpdateCustomDefect = vi.fn();
  const onToggleCustomDefect = vi.fn();
  const ds = createFakeDataSource({
    data: createEmptyEditorData(),
    online: opts.online ?? true,
    resources: opts.noResource ? {} : { equipmentCheck: { run, reportNotMatch } },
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
    onUpdateCustomDefect,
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
  return { run, reportNotMatch, onItemAttribute, onAddCustomDefect, onUpdateCustomDefect, onToggleCustomDefect, ds, rerenderWith };
}

const checkButton = () => screen.getByRole("button", { name: /check recalls|check again/i });

describe("EquipmentCheckPanel — age decoding", () => {
  it("shows a single decoded year and writes it only when tapped", () => {
    const { onItemAttribute } = renderPanel();
    expect(screen.getByText(/Manufactured June 2015/)).toBeTruthy();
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
    expect(screen.getByText(/Manufactured June 2015/)).toBeTruthy();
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
    expect(screen.getByText(/Manufactured June 2015/)).toBeTruthy();
    expect(checkButton()).toHaveProperty("disabled", true);
    expect(screen.getByText("Recall check needs a connection")).toBeTruthy();
    act(() => ds.setOnline(true));
    expect(checkButton()).toHaveProperty("disabled", false);
  });

  it("is decode-only when the host injects no equipmentCheck resource", () => {
    renderPanel({ noResource: true });
    expect(screen.getByText(/Manufactured June 2015/)).toBeTruthy();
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
      manufactureYear: 2015,
      context: { inspectionId: "insp-1", sectionId: "plumbing", itemId: "wh" },
    });
  });

  it("shows a failure inline with Retry and keeps the entered fields", async () => {
    const { run } = renderPanel({ answer: { ok: false, error: "Recall service unavailable" } });
    fireEvent.click(checkButton());
    expect(await screen.findByText("Recall service unavailable")).toBeTruthy();
    expect(screen.getByText(/Manufactured June 2015/)).toBeTruthy();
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
    expect(screen.getByText(/CPSC and Health Canada recall data updated .* \(2026-12-28\)/)).toBeTruthy();
    expect(screen.getByText(/not a safety clearance/)).toBeTruthy();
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

describe("EquipmentCheckPanel — nameplate small fixes", () => {
  it("sends the recorded fuel with the check", async () => {
    const { run } = renderPanel({
      attributes: [...ATTRIBUTES, { id: "fuel", name: "Fuel", type: "text" }],
      values: { ...VALUES, fuel: "Natural Gas" },
    });
    fireEvent.click(checkButton());
    await waitFor(() => expect(run).toHaveBeenCalled());
    expect(run.mock.calls[0][0]).toMatchObject({ fuel: "Natural Gas" });
  });

  it("shows brand provenance and lets the inspector change it for the check", async () => {
    const { run } = renderPanel();
    expect(screen.getByText("Brand from this item: Acme.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Change brand" }));
    fireEvent.change(screen.getByLabelText("Brand"), { target: { value: "Rheem" } });
    fireEvent.click(screen.getByRole("button", { name: "Use this brand" }));
    expect(screen.getByText("Brand you entered: Rheem.")).toBeTruthy();
    fireEvent.click(checkButton());
    await waitFor(() => expect(run).toHaveBeenCalled());
    expect(run.mock.calls[0][0]).toMatchObject({ brand: "Rheem" });
  });

  it("explains why a missing brand blocks the check and takes one inline", async () => {
    const { run } = renderPanel({ values: { model: "WH-50", serial: "S123" } });
    expect(screen.getByText(/same model number can belong to different manufacturers/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Brand"), { target: { value: "Acme" } });
    fireEvent.click(screen.getByRole("button", { name: "Use this brand" }));
    fireEvent.click(checkButton());
    await waitFor(() => expect(run).toHaveBeenCalled());
    expect(run.mock.calls[0][0]).toMatchObject({ brand: "Acme", model: "WH-50" });
  });

  it("writes the manufacture date with its month when that field exists", () => {
    const { onItemAttribute } = renderPanel({
      attributes: [
        ...ATTRIBUTES.filter((a) => a.id !== "year"),
        { id: "mfg", name: "Manufacture date", type: "text" },
      ],
    });
    fireEvent.click(screen.getByRole("button", { name: "Use 2015" }));
    expect(onItemAttribute).toHaveBeenCalledWith("wh", "mfg", "Jun 2015");
  });

  it("keeps the your-pick provenance after choosing between candidate years", () => {
    decodeMock.mockReturnValue({
      status: "multiple",
      candidates: [{ year: 2009, month: 12 }, { year: 2021, month: 12 }],
      confidence: "medium",
      explanation: "The year letter repeats.",
    });
    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Use 2009" }));
    expect(screen.getByText(/Made 2009 · your pick\. The serial also fits 2021\./)).toBeTruthy();
  });

  it("renders one check group per unit-prefixed field set", () => {
    renderPanel({
      attributes: [
        { id: "cb", name: "Condenser brand", type: "text" },
        { id: "cm", name: "Condenser model", type: "text" },
        { id: "cs", name: "Condenser serial", type: "text" },
        { id: "ab", name: "Air handler brand", type: "text" },
        { id: "am", name: "Air handler model", type: "text" },
        { id: "as", name: "Air handler serial", type: "text" },
      ],
      values: { cb: "Carrier", cm: "C-1", cs: "S1", ab: "Carrier", am: "A-1", as: "S2" },
    });
    expect(screen.getByText("Condenser")).toBeTruthy();
    expect(screen.getByText("Air handler")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /check recalls/i })).toHaveLength(2);
  });

  it("shows why a possible notice is only possible, and records not-a-match", async () => {
    const { reportNotMatch } = renderPanel({
      answer: {
        ok: true, tier: "possible", dataAsOf: "2026-12-28", stale: false,
        notices: [{ ...NOTICE, level: "possible", reason: "serial_unknown" }],
      },
    });
    fireEvent.click(checkButton());
    expect(await screen.findByText(/limited to certain serial numbers/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Not a match?" }));
    expect(await screen.findByText(/recorded for review/)).toBeTruthy();
    expect(reportNotMatch).toHaveBeenCalledWith({
      noticeId: "n1", brand: "Acme", model: "WH-50", serial: "S123",
    });
  });

  it("asks made-after for an old possible notice and sets it aside on yes", async () => {
    renderPanel({
      values: { brand: "Acme", model: "WH-50" },
      answer: {
        ok: true, tier: "possible", dataAsOf: "2026-12-28", stale: false,
        notices: [{
          ...NOTICE, level: "possible",
          reason: "manufacture_year_unknown", scopeEndYear: 2005,
        }],
      },
    });
    fireEvent.click(checkButton());
    expect(await screen.findByText(/Made after 2005\?/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Yes" }));
    expect(await screen.findByText(/Set aside: you said this unit was made after 2005/)).toBeTruthy();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("writes the confirmed-on-site line into the possible comment on no", async () => {
    const { onAddCustomDefect } = renderPanel({
      values: { brand: "Acme", model: "WH-50" },
      answer: {
        ok: true, tier: "possible", dataAsOf: "2026-12-28", stale: false,
        notices: [{
          ...NOTICE, level: "possible",
          reason: "manufacture_year_unknown", scopeEndYear: 2005,
        }],
      },
    });
    fireEvent.click(checkButton());
    expect(await screen.findByText(/Made after 2005\?/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "No" }));
    fireEvent.click(screen.getByRole("checkbox"));
    expect(onAddCustomDefect.mock.calls[0][0].comment)
      .toContain("Confirmed on site: made in 2005 or earlier.");
  });

  it("offers an equipment-type pick when brand notices cannot be typed, and rechecks", async () => {
    const { run } = renderPanel({
      answer: {
        ok: true, tier: "quiet", dataAsOf: "2026-12-28", stale: false,
        notices: [{
          ...NOTICE, match: "brand", level: "quiet",
          reason: "equipment_type_unknown",
        }],
      },
    });
    fireEvent.click(checkButton());
    expect(await screen.findByText(/other recall names Acme/)).toBeTruthy();
    expect(screen.queryByText("No recalls found")).toBeNull();
    run.mockResolvedValue(resultFor("none"));
    fireEvent.click(screen.getByRole("button", { name: "Water heater" }));
    await waitFor(() => expect(run).toHaveBeenCalledTimes(2));
    expect(run.mock.calls[1][0]).toMatchObject({ equipmentType: "water_heater" });
    expect(await screen.findByText("No recalls found")).toBeTruthy();
  });

  it("lists quiet notices with their exclusion reason beside a none conclusion", async () => {
    renderPanel({
      answer: {
        ok: true, tier: "none", dataAsOf: "2026-12-28", stale: false,
        notices: [{
          ...NOTICE, level: "quiet", reason: "serial_out_of_range",
        }],
      },
    });
    fireEvent.click(checkButton());
    expect(await screen.findByText("No recalls found")).toBeTruthy();
    expect(screen.getByText(/outside the recalled range/)).toBeTruthy();
  });
});

describe("EquipmentCheckPanel — definite beside possible, Health Canada copy, decoded year", () => {
  const DEFINITE = { ...NOTICE, id: "n-definite", level: "recall" as const };
  const POSSIBLE = {
    ...NOTICE, id: "n-possible", number: "RA-70005",
    title: "Goodman gas furnaces recalled due to fire hazard",
    url: "https://recalls-rappels.canada.ca/en/alert-recall/goodman-gas-furnaces",
    level: "possible" as const, reason: "model_family" as const,
    source: "health_canada" as const,
  };

  it("keeps definite and possible comments separate; not-a-match on the possible leaves the definite checked", async () => {
    const { onAddCustomDefect, onToggleCustomDefect, rerenderWith } = renderPanel({
      answer: {
        ok: true, tier: "recall", dataAsOf: "2026-12-28", stale: false,
        notices: [DEFINITE, POSSIBLE],
      },
    });
    fireEvent.click(checkButton());
    // The definite comment is pre-checked and quotes only the definite notice.
    await waitFor(() => expect(onAddCustomDefect).toHaveBeenCalledTimes(1));
    const definiteComment = onAddCustomDefect.mock.calls[0][0];
    expect(definiteComment.title).toContain("Recall:");
    expect(definiteComment.comment).toContain("Acme Water Heaters Recalled");
    expect(definiteComment.comment).not.toContain("Goodman gas furnaces");
    // The possible notice gets its own unchecked comment, and its link
    // names Health Canada, not CPSC.
    expect(screen.getByText(/Possible recall: Acme WH-50/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "View Health Canada notice" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "View CPSC notice" })).toBeTruthy();
    const boxes = screen.getAllByRole("checkbox") as HTMLInputElement[];
    expect(boxes).toHaveLength(2);
    // The definite defect lands on the item; its box shows checked.
    rerenderWith({
      customDefects: [{
        id: "cd-definite", title: definiteComment.title,
        comment: definiteComment.comment, category: "cat-safe-9", included: true,
      }],
    });
    const boxesAfter = screen.getAllByRole("checkbox") as HTMLInputElement[];
    expect(boxesAfter[0].checked).toBe(true);
    expect(boxesAfter[1].checked).toBe(false);
    // Not-a-match on the possible notice must not cancel the definite comment.
    const notMatchButtons = screen.getAllByRole("button", { name: "Not a match?" });
    fireEvent.click(notMatchButtons[1]);
    expect(await screen.findByText(/recorded for review/)).toBeTruthy();
    expect(onToggleCustomDefect).not.toHaveBeenCalled();
    expect(screen.queryByText(/Possible recall: Acme WH-50/)).toBeNull();
    expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(true);
  });

  it("not-a-match on the only definite notice cancels only its comment; a kept possible comment is rewritten without the reported notice", async () => {
    const possible2 = { ...POSSIBLE, id: "n-possible-2", title: "Second possible notice" };
    const { onAddCustomDefect, onUpdateCustomDefect, onToggleCustomDefect, rerenderWith } = renderPanel({
      answer: {
        ok: true, tier: "recall", dataAsOf: "2026-12-28", stale: false,
        notices: [DEFINITE, POSSIBLE, possible2],
      },
    });
    fireEvent.click(checkButton());
    await waitFor(() => expect(onAddCustomDefect).toHaveBeenCalledTimes(1));
    const definiteComment = onAddCustomDefect.mock.calls[0][0];
    // Inspector also checks the possible comment.
    const boxes = screen.getAllByRole("checkbox") as HTMLInputElement[];
    fireEvent.click(boxes[1]);
    await waitFor(() => expect(onAddCustomDefect).toHaveBeenCalledTimes(2));
    const possibleComment = onAddCustomDefect.mock.calls[1][0];
    expect(possibleComment.comment).toContain("Goodman gas furnaces");
    expect(possibleComment.comment).toContain("Second possible notice");
    rerenderWith({
      customDefects: [
        { id: "cd-definite", title: definiteComment.title, comment: definiteComment.comment, category: "cat-safe-9", included: true },
        { id: "cd-possible", title: possibleComment.title, comment: possibleComment.comment, category: "cat-safe-9", included: true },
      ],
    });
    // Report the first possible notice: the possible comment is rewritten
    // without it; the definite comment is untouched.
    fireEvent.click(screen.getAllByRole("button", { name: "Not a match?" })[1]);
    await waitFor(() => expect(onUpdateCustomDefect).toHaveBeenCalledTimes(1));
    const rewrite = onUpdateCustomDefect.mock.calls[0][0];
    expect(rewrite.id).toBe("cd-possible");
    expect(rewrite.comment).not.toContain("Goodman gas furnaces");
    expect(rewrite.comment).toContain("Second possible notice");
    expect(onToggleCustomDefect).not.toHaveBeenCalled();
    // Report the definite notice: only its comment is cancelled.
    fireEvent.click(screen.getAllByRole("button", { name: "Not a match?" })[0]);
    await waitFor(() => expect(onToggleCustomDefect).toHaveBeenCalledWith("cd-definite", false));
    expect(onToggleCustomDefect).toHaveBeenCalledTimes(1);
  });

  it("does not ask made-after when the serial already decoded the year, and sends that year to the check", async () => {
    const { run } = renderPanel({
      answer: {
        ok: true, tier: "possible", dataAsOf: "2026-12-28", stale: false,
        notices: [{
          ...NOTICE, level: "possible",
          reason: "manufacture_year_unknown", scopeEndYear: 2013,
        }],
      },
    });
    fireEvent.click(checkButton());
    expect(await screen.findByText("Possible recall")).toBeTruthy();
    expect(run.mock.calls[0][0]).toMatchObject({ manufactureYear: 2015 });
    expect(screen.queryByText(/Made after 2013\?/)).toBeNull();
  });

  it("names both sources in the none scope and the quiet summary", async () => {
    renderPanel({
      answer: {
        ok: true, tier: "none", dataAsOf: "2026-12-28", stale: false,
        notices: [
          { ...NOTICE, id: "q1", level: "quiet", reason: "made_after_notice", source: "health_canada" },
          { ...NOTICE, id: "q2", level: "quiet", reason: "serial_out_of_range" },
        ],
      },
    });
    fireEvent.click(checkButton());
    expect(await screen.findByText(/No match in the CPSC and Health Canada notices we hold/)).toBeTruthy();
    expect(screen.getByText(/2 related recall notices were not matched/)).toBeTruthy();
  });
});
