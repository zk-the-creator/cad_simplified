// Snapping for the drawing tools. Pure functions on plan points.
import type { PlanPoint } from "../document/types";

export type SnapKind = "endpoint" | "intersection" | "grid" | "free";
export interface SnapResult { point: PlanPoint; kind: SnapKind }

export const distance = (a: PlanPoint, b: PlanPoint): number => Math.hypot(a.x - b.x, a.z - b.z);

/** A coordinate tidied to a whole number of micrometers, so saved files stay readable (0.3, not 0.30000000000000004). */
export const tidy = (v: number): number => Number(v.toFixed(6)) + 0;
export const tidyPoint = (p: PlanPoint): PlanPoint => ({ x: tidy(p.x), z: tidy(p.z) });

const roundTo = (v: number, step: number) => tidy(Math.round(v / step) * step);

/** The nearest crossing of grid lines (every `cell` meters), and whether it is on a major line in both directions. */
export function nearestIntersection(raw: PlanPoint, cell: number, majorEvery: number): { point: PlanPoint; major: boolean } {
  const ix = Math.round(raw.x / cell), iz = Math.round(raw.z / cell);
  return { point: { x: tidy(ix * cell), z: tidy(iz * cell) }, major: ix % majorEvery === 0 && iz % majorEvery === 0 };
}

/**
 * Snap a raw pointer position: to a nearby existing point first (wall ends), otherwise to the grid.
 * @param tolerance how close (in meters) the pointer must be to an existing point to catch it
 */
export function snapPoint(raw: PlanPoint, gridStep: number, endpoints: PlanPoint[], tolerance: number): SnapResult {
  let best: PlanPoint | null = null;
  let bestDistance = tolerance;
  for (const p of endpoints) {
    const d = distance(raw, p);
    if (d <= bestDistance) { best = p; bestDistance = d; }
  }
  if (best) return { point: { x: best.x, z: best.z }, kind: "endpoint" };
  return { point: { x: roundTo(raw.x, gridStep), z: roundTo(raw.z, gridStep) }, kind: "grid" };
}

/** Keep a point on the X or Z axis through `start`, whichever the pointer is closer to. */
export function lockToAxis(start: PlanPoint, p: PlanPoint): PlanPoint {
  return Math.abs(p.x - start.x) >= Math.abs(p.z - start.z) ? { x: p.x, z: start.z } : { x: start.x, z: p.z };
}

/** Unit direction from a to b, or null when they coincide. */
export function direction(a: PlanPoint, b: PlanPoint): PlanPoint | null {
  const d = distance(a, b);
  return d > 1e-9 ? { x: (b.x - a.x) / d, z: (b.z - a.z) / d } : null;
}


// ---------- the drawing cursor (Wall Tool style) ----------

/** What the cursor of a plan-drawing tool caught: an end of this story, an anchor (another story's end), a grid-line crossing, the grid, or nothing (Ctrl). */
export type CursorSnapKind = SnapKind | "anchor";

/** A point the cursor can catch. `y` set = an anchor drawn at that world height (e.g. the top of a wall on the story below); unset = on the drawing plane. */
export interface CursorEnd { point: PlanPoint; y?: number }

export interface CursorSnapInput {
  /** The pointer on the drawing plane. */
  raw: PlanPoint;
  /** The pointer in viewport pixels. */
  screen: { x: number; y: number };
  /** Where a plan point (at world height y, or on the drawing plane) is on screen. */
  toScreen: (p: PlanPoint, y?: number) => { x: number; y: number };
  /** Meters per screen pixel at the pointer. */
  metersPerPixel: number;
  grid: { cell: number; majorEvery: number; snap: number };
  /** Ends that can be caught. Ends on the plane come first and win a tie with an anchor at the same point. */
  ends: CursorEnd[];
  /** Ctrl: no snapping at all. */
  ctrl: boolean;
  /** Shift axis lock through this point (the last point placed), or null. */
  lockFrom?: PlanPoint | null;
}

export interface CursorSnap { point: PlanPoint; kind: CursorSnapKind; major?: boolean; /** The anchor's height, to draw the dot on it. */ y?: number }

/** How close (in screen pixels) the pointer must be to an end to catch it. */
export const ENDPOINT_SNAP_PIXELS = 12;
/**
 * The pull of grid-line crossings (screen pixels): the cursor jumps to a crossing from this far away, further for
 * a crossing of two major lines - but never so far that the snap points next to a crossing can no longer be reached.
 */
export const INTERSECTION_PULL = { cell: 8, major: 14 };

/**
 * The Wall Tool's cursor rule, for any tool that draws on the plan (the Foundation Tool uses it): Ctrl = the raw
 * point; else the nearest end within ENDPOINT_SNAP_PIXELS (an anchor that has an own end on it counts as that end),
 * else a grid-line crossing within its pull, else the snap grid. Shift (lockFrom) then holds the point on the X or
 * Z axis through the last point, keeping the snapped distance along it.
 */
export function cursorSnap(input: CursorSnapInput): CursorSnap {
  const { raw, screen, toScreen, grid, ends, ctrl, lockFrom } = input;
  let snap: CursorSnap;
  if (ctrl) snap = { point: tidyPoint(raw), kind: "free" };
  else {
    const pixels = (p: PlanPoint, y?: number) => { const s = toScreen(p, y); return Math.hypot(s.x - screen.x, s.y - screen.y); };
    let nearest: CursorEnd | null = null, nearestPixels = Infinity;
    for (const end of ends) {
      const d = pixels(end.point, end.y);
      if (d <= ENDPOINT_SNAP_PIXELS && d < nearestPixels) { nearest = end; nearestPixels = d; }
    }
    if (nearest && nearest.y !== undefined) {
      const p = nearest.point;
      const own = ends.find((e) => e.y === undefined && Math.abs(e.point.x - p.x) < 1e-6 && Math.abs(e.point.z - p.z) < 1e-6);
      if (own) nearest = own;
    }
    if (nearest) snap = { point: { x: nearest.point.x, z: nearest.point.z }, kind: nearest.y === undefined ? "endpoint" : "anchor", y: nearest.y };
    else {
      const crossing = nearestIntersection(raw, grid.cell, grid.majorEvery);
      const perPixel = input.metersPerPixel;
      const pull = Math.min(crossing.major ? INTERSECTION_PULL.major : INTERSECTION_PULL.cell, 1.4 * grid.snap / perPixel, 0.45 * grid.cell / perPixel);
      snap = pixels(crossing.point) <= pull ? { point: crossing.point, kind: "intersection", major: crossing.major } : snapPoint(raw, grid.snap, [], 0);
    }
  }
  if (lockFrom) {
    const onAxis = lockToAxis(lockFrom, raw);
    const alongX = onAxis.z === lockFrom.z;
    const point = alongX ? { x: snap.point.x, z: lockFrom.z } : { x: lockFrom.x, z: snap.point.z };
    // Only an end snap if the locked point really is that end, not just level with it.
    const onEnd = point.x === snap.point.x && point.z === snap.point.z;
    return { point, kind: ctrl ? "free" : onEnd ? snap.kind : "grid", major: snap.major, y: onEnd ? snap.y : undefined };
  }
  return snap;
}
