// What a wall meets at each of its ends, worked out from the document (for Connections & Ends):
// another wall's end at the same point is a corner; an end that lands on the side of another wall is a
// T-junction; otherwise the end is free. Pure functions.
import type { BuildingDocument, PlanPoint, WallElement } from "../document/types";

/** Two points this close (meters) are the same joint. */
const SAME_POINT = 1e-4;

export type EndMeeting =
  | { kind: "free" }
  | { kind: "corner"; walls: WallElement[] }
  | { kind: "t-junction"; wall: WallElement };

const near = (a: PlanPoint, b: PlanPoint) => Math.hypot(a.x - b.x, a.z - b.z) <= SAME_POINT;

/** Where a point lies against a wall's drawn line: how far along it (meters from its start) and how far off it. */
function against(wall: WallElement, p: PlanPoint): { along: number; off: number; length: number } {
  const dx = wall.end.x - wall.start.x, dz = wall.end.z - wall.start.z, length = Math.hypot(dx, dz);
  if (length < SAME_POINT) return { along: 0, off: Infinity, length };
  const ux = dx / length, uz = dz / length, px = p.x - wall.start.x, pz = p.z - wall.start.z;
  return { along: px * ux + pz * uz, off: Math.abs(px * -uz + pz * ux), length };
}

/** True when the point sits on the wall's body between its ends (not at an end): on its line, or anywhere across its thickness. */
function onSide(wall: WallElement, p: PlanPoint): boolean {
  const { along, off, length } = against(wall, p);
  return off <= wall.thickness / 2 + SAME_POINT && along > SAME_POINT && along < length - SAME_POINT;
}

const others = (doc: BuildingDocument, wall: WallElement): WallElement[] =>
  doc.elements.filter((e): e is WallElement => e.kind === "wall" && e.id !== wall.id && e.storyId === wall.storyId);

/** What one end of a wall meets. A shared end point (a corner) counts before a T-junction. */
export function endMeeting(doc: BuildingDocument, wall: WallElement, end: "start" | "end"): EndMeeting {
  const p = wall[end], rest = others(doc, wall);
  const corner = rest.filter((o) => near(o.start, p) || near(o.end, p));
  if (corner.length) return { kind: "corner", walls: corner };
  const into = rest.find((o) => onSide(o, p));
  return into ? { kind: "t-junction", wall: into } : { kind: "free" };
}

/** The walls whose end lands on the side of this wall, with how far along it (from its start), nearest the start first. */
export function junctionsAlong(doc: BuildingDocument, wall: WallElement): { wall: WallElement; at: number }[] {
  const found: { wall: WallElement; at: number }[] = [];
  for (const o of others(doc, wall)) {
    for (const p of [o.start, o.end]) if (onSide(wall, p)) { found.push({ wall: o, at: against(wall, p).along }); break; }
  }
  return found.sort((a, b) => a.at - b.at);
}
