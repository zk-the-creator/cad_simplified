// The grid on a wall's face, used by the Wall Tool's Openings and Fixtures modes. Pure functions on
// face coordinates: x = distance along the wall from its start, y = height above the wall's bottom (meters).
import type { UnitSystem } from "../units";
import { tidy } from "./snap";

const IN = 0.0254;

export interface FacePoint { x: number; y: number }
/** A rectangle on the face. */
export interface FaceRect { left: number; right: number; bottom: number; top: number }
/** One straight piece of a grid line: [x1, y1, x2, y2]. */
export type FaceSegment = [number, number, number, number];

export interface FaceGrid {
  /** Distance between grid lines; also the snap step. */
  minor: number;
  /** Every this many lines is a major (heavier) one. */
  majorEvery: number;
}

/**
 * The face grid is finer than the floor grid - openings and receptacles are placed to the inch, not the foot.
 * Metric: a line every 0.1 m, heavier every 0.5 m. Imperial: every 6 in, heavier every 2 ft.
 */
export const FACE_GRIDS: Record<UnitSystem, FaceGrid> = {
  metric: { minor: 0.1, majorEvery: 5 },
  imperial: { minor: 6 * IN, majorEvery: 4 },
};

/**
 * How far (screen pixels) a major grid line reaches for the cursor. A minor line catches the cursor from
 * half a cell away; a major line from a little further, so round positions are the easy ones to hit.
 */
export const FACE_PULL_PIXELS = 9;
/** A major line never reaches as far as the next minor line, so every snap point stays reachable. */
const MAX_PULL_CELLS = 0.85;

const EPS = 1e-9;

/** The rectangle grown by `by` on all four sides (shrunk if negative). */
export const inflate = (r: FaceRect, by: number): FaceRect => ({ left: r.left - by, right: r.right + by, bottom: r.bottom - by, top: r.top + by });

/** Whether the point is inside the rectangle; a point exactly on the edge is outside. */
export const strictlyInside = (r: FaceRect, p: FacePoint): boolean =>
  p.x > r.left + EPS && p.x < r.right - EPS && p.y > r.bottom + EPS && p.y < r.top - EPS;

/** The parts of [from, to] not covered by any of the (open) intervals. */
export function cutInterval(from: number, to: number, cuts: [number, number][]): [number, number][] {
  let kept: [number, number][] = [[from, to]];
  for (const [a, b] of cuts) {
    const next: [number, number][] = [];
    for (const [s, e] of kept) {
      if (b <= s + EPS || a >= e - EPS) { next.push([s, e]); continue; }
      if (a > s + EPS) next.push([s, a]);
      if (b < e - EPS) next.push([b, e]);
    }
    kept = next;
  }
  return kept;
}

/**
 * The grid lines on a face: every `grid.minor`, measured from the wall's start and bottom, drawn only
 * inside `area` and never across a hole (an opening has no wall to put a grid on).
 * Lines that run along the edge of the area or of a hole are drawn: they outline where one can place.
 * @param area where the grid may be (the whole face, or the face less an edge margin)
 * @param holes rectangles without grid (rough openings, grown by the margin where one applies)
 */
export function faceGridLines(area: FaceRect, grid: FaceGrid, holes: FaceRect[]): { minor: FaceSegment[]; major: FaceSegment[] } {
  const minor: FaceSegment[] = [], major: FaceSegment[] = [];
  if (area.right - area.left <= EPS || area.top - area.bottom <= EPS) return { minor, major };
  const indices = (from: number, to: number) => {
    const list: number[] = [];
    for (let i = Math.ceil(from / grid.minor - 1e-6); i * grid.minor <= to + 1e-6 * grid.minor; i++) list.push(i);
    return list;
  };
  for (const i of indices(area.left, area.right)) {
    const x = tidy(i * grid.minor);
    const cuts = holes.filter((h) => x > h.left + EPS && x < h.right - EPS).map((h): [number, number] => [h.bottom, h.top]);
    for (const [a, b] of cutInterval(area.bottom, area.top, cuts)) (i % grid.majorEvery === 0 ? major : minor).push([x, a, x, b]);
  }
  for (const j of indices(area.bottom, area.top)) {
    const y = tidy(j * grid.minor);
    const cuts = holes.filter((h) => y > h.bottom + EPS && y < h.top - EPS).map((h): [number, number] => [h.left, h.right]);
    for (const [a, b] of cutInterval(area.left, area.right, cuts)) (j % grid.majorEvery === 0 ? major : minor).push([a, y, b, y]);
  }
  return { minor, major };
}

/**
 * The area less the holes, as rectangles (for tinting the part of a face one can place on). The area is
 * cut along every hole edge, so holes may overlap each other or stick out past the area.
 */
export function areaWithoutHoles(area: FaceRect, holes: FaceRect[]): FaceRect[] {
  if (area.right - area.left <= EPS || area.top - area.bottom <= EPS) return [];
  const cutsAt = (from: number, to: number, values: number[]) =>
    [...new Set([from, to, ...values.filter((v) => v > from + EPS && v < to - EPS)])].sort((a, b) => a - b);
  const xs = cutsAt(area.left, area.right, holes.flatMap((h) => [h.left, h.right]));
  const ys = cutsAt(area.bottom, area.top, holes.flatMap((h) => [h.bottom, h.top]));
  const cells: FaceRect[] = [];
  for (let j = 0; j + 1 < ys.length; j++) {
    // Cells of a row that touch are joined, so a plain wall is one rectangle per row.
    let open: FaceRect | null = null;
    for (let i = 0; i + 1 < xs.length; i++) {
      const center = { x: (xs[i] + xs[i + 1]) / 2, y: (ys[j] + ys[j + 1]) / 2 };
      if (holes.some((h) => strictlyInside(h, center))) { open = null; continue; }
      if (open) open.right = xs[i + 1];
      else cells.push((open = { left: xs[i], right: xs[i + 1], bottom: ys[j], top: ys[j + 1] }));
    }
  }
  return cells;
}

/** One coordinate snapped to the grid, with the major lines pulling from further than half a cell. */
function snapAxis(v: number, max: number, grid: FaceGrid, pull: number): { value: number; major: boolean } {
  const majorStep = grid.minor * grid.majorEvery;
  const nearestMajor = Math.round(v / majorStep) * majorStep;
  const reach = Math.min(Math.max(pull, grid.minor / 2), MAX_PULL_CELLS * grid.minor);
  if (Math.abs(v - nearestMajor) <= reach && nearestMajor >= -EPS && nearestMajor <= max + EPS) return { value: tidy(nearestMajor), major: true };
  // Otherwise the nearest line - or the wall's far edge, which is rarely on a line but must be reachable.
  let index = Math.round(v / grid.minor);
  if (index * grid.minor > max + EPS) index = Math.floor(max / grid.minor + EPS);
  const onLine = Math.max(index, 0) * grid.minor;
  if (Math.abs(max - v) < Math.abs(onLine - v)) return { value: tidy(max), major: false };
  return { value: tidy(onLine), major: index % grid.majorEvery === 0 };
}

export interface FaceSnap {
  point: FacePoint;
  /** "crossing": on a crossing of two major lines; "major": on one major line; "grid": on a crossing of minor lines; "free": not snapped. */
  kind: "crossing" | "major" | "grid" | "free";
}

/**
 * Snap a point on a wall's face to the face grid. Every crossing of grid lines is a snap point; major
 * lines pull the cursor from further away than minor ones (the same idea as the floor grid's crossings),
 * so the weight is toward round positions. The result stays on the face.
 * @param size the face: the wall's length and height
 * @param metersPerPixel how much wall one screen pixel covers at the point, so the pull is the same near and far
 * @param free Ctrl is held: no snapping, only the clamp to the face
 */
export function snapOnFace(
  raw: FacePoint, grid: FaceGrid, size: { length: number; height: number }, metersPerPixel: number,
  free = false, pullPixels = FACE_PULL_PIXELS,
): FaceSnap {
  const clamp = (v: number, max: number) => Math.min(Math.max(v, 0), max);
  if (free) return { point: { x: tidy(clamp(raw.x, size.length)), y: tidy(clamp(raw.y, size.height)) }, kind: "free" };
  const pull = pullPixels * metersPerPixel;
  const x = snapAxis(clamp(raw.x, size.length), size.length, grid, pull);
  const y = snapAxis(clamp(raw.y, size.height), size.height, grid, pull);
  return { point: { x: x.value, y: y.value }, kind: x.major && y.major ? "crossing" : x.major || y.major ? "major" : "grid" };
}

/** The rough opening spanned by two corners, in the terms the document uses. */
export function openingFromCorners(a: FacePoint, b: FacePoint): { distanceAlongWall: number; width: number; height: number; sillHeight: number } {
  return {
    distanceAlongWall: tidy((a.x + b.x) / 2),
    width: tidy(Math.abs(a.x - b.x)),
    height: tidy(Math.abs(a.y - b.y)),
    sillHeight: tidy(Math.min(a.y, b.y)),
  };
}

/**
 * How far (screen pixels) a guide height reaches for the cursor in Fixtures mode - the usual mounting height
 * of the fixture being placed. More than a major grid line: the standard height is where a fixture most
 * often goes, and it is rarely on a grid line.
 */
export const GUIDE_PULL_PIXELS = 14;
/** The guide never reaches further than this share of the way to the grid line next to it, so that line stays reachable. */
const MAX_GUIDE_SHARE = 0.75;

/**
 * How far a guide height reaches down and up (meters). It always wins where it is the nearest stop (half the
 * way to the neighboring grid line) and pulls from further when the screen allows - but never swallows that line.
 * A guide that lies on a grid line reaches like a major line.
 * @param pull the pull in meters (pixels x meters per pixel)
 */
export function guideReach(guide: number, grid: FaceGrid, pull: number): { below: number; above: number } {
  const lineBelow = Math.floor(guide / grid.minor + EPS) * grid.minor;
  const below = guide - lineBelow;
  if (below < 1e-6) {
    const reach = Math.min(Math.max(pull, grid.minor / 2), MAX_PULL_CELLS * grid.minor);
    return { below: reach, above: reach };
  }
  const above = grid.minor - below;
  const toward = (d: number) => Math.min(Math.max(pull, d / 2), MAX_GUIDE_SHARE * d);
  return { below: toward(below), above: toward(above) };
}

/**
 * Pull a snapped face point up or down onto a guide height when the raw pointer is within the guide's reach.
 * Only the height changes: along the wall the point stays on the grid.
 * @param rawY where the pointer really is (not the snapped height: the pull is measured from the hand)
 * @returns the snap, with `onGuide` set when it was pulled (or already sat exactly on the guide)
 */
export function pullToGuide(
  snap: FaceSnap, rawY: number, guide: number | null, grid: FaceGrid, height: number, metersPerPixel: number, pullPixels = GUIDE_PULL_PIXELS,
): FaceSnap & { onGuide: boolean } {
  if (guide === null || snap.kind === "free" || guide < -EPS || guide > height + EPS) return { ...snap, onGuide: false };
  const reach = guideReach(guide, grid, pullPixels * metersPerPixel);
  const off = rawY - guide;
  if (off > reach.above + EPS || -off > reach.below + EPS) return { ...snap, onGuide: false };
  return { point: { x: snap.point.x, y: tidy(guide) }, kind: snap.kind, onGuide: true };
}

/** The pieces of a horizontal line at `y` across the area, cut where a hole is (a guide line is only drawn where one can place). */
export function guideSegments(area: FaceRect, y: number, holes: FaceRect[]): FaceSegment[] {
  if (y < area.bottom - EPS || y > area.top + EPS || area.right - area.left <= EPS) return [];
  const cuts = holes.filter((h) => y > h.bottom + EPS && y < h.top - EPS).map((h): [number, number] => [h.left, h.right]);
  return cutInterval(area.left, area.right, cuts).map(([a, b]): FaceSegment => [a, y, b, y]);
}
