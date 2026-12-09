// Wall Elevation: Floorplan View turned to look straight at one face of a wall (Alt in the Wall Tool with
// a wall selected). Pure functions: what the camera looks at, the other face, and the view label's text.
// The camera itself is the viewer's (scene/viewer.ts: showElevation); the state is the editor's (elevation).
import type { BuildingDocument, OpeningElement, WallElement, WallFaceRole } from "../document/types";
import { getStory } from "../document/document";
import { wallAxis } from "../document/assemblies";
import { faceSign } from "../document/host";
import { roughRect } from "../document/openings";
import { wallFrame } from "../geometry/wall";
import type { ElevationTarget } from "../scene/viewer";

/** The face a new elevation shows first. (Left / Right arrow flips to the other one.) */
export const FIRST_ELEVATION_FACE: WallFaceRole = "interior";

export const otherFace = (face: WallFaceRole): WallFaceRole => (face === "interior" ? "exterior" : "interior");

/**
 * What the elevation camera looks at for a face of a wall: the middle of that face in the world, the
 * direction out of it (toward the viewer), and the face's size. Null if the wall's story is gone.
 */
export function wallElevationTarget(doc: BuildingDocument, wall: WallElement, face: WallFaceRole): ElevationTarget | null {
  const story = getStory(doc, wall.storyId);
  if (!story) return null;
  const axis = wallAxis(wall);
  const frame = wallFrame(axis);
  // Wall-local axes in the world (a rotation about Y by frame.angleY): X runs along the wall, Z out of its right side.
  const cos = Math.cos(frame.angleY), sin = Math.sin(frame.angleY);
  const side = faceSign(wall, face);
  const along = frame.length / 2, across = (side * wall.thickness) / 2;
  return {
    center: {
      x: axis.start.x + cos * along + sin * across,
      y: story.baseElevation + (wall.baseOffset ?? 0) + wall.height / 2,
      z: axis.start.z - sin * along + cos * across,
    },
    normal: { x: side * sin, z: side * cos },
    width: frame.length,
    height: wall.height,
  };
}

/** What the view label adds to "Floorplan View" while an elevation is showing, e.g. "Wall Elevation (Interior face)". */
export function elevationLabel(face: WallFaceRole): string {
  return `Wall Elevation (${face === "interior" ? "Interior" : "Exterior"} face)`;
}

/** A ray in the world (the pointer's: scene/viewer.ts pointerRay). */
export interface WorldRay {
  origin: { x: number; y: number; z: number };
  direction: { x: number; y: number; z: number };
}

/**
 * Where a ray meets the plane of a wall's face, as a point on the wall - x along the wall from its start, y
 * above its bottom (the coordinates of roughRect) - with the distance along the ray to it. Null if the ray
 * runs along the plane or away from it, or the wall's story is gone.
 */
export function elevationFacePoint(doc: BuildingDocument, wall: WallElement, face: WallFaceRole, ray: WorldRay): { x: number; y: number; distance: number } | null {
  const target = wallElevationTarget(doc, wall, face);
  if (!target) return null;
  const { center, normal } = target;
  const toward = ray.direction.x * normal.x + ray.direction.z * normal.z;
  if (Math.abs(toward) < 1e-9) return null;
  const distance = ((center.x - ray.origin.x) * normal.x + (center.z - ray.origin.z) * normal.z) / toward;
  if (distance <= 0) return null;
  const px = ray.origin.x + ray.direction.x * distance, py = ray.origin.y + ray.direction.y * distance, pz = ray.origin.z + ray.direction.z * distance;
  const axis = wallAxis(wall), frame = wallFrame(axis);
  return {
    x: (px - axis.start.x) * frame.dir.x + (pz - axis.start.z) * frame.dir.z,
    y: py - (center.y - wall.height / 2),
    distance,
  };
}

/**
 * The opening of a wall whose rough opening holds a point of the wall's face (x along the wall, y above its
 * bottom), if any. An opening that is only a hole - an Unlisted one, a passage, a door standing open - has
 * nothing in it for a click to hit: in a Wall Elevation the click is found this way instead.
 */
export function openingAtFacePoint(doc: BuildingDocument, wallId: string, x: number, y: number): OpeningElement | null {
  for (const element of doc.elements) {
    if (element.kind !== "opening" || element.wallId !== wallId) continue;
    const r = roughRect(element);
    if (x >= r.left && x <= r.right && y >= r.bottom && y <= r.top) return element;
  }
  return null;
}
