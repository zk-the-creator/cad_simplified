import { describe, expect, it } from "vitest";
import { sectionSvg, spreadLabels, wrapName } from "./foundationPreview";
import type { FoundationSection } from "../geometry/foundationSection";

const IN = 0.0254;
/** A stem-wall foundation cut across its east edge: footing, wall, slab, earth, and a wall above hanging 2 in over. */
function stemWall(offset = 2 * IN): FoundationSection {
  const rect = (x0: number, x1: number, y0: number, y1: number): [number, number][] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  return {
    edgeId: "e-1", edgeName: "East foundation wall",
    shapes: [
      { part: null, label: "Earth", kind: "earth", points: rect(-0.6, 1.5, -0.6, -0.1) },
      { part: "footing:e-1", label: "Perimeter Footing - East foundation wall", kind: "concrete", points: rect(-0.1, 0.3, -0.6, -0.4) },
      { part: "wall:e-1", label: "Foundation Wall", kind: "concrete", points: rect(0, 0.2, -0.4, 0.2) },
      { part: "slab", label: "Slab", kind: "concrete", points: rect(0.2, 1.5, 0.1, 0.2) },
      { part: null, label: "2x6 wood studs", kind: "wall-core", points: rect(-offset, 0.14 - offset, 0.2, 1.1) },
      { part: null, label: "3/4 in lap siding", kind: "wall-layer", points: rect(-offset - 0.02, -offset, 0.2, 1.1) },
    ],
    lines: [{ label: "Grade", y: -0.1, kind: "grade" }, { label: "Story 1 floor", y: 0.2, kind: "floor" }],
    dims: [{ label: "Footing below grade", x: -0.3, y0: -0.6, y1: -0.1, value: 0.5 }],
    wallAbove: { wallId: "wall-3", label: "Wall 3", bottom: 0.2, top: 2.6, layers: [], coreOuter: -offset, coreInner: 0.14 - offset, offset, overhang: offset > IN / 4, message: offset > IN / 4 ? "Wall 3 extends 2 in beyond its support (East foundation wall)" : null },
    offset,
    xMin: -0.6, xMax: 1.5, yMin: -0.6, yMax: 1.1,
    broken: true,
  } as FoundationSection;
}
const format = { len: (m: number) => `${Math.round(m / IN)} in`, small: (m: number) => `${Math.round(m / IN)} in` };

describe("the section preview", () => {
  it("draws every shape, names each part once (not the earth), and the grade and floor lines", () => {
    const svg = sectionSvg(stemWall(), format);
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg.match(/<polygon/g)!.length).toBe(6);
    expect(svg).not.toContain(">3/4 in lap siding</text>"); // the wall above is named once, by its name
    expect(svg).not.toContain("East foundation wall</text>"); // the edge is the one the section is across
    for (const label of ["Perimeter Footing", "Foundation Wall", "Slab", "Wall 3", "Grade", "Story 1 floor"]) expect(svg).toContain(`>${label}</text>`);
    expect(svg).not.toContain(">Earth</text>");
    expect(svg).toContain('data-line="grade"');
    expect(svg).toContain('data-part="footing:e-1"');
  });
  it("writes the dimensions' values and marks a wall hanging over its support in red", () => {
    const svg = sectionSvg(stemWall(), format);
    expect(svg).toContain(">20 in</text>"); // 0.5 m below grade
    expect(svg).toContain('class="offset" stroke="#c62828"');
    expect(svg).toContain(">2 in</text>");
  });
  it("leaves the offset mark out when the wall stands flush on its support", () => {
    expect(sectionSvg(stemWall(0), format)).not.toContain('class="offset"');
  });
  it("escapes names", () => {
    const s = stemWall();
    s.shapes[1].label = "A <b> & \"c\"";
    expect(sectionSvg(s, format)).toContain("A &lt;b&gt; &amp; &quot;c&quot;");
  });
});

/** The texts of a drawing with their boxes, estimated the way the layout estimates them (0.58 em a character, bold wider). */
function texts(svg: string) {
  return [...svg.matchAll(/<text ([^>]*)>(?:<title>[^<]*<\/title>)?([^<]*)<\/text>/g)].map(([, attrs, text]) => {
    const num = (name: string) => Number(new RegExp(`\\b${name}="([-\\d.]+)"`).exec(attrs)?.[1] ?? NaN);
    const size = Number(/font-size="([\d.]+)"/.exec(attrs)?.[1] ?? 8.5), bold = /font-weight="700"/.test(attrs);
    const width = text.length * (bold ? 0.74 : 0.58) * size, x = num("x"), y = num("y");
    const upright = /rotate\(-90/.test(attrs), anchor = /text-anchor="(\w+)"/.exec(attrs)?.[1] ?? "start";
    const box = upright ? { x0: x - size, x1: x, y0: y - width / 2, y1: y + width / 2 }
      : { x0: anchor === "end" ? x - width : anchor === "middle" ? x - width / 2 : x, x1: anchor === "end" ? x : anchor === "middle" ? x + width / 2 : x + width, y0: y - size * 0.75, y1: y + size * 0.2 };
    return { text, box, x };
  });
}
const overlaps = (list: ReturnType<typeof texts>) => {
  const out: string[] = [];
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const a = list[i].box, b = list[j].box;
    if (a.x0 < b.x1 - 0.5 && b.x0 < a.x1 - 0.5 && a.y0 < b.y1 - 0.5 && b.y0 < a.y1 - 0.5) out.push(`${list[i].text} / ${list[j].text}`);
  }
  return out;
};

/** A monolithic slab cut across its edge: the crowded case - a 6 in dimension above grade right on top of a 12 in one below it. */
function thickenedEdge(): FoundationSection {
  const rect = (x0: number, x1: number, y0: number, y1: number): [number, number][] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  return {
    edgeId: "e-1", edgeName: "East slab edge",
    shapes: [
      { part: null, label: "Earth", kind: "earth", points: rect(-0.76, 2.4, -0.6, 0) },
      { part: "thickened-edge", label: "Thickened Edge", kind: "concrete", points: [[0, -0.152], [0, 0.152], [0.5, 0.152], [0.5, 0.05], [0.3, -0.152]] },
      { part: "slab", label: "Slab", kind: "concrete", points: rect(0.3, 2.4, 0.05, 0.152) },
      { part: null, label: "2x4 studs", kind: "wall-core", points: rect(0, 0.09, 0.152, 1.0) },
    ],
    lines: [{ label: "Grade", y: 0, kind: "grade" }, { label: "Story 1 floor", y: 0.152, kind: "floor" }, { label: "Top of foundation wall", y: 0.1, kind: "top" }],
    dims: [
      { label: "Slab above grade", x: -6 * IN, y0: 0, y1: 0.152, value: 0.152 },
      { label: "Edge below grade", x: -4 * IN, y0: -0.152, y1: 0, value: 0.152 },
    ],
    wallAbove: null, offset: null,
    xMin: -0.76, xMax: 2.4, yMin: -0.6, yMax: 1.0, broken: true,
  } as FoundationSection;
}

describe("the layout of the section preview", () => {
  const feet = { len: (m: number) => `${Math.floor(m / 0.3048)}' ${Math.round((m % 0.3048) / IN)}"`, small: (m: number) => `${Math.round(m / IN)} in` };
  const meters = { len: (m: number) => `${m.toFixed(4)} m`, small: (m: number) => `${Math.round(m * 1000)} mm`, short: (m: number) => `${Number(m.toFixed(2))} m` };
  it("names the level lines in the column, not on the drawing", () => {
    for (const svg of [sectionSvg(stemWall(), format), sectionSvg(thickenedEdge(), feet)]) {
      const list = texts(svg);
      const col = Math.min(...list.filter((t) => /Grade|floor/.test(t.text)).map((t) => t.x));
      expect(col).toBeGreaterThan(150);
      for (const name of ["Slab", "Grade", "Story 1 floor"]) expect(list.find((t) => t.text === name)!.x).toBe(col);
    }
  });
  it("writes nothing over anything else, in either unit system, however crowded", () => {
    for (const f of [format, feet, meters]) for (const s of [stemWall(), stemWall(0), thickenedEdge()]) {
      expect(overlaps(texts(sectionSvg(s, f)))).toEqual([]);
    }
  });
  it("wraps a name too long for the column", () => {
    expect(wrapName("Slab", 76)).toEqual(["Slab"]);
    expect(wrapName("Top of foundation wall", 76)).toEqual(["Top of foundation", "wall"]);
    const list = texts(sectionSvg(thickenedEdge(), feet)).map((t) => t.text);
    expect(list).toEqual(expect.arrayContaining(["Top of foundation", "wall"]));
  });
  it("leaves a value out of the drawing when there is no room for it, keeping it on the line's tooltip", () => {
    const s = thickenedEdge();
    s.dims.push({ label: "Squeezed", x: 0.4, y0: 0.06, y1: 0.14, value: 1234.5 });
    // (a value wider than the whole drawing fits nowhere)
    const svg = sectionSvg(s, { ...meters, short: (m) => (m > 1000 ? "a value far too long to fit anywhere on this drawing" : meters.short(m)) });
    expect(svg).toContain("<title>Squeezed: 1234.5000 m</title>");
    expect(svg).not.toContain("far too long");
    expect(svg).toContain(">0.15 m</text>");
  });
  it("writes a pavement's thickness and slope under its name", () => {
    const s = thickenedEdge();
    s.shapes = [s.shapes[0], { part: "section:0", label: "Pavement Section 1", kind: "concrete", points: [[0, 0.05], [2.4, 0.0], [2.4, 0.1], [0, 0.15]] }];
    const list = texts(sectionSvg(s, feet, "p", { pavement: { thickness: 4 * IN, slope: 0.02, fall: 0.05 } })).map((t) => t.text);
    expect(list).toEqual(expect.arrayContaining(["Pavement Section", "4 in thick", "2 % slope"]));
  });
});

describe("the names in the column", () => {
  it("leave out the edge, the numbers of repeated parts and 'beyond'", async () => {
    const { shortLabel } = await import("./foundationPreview");
    expect(shortLabel("Perimeter Footing - East foundation wall")).toBe("Perimeter Footing");
    expect(shortLabel("Pier 28 (beyond)")).toBe("Pier");
    expect(shortLabel("Pier 3 footing")).toBe("Pier footing");
    expect(shortLabel("Slab")).toBe("Slab");
  });
});

describe("spreading the names of the parts", () => {
  it("keeps them apart by the gap, in the order of the parts they name", () => {
    const at = spreadLabels([50, 52, 51, 120], 10, 0, 200);
    const sorted = [...at].sort((a, b) => a - b);
    for (let i = 1; i < sorted.length; i++) expect(sorted[i] - sorted[i - 1]).toBeGreaterThanOrEqual(10 - 1e-9);
    expect(at[0]).toBeLessThan(at[2]);
    expect(at[2]).toBeLessThan(at[1]);
    expect(at[3]).toBe(120);
  });
  it("stays inside the drawing, pushing up from the bottom", () => {
    const at = spreadLabels([195, 196, 197], 10, 0, 200);
    expect(Math.max(...at)).toBeLessThanOrEqual(200);
    expect(Math.min(...at)).toBeGreaterThanOrEqual(0);
  });
});
