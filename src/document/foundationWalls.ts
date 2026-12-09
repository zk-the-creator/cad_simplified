// Walls and foundations together: the walls that stand on a foundation's edges.
//  - placeWallsAlongPerimeter: exterior walls whose outer core faces stand on the footprint's edges;
//  - closedWallLoop + foundationFromWalls: a foundation under a closed loop of walls already drawn, its footprint
//    the loop's outer core faces (angled corners included);
//  - supportOffsets: how far each exterior wall's outer core face is from the edge that carries it.
// The link is wall.support = { foundationId, edgeId }; it names the core, not the finish, so siding and trim
// changes leave it alone. (Re-exported by foundations.ts: import from there.)
import type { BuildingDocument, FoundationElement, FoundationType, Id, PlanPoint, WallElement } from "./types";
import { addWall, displayName, getStory } from "./document";
import { wallAxis, wallLayers } from "./assemblies";
import { faceSign } from "./host";
import { footprintEdges, footprintProblem, lineIntersection, newFoundation, pointInFootprint, distanceToSegment, edgeName, type FootprintEdge } from "./foundations";
import { len } from "./messages";

const IN = 0.0254;
const tidy = (v: number) => Number(v.toFixed(6)) + 0;
const dist = (a: PlanPoint, b: PlanPoint) => Math.hypot(b.x - a.x, b.z - a.z);
const dot = (a: PlanPoint, b: PlanPoint) => a.x * b.x + a.z * b.z;

/** An overhang beyond the supporting edge larger than this is flagged. */
export const SUPPORT_TOLERANCE = 0.25 * IN;

// ---------- a wall's core faces ----------

/** The two faces of a wall's CORE (the studs or concrete) in plan, each as a line from the wall's start end to its end end. */
export function coreFaces(wall: WallElement): { exterior: { start: PlanPoint; end: PlanPoint }; interior: { start: PlanPoint; end: PlanPoint } } {
  const axis = wallAxis(wall);
  const dx = axis.end.x - axis.start.x, dz = axis.end.z - axis.start.z, l = Math.hypot(dx, dz) || 1;
  const right = { x: -dz / l, z: dx / l };
  const layers = wallLayers(wall);
  const total = layers.reduce((s, x) => s + x.thickness, 0) || wall.thickness;
  const coreAt = Math.max(0, layers.findIndex((x) => x.role === "core"));
  const before = layers.slice(0, coreAt).reduce((s, x) => s + x.thickness, 0);
  const after = layers.slice(coreAt + 1).reduce((s, x) => s + x.thickness, 0);
  const ext = faceSign(wall, "exterior"); // +1: the exterior is on the right
  const line = (offset: number) => ({
    start: { x: axis.start.x + right.x * offset, z: axis.start.z + right.z * offset },
    end: { x: axis.end.x + right.x * offset, z: axis.end.z + right.z * offset },
  });
  return { exterior: line(ext * (total / 2 - before)), interior: line(-ext * (total / 2 - after)) };
}

/** The core face of a wall on the side an outward normal points to, and which face of the wall that is. */
export function outerCoreFace(wall: WallElement, outward: PlanPoint): { start: PlanPoint; end: PlanPoint; role: "exterior" | "interior" } {
  const faces = coreFaces(wall);
  const mid = (l: { start: PlanPoint; end: PlanPoint }) => ({ x: (l.start.x + l.end.x) / 2, z: (l.start.z + l.end.z) / 2 });
  const ext = dot(mid(faces.exterior), outward) >= dot(mid(faces.interior), outward);
  return ext ? { ...faces.exterior, role: "exterior" } : { ...faces.interior, role: "interior" };
}

// ---------- walls along a foundation's perimeter ----------

/**
 * Place exterior walls along a foundation's perimeter, on its reference story: one per edge that carries no wall
 * yet. Each wall's drawn line is its edge (start -> end, as the footprint runs), aligned "core-exterior" with its
 * exterior side outward, so the outer core face stands on the edge (a siding or trim change leaves that alone);
 * neighbors share their ends at the corners, so they join. Returns the new walls.
 */
export function placeWallsAlongPerimeter(doc: BuildingDocument, f: FoundationElement): WallElement[] {
  if (!getStory(doc, f.storyId)) return [];
  const carried = new Set(doc.elements.filter((e): e is WallElement => e.kind === "wall" && e.support?.foundationId === f.id).map((w) => w.support!.edgeId));
  const walls: WallElement[] = [];
  for (const edge of footprintEdges(f)) {
    if (carried.has(edge.id) || edge.length < 1e-6) continue;
    const wall = addWall(doc, { storyId: f.storyId, start: edge.start, end: edge.end, wallType: "exterior" });
    wall.alignment = "core-exterior";
    wall.exteriorSide = "right"; // the footprint runs counter-clockwise: its outside is on the right of every edge
    wall.support = { foundationId: f.id, edgeId: edge.id };
    walls.push(wall);
  }
  return walls;
}

// ---------- a foundation from a loop of walls ----------

const SAME = 1e-3;

/**
 * A closed loop of walls on a story, joined end to end (their drawn lines share their ends), in counter-clockwise
 * order seen from above: the OUTER boundary of a group of joined walls (rooms inside it do not count; walls that
 * dangle from it are ignored). With a point: the loop that has it inside or on one of its walls (the largest such);
 * without: the largest loop. null when there is none.
 */
export function closedWallLoop(doc: BuildingDocument, storyId: Id, nearPoint?: PlanPoint): WallElement[] | null {
  const walls = doc.elements.filter((e): e is WallElement => e.kind === "wall" && e.storyId === storyId && dist(e.start, e.end) > SAME);
  // Nodes: wall ends that meet.
  const nodes: PlanPoint[] = [];
  const nodeOf = (p: PlanPoint) => {
    let i = nodes.findIndex((n) => dist(n, p) < SAME);
    if (i < 0) { nodes.push({ x: p.x, z: p.z }); i = nodes.length - 1; }
    return i;
  };
  let edges = walls.map((w) => ({ wall: w, a: nodeOf(w.start), b: nodeOf(w.end) })).filter((e) => e.a !== e.b);
  // Two walls between the same two nodes: keep one.
  edges = edges.filter((e, i) => !edges.slice(0, i).some((o) => (o.a === e.a && o.b === e.b) || (o.a === e.b && o.b === e.a)));
  // Walls that dangle (an end that meets nothing) cannot be on a loop: prune them until none is left.
  for (let changed = true; changed;) {
    changed = false;
    const degree = new Map<number, number>();
    for (const e of edges) { degree.set(e.a, (degree.get(e.a) ?? 0) + 1); degree.set(e.b, (degree.get(e.b) ?? 0) + 1); }
    const kept = edges.filter((e) => degree.get(e.a)! > 1 && degree.get(e.b)! > 1);
    if (kept.length < edges.length) { edges = kept; changed = true; }
  }
  if (edges.length < 3) return null;
  // The faces of the plan graph: walk each half-edge, turning as sharply clockwise as possible at each node
  // (angles on screen: x right, north up). Bounded faces come out counter-clockwise, the outer boundary clockwise.
  const out = new Map<number, { to: number; edge: number; angle: number }[]>();
  edges.forEach((e, i) => {
    for (const [from, to] of [[e.a, e.b], [e.b, e.a]]) {
      const angle = Math.atan2(-(nodes[to].z - nodes[from].z), nodes[to].x - nodes[from].x);
      if (!out.has(from)) out.set(from, []);
      out.get(from)!.push({ to, edge: i, angle });
    }
  });
  for (const list of out.values()) list.sort((p, q) => p.angle - q.angle);
  const used = new Set<string>();
  const loops: { nodes: number[]; edges: number[] }[] = [];
  for (const [from, list] of out) for (const start of list) {
    const key0 = `${from}>${start.to}`;
    if (used.has(key0)) continue;
    const face = { nodes: [] as number[], edges: [] as number[] };
    let u = from, h = start, ok = true;
    for (let guard = 0; guard < 4 * edges.length + 4; guard++) {
      const key = `${u}>${h.to}`;
      if (used.has(key)) { ok = key === key0 && face.edges.length > 0; break; }
      used.add(key);
      face.nodes.push(u); face.edges.push(h.edge);
      const v = h.to, around = out.get(v)!;
      const back = around.findIndex((x) => x.to === u && x.edge === h.edge);
      u = v; h = around[(back - 1 + around.length) % around.length];
    }
    if (ok) loops.push(face);
  }
  const screenArea = (ids: number[]) => ids.reduce((s, id, i) => { const a = nodes[id], b = nodes[ids[(i + 1) % ids.length]]; return s + (a.x * -b.z - b.x * -a.z); }, 0) / 2;
  const outer = loops.filter((l) => screenArea(l.nodes) < 0 && new Set(l.nodes).size === l.nodes.length && l.nodes.length >= 3);
  const polygon = (l: { nodes: number[] }) => l.nodes.map((id) => nodes[id]);
  const candidates = nearPoint
    ? outer.filter((l) => pointInFootprint(nearPoint, polygon(l)) || l.edges.some((i) => distanceToSegment(nearPoint, edges[i].wall.start, edges[i].wall.end) <= edges[i].wall.thickness / 2 + 0.05))
    : outer;
  if (!candidates.length) return null;
  const best = candidates.reduce((p, q) => (Math.abs(screenArea(q.nodes)) > Math.abs(screenArea(p.nodes)) ? q : p));
  // The outer boundary was walked clockwise: reverse it for counter-clockwise.
  return best.edges.map((i) => edges[i].wall).reverse();
}

/**
 * Build a foundation under a closed loop of walls (as closedWallLoop gives them, either direction): its footprint is
 * the loop's OUTER CORE faces - the face of each wall's core on the outside of the loop, corner to corner where
 * neighboring faces meet (angled corners included; walls in line get a corner where they meet, so each wall has an
 * edge of its own). Each wall then stands on its edge (wall.support) with its drawn line on that edge: aligned
 * "core-exterior" (or "core-interior" for a wall whose exterior faces into the loop), so its body does not move;
 * what it hosts keeps its place. Refused, with the reason, when the footprint would not be buildable.
 */
export function foundationFromWalls(doc: BuildingDocument, walls: WallElement[], type: FoundationType): { ok: true; foundation: FoundationElement } | { ok: false; reason: string } {
  const n = walls.length;
  if (n < 3) return { ok: false, reason: "A foundation needs a closed loop of at least 3 walls joined end to end." };
  const storyId = walls[0].storyId;
  if (walls.some((w) => w.storyId !== storyId)) return { ok: false, reason: "The walls of the loop must all be on one story." };
  // The shared ends, in order: node i is where wall i - 1 meets wall i.
  const shared = (a: WallElement, b: WallElement): PlanPoint | null => {
    for (const p of [a.start, a.end]) for (const q of [b.start, b.end]) if (dist(p, q) < SAME) return p;
    return null;
  };
  const joints: PlanPoint[] = [];
  for (let i = 0; i < n; i++) {
    const p = shared(walls[(i + n - 1) % n], walls[i]);
    if (!p) return { ok: false, reason: `${displayName(walls[(i + n - 1) % n])} and ${displayName(walls[i])} do not meet: the walls must form a closed loop, joined end to end.` };
    joints.push(p);
  }
  const screenArea = joints.reduce((s, a, i) => { const b = joints[(i + 1) % n]; return s + (a.x * b.z - b.x * a.z); }, 0);
  let order = walls, nodes = joints;
  if (screenArea > 0) { // clockwise seen from above: turn it around
    order = [...walls].reverse();
    nodes = order.map((_, i) => shared(order[(i + n - 1) % n], order[i])!);
  }
  // Each wall's outer core face, as a line.
  const faces = order.map((w, i) => {
    const a = nodes[i], b = nodes[(i + 1) % n];
    const l = dist(a, b) || 1;
    const dir = { x: (b.x - a.x) / l, z: (b.z - a.z) / l };
    const outward = { x: -dir.z, z: dir.x };
    const face = outerCoreFace(w, outward);
    const forward = dist(w.end, b) < SAME;
    return { wall: w, dir, outward, point: face.start, role: face.role, forward };
  });
  const points: PlanPoint[] = [];
  const owner: number[] = []; // which wall each edge belongs to (-1: a jog between walls in line)
  for (let i = 0; i < n; i++) {
    const prev = faces[(i + n - 1) % n], cur = faces[i];
    const hit = lineIntersection(prev.point, prev.dir, cur.point, cur.dir);
    const onPrev = (p: PlanPoint) => { const t = dot({ x: p.x - prev.point.x, z: p.z - prev.point.z }, prev.dir); return { x: prev.point.x + prev.dir.x * t, z: prev.point.z + prev.dir.z * t }; };
    const onCur = (p: PlanPoint) => { const t = dot({ x: p.x - cur.point.x, z: p.z - cur.point.z }, cur.dir); return { x: cur.point.x + cur.dir.x * t, z: cur.point.z + cur.dir.z * t }; };
    if (hit && Math.abs(prev.dir.x * cur.dir.z - prev.dir.z * cur.dir.x) > 1e-6) { points.push(hit); owner.push(i); continue; }
    // In line: a corner where they meet - two when their faces are not in line (a jog).
    const a = onPrev(nodes[i]), b = onCur(nodes[i]);
    if (dist(a, b) > 1e-6) { points.push(a); owner.push(-1); }
    points.push(b); owner.push(i);
  }
  const problem = footprintProblem(points, type);
  if (problem) return { ok: false, reason: problem };
  const f = newFoundation(doc, storyId, type, points);
  // The points run counter-clockwise already, so corner k of the footprint is points[k]: edge k belongs to owner[k].
  const edges = footprintEdges(f);
  edges.forEach((edge, k) => {
    const i = owner[k];
    if (i < 0) return;
    const { wall, role, forward } = faces[i];
    const axisBefore = wallAxis(wall);
    wall.alignment = role === "exterior" ? "core-exterior" : "core-interior";
    wall.start = forward ? { ...edge.start } : { ...edge.end };
    wall.end = forward ? { ...edge.end } : { ...edge.start };
    wall.support = { foundationId: f.id, edgeId: edge.id };
    // The body starts a little farther out now (at the corner of the outer faces): keep what it hosts where it was.
    const axisAfter = wallAxis(wall);
    const l = dist(axisAfter.start, axisAfter.end) || 1;
    const along = ((axisBefore.start.x - axisAfter.start.x) * (axisAfter.end.x - axisAfter.start.x) + (axisBefore.start.z - axisAfter.start.z) * (axisAfter.end.z - axisAfter.start.z)) / l;
    if (Math.abs(along) > 1e-9) shiftHosted(doc, wall.id, along);
  });
  return { ok: true, foundation: f };
}

/** Move everything a wall hosts along it by a distance (when the wall's start moved by the opposite). */
function shiftHosted(doc: BuildingDocument, wallId: Id, d: number): void {
  for (const el of doc.elements) {
    if ((el.kind === "opening" || el.kind === "fixture") && el.wallId === wallId) el.distanceAlongWall = tidy(el.distanceAlongWall + d);
    if (el.kind === "trim" && el.wallId === wallId && el.extent.mode === "between") {
      el.extent.from = tidy(el.extent.from + d);
      el.extent.to = tidy(el.extent.to + d);
    }
  }
}

// ---------- support alignment ----------

export interface SupportOffset {
  wallId: Id;
  /** The foundation and edge that carry the wall (or, for a wall with no support set, the edge under it); null: none. */
  foundationId: Id | null;
  edgeId: Id | null;
  /** True when the wall is linked to the edge (wall.support). */
  supported: boolean;
  /**
   * Where the face that really carries the wall is, measured OUTWARD from the footprint edge: 0 for a foundation
   * wall's outer face or a slab edge (the footprint is that face); for pier and beam, the outer face of the outermost
   * beam along the edge under the wall (0 when laid out: the beam's outer face is on the edge).
   */
  supportAt: number;
  /** How far the wall's outer core face is OUTSIDE that carrying face (+: it overhangs; -: it is set in), the larger of its two ends. */
  offset: number;
  startOffset: number;
  endOffset: number;
  /** More than 1/4 in beyond the edge. */
  overhang: boolean;
  /** The wall's outer core face in plan. */
  face: { start: PlanPoint; end: PlanPoint };
  edge: { start: PlanPoint; end: PlanPoint } | null;
  /** What the warning says ("Wall 3 extends 2 in beyond its support (East foundation wall of Foundation 1)."; "Wall 3 has no beam under it (...)"), or null. */
  message: string | null;
}

/**
 * Support alignment, made inspectable: for every exterior wall (and every wall linked to a foundation) on a story
 * that has foundations, the offset between its outer core face and the edge that carries it - its support, or else
 * the edge of a foundation right under it (parallel, within 2 ft). A wall over no foundation at all has no support.
 */
export function supportOffsets(doc: BuildingDocument): SupportOffset[] {
  const foundations = doc.elements.filter((e): e is FoundationElement => e.kind === "foundation");
  if (!foundations.length) return [];
  const stories = new Set(foundations.map((f) => f.storyId));
  const result: SupportOffset[] = [];
  for (const wall of doc.elements) {
    if (wall.kind !== "wall" || !stories.has(wall.storyId)) continue;
    if (wall.wallType !== "exterior" && !wall.support) continue;
    if (dist(wall.start, wall.end) < 1e-6) continue;
    let found: { f: FoundationElement; edge: FootprintEdge; supported: boolean } | null = null;
    if (wall.support) {
      const f = foundations.find((x) => x.id === wall.support!.foundationId);
      const edge = f && footprintEdges(f).find((e) => e.id === wall.support!.edgeId);
      if (f && edge) found = { f, edge, supported: true };
    }
    if (!found) found = edgeUnder(wall, foundations.filter((f) => f.storyId === wall.storyId));
    const name = displayName(wall);
    if (!found) {
      const axis = wallAxis(wall);
      const mid = { x: (axis.start.x + axis.end.x) / 2, z: (axis.start.z + axis.end.z) / 2 };
      if (foundations.some((f) => f.storyId === wall.storyId && pointInFootprint(mid, f.footprint))) continue; // over a foundation, just not on its edge
      const faces = coreFaces(wall);
      result.push({ wallId: wall.id, foundationId: null, edgeId: null, supported: false, supportAt: 0, offset: 0, startOffset: 0, endOffset: 0, overhang: false, face: faces.exterior, edge: null, message: `${name} has no foundation under it.` });
      continue;
    }
    const { f, edge, supported } = found;
    const face = outerCoreFace(wall, edge.outward);
    const carrier = carryingFace(f, edge, face);
    const supportAt = carrier ?? 0;
    const off = (p: PlanPoint) => tidy((p.x - edge.start.x) * edge.outward.x + (p.z - edge.start.z) * edge.outward.z - supportAt);
    const startOffset = off(face.start), endOffset = off(face.end);
    const offset = Math.max(startOffset, endOffset);
    const where = `${edgeName(f, edge.id)} of ${f.name?.trim() || f.id}`;
    const noBeam = carrier === null;
    const overhang = noBeam || offset > SUPPORT_TOLERANCE + 1e-9;
    result.push({
      wallId: wall.id, foundationId: f.id, edgeId: edge.id, supported, supportAt, offset, startOffset, endOffset, overhang,
      face: { start: face.start, end: face.end }, edge: { start: edge.start, end: edge.end },
      message: noBeam ? `${name} has no beam under it (${where}).` : overhang ? `${name} extends ${len(offset)} beyond its support (${where}).` : null,
    });
  }
  return result;
}

/**
 * What carries a wall standing on a footprint edge, as the distance of its outer face outward from the edge: 0 for
 * a foundation wall or a slab edge (the footprint is their outer face); for pier and beam the outermost beam that
 * runs along the edge under the wall (parallel, overlapping the wall, its centerline within 2 ft inside the edge):
 * its centerline's offset plus half the beam's width. null: pier and beam with no beam under the wall.
 */
function carryingFace(f: FoundationElement, edge: FootprintEdge, face: { start: PlanPoint; end: PlanPoint }): number | null {
  if (f.foundationType !== "pier-and-beam") return 0;
  const t = (p: PlanPoint) => (p.x - edge.start.x) * edge.dir.x + (p.z - edge.start.z) * edge.dir.z;
  const out = (p: PlanPoint) => (p.x - edge.start.x) * edge.outward.x + (p.z - edge.start.z) * edge.outward.z;
  const w0 = Math.min(t(face.start), t(face.end)), w1 = Math.max(t(face.start), t(face.end));
  let best: number | null = null;
  for (const beam of f.piers.beams) {
    const l = dist(beam.from, beam.to);
    if (l < 1e-6) continue;
    const dir = { x: (beam.to.x - beam.from.x) / l, z: (beam.to.z - beam.from.z) / l };
    if (Math.abs(dir.x * edge.dir.z - dir.z * edge.dir.x) > 0.035) continue; // more than 2 degrees apart
    const b0 = Math.min(t(beam.from), t(beam.to)), b1 = Math.max(t(beam.from), t(beam.to));
    if (Math.min(b1, w1) - Math.max(b0, w0) < 1e-6) continue; // not under the wall
    const center = Math.max(out(beam.from), out(beam.to));
    if (center < -2 * 12 * IN || center > f.piers.beamWidth) continue; // an interior beam, or off outside
    const outer = center + f.piers.beamWidth / 2;
    if (best === null || outer > best) best = outer;
  }
  return best === null ? null : tidy(best);
}

/** The footprint edge right under a wall with no support set: parallel to it, overlapping it along its length, within 2 ft. */
function edgeUnder(wall: WallElement, foundations: FoundationElement[]): { f: FoundationElement; edge: FootprintEdge; supported: false } | null {
  const axis = wallAxis(wall);
  const l = dist(axis.start, axis.end);
  const dir = { x: (axis.end.x - axis.start.x) / l, z: (axis.end.z - axis.start.z) / l };
  const mid = { x: (axis.start.x + axis.end.x) / 2, z: (axis.start.z + axis.end.z) / 2 };
  let best: { f: FoundationElement; edge: FootprintEdge; supported: false } | null = null, bestGap = 2 * 12 * IN;
  for (const f of foundations) for (const edge of footprintEdges(f)) {
    if (Math.abs(dir.x * edge.dir.z - dir.z * edge.dir.x) > 0.035) continue; // more than 2 degrees apart
    const t = (p: PlanPoint) => (p.x - edge.start.x) * edge.dir.x + (p.z - edge.start.z) * edge.dir.z;
    const t0 = Math.min(t(axis.start), t(axis.end)), t1 = Math.max(t(axis.start), t(axis.end));
    if (t1 <= 1e-6 || t0 >= edge.length - 1e-6) continue;
    const gap = Math.abs((mid.x - edge.start.x) * edge.outward.x + (mid.z - edge.start.z) * edge.outward.z);
    if (gap < bestGap) { bestGap = gap; best = { f, edge, supported: false }; }
  }
  return best;
}
