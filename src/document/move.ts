// Moving elements and their joints. Pure functions on the Building Document.
// A "joint" is a point of an element that can meet other elements: a wall's two ends.
import type { BuildingDocument, BuildingElement, Id, PlanPoint, WallElement } from "./types";
import { moveFootprintCorner, moveFoundation } from "./foundations";

export interface Joint {
  /** Which point of the element this is, e.g. "start" or "end" for a wall. */
  key: string;
  label: string;
  point: PlanPoint;
}

const tidy = (v: number) => Number(v.toFixed(6)) + 0;

/** The points of an element that can be picked and moved on their own. */
export function jointsOf(el: BuildingElement): Joint[] {
  switch (el.kind) {
    case "wall":
      return [{ key: "start", label: "Start", point: el.start }, { key: "end", label: "End", point: el.end }];
    case "foundation": case "floor": case "roof":
      return el.footprint.map((point, i) => ({ key: String(i), label: `Corner ${i + 1}`, point }));
    case "run":
      return el.points.map((point, i) => ({ key: String(i), label: `Point ${i + 1}`, point }));
    default:
      return []; // openings, trim, fixtures and framing are placed along their wall, not by points of their own
  }
}

/** Whether the element has a position of its own in plan (attached elements follow their parent instead). */
export const canMove = (el: BuildingElement): boolean => jointsOf(el).length > 0;

/**
 * Move a whole element across the ground plane. Its size and angle do not change.
 * A foundation takes what sits on it along when the document is given: the walls standing on its edges, its
 * supports and piers, its sleeves through the slab ("everything that sits on it").
 */
export function moveElement(el: BuildingElement, dx: number, dz: number, doc?: BuildingDocument): void {
  if (el.kind === "foundation" && doc) { moveFoundation(doc, el, dx, dz); return; }
  for (const joint of jointsOf(el)) {
    joint.point.x = tidy(joint.point.x + dx);
    joint.point.z = tidy(joint.point.z + dz);
  }
}

/**
 * Move several elements together, as one: a foundation's walls move with it, except walls that are in the
 * selection themselves (they are moved once, as selected).
 */
export function moveElements(doc: BuildingDocument, elements: BuildingElement[], dx: number, dz: number): void {
  const selected = new Set<Id>(elements.map((e) => e.id));
  for (const el of elements) {
    if (el.kind === "foundation") moveFoundation(doc, el, dx, dz, selected);
    else if (canMove(el)) moveElement(el, dx, dz);
  }
}

/** The direction of a wall (from start to end, unit length), or null for anything else. */
export function lineDirection(el: BuildingElement): PlanPoint | null {
  if (el.kind !== "wall") return null;
  const dx = el.end.x - el.start.x, dz = el.end.z - el.start.z, length = Math.hypot(dx, dz);
  return length > 0 ? { x: dx / length, z: dz / length } : null;
}

/** What a joint move did. */
export type JointMoveResult = "joint" | "element" | "nothing";

/**
 * Move one joint of an element by (dx, dz) - a precision move that keeps the element's size.
 *
 * For a wall, the joint moves exactly the step in the pressed direction and the wall pivots about its
 * other end so its length stays the same (the joint's other coordinate gives way by the little that takes).
 * If the press runs mostly along the wall (within 45 degrees of its line), a pivot cannot carry the joint
 * that way without changing the length, so the whole wall moves instead.
 * @param lineDir the wall's direction to judge "along the wall" by. The Move Tool passes the direction the
 *   wall had when the joint was picked, so pivoting does not flip a later press into the other kind of move,
 *   and a press and the opposite press always undo each other.
 * Changing the length is a separate action: resizeAtJoint.
 * A foundation's joints are its footprint's corners; given the document, the walls on its edges follow the corner.
 */
export function moveJoint(el: BuildingElement, jointKey: string, dx: number, dz: number, lineDir?: PlanPoint, doc?: BuildingDocument): JointMoveResult {
  const joints = jointsOf(el);
  const joint = joints.find((j) => j.key === jointKey);
  if (!joint) return "nothing";
  if (el.kind === "foundation" && doc) {
    // A corner of a footprint: the walls standing on its two edges follow it (moveFootprintCorner).
    if (dx === 0 && dz === 0) return "nothing";
    moveFootprintCorner(doc, el, Number(jointKey), { x: joint.point.x + dx, z: joint.point.z + dz });
    return "joint";
  }
  if (el.kind !== "wall") {
    // Outlines (slabs, roofs) and runs are not drawn yet; their corners simply move.
    joint.point.x = tidy(joint.point.x + dx);
    joint.point.z = tidy(joint.point.z + dz);
    return "joint";
  }
  const other = joints.find((j) => j !== joint)!.point;
  const length = Math.hypot(joint.point.x - other.x, joint.point.z - other.z);
  const step = Math.hypot(dx, dz);
  if (step === 0 || length === 0) return "nothing";
  // New joint = joint + step + k * (perpendicular to the step), with |new joint - other| = length.
  const d = { x: dx / step, z: dz / step }, p = { x: -d.z, z: d.x };
  const u = lineDir ?? { x: (joint.point.x - other.x) / length, z: (joint.point.z - other.z) / length };
  if (Math.abs(d.x * u.x + d.z * u.z) > Math.SQRT1_2 + 1e-9) { moveElement(el, dx, dz); return "element"; }
  const w = { x: joint.point.x + dx - other.x, z: joint.point.z + dz - other.z };
  const wp = w.x * p.x + w.z * p.z;
  const disc = wp * wp - (w.x * w.x + w.z * w.z) + length * length;
  if (disc >= 0) {
    const roots = [-wp + Math.sqrt(disc), -wp - Math.sqrt(disc)];
    const k = Math.abs(roots[0]) <= Math.abs(roots[1]) ? roots[0] : roots[1];
    joint.point.x = tidy(joint.point.x + dx + k * p.x);
    joint.point.z = tidy(joint.point.z + dz + k * p.z);
    return "joint";
  }
  moveElement(el, dx, dz);
  return "element";
}

/** Shortest a wall can be made with resizeAtJoint, in meters. */
export const MIN_WALL_LENGTH = 0.01;

/**
 * Change a wall's length at one joint: the joint slides along the wall's own line by the step -
 * away from the other end to lengthen it, toward it to shorten it. The wall keeps its direction.
 * A press across the wall says neither, so nothing happens.
 */
export function resizeAtJoint(el: BuildingElement, jointKey: string, dx: number, dz: number): "longer" | "shorter" | "across" | "too short" | "nothing" {
  if (el.kind !== "wall") return "nothing";
  const joints = jointsOf(el);
  const joint = joints.find((j) => j.key === jointKey);
  if (!joint) return "nothing";
  const other = joints.find((j) => j !== joint)!.point;
  const length = Math.hypot(joint.point.x - other.x, joint.point.z - other.z);
  const step = Math.hypot(dx, dz);
  if (length === 0 || step === 0) return "nothing";
  const u = { x: (joint.point.x - other.x) / length, z: (joint.point.z - other.z) / length }; // outward along the wall
  const along = (u.x * dx + u.z * dz) / step;
  if (Math.abs(along) < 0.3) return "across";
  const newLength = length + Math.sign(along) * step;
  if (newLength < MIN_WALL_LENGTH - 1e-9) return "too short";
  joint.point.x = tidy(other.x + u.x * newLength);
  joint.point.z = tidy(other.z + u.z * newLength);
  return along > 0 ? "longer" : "shorter";
}

// ---------- typed values (Property Inspector > Position & Dimensions) ----------
// These use the same rules as the Move Tool, so a value typed into the inspector moves the wall
// the way the arrow keys would, only in one go.

/** A wall's center in plan. */
export const wallCenter = (wall: { start: PlanPoint; end: PlanPoint }): PlanPoint =>
  ({ x: (wall.start.x + wall.end.x) / 2, z: (wall.start.z + wall.end.z) / 2 });

/** Put a joint at a typed coordinate: like a Move Tool press of that size - the wall pivots keeping its length, or moves whole. */
export function moveJointTo(el: BuildingElement, jointKey: string, axis: "x" | "z", value: number, doc?: BuildingDocument): JointMoveResult {
  const joint = jointsOf(el).find((j) => j.key === jointKey);
  if (!joint) return "nothing";
  const delta = value - joint.point[axis];
  if (Math.abs(delta) < 1e-9) return "nothing";
  return moveJoint(el, jointKey, axis === "x" ? delta : 0, axis === "z" ? delta : 0, lineDirection(el) ?? undefined, doc);
}

/** A wall's rotation in degrees as the inspector shows it (three.js's rotation about +Y: 0 runs east, 90 runs north), -180 to 180. */
export function wallRotation(wall: { start: PlanPoint; end: PlanPoint }): number {
  const deg = (Math.atan2(-(wall.end.z - wall.start.z), wall.end.x - wall.start.x) * 180) / Math.PI;
  return Object.is(deg, -0) ? 0 : deg;
}

/**
 * Turn a wall about its center to a rotation (degrees, as the inspector shows it: three.js's rotation
 * about +Y, where 0 runs east and 90 runs north). Its length and center stay the same.
 */
export function setWallRotation(wall: WallElement, degrees: number): void {
  const c = wallCenter(wall);
  const half = Math.hypot(wall.end.x - wall.start.x, wall.end.z - wall.start.z) / 2;
  if (!Number.isFinite(degrees)) return;
  const a = ((((degrees % 360) + 540) % 360 - 180) * Math.PI) / 180; // brought into -180..180 first, so huge values stay exact
  const dir = { x: Math.cos(a), z: -Math.sin(a) };
  wall.start = { x: tidy(c.x - dir.x * half), z: tidy(c.z - dir.z * half) };
  wall.end = { x: tidy(c.x + dir.x * half), z: tidy(c.z + dir.z * half) };
}

/** Give a wall a new length, keeping its start and its direction (the end joint slides, as with Ctrl + arrows). */
export function setWallLength(wall: WallElement, length: number): void {
  const dir = lineDirection(wall);
  if (!dir || !(length >= MIN_WALL_LENGTH)) return;
  wall.end = { x: tidy(wall.start.x + dir.x * length), z: tidy(wall.start.z + dir.z * length) };
}
