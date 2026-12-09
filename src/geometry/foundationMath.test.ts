import { describe, expect, it } from "vitest";
import { cleanPolygon, clipSlab, cylinder, miteredBar, removeCollinear } from "./foundationMath";
import { Tris, openness, solidVolume as volumeOf, clipHalfPlane, insidePolygon, offsetPolygon, polygonArea, prism, rectProfile, splitAtGrade, sweepEdge, sweepRing, wallPiece, type Vec2 } from "./foundationMath";


// An L-shaped house, 40 x 30 ft with a 16 x 12 ft notch out of one corner: five convex corners and one concave one.
const FT = 0.3048;
const L: Vec2[] = [[0, 0], [40 * FT, 0], [40 * FT, 18 * FT], [24 * FT, 18 * FT], [24 * FT, 30 * FT], [0, 30 * FT]];

describe("footprint offsets", () => {
  it("moves every edge by the same distance, in or out, whichever way the outline runs", () => {
    for (const outline of [L, [...L].reverse()]) {
      const inner = offsetPolygon(outline, 0.2);
      // inward: a smaller L, every edge 0.2 m in
      expect(polygonArea(inner)).toBeCloseTo(polygonArea(outline) - 0.2 * (2 * (40 + 30) * FT) + 4 * 0.04, 6);
      const outer = offsetPolygon(outline, -0.2);
      expect(polygonArea(outer)).toBeGreaterThan(polygonArea(outline));
    }
  });
  it("puts the concave corner's offset inside the notch's corner", () => {
    const inner = offsetPolygon(L, 0.2);
    // corner 3 is the concave one (24, 18): moved inward it goes to (24 - 0.2, 18 - 0.2) ft-ish in meters
    expect(inner[3][0]).toBeCloseTo(24 * FT - 0.2, 9);
    expect(inner[3][1]).toBeCloseTo(18 * FT - 0.2, 9);
    expect(inner[0][0]).toBeCloseTo(0.2, 9);
    expect(insidePolygon(L, inner[3])).toBe(true);
  });
  it("clips to a half-plane", () => {
    const half = clipHalfPlane(L, (p) => 20 * FT - p[0]);
    expect(polygonArea(half)).toBeCloseTo(20 * 30 * FT * FT, 6);
  });
});

describe("solids", () => {
  it("a band swept round an L-shape is closed and has exactly the band's volume - no gaps or overlaps at the concave corner", () => {
    const profile = rectProfile(-0.1, 0.3, -0.5, -0.25); // a 16 in footing centered under an 8 in wall
    const g = sweepRing(new Tris(), L, profile).build();
    const band = polygonArea(offsetPolygon(L, -0.1)) - polygonArea(offsetPolygon(L, 0.3));
    expect(volumeOf(g)).toBeCloseTo(band * 0.25, 5);
    expect(openness(g)).toBeLessThan(1e-6);
  });
  it("each edge's piece is closed on its own (mitered ends)", () => {
    for (let i = 0; i < L.length; i++) {
      const g = sweepEdge(new Tris(), L, i, rectProfile(0, 0.2, 0, 1)).build();
      expect(openness(g)).toBeLessThan(1e-6);
      expect(volumeOf(g)).toBeGreaterThan(0);
    }
  });
  it("a prism with a hole and a sloped top is closed", () => {
    const g = prism(new Tris(), L, -0.1, (p) => 0.1 - p[0] * 0.005, [[[1, 1], [1.2, 1], [1.2, 1.2], [1, 1.2]]]).build();
    expect(openness(g)).toBeLessThan(1e-6);
    expect(volumeOf(g)).toBeGreaterThan(0);
  });
  it("a wall piece with holes is closed, and the holes take their volume out", () => {
    const plain = volumeOf(wallPiece(new Tris(), L, 0, 0, 0.2, 0, 2.4).build());
    const holes = [{ u0: 2, u1: 3, y0: 0.5, y1: 1.5 }, { u0: 5, u1: 5.8, y0: 1.6, y1: 2.4 }];
    const g = wallPiece(new Tris(), L, 0, 0, 0.2, 0, 2.4, holes).build();
    expect(openness(g)).toBeLessThan(1e-6);
    expect(volumeOf(g)).toBeCloseTo(plain - 0.2 * (1 * 1 + 0.8 * 0.8), 6);
    // cut at grade (1.0 m) the two pieces still add up, each closed
    const below = wallPiece(new Tris(), L, 0, 0, 0.2, 0, 1.0, holes).build(), above = wallPiece(new Tris(), L, 0, 0, 0.2, 1.0, 2.4, holes).build();
    expect(openness(below)).toBeLessThan(1e-6);
    expect(openness(above)).toBeLessThan(1e-6);
    expect(volumeOf(below) + volumeOf(above)).toBeCloseTo(volumeOf(g), 6);
  });
  it("splits a height range at grade", () => {
    expect(splitAtGrade(-1, 0.5, 0)).toEqual([{ y0: -1, y1: 0, belowGrade: true }, { y0: 0, y1: 0.5, belowGrade: false }]);
    expect(splitAtGrade(-1, -0.5, 0)).toEqual([{ y0: -1, y1: -0.5, belowGrade: true }]);
    expect(splitAtGrade(0.1, 0.5, 0)).toEqual([{ y0: 0.1, y1: 0.5, belowGrade: false }]);
  });
});

describe("clean clipping (round 11)", () => {
  const Lm: Vec2[] = [[-4, -3], [4, -3], [4, 3], [0, 3], [0, 0], [-4, 0]];
  it("a strip of an L keeps no zero-width spike along the cut", () => {
    // Sutherland-Hodgman leaves (0,0) -> (0,3) -> (0,-3): a spike along the concave corner's edge
    const raw = clipHalfPlane(clipHalfPlane(Lm, (p) => p[0] + 2), (p) => -p[0]);
    expect(raw.length).toBe(5);
    const pieces = clipSlab(Lm, (p) => p[0], -2, 0);
    expect(pieces).toEqual([[[-2, -3], [0, -3], [0, 0], [-2, 0]]]);
  });
  it("a strip that cuts a U in two comes out as two pieces, not one joined by a zero-width bridge", () => {
    const U: Vec2[] = [[0, 0], [6, 0], [6, 4], [4, 4], [4, 1], [2, 1], [2, 4], [0, 4]];
    const pieces = clipSlab(U, (p) => p[1], 2, 3);
    expect(pieces.length).toBe(2);
    for (const piece of pieces) expect(polygonArea(piece)).toBeCloseTo(2, 9);
  });
  it("drops straight-through corners and spikes, keeps real ones", () => {
    expect(removeCollinear([[0, 0], [1, 0], [2, 0], [2, 1], [2, 3], [2, 2], [0, 2]])).toEqual([[0, 0], [2, 0], [2, 2], [0, 2]]);
    expect(cleanPolygon(Lm)).toEqual([Lm]);
    expect(cleanPolygon([[0, 0], [1, 0], [0, 0]])).toEqual([]);
  });
});

describe("mitered bars (beams meeting at a corner)", () => {
  it("closes the outside corner with no notch and no overlap", () => {
    const w = 0.2;
    const a = miteredBar([0, 0], [4, 0], w, null, [0, 1]);
    const b = miteredBar([4, 0], [4, 3], w, [-1, 0], null);
    // the outer corner point (4.1, -0.1) belongs to both, on the shared miter line
    expect(a[2][0]).toBeCloseTo(4.1, 9); expect(a[2][1]).toBeCloseTo(-0.1, 9);
    expect(b[3][0]).toBeCloseTo(4.1, 9); expect(b[3][1]).toBeCloseTo(-0.1, 9);
    // areas add up to the band round the centerline: (4 + 3) x w, no overlap
    expect(polygonArea(a) + polygonArea(b)).toBeCloseTo(7 * w, 9);
    // a bar with no neighbor is cut square
    expect(miteredBar([0, 0], [4, 0], w)).toEqual([[0, 0.1], [4, 0.1], [4, -0.1], [0, -0.1]]);
  });
});

describe("cylinder (round piers)", () => {
  it("is smooth round the side, and open where it is told (a split at grade leaves no faces there)", () => {
    const g = cylinder([1, 2], 0.15, 0, 1, 24, true, false);
    const p = g.getAttribute("position"), n = g.getAttribute("normal");
    let atTop = 0;
    for (let i = 0; i < p.count; i += 3) if ([0, 1, 2].every((k) => Math.abs(p.getY(i + k) - 1) < 1e-9) && n.getY(i) > 0.5) atTop++;
    expect(atTop).toBe(0);
    // side normals point straight out from the axis (smooth: the same at a vertex shared by two facets)
    for (let i = 0; i < p.count; i++) if (Math.abs(n.getY(i)) < 1e-9) {
      const rx = p.getX(i) - 1, rz = p.getZ(i) - 2, r = Math.hypot(rx, rz);
      expect(n.getX(i)).toBeCloseTo(rx / r, 6); expect(n.getZ(i)).toBeCloseTo(rz / r, 6);
    }
    const closed = cylinder([0, 0], 0.15, 0, 1, 24);
    expect(openness(closed)).toBeLessThan(1e-9);
    expect(volumeOf(closed)).toBeCloseTo(Math.PI * 0.15 * 0.15 * 1, 2);
  });
});
