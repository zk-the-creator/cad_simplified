import { describe, it, expect } from "vitest";
import { cursorSnap, direction, lockToAxis, snapPoint, type CursorSnapInput } from "./snap";

describe("snapping", () => {
  it("snaps to the grid", () => {
    const s = snapPoint({ x: 1.04, z: -2.26 }, 0.1, [], 0.2);
    expect(s.kind).toBe("grid");
    expect(s.point.x).toBeCloseTo(1.0);
    expect(s.point.z).toBeCloseTo(-2.3);
  });
  it("prefers a nearby wall end, and the nearest one", () => {
    const ends = [{ x: 1.03, z: 2.07 }, { x: 1.2, z: 2.07 }];
    expect(snapPoint({ x: 1.0, z: 2.0 }, 0.1, ends, 0.2)).toEqual({ point: ends[0], kind: "endpoint" });
    expect(snapPoint({ x: 5, z: 5 }, 0.1, ends, 0.2).kind).toBe("grid");
  });
  it("imperial grid step gives whole half-feet", () => {
    const s = snapPoint({ x: 2.45, z: 0 }, 0.1524, [], 0.01);
    expect(s.point.x / 0.3048).toBeCloseTo(8);
  });
  it("locks to the nearer axis", () => {
    expect(lockToAxis({ x: 1, z: 1 }, { x: 4, z: 2 })).toEqual({ x: 4, z: 1 });
    expect(lockToAxis({ x: 1, z: 1 }, { x: 2, z: -4 })).toEqual({ x: 1, z: -4 });
  });
  it("direction", () => {
    expect(direction({ x: 0, z: 0 }, { x: 0, z: -3 })).toEqual({ x: 0, z: -1 });
    expect(direction({ x: 1, z: 1 }, { x: 1, z: 1 })).toBeNull();
  });
});

describe("the drawing cursor (cursorSnap)", () => {
  // A flat view: 100 pixels per meter, the plan's origin at screen (0, 0).
  const base = (over: Partial<CursorSnapInput> = {}): CursorSnapInput => ({
    raw: { x: 1.04, z: 2.02 }, screen: { x: 104, y: 202 }, toScreen: (p) => ({ x: p.x * 100, y: p.z * 100 }),
    metersPerPixel: 0.01, grid: { cell: 1, majorEvery: 5, snap: 0.1 }, ends: [], ctrl: false, ...over,
  });
  it("Ctrl: exactly where the pointer is", () => {
    expect(cursorSnap(base({ ctrl: true, ends: [{ point: { x: 1, z: 2 } }] }))).toEqual({ point: { x: 1.04, z: 2.02 }, kind: "free" });
  });
  it("an end within 12 pixels wins; an anchor at the same spot as an end counts as that end", () => {
    expect(cursorSnap(base({ ends: [{ point: { x: 1.1, z: 2 } }] })).kind).toBe("endpoint");
    expect(cursorSnap(base({ ends: [{ point: { x: 1.1, z: 2 }, y: 3 }] }))).toMatchObject({ kind: "anchor", y: 3 });
    expect(cursorSnap(base({ ends: [{ point: { x: 1.1, z: 2 }, y: 3 }, { point: { x: 1.1, z: 2 } }] })).kind).toBe("endpoint");
    expect(cursorSnap(base({ ends: [{ point: { x: 1.3, z: 2 } }] })).kind).not.toBe("endpoint");
  });
  it("a grid-line crossing pulls the cursor, else the snap grid", () => {
    expect(cursorSnap(base())).toMatchObject({ point: { x: 1, z: 2 }, kind: "intersection", major: false });
    expect(cursorSnap(base({ raw: { x: 1.34, z: 2.32 }, screen: { x: 134, y: 232 } }))).toMatchObject({ point: { x: 1.3, z: 2.3 }, kind: "grid" });
  });
  it("Shift holds the point on the axis through the last point", () => {
    const s = cursorSnap(base({ raw: { x: 3.34, z: 0.2 }, screen: { x: 334, y: 20 }, lockFrom: { x: 0, z: 0 } }));
    expect(s.point).toEqual({ x: 3.3, z: 0 });
    expect(s.kind).toBe("grid");
  });
});
