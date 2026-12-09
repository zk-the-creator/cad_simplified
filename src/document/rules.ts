// The rules of the wall system: what must hold for a document to make physical sense.
//
// documentProblems(doc) lists everything that is wrong, each problem naming the element it is about:
//   "error"   - not buildable. The editor refuses an edit that would introduce one (see Editor.documentChanged),
//               so EVERY edit path - the inspector, the Move Tool, a wall type change, shortening a wall - is
//               covered by the same check, and the message says which element is in the way.
//   "warning" - a flag to show (a door swinging into another wall, a fixture in a pocket door's cavity); it never blocks.
//
// Rules enforced here:
//   - a wall has positive length, height and layer thickness
//   - a rough opening, with the framing it needs beside it (king and jack studs) and above it (top plates),
//     fits within the wall: clear of both ends, of the corner where another wall meets an end, and of the top;
//     the header over it must fit under the top plates too (refused, with the reason)
//   - two independent rough openings do not occupy the same space (a transom or sidelight belongs to its door)
//   - no wall ends (a T-junction) on an opening of another wall: it needs solid wall to butt into
//   - trim that runs "between" two distances runs forward and stays within its wall
//   - a niche stops inside the wall; niches on opposite faces may share a spot only if their depths do not meet
//   - a fixture's edge keeps FIXTURE_EDGE_MARGIN from the wall's edges and from openings, and it does not sit on trim or casing
//   - a door's handle is 30 to 48 in above the bottom of its leaf
//   - door and sash movement needs clearance (warnings), and a pocket door's cavity is reserved (warnings)
//   - a door leaf narrower than MIN_LEAF_WIDTH is flagged (warning)
//   - foundations, their access and penetrations, and the support alignment of the walls on them: foundationRules.ts
//     (supportOffsets and accessCandidateProblems are re-exported here)
// An opening may carry the options of types it used to be; every check reads the current type's only (doorOf, ...).
import type { BuildingDocument, FixtureElement, Id, OpeningElement, PlanPoint, TrimElement, WallElement } from "./types";
import { displayName } from "./document";
import { wallAxis, wallLayers } from "./assemblies";
import { faceSign, hostWall, openingsOn, sideSign, wallLength } from "./host";
import { DOOR_HANDLE_HEIGHT, doorLeaves, doorOf, framingAllowance, headerDepth, isThrough, nextOpeningId, nicheOf, openingName, pocketCavity, roughRect, sashHingeAxis, topPlateDepth, windowOf } from "./openings";
import { CORE_TYPES, STUD_SIZES } from "./assemblies";
import { FIXTURE_EDGE_MARGIN, fixtureSpot } from "./fixtures";
import { len } from "./messages";
import { accessCandidateProblems, foundationProblems } from "./foundationRules";
import type { FoundationElement } from "./types";
import type { AccessCut, AccessHost } from "./foundations";
export { accessCandidateProblems } from "./foundationRules";
export { supportOffsets, SUPPORT_TOLERANCE, type SupportOffset } from "./foundationWalls";

export interface Problem {
  /** The element the problem is about (the one to fix, and to name). */
  elementId: Id;
  message: string;
  severity: "error" | "warning";
  /** What kind of problem it is, stable while the problem lasts - so an edit that does not cause it is not blamed for it. */
  code: string;
  /** Other elements involved (the opening it overlaps, the wall it hits). */
  relatedIds?: Id[];
}

// ---------- lengths in messages ----------

// (The formatter lives in messages.ts, shared with the foundation functions; setLengthFormatter is re-exported here.)
export { setLengthFormatter, setSmallLengthFormatter } from "./messages";

const EPS = 1e-6;

// ---------- plan geometry ----------

/** A point given in wall-local coordinates (x along the wall's body from its start, z across, + = right side) as a plan point. */
export function wallLocalToPlan(wall: WallElement, x: number, z: number): PlanPoint {
  const axis = wallAxis(wall);
  const dx = axis.end.x - axis.start.x, dz = axis.end.z - axis.start.z, length = Math.hypot(dx, dz) || 1;
  const dir = { x: dx / length, z: dz / length };
  return { x: axis.start.x + dir.x * x - dir.z * z, z: axis.start.z + dir.z * x + dir.x * z };
}

/** The wall's body in plan: a rectangle around its centerline. */
function wallFootprint(wall: WallElement): PlanPoint[] {
  const length = wallLength(wall), half = wall.thickness / 2;
  return [wallLocalToPlan(wall, 0, -half), wallLocalToPlan(wall, length, -half), wallLocalToPlan(wall, length, half), wallLocalToPlan(wall, 0, half)];
}

const cross = (o: PlanPoint, a: PlanPoint, b: PlanPoint) => (a.x - o.x) * (b.z - o.z) - (a.z - o.z) * (b.x - o.x);

function segmentsCross(a: PlanPoint, b: PlanPoint, c: PlanPoint, d: PlanPoint): boolean {
  const d1 = cross(c, d, a), d2 = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d);
  return ((d1 > EPS && d2 < -EPS) || (d1 < -EPS && d2 > EPS)) && ((d3 > EPS && d4 < -EPS) || (d3 < -EPS && d4 > EPS));
}

function pointInPolygon(p: PlanPoint, polygon: PlanPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i], b = polygon[j];
    if ((a.z > p.z) !== (b.z > p.z) && p.x < ((b.x - a.x) * (p.z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}

/** Whether two plan polygons share any area (edges crossing, or one inside the other). */
export function polygonsOverlap(a: PlanPoint[], b: PlanPoint[]): boolean {
  if (a.length < 3 || b.length < 3) return false;
  for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) {
    if (segmentsCross(a[i], a[(i + 1) % a.length], b[j], b[(j + 1) % b.length])) return true;
  }
  return a.some((p) => pointInPolygon(p, b)) || b.some((p) => pointInPolygon(p, a));
}

// ---------- where a wall's ends are taken up by a corner ----------

interface EndClearance { clear: number; by?: WallElement }

/**
 * How much of each end of a wall lies inside another wall that meets it there (a corner, or a T where
 * this wall's end runs into the other's side): half the other wall's thickness, more when they meet at a slant.
 */
export function endClearances(doc: BuildingDocument, wall: WallElement): { start: EndClearance; end: EndClearance } {
  const result = { start: { clear: 0 } as EndClearance, end: { clear: 0 } as EndClearance };
  const length = wallLength(wall);
  if (length < EPS) return result;
  const dir = { x: (wall.end.x - wall.start.x) / length, z: (wall.end.z - wall.start.z) / length };
  for (const other of doc.elements) {
    if (other.kind !== "wall" || other.id === wall.id || other.storyId !== wall.storyId) continue;
    const oLength = wallLength(other);
    if (oLength < EPS) continue;
    const oDir = { x: (other.end.x - other.start.x) / oLength, z: (other.end.z - other.start.z) / oLength };
    const sin = Math.abs(dir.x * oDir.z - dir.z * oDir.x);
    if (sin < 0.05) continue; // in line with this wall: it continues it rather than crossing its end
    for (const key of ["start", "end"] as const) {
      const p = wall[key];
      // Is this end on the other wall's line, within its length?
      const along = (p.x - other.start.x) * oDir.x + (p.z - other.start.z) * oDir.z;
      const off = Math.abs((p.x - other.start.x) * oDir.z - (p.z - other.start.z) * oDir.x);
      if (off > 1e-3 || along < -1e-3 || along > oLength + 1e-3) continue;
      const clear = Math.min(other.thickness / 2 / sin, other.thickness * 3);
      if (clear > result[key].clear) result[key] = { clear, by: other };
    }
  }
  return result;
}

// ---------- sweeps: the room a moving leaf or sash needs ----------

export interface Sweep {
  openingId: Id;
  /** "swing": a leaf or sash turning about a hinge. "slide": a leaf traveling along the wall. */
  kind: "swing" | "slide";
  /** Swing: the hinge. Slide: the leaf's leading edge when closed. */
  pivot: PlanPoint;
  /** The leaf's free (or leading) edge when closed ... */
  from: PlanPoint;
  /** ... and when as far open as it goes. */
  to: PlanPoint;
  /** Swing: the leaf's width. Slide: the distance travelled. */
  radius: number;
  /** The area swept, in plan (story coordinates). */
  polygon: PlanPoint[];
  /** A pocket door's travel is inside the wall, so it cannot hit anything outside it. */
  inWall: boolean;
}

const DEG = Math.PI / 180;

/** A sector in wall-local coordinates: pivot at (x, z), the leaf first pointing along ux (+1 / -1), turning toward the side `out` (+1 = +Z). */
function sector(wall: WallElement, x: number, z: number, ux: number, out: number, radius: number, degrees: number): { polygon: PlanPoint[]; end: PlanPoint } {
  const sweep = Math.min(Math.max(degrees, 0), 180) * DEG;
  const steps = Math.max(2, Math.ceil(sweep / (7.5 * DEG)));
  const at = (a: number) => wallLocalToPlan(wall, x + ux * radius * Math.cos(a), z + out * radius * Math.sin(a));
  const arc = Array.from({ length: steps + 1 }, (_, i) => at((sweep * i) / steps));
  return { polygon: [wallLocalToPlan(wall, x, z), ...arc], end: arc[arc.length - 1] };
}

/**
 * The room a door needs to open all the way (its maximum travel, not the previewed percentage), in plan:
 * one sweep per moving leaf. A hinged leaf sweeps a sector about its hinge on the face it swings toward; a
 * bi-fold leaf folds within half its width; a sliding leaf covers a strip along that face; a pocket leaf
 * travels inside the wall. The geometry draws the swing arc or travel arrow from the same numbers.
 */
export function doorSweep(doc: BuildingDocument, opening: OpeningElement): Sweep[] {
  const wall = hostWall(doc, opening);
  const door = doorOf(opening);
  if (!wall || !door) return [];
  const out = faceSign(wall, door.swing);
  const face = (out * wall.thickness) / 2;
  const travel = door.movement.maxTravel;
  return doorLeaves(wall, opening).filter((l) => l.moving).map((leaf): Sweep => {
    const ux = Math.sign(leaf.freeX - leaf.hingeX) || 1;
    if (door.operation === "hinged" || door.operation === "bifold") {
      // A bi-fold leaf is two panels: folded, it stands out half its width.
      const radius = door.operation === "bifold" ? leaf.width / 2 : leaf.width;
      const s = sector(wall, leaf.hingeX, face, ux, out, radius, travel > 0 ? travel : 90);
      return { openingId: opening.id, kind: "swing", pivot: s.polygon[0], from: s.polygon[1], to: s.end, radius, polygon: s.polygon, inWall: false };
    }
    const distance = leaf.width * Math.min(1, Math.max(0, travel > 0 ? travel : 1));
    const pocket = door.operation === "pocket";
    const z0 = pocket ? -door.leafThickness / 2 : face, z1 = pocket ? door.leafThickness / 2 : face + out * door.leafThickness;
    const far = leaf.hingeX - ux * distance;
    const zMid = (z0 + z1) / 2;
    return {
      openingId: opening.id, kind: "slide", inWall: pocket, radius: distance,
      pivot: wallLocalToPlan(wall, leaf.hingeX, zMid), from: wallLocalToPlan(wall, leaf.hingeX, zMid), to: wallLocalToPlan(wall, far, zMid),
      polygon: [wallLocalToPlan(wall, leaf.freeX, z0), wallLocalToPlan(wall, far, z0), wallLocalToPlan(wall, far, z1), wallLocalToPlan(wall, leaf.freeX, z1)],
    };
  });
}

/**
 * The room a window's operable sashes need, in plan: a casement (hinged at a side) sweeps a sector
 * outward; an awning (hinged at the top) projects a strip outward, a hopper (hinged at the bottom) inward.
 * Sliding sashes stay within the frame and need none.
 */
export function sashSweep(doc: BuildingDocument, opening: OpeningElement): Sweep[] {
  const wall = hostWall(doc, opening);
  const win = windowOf(opening);
  if (!wall || !win) return [];
  const { maxTravel } = win.movement;
  if (!win.movement.axis.startsWith("hinge")) return [];
  const axis = win.movement.axis; // top- and bottom-hinged sashes all move alike; side-hinged ones are mirrored per section
  const out = faceSign(wall, axis === "hinge-bottom" ? "interior" : "exterior");
  const face = (out * wall.thickness) / 2;
  const toRight = sideSign(wall, "right"); // wall-local X direction of "left to right, seen from the interior"
  const leftEdge = opening.distanceAlongWall - (toRight * win.unitWidth) / 2;
  const total = win.layout.sections.reduce((sum, s) => sum + Math.max(0, s.proportion), 0) || 1;
  const sweeps: Sweep[] = [];
  let offset = 0;
  for (const [index, section] of win.layout.sections.entries()) {
    const share = Math.max(0, section.proportion) / total;
    const columns = win.layout.direction === "columns";
    const width = columns ? win.unitWidth * share : win.unitWidth;
    const height = columns ? win.unitHeight : win.unitHeight * share;
    const x0 = leftEdge + toRight * (columns ? offset : 0), x1 = x0 + toRight * width; // its left and right edges, seen from the interior
    if (columns) offset += width;
    if (!section.operable) continue;
    if (axis === "hinge-left" || axis === "hinge-right") {
      const hingedLeft = sashHingeAxis(win, index) === "hinge-left"; // each casement hinges on its outer edge
      const hinge = hingedLeft ? x0 : x1, ux = hingedLeft ? toRight : -toRight;
      const s = sector(wall, hinge, face, ux, out, width, maxTravel > 0 ? maxTravel : 90);
      sweeps.push({ openingId: opening.id, kind: "swing", pivot: s.polygon[0], from: s.polygon[1], to: s.end, radius: width, polygon: s.polygon, inWall: false });
    } else {
      const reach = height * Math.sin(Math.min(Math.max(maxTravel, 0), 90) * DEG);
      const mid = (x0 + x1) / 2;
      sweeps.push({
        openingId: opening.id, kind: "swing", radius: height, inWall: false,
        pivot: wallLocalToPlan(wall, mid, face), from: wallLocalToPlan(wall, mid, face), to: wallLocalToPlan(wall, mid, face + out * reach),
        polygon: [wallLocalToPlan(wall, x0, face), wallLocalToPlan(wall, x1, face), wallLocalToPlan(wall, x1, face + out * reach), wallLocalToPlan(wall, x0, face + out * reach)],
      });
    }
  }
  return sweeps;
}

/** A polygon pulled in a little toward its middle, so things that merely touch are not counted as colliding. */
function shrunk(polygon: PlanPoint[], by = 0.02): PlanPoint[] {
  const c = polygon.reduce((s, p) => ({ x: s.x + p.x / polygon.length, z: s.z + p.z / polygon.length }), { x: 0, z: 0 });
  return polygon.map((p) => {
    const d = Math.hypot(p.x - c.x, p.z - c.z);
    const k = d > by ? (d - by) / d : 0;
    return { x: c.x + (p.x - c.x) * k, z: c.z + (p.z - c.z) * k };
  });
}

// ---------- the checks ----------

const name = (doc: BuildingDocument, id: Id | undefined): string => {
  const el = doc.elements.find((e) => e.id === id);
  return el ? displayName(el) : "a missing element";
};

function wallProblems(wall: WallElement): Problem[] {
  const problems: Problem[] = [];
  const error = (code: string, message: string) => problems.push({ elementId: wall.id, severity: "error", code, message });
  const label = displayName(wall);
  if (!(wallLength(wall) > EPS)) error("wall-length", `${label} needs a length of more than 0: its start and end are the same point.`);
  if (!(wall.height > 0)) error("wall-height", `${label} needs a height of more than 0.`);
  const layers = wallLayers(wall);
  const bad = layers.find((l) => !(l.thickness > 0));
  if (layers.length === 0 || bad) error("wall-layers", `${label}: every layer of its assembly needs a thickness of more than 0${bad ? ` ("${bad.name}" has none)` : ""}.`);
  else if (!(wall.thickness > 0)) error("wall-thickness", `${label} needs a thickness of more than 0.`);
  if (CORE_TYPES[wall.framing.core]?.studs && !STUD_SIZES[wall.framing.studSize]) error("wall-studs", `${label} has an unknown stud size.`);
  return problems;
}

/** An opening's rough rectangle grown sideways by the framing beside it. */
function reserved(wall: WallElement, opening: OpeningElement) {
  const r = roughRect(opening), through = isThrough(opening);
  const side = through ? framingAllowance(wall) : 0;
  return { ...r, side, through, above: through ? headerDepth(wall) : 0 };
}

function openingFitProblems(_doc: BuildingDocument, wall: WallElement, opening: OpeningElement, ends: ReturnType<typeof endClearances>): Problem[] {
  const problems: Problem[] = [];
  const add = (severity: Problem["severity"], code: string, message: string, relatedIds: Id[] = [wall.id]) =>
    problems.push({ elementId: opening.id, severity, code, message, relatedIds });
  const o = displayName(opening), w = displayName(wall);
  const r = reserved(wall, opening);
  const length = wallLength(wall);
  if (!(opening.width > 0) || !(opening.height > 0)) { add("error", "opening-size", `${o} needs a width and a height of more than 0.`); return problems; }
  const studs = r.side > 0 ? `${len(r.side)} of wall beside it for its king and jack studs` : "";
  const endCheck = (which: "start" | "end", overshoot: number, plain: number) => {
    if (!(overshoot > EPS)) return;
    const by = ends[which].by;
    if (plain > EPS) add("error", `opening-${which}`, `${o} does not fit in ${w}: it would extend past the wall's ${which}.`);
    else if (by && ends[which].clear > EPS) add("error", `opening-${which}`,
      `${o} does not fit in ${w}: it would run into the corner with ${displayName(by)} at the wall's ${which} (keep ${len(ends[which].clear + r.side)} clear of that end${r.side > 0 ? `: ${len(ends[which].clear)} for the corner and ${len(r.side)} for its king and jack studs` : ""}).`, [wall.id, by.id]);
    else add("error", `opening-${which}`, `${o} does not fit in ${w}: it needs ${studs} at the wall's ${which}.`);
  };
  endCheck("start", ends.start.clear + r.side - r.left, -r.left);
  endCheck("end", r.right + r.side - (length - ends.end.clear), r.right - length);
  if (r.bottom < -EPS) add("error", "opening-bottom", `${o} does not fit in ${w}: it would extend below the bottom of the wall.`);
  const plates = r.through ? topPlateDepth(wall) : 0;
  if (r.top > wall.height + EPS) add("error", "opening-top", `${o} does not fit in ${w}: it would extend above the wall's top.`);
  else if (r.top > wall.height - plates + EPS) add("error", "opening-top", `${o} does not fit in ${w}: it would cut into the top plates (keep ${len(plates)} below the wall's top).`);
  else if (r.above > 0 && r.top + r.above > wall.height - plates + EPS) {
    // Refused (it was only flagged before): the framing over the opening cannot be built as set.
    add("error", "opening-header", `The ${wall.framing.opening.header} header over ${o} does not fit under the top plates of ${w}: it needs ${len(r.above)} above the opening. Choose a shallower header in Framing, or lower the top of the opening.`);
  }
  // The unit must fit the hole that was cut for it.
  const win = windowOf(opening), door = doorOf(opening), niche = nicheOf(opening);
  if (win && (win.unitWidth > opening.width + EPS || win.unitHeight > opening.height + EPS || !(win.unitWidth > 0) || !(win.unitHeight > 0)))
    add("error", "unit-size", `${o}: the window unit (${len(win.unitWidth)} x ${len(win.unitHeight)}) must be more than 0 and no larger than its rough opening (${len(opening.width)} x ${len(opening.height)}).`);
  if (door) {
    const f = door.frame, lights = f.sidelight === "both" ? 2 : f.sidelight === "none" ? 0 : 1;
    const needWidth = door.unitWidth + 2 * f.jambThickness + lights * (f.sidelightWidth + f.jambThickness);
    const transom = f.transom !== "none";
    const needHeight = door.unitHeight + f.jambThickness + (transom ? f.transomHeight + f.jambThickness : 0);
    if (!(door.unitWidth > 0) || !(door.unitHeight > 0) || needWidth > opening.width + EPS || needHeight > opening.height + EPS)
      add("error", "unit-size", `${o}: the door with its frame${lights ? ", sidelights" : ""}${transom ? " and transom" : ""} (${len(needWidth)} x ${len(needHeight)}) must fit its rough opening (${len(opening.width)} x ${len(opening.height)}).`);
    else {
      const { min, max } = DOOR_HANDLE_HEIGHT;
      if (!(f.handleHeight >= min - EPS && f.handleHeight <= max + EPS))
        add("error", "door-handle-height", `${o}: the handle must be ${len(min)} to ${len(max)} above the bottom of the door (it is set to ${len(f.handleHeight)}).`);
      // What is left for the leaf people walk through, after the frame and any sidelights.
      const leaf = doorLeaves(wall, opening).find((l) => l.active);
      if (leaf && leaf.width < MIN_LEAF_WIDTH - EPS)
        add("warning", "door-narrow-leaf", `${o}'s leaf is only ${len(leaf.width)} wide${lights === 2 ? " with these sidelights" : lights === 1 ? " with this sidelight" : ""}.`);
    }
  }
  if (niche && !(niche.depth > 0)) add("error", "niche-depth", `${o} needs a depth of more than 0.`);
  else if (niche && niche.depth > wall.thickness - EPS) add("error", "niche-depth", `${o} is a recess: its depth must be less than the thickness of ${w} (${len(wall.thickness)}). An opening that goes all the way through is a passage.`);
  return problems;
}

/** A door leaf narrower than this is hard to walk through (18 in). */
export const MIN_LEAF_WIDTH = 18 * 0.0254;

const rangesOverlap = (a0: number, a1: number, b0: number, b1: number) => a0 < b1 - EPS && b0 < a1 - EPS;

/** Why two openings of one wall cannot both be where they are, or null. */
function clash(wall: WallElement, a: OpeningElement, b: OpeningElement): "overlap" | "framing" | "depth" | null {
  const ra = reserved(wall, a), rb = reserved(wall, b);
  if (!ra.through && !rb.through) {
    // Two recesses: on the same face they simply collide; on opposite faces only if their depths meet.
    if (!rangesOverlap(ra.left, ra.right, rb.left, rb.right) || !rangesOverlap(ra.bottom, ra.top, rb.bottom, rb.top)) return null;
    const na = nicheOf(a), nb = nicheOf(b);
    if (!na || !nb || na.face === nb.face) return "overlap";
    return na.depth + nb.depth > wall.thickness - EPS ? "depth" : null;
  }
  // A through-opening takes the whole depth of the wall, its header included.
  if (!rangesOverlap(ra.bottom, ra.top + ra.above, rb.bottom, rb.top + rb.above)) return null;
  if (rangesOverlap(ra.left, ra.right, rb.left, rb.right)) return "overlap";
  // Side by side, two through-openings may share their king studs, but each keeps its own jack studs.
  const gap = Math.max(rb.left - ra.right, ra.left - rb.right);
  const stud = STUD_SIZES[wall.framing.studSize]?.width ?? 0;
  const between = ra.through && rb.through
    ? (ra.side > 0 ? (2 * wall.framing.opening.jackStuds + wall.framing.opening.kingStuds) * stud : 0)
    : Math.max(ra.side, rb.side); // a niche beside a through-opening: the opening's studs stand there
  return gap < between - EPS ? "framing" : null;
}

/** The framing two side-by-side through-openings need between them. */
function sharedFraming(wall: WallElement): number {
  const stud = STUD_SIZES[wall.framing.studSize]?.width ?? 0;
  return framingAllowance(wall) > 0 ? (2 * wall.framing.opening.jackStuds + wall.framing.opening.kingStuds) * stud : 0;
}

function overlapProblems(wall: WallElement, openings: OpeningElement[]): Problem[] {
  const problems: Problem[] = [];
  const w = displayName(wall);
  for (let i = 0; i < openings.length; i++) for (let j = i + 1; j < openings.length; j++) {
    const a = openings[i], b = openings[j];
    const why = clash(wall, a, b);
    if (!why) continue;
    const bothThrough = isThrough(a) && isThrough(b);
    // What the user probably wanted instead: glass beside or over a door belongs to the door; two windows in one hole are one window.
    const hint = !bothThrough ? ""
      : a.type === "door" || b.type === "door" ? " For a transom or sidelight, turn it on in the door's Frame & Accessories instead."
        : a.type === "window" && b.type === "window" ? " To combine them, make one window and split it under Layout." : "";
    for (const [one, other] of [[a, b], [b, a]] as const) {
      const o = displayName(one), p = displayName(other);
      const message = why === "depth"
        ? `${o} and ${p} are back to back in ${w} and their depths meet inside it (${len(nicheOf(one)!.depth)} + ${len(nicheOf(other)!.depth)} in a ${len(wall.thickness)} wall).`
        : why === "framing"
          ? `${o} is too close to ${p} in ${w}: ${bothThrough ? `two rough openings need ${len(sharedFraming(wall))} between them for their studs` : "the studs beside the opening stand there"}.${hint}`
          : `${o} overlaps ${p} in ${w}: two ${bothThrough ? "rough openings" : "openings"} cannot occupy the same space.${hint}`;
      problems.push({ elementId: one.id, severity: "error", code: `opening-overlap:${other.id}`, message, relatedIds: [other.id, wall.id] });
    }
  }
  return problems;
}

/**
 * A wall that ends on the side of another wall (a T-junction) needs solid wall to butt into: it cannot land
 * on an opening - the rough opening with the studs beside it and the header over it. (A niche only counts on
 * the face the wall comes from.) The problem is the opening's, so that cutting the opening there, and moving
 * or drawing the wall there, are refused alike.
 */
function buttingProblems(host: WallElement, openings: OpeningElement[], walls: WallElement[]): Problem[] {
  const problems: Problem[] = [];
  const length = wallLength(host);
  if (openings.length === 0 || length < EPS || !(host.thickness > 0)) return problems;
  const hostAxis = wallAxis(host);
  const dir = { x: (hostAxis.end.x - hostAxis.start.x) / length, z: (hostAxis.end.z - hostAxis.start.z) / length };
  const reach = host.thickness / 2 + BUTT_TOLERANCE;
  for (const other of walls) {
    if (other.id === host.id || other.storyId !== host.storyId) continue;
    const oLength = wallLength(other);
    if (oLength < EPS) continue;
    const axis = wallAxis(other);
    const oDir = { x: (axis.end.x - axis.start.x) / oLength, z: (axis.end.z - axis.start.z) / oLength };
    const sin = Math.abs(dir.x * oDir.z - dir.z * oDir.x);
    if (sin < 0.05) continue; // in line with the host: it continues it, it does not butt into its side
    // The stretch of the host this wall's body covers where it lands, and the heights it covers there.
    const halfWidth = Math.min(other.thickness / 2 / sin, other.thickness * 3);
    const bottom = (other.baseOffset ?? 0) - (host.baseOffset ?? 0), top = bottom + other.height;
    for (const key of ["start", "end"] as const) {
      // Where this end is in the host's own coordinates: x along its body, z across it (+ = right side).
      const p = axis[key], far = axis[key === "start" ? "end" : "start"];
      const local = (q: PlanPoint) => ({ x: (q.x - hostAxis.start.x) * dir.x + (q.z - hostAxis.start.z) * dir.z, z: -(q.x - hostAxis.start.x) * dir.z + (q.z - hostAxis.start.z) * dir.x });
      const at = local(p);
      if (Math.abs(at.z) > reach || at.x < -BUTT_TOLERANCE || at.x > length + BUTT_TOLERANCE) continue; // this end is not on the host
      const from: 1 | -1 = local(far).z >= at.z ? 1 : -1; // the side of the host the wall stands on
      for (const opening of openings) {
        if (!(opening.width > 0) || !(opening.height > 0)) continue;
        const r = reserved(host, opening);
        const niche = nicheOf(opening);
        if (!r.through && (!niche || faceSign(host, niche.face) !== from)) continue;
        if (!rangesOverlap(at.x - halfWidth, at.x + halfWidth, r.left - r.side, r.right + r.side)) continue;
        if (!rangesOverlap(bottom, top, r.bottom, r.top + r.above)) continue;
        problems.push({
          elementId: opening.id, severity: "error", code: `wall-into-opening:${other.id}`, relatedIds: [other.id, host.id],
          message: `${displayName(other)} ends on ${displayName(opening)} in ${displayName(host)}: a wall cannot butt into an opening.`,
        });
      }
    }
  }
  return problems;
}
/** How far from the side of a wall another wall's end may be and still count as ending on it. */
const BUTT_TOLERANCE = 0.005;

/** Trim that runs "between" two distances along its wall must run forward and stay on the wall. */
function trimProblems(wall: WallElement, trim: TrimElement): Problem[] {
  if (trim.extent?.mode !== "between") return [];
  const { from, to } = trim.extent;
  const t = displayName(trim), w = displayName(wall), length = wallLength(wall);
  const error = (message: string): Problem[] => [{ elementId: trim.id, severity: "error", code: "trim-extent", message, relatedIds: [wall.id] }];
  if (!(to > from + EPS)) return error(`${t}: its extent must end after it starts (it runs from ${len(from)} to ${len(to)}).`);
  if (from < -EPS || to > length + EPS) return error(`${t}: its extent (from ${len(from)} to ${len(to)}) must stay within ${w}, which runs from ${len(0)} to ${len(length)}.`);
  return [];
}

function fixtureProblems(doc: BuildingDocument, wall: WallElement, fixture: FixtureElement): Problem[] {
  const spot = fixtureSpot(doc, wall, fixture.face, fixture.fixtureType, fixture.distanceAlongWall, fixture.elevation, fixture.rotation);
  if (spot.ok) return [];
  const f = displayName(fixture), w = displayName(wall);
  if (spot.reason === "edge") return [{
    elementId: fixture.id, severity: "error", code: "fixture-edge", relatedIds: [wall.id],
    message: `${f} would be too close to an edge of ${w}: a fixture cannot sit in a corner or flush with an end, the top or the bottom of its wall (keep its edge ${len(FIXTURE_EDGE_MARGIN)} away).`,
  }];
  if (spot.reason === "trim") return [{
    elementId: fixture.id, severity: "error", code: `fixture-trim:${spot.trimId}`, relatedIds: [spot.trimId!, wall.id],
    message: `${f} would sit on ${name(doc, spot.trimId)} in ${w}: a fixture cannot be mounted on trim.`,
  }];
  if (spot.reason === "casing") return [{
    elementId: fixture.id, severity: "error", code: `fixture-casing:${spot.openingId}`, relatedIds: [spot.openingId!, wall.id],
    message: `${f} would sit on the casing of ${name(doc, spot.openingId)} in ${w}: a fixture cannot be mounted on trim.`,
  }];
  return [{
    elementId: fixture.id, severity: "error", code: `fixture-opening:${spot.openingId}`, relatedIds: [spot.openingId!, wall.id],
    message: `${f} would be in or right beside ${name(doc, spot.openingId)} in ${w}: a fixture needs solid wall behind it (keep its edge ${len(FIXTURE_EDGE_MARGIN)} from the opening).`,
  }];
}

/** The pocket a pocket door retracts into is reserved: nothing else can be in that stretch of the wall. */
function pocketProblems(_doc: BuildingDocument, wall: WallElement, opening: OpeningElement, hosted: { openings: OpeningElement[]; fixtures: FixtureElement[] }, ends: ReturnType<typeof endClearances>): Problem[] {
  const problems: Problem[] = [];
  const o = displayName(opening), w = displayName(wall), length = wallLength(wall);
  const top = opening.sillHeight + opening.height;
  for (const cavity of pocketCavity(wall, opening)) {
    if (cavity.from < ends.start.clear - EPS || cavity.to > length - ends.end.clear + EPS) problems.push({
      elementId: opening.id, severity: "warning", code: "pocket-past-end", relatedIds: [wall.id],
      message: `The pocket ${o} slides into would run past the end of ${w}: the wall needs ${len(cavity.to - cavity.from)} beside the opening for it.`,
    });
    for (const fixture of hosted.fixtures) {
      if (fixture.distanceAlongWall > cavity.from - EPS && fixture.distanceAlongWall < cavity.to + EPS && fixture.elevation < top) problems.push({
        elementId: opening.id, severity: "warning", code: `pocket-fixture:${fixture.id}`, relatedIds: [fixture.id, wall.id],
        message: `${displayName(fixture)} is mounted where ${o} slides into its pocket: its box and its wiring or piping would block the door.`,
      });
    }
    for (const other of hosted.openings) {
      if (other.id === opening.id) continue;
      const r = roughRect(other);
      if (rangesOverlap(r.left, r.right, cavity.from, cavity.to) && r.bottom < top) problems.push({
        elementId: opening.id, severity: "warning", code: `pocket-opening:${other.id}`, relatedIds: [other.id, wall.id],
        message: `${displayName(other)} is cut where ${o} slides into its pocket.`,
      });
    }
  }
  return problems;
}

/** Doors and sashes that cannot open all the way: they would hit another wall, or another door's swing. */
function clearanceProblems(doc: BuildingDocument, walls: WallElement[], openings: OpeningElement[]): Problem[] {
  const problems: Problem[] = [];
  const byStory = new Map<Id, WallElement[]>();
  for (const wall of walls) byStory.set(wall.storyId, [...(byStory.get(wall.storyId) ?? []), wall]);
  const footprints = new Map(walls.map((w) => [w.id, wallFootprint(w)]));
  const swept = openings.map((opening) => {
    const sweeps = [...doorSweep(doc, opening), ...sashSweep(doc, opening)].filter((s) => !s.inWall).map((s) => shrunk(s.polygon));
    return { opening, wall: hostWall(doc, opening), sweeps };
  }).filter((s) => s.wall && s.sweeps.length > 0);
  for (const { opening, wall, sweeps } of swept) {
    const what = doorOf(opening)?.operation === "sliding" ? "slide open" : "swing open";
    for (const other of byStory.get(wall!.storyId) ?? []) {
      if (other.id === wall!.id) continue;
      if (sweeps.some((s) => polygonsOverlap(s, footprints.get(other.id)!))) problems.push({
        elementId: opening.id, severity: "warning", code: `sweep-wall:${other.id}`, relatedIds: [other.id],
        message: `${displayName(opening)} cannot ${what} all the way: it would hit ${displayName(other)}.`,
      });
    }
  }
  for (let i = 0; i < swept.length; i++) for (let j = i + 1; j < swept.length; j++) {
    const a = swept[i], b = swept[j];
    if (!doorOf(a.opening) || !doorOf(b.opening) || a.wall!.storyId !== b.wall!.storyId) continue;
    if (!a.sweeps.some((s) => b.sweeps.some((t) => polygonsOverlap(s, t)))) continue;
    for (const [one, other] of [[a, b], [b, a]] as const) problems.push({
      elementId: one.opening.id, severity: "warning", code: `sweep-door:${other.opening.id}`, relatedIds: [other.opening.id],
      message: `${displayName(one.opening)} and ${displayName(other.opening)} would hit each other when both are open.`,
    });
  }
  return problems;
}

/** Everything wrong with the document, errors first. */
export function documentProblems(doc: BuildingDocument): Problem[] {
  const problems: Problem[] = [];
  const walls = doc.elements.filter((e): e is WallElement => e.kind === "wall");
  const hosted = new Map<Id, { openings: OpeningElement[]; fixtures: FixtureElement[]; trims: TrimElement[] }>(walls.map((w) => [w.id, { openings: [], fixtures: [], trims: [] }]));
  for (const el of doc.elements) {
    if (el.kind === "opening") hosted.get(el.wallId)?.openings.push(el);
    if (el.kind === "fixture") hosted.get(el.wallId)?.fixtures.push(el);
    if (el.kind === "trim") hosted.get(el.wallId)?.trims.push(el);
  }
  for (const wall of walls) {
    problems.push(...wallProblems(wall));
    const on = hosted.get(wall.id)!;
    for (const trim of on.trims) problems.push(...trimProblems(wall, trim));
    if (on.openings.length === 0 && on.fixtures.length === 0) continue;
    const ends = endClearances(doc, wall);
    for (const opening of on.openings) problems.push(...openingFitProblems(doc, wall, opening, ends));
    problems.push(...overlapProblems(wall, on.openings));
    problems.push(...buttingProblems(wall, on.openings, walls));
    for (const fixture of on.fixtures) problems.push(...fixtureProblems(doc, wall, fixture));
    for (const opening of on.openings) problems.push(...pocketProblems(doc, wall, opening, on, ends));
  }
  const allOpenings = [...hosted.values()].flatMap((h) => h.openings);
  if (allOpenings.length > 0) problems.push(...clearanceProblems(doc, walls, allOpenings));
  problems.push(...foundationProblems(doc));
  return problems.sort((a, b) => Number(a.severity === "warning") - Number(b.severity === "warning"));
}

/** The problems about one element, or that involve it. */
export function problemsFor(doc: BuildingDocument, id: Id, problems: Problem[] = documentProblems(doc)): Problem[] {
  return problems.filter((p) => p.elementId === id || p.relatedIds?.includes(id));
}

/**
 * The guard behind every edit: given the document as it was and as it is now, the errors the change
 * introduced (errors that were already there are not the change's fault, so fixing a document step by
 * step is always possible).
 */
export function newErrors(before: BuildingDocument | (() => BuildingDocument), after: BuildingDocument): Problem[] {
  const errors = documentProblems(after).filter((p) => p.severity === "error");
  if (errors.length === 0) return []; // the usual case: the earlier document is not even looked at
  const earlier = typeof before === "function" ? before() : before;
  const had = new Set(documentProblems(earlier).filter((p) => p.severity === "error").map((p) => `${p.elementId}|${p.code}`));
  // Name the element the edit touched first: a new one, then a changed one, then whatever else it pushed into trouble.
  const was = new Map(earlier.elements.map((e) => [e.id, JSON.stringify(e)]));
  const now = new Map(after.elements.map((e) => [e.id, JSON.stringify(e)]));
  const rank = (id: Id) => (!was.has(id) ? 0 : was.get(id) !== now.get(id) ? 1 : 2);
  return errors.filter((p) => !had.has(`${p.elementId}|${p.code}`)).sort((a, b) => rank(a.elementId) - rank(b.elementId));
}

/**
 * Would cutting this rough opening into the wall be refused? The errors the new opening would cause - it
 * does not fit the wall with its studs, plates and header, it overlaps or crowds another opening, a wall
 * butts into it, it swallows a fixture - exactly as the editor's guard would report them after
 * newOpening(doc, wall.id, rect). The document is not changed, and only this wall is looked at, so it is
 * cheap enough to ask on every mouse move.
 */
export function openingCandidateProblems(doc: BuildingDocument, wall: WallElement, rect: { distanceAlongWall: number; width: number; height: number; sillHeight: number }): Problem[] {
  const candidate: OpeningElement = {
    id: nextOpeningId(doc), kind: "opening", name: "", wallId: wall.id, type: "unlisted",
    distanceAlongWall: rect.distanceAlongWall, width: rect.width, height: rect.height, sillHeight: rect.sillHeight,
    treatment: { head: "square", lining: "none", sill: "none" },
  };
  candidate.name = openingName(candidate);
  const after: BuildingDocument = { ...doc, elements: [...doc.elements, candidate] };
  const walls = doc.elements.filter((e): e is WallElement => e.kind === "wall");
  const openings = openingsOn(after, wall.id);
  const mine = (p: Problem) => p.severity === "error" && (p.elementId === candidate.id || p.relatedIds?.[0] === candidate.id);
  const problems = [
    ...openingFitProblems(after, wall, candidate, endClearances(doc, wall)),
    ...overlapProblems(wall, openings).filter((p) => p.elementId === candidate.id),
    ...buttingProblems(wall, [candidate], walls),
  ];
  for (const el of doc.elements) if (el.kind === "fixture" && el.wallId === wall.id) problems.push(...fixtureProblems(after, wall, el));
  return problems.filter(mine);
}

/** The same as one sentence for the user (the reason the cut would be refused), or null when it is fine. */
export function openingCandidateProblem(doc: BuildingDocument, wall: WallElement, rect: { distanceAlongWall: number; width: number; height: number; sillHeight: number }): string | null {
  const problems = openingCandidateProblems(doc, wall, rect);
  return problems.length ? rejectionMessage(problems) : null;
}

/** The same for an access (the Foundation Tool's preview): the reason the cut would be refused, or null when it is fine. */
export function accessCandidateProblem(doc: BuildingDocument, f: FoundationElement, host: AccessHost, cut: AccessCut): string | null {
  const problems = accessCandidateProblems(doc, f, host, cut);
  return problems.length ? rejectionMessage(problems) : null;
}

/** One message for a refused edit: the first new error, and how many more there are. */
export function rejectionMessage(errors: Problem[]): string {
  if (errors.length === 0) return "";
  // A clash between two elements is reported on both; count it once.
  const kind = (p: Problem) => p.code.split(":")[0];
  const distinct = errors.filter((p, i) => !errors.slice(0, i).some((q) => kind(q) === kind(p) && q.elementId === p.relatedIds?.[0] && q.relatedIds?.[0] === p.elementId));
  const more = distinct.length - 1;
  return more === 0 ? distinct[0].message : `${distinct[0].message} (and ${more} more ${more === 1 ? "problem" : "problems"})`;
}
