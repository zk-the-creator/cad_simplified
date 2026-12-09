// Corner joints: where wall ends share a point, a generated fill closes the notch between the
// two wall boxes so the outside of the corner is flush - a square for a right angle, widening or
// narrowing with the angle.
//
// The fill is its own mesh, separate from the walls, and belongs to the "finish" layer (what the
// House View shows). A Framing View will leave it out and show each wall's framing instead.
import * as THREE from "three";
import type { BuildingDocument, PlanPoint, WallElement } from "../document/types";
import { wallAxis } from "../document/assemblies";

export interface WallJoint {
  storyId: string;
  /** The shared point. */
  at: PlanPoint;
  /** The two walls whose outer faces the fill joins. */
  wallIds: [string, string];
  /** Outline of the fill in plan: the shared point, one wall's outer corner, the miter point, the other wall's outer corner. */
  outline: PlanPoint[];
  /** Bottom of the fill above the story's base: the higher of the two walls' bottoms. */
  baseOffset: number;
  /** From that bottom up to the lower of the two walls' tops. */
  height: number;
  materialId: string;
  /** Which side of the first wall (left or right, looking from its start to its end) the fill is on. */
  outerSide: "left" | "right";
}

/** Two wall ends this close (in meters) count as the same point. */
const SAME_POINT = 1e-6;
/** A miter longer than this many wall thicknesses is cut off square, so very sharp corners do not grow a spike. */
const MITER_LIMIT = 3;

interface WallEnd {
  wall: WallElement;
  /** The end of the drawn line: walls join where these coincide. */
  at: PlanPoint;
  /** The same end on the centerline of the wall's body (beside the drawn line unless the wall is drawn on its centerline). */
  bodyAt: PlanPoint;
  /** unit vector from the shared point along the wall */
  dir: PlanPoint;
  angle: number;
}

const bodyAxis = (wall: WallElement) => (wall.alignment && wall.alignment !== "centerline" ? wallAxis(wall) : { start: wall.start, end: wall.end });

function wallEnds(doc: BuildingDocument): WallEnd[] {
  const ends: WallEnd[] = [];
  for (const el of doc.elements) {
    if (el.kind !== "wall") continue;
    const dx = el.end.x - el.start.x, dz = el.end.z - el.start.z, length = Math.hypot(dx, dz);
    if (length < SAME_POINT) continue;
    const dir = { x: dx / length, z: dz / length };
    const axis = bodyAxis(el);
    ends.push({ wall: el, at: el.start, bodyAt: axis.start, dir, angle: Math.atan2(dir.z, dir.x) });
    ends.push({ wall: el, at: el.end, bodyAt: axis.end, dir: { x: -dir.x, z: -dir.z }, angle: Math.atan2(-dir.z, -dir.x) });
  }
  return ends;
}

/** The side of a wall (looking from its start to its end) that a point lies on. */
function sideOf(wall: WallElement, p: PlanPoint): "left" | "right" {
  const { start, end } = bodyAxis(wall);
  const dx = end.x - start.x, dz = end.z - start.z;
  // the left normal, seen from above with -Z up the screen, is (dz, -dx)
  return (p.x - start.x) * dz + (p.z - start.z) * -dx > 0 ? "left" : "right";
}

/**
 * The fill between two wall ends a and b that meet at a point, on their outer (reflex) side.
 * Each wall's end face passes through the shared drawn point whatever its alignment (the body is only
 * shifted across the line), so the fill is: that point, each body's outer end corner, and the miter point
 * where the two outer faces meet. When a body lies wholly on the inner side of its line (an exterior wall
 * drawn on its exterior face) its outer corner IS the shared point, and there is little or nothing to fill.
 */
function fillBetween(a: WallEnd, b: WallEnd): PlanPoint[] | null {
  const cross = a.dir.x * b.dir.z - a.dir.z * b.dir.x;
  if (Math.abs(cross) < 1e-6) return null; // in line (or doubled back): nothing to fill
  const p = a.at;
  // Each wall's end corner on the side facing away from the other wall.
  const outerCorner = (w: WallEnd, other: WallEnd): PlanPoint => {
    const normal = { x: -w.dir.z, z: w.dir.x };
    const side = normal.x * other.dir.x + normal.z * other.dir.z > 0 ? -1 : 1;
    const half = w.wall.thickness / 2;
    return { x: w.bodyAt.x + normal.x * side * half, z: w.bodyAt.z + normal.z * side * half };
  };
  const ca = outerCorner(a, b), cb = outerCorner(b, a);
  // The miter point: where the two outer faces, extended past the corner, meet.
  const t = ((cb.x - ca.x) * b.dir.z - (cb.z - ca.z) * b.dir.x) / cross;
  const miter = { x: ca.x + a.dir.x * t, z: ca.z + a.dir.z * t };
  const reach = Math.hypot(miter.x - p.x, miter.z - p.z);
  const limit = MITER_LIMIT * Math.max(a.wall.thickness, b.wall.thickness);
  const outline = reach > limit ? [p, ca, cb] : [p, ca, miter, cb];
  return Math.abs(planArea(outline)) < MIN_FILL_AREA ? null : outline;
}

/** A fill smaller than this (square meters) is not worth a mesh: the walls already close the corner. */
const MIN_FILL_AREA = 1e-8;

function planArea(outline: PlanPoint[]): number {
  let a = 0;
  for (let i = 0; i < outline.length; i++) { const q = outline[(i + 1) % outline.length]; a += outline[i].x * q.z - q.x * outline[i].z; }
  return a / 2;
}

/** Every corner joint in the document. */
export function wallJoints(doc: BuildingDocument): WallJoint[] {
  const joints: WallJoint[] = [];
  const ends = wallEnds(doc);
  const used = new Set<WallEnd>();
  for (const first of ends) {
    if (used.has(first)) continue;
    const group = ends.filter((e) => e.wall.storyId === first.wall.storyId &&
      Math.abs(e.at.x - first.at.x) <= SAME_POINT && Math.abs(e.at.z - first.at.z) <= SAME_POINT);
    group.forEach((e) => used.add(e));
    if (group.length < 2) continue;
    // Going round the point, only a gap wider than a half turn leaves a notch - and there can be only one.
    group.sort((a, b) => a.angle - b.angle);
    for (let i = 0; i < group.length; i++) {
      const a = group[i], b = group[(i + 1) % group.length];
      const gap = (b.angle - a.angle + 2 * Math.PI) % (2 * Math.PI) || 2 * Math.PI;
      if (a === b || gap <= Math.PI + 1e-6) continue;
      const outline = fillBetween(a, b);
      // Walls at different heights (base offsets) only share the stretch where both exist.
      const bottom = Math.max(a.wall.baseOffset ?? 0, b.wall.baseOffset ?? 0);
      const top = Math.min((a.wall.baseOffset ?? 0) + a.wall.height, (b.wall.baseOffset ?? 0) + b.wall.height);
      if (outline && top > bottom) joints.push({
        storyId: a.wall.storyId, at: { ...first.at }, wallIds: [a.wall.id, b.wall.id], outline,
        baseOffset: bottom, height: top - bottom, materialId: a.wall.materialId,
        outerSide: sideOf(a.wall, outline[1]),
      });
    }
  }
  return joints;
}

/** A solid with the given outline in plan (convex), from y = 0 up to `height`. */
export function prismGeometry(outline: PlanPoint[], height: number): THREE.BufferGeometry {
  const center = outline.reduce((c, p) => ({ x: c.x + p.x / outline.length, z: c.z + p.z / outline.length }), { x: 0, z: 0 });
  const positions: number[] = [];
  const v = (p: PlanPoint, y: number) => new THREE.Vector3(p.x, y, p.z);
  /** Add a triangle, turned so that it faces `outward`. */
  const triangle = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, outward: THREE.Vector3) => {
    const normal = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a));
    const [p, q, r] = normal.dot(outward) >= 0 ? [a, b, c] : [a, c, b];
    positions.push(p.x, p.y, p.z, q.x, q.y, q.z, r.x, r.y, r.z);
  };
  const up = new THREE.Vector3(0, 1, 0), down = new THREE.Vector3(0, -1, 0);
  for (let i = 1; i < outline.length - 1; i++) {
    triangle(v(outline[0], height), v(outline[i], height), v(outline[i + 1], height), up);
    triangle(v(outline[0], 0), v(outline[i], 0), v(outline[i + 1], 0), down);
  }
  for (let i = 0; i < outline.length; i++) {
    const p = outline[i], q = outline[(i + 1) % outline.length];
    const outward = new THREE.Vector3((p.x + q.x) / 2 - center.x, 0, (p.z + q.z) / 2 - center.z);
    triangle(v(p, 0), v(q, 0), v(q, height), outward);
    triangle(v(p, 0), v(q, height), v(p, height), outward);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}

export function buildWallJointMesh(joint: WallJoint, material: THREE.Material): THREE.Mesh {
  const mesh = new THREE.Mesh(prismGeometry(joint.outline, joint.height), material);
  mesh.name = `joint-${joint.wallIds[0]}-${joint.wallIds[1]}`;
  mesh.position.y = joint.baseOffset;
  return mesh;
}
