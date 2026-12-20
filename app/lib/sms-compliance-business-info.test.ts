import { describe, expect, it } from "vitest";
import {
  normalizeContactPhone,
  normalizeWebsite,
  toSmsComplianceBusinessInfo,
  validateSmsComplianceBusinessFields,
  type SmsComplianceBusinessFields,
} from "./sms-compliance-business-info";

const COMPLETE: SmsComplianceBusinessFields = {
  legalName: "Acme Inspection LLC",
  address: "123 Main St",
  repName: "Jane Smith",
  email: "jane@acme.example.com",
  areaCode: "415",
  city: "Springfield",
  state: "IL",
  zip: "62701",
  website: "acme.example.com",
  contactPhone: "(217) 555-0100",
};

const SPARSE: SmsComplianceBusinessFields = {
  ...COMPLETE,
  email: "",
  areaCode: "",
  city: "",
  state: "",
  zip: "",
  website: "",
  contactPhone: "",
};

describe("validateSmsComplianceBusinessFields", () => {
  it("accepts complete details on both channels", () => {
    expect(validateSmsComplianceBusinessFields(COMPLETE, "sp10dlc")).toEqual({});
    expect(validateSmsComplianceBusinessFields(COMPLETE, "tollfree")).toEqual({});
  });

  it("does not require the structured fields for a local number", () => {
    expect(validateSmsComplianceBusinessFields(SPARSE, "sp10dlc")).toEqual({});
  });

  it("requires city, state, ZIP, website, contact phone and email for toll-free", () => {
    expect(validateSmsComplianceBusinessFields(SPARSE, "tollfree")).toEqual({
      email: "required",
      city: "required",
      state: "required",
      zip: "required",
      website: "required",
      contactPhone: "required",
    });
  });

  it("requires the representative's full name for toll-free only", () => {
    const fields = { ...COMPLETE, repName: "Jane" };
    expect(validateSmsComplianceBusinessFields(fields, "tollfree")).toEqual({ repName: "rep_full_name" });
    expect(validateSmsComplianceBusinessFields(fields, "sp10dlc")).toEqual({});
  });

  it("rejects malformed values on either channel", () => {
    const fields = {
      ...COMPLETE,
      email: "not-an-email",
      zip: "6270",
      website: "not a website",
      contactPhone: "555-0100",
    };
    const expected = { email: "email", zip: "zip", website: "website", contactPhone: "contact_phone" };
    expect(validateSmsComplianceBusinessFields(fields, "sp10dlc")).toEqual(expected);
    expect(validateSmsComplianceBusinessFields(fields, "tollfree")).toEqual(expected);
  });

  it("accepts a ZIP+4", () => {
    expect(validateSmsComplianceBusinessFields({ ...COMPLETE, zip: "62701-1234" }, "tollfree")).toEqual({});
  });
});

describe("normalizeWebsite", () => {
  it("adds https to a bare domain and keeps an explicit scheme", () => {
    expect(normalizeWebsite("acme.example.com")).toBe("https://acme.example.com/");
    expect(normalizeWebsite("http://acme.example.com/about")).toBe("http://acme.example.com/about");
  });

  it("rejects values that are not public web addresses", () => {
    expect(normalizeWebsite("")).toBeNull();
    expect(normalizeWebsite("not a website")).toBeNull();
    expect(normalizeWebsite("localhost")).toBeNull();
    expect(normalizeWebsite("ftp://acme.example.com")).toBeNull();
  });
});

describe("normalizeContactPhone", () => {
  it("normalizes common US formats to E.164", () => {
    expect(normalizeContactPhone("(217) 555-0100")).toBe("+12175550100");
    expect(normalizeContactPhone("2175550100")).toBe("+12175550100");
    expect(normalizeContactPhone("1-217-555-0100")).toBe("+12175550100");
    expect(normalizeContactPhone("+44 20 7946 0958")).toBe("+442079460958");
  });

  it("rejects values that cannot be a phone number", () => {
    expect(normalizeContactPhone("")).toBeNull();
    expect(normalizeContactPhone("555-0100")).toBeNull();
    expect(normalizeContactPhone("call me")).toBeNull();
  });
});

describe("toSmsComplianceBusinessInfo", () => {
  it("trims, normalizes website and contact phone, and keeps every field", () => {
    expect(toSmsComplianceBusinessInfo({ ...COMPLETE, city: " Springfield " })).toEqual({
      legalName: "Acme Inspection LLC",
      address: "123 Main St",
      repName: "Jane Smith",
      email: "jane@acme.example.com",
      areaCode: "415",
      city: "Springfield",
      state: "IL",
      zip: "62701",
      website: "https://acme.example.com/",
      contactPhone: "+12175550100",
    });
  });

  it("omits blank optional fields entirely", () => {
    expect(toSmsComplianceBusinessInfo(SPARSE)).toEqual({
      legalName: "Acme Inspection LLC",
      address: "123 Main St",
      repName: "Jane Smith",
    });
  });
});
