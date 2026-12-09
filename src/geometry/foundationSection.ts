// A foundation in section: a 2D cut across one footprint edge, for the Properties pane to draw. It shows what
// a plan cannot - where the floor sits against the ground, how deep the footing goes, whether the space under
// the house is solid, a crawlspace or a basement - and how the wall above sits on its support.
//
// Coordinates: x = distance INWARD from the edge's outside face (0 = the footprint line; negative = outside),
// y = ABSOLUTE elevation (meters, project datum), so grade and the story floor read directly. The cut is taken
// square to the edge at its middle. The shapes come from the same layout the 3D model is built from
// (perimeterBands, interiorPieces in foundation.ts), so the section and the model always agree.
import type { BuildingDocument, FoundationElement, WallElement, WallLayer } from "../document/types";
import { FOUNDATION_TYPES, footprintEdges, foundationLevels, partLabel, pavementTopAt, pierLevels, supportOffsets, type FootprintEdge } from "../document/foundations";
import { displayName, getStory } from "../document/document";
import { wallAxis } from "../document/assemblies";
import { layerSlabs } from "./wall";
import { GROUND_THICKNESS, interiorPieces, outlineOf, pavementJoints, perimeterBands } from "./foundation";

const IN = 0.0254, FT = 0.3048;

export type SectionKind = "earth" | "gravel" | "concrete" | "cmu" | "membrane" | "wood" | "wall-core" | "wall-layer";

export interface SectionShape {
  /** The 3D part this is a cut through ("footing:<edgeId>", "wall:<edgeId>", "slab"...), or null (earth, the wall above). */
  part: string | null;
  label: string;
  kind: SectionKind;
  /** A closed polygon. */
  points: [number, number][];
}

export interface SectionLine { label: string; y: number; kind: "grade" | "floor" | "top" }

/** A vertical dimension worth writing: value = y1 - y0 (meters). */
export interface SectionDim { label: string; x: number; y0: number; y1: number; value: number }

export interface SectionWallAbove {
  wallId: string;
  label: string;
  bottom: number;
  top: number;
  /** The wall's layers across the cut, exterior-most first (x0 < x1). */
  layers: { name: string; role: WallLayer["role"]; x0: number; x1: number }[];
  /** x of the core's outer and inner faces. */
  coreOuter: number;
  coreInner: number;
  /** How far the outer core face is OUTSIDE the carrying face (+ = it overhangs the support). */
  offset: number;
  /**
   * Where the carrying face is, measured OUTWARD from the edge (x = -supportAt in the section): 0 for a wall
   * or slab edge; for pier and beam, the outermost beam's outer face (supportOffsets' supportAt).
   */
  supportAt?: number;
  overhang: boolean;
  message: string | null;
}

export interface FoundationSection {
  edgeId: string;
  edgeName: string;
  /** Back to front: draw them in order. */
  shapes: SectionShape[];
  lines: SectionLine[];
  dims: SectionDim[];
  wallAbove: SectionWallAbove | null;
  offset: number | null;
  xMin: number; xMax: number; yMin: number; yMax: number;
  /** The footprint goes on inward past xMax (draw a break line there). */
  broken: boolean;
}

/** How far inward the section reaches at most, and how far outside it starts. */
export const SECTION_REACH = 8 * FT;
const OUTSIDE = 2.5 * FT;
/** How much of the wall above is shown. */
const WALL_ABOVE = 3 * FT;

const rect = (x0: number, x1: number, y0: number, y1: number): [number, number][] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

/** Distance from a point on an edge, going inward, to where the ray leaves the footprint. */
function depthInward(f: FoundationElement, edge: FootprintEdge): number {
  const o = edge.mid, d = { x: -edge.outward.x, z: -edge.outward.z };
  let best = Infinity;
  for (const other of footprintEdges(f)) {
    if (other.id === edge.id) continue;
    const ex = other.end.x - other.start.x, ez = other.end.z - other.start.z;
    const den = d.x * ez - d.z * ex;
    if (Math.abs(den) < 1e-12) continue;
    const wx = other.start.x - o.x, wz = other.start.z - o.z;
    const t = (wx * ez - wz * ex) / den, s = (wx * d.z - wz * d.x) / den;
    if (t > 1e-6 && s >= -1e-9 && s <= 1 + 1e-9) best = Math.min(best, t);
  }
  return Number.isFinite(best) ? best : edge.length;
}

/** The wall standing on an edge: the one linked to it, else one the support check finds over it. */
function wallOnEdge(doc: BuildingDocument, f: FoundationElement, edgeId: string): WallElement | null {
  const linked = doc.elements.find((e): e is WallElement => e.kind === "wall" && e.support?.foundationId === f.id && e.support.edgeId === edgeId);
  if (linked) return linked;
  const found = supportOffsets(doc).find((s) => s.foundationId === f.id && s.edgeId === edgeId);
  const wall = found && doc.elements.find((e) => e.id === found.wallId);
  return wall?.kind === "wall" ? wall : null;
}

/**
 * The section across one edge (default: the first edge a wall stands on, else edge 0). Null for an empty
 * footprint.
 */
export function foundationSection(doc: BuildingDocument, f: FoundationElement, edgeId?: string): FoundationSection | null {
  const edges = footprintEdges(f);
  if (edges.length < 3) return null;
  const edge = edges.find((e) => e.id === edgeId)
    ?? edges.find((e) => doc.elements.some((w) => w.kind === "wall" && w.support?.foundationId === f.id && w.support.edgeId === e.id))
    ?? edges[0];
  const has = FOUNDATION_TYPES[f.foundationType].has, lv = foundationLevels(doc, f);
  const story = getStory(doc, f.storyId);
  const depth = depthInward(f, edge), xMax = Math.min(depth, SECTION_REACH);
  const inward = { x: -edge.outward.x, z: -edge.outward.z };
  const at = (x: number) => ({ x: edge.mid.x + inward.x * x, z: edge.mid.z + inward.z * x });
  const shapes: SectionShape[] = [], dims: SectionDim[] = [];

  // What sits on the edge, and the lowest and highest things, to size the drawing.
  const bands = perimeterBands(doc, f);
  const pieces = interiorPieces(doc, f);
  let xMin = -OUTSIDE;
  for (const b of bands) for (const [d] of b.profile) xMin = Math.min(xMin, d - 1 * FT);

  // ---- earth: outside below grade, and inside below whatever the floor rests on ----
  const yLow = Math.min(lv.bottom, lv.grade) - 1 * FT;
  shapes.push({ part: null, label: "Earth", kind: "earth", points: rect(xMin, 0, yLow, lv.grade) });
  const innerGround = has.pavement ? null
    : pieces.find((p) => p.kind === "ground")?.bottom ?? pieces.find((p) => p.kind === "slab")?.bottom ?? (f.foundationType === "pier-and-beam" ? lv.grade : null);
  if (innerGround != null) shapes.push({ part: null, label: has.crawlspace ? "Crawlspace ground" : "Earth", kind: "earth", points: rect(0, xMax, yLow, innerGround + (has.crawlspace ? GROUND_THICKNESS : 0)) });
  if (has.pavement) {
    const y0 = pavementTopAt(doc, f, at(0)) - f.slab.thickness, y1 = pavementTopAt(doc, f, at(xMax)) - f.slab.thickness;
    shapes.push({ part: null, label: "Earth", kind: "earth", points: [[0, yLow], [xMax, yLow], [xMax, y1], [0, y0]] });
  }

  // ---- perimeter bands: footing, foundation wall, thickened edge ----
  for (const b of bands) {
    const part = b.kind === "thickened-edge" ? "thickened-edge" : b.kind + ":" + edge.id;
    const kind = b.kind === "wall" && f.wall.material === "cmu" ? "cmu" : "concrete";
    shapes.push({ part, label: partLabel(f, part), kind, points: b.profile.map(([d, y]) => [d, y] as [number, number]) });
  }

  // ---- inside: the slab or basement floor, the crawlspace ground ----
  for (const p of pieces) {
    const x0 = has.wall ? f.wall.thickness : 0;
    if (x0 >= xMax) continue;
    if (p.kind === "slab") shapes.push({ part: "slab", label: partLabel(f, "slab"), kind: "concrete", points: rect(x0, xMax, p.bottom, p.top) });
    else shapes.push({ part: "ground", label: partLabel(f, "ground"), kind: "membrane", points: rect(x0, xMax, p.bottom, p.top) });
  }
  if (has.pavement) {
    const { axis, joints } = pavementJoints(f);
    const m = at(xMax / 2), along = m.x * axis[0] + m.z * axis[1];
    const k = joints.filter((j) => j < along).length;
    const t0 = pavementTopAt(doc, f, at(0)), t1 = pavementTopAt(doc, f, at(xMax));
    shapes.push({ part: "section:" + k, label: partLabel(f, "section:" + k), kind: "concrete", points: [[0, t0 - f.slab.thickness], [xMax, t1 - f.slab.thickness], [xMax, t1], [0, t0]] });
  }

  // ---- interior supports that the cut passes through (or, for piers, the nearest row beyond it) ----
  const project = (p: { x: number; z: number }) => ({
    x: (p.x - edge.mid.x) * inward.x + (p.z - edge.mid.z) * inward.z,
    side: (p.x - edge.mid.x) * edge.dir.x + (p.z - edge.mid.z) * edge.dir.z,
  });
  const inReach = (x: number) => x > -1e-6 && x < xMax + 1e-6;
  /** A straight support (footing path, beam) across the cut: the stretch of x it covers there, or null. */
  const crossing = (from: { x: number; z: number }, to: { x: number; z: number }, width: number): [number, number] | null => {
    const a = project(from), b = project(to);
    if (Math.abs(b.side - a.side) > 1e-9 && Math.sign(a.side) !== Math.sign(b.side)) {
      const t = a.side / (a.side - b.side), x = a.x + (b.x - a.x) * t;
      const half = (width / 2) * (Math.hypot(b.x - a.x, b.side - a.side) / Math.abs(b.side - a.side));
      return inReach(x) ? [x - half, x + half] : null;
    }
    if (Math.abs(a.side) < width / 2 && Math.abs(b.side) < width / 2) { // along the cut
      const lo = Math.max(0, Math.min(a.x, b.x)), hi = Math.min(xMax, Math.max(a.x, b.x));
      return hi > lo ? [lo, hi] : null;
    }
    return null;
  };
  const supportTop = (has.slab && !has.crawlspace ? lv.slabBottom : null) ?? lv.footingTop ?? lv.padBottom ?? lv.grade - 1 * FT;
  if (has.supports) {
    for (const path of f.supports.paths) {
      const span = crossing(path.from, path.to, path.width);
      const part = "interior-footing:" + path.id;
      if (span) shapes.push({ part, label: partLabel(f, part), kind: "concrete", points: rect(span[0], span[1], supportTop - path.thickness, supportTop) });
    }
    for (const pad of f.supports.pads) {
      const p = project(pad.point), part = "pad:" + pad.id;
      if (Math.abs(p.side) <= pad.width / 2 && inReach(p.x)) shapes.push({ part, label: partLabel(f, part), kind: "concrete", points: rect(p.x - pad.width / 2, p.x + pad.width / 2, supportTop - pad.thickness, supportTop) });
    }
  }
  if (has.piers) {
    const near = f.piers.positions.map((pier) => ({ pier, p: project(pier.point) })).filter((q) => inReach(q.p.x));
    const hit = near.filter((q) => Math.abs(q.p.side) <= pierLevels(doc, f, q.pier).size / 2);
    // When the cut passes between piers, show the nearest row beyond it (the way a section shows what is behind the cut).
    const closest = near.length ? Math.min(...near.map((q) => Math.abs(q.p.side))) : 0;
    const shown = hit.length ? hit : near.filter((q) => Math.abs(Math.abs(q.p.side) - closest) < 1e-6);
    for (const { pier, p } of shown) {
      const l = pierLevels(doc, f, pier), part = "pier:" + pier.id, beyond = hit.length ? "" : " (beyond)";
      const pad = l.padWidth, padPart = "pad:" + pier.id;
      if (l.padBottom < l.bottom) shapes.push({ part: padPart, label: partLabel(f, padPart) + beyond, kind: "concrete", points: rect(p.x - pad / 2, p.x + pad / 2, l.padBottom, l.bottom) });
      shapes.push({ part, label: partLabel(f, part) + beyond, kind: "concrete", points: rect(p.x - l.size / 2, p.x + l.size / 2, l.bottom, l.top) });
    }
    if (lv.beamTop != null && lv.beamBottom != null) for (const beam of f.piers.beams) {
      const span = crossing(beam.from, beam.to, f.piers.beamWidth), part = "beam:" + beam.id;
      if (span) shapes.push({ part, label: partLabel(f, part), kind: "wood", points: rect(span[0], span[1], lv.beamBottom, lv.beamTop) });
    }
    if (shown[0]) {
      const l = pierLevels(doc, f, shown[0].pier);
      dims.push({ label: "Pier height", x: shown[0].p.x + l.size / 2 + 6 * IN, y0: l.bottom, y1: l.top, value: l.height });
    }
  }

  // ---- the wall above, and how it sits on the edge ----
  let wallAbove: SectionWallAbove | null = null;
  const wall = wallOnEdge(doc, f, edge.id);
  if (wall) {
    const axis = wallAxis(wall), len = Math.hypot(axis.end.x - axis.start.x, axis.end.z - axis.start.z) || 1;
    const dir = { x: (axis.end.x - axis.start.x) / len, z: (axis.end.z - axis.start.z) / len };
    // the right side of the wall (wall-local +Z), seen from above, is (-dir.z, dir.x)
    const across = -dir.z * inward.x + dir.x * inward.z;
    if (Math.abs(Math.abs(across) - 1) < 0.05 && layerSlabs(wall).length) {
      const base = (axis.start.x - edge.mid.x) * inward.x + (axis.start.z - edge.mid.z) * inward.z;
      const layers = layerSlabs(wall).map((s) => {
        const a = base + s.z0 * across, b = base + s.z1 * across;
        return { name: s.name, role: s.role, x0: Math.min(a, b), x1: Math.max(a, b) };
      }).sort((p, q) => p.x0 - q.x0);
      const core = layers.filter((l) => l.role === "core");
      const bottom = (getStory(doc, wall.storyId)?.baseElevation ?? 0) + (wall.baseOffset ?? 0), top = bottom + wall.height;
      const found = supportOffsets(doc).find((s) => s.wallId === wall.id);
      const coreOuter = core.length ? Math.min(...core.map((l) => l.x0)) : layers[0]?.x0 ?? 0;
      const coreInner = core.length ? Math.max(...core.map((l) => l.x1)) : layers[layers.length - 1]?.x1 ?? 0;
      const mine = found && found.edgeId === edge.id ? found : null;
      const supportAt = mine?.supportAt ?? 0;
      const offset = mine ? mine.offset : -coreOuter - supportAt;
      wallAbove = {
        wallId: wall.id, label: displayName(wall), bottom, top, layers, coreOuter, coreInner,
        offset, supportAt, overhang: found?.edgeId === edge.id ? found.overhang : offset > 0.25 * IN + 1e-9, message: found?.edgeId === edge.id ? found.message : null,
      };
      const shownTop = Math.min(top, bottom + WALL_ABOVE);
      for (const l of layers) shapes.push({ part: null, label: l.name, kind: l.role === "core" ? "wall-core" : "wall-layer", points: rect(l.x0, l.x1, bottom, shownTop) });
    }
  }

  // ---- lines and dimensions ----
  const lines: SectionLine[] = [{ label: "Grade", y: lv.grade, kind: "grade" }];
  if (story) lines.push({ label: story.name + " floor", y: lv.storyBase, kind: "floor" });
  const topLabel = has.pavement ? "Top of pavement" : f.foundationType === "pier-and-beam" ? "Top of beams" : has.crawlspace || has.basement ? "Top of foundation wall" : "Top of slab";
  const topY = has.pavement ? pavementTopAt(doc, f, at(0)) : lv.top;
  // (the top gets its own line only where it differs from the floor and from grade - a pavement's top is often grade)
  if ((!story || Math.abs(topY - lv.storyBase) > IN / 16) && Math.abs(topY - lv.grade) > IN / 16) lines.push({ label: topLabel, y: topY, kind: "top" });

  const footingBand = bands.find((b) => b.kind === "footing" || b.kind === "thickened-edge");
  if (footingBand) {
    const bottom = Math.min(...footingBand.profile.map(([, y]) => y)), outer = Math.min(...footingBand.profile.map(([d]) => d));
    dims.push({ label: footingBand.kind === "footing" ? "Footing below grade" : "Edge below grade", x: outer - 4 * IN, y0: bottom, y1: lv.grade, value: lv.grade - bottom });
  }
  if (has.crawlspace && lv.crawlGround != null && lv.wallTop != null)
    dims.push({ label: "Crawlspace clearance", x: Math.min(xMax, f.wall.thickness + 1 * FT), y0: lv.crawlGround, y1: lv.wallTop, value: lv.wallTop - lv.crawlGround });
  if (has.basement && lv.slabTop != null)
    dims.push({ label: "Basement floor below grade", x: Math.min(xMax, f.wall.thickness + 1 * FT), y0: lv.slabTop, y1: lv.grade, value: lv.grade - lv.slabTop });
  else if (has.slab && !has.pavement && lv.slabTop != null)
    dims.push({ label: lv.slabTop >= lv.grade ? "Slab above grade" : "Slab below grade", x: -6 * IN, y0: Math.min(lv.grade, lv.slabTop), y1: Math.max(lv.grade, lv.slabTop), value: Math.abs(lv.slabTop - lv.grade) });
  else if (has.wall && lv.wallTop != null && !has.crawlspace)
    dims.push({ label: "Wall above grade", x: -6 * IN, y0: lv.grade, y1: lv.wallTop, value: lv.wallTop - lv.grade });

  let yMax = Math.max(lv.top, lv.grade, topY) + 1 * FT;
  if (wallAbove) yMax = Math.max(yMax, Math.min(wallAbove.top, wallAbove.bottom + WALL_ABOVE) + 6 * IN);
  if (wallAbove) xMin = Math.min(xMin, wallAbove.layers[0].x0 - 1 * FT);
  return {
    edgeId: edge.id, edgeName: edge.name, shapes, lines, dims, wallAbove, offset: wallAbove ? wallAbove.offset : null,
    xMin, xMax, yMin: yLow, yMax, broken: depth > xMax + 1e-6,
  };
}

