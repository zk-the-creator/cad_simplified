// The rules of foundations and their access and penetrations - part of documentProblems (rules.ts), so the editor's
// guard refuses an edit that makes one unbuildable and says why, and flags what is only advice.
//   errors:   the footprint (closed, simple, edges of 1 ft or more, the least area for its type, not inside out);
//             the code minimums that are hard - footings 12 in wide and 6 in thick and no narrower than their wall
//             (IRC R403.1.1), a slab 3 1/2 in (R506.1), a foundation wall 6 in (8 in for a basement), 18 in of
//             crawlspace clearance (R408.4 / R317.1), piers 8 in; a wall's top above its bottom, a thickened edge
//             deeper than its slab;
//             an access that no longer fits: its edge gone or too short (clear of the corners by the wall's
//             thickness), above the top of the wall, overlapping another, a door or window through the slab, a
//             sleeve through the slab outside it.
//   warnings: frost depth (footings and thickened edges 12 in below grade, R403.1.4), the top at least 4 in above
//             grade (R404.1.6), a basement floor above grade or with less than 7 ft of headroom, the crawlspace
//             ground below the footings, pavement slope and joint spacing, beams (a crawlspace's girders) within
//             12 in of the ground (R317.1), piers taller than 10 times their width, supports outside the footprint, a crawlspace access
//             under 16 x 24 in, a basement window below grade without a well, an egress window under 5.7 sq ft,
//             and support alignment: an exterior wall that overhangs its support by more than 1/4 in, or has none.
import type { AccessElement, BuildingDocument, FoundationElement, Id } from "./types";
import type { Problem } from "./rules";
import { displayName } from "./document";
import {
  FOUNDATION_TYPES, accessHostProblem, accessKindProblem, accessRect, distanceToSegment, edgeName, footprintEdge, footprintEdges, footprintProblem,
  foundationLevels, foundationWallHeight, isCounterClockwise, makeAccess, pavementRun, pierLevels, pierPad, pointInFootprint, supportOffsets,
  type AccessCut, type AccessHost,
} from "./foundations";
import { nextId } from "./document";
import { area, len } from "./messages";

const IN = 0.0254, FT = 0.3048;
const E = 1e-6;

/** Everything wrong with the foundations, their accesses, and the support of the walls on them. */
export function foundationProblems(doc: BuildingDocument): Problem[] {
  const problems: Problem[] = [];
  const foundations = doc.elements.filter((e): e is FoundationElement => e.kind === "foundation");
  for (const f of foundations) problems.push(...oneFoundation(doc, f));
  for (const el of doc.elements) if (el.kind === "access") problems.push(...accessProblems(doc, el, doc.elements.filter((o): o is AccessElement => o.kind === "access" && o.foundationId === el.foundationId)));
  for (const s of supportOffsets(doc)) {
    if (!s.message) continue;
    problems.push({ elementId: s.wallId, severity: "warning", code: s.foundationId ? "support-overhang" : "support-none", message: s.message, relatedIds: s.foundationId ? [s.foundationId] : [] });
  }
  return problems;
}

function oneFoundation(doc: BuildingDocument, f: FoundationElement): Problem[] {
  const problems: Problem[] = [];
  const error = (code: string, message: string) => problems.push({ elementId: f.id, severity: "error", code, message });
  const warn = (code: string, message: string) => problems.push({ elementId: f.id, severity: "warning", code, message });
  const name = displayName(f);
  const def = FOUNDATION_TYPES[f.foundationType];
  if (!def) return problems;
  const has = def.has;
  const footprint = footprintProblem(f.footprint, f.foundationType);
  if (footprint) error("foundation-footprint", `${name}: ${footprint}`);
  else if (!isCounterClockwise(f.footprint)) error("foundation-inside-out", `The footprint of ${name} would turn inside out: a corner crossed the edges next to it.`);
  const L = foundationLevels(doc, f);
  const below = (v: number | null) => (v === null ? Infinity : L.grade - v); // how far below grade
  // --- the slab ---
  if (has.slab) {
    const pavers = f.foundationType === "pavement" && f.pavement.texture === "pavers";
    if (!pavers && f.slab.thickness < 3.5 * IN - E) error("foundation-slab", `The slab of ${name} is ${len(f.slab.thickness)} thick: a concrete slab needs at least ${len(3.5 * IN)} (IRC R506.1).`);
  }
  if (has.thickenedEdge) {
    if (f.thickenedEdge.width < 12 * IN - E) error("foundation-edge-width", `The thickened edge of ${name} is ${len(f.thickenedEdge.width)} wide: it needs at least ${len(12 * IN)}, like a footing (IRC R403.1.1).`);
    if (f.thickenedEdge.depth <= f.slab.thickness + E) error("foundation-edge-depth", `The thickened edge of ${name} must go deeper than its ${len(f.slab.thickness)} slab (its total depth is ${len(f.thickenedEdge.depth)}).`);
    else if (below(L.edgeBottom) < 12 * IN - E) warn("foundation-frost", `The thickened edge of ${name} reaches only ${len(Math.max(0, below(L.edgeBottom)))} below grade: footings go at least ${len(12 * IN)} below undisturbed ground, and below the frost line (IRC R403.1.4).`);
  }
  // --- walls and footings ---
  if (has.wall) {
    const min = f.foundationType === "basement" ? 8 * IN : 6 * IN;
    if (f.wall.thickness < min - E) error("foundation-wall-thickness", `The foundation walls of ${name} are ${len(f.wall.thickness)} thick: ${f.foundationType === "basement" ? "a basement wall" : "a foundation wall"} needs at least ${len(min)}.`);
    if (f.wall.topElevation <= f.wall.bottomElevation + E) error("foundation-wall-height", `The foundation walls of ${name} need their top above their bottom.`);
  }
  if (has.footing) {
    if (f.footing.width < 12 * IN - E) error("foundation-footing-width", `The footings of ${name} are ${len(f.footing.width)} wide: footings need at least ${len(12 * IN)} (IRC R403.1.1).`);
    else if (has.wall && f.footing.width < f.wall.thickness - E) error("foundation-footing-width", `The footings of ${name} (${len(f.footing.width)}) are narrower than the ${len(f.wall.thickness)} wall they carry.`);
    else if (has.wall && f.footing.width < f.wall.thickness + 4 * IN - E) warn("foundation-footing-projection", `The footings of ${name} project less than ${len(2 * IN)} beyond each face of the wall (IRC R403.1.1).`);
    if (f.footing.thickness < 6 * IN - E) error("foundation-footing-thickness", `The footings of ${name} are ${len(f.footing.thickness)} thick: footings need at least ${len(6 * IN)} (IRC R403.1.1).`);
    if (below(L.footingBottom) < 12 * IN - E) warn("foundation-frost", `The footings of ${name} are only ${len(Math.max(0, below(L.footingBottom)))} below grade: footings go at least ${len(12 * IN)} below undisturbed ground, and below the frost line (IRC R403.1.4).`);
  }
  if (f.foundationType !== "pavement" && f.foundationType !== "pier-and-beam" && L.top - L.grade < 4 * IN - E)
    warn("foundation-above-grade", `The top of ${name} is ${L.top >= L.grade ? `only ${len(L.top - L.grade)} above` : `${len(L.grade - L.top)} below`} grade: keep it at least ${len(4 * IN)} above finished grade, ${len(6 * IN)} where wood framing sits on it (IRC R404.1.6).`);
  // --- the type's own ---
  if (has.crawlspace && L.crawlGround !== null && L.wallTop !== null) {
    const clearance = L.wallTop - L.crawlGround;
    if (clearance < 18 * IN - E) error("foundation-crawl-clearance", `The crawlspace of ${name} is only ${len(Math.max(0, clearance))} deep: it needs at least ${len(18 * IN)} from the ground up to the floor framing (IRC R408.4, R317.1).`);
    if (L.wallBottom !== null && L.crawlGround < L.wallBottom - E) warn("foundation-crawl-ground", `The crawlspace ground of ${name} is below the top of its footings: the footings would be undermined.`);
    const v = f.crawlspace.vents;
    if (v.enabled && L.wallTop - L.grade < v.height + 2 * IN - E) warn("foundation-vents", `The foundation vents of ${name} would be at or below grade: its walls show only ${len(Math.max(0, L.wallTop - L.grade))} above grade.`);
  }
  if (has.basement && L.basementFloor !== null) {
    if (L.basementFloor >= L.grade - E) warn("foundation-basement-grade", `The basement floor of ${name} is not below grade: a basement normally sits below the outdoor ground (a foundation with its floor at grade is a slab).`);
    if (L.top - L.basementFloor < 7 * FT - E) warn("foundation-basement-headroom", `The basement of ${name} has only ${len(L.top - L.basementFloor)} from its floor to the top of its walls: a habitable basement needs 7 ft of ceiling height (IRC R305.1).`);
    if (L.slabBottom !== null && L.wallBottom !== null && L.slabBottom < L.wallBottom - E) warn("foundation-basement-slab", `The basement slab of ${name} goes below the top of its footings.`);
  }
  if (has.pavement) {
    const slope = f.pavement.slope;
    if (slope < 0.01 - E) warn("foundation-pavement-slope", `${name} slopes only ${(slope * 100).toFixed(1)} %: pavement needs at least 1 % (1/8 in per ft) to shed water.`);
    else if (slope > 0.15 + E) warn("foundation-pavement-slope", `${name} slopes ${(slope * 100).toFixed(1)} %: more than 15 % is too steep for a driveway or walk.`);
    const spacing = Math.max(...footprintEdges(f).map((e) => e.length), pavementRun(f)) / Math.max(1, f.pavement.sections);
    const most = 3 * (f.slab.thickness / IN) * FT; // control joints at no more than 2 to 3 times the thickness, in feet
    if (f.pavement.texture !== "pavers" && spacing > most + E) warn("foundation-pavement-joints", `The sections of ${name} are about ${len(spacing)} long: control joints in a ${len(f.slab.thickness)} slab go no more than ${len(most)} apart. Divide it into more sections.`);
  }
  if (has.piers) {
    if (f.piers.size < 8 * IN - E) error("foundation-pier-size", `The piers of ${name} are ${len(f.piers.size)} wide: piers need at least ${len(8 * IN)}.`);
    const crawl = f.foundationType === "crawlspace";
    const pad = pierPad(f);
    // (a crawlspace's pads are sized from its piers; it is only checked once it has piers)
    if (!crawl || f.piers.positions.length) {
      if (pad.width < f.piers.size - E) error("foundation-pier-pad", `The pads of ${name} (${len(pad.width)}) are narrower than its ${len(f.piers.size)} piers.`);
      if (pad.thickness < 6 * IN - E) error("foundation-footing-thickness", `The pier pads of ${name} are ${len(pad.thickness)} thick: footings need at least ${len(6 * IN)} (IRC R403.1.1).`);
    }
    // Wood beams 12 in above the exposed ground (IRC R317.1): under a crawlspace that is its floor, under pier and beam the grade.
    const ground = crawl ? L.crawlGround : L.grade;
    const beams = crawl ? "girders" : "beams";
    if ((!crawl || f.piers.beams.length) && L.beamBottom !== null && ground !== null && L.beamBottom - ground < 12 * IN - E)
      warn("foundation-beam-clearance", `The ${beams} of ${name} are within ${len(12 * IN)} of the ground${crawl ? " of the crawlspace" : ""}: use decay-resistant or treated wood, or raise them (IRC R317.1).`);
    for (const pier of f.piers.positions) {
      const p = pierLevels(doc, f, pier);
      const label = `Pier ${/(\d+)$/.exec(pier.id)?.[1] ?? pier.id} of ${name}`;
      if (pier.size !== undefined && pier.size < 8 * IN - E) error(`foundation-pier-size:${pier.id}`, `${label} is ${len(pier.size)} wide: piers need at least ${len(8 * IN)}.`);
      if (p.height > 10 * p.size + E) warn(`foundation-pier-slender:${pier.id}`, `${label} is more than 10 times as tall as it is wide (IRC R606.6).`);
      if (!pointInFootprint(pier.point, f.footprint)) warn(`foundation-support-outside:${pier.id}`, `${label} is outside the footprint.`);
    }
  }
  if (has.supports) {
    for (const s of [...f.supports.paths, ...f.supports.pads]) {
      const label = "from" in s ? `Interior footing ${/(\d+)$/.exec(s.id)?.[1] ?? s.id} of ${name}` : `Footing pad ${/(\d+)$/.exec(s.id)?.[1] ?? s.id} of ${name}`;
      if (s.width < 12 * IN - E || s.thickness < 6 * IN - E) error(`foundation-support-size:${s.id}`, `${label} is ${len(s.width)} x ${len(s.thickness)}: footings need at least ${len(12 * IN)} wide and ${len(6 * IN)} thick (IRC R403.1.1).`);
      const points = "from" in s ? [s.from, s.to] : [s.point];
      if (points.some((p) => !pointInFootprint(p, f.footprint))) warn(`foundation-support-outside:${s.id}`, `${label} is outside the footprint.`);
    }
  }
  return problems;
}

/** The problems of one access (its siblings: the other accesses of its foundation, for overlaps). */
function accessProblems(doc: BuildingDocument, a: AccessElement, siblings: AccessElement[]): Problem[] {
  const problems: Problem[] = [];
  const f = doc.elements.find((e): e is FoundationElement => e.kind === "foundation" && e.id === a.foundationId);
  const add = (severity: Problem["severity"], code: string, message: string, relatedIds: Id[] = f ? [f.id] : []) =>
    problems.push({ elementId: a.id, severity, code, message, relatedIds });
  const name = displayName(a);
  if (!f) { add("error", "access-foundation", `${name} is not cut into any foundation.`); return problems; }
  const placement = accessHostProblem(f, a, name);
  if (placement) { add("error", "access-type", placement); return problems; }
  // A crawlspace access on a basement (after the foundation's type changed...): flagged, not refused - the type
  // change stays possible, and the access can be given another type or removed.
  const kind = accessKindProblem(f, a);
  if (kind) add("warning", "access-kind", `${name}: ${kind}`);
  if (!(a.width > 0)) { add("error", "access-size", `${name} needs a width of more than 0.`); return problems; }
  const L = foundationLevels(doc, f);
  if ("slab" in a.host) {
    const p = a.point;
    const margin = a.width / 2 + (FOUNDATION_TYPES[f.foundationType].has.wall ? f.wall.thickness : 0);
    const edges = footprintEdges(f);
    if (!p || !pointInFootprint(p, f.footprint) || edges.some((e) => distanceToSegment(p, e.start, e.end) < margin - E))
      add("error", "access-slab", `${name} must go through the slab of ${displayName(f)}, inside its ${FOUNDATION_TYPES[f.foundationType].has.wall ? "foundation walls" : "edges"}.`);
    return problems;
  }
  const edge = footprintEdge(f, a.host.edgeId);
  if (!edge) { add("error", "access-host", `${name} is on an edge ${displayName(f)} no longer has.`); return problems; }
  const r = accessRect(doc, a)!;
  const wall = edgeName(f, edge.id);
  if (!(a.height > 0)) add("error", "access-size", `${name} needs a height of more than 0.`);
  const clear = f.wall.thickness; // the corner: the other wall's thickness
  if (r.left < clear - E) add("error", "access-start", `${name} does not fit in ${wall}: keep ${len(clear)} clear of the corner at the edge's start${edge.length < a.width + 2 * clear ? `; the edge is only ${len(edge.length)} long` : ""}.`);
  if (r.right > edge.length - clear + E) add("error", "access-end", `${name} does not fit in ${wall}: keep ${len(clear)} clear of the corner at the edge's end${edge.length < a.width + 2 * clear ? `; the edge is only ${len(edge.length)} long` : ""}.`);
  const height = foundationWallHeight(f);
  if (r.bottom < -E) add("error", "access-bottom", `${name} does not fit in ${wall}: it would extend below the bottom of the wall.`);
  if (r.top > height + E) add("error", "access-top", `${name} does not fit in ${wall}: it would extend above the top of the wall (${len(height)} tall).`);
  for (const o of siblings) {
    if (o.id === a.id || !("edgeId" in o.host) || o.host.edgeId !== edge.id) continue;
    const q = accessRect(doc, o)!;
    if (r.left < q.right - E && q.left < r.right - E && r.bottom < q.top - E && q.bottom < r.top - E)
      add("error", `access-overlap:${o.id}`, `${name} and ${displayName(o)} overlap in ${wall}.`, [o.id, f.id]);
  }
  const bottom = (L.wallBottom ?? L.top) + a.sillHeight;
  if (a.type === "crawlspace-access") {
    if (Math.min(a.width, a.height) < 16 * IN - E || Math.max(a.width, a.height) < 24 * IN - E)
      add("warning", "access-crawl-size", `${name} is ${len(a.width)} x ${len(a.height)}: an access through a perimeter wall needs at least 16 x 24 in (IRC R408.4).`);
    if (bottom < L.grade - E && a.crawlspaceAccess?.panel !== "well-and-hatch")
      add("warning", "access-below-grade", `${name} is below grade: it needs an areaway well (choose "Areaway well and hatch").`);
  }
  if (a.type === "basement-window" && a.basementWindow) {
    if (bottom < L.grade - E && a.basementWindow.well === "none" && f.basement.windowWells)
      add("warning", "access-well", `${name} is below grade: it needs a window well.`);
    if (a.basementWindow.preset === "egress-casement") {
      const clearArea = Math.max(0, a.width - 4 * IN) * Math.max(0, a.height - 4 * IN); // the frame takes about 2 in all around
      if (clearArea < 5.7 * FT * FT - E) add("warning", "access-egress", `${name} opens only about ${area(clearArea)}: an emergency escape opening needs 5.7 sq ft, at least 20 in wide and 24 in tall (IRC R310).`);
      if (L.basementFloor !== null && bottom - L.basementFloor > 44 * IN + E) add("warning", "access-egress-sill", `${name}'s sill is ${len(bottom - L.basementFloor)} above the basement floor: an egress window's sill is at most 44 in (IRC R310).`);
    }
  }
  if (a.type === "basement-door" && L.basementFloor !== null && Math.abs(bottom - L.basementFloor) > 0.5 * IN)
    add("warning", "access-door-floor", `${name} does not start at the basement floor (it is ${len(Math.abs(bottom - L.basementFloor))} ${bottom > L.basementFloor ? "above" : "below"} it).`);
  return problems;
}

/**
 * Would cutting this access be refused? The errors the new access would cause (it does not fit its edge, the wall's
 * height, overlaps another, or cannot be cut there), exactly as the editor's guard would report them after
 * newAccess(doc, f.id, host, cut). The document is not changed; cheap enough to ask on every mouse move.
 */
export function accessCandidateProblems(doc: BuildingDocument, f: FoundationElement, host: AccessHost, cut: AccessCut): Problem[] {
  const candidate = makeAccess(nextId(doc, "access"), f.id, host, cut);
  const siblings = [...doc.elements.filter((o): o is AccessElement => o.kind === "access" && o.foundationId === f.id), candidate];
  return accessProblems({ ...doc, elements: [...doc.elements, candidate] }, candidate, siblings).filter((p) => p.severity === "error");
}

