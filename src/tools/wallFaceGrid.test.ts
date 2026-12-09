import { describe, it, expect } from "vitest";
import { FACE_GRIDS, areaWithoutHoles, cutInterval, faceGridLines, guideReach, guideSegments, inflate, openingFromCorners, pullToGuide, snapOnFace, type FaceRect } from "./wallFaceGrid";

const IN = 0.0254;
const metric = FACE_GRIDS.metric, imperial = FACE_GRIDS.imperial;
const face: FaceRect = { left: 0, right: 4, bottom: 0, top: 2.4 };
const size = { length: 4, height: 2.4 };

describe("face grid sizes", () => {
  it("metric: 0.1 m lines, major every 0.5 m; imperial: 6 in lines, major every 2 ft", () => {
    expect(metric.minor * metric.majorEvery).toBeCloseTo(0.5);
    expect(imperial.minor).toBeCloseTo(6 * IN);
    expect(imperial.minor * imperial.majorEvery).toBeCloseTo(24 * IN);
  });
});

describe("cutInterval", () => {
  it("removes covered parts and keeps the rest", () => {
    expect(cutInterval(0, 10, [[2, 3], [5, 7]])).toEqual([[0, 2], [3, 5], [7, 10]]);
    expect(cutInterval(0, 10, [[-1, 4], [8, 12]])).toEqual([[4, 8]]);
    expect(cutInterval(0, 10, [[-1, 11]])).toEqual([]);
    expect(cutInterval(0, 10, [[10, 12]])).toEqual([[0, 10]]);
  });
});

describe("faceGridLines", () => {
  it("draws a line every minor step, measured from the wall's start and bottom", () => {
    const { minor, major } = faceGridLines(face, metric, []);
    const vertical = [...minor, ...major].filter((s) => s[0] === s[2]);
    const horizontal = [...minor, ...major].filter((s) => s[1] === s[3]);
    expect(vertical.length).toBe(41);   // x = 0, 0.1 ... 4.0
    expect(horizontal.length).toBe(25); // y = 0, 0.1 ... 2.4
    expect(major.filter((s) => s[0] === s[2]).map((s) => s[0])).toEqual([0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4]);
    expect(vertical.every((s) => s[1] === 0 && s[3] === 2.4)).toBe(true);
  });

  it("has no grid inside an opening", () => {
    const hole: FaceRect = { left: 1, right: 2, bottom: 0.9, top: 2.1 };
    const { minor, major } = faceGridLines(face, metric, [hole]);
    const all = [...minor, ...major];
    const inside = (x: number, y: number) => x > hole.left + 1e-6 && x < hole.right - 1e-6 && y > hole.bottom + 1e-6 && y < hole.top - 1e-6;
    // no piece of any line has its middle inside the hole
    expect(all.some((s) => inside((s[0] + s[2]) / 2, (s[1] + s[3]) / 2))).toBe(false);
    // the line x = 1.5 is cut in two: below and above the opening
    expect(major.filter((s) => s[0] === 1.5 && s[2] === 1.5)).toEqual([[1.5, 0, 1.5, 0.9], [1.5, 2.1, 1.5, 2.4]]);
    // the lines along the opening's own edges are still drawn
    expect(major.some((s) => s[0] === 1 && s[2] === 1 && s[1] === 0 && s[3] === 2.4)).toBe(true);
  });

  it("fixtures: no grid within the margin of the wall's edges or of an opening", () => {
    const margin = 4 * IN;
    const hole: FaceRect = { left: 1, right: 2, bottom: 0, top: 2 };
    const { minor, major } = faceGridLines(inflate(face, -margin), metric, [inflate(hole, margin)]);
    const all = [...minor, ...major];
    for (const s of all) {
      for (const [x, y] of [[s[0], s[1]], [s[2], s[3]]]) {
        expect(x).toBeGreaterThanOrEqual(margin - 1e-9);
        expect(x).toBeLessThanOrEqual(4 - margin + 1e-9);
        expect(y).toBeGreaterThanOrEqual(margin - 1e-9);
        expect(y).toBeLessThanOrEqual(2.4 - margin + 1e-9);
      }
    }
    expect(all.some((s) => s[0] === 0 || s[1] === 0)).toBe(false);            // nothing on the very edge
    expect(all.some((s) => s[0] === 1 && s[2] === 1 && s[1] < 2)).toBe(false); // nor along the opening's side
  });

  it("an area with no size has no lines", () => {
    expect(faceGridLines({ left: 1, right: 1, bottom: 0, top: 2 }, metric, [])).toEqual({ minor: [], major: [] });
  });
});

describe("areaWithoutHoles", () => {
  const total = (cells: FaceRect[]) => cells.reduce((sum, c) => sum + (c.right - c.left) * (c.top - c.bottom), 0);
  it("a plain face is one rectangle", () => {
    expect(areaWithoutHoles(face, [])).toEqual([face]);
  });
  it("leaves the openings out, even overlapping ones or ones past the edge", () => {
    const window: FaceRect = { left: 1, right: 2, bottom: 1, top: 2 };
    expect(total(areaWithoutHoles(face, [window]))).toBeCloseTo(4 * 2.4 - 1);
    const door: FaceRect = { left: 3, right: 5, bottom: -1, top: 2 }; // sticks out to the right and below
    expect(total(areaWithoutHoles(face, [window, door]))).toBeCloseTo(4 * 2.4 - 1 - 2);
    const overlapping: FaceRect = { left: 1.5, right: 2.5, bottom: 1.5, top: 2.2 };
    expect(total(areaWithoutHoles(face, [window, overlapping]))).toBeCloseTo(4 * 2.4 - 1 - 0.7 + 0.25);
    const cells = areaWithoutHoles(face, [window]);
    expect(cells.some((c) => c.left < 1.5 && c.right > 1.5 && c.bottom < 1.5 && c.top > 1.5)).toBe(false);
  });
});

describe("snapOnFace", () => {
  const fine = 0.001; // meters per pixel: zoomed in, so the pull is small
  it("snaps to the minor grid", () => {
    const s = snapOnFace({ x: 1.234, y: 0.868 }, metric, size, fine);
    expect(s).toEqual({ point: { x: 1.2, y: 0.9 }, kind: "grid" });
  });
  it("major lines pull from further than half a cell, but never past the next line", () => {
    // 0.07 is nearer to the line at 0.1 - but the major line at 0 pulls from 9 px = 0.072 m here
    expect(snapOnFace({ x: 2.07, y: 1.23 }, metric, size, 0.008).point.x).toBe(2);
    // however far the pull, a cursor on the next line stays there
    expect(snapOnFace({ x: 2.1, y: 1.23 }, metric, size, 1).point.x).toBe(2.1);
    expect(snapOnFace({ x: 2.07, y: 1.23 }, metric, size, fine).point.x).toBe(2.1);
  });
  it("says what it caught", () => {
    expect(snapOnFace({ x: 2.01, y: 1.49 }, metric, size, fine).kind).toBe("crossing");
    expect(snapOnFace({ x: 2.01, y: 1.41 }, metric, size, fine).kind).toBe("major");
    expect(snapOnFace({ x: 2.11, y: 1.41 }, metric, size, fine).kind).toBe("grid");
  });
  it("stays on the face, and can reach the wall's far edges even off the grid", () => {
    const odd = { length: 3.97, height: 2.44 };
    expect(snapOnFace({ x: 9, y: 9 }, metric, odd, fine).point).toEqual({ x: 3.97, y: 2.44 });
    expect(snapOnFace({ x: -3, y: -1 }, metric, odd, fine).point).toEqual({ x: 0, y: 0 });
    expect(snapOnFace({ x: 3.96, y: 1 }, metric, odd, fine).point.x).toBe(3.97);
    // a major line beyond the wall's end does not pull
    expect(snapOnFace({ x: 3.97, y: 1 }, metric, odd, 0.01).point.x).toBe(3.97);
  });
  it("imperial: whole half-feet", () => {
    const s = snapOnFace({ x: 1.0, y: 0.95 }, imperial, size, fine);
    expect(s.point.x / (6 * IN)).toBeCloseTo(7);
    expect(s.point.y / (6 * IN)).toBeCloseTo(6);
  });
  it("Ctrl: no snapping", () => {
    expect(snapOnFace({ x: 1.2345, y: 0.8765 }, metric, size, fine, true)).toEqual({ point: { x: 1.2345, y: 0.8765 }, kind: "free" });
    expect(snapOnFace({ x: -1, y: 5 }, metric, size, fine, true).point).toEqual({ x: 0, y: 2.4 });
  });
});

describe("openingFromCorners", () => {
  it("works from any two opposite corners", () => {
    const expected = { distanceAlongWall: 1.5, width: 1, height: 1.2, sillHeight: 0.9 };
    expect(openingFromCorners({ x: 1, y: 0.9 }, { x: 2, y: 2.1 })).toEqual(expected);
    expect(openingFromCorners({ x: 2, y: 2.1 }, { x: 1, y: 0.9 })).toEqual(expected);
    expect(openingFromCorners({ x: 2, y: 0.9 }, { x: 1, y: 2.1 })).toEqual(expected);
  });
});

describe("the fixture's standard-height guide", () => {
  const perPixel = 0.005; // 5 mm of wall per screen pixel
  const snapAt = (x: number, y: number) => snapOnFace({ x, y }, imperial, size, perPixel);
  const guide = 16 * IN; // a receptacle: between the 12 in and the 18 in lines

  it("reaches at least half way to the next grid line, and at most three quarters of it", () => {
    // 4 in below (the 12 in line), 2 in above (the 18 in line)
    const weak = guideReach(guide, imperial, 0);
    expect(weak.below).toBeCloseTo(2 * IN); expect(weak.above).toBeCloseTo(1 * IN);
    const strong = guideReach(guide, imperial, 1);
    expect(strong.below).toBeCloseTo(3 * IN); expect(strong.above).toBeCloseTo(1.5 * IN);
    const between = guideReach(guide, imperial, 2.5 * IN);
    expect(between.below).toBeCloseTo(2.5 * IN); expect(between.above).toBeCloseTo(1.5 * IN);
  });

  it("a guide on a grid line reaches like a major line", () => {
    const reach = guideReach(48 * IN, imperial, 0.01);
    expect(reach.below).toBeCloseTo(3 * IN); expect(reach.above).toBeCloseTo(3 * IN);
    expect(guideReach(48 * IN, imperial, 1).above).toBeCloseTo(0.85 * 6 * IN);
  });

  it("pulls the height onto the guide from within its reach, and leaves the position along the wall on the grid", () => {
    const y = 14 * IN; // the grid alone would say 12 in
    expect(snapAt(1, y).point.y).toBeCloseTo(12 * IN);
    const pulled = pullToGuide(snapAt(1, y), y, guide, imperial, size.height, perPixel);
    expect(pulled.onGuide).toBe(true);
    expect(pulled.point.y).toBeCloseTo(guide);
    expect(pulled.point.x).toBeCloseTo(snapAt(1, y).point.x);
  });

  it("leaves the grid lines next to the guide reachable", () => {
    for (const y of [12 * IN, 12.5 * IN, 17.8 * IN, 18 * IN]) {
      const result = pullToGuide(snapAt(1, y), y, guide, imperial, size.height, perPixel);
      expect(result.onGuide).toBe(false);
      expect(result.point.y).toBeCloseTo(snapAt(1, y).point.y);
    }
  });

  it("does not pull with Ctrl (free), without a guide, or for a guide off the wall", () => {
    const free = snapOnFace({ x: 1, y: guide + 0.01 }, imperial, size, perPixel, true);
    expect(pullToGuide(free, guide + 0.01, guide, imperial, size.height, perPixel)).toMatchObject({ onGuide: false, kind: "free" });
    expect(pullToGuide(snapAt(1, guide), guide, null, imperial, size.height, perPixel).onGuide).toBe(false);
    expect(pullToGuide(snapAt(1, 2.39), 2.39, 3, imperial, size.height, perPixel).onGuide).toBe(false);
  });

  it("the guide line is drawn across the face, cut where nothing can be placed", () => {
    const noGo: FaceRect[] = [{ left: 1, right: 2, bottom: 0, top: 2 }, { left: 3, right: 3.5, bottom: 1, top: 2 }];
    expect(guideSegments(face, 0.4, noGo)).toEqual([[0, 0.4, 1, 0.4], [2, 0.4, 4, 0.4]]);
    expect(guideSegments(face, 1.5, noGo)).toEqual([[0, 1.5, 1, 1.5], [2, 1.5, 3, 1.5], [3.5, 1.5, 4, 1.5]]);
    expect(guideSegments(face, 3, noGo)).toEqual([]); // above the wall
  });
});
