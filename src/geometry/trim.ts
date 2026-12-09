// Trim geometry: every trim application (baseboard, crown, casing, chair rail, wainscoting, panel molding,
// battens, pilaster, corner trim, reveal, finish transition) as real meshes on a face of its wall.
//
// The document says WHERE the trim runs (trimRuns in document/trim.ts - already cut where an opening
// interrupts it), WHAT its cross-section is (profileOutline) and HOW it ends (ends.start at the wall's start,
// ends.end at its end). This file sweeps that cross-section along each run and cuts the ends: square (butt,
// cope), mitered, or turned back into the wall (return). A closed path (panel molding) and casing have no
// free ends, so their corners all follow ends.start.
//
// At the wall's own ends the trim LOOKS AT THE NEIGHBORING WALL (faceCornerCut): a run (unless its end is returned) stops at the
// neighbor's face in an inside corner and runs out past the wall's end round an outside corner, where it is
// always cut on the line that halves the corner so the two walls' pieces meet (inside, only "miter" is); corner trim stands at the corner point and can
// wrap it. A reveal is not a piece on the face at all but a groove cut into it (revealGrooves).
//
// Everything is returned in WALL-LOCAL coordinates (X along the wall from its start, Y up from its bottom,
// Z across; the face is the plane z = +-thickness / 2) - see geometry/README.md.
import * as THREE from "three";
import type { BuildingDocument, EndTreatment, PlanPoint, SurfacePattern, TrimElement, WallElement, WallFaceRole } from "../document/types";
import { TRIM_APPLICATIONS, TRIM_MATERIALS, profileOutline, trimRuns, wainscotCapRuns, type TrimRun } from "../document/trim";
import { faceSign, wallLength } from "../document/host";
import { wallAxis } from "../document/assemblies";
import { faceCorner, wallEndMeeting } from "../document/corners";
import { materialLook, surfaceMaterial } from "./appearance";
import type { GeometryContext } from "./index";

const IN = 0.0254;
type Point2 = [number, number];

/** Two face coordinates this close (meters) are the same point. */
const SAME = 1e-5;
/** A wainscot cap stands this far in front of the paneling it covers (its nosing). */
export const WAINSCOT_CAP_NOSING = 0.75 * IN;
/** How much of its material's brightness the inside of a reveal keeps: the groove lies in shadow (the renderer casts none). */
const REVEAL_SHADE = 0.3;
/** A reveal is never cut deeper than this share of the wall's thickness, so grooves on both faces cannot meet. */
const REVEAL_MAX_DEPTH = 0.4;
/** A corner point further than this many wall thicknesses from the wall's end is not believed (walls meeting at a very flat angle). */
const CORNER_REACH = 4;
/** With returned ends, a casing head runs this far past the legs on each side. */
const HEAD_OVERHANG = 0.75 * IN;
/** Patterned trim materials (stained wood) repeat every this many meters: UVs are in meters, see sweepProfile. */
const UV_UNIT = 1;

// ---------- the sweep: a cross-section pushed along a straight run, with cut ends ----------

/**
 * How one end of a piece is cut. offset says how much longer (+) or shorter (-) the piece is at a point of
 * its cross-section (out = distance from the wall, up = position across the piece); returned adds the
 * little piece that turns the end back into the wall.
 */
export interface EndCut {
  offset(out: number, up: number): number;
  returned?: boolean;
}

/** Square end. Also stands for a coped end: a cope only differs from a butt where it hugs the next piece's profile. */
export const BUTT: EndCut = { offset: () => 0 };
/** Square end, the whole piece longer (or shorter) by a fixed amount. */
export const extended = (by: number): EndCut => ({ offset: () => by });
/**
 * A 45 degree cut seen from the front (casing and panel corners): the piece grows (+1) or shrinks (-1)
 * across its width, starting "by" longer at its floor-side edge.
 */
export const miterOnFace = (grow: 1 | -1, by = 0): EndCut => ({ offset: (_out, up) => by + grow * up });
/**
 * A miter seen from above, where a horizontal piece meets the neighboring wall's piece in a corner. The cut
 * lies on the line that halves the corner, so the piece gets shorter toward its front in an INSIDE corner
 * (slope +1 when the corner is square) and LONGER toward its front round an OUTSIDE corner (slope -1).
 * slope = 1 / tan(half the angle between the two faces, measured on the trim's side).
 */
export const miterInPlan = (slope: number): EndCut => ({ offset: (out) => -out * slope });
/** The miter of a square inside corner: 45 degrees, shorter toward the front. */
export const MITER_IN_PLAN: EndCut = miterInPlan(1);
/**
 * A return: the end is mitered outward and a short piece carries the profile back to the wall, so the end
 * shows the molding's shape instead of its end grain. The piece keeps its overall length (plus "by").
 */
export const returned = (projection: number, by = 0): EndCut => ({ offset: (out) => out - projection + by, returned: true });

function signedArea(outline: Point2[]): number {
  let sum = 0;
  for (let i = 0; i < outline.length; i++) {
    const [x1, y1] = outline[i], [x2, y2] = outline[(i + 1) % outline.length];
    sum += x1 * y2 - x2 * y1;
  }
  return sum / 2;
}

/** The outline going counter-clockwise (out to the right, up upward), without a repeated closing point. */
function counterClockwise(outline: Point2[]): Point2[] {
  const open = outline.length > 1 && Math.abs(outline[0][0] - outline[outline.length - 1][0]) < 1e-9 && Math.abs(outline[0][1] - outline[outline.length - 1][1]) < 1e-9
    ? outline.slice(0, -1) : outline.slice();
  return signedArea(open) < 0 ? open.reverse() : open;
}

/**
 * Sweep a cross-section along a straight run.
 * Result in RUN-LOCAL coordinates: x = along the run (0 .. length), y = across the piece on the face
 * (the outline's second coordinate), z = out from the wall (the outline's first coordinate).
 * The geometry is closed (sides and both ends), not indexed (so every facet shades flat), and has UVs in
 * meters: u along the run, v around the cross-section.
 */
export function sweepProfile(outline: Point2[], length: number, start: EndCut = BUTT, end: EndCut = BUTT): THREE.BufferGeometry {
  const profile = counterClockwise(outline);
  const n = profile.length;
  type Ring = THREE.Vector3[];
  const ring = (along: (out: number, up: number) => number, flat: boolean): Ring =>
    profile.map(([out, up]) => new THREE.Vector3(along(out, up), up, flat ? 0 : out));
  const startAt = (out: number, up: number) => -start.offset(out, up);
  const endAt = (out: number, up: number) => length + end.offset(out, up);
  // From the start to the end: (the return's foot on the wall,) the start cut, the end cut (, the other return's foot).
  const rings: Ring[] = [
    ...(start.returned ? [ring(startAt, true)] : []), ring(startAt, false),
    ring(endAt, false), ...(end.returned ? [ring(endAt, true)] : []),
  ];

  const positions: number[] = [], uvs: number[] = [];
  const push = (p: THREE.Vector3, u: number, v: number) => { positions.push(p.x, p.y, p.z); uvs.push(u / UV_UNIT, v / UV_UNIT); };
  // distance around the cross-section to each of its points, for the UVs
  const around = [0];
  for (let j = 0; j < n; j++) around.push(around[j] + Math.hypot(profile[(j + 1) % n][0] - profile[j][0], profile[(j + 1) % n][1] - profile[j][1]));

  // Sides: one quad per edge of the cross-section between each pair of rings. With a counter-clockwise
  // outline and rings running in +x, the order (a, c, b) (b, c, d) faces outward.
  for (let i = 0; i + 1 < rings.length; i++) {
    for (let j = 0; j < n; j++) {
      const k = (j + 1) % n;
      const a = rings[i][j], b = rings[i][k], c = rings[i + 1][j], d = rings[i + 1][k];
      push(a, a.x, around[j]); push(c, c.x, around[j]); push(b, b.x, around[j + 1]);
      push(b, b.x, around[j + 1]); push(c, c.x, around[j]); push(d, d.x, around[j + 1]);
    }
  }
  // Ends: the cross-section itself, facing away from the piece (toward -x at the start, +x at the end;
  // a return's foot lies on the wall and faces into it).
  const faces = THREE.ShapeUtils.triangulateShape(profile.map(([out, up]) => new THREE.Vector2(out, up)), []);
  const cap = (r: Ring, facing: THREE.Vector3) => {
    const normal = new THREE.Vector3();
    for (const [a, b, c] of faces) normal.add(new THREE.Vector3().subVectors(r[b], r[a]).cross(new THREE.Vector3().subVectors(r[c], r[a])));
    const flip = normal.dot(facing) < 0;
    for (const [a, b, c] of faces) for (const index of flip ? [a, c, b] : [a, b, c]) push(r[index], profile[index][0], profile[index][1]);
  };
  cap(rings[0], start.returned ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3(-1, 0, 0));
  cap(rings[rings.length - 1], end.returned ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3(1, 0, 0));

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Move a run-local geometry onto the wall: its x, y, z axes become along, up and out, from origin.
 * When that mirrors the piece (the other face of the wall, or a piece drawn upside down), the triangles
 * are turned around so they still face outward.
 */
export function placeOnWall(geometry: THREE.BufferGeometry, origin: THREE.Vector3, along: THREE.Vector3, up: THREE.Vector3, out: THREE.Vector3): THREE.BufferGeometry {
  const matrix = new THREE.Matrix4().makeBasis(along, up, out).setPosition(origin);
  geometry.applyMatrix4(matrix);
  if (matrix.determinant() < 0) {
    for (const name of ["position", "uv"]) {
      const attribute = geometry.getAttribute(name) as THREE.BufferAttribute;
      const size = attribute.itemSize, array = attribute.array;
      for (let t = 0; t < attribute.count; t += 3) {
        for (let k = 0; k < size; k++) {
          const b = (t + 1) * size + k, c = (t + 2) * size + k;
          const keep = array[b]; array[b] = array[c]; array[c] = keep;
        }
      }
      attribute.needsUpdate = true;
    }
  }
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/** The volume a closed geometry encloses; negative when its triangles face inward. Used by the tests. */
export function enclosedVolume(geometry: THREE.BufferGeometry): number {
  const p = geometry.getAttribute("position"), index = geometry.getIndex();
  const at = (i: number) => (index ? index.getX(i) : i);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  let volume = 0;
  for (let i = 0; i < (index ? index.count : p.count); i += 3) {
    a.fromBufferAttribute(p, at(i)); b.fromBufferAttribute(p, at(i + 1)); c.fromBufferAttribute(p, at(i + 2));
    volume += a.dot(b.cross(c)) / 6;
  }
  return volume;
}

/**
 * A cross-section for a piece that stands upright with two alike edges (a batten, a corner board, a pilaster
 * shaft): the profile's shaped edge on both sides of the center line. Across runs from 0 to width.
 */
export function symmetricOutline(trim: Pick<TrimElement, "profile" | "customProfile">, width: number, projection: number): Point2[] {
  const half = counterClockwise(profileOutline(trim.profile, width / 2, projection, trim.customProfile));
  // Start the chain just after the bottom edge (the floor side, which becomes the center line), so it runs
  // from the front of the piece over its shaped edge to the back.
  const lowest = Math.min(...half.map(([, up]) => up));
  const onBottom = half.map(([, up]) => up - lowest < 1e-9);
  let first = half.findIndex((_, i) => !onBottom[i] && onBottom[(i + half.length - 1) % half.length]);
  if (first < 0) first = 0;
  const chain = [...half.slice(first), ...half.slice(0, first)].filter(([, up]) => up - lowest >= 1e-9);
  if (chain.length < 2) return [[0, 0], [projection, 0], [projection, width], [0, width]];
  const upper: Point2[] = chain.map(([out, up]) => [out, width / 2 + (up - lowest)]);
  const lower: Point2[] = chain.map(([out, up]): Point2 => [out, width / 2 - (up - lowest)]).reverse();
  return [...lower, ...upper];
}

// ---------- materials ----------

/** The trim's own appearance: its millwork material, or its color override. Stained woods show their grain along the run. */
export function trimLook(trim: Pick<TrimElement, "material" | "color">): { name: string; color: string; pattern: SurfacePattern } {
  const material = TRIM_MATERIALS[trim.material];
  return { name: material?.label ?? "Trim", color: trim.color ?? material?.color ?? "#f2f0ea", pattern: material?.pattern ?? "smooth" };
}

function trimMaterial(trim: TrimElement): THREE.Material {
  const look = trimLook(trim);
  // width = height = 1: the sweep's UVs are already in meters, so the pattern repeats at its real size.
  return surfaceMaterial(look.pattern, look.color, 1, 1, 1, 90, look.name);
}

// ---------- pieces ----------

interface Builder {
  trim: TrimElement;
  /** Length of the wall's face. */
  length: number;
  /** z of the face, and the direction out of it. */
  faceZ: number;
  out: THREE.Vector3;
  material: THREE.Material;
  group: THREE.Group;
  /** What this face meets at the wall's start and at its end (null: no corner there). */
  corners: { start: FaceCornerCut | null; end: FaceCornerCut | null };
}

function addMesh(b: Builder, name: string, geometry: THREE.BufferGeometry, material: THREE.Material = b.material, part?: string): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = name;
  mesh.userData.layer = "finish";
  if (part) mesh.userData.part = part;
  b.group.add(mesh);
  return mesh;
}

const onFace = (b: Builder, x: number, y: number) => new THREE.Vector3(x, y, b.faceZ);
const X = () => new THREE.Vector3(1, 0, 0);
const Y = () => new THREE.Vector3(0, 1, 0);

/** A run's two ends in reading order: left to right, or bottom to top. */
function ordered(run: TrimRun): { x0: number; x1: number; y0: number; y1: number } {
  return {
    x0: Math.min(run.from[0], run.to[0]), x1: Math.max(run.from[0], run.to[0]),
    y0: Math.min(run.from[1], run.to[1]), y1: Math.max(run.from[1], run.to[1]),
  };
}
const isVertical = (run: TrimRun) => Math.abs(run.from[0] - run.to[0]) < SAME;

// ---------- corners: what a face of the wall meets at each of the wall's ends ----------

/**
 * The corner a face of a wall has at one end, in WALL-LOCAL plan coordinates (x along the wall, z across):
 *  - x: where this face's plane meets the neighboring wall's face - the corner point trim runs to. In an
 *    inside corner it lies inside the wall's length (the neighbor's body covers the face's end); round an
 *    outside corner it lies beyond the wall's end (the corner fill carries the face on).
 *  - slope: the miter's slope there (see miterInPlan): +1 for a square inside corner, -1 for a square outside one.
 *  - along / normal: unit vectors [x, z] of the neighbor's face - the way it leaves the corner point, and the
 *    way it faces - for trim that turns the corner onto it.
 */
export interface FaceCornerCut {
  kind: "inside" | "outside";
  x: number;
  slope: number;
  along: [number, number];
  normal: [number, number];
}

/**
 * The corner of a face at an end of its wall, or null where there is none (a free end, a wall continuing in
 * line). Which kind of corner it is comes from the document (faceCorner); the numbers are worked out here
 * from the two walls' bodies, so they follow alignment and thickness.
 */
export function faceCornerCut(doc: BuildingDocument, wall: WallElement, face: WallFaceRole, end: "start" | "end"): FaceCornerCut | null {
  const corner = faceCorner(doc, wall, face, end);
  const other = corner.wall;
  if (corner.kind === "none" || !other) return null;
  const axis = wallAxis(wall), length = wallLength(wall);
  if (length < SAME) return null;
  const dir = { x: (axis.end.x - axis.start.x) / length, z: (axis.end.z - axis.start.z) / length };
  const right = { x: -dir.z, z: dir.x }; // wall-local +Z in plan
  const toLocal = (v: PlanPoint): [number, number] => [v.x * dir.x + v.z * dir.z, v.x * right.x + v.z * right.z];
  const sign = faceSign(wall, face);
  const onward = end === "end" ? 1 : -1; // wall-local X direction in which the wall would go on past this end
  const otherAxis = wallAxis(other), otherLength = wallLength(other);
  if (otherLength < SAME) return null;
  const along = toLocal({ x: (otherAxis.end.x - otherAxis.start.x) / otherLength, z: (otherAxis.end.z - otherAxis.start.z) / otherLength });
  // The neighbor's face that this face meets: in an inside corner the one looking back along this wall,
  // round an outside corner the one looking onward.
  let normal: [number, number] = [-along[1], along[0]];
  const wanted = corner.kind === "inside" ? -onward : onward;
  if (normal[0] * wanted < 0) normal = [-normal[0], -normal[1]];
  const from = toLocal({ x: otherAxis.start.x - axis.start.x, z: otherAxis.start.z - axis.start.z });
  const onFace: [number, number] = [from[0] + normal[0] * other.thickness / 2, from[1] + normal[1] * other.thickness / 2];
  // This face is the line z = faceZ; the neighbor's is onFace + t * along.
  if (Math.abs(along[1]) < 1e-6) return null;
  const faceZ = sign * wall.thickness / 2;
  const x = onFace[0] + ((faceZ - onFace[1]) / along[1]) * along[0];
  const endX = end === "end" ? length : 0;
  if (Math.abs(x - endX) > CORNER_REACH * Math.max(wall.thickness, other.thickness)) return null;
  // The angle between the two faces on the trim's side: 180 less the neighbor's turn inside, 180 more outside.
  const turn = THREE.MathUtils.degToRad(corner.angle ?? 90);
  const between = corner.kind === "inside" ? Math.PI - turn : Math.PI + turn;
  // The neighbor's face leaves the corner toward this face's side (inside) or away behind it (outside).
  const leaving = corner.kind === "inside" ? sign : -sign;
  const leave: [number, number] = along[1] * leaving > 0 ? along : [-along[0], -along[1]];
  return { kind: corner.kind, x, slope: 1 / Math.tan(between / 2), along: leave, normal };
}

/**
 * The cut for an end of a horizontal run. "return" turns every end back to the wall. Any other end that is
 * at the wall's own end is cut for the corner there - looking at the neighboring wall:
 *  - round an OUTSIDE corner it is mitered, long toward the front, whatever the treatment: a butt or a cope
 *    only exists in an inside corner, and this way two walls' pieces meet cleanly whatever their settings;
 *  - in an INSIDE corner "miter" is cut short toward the front; butt and cope are square (the run stops at
 *    the neighbor's face - see horizontalPiece; a cope is drawn like a butt).
 * Where there is no corner (a free end) or an opening stops the run (it butts the casing) the end is square.
 */
export function horizontalEndCut(endTreatment: EndTreatment, atWallEnd: boolean, projection: number, corner: Pick<FaceCornerCut, "slope"> | null = null): EndCut {
  if (endTreatment === "return") return returned(projection);
  /** A negative slope is an outside corner (see FaceCornerCut.slope). */
  const outside = !!corner && corner.slope < 0;
  if ((endTreatment === "miter" || outside) && atWallEnd && corner) return Math.abs(corner.slope - 1) < 1e-9 ? MITER_IN_PLAN : miterInPlan(corner.slope);
  return BUTT;
}

/** A horizontal piece with the trim's profile: y is its bottom edge. upsideDown puts the profile's floor side at the top (crown). */
function horizontalPiece(b: Builder, name: string, x0: number, x1: number, y: number, upsideDown = false, part?: string, projection = b.trim.projection): void {
  const { trim } = b;
  if (x1 - x0 < SAME) return;
  const outline = profileOutline(trim.profile, trim.height, projection, trim.customProfile);
  // The piece's low end is toward the wall's start, its high end toward the wall's end. Any end at a
  // corner but a returned one runs to the corner point - where this face meets the neighbor's - not to the
  // end of the wall's line: short of it in an inside corner (not buried in the neighbor), past it round an outside one.
  const corner = (x: number, end: EndTreatment): FaceCornerCut | null =>
    end === "return" ? null : x < SAME ? b.corners.start : x > b.length - SAME ? b.corners.end : null;
  const startCorner = corner(x0, trim.ends.start), endCorner = corner(x1, trim.ends.end);
  const cut = (x: number, end: EndTreatment, at: FaceCornerCut | null) => horizontalEndCut(end, x < SAME || x > b.length - SAME, projection, at);
  const startCut = cut(x0, trim.ends.start, startCorner), endCut = cut(x1, trim.ends.end, endCorner);
  x0 = startCorner?.x ?? x0;
  x1 = endCorner?.x ?? x1;
  if (x1 - x0 < SAME) return; // the neighbors' bodies cover the whole run
  const geometry = sweepProfile(outline, x1 - x0, startCut, endCut);
  const origin = onFace(b, x0, upsideDown ? y + trim.height : y);
  addMesh(b, name, placeOnWall(geometry, origin, X(), upsideDown ? Y().negate() : Y(), b.out), b.material, part);
}

/** An upright piece centered on x, as wide as the trim's "height", with the profile's edge on both sides. */
function verticalPiece(b: Builder, name: string, x: number, y0: number, y1: number, width = b.trim.height, projection = b.trim.projection): void {
  if (y1 - y0 < SAME) return;
  const geometry = sweepProfile(symmetricOutline(b.trim, width, projection), y1 - y0);
  addMesh(b, name, placeOnWall(geometry, onFace(b, x - width / 2, y0), Y(), X(), b.out));
}

/** A plain block on the face, centered on x, from y0 to y1. */
function block(b: Builder, name: string, x: number, y0: number, y1: number, width: number, depth: number, material = b.material): THREE.Mesh {
  const geometry = new THREE.BoxGeometry(width, y1 - y0, depth);
  geometry.translate(x, (y0 + y1) / 2, b.faceZ + b.out.z * depth / 2);
  return addMesh(b, name, geometry, material);
}

// ---------- one builder per kind of run ----------

/** Baseboard, chair rail / wainscot cap, finish transition: the profile along each run. Crown hangs from the ceiling, so its profile is turned over. */
function buildHorizontalRuns(b: Builder, runs: TrimRun[], label: string, upsideDown: boolean): void {
  runs.forEach((run, i) => {
    const { x0, x1, y0 } = ordered(run);
    horizontalPiece(b, label + "-" + (i + 1), x0, x1, y0, upsideDown);
  });
}

/** Battens (and any other upright run): an upright board per run. */
function buildVerticalRuns(b: Builder, runs: TrimRun[], label: string): void {
  runs.forEach((run, i) => {
    const { x0, y0, y1 } = ordered(run);
    verticalPiece(b, label + "-" + (i + 1), x0, y0, y1);
  });
}

/**
 * Corner trim: an upright board at each end of its extent. A board at an end of the WALL looks at what the
 * wall meets there: at a corner it stands at the corner point (beside the neighbor in an inside corner, out
 * on the corner fill round an outside one), and when the trim wraps the end it goes on round it -
 *  - a free end: a board across the wall's end surface and a matching board on the other face;
 *  - a corner: a matching board on the neighboring wall's face, so the two cover the corner itself.
 * The wrapping boards are plain boards as thick as the projection; they carry userData.part = "wrap".
 */
function buildCornerTrim(b: Builder, runs: TrimRun[], doc: BuildingDocument, wall: WallElement): void {
  const { trim } = b;
  const width = trim.height, depth = trim.projection, half = wall.thickness / 2;
  runs.forEach((run, i) => {
    const { x0: center, y0, y1 } = ordered(run);
    if (y1 - y0 < SAME) return;
    const name = "corner-trim-" + (i + 1);
    const end = center - width / 2 < SAME ? "start" : center + width / 2 > b.length - SAME ? "end" : null;
    if (!end) { verticalPiece(b, name, center, y0, y1); return; }
    const into = end === "start" ? 1 : -1; // wall-local X direction from this end into the wall
    const corner = b.corners[end];
    const endX = end === "start" ? 0 : b.length;
    verticalPiece(b, name, (corner?.x ?? endX) + into * width / 2, y0, y1);
    if (!trim.wrapsEnd) return;
    const box = (x0: number, x1: number, z0: number, z1: number) =>
      new THREE.BoxGeometry(Math.abs(x1 - x0), y1 - y0, Math.abs(z1 - z0)).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    if (corner) {
      // Onto the neighbor's face: from the corner point the way that face leaves it. Round an outside corner
      // the board starts one thickness early, so it covers the edge of this wall's board.
      const lap = corner.kind === "outside" ? depth : 0;
      const board = new THREE.BoxGeometry(width + lap, y1 - y0, depth).translate((width - lap) / 2, (y1 - y0) / 2, depth / 2);
      const along = new THREE.Vector3(corner.along[0], 0, corner.along[1]), out = new THREE.Vector3(corner.normal[0], 0, corner.normal[1]);
      addMesh(b, name + "-wrap", placeOnWall(board, new THREE.Vector3(corner.x, y0, b.faceZ), along, Y(), out), b.material, "wrap");
    } else if (wallEndMeeting(doc, wall, end).kind === "free") {
      const outer = endX - into * depth; // the outside of the board on the end surface
      addMesh(b, name + "-wrap-end", box(outer, endX, -half - depth, half + depth), b.material, "wrap");
      addMesh(b, name + "-wrap-face", box(endX, endX + into * width, -b.faceZ, -b.faceZ - b.out.z * depth), b.material, "wrap");
    }
  });
}

// ---------- reveals: real grooves ----------

/** A reveal's groove on a face: a rectangle of the face (wall-local x / y) cut `depth` into the wall. */
export interface RevealGroove { trimId: string; x0: number; x1: number; y0: number; y1: number; depth: number }

/** How deep a reveal is really cut: its "projection" (for a reveal that is its depth), kept well inside the wall. */
const grooveDepth = (trim: TrimElement, wall: WallElement): number =>
  Math.max(0.001, Math.min(trim.projection, wall.thickness * REVEAL_MAX_DEPTH));

function groovesOf(doc: BuildingDocument, trim: TrimElement, wall: WallElement): RevealGroove[] {
  const width = trim.height, depth = grooveDepth(trim, wall);
  return trimRuns(doc, trim).map((run): RevealGroove => {
    const { x0, x1, y0, y1 } = ordered(run);
    return isVertical(run)
      ? { trimId: trim.id, x0: x0 - width / 2, x1: x0 + width / 2, y0, y1, depth }
      : { trimId: trim.id, x0, x1, y0, y1: Math.min(wall.height, y0 + width), depth };
  }).filter((g) => g.x1 - g.x0 > SAME && g.y1 - g.y0 > SAME);
}

/**
 * The grooves that the reveals on one face of a wall cut into it. The wall's own mesh leaves these
 * rectangles out of the face (buildFinishedWall); the reveal's trim draws the inside of each groove.
 */
export function revealGrooves(doc: BuildingDocument, wall: WallElement, face: WallFaceRole): RevealGroove[] {
  return doc.elements.flatMap((e) =>
    e.kind === "trim" && e.wallId === wall.id && e.face === face && TRIM_APPLICATIONS[e.application]?.runs === "recess" ? groovesOf(doc, e, wall) : []);
}

/**
 * Casing: a piece along each edge of the opening, lying on the side away from the opening. The profile's
 * floor side (its thick, plain edge) is the casing's outer edge and its shaped edge faces the opening,
 * the way casing is milled.
 * Where two pieces meet: "miter" cuts both at 45 degrees; butt and cope run the horizontal piece (head, or
 * the bottom piece under a window) over the ends of the legs; "return" does the same with the head running
 * a little past the legs and its ends turned back to the wall.
 */
function buildCasing(b: Builder, runs: TrimRun[]): void {
  const { trim } = b;
  if (!runs.length) return;
  const points = runs.flatMap((run) => [run.from, run.to]);
  const center: Point2 = [points.reduce((s, p) => s + p[0], 0) / points.length, points.reduce((s, p) => s + p[1], 0) / points.length];
  const outline = profileOutline(trim.profile, trim.height, trim.projection, trim.customProfile);
  const meets = (run: TrimRun, point: Point2) =>
    runs.some((other) => other !== run && [other.from, other.to].some((p) => Math.abs(p[0] - point[0]) < SAME && Math.abs(p[1] - point[1]) < SAME));
  runs.forEach((run) => {
    const dx = run.to[0] - run.from[0], dy = run.to[1] - run.from[1], length = Math.hypot(dx, dy);
    if (length < SAME) return;
    const along = new THREE.Vector3(dx / length, dy / length, 0);
    // across the piece, pointing away from the opening
    const mid: Point2 = [(run.from[0] + run.to[0]) / 2, (run.from[1] + run.to[1]) / 2];
    const across = new THREE.Vector3(-along.y, along.x, 0);
    if (across.x * (mid[0] - center[0]) + across.y * (mid[1] - center[1]) < 0) across.negate();
    const upright = isVertical(run);
    const corners = trim.ends.start; // every corner alike: casing has no free end
    const cornerCut = (): EndCut => {
      if (corners === "miter") return miterOnFace(-1, trim.height); // longest at the outer edge
      if (upright) return BUTT;
      return corners === "return" ? returned(trim.projection, trim.height + HEAD_OVERHANG) : extended(trim.height);
    };
    const geometry = sweepProfile(outline, length, meets(run, run.from) ? cornerCut() : BUTT, meets(run, run.to) ? cornerCut() : BUTT);
    const name = upright ? (mid[0] < center[0] ? "casing-leg-start" : "casing-leg-end") : (mid[1] > center[1] ? "casing-head" : "casing-sill");
    const outerEdge = onFace(b, run.from[0] + across.x * trim.height, run.from[1] + across.y * trim.height);
    addMesh(b, name, placeOnWall(geometry, outerEdge, along, across.clone().negate(), b.out));
  });
}

/** Panel (picture-frame) molding: four pieces around each rectangle, the profile's floor side on the outer edge. */
function buildPanelMolding(b: Builder, runs: TrimRun[]): void {
  const { trim } = b;
  const outline = profileOutline(trim.profile, trim.height, trim.projection, trim.customProfile);
  const mitered = trim.ends.start === "miter" || trim.ends.start === "return"; // a closed path has no free end to return
  runs.forEach((run, i) => {
    const { x0, x1, y0, y1 } = ordered(run);
    if (x1 - x0 < 2 * trim.height || y1 - y0 < 2 * trim.height) return; // too small to have an inside
    const rail = mitered ? miterOnFace(-1) : BUTT, stile = mitered ? miterOnFace(-1) : extended(-trim.height);
    const piece = (name: string, length: number, cut: EndCut, origin: THREE.Vector3, along: THREE.Vector3, inward: THREE.Vector3) =>
      addMesh(b, "panel-" + (i + 1) + "-" + name, placeOnWall(sweepProfile(outline, length, cut, cut), origin, along, inward, b.out));
    piece("bottom", x1 - x0, rail, onFace(b, x0, y0), X(), Y());
    piece("top", x1 - x0, rail, onFace(b, x0, y1), X(), Y().negate());
    piece("left", y1 - y0, stile, onFace(b, x0, y0), Y(), X());
    piece("right", y1 - y0, stile, onFace(b, x1, y0), Y(), X().negate());
  });
}

/** Pilaster: a shaft as wide as the trim's "height" standing "projection" off the face, on an optional base (plinth and molding) and under an optional capital. */
function buildPilaster(b: Builder, runs: TrimRun[]): void {
  const { trim } = b;
  const width = trim.height, depth = trim.projection;
  runs.forEach((run, i) => {
    const { x0: x, y0, y1 } = ordered(run);
    const tall = y1 - y0;
    if (tall < SAME) return;
    const prefix = runs.length > 1 ? "pilaster-" + (i + 1) + "-" : "";
    const step = width * 0.12; // how far each molding of the base and capital steps out
    const baseHeight = trim.pilaster.base ? Math.min(width * 1.1, tall * 0.2) : 0;
    const capitalHeight = trim.pilaster.capital ? Math.min(width * 0.8, tall * 0.15) : 0;
    if (baseHeight > 0) {
      block(b, prefix + "base-plinth", x, y0, y0 + baseHeight * 0.7, width + 2 * step, depth + step);
      block(b, prefix + "base-molding", x, y0 + baseHeight * 0.7, y0 + baseHeight, width + step, depth + step / 2);
    }
    if (capitalHeight > 0) {
      const top = y1, bottom = y1 - capitalHeight;
      block(b, prefix + "capital-necking", x, bottom, bottom + capitalHeight * 0.25, width + step, depth + step / 2);
      block(b, prefix + "capital-bell", x, bottom + capitalHeight * 0.25, bottom + capitalHeight * 0.65, width + 2 * step, depth + step);
      block(b, prefix + "capital-abacus", x, bottom + capitalHeight * 0.65, top, width + 3 * step, depth + 1.5 * step);
    }
    verticalPiece(b, prefix + "shaft", x, y0 + baseHeight, y1 - capitalHeight, width, depth);
  });
}

/**
 * Reveal (shadow gap): a real groove. The wall's face is cut away over it (see revealGrooves); this is the
 * groove's inside - its back and its four sides, facing into the groove - in the trim's material, darkened
 * because a recess lies in shadow.
 */
function buildReveal(b: Builder, doc: BuildingDocument, wall: WallElement): void {
  const look = trimLook(b.trim);
  const material = new THREE.MeshStandardMaterial({ color: new THREE.Color(look.color).multiplyScalar(REVEAL_SHADE), name: look.name + " (Reveal)", roughness: 1 });
  groovesOf(doc, b.trim, wall).forEach((g, i) => {
    // A box seen from the inside (its front, in the plane of the face, left open): made as a box and turned inside out.
    const box = new THREE.BoxGeometry(g.x1 - g.x0, g.y1 - g.y0, g.depth).toNonIndexed();
    const p = box.getAttribute("position") as THREE.BufferAttribute, n = box.getAttribute("normal") as THREE.BufferAttribute, uv = box.getAttribute("uv") as THREE.BufferAttribute;
    const positions: number[] = [], uvs: number[] = [];
    for (let t = 0; t < p.count; t += 3) {
      if (n.getZ(t) > 0.5) continue; // the open front (the box is made with its front toward +z)
      for (const k of [t, t + 2, t + 1]) { positions.push(p.getX(k), p.getY(k), p.getZ(k)); uvs.push(uv.getX(k), uv.getY(k)); }
    }
    box.dispose();
    const inside = new THREE.BufferGeometry();
    inside.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    inside.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    // The box is centered; its front (+z) goes to the face, its back `depth` into the wall.
    const origin = new THREE.Vector3((g.x0 + g.x1) / 2, (g.y0 + g.y1) / 2, b.faceZ - b.out.z * g.depth / 2);
    addMesh(b, "reveal-" + (i + 1), placeOnWall(inside, origin, X(), Y(), b.out), material);
  });
}

/**
 * Wainscoting: paneling from the wall's bottom up to the trim's elevation (one slab per stretch between
 * openings, "projection" thick), in its own finish material, and - when capped - the cap rail along its
 * top: "height" tall, in the trim's material and profile, standing a nosing in front of the paneling.
 * A color override paints both.
 * The cap's meshes carry userData.part = "cap": clicking the strip along the top edits the cap, clicking
 * the area below it edits the wainscoting.
 */
function buildWainscot(b: Builder, runs: TrimRun[], ctx: GeometryContext): void {
  const { trim } = b;
  const look = materialLook(ctx.doc, trim.wainscot.materialId, trim.color);
  runs.forEach((run, i) => {
    const { x0, x1, y0, y1 } = ordered(run);
    if (x1 - x0 < SAME || y1 - y0 < SAME) return;
    // Boards and beads run up the wall (angle 0); tile keeps its courses level either way.
    const material = surfaceMaterial(look.pattern, look.color, x1 - x0, y1 - y0, 1, 0, look.name);
    // The material repeats the pattern at real size over the slab's front; on its thin edges the pattern is squeezed, which cannot be seen.
    block(b, "wainscot-panel-" + (i + 1), (x0 + x1) / 2, y0, y1, x1 - x0, trim.projection, material);
  });
  if (!trim.wainscot.capped) return;
  wainscotCapRuns(ctx.doc, trim).forEach((run, i) => {
    const { x0, x1, y0 } = ordered(run);
    horizontalPiece(b, "wainscot-cap-" + (i + 1), x0, x1, y0, false, "cap", trim.projection + WAINSCOT_CAP_NOSING);
  });
}

const RUN_LABEL: Record<TrimElement["application"], string> = {
  "baseboard": "baseboard", "crown": "crown", "casing": "casing", "chair-rail": "chair-rail", "wainscot": "wainscot",
  "panel-molding": "panel", "batten": "batten", "pilaster": "pilaster", "corner-trim": "corner-trim", "reveal": "reveal",
  "finish-transition": "transition",
};

/**
 * The trim as a group of named meshes in wall-local coordinates.
 * Which builder is used follows from how the application runs (TRIM_APPLICATIONS[...].runs), so a new
 * application that runs like an existing one needs no code here.
 */
export function buildTrim(trim: TrimElement, wall: WallElement, ctx: GeometryContext): THREE.Object3D {
  const sign = faceSign(wall, trim.face);
  const group = new THREE.Group();
  group.userData.layer = "finish";
  const b: Builder = {
    trim, length: wallLength(wall), faceZ: sign * wall.thickness / 2, out: new THREE.Vector3(0, 0, sign),
    material: trimMaterial(trim), group,
    corners: { start: faceCornerCut(ctx.doc, wall, trim.face, "start"), end: faceCornerCut(ctx.doc, wall, trim.face, "end") },
  };
  const runs = trimRuns(ctx.doc, trim);
  const label = RUN_LABEL[trim.application] ?? "trim";
  // A run drawn the other way than its application usually goes (an upright reveal or transition) is still built the way it is drawn.
  const upright = runs.filter(isVertical), level = runs.filter((run) => !isVertical(run));
  switch (TRIM_APPLICATIONS[trim.application]?.runs) {
    case "opening": buildCasing(b, runs); break;
    case "closed-path": buildPanelMolding(b, runs); break;
    case "region": buildWainscot(b, runs, ctx); break;
    case "recess": buildReveal(b, ctx.doc, wall); break;
    case "face-vertical":
      if (trim.application === "pilaster") buildPilaster(b, runs);
      else if (trim.application === "corner-trim") buildCornerTrim(b, runs, ctx.doc, wall);
      else buildVerticalRuns(b, runs, label);
      break;
    case "ceiling": buildHorizontalRuns(b, level, label, true); buildVerticalRuns(b, upright, label); break;
    default: buildHorizontalRuns(b, level, label, false); buildVerticalRuns(b, upright, label); break;
  }
  return group;
}
