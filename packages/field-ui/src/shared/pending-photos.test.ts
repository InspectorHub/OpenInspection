// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { countPendingPhotos } from "./pending-photos";

describe("countPendingPhotos (#490)", () => {
  it("counts item photos and custom defect photos still waiting to upload", () => {
    expect(
      countPendingPhotos({
        "_default:s1:i1": {
          photos: [
            { key: "", pendingUpload: true },
            { key: "a.jpg" },
            { key: "", pendingUpload: true },
          ],
          customComments: {
            defects: [
              { id: "d1", photos: [{ key: "", pendingUpload: true }] },
              { id: "d2", photos: [{ key: "b.jpg" }] },
            ],
          },
        },
        "_default:s1:i2": { photos: [{ key: "c.jpg" }] },
      }),
    ).toBe(3);
  });

  it("counts nothing when nothing is pending, and never throws on junk", () => {
    expect(countPendingPhotos({})).toBe(0);
    expect(countPendingPhotos({ "_default:s1:i1": { photos: [{ key: "a.jpg" }] } })).toBe(0);
    expect(countPendingPhotos(null)).toBe(0);
    expect(countPendingPhotos("nope")).toBe(0);
    expect(countPendingPhotos({ "_default:s1:i1": { photos: "nope", customComments: { defects: "nope" } } })).toBe(0);
    // A pending crop/annotate derivative keeps its base key and does not
    // set pendingUpload, so it is not a photo waiting to leave the phone.
    expect(
      countPendingPhotos({ "_default:s1:i1": { photos: [{ key: "a.jpg", pendingUpload: false }] } }),
    ).toBe(0);
  });
});
