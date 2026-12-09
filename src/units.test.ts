import { describe, it, expect } from "vitest";
import { parseLength, formatArea, formatMeters, formatFeetInches, formatInches, formatSmallLength, parseSmallLength } from "./units";

const m = (s: string, sys: "metric" | "imperial" = "metric") => {
  const r = parseLength(s, sys);
  if (!r.ok) throw new Error(r.error);
  return r.meters;
};

describe("parseLength", () => {
  it("8ft is 2.4384 m", () => {
    expect(m("8ft")).toBeCloseTo(2.4384, 12);
    expect(formatMeters(m("8ft"))).toBe("2.4384 m");
  });
  it("accepts common spellings", () => {
    for (const s of ["8ft", "8 ft", "8'", "8 feet", "96in", '96"', "96 inches", "8ft 0in", "2.4384m", "2438.4 mm", "243.84cm"])
      expect(m(s)).toBeCloseTo(2.4384, 10);
  });
  it("feet and inches", () => {
    expect(m("8' 6\"")).toBeCloseTo(2.5908, 10);
    expect(m("8ft 6in")).toBeCloseTo(2.5908, 10);
    expect(m("8' 6")).toBeCloseTo(2.5908, 10);
    expect(m("5' 6 1/2\"")).toBeCloseTo((66.5) * 0.0254, 10);
    expect(m("1/2 in")).toBeCloseTo(0.0127, 10);
  });
  it("a mixed number with a hyphen (3-1/2), and a hyphen between feet and inches (5'-6\")", () => {
    expect(m("3-1/2in")).toBeCloseTo(3.5 * 0.0254, 10);
    expect(m('3-1/2"')).toBeCloseTo(3.5 * 0.0254, 10);
    expect(m("3-1/2 ft")).toBeCloseTo(3.5 * 0.3048, 10);
    expect(m("3-1/2", "imperial")).toBeCloseTo(3.5 * 0.3048, 10); // bare: the system's default unit
    expect(m("5'-6\"")).toBeCloseTo(66 * 0.0254, 10);
    expect(m("5' - 6\"")).toBeCloseTo(66 * 0.0254, 10);
    expect(m("5'-6")).toBeCloseTo(66 * 0.0254, 10);
    expect(m("5'-6 1/2\"")).toBeCloseTo(66.5 * 0.0254, 10);
    expect(m("5'-6-1/2\"")).toBeCloseTo(66.5 * 0.0254, 10);
    expect(m("5ft-6in")).toBeCloseTo(66 * 0.0254, 10);
    expect(m("-5'-6\"")).toBeCloseTo(-66 * 0.0254, 10); // a leading minus is still a minus
    expect(parseLength("3-1/0in").ok).toBe(false);
    expect(parseLength("3-in").ok).toBe(false);
    expect(parseLength('6"-5\'').ok).toBe(false); // a hyphen only joins feet to inches
  });
  it("bare numbers use the system's default unit", () => {
    expect(m("3")).toBe(3);
    expect(m("3", "imperial")).toBeCloseTo(0.9144, 10);
  });
  it("rejects junk", () => {
    expect(parseLength("abc").ok).toBe(false);
    expect(parseLength("").ok).toBe(false);
    expect(parseLength("8 parsecs").ok).toBe(false);
  });
});

describe("format", () => {
  it("feet-inches", () => {
    expect(formatFeetInches(2.4384)).toBe("8' 0\"");
    expect(formatFeetInches(1)).toBe("3' 3 3/8\"");
    expect(formatFeetInches(66.5 * 0.0254)).toBe("5' 6 1/2\"");
    expect(formatInches(2.4384)).toBe("96 in");
  });
});

describe("small sizes (trim, frames, layers): inches or millimeters", () => {
  const IN = 0.0254;
  it("imperial shows inches only, with fractions to 1/16", () => {
    expect(formatSmallLength(5.5 * IN, "imperial")).toBe("5 1/2 in");
    expect(formatSmallLength(0.75 * IN, "imperial")).toBe("3/4 in");
    expect(formatSmallLength(1.25 * IN, "imperial")).toBe("1 1/4 in");
    expect(formatSmallLength(0.6875 * IN, "imperial")).toBe("11/16 in");
    expect(formatSmallLength(36 * IN, "imperial")).toBe("36 in"); // a foot or more still reads in inches
    expect(formatSmallLength(0, "imperial")).toBe("0 in");
    expect(formatSmallLength(-0.5 * IN, "imperial")).toBe("-1/2 in");
    expect(formatSmallLength(0.999 * IN, "imperial")).toBe("1 in"); // rounding carries into the whole inches
    expect(formatSmallLength(0.01 * IN, "imperial")).toBe("0.01 in"); // too thin for a sixteenth
  });
  it("imperial reads back what it shows, with the in postfix or the inch mark", () => {
    for (const text of ["5 1/2 in", "3/4 in", "15 in", "36 in", '5 1/2"', "5 1/2"]) {
      const r = parseSmallLength(text, "imperial");
      expect(r.ok && r.meters).toBeCloseTo(text.startsWith("5") ? 5.5 * IN : text.startsWith("3/") ? 0.75 * IN : Number(text.split(" ")[0]) * IN, 10);
    }
    expect(formatSmallLength(15 * IN, "imperial")).toBe("15 in");
  });
  it("areas: square feet or square meters", () => {
    expect(formatArea(100 * 0.3048 * 0.3048, "imperial")).toBe("100 sq ft");
    expect(formatArea(5.5 * 0.3048 * 0.3048, "imperial")).toBe("5.5 sq ft");
    expect(formatArea(12.3456, "metric")).toBe("12.35 m\u00b2");
  });
  it("metric shows whole millimeters", () => {
    expect(formatSmallLength(5.5 * IN, "metric")).toBe("140 mm");
    expect(formatSmallLength(0.14, "metric")).toBe("140 mm");
    expect(formatSmallLength(1.2, "metric")).toBe("1200 mm");
    expect(formatSmallLength(0.0005, "metric")).toBe("0.5 mm"); // under 10 mm one decimal is kept
    expect(formatSmallLength(0.006, "metric")).toBe("6 mm");
    expect(formatSmallLength(0, "metric")).toBe("0 mm");
    expect(formatSmallLength(-0.019, "metric")).toBe("-19 mm");
  });
  const s = (text: string, system: "metric" | "imperial") => {
    const r = parseSmallLength(text, system);
    if (!r.ok) throw new Error(r.error);
    return r.meters;
  };
  it("a bare number means inches (imperial) or millimeters (metric)", () => {
    expect(s("5.5", "imperial")).toBeCloseTo(5.5 * IN, 10);
    expect(s("5 1/2", "imperial")).toBeCloseTo(5.5 * IN, 10);
    expect(s("3/4", "imperial")).toBeCloseTo(0.75 * IN, 10);
    expect(s(" 36 ", "imperial")).toBeCloseTo(36 * IN, 10);
    expect(s("140", "metric")).toBeCloseTo(0.14, 10);
    expect(s("12.5", "metric")).toBeCloseTo(0.0125, 10);
    expect(s("-2", "metric")).toBeCloseTo(-0.002, 10);
  });
  it("a mixed number with a hyphen: 3-1/2 is 3 1/2", () => {
    expect(s("3-1/2", "imperial")).toBeCloseTo(3.5 * IN, 10);
    expect(s(" 5-1/4 ", "imperial")).toBeCloseTo(5.25 * IN, 10);
    expect(s("-3-1/2", "imperial")).toBeCloseTo(-3.5 * IN, 10);
    expect(s("3-1/2", "metric")).toBeCloseTo(0.0035, 10);
    for (const system of ["metric", "imperial"] as const) {
      expect(s("3-1/2in", system)).toBeCloseTo(3.5 * IN, 10);
      expect(s('3-1/2"', system)).toBeCloseTo(3.5 * IN, 10);
      expect(s("5'-6\"", system)).toBeCloseTo(66 * IN, 10);
      expect(s("1'-6-1/2\"", system)).toBeCloseTo(18.5 * IN, 10);
    }
    expect(parseSmallLength("3-", "imperial").ok).toBe(false);
    expect(parseSmallLength("3-1", "imperial").ok).toBe(false);
  });
  it("a written unit still works, in either system", () => {
    for (const system of ["metric", "imperial"] as const) {
      expect(s("2ft", system)).toBeCloseTo(0.6096, 10);
      expect(s("5cm", system)).toBeCloseTo(0.05, 10);
      expect(s("0.14 m", system)).toBeCloseTo(0.14, 10);
      expect(s('5 1/2"', system)).toBeCloseTo(5.5 * IN, 10);
      expect(s("1' 6\"", system)).toBeCloseTo(18 * IN, 10);
      expect(s("19 mm", system)).toBeCloseTo(0.019, 10);
    }
  });
  it("what is shown reads back as the same size", () => {
    for (const inches of [0.25, 0.375, 0.6875, 1.5, 3.5, 5.5, 11.25, 36])
      expect(s(formatSmallLength(inches * IN, "imperial"), "imperial")).toBeCloseTo(inches * IN, 10);
    for (const mm of [6, 19, 38, 89, 140, 1200])
      expect(s(formatSmallLength(mm / 1000, "metric"), "metric")).toBeCloseTo(mm / 1000, 10);
  });
  it("rejects junk", () => {
    expect(parseSmallLength("", "imperial").ok).toBe(false);
    expect(parseSmallLength("wide", "imperial").ok).toBe(false);
    expect(parseSmallLength("5 parsecs", "metric").ok).toBe(false);
  });
});
