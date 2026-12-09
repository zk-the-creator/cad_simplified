// Foundation geometry: a FoundationElement turned into named meshes, one per part (see the part names in
// document/foundations.ts), and each access or penetration (AccessElement) into its own object.
//
// Everything is built in the coordinates of the reference story's group (y = 0 is that story's base), like a
// wall: the levels come from foundationLevels (ABSOLUTE elevations, worked out in one place) minus the story's
// base. The footprint is the OUTSIDE outline; bands that run round it (footings, the thickened edge, the
// foundation walls) are swept along each edge between mitered corners (foundationMath.ts), so an L-shaped
// footprint's concave corner meets exactly, with no gap and no overlap.
//
// Grade: a part that crosses the outdoor ground surface is split there into an above-grade and a below-grade
// mesh (same part, userData.belowGrade = true on the lower one), so an export can leave out what is buried.
// A flat translucent earth-colored sheet at grade round the outside (an annotation: never picked or exported),
// fading out away from the foundation, lets the buried part of the foundation read in 3D.
import * as THREE from "three";
import type { BeamPath, BuildingDocument, FoundationElement, PierSupport } from "../document/types";
import {
  FOUNDATION_TYPES, accessRect, accessesOf, footprintEdges, foundationLevels, partLabel, pavementTopAt, pierLevels, ventPositions,
} from "../document/foundations";
import { getStory } from "../document/document";
import { concreteFinishMaterial, glassMaterial, materialLook, surfaceMaterial } from "./appearance";
import { Solid, part as namedMesh } from "./meshKit";
import {
  Tris, barPolygon, circlePolygon, clipHalfPlaneParts, clipProfile, clipSlab, cylinder, insidePolygon, miteredBar, dedupe, inwardNormal, offsetPolygon, polygonArea, prism, rectPolygon,
  rectProfile, splitAtGrade, sweepEdge, sweepRing, wallPiece, type Level, type Vec2, type WallHole,
} from "./foundationMath";
import type { GeometryContext } from "./index";

const IN = 0.0254, FT = 0.3048;

// ---------- looks ----------

export const FOUNDATION_COLORS = {
  concrete: "#aeaca5",
  cmu: "#b5b2aa",
  footing: "#a3a097",
  /** 6 mil polyethylene over the crawlspace ground. */
  vaporBarrier: "#3d4045",
  /** The footprint's edge line along the top of the slab or wall. */
  edge: "#5f5c57",
  earth: "#8a6a48",
  gravel: "#8d877b",
  wood: "#9a7650",
  vent: "#4f5459",
  offset: "#d8342c",
};

/** Each build shares one material per look (a foundation has many meshes). */
const looks = new WeakMap<GeometryContext, Map<string, THREE.Material>>();
function look(ctx: GeometryContext, key: string, make: () => THREE.Material): THREE.Material {
  let map = looks.get(ctx);
  if (!map) looks.set(ctx, (map = new Map()));
  let m = map.get(key);
  if (!m) map.set(key, (m = make()));
  return m;
}

const concrete = (ctx: GeometryContext, color = FOUNDATION_COLORS.concrete) =>
  look(ctx, "concrete" + color, () => surfaceMaterial("concrete", color, 1, 1, 1, 90, "Poured Concrete"));
const plain = (ctx: GeometryContext, name: string, color: string, roughness = 0.9, metalness = 0) =>
  look(ctx, "plain" + name + color, () => new THREE.MeshStandardMaterial({ name, color, roughness, metalness }));

/** Material for a foundation wall: poured concrete (form-tie pattern) or CMU (16 x 8 in block courses). */
function wallMaterial(ctx: GeometryContext, f: FoundationElement): THREE.Material {
  return f.wall.material === "cmu"
    ? look(ctx, "cmu", () => surfaceMaterial("block", FOUNDATION_COLORS.cmu, 1, 1, 1, 90, "Concrete Masonry Unit (CMU)"))
    : concrete(ctx);
}

/**
 * A slab's materials: the top shows its finish (or a pavement's texture), the sides and underside plain
 * concrete. Used with Tris.buildTopSplit, whose group 0 is the top.
 */
function slabMaterials(ctx: GeometryContext, f: FoundationElement): THREE.Material[] {
  const base = materialLook(ctx.doc, f.slab.materialId);
  const color = f.slab.materialId ? base.color : FOUNDATION_COLORS.concrete;
  const finish = f.foundationType === "pavement" ? f.pavement.texture : f.slab.finish;
  return [look(ctx, "finish" + finish + color, () => concreteFinishMaterial(finish, color, broomAngle(f), base.name)), concrete(ctx, color)];
}

/** Broom lines run across the way the concrete falls (pavement) - along edge 0. */
function broomAngle(f: FoundationElement): number {
  const a = f.footprint[0], b = f.footprint[1 % f.footprint.length];
  return b ? THREE.MathUtils.radToDeg(Math.atan2(b.z - a.z, b.x - a.x)) : 0;
}

// ---------- the layout: what a foundation is made of, in plan and section ----------

/** The footprint as [x, z] points (outside outline). */
export const outlineOf = (f: FoundationElement): Vec2[] => f.footprint.map((c) => [c.x, c.z] as Vec2);

/** A band that runs round the perimeter: its cross-section (d inward from the outline, y ABSOLUTE). */
export interface PerimeterBand { kind: "footing" | "thickened-edge" | "wall"; profile: Vec2[] }

/**
 * The perimeter bands of a foundation (absolute elevations): the continuous footing centered under the
 * foundation wall, the wall itself (from its outer face on the outline to its thickness inward), or a
 * thickened edge - the slab's perimeter going down to its total depth, its inner side sloping up at 45
 * degrees to the slab's underside (as it is dug).
 */
export function perimeterBands(doc: BuildingDocument, f: FoundationElement): PerimeterBand[] {
  const has = FOUNDATION_TYPES[f.foundationType].has, lv = foundationLevels(doc, f);
  const bands: PerimeterBand[] = [];
  const t = f.wall.thickness;
  if (has.footing && lv.footingTop != null && lv.footingBottom != null && lv.footingTop > lv.footingBottom) {
    const center = has.wall ? t / 2 : f.footing.width / 2;
    bands.push({ kind: "footing", profile: rectProfile(center - f.footing.width / 2, center + f.footing.width / 2, lv.footingBottom, lv.footingTop) });
  }
  if (has.wall && lv.wallTop != null && lv.wallBottom != null && lv.wallTop > lv.wallBottom)
    bands.push({ kind: "wall", profile: rectProfile(0, t, lv.wallBottom, lv.wallTop) });
  if (has.thickenedEdge && lv.edgeBottom != null && lv.slabBottom != null && lv.slabBottom > lv.edgeBottom) {
    const drop = lv.slabBottom - lv.edgeBottom, w = f.thickenedEdge.width;
    bands.push({ kind: "thickened-edge", profile: [[0, lv.edgeBottom], [w, lv.edgeBottom], [w + drop, lv.slabBottom], [0, lv.slabBottom]] });
  }
  return bands;
}

/** Flat things inside the perimeter: the slab (or basement floor), the crawlspace ground. Outline in plan, absolute levels. */
export interface InteriorPiece { kind: "slab" | "ground"; outline: Vec2[]; bottom: number; top: number }

/** Thickness drawn for the crawlspace ground's vapor barrier (its real thickness would not show). */
export const GROUND_THICKNESS = 2 * IN;

export function interiorPieces(doc: BuildingDocument, f: FoundationElement): InteriorPiece[] {
  const has = FOUNDATION_TYPES[f.foundationType].has, lv = foundationLevels(doc, f);
  const outline = outlineOf(f), pieces: InteriorPiece[] = [];
  // Inside foundation walls the slab and the ground stop at the walls' inner face; a thickened-edge slab runs to the edge.
  const inside = has.wall ? offsetPolygon(outline, f.wall.thickness) : outline;
  if (has.slab && !has.pavement && lv.slabTop != null && lv.slabBottom != null)
    pieces.push({ kind: "slab", outline: inside, bottom: lv.slabBottom, top: lv.slabTop });
  if (has.crawlspace && lv.crawlGround != null)
    pieces.push({ kind: "ground", outline: inside, bottom: lv.crawlGround - GROUND_THICKNESS, top: lv.crawlGround });
  return pieces;
}

/**
 * The vent cuts along one edge (u along the edge's outer face, y absolute), where ventPositions (document) puts
 * them - so the pane and the model agree. Each carries its number n (part "vent:<edgeId>:<n>").
 */
export function ventLayout(doc: BuildingDocument, f: FoundationElement, edgeId: string): (WallHole & { n: number })[] {
  const lv = foundationLevels(doc, f);
  if (lv.wallBottom == null) return [];
  const bottom = lv.wallBottom;
  return ventPositions(doc, f).filter((v) => v.edgeId === edgeId)
    .map((v) => ({ n: v.n, u0: v.distance - v.width / 2, u1: v.distance + v.width / 2, y0: bottom + v.sill, y1: bottom + v.sill + v.height }));
}

/** The cuts the accesses on one edge make in its wall (u along the edge's outer face, y absolute). */
export function accessHoles(doc: BuildingDocument, f: FoundationElement, edgeId: string): (WallHole & { accessId: string })[] {
  const lv = foundationLevels(doc, f);
  if (lv.wallBottom == null) return [];
  const holes: (WallHole & { accessId: string })[] = [];
  for (const a of accessesOf(doc, f.id, edgeId)) {
    const r = accessRect(doc, a);
    if (r) holes.push({ accessId: a.id, u0: r.left, u1: r.right, y0: lv.wallBottom + r.bottom, y1: lv.wallBottom + r.top });
  }
  return holes;
}

/** The holes slab sleeves (and unlisted cuts through the slab) make: plan polygons. */
function slabHoles(doc: BuildingDocument, f: FoundationElement): Vec2[][] {
  const out: Vec2[][] = [];
  for (const a of accessesOf(doc, f.id)) {
    if (!("slab" in a.host) || !a.point || !(a.width > 0)) continue;
    const c: Vec2 = [a.point.x, a.point.z];
    out.push(a.type === "utility-sleeve" ? circlePolygon(c, a.width / 2, 20) : rectPolygon(c, a.width));
  }
  return out;
}

/**
 * Where the crawlspace floor (the vapor barrier) is cut round the pads of the piers that stand on it: a
 * crawlspace pad's top is the crawl ground, so the pad shows there, flush, instead of fighting the barrier.
 */
function groundHoles(doc: BuildingDocument, f: FoundationElement, piece: InteriorPiece): Vec2[][] {
  if (!FOUNDATION_TYPES[f.foundationType].has.piers) return [];
  const out: Vec2[][] = [];
  for (const pier of f.piers.positions) {
    const p = pierLevels(doc, f, pier);
    if (!p || p.padBottom >= p.bottom || p.bottom < piece.bottom - 1e-6 || p.bottom > piece.top + 1e-6) continue;
    const hole = rectPolygon([pier.point.x, pier.point.z], p.padWidth);
    // (only a pad wholly inside the floor: a hole must not cut the floor's outline)
    const margin = offsetPolygon(piece.outline, 1 * IN);
    if (hole.every((q) => insidePolygon(margin, q)) && !out.some((h) => h.some((q) => insidePolygon(hole, q)) || hole.some((q) => insidePolygon(h, q)))) out.push(hole);
  }
  return out;
}

// ---------- building the meshes ----------

/** A mesh for one part: its name is the part's label, userData.part the part. Below-grade pieces say so. */
function partMesh(f: FoundationElement, partName: string, geometry: THREE.BufferGeometry, material: THREE.Material | THREE.Material[], belowGrade = false, suffix = ""): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = partLabel(f, partName) + suffix + (belowGrade ? " (below grade)" : "");
  mesh.userData.part = partName;
  mesh.userData.layer = "finish";
  if (belowGrade) mesh.userData.belowGrade = true;
  return mesh;
}

/** Collects a part's triangles in two piles - below grade and above - and adds one mesh per pile. */
class GradeSplit {
  below = new Tris();
  above = new Tris();
  pile(belowGrade: boolean): Tris { return belowGrade ? this.below : this.above; }
  emit(group: THREE.Object3D, f: FoundationElement, partName: string, material: THREE.Material | THREE.Material[], suffix = "") {
    const split = Array.isArray(material);
    for (const [tris, below] of [[this.below, true], [this.above, false]] as const) {
      if (!tris.count) continue;
      group.add(partMesh(f, partName, split ? tris.buildTopSplit() : tris.build(), material, below, suffix));
    }
  }
}

/** A profile swept along one edge (or the whole ring), split at grade. Profile y is story-local. */
function sweepSplit(split: GradeSplit, outline: Vec2[], edge: number | "ring", profile: Vec2[], grade: number) {
  for (const [keep, below] of [["below", true], ["above", false]] as const) {
    const piece = clipProfile(profile, grade, keep);
    if (piece.length < 3 || polygonArea(piece) < 1e-12) continue;
    if (edge === "ring") sweepRing(split.pile(below), outline, piece);
    else sweepEdge(split.pile(below), outline, edge, piece);
  }
}

/** A prism between two levels (story-local), split at grade; levels may be planes (sloped pavement). */
function prismSplit(split: GradeSplit, outline: Vec2[], bottom: Level, top: Level, grade: number, holes: Vec2[][] = []) {
  if (typeof bottom === "number" && typeof top === "number") {
    for (const r of splitAtGrade(bottom, top, grade)) prism(split.pile(r.belowGrade), outline, r.y0, r.y1, holes);
    return;
  }
  const fb = (p: Vec2) => (typeof bottom === "number" ? bottom : bottom(p)), ft = (p: Vec2) => (typeof top === "number" ? top : top(p));
  // Three regions by where the top and the bottom are against grade (each a half-plane, the levels being planes).
  // (clean pieces: a concave outline clipped by a half-plane may fall apart into several)
  for (const topUp of clipHalfPlaneParts(outline, (p) => ft(p) - grade)) {
    for (const whollyUp of clipHalfPlaneParts(topUp, (p) => fb(p) - grade)) prism(split.above, whollyUp, bottom, top);
    for (const straddle of clipHalfPlaneParts(topUp, (p) => grade - fb(p))) { prism(split.below, straddle, bottom, grade); prism(split.above, straddle, grade, top); }
  }
  for (const topDown of clipHalfPlaneParts(outline, (p) => grade - ft(p))) prism(split.below, topDown, bottom, top);
}

/** Story-local level of the foundation's story base. */
function storyBaseOf(doc: BuildingDocument, f: FoundationElement): number {
  return getStory(doc, f.storyId)?.baseElevation ?? 0;
}

/**
 * The meshes of a foundation, in its story's coordinates. One mesh per part (and per side of grade):
 * slab / thickened edge / per-edge foundation walls and footings / crawlspace ground / vents / pavement
 * sections / interior footings, pads, piers and beams / the footprint's edges; plus the grade band.
 */
export function buildFoundation(f: FoundationElement, ctx: GeometryContext): THREE.Object3D | null {
  const doc = ctx.doc, outline = outlineOf(f);
  if (outline.length < 3 || polygonArea(outline) < 1e-6) return null;
  const def = FOUNDATION_TYPES[f.foundationType];
  if (!def) return null;
  const has = def.has, lv = foundationLevels(doc, f), base = storyBaseOf(doc, f);
  const y = (absolute: number) => absolute - base;
  const grade = y(lv.grade);
  const group = new THREE.Group();
  group.name = f.name ?? f.id;
  const edges = footprintEdges(f);
  const local = (profile: Vec2[]): Vec2[] => profile.map(([d, h]) => [d, y(h)] as Vec2);

  // Perimeter bands: per-edge footings and walls (walls cut for accesses and vents), one thickened edge.
  for (const band of perimeterBands(doc, f)) {
    if (band.kind === "thickened-edge") {
      const split = new GradeSplit();
      sweepSplit(split, outline, "ring", local(band.profile), grade);
      split.emit(group, f, "thickened-edge", concrete(ctx));
      continue;
    }
    for (const edge of edges) {
      const split = new GradeSplit();
      if (band.kind === "footing") {
        sweepSplit(split, outline, edge.index, local(band.profile), grade);
        split.emit(group, f, "footing:" + edge.id, concrete(ctx, FOUNDATION_COLORS.footing));
      } else {
        const [d0, d1] = [band.profile[0][0], band.profile[1][0]], [y0, y1] = [y(band.profile[0][1]), y(band.profile[2][1])];
        const holes = [...accessHoles(doc, f, edge.id), ...ventLayout(doc, f, edge.id)].map((h) => ({ u0: h.u0, u1: h.u1, y0: y(h.y0), y1: y(h.y1) }));
        for (const r of splitAtGrade(y0, y1, grade)) wallPiece(split.pile(r.belowGrade), outline, edge.index, d0, d1, r.y0, r.y1, holes);
        split.emit(group, f, "wall:" + edge.id, wallMaterial(ctx, f));
      }
    }
  }

  // The slab (or basement floor) and the crawlspace ground.
  for (const piece of interiorPieces(doc, f)) {
    const split = new GradeSplit();
    prismSplit(split, piece.outline, y(piece.bottom), y(piece.top), grade, piece.kind === "slab" ? slabHoles(doc, f) : groundHoles(doc, f, piece));
    if (piece.kind === "slab") split.emit(group, f, "slab", slabMaterials(ctx, f));
    else split.emit(group, f, "ground", plain(ctx, "Vapor Barrier", FOUNDATION_COLORS.vaporBarrier, 0.6));
  }

  if (has.pavement) buildPavement(group, f, ctx, base);
  buildSupports(group, f, ctx, base, grade);
  buildVents(group, f, ctx, outline, base);
  buildEdges(group, f, ctx, outline, base);
  // (a pavement is the ground's surface: no band round it)
  if (!has.pavement) group.add(gradeBand(outline, grade, f.foundationType === "pier-and-beam"));
  return group;
}

// ---------- pavement: sections between control joints, sloped ----------

/**
 * A control joint: a groove 3/8 in wide, a quarter of the slab deep (ACI 302: at least 1/4 of the thickness -
 * 1 in in a 4 in slab), its two top edges tooled round (a 1/4 in edger, drawn as a chamfer). The groove's
 * faces are drawn in a dark shade of the concrete - the shadow in the cut - so the joint reads at a distance.
 */
export const CONTROL_JOINT = { width: 0.375 * IN, edge: 0.25 * IN, depthRatio: 1 / 4 };

/**
 * How a pavement is cut into sections: along whichever of edge 0's direction or its normal the footprint is
 * longer (a driveway is cut across its length), into \`sections\` equal strips. Returns the axis (unit) and
 * the positions (along it) of the joints, with the footprint's range.
 */
export function pavementJoints(f: FoundationElement): { axis: Vec2; from: number; to: number; joints: number[] } {
  const outline = outlineOf(f);
  const a = outline[0], b = outline[1 % outline.length];
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const dir: Vec2 = [(b[0] - a[0]) / l, (b[1] - a[1]) / l], normal: Vec2 = [-dir[1], dir[0]];
  const range = (axis: Vec2) => {
    const s = outline.map((p) => p[0] * axis[0] + p[1] * axis[1]);
    return [Math.min(...s), Math.max(...s)];
  };
  const [d0, d1] = range(dir), [n0, n1] = range(normal);
  const [axis, from, to] = d1 - d0 >= n1 - n0 ? [dir, d0, d1] : [normal, n0, n1];
  const count = Math.max(1, Math.round(f.pavement.sections) || 1);
  return { axis, from, to, joints: Array.from({ length: count - 1 }, (_, k) => from + ((to - from) * (k + 1)) / count) };
}

/**
 * The solid pieces of one pavement section (between the joints at along = lo and hi; a side with no joint -
 * the first and last section's outer ends - is not grooved). Plan pieces come from clipping the footprint to
 * bands across the axis; each is cleaned (cleanPolygon), so an L-shaped footprint leaves no zero-width spike.
 *   base - the whole section, from its underside up to the grooves' bottom (its top shows in the groove);
 *   body - above that, the section between its tooled edges, up to the top;
 *   edge - the tooled edge along a joint: its top slopes down 45 degrees to the groove's wall.
 */
export function pavementSectionPieces(f: FoundationElement, k: number): { kind: "base" | "body" | "edge"; outline: Vec2[]; chamfer?: { at: number; sign: 1 | -1 } }[] {
  const { axis, from, to, joints } = pavementJoints(f), outline = outlineOf(f);
  const cuts = [from - 1, ...joints, to + 1];
  if (k < 0 || k + 1 >= cuts.length) return [];
  const lo = cuts[k], hi = cuts[k + 1], jointLo = k > 0, jointHi = k + 2 < cuts.length;
  const w = CONTROL_JOINT.width / 2, e = CONTROL_JOINT.edge;
  const along = (p: Vec2) => p[0] * axis[0] + p[1] * axis[1];
  const band = (a: number, b: number) => (b - a > 1e-9 ? clipSlab(outline, along, a, b) : []);
  const out: ReturnType<typeof pavementSectionPieces> = [];
  for (const piece of band(lo, hi)) out.push({ kind: "base", outline: piece });
  for (const piece of band(jointLo ? lo + w + e : lo, jointHi ? hi - w - e : hi)) out.push({ kind: "body", outline: piece });
  if (jointLo) for (const piece of band(lo + w, lo + w + e)) out.push({ kind: "edge", outline: piece, chamfer: { at: lo + w, sign: 1 } });
  if (jointHi) for (const piece of band(hi - w - e, hi - w)) out.push({ kind: "edge", outline: piece, chamfer: { at: hi - w, sign: -1 } });
  return out;
}

function buildPavement(group: THREE.Group, f: FoundationElement, ctx: GeometryContext, base: number) {
  const doc = ctx.doc, { axis, joints } = pavementJoints(f);
  const top = (p: Vec2) => pavementTopAt(doc, f, { x: p[0], z: p[1] }) - base;
  const t = f.slab.thickness, e = CONTROL_JOINT.edge;
  const groove = Math.min(t / 2, Math.max(t * CONTROL_JOINT.depthRatio, 2 * e));
  const bottom = (p: Vec2) => top(p) - t, grooveBottom = (p: Vec2) => top(p) - groove;
  const along = (p: Vec2) => p[0] * axis[0] + p[1] * axis[1];
  const [finishLook, sideLook] = slabMaterials(ctx, f);
  const color = f.slab.materialId ? materialLook(doc, f.slab.materialId).color : FOUNDATION_COLORS.concrete;
  const jointLook = look(ctx, "joint" + color, () => new THREE.MeshStandardMaterial({
    name: "Control Joint", color: new THREE.Color(color).multiplyScalar(0.42), roughness: 1,
  }));
  for (let k = 0; k <= joints.length; k++) {
    // Three piles, one material each: the finished top, the plain sides and underside, the joint's groove.
    const piles = [new Tris(), new Tris(), new Tris()];
    const [finish, sides, joint] = piles;
    const hasJoint = k > 0 || k < joints.length;
    for (const piece of pavementSectionPieces(f, k)) {
      const solid = new Tris();
      if (piece.kind === "base") prism(solid, piece.outline, bottom, grooveBottom);
      else if (piece.kind === "body") prism(solid, piece.outline, grooveBottom, top);
      else prism(solid, piece.outline, grooveBottom, (p: Vec2) => top(p) - e + piece.chamfer!.sign * (along(p) - piece.chamfer!.at));
      solid.forEach((tri, n) => {
        const up = n[1] > 0.3, across = Math.abs(n[0] * axis[0] + n[2] * axis[1]) > 0.9 && Math.abs(n[1]) < 0.3;
        // base: its top is the groove's bottom where it shows; edge: its slope and its face to the groove
        if (piece.kind === "base") (up && hasJoint ? joint : up ? finish : sides).push(tri);
        else if (piece.kind === "body") (up ? finish : sides).push(tri);
        else (up || across ? joint : sides).push(tri);
      });
    }
    if (!piles.some((p) => p.count)) continue;
    // Pavement is the finished ground surface itself (grade follows it as it falls), so it is never "below grade".
    group.add(partMesh(f, "section:" + k, Tris.grouped(piles), [finishLook, sideLook, jointLook]));
  }
}

// ---------- interior footings, pads, piers and beams ----------

function buildSupports(group: THREE.Group, f: FoundationElement, ctx: GeometryContext, base: number, grade: number) {
  const doc = ctx.doc, has = FOUNDATION_TYPES[f.foundationType].has, lv = foundationLevels(doc, f);
  if (has.pavement) return;
  // Interior footings and pads: under a slab they thicken it (top = slab underside); elsewhere they sit with the perimeter footing.
  const supportTop = (has.slab && !has.crawlspace ? lv.slabBottom : null) ?? lv.footingTop ?? lv.padBottom ?? lv.grade - 1 * FT;
  const footingLook = concrete(ctx, FOUNDATION_COLORS.footing);
  for (const path of has.supports ? f.supports.paths : []) {
    const split = new GradeSplit();
    prismSplit(split, barPolygon([path.from.x, path.from.z], [path.to.x, path.to.z], path.width), supportTop - path.thickness - base, supportTop - base, grade);
    split.emit(group, f, "interior-footing:" + path.id, footingLook);
  }
  for (const pad of has.supports ? f.supports.pads : []) {
    const split = new GradeSplit();
    prismSplit(split, rectPolygon([pad.point.x, pad.point.z], pad.width), supportTop - pad.thickness - base, supportTop - base, grade);
    split.emit(group, f, "pad:" + pad.id, footingLook);
  }
  if (!has.piers) return;
  for (const pier of f.piers.positions) buildPier(group, f, ctx, pier, base, grade);
  if (lv.beamTop != null && lv.beamBottom != null) {
    for (const beam of f.piers.beams) {
      const split = new GradeSplit();
      prismSplit(split, beamOutline(f, beam), lv.beamBottom - base, lv.beamTop - base, grade);
      split.emit(group, f, "beam:" + beam.id, look(ctx, "beam", () => surfaceMaterial("wood", FOUNDATION_COLORS.wood, 1, 1, 1, 90, "Wood Beam")));
    }
  }
}

/** How close two beam ends must be to count as meeting (they are laid out on the same corners). */
const BEAM_JOIN = 0.01;

/**
 * A beam's plan outline: a bar of the beam width along its path, its ends mitered where it meets exactly one
 * other beam end to end (the perimeter beams at each corner of the footprint, a girder turning a corner), so
 * the corner is closed - no notch at the outside corner, no overlap - and square elsewhere.
 */
export function beamOutline(f: FoundationElement, beam: BeamPath): Vec2[] {
  const P = (p: { x: number; z: number }): Vec2 => [p.x, p.z];
  const near = (p: Vec2, q: Vec2) => Math.hypot(p[0] - q[0], p[1] - q[1]) < BEAM_JOIN;
  /** The direction the other beam runs away from end point p, if exactly one other beam ends there. */
  const join = (p: Vec2): Vec2 | null => {
    const others: Vec2[] = [];
    for (const o of f.piers.beams) {
      if (o.id === beam.id) continue;
      const a = P(o.from), b = P(o.to);
      if (near(a, p)) others.push([b[0] - a[0], b[1] - a[1]]);
      else if (near(b, p)) others.push([a[0] - b[0], a[1] - b[1]]);
    }
    return others.length === 1 ? others[0] : null;
  };
  const a = P(beam.from), b = P(beam.to);
  return miteredBar(a, b, f.piers.beamWidth, join(a), join(b));
}

/**
 * A pier on its footing pad. The pier is part "pier:<id>"; its pad is its own part, "pad:<id>" (labelled
 * "Footing Pad - Pier n"), sized by pierLevels (pier and beam: the perimeter footing's width and thickness;
 * crawlspace: a post pad). A round pier is a smooth cylinder; where it is split at grade its two pieces are left
 * open at the split, so they meet without a seam.
 */
function buildPier(group: THREE.Group, f: FoundationElement, ctx: GeometryContext, pier: PierSupport, base: number, grade: number) {
  const p = pierLevels(ctx.doc, f, pier);
  if (!p) return;
  const c: Vec2 = [pier.point.x, pier.point.z];
  const bottom = p.bottom - base, top = p.top - base;
  if (p.shape === "round") {
    for (const r of splitAtGrade(bottom, top, grade)) {
      const geometry = cylinder(c, p.size / 2, r.y0, r.y1, 32, Math.abs(r.y0 - bottom) < 1e-9, Math.abs(r.y1 - top) < 1e-9);
      group.add(partMesh(f, "pier:" + pier.id, geometry, concrete(ctx), r.belowGrade));
    }
  } else {
    const split = new GradeSplit();
    prismSplit(split, rectPolygon(c, p.size), bottom, top, grade);
    split.emit(group, f, "pier:" + pier.id, concrete(ctx));
  }
  if (p.padBottom != null && p.padBottom < p.bottom) {
    const pad = new GradeSplit();
    prismSplit(pad, rectPolygon(c, p.padWidth), p.padBottom - base, bottom, grade);
    pad.emit(group, f, "pad:" + pier.id, concrete(ctx, FOUNDATION_COLORS.footing));
  }
}

// ---------- crawlspace vents ----------

/** A louvered vent in each vent cut (the cut itself is made in the wall). */
function buildVents(group: THREE.Group, f: FoundationElement, ctx: GeometryContext, outline: Vec2[], base: number) {
  for (const edge of footprintEdges(f)) {
    const vents = ventLayout(ctx.doc, f, edge.id);
    if (!vents.length) continue;
    const inward = inwardNormal(outline, edge.index);
    vents.forEach((v) => {
      const w = v.u1 - v.u0, h = v.y1 - v.y0, solid = new Solid();
      // frame and louvers, in the cut's own coordinates: x along the edge, y up, z out of the wall (0 = outer face)
      const frame = 0.5 * IN;
      solid.box(-w / 2, 0, -1.5 * IN, -w / 2 + frame, h, 0.25 * IN).box(w / 2 - frame, 0, -1.5 * IN, w / 2, h, 0.25 * IN);
      solid.box(-w / 2, 0, -1.5 * IN, w / 2, frame, 0.25 * IN).box(-w / 2, h - frame, -1.5 * IN, w / 2, h, 0.25 * IN);
      for (let s = frame + 0.75 * IN; s < h - frame; s += 1 * IN) solid.bar([-w / 2 + frame, s], [w / 2 - frame, s], 0.15 * IN, -1.2 * IN, 0);
      solid.box(-w / 2 + frame, frame, -1.6 * IN, w / 2 - frame, h - frame, -1.55 * IN); // the screen behind
      const mesh = partMesh(f, "vent:" + edge.id + ":" + v.n, solid.build(), plain(ctx, "Foundation Vent", FOUNDATION_COLORS.vent, 0.5, 0.3));
      placeOnEdge(mesh, edge.start, edge.dir, inward, (v.u0 + v.u1) / 2, v.y0 - base);
      group.add(mesh);
    });
  }
}

/**
 * Put an object built in a cut's coordinates (x along the wall, y up from the cut's bottom, z out of the
 * wall's outer face) at distance u along an edge and at height y (story-local).
 */
function placeOnEdge(object: THREE.Object3D, start: { x: number; z: number }, dir: { x: number; z: number }, inward: Vec2, u: number, y: number) {
  const out = new THREE.Vector3(-inward[0], 0, -inward[1]), up = new THREE.Vector3(0, 1, 0);
  const x = new THREE.Vector3().crossVectors(up, out); // right-handed with y up and z out: along the edge one way or the other
  object.matrix.makeBasis(x, up, out).setPosition(start.x + dir.x * u, y, start.z + dir.z * u);
  object.matrix.decompose(object.position, object.quaternion, object.scale);
}

// ---------- the footprint's edges and the grade ----------

/** Size of the strip that marks a footprint edge along the top of the slab or wall (and is clicked to pick the edge). */
const EDGE_STRIP = { width: 1 * IN, proud: 0.125 * IN, depth: 0.75 * IN };

/** The top of the foundation along an edge, at its two ends (story-local): slab, wall or pavement top. */
function edgeTops(doc: BuildingDocument, f: FoundationElement, start: { x: number; z: number }, end: { x: number; z: number }, base: number): [number, number] {
  const has = FOUNDATION_TYPES[f.foundationType].has, lv = foundationLevels(doc, f);
  if (has.pavement) return [pavementTopAt(doc, f, start) - base, pavementTopAt(doc, f, end) - base];
  const top = (has.wall ? lv.wallTop : has.slab ? lv.slabTop : lv.beamTop) ?? lv.top;
  return [top - base, top - base];
}

/**
 * One thin strip per footprint edge on the outline at the top of the foundation (part "edge:<id>"): it
 * draws the footprint's line and is what a click picks to choose an edge. Not exported (not a real piece).
 */
function buildEdges(group: THREE.Group, f: FoundationElement, ctx: GeometryContext, outline: Vec2[], base: number) {
  const material = plain(ctx, "Footprint Edge", FOUNDATION_COLORS.edge, 0.8);
  for (const edge of footprintEdges(f)) {
    const [ya, yb] = edgeTops(ctx.doc, f, edge.start, edge.end, base);
    const inward = inwardNormal(outline, edge.index), h = EDGE_STRIP.width / 2;
    const tris = new Tris();
    const a: Vec2 = [edge.start.x, edge.start.z], b: Vec2 = [edge.end.x, edge.end.z];
    const corner = (p: Vec2, side: number, yy: number): [number, number, number] => [p[0] + inward[0] * side * h, yy, p[1] + inward[1] * side * h];
    const lo = (yy: number) => yy - EDGE_STRIP.depth, hi = (yy: number) => yy + EDGE_STRIP.proud;
    const box = [
      corner(a, -1, lo(ya)), corner(b, -1, lo(yb)), corner(b, 1, lo(yb)), corner(a, 1, lo(ya)),
      corner(a, -1, hi(ya)), corner(b, -1, hi(yb)), corner(b, 1, hi(yb)), corner(a, 1, hi(ya)),
    ];
    const center = box.reduce((s, p) => [s[0] + p[0] / 8, s[1] + p[1] / 8, s[2] + p[2] / 8], [0, 0, 0]);
    for (const face of [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]]) {
      const q = face.map((i) => box[i]);
      const mid = q.reduce((s, p) => [s[0] + p[0] / 4, s[1] + p[1] / 4, s[2] + p[2] / 4], [0, 0, 0]);
      tris.quad(q[0], q[1], q[2], q[3], [mid[0] - center[0], mid[1] - center[1], mid[2] - center[2]]);
    }
    const mesh = partMesh(f, "edge:" + edge.id, tris.build(), material);
    mesh.userData.noExport = true;
    group.add(mesh);
  }
}

/** How far the grade band reaches out from the footprint. */
export const GRADE_BAND_WIDTH = 3 * FT;

/** How strong the grade band is against the foundation (it fades to nothing at its outer edge). */
export const GRADE_BAND_OPACITY = 0.32;

/**
 * The grade: the ground's surface round the footprint, from the outside face out GRADE_BAND_WIDTH, as a
 * single flat translucent sheet at grade - no sides, nothing on the walls - strongest against the foundation
 * and fading out (vertex alpha), drawn without writing depth; `filled` (pier and beam) carries it on under the
 * whole footprint, so a pier shows the ground line where it enters the ground. What is below grade is seen through it, faintly
 * shaded, so it reads as buried without a brown stripe across the walls.
 */
export function gradeBand(outline: Vec2[], grade: number, filled = false): THREE.Mesh {
  const y = grade + 0.001; // a hair above grade, so a pavement at grade is not fought over
  const outer = offsetPolygon(outline, -GRADE_BAND_WIDTH);
  const lift = (p: Vec2): [number, number, number] => [p[0], y, p[1]];
  const tris = new Tris().polygon(outer.map(lift), [0, 1, 0], [outline.map(lift)]);
  // Piers stand in the open: the ground runs on under the building (nothing else draws it there).
  if (filled) tris.polygon(outline.map(lift), [0, 1, 0]);
  const geometry = tris.build();
  const position = geometry.getAttribute("position"), alpha = new Float32Array(position.count * 4);
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), z = position.getZ(i);
    const inner = outline.some((p) => Math.abs(p[0] - x) < 1e-4 && Math.abs(p[1] - z) < 1e-4);
    alpha.set([1, 1, 1, inner ? 1 : 0], i * 4);
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(alpha, 4));
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
    name: "Grade", color: FOUNDATION_COLORS.earth, vertexColors: true, transparent: true, opacity: GRADE_BAND_OPACITY,
    depthWrite: false, roughness: 1, side: THREE.DoubleSide,
  }));
  mesh.name = "Grade";
  mesh.userData.layer = "annotation";
  mesh.userData.noExport = true;
  mesh.renderOrder = 1;
  return mesh;
}
