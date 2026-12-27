import { describe, expect, it } from "vitest";
import { collectReusablePhotos } from "./reuse-photos";

const sections = [
  { id: "s1", title: "Roof", items: [{ id: "i1", label: "Covering" }, { id: "i2", label: "Flashing" }] },
  { id: "s2", title: "Attic", items: [{ id: "i3", label: "Insulation" }] },
];

describe("collectReusablePhotos", () => {
  it("groups item and defect-row photos by section and item, once each, skipping pending and video", () => {
    const results = {
      "_default:s1:i1": {
        photos: [
          { key: "a.jpg", croppedKey: "a.cropped.jpg", caption: "Shingles" },
          { key: "", pendingUpload: true, pendingId: "p1" },
          { key: "v.mp4", mediaType: "video" },
        ],
        tabs: { defects: [{ photos: [{ key: "b.jpg" }, { key: "a.jpg" }] }] },
        customComments: { defects: [{ photos: [{ key: "c.jpg", annotatedKey: "c.annotated.png" }] }] },
      },
      "_default:s1:i2": { photos: [] },
      "_default:s2:i3": { photos: [{ key: "d.jpg" }] },
    };
    const groups = collectReusablePhotos(sections, results, null);
    expect(groups.map((g) => [g.sectionTitle, g.itemLabel, g.photos.map((p) => p.key)])).toEqual([
      ["Roof", "Covering", ["a.jpg", "b.jpg", "c.jpg"]],
      ["Attic", "Insulation", ["d.jpg"]],
    ]);
    expect(groups[0].photos[0]).toMatchObject({ croppedKey: "a.cropped.jpg", caption: "Shingles" });
    expect(groups[0].photos[2]).toMatchObject({ annotatedKey: "c.annotated.png" });
  });

  it("CONTROL - an inspection with no stored photos groups to nothing", () => {
    expect(collectReusablePhotos(sections, {}, null)).toEqual([]);
  });
});
