import { describe, expect, it } from "vitest";
import {
  answerUncertainCharacter,
  applyIncrementalRead,
  cacheProvenance,
  copyAllText,
  crossCheckPrintedDate,
  enqueueNameplateRead,
  mergePlateReadings,
  nameplateEntryAvailability,
  planIncrementalRead,
  queueEntriesToStart,
  queueNotice,
  removePhotosFromCache,
  resolveBrand,
  selectNameplatePhotos,
  sortPlatesForItem,
  uncertainCharacterQuestions,
  type PlateReading,
} from "./nameplate";

const plate = (over: Partial<PlateReading> = {}): PlateReading => ({
  plateId: "p-a",
  photoIds: ["ph1"],
  fields: {
    brand: { value: "Rheem", confidence: "high" },
    model: { value: "PROG40", confidence: "high" },
    serial: { value: "Q231500123", confidence: "high" },
    equipmentType: { value: "Water heater", confidence: "high" },
  },
  extra: [],
  ...over,
});

describe("mergePlateReadings", () => {
  it("merges far shot and close-up of the same serial, keeping better confidence", () => {
    const close = plate({
      plateId: "p-b",
      photoIds: ["ph2"],
      fields: {
        brand: { value: "Rheem", confidence: "medium" },
        serial: { value: "Q231500123", confidence: "medium" },
        fuel: { value: "Natural gas", confidence: "high" },
      },
    });
    const merged = mergePlateReadings([plate(), close]);
    expect(merged).toHaveLength(1);
    expect(merged[0].photoIds).toEqual(["ph1", "ph2"]);
    expect(merged[0].fields.fuel?.value).toBe("Natural gas");
    expect(merged[0].fields.brand?.confidence).toBe("high");
  });

  it("keeps two same-model units with different serials apart", () => {
    const other = plate({
      plateId: "p-b",
      fields: { ...plate().fields, serial: { value: "Q231500999", confidence: "high" } },
    });
    expect(mergePlateReadings([plate(), other])).toHaveLength(2);
  });

  it("merges on brand+model only when neither has a serial", () => {
    const noSerial = (id: string, photo: string) => plate({
      plateId: id,
      photoIds: [photo],
      fields: {
        brand: { value: "GE", confidence: "high" },
        model: { value: "JP3030", confidence: "medium" },
      },
    });
    expect(mergePlateReadings([noSerial("a", "1"), noSerial("b", "2")])).toHaveLength(1);
    const withSerial = plate({
      plateId: "c",
      fields: {
        brand: { value: "GE", confidence: "high" },
        model: { value: "JP3030", confidence: "high" },
        serial: { value: "AB123", confidence: "high" },
      },
    });
    expect(mergePlateReadings([noSerial("a", "1"), withSerial])).toHaveLength(2);
  });
});

describe("which plate ordering", () => {
  it("puts the item-matching plate first without pre-selecting", () => {
    const furnace = plate({
      plateId: "f",
      fields: {
        brand: { value: "Carrier", confidence: "high" },
        equipmentType: { value: "Furnace", confidence: "high" },
      },
    });
    const sorted = sortPlatesForItem([furnace, plate()], "Water heater");
    expect(sorted.map((p) => p.plateId)).toEqual(["p-a", "f"]);
  });
});

describe("copy all", () => {
  it("includes every reading, checked or not", () => {
    const text = copyAllText(plate({
      extra: [{ label: "BTU", value: "40000", confidence: "medium" }],
      printedDate: { year: 2015, month: 3, raw: "MFG 03/2015", confidence: "high" },
    }));
    expect(text).toContain("Brand: Rheem");
    expect(text).toContain("Serial: Q231500123");
    expect(text).toContain("Manufacture date: MFG 03/2015");
    expect(text).toContain("BTU: 40000");
  });
});

describe("printed date cross-check", () => {
  it("match settles, mismatch warns, absent is neutral", () => {
    const withDate = plate({ printedDate: { year: 2009, raw: "2009", confidence: "high" } });
    expect(crossCheckPrintedDate(withDate, [2009, 2021])).toEqual({ status: "match", year: 2009 });
    expect(crossCheckPrintedDate(withDate, [2015])).toMatchObject({ status: "mismatch" });
    expect(crossCheckPrintedDate(plate(), [2015])).toEqual({ status: "no-printed-date" });
  });
});

describe("brand resolution", () => {
  it("typed beats plate beats attribute; Unknown is missing", () => {
    expect(resolveBrand({ typed: "Rheem", plate: plate(), attribute: "GE" }))
      .toEqual({ brand: "Rheem", source: "typed" });
    expect(resolveBrand({ plate: plate(), attribute: "GE" })?.source).toBe("plate");
    expect(resolveBrand({ attribute: "Unknown" })).toBeUndefined();
    expect(resolveBrand({ typed: "N/A", attribute: "GE" })).toEqual({ brand: "GE", source: "attribute" });
  });
});

describe("uncertain characters: only conclusion-changing ones are asked", () => {
  it("asks when the alternative changes the decoded year", () => {
    // GE serial: month letter + year letter. Z vs 2 in the year slot
    // changes the candidate years.
    const ge = plate({
      fields: {
        brand: { value: "GE", confidence: "high" },
        model: { value: "JP3030", confidence: "high" },
        serial: {
          value: "AZ123456",
          confidence: "low",
          uncertain: [{ index: 1, read: "Z", alternatives: ["2"] }],
        },
      },
    });
    const questions = uncertainCharacterQuestions(ge, { brand: "GE" });
    expect(questions).toHaveLength(1);
    expect(questions[0].decides).toBe("year");
    const answered = answerUncertainCharacter(ge, questions[0], "Z");
    expect(answered.fields.serial?.uncertain).toBeUndefined();
  });

  it("does not ask when the alternative changes nothing", () => {
    const p = plate({
      fields: {
        ...plate().fields,
        serial: {
          value: "Q231500123",
          confidence: "medium",
          uncertain: [{ index: 9, read: "3", alternatives: ["8"] }],
        },
      },
    });
    expect(uncertainCharacterQuestions(p, { brand: "Rheem" })).toEqual([]);
  });

  it("asks when the recall tier would change", () => {
    const p = plate({
      fields: {
        ...plate().fields,
        model: {
          value: "PROG40",
          confidence: "medium",
          uncertain: [{ index: 5, read: "0", alternatives: ["O"] }],
        },
      },
    });
    const questions = uncertainCharacterQuestions(p, {
      brand: "Rheem",
      recallTier: ({ model }) => (model === "PROG40" ? "recall" : "none"),
    });
    expect(questions).toHaveLength(1);
    expect(questions[0].decides).toBe("recall");
  });
});

describe("photo selection", () => {
  const candidates = [
    { photoId: "old-text", createdAt: 1, textDetected: true },
    { photoId: "new-notext", createdAt: 4, textDetected: false },
    { photoId: "new-text", createdAt: 3, textDetected: true },
    { photoId: "unknown", createdAt: 2, textDetected: null },
  ];

  it("pre-screened: text first newest-first, unknown next, no-text skipped", () => {
    const selection = selectNameplatePhotos(candidates, { prescreenAvailable: true });
    expect(selection.photoIds).toEqual(["new-text", "old-text", "unknown"]);
    expect(selection.skippedNoText).toEqual(["new-notext"]);
    expect(selection.mode).toBe("prescreened");
  });

  it("web degradation: newest first, nothing skipped, disclosure shown", () => {
    const selection = selectNameplatePhotos(candidates, { prescreenAvailable: false });
    expect(selection.photoIds).toEqual(["new-notext", "new-text", "unknown", "old-text"]);
    expect(selection.skippedNoText).toEqual([]);
    expect(selection.disclosure).toMatch(/newest/);
  });

  it("single-photo entry reads exactly that photo; batch caps at 8", () => {
    expect(selectNameplatePhotos(candidates, { prescreenAvailable: true, singlePhotoId: "unknown" }).photoIds)
      .toEqual(["unknown"]);
    const many = Array.from({ length: 12 }, (_, i) => ({ photoId: `p${i}`, createdAt: i, textDetected: true }));
    expect(selectNameplatePhotos(many, { prescreenAvailable: true }).photoIds).toHaveLength(8);
  });

  it("batch needs fillable attributes; single does not", () => {
    const noAttrs = nameplateEntryAvailability({ hasFillableAttributes: false, photoCount: 2, resourceAvailable: true });
    expect(noAttrs.batch.visible).toBe(false);
    expect(noAttrs.single.visible).toBe(true);
    const noResource = nameplateEntryAvailability({ hasFillableAttributes: true, photoCount: 2, resourceAvailable: false });
    expect(noResource.batch.visible).toBe(false);
    expect(noResource.single.visible).toBe(false);
  });
});

describe("read cache lifecycle", () => {
  const cache = () => applyIncrementalRead(undefined, {
    itemKey: "item-1",
    readAt: "2026-12-27T10:00:00Z",
    photoIds: ["ph1", "ph2"],
    plates: [plate()],
  });

  it("provenance names the date and photo count", () => {
    expect(cacheProvenance(cache())).toBe("Read Dec 27 from 2 photos");
  });

  it("incremental plan reads only new photos; up-to-date cache answers as-is", () => {
    expect(planIncrementalRead(cache(), ["ph1", "ph2"]).upToDate).toBe(true);
    const plan = planIncrementalRead(cache(), ["ph1", "ph2", "ph3"]);
    expect(plan.newPhotoIds).toEqual(["ph3"]);
    expect(plan.upToDate).toBe(false);
  });

  it("deleting a photo removes plates only it carried, and clears selection", () => {
    const withSelection = { ...cache(), selectedPlateId: "p-a" };
    const next = removePhotosFromCache(withSelection, ["ph1", "ph2"]);
    expect(next.plates).toEqual([]);
    expect(next.selectedPlateId).toBeUndefined();
    const partial = removePhotosFromCache(withSelection, ["ph2"]);
    expect(partial.plates).toHaveLength(1);
    expect(partial.selectedPlateId).toBe("p-a");
  });
});

describe("offline queue", () => {
  it("dedupes, starts queued on reconnect, notices are plain", () => {
    const entry = {
      id: "q1", itemKey: "item-1", photoIds: ["ph1"], queuedAt: "2026-12-27T10:00:00Z",
    };
    const once = enqueueNameplateRead([], entry);
    const twice = enqueueNameplateRead(once, { ...entry, id: "q2" });
    expect(twice).toHaveLength(1);
    expect(queueEntriesToStart(twice)).toHaveLength(1);
    expect(queueNotice(twice[0])).toMatch(/queued/);
  });
});
