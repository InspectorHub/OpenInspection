import { describe, expect, it } from "vitest";
import { renderTemplate } from "./mustache";

// The field-ui mirror of server/lib/mustache.ts: the editor preview and the
// report pipeline must substitute the same tokens, serial included.
describe("renderTemplate (field-ui mirror)", () => {
  it("substitutes the equipment serial attribute", () => {
    expect(
      renderTemplate("{{brand}} {{model}} (serial {{serial}})", {
        brand: "Acme",
        model: "WH-50",
        serial: "S123",
      }),
    ).toBe("Acme WH-50 (serial S123)");
  });

  it("leaves a missing serial as the literal token for the publish gate", () => {
    expect(renderTemplate("serial {{serial}}", { serial: null })).toBe("serial {{serial}}");
  });
});
