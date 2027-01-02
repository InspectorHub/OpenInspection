// @vitest-environment happy-dom
import { describe, expect, it, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ItemAttributesPanel } from "./ItemAttributesPanel";

afterEach(cleanup);

describe("ItemAttributesPanel", () => {
  it("labels are associated with their inputs", () => {
    render(
      <ItemAttributesPanel
        itemId="wh"
        attributes={[
          { id: "brand", name: "Brand", type: "text" },
          { id: "year", name: "Year", type: "number" },
          { id: "fuel", name: "Fuel", type: "select", choices: ["Gas", "Electric"] },
        ]}
        values={{ brand: "Rheem", year: 2015, fuel: "Gas" }}
        onChange={() => {}}
      />,
    );
    expect((screen.getByLabelText(/Brand/) as HTMLInputElement).value).toBe("Rheem");
    expect((screen.getByLabelText(/Year/) as HTMLInputElement).value).toBe("2015");
    expect((screen.getByLabelText(/Fuel/) as unknown as HTMLSelectElement).value).toBe("Gas");
  });

  it("a numeric string stored for a number attribute still shows, and edits write numbers", () => {
    const onChange = vi.fn();
    render(
      <ItemAttributesPanel
        itemId="wh"
        attributes={[{ id: "year", name: "Year", type: "number" }]}
        values={{ year: "2015" }}
        onChange={onChange}
      />,
    );
    const input = screen.getByLabelText(/Year/) as HTMLInputElement;
    expect(input.value).toBe("2015");
    fireEvent.change(input, { target: { value: "2016" } });
    expect(onChange).toHaveBeenCalledWith("wh", "year", 2016);
  });
});
