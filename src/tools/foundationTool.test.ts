import { describe, expect, it } from "vitest";
import { builtMessage, chainWouldCross, foundationModeLabel, nextCornerProblem, nextFoundationType, offersPerimeterWalls, revisitsCorner, segmentsTouch } from "./foundationTool";
import { edgeOfPart, foundationElevationTarget, isSlabPart, sleeveFromCorners } from "./foundationAccessTool";
import { createDocument } from "../document/document";
import { FOUNDATION_TYPE_ORDER, newFoundation } from "../document/foundations";

const p = (x: number, z: number) => ({ x, z });

describe("the Foundation Tool's type (Up / Down arrows)", () => {
  it("steps 1 -> 6 and wraps around both ways", () => {
    expect(FOUNDATION_TYPE_ORDER[0]).toBe("slab-thickened-edge");
    expect(nextFoundationType("slab-thickened-edge", 1)).toBe(FOUNDATION_TYPE_ORDER[1]);
    expect(nextFoundationType(FOUNDATION_TYPE_ORDER[5], 1)).toBe(FOUNDATION_TYPE_ORDER[0]);
    expect(nextFoundationType("slab-thickened-edge", -1)).toBe(FOUNDATION_TYPE_ORDER[5]);
  });
  it("the view label says the type with its number, or the Alt mode", () => {
    expect(foundationModeLabel("footprint", "slab-thickened-edge")).toBe("Foundation 1 - Slab-on-grade | Thickened Edge");
    expect(foundationModeLabel("footprint", "pier-and-beam")).toMatch(/^Foundation 6 - /);
    expect(foundationModeLabel("access", "basement")).toBe("Access & Penetrations (Alt)");
  });
});

describe("a footprint being drawn may not cross itself", () => {
  it("crossing segments, touching and collinear overlaps count; a shared end does not", () => {
    expect(segmentsTouch(p(0, 0), p(4, 4), p(0, 4), p(4, 0))).toBe(true);
    expect(segmentsTouch(p(0, 0), p(4, 0), p(4, 0), p(4, 4))).toBe(false);
    expect(segmentsTouch(p(0, 0), p(4, 0), p(2, 0), p(6, 0))).toBe(true);
    expect(segmentsTouch(p(0, 0), p(4, 0), p(2, 0), p(2, 3))).toBe(true);
    expect(segmentsTouch(p(0, 0), p(4, 0), p(0, 1), p(4, 1))).toBe(false);
  });
  it("an L-shape draws and closes; a bow tie does not; folding back on the last side does not", () => {
    const l = [p(0, 0), p(10, 0), p(10, 6), p(5, 6), p(5, 10)];
    expect(chainWouldCross(l, p(0, 10))).toBe(false);
    expect(chainWouldCross([...l, p(0, 10)], p(0, 0))).toBe(false); // closing on the first corner
    expect(chainWouldCross([p(0, 0), p(10, 10), p(10, 0)], p(0, 10))).toBe(true);
    expect(chainWouldCross([p(0, 0), p(10, 0)], p(5, 0))).toBe(true);
    expect(chainWouldCross([p(0, 0), p(10, 0), p(10, 10)], p(10, -5))).toBe(true);
  });
});

describe("only the first corner closes a footprint", () => {
  const chain = [p(0, 0), p(10, 0), p(10, 6), p(5, 6), p(5, 10)];
  it("an earlier corner clicked again is refused at once, like a crossing", () => {
    expect(revisitsCorner(chain, p(10, 0))).toBe(true);
    expect(revisitsCorner(chain, p(10, 6))).toBe(true);
    expect(chainWouldCross(chain, p(10, 6))).toBe(true);
    expect(nextCornerProblem(chain, p(10, 6))).toMatch(/Only the first corner closes/);
  });
  it("the first corner (closing) and a fresh corner are not revisits", () => {
    expect(revisitsCorner(chain, p(0, 0))).toBe(false);
    expect(revisitsCorner(chain, p(0, 10))).toBe(false);
    expect(nextCornerProblem(chain, p(0, 10))).toBeNull();
    expect(nextCornerProblem([p(0, 0), p(10, 10), p(10, 0)], p(0, 10))).toMatch(/cross/);
  });
});

describe("walls along the perimeter", () => {
  it("are offered on every type but a pavement", () => {
    for (const type of FOUNDATION_TYPE_ORDER) expect(offersPerimeterWalls(type)).toBe(type !== "pavement");
    expect(builtMessage("Foundation 1", "basement")).toMatch(/Right-click it to place walls/);
    expect(builtMessage("Foundation 2", "pavement")).not.toMatch(/walls along/);
    expect(builtMessage("Foundation 2", "pavement")).toMatch(/^Foundation 2: Pavement/);
  });
});

describe("Access & Penetrations", () => {
  it("a sleeve spans the square toward the pointer, its side the larger distance", () => {
    expect(sleeveFromCorners(p(1, 1), p(1.2, 1.1))).toEqual({ point: p(1.1, 1.1), width: 0.2 });
    expect(sleeveFromCorners(p(1, 1), p(0.9, 0.8))).toEqual({ point: p(0.9, 0.9), width: 0.2 });
  });
  it("reads the edge a part belongs to, and the slab", () => {
    expect(edgeOfPart("wall:edge-3")).toBe("edge-3");
    expect(edgeOfPart("footing:edge-3")).toBe("edge-3");
    expect(edgeOfPart("vent:edge-3:2")).toBe("edge-3");
    expect(edgeOfPart("slab")).toBeNull();
    expect(isSlabPart("slab")).toBe(true);
    expect(isSlabPart("section:2")).toBe(true);
    expect(isSlabPart("wall:edge-1")).toBe(false);
  });
  it("a foundation wall's elevation looks at the edge from outside (exterior) or inside, the wall's thickness in", () => {
    const doc = createDocument();
    const f = newFoundation(doc, doc.stories[0].id, "basement", [p(0, 0), p(10, 0), p(10, -8), p(0, -8)]);
    const edge = f.footprint[0].edgeId; // from the first corner of the counter-clockwise outline
    const outside = foundationElevationTarget(doc, f, edge, "exterior")!;
    const inside = foundationElevationTarget(doc, f, edge, "interior")!;
    expect(outside.height).toBeGreaterThan(2);
    expect(outside.width).toBeCloseTo(Math.hypot(f.footprint[1].x - f.footprint[0].x, f.footprint[1].z - f.footprint[0].z));
    expect(outside.normal.x).toBeCloseTo(-inside.normal.x);
    expect(outside.normal.z).toBeCloseTo(-inside.normal.z);
    // the interior face's middle is the wall's thickness inward of the exterior face's
    const d = Math.hypot(outside.center.x - inside.center.x, outside.center.z - inside.center.z);
    expect(d).toBeCloseTo(f.wall.thickness);
    expect(foundationElevationTarget(doc, newFoundation(doc, doc.stories[0].id, "pavement", [p(20, 0), p(24, 0), p(24, -6), p(20, -6)]), "x", "exterior")).toBeNull();
  });
});
