// What a wall meets at each of its ends, and what that means for each of its two faces: an INSIDE corner
// (the neighboring wall turns toward the face, so trim on it runs into the neighbor and is coped or
// mitered short) or an OUTSIDE corner (the neighbor turns away, so trim wraps around the corner and is
// mitered long). Worked out from the document's drawn lines; pure functions.
// (src/ui/wallEnds.ts answers the same "what does this end meet" for Connections & Ends.)
import type { BuildingDocument, PlanPoint, WallElement, WallFaceRole } from "./types";
import { faceSign } from "./host";

/** Two points this close (meters) are the same joint. */
const SAME_POINT = 1e-4;
/** Two walls whose directions differ by less than this (the sine of the angle) are in line: one continues the other. */
const IN_LINE = 0.05;

export type WallEndMeeting =
  /** The end meets nothing. */
  | { kind: "free" }
  /** Other walls end at the same point. */
  | { kind: "corner"; walls: WallElement[] }
  /** The end lands on the side of another wall, between that wall's ends. */
  | { kind: "t-junction"; wall: WallElement };

const near = (a: PlanPoint, b: PlanPoint) => Math.hypot(a.x - b.x, a.z - b.z) <= SAME_POINT;

/** True when the point sits on the wall's body between its ends (not at an end). */
function onSide(wall: WallElement, p: PlanPoint): boolean {
  const dx = wall.end.x - wall.start.x, dz = wall.end.z - wall.start.z, length = Math.hypot(dx, dz);
  if (length < SAME_POINT) return false;
  const px = p.x - wall.start.x, pz = p.z - wall.start.z;
  const along = (px * dx + pz * dz) / length, off = Math.abs(pz * dx - px * dz) / length;
  return off <= wall.thickness / 2 + SAME_POINT && along > SAME_POINT && along < length - SAME_POINT;
}

/** What one end of a wall meets: walls of the same story only. A shared end point (a corner) counts before a T-junction. */
export function wallEndMeeting(doc: BuildingDocument, wall: WallElement, end: "start" | "end"): WallEndMeeting {
  const p = wall[end];
  const rest = doc.elements.filter((e): e is WallElement => e.kind === "wall" && e.id !== wall.id && e.storyId === wall.storyId);
  const corner = rest.filter((o) => near(o.start, p) || near(o.end, p));
  if (corner.length) return { kind: "corner", walls: corner };
  const into = rest.find((o) => onSide(o, p));
  return into ? { kind: "t-junction", wall: into } : { kind: "free" };
}

export interface FaceCorner {
  /**
   * "inside": a wall stands against this face's end (it turns toward the face, or this wall's end butts into
   * its side). "outside": the neighbor turns away, so the face ends on the outer side of the corner.
   * "none": a free end, or the wall simply continues in line.
   */
  kind: "inside" | "outside" | "none";
  /** The neighboring wall that makes the corner. */
  wall?: WallElement;
  /** How far the neighbor turns off this wall's own direction, in degrees: 90 for a square corner, less for an obtuse one. */
  angle?: number;
}

/**
 * The corner a FACE of a wall has at one of the wall's ends.
 * At a shared end point, a neighbor that leaves toward the face's side makes an inside corner for that
 * face and an outside corner for the other face; with several neighbors an inside corner wins, then a
 * wall that continues in line (the face runs straight on: "none"), then an outside corner.
 * Where the end lands on another wall's side (a T-junction), both faces have an inside corner.
 */
export function faceCorner(doc: BuildingDocument, wall: WallElement, face: WallFaceRole, end: "start" | "end"): FaceCorner {
  const meeting = wallEndMeeting(doc, wall, end);
  if (meeting.kind === "free") return { kind: "none" };
  const dx = wall.end.x - wall.start.x, dz = wall.end.z - wall.start.z, length = Math.hypot(dx, dz);
  if (length < SAME_POINT) return { kind: "none" };
  const dir = { x: dx / length, z: dz / length };
  const onward = end === "end" ? dir : { x: -dir.x, z: -dir.z }; // the way the wall would go on past this end
  const side = faceSign(wall, face); // +1 = the face is on wall-local +Z, whose plan direction is (-dir.z, dir.x)
  const degrees = (cos: number) => Number(((Math.acos(Math.min(1, Math.max(-1, cos))) * 180) / Math.PI).toFixed(4));
  if (meeting.kind === "t-junction") {
    const o = meeting.wall, oLength = Math.hypot(o.end.x - o.start.x, o.end.z - o.start.z) || 1;
    const cos = Math.abs(((o.end.x - o.start.x) * onward.x + (o.end.z - o.start.z) * onward.z) / oLength);
    return { kind: "inside", wall: o, angle: degrees(cos) };
  }
  const p = wall[end];
  let inside: FaceCorner | null = null, outside: FaceCorner | null = null, continues = false;
  for (const o of meeting.walls) {
    const far = near(o.start, p) ? o.end : o.start;
    const oLength = Math.hypot(far.x - p.x, far.z - p.z);
    if (oLength < SAME_POINT) continue;
    const away = { x: (far.x - p.x) / oLength, z: (far.z - p.z) / oLength }; // the neighbor, leaving the corner
    const across = away.x * -dir.z + away.z * dir.x; // its share toward wall-local +Z
    const along = away.x * onward.x + away.z * onward.z;
    if (Math.abs(across) < IN_LINE) { if (along > 0) continues = true; continue; }
    const corner: FaceCorner = { kind: Math.sign(across) === side ? "inside" : "outside", wall: o, angle: degrees(along) };
    if (corner.kind === "inside") inside ??= corner; else outside ??= corner;
  }
  return inside ?? (continues ? { kind: "none" } : outside ?? { kind: "none" });
}

/** Just the kind of corner a face has at an end of its wall: "inside", "outside" or "none". */
export const faceCornerAt = (doc: BuildingDocument, wall: WallElement, face: WallFaceRole, end: "start" | "end"): FaceCorner["kind"] =>
  faceCorner(doc, wall, face, end).kind;
