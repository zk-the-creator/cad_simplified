// Elements hosted on a wall (openings, trim, fixtures): who hosts what, and which way things face.
// A hosted element is placed by a distance along its wall and a height above the wall's bottom, so it
// follows the wall through every edit. These helpers are the fast links between the two.
import type { BuildingDocument, HostedElement, Id, OpeningElement, WallElement, WallFaceRole } from "./types";

/** The kinds that live on a wall. */
export const HOSTED_KINDS = ["opening", "trim", "fixture"] as const;

export const isHosted = (el: { kind: string }): el is HostedElement => (HOSTED_KINDS as readonly string[]).includes(el.kind);

/**
 * Which side of the wall a face is on, in wall-local coordinates: +1 when the face is at +Z (the wall's
 * right side, looking from its start to its end, seen from above), -1 when it is at -Z (the left side).
 */
export function faceSign(wall: Pick<WallElement, "exteriorSide">, role: WallFaceRole): 1 | -1 {
  const exteriorOnRight = wall.exteriorSide === "right";
  return (role === "exterior") === exteriorOnRight ? 1 : -1;
}

/**
 * "Left" and "right" of a door or window are as someone sees them standing on the INTERIOR side, looking
 * at the wall. This gives the wall-local X direction of that side: +1 = toward the wall's end, -1 = toward its start.
 * (Someone looking at the +Z face has the wall's start on their left.)
 */
export function sideSign(wall: Pick<WallElement, "exteriorSide">, side: "left" | "right"): 1 | -1 {
  const interior = faceSign(wall, "interior");
  return (side === "left" ? -interior : interior) as 1 | -1;
}

/** Everything hosted on a wall, in document order. */
export const hostedOn = (doc: BuildingDocument, wallId: Id): HostedElement[] =>
  doc.elements.filter((e): e is HostedElement => isHosted(e) && e.wallId === wallId);

/** The openings of a wall, in document order. */
export const openingsOn = (doc: BuildingDocument, wallId: Id): OpeningElement[] =>
  doc.elements.filter((e): e is OpeningElement => e.kind === "opening" && e.wallId === wallId);

/** The wall a hosted element is on. */
export function hostWall(doc: BuildingDocument, el: { wallId: Id }): WallElement | undefined {
  const wall = doc.elements.find((e) => e.id === el.wallId);
  return wall?.kind === "wall" ? wall : undefined;
}

/** Length of the wall's drawn line. */
export const wallLength = (wall: Pick<WallElement, "start" | "end">): number =>
  Math.hypot(wall.end.x - wall.start.x, wall.end.z - wall.start.z);

/** World height of the wall's bottom: its story's base plus the wall's base offset. */
export function wallBottom(doc: BuildingDocument, wall: Pick<WallElement, "storyId" | "baseOffset">): number {
  const story = doc.stories.find((s) => s.id === wall.storyId);
  return (story?.baseElevation ?? 0) + (wall.baseOffset ?? 0);
}
