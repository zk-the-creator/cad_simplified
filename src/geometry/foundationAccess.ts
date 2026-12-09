// Access and penetration geometry: what goes into a cut in a foundation wall (or through its slab) - a
// crawlspace access door or panel, a basement window with its well, a basement door with its landing,
// areaway stair or bulkhead, a utility sleeve - and, for an unlisted cut, a thin frame that marks the hole.
//
// The cut itself is made by the foundation's own geometry (foundation.ts cuts each wall for the accesses on
// its edge, and the slab for slab sleeves). An access is its own object: modelBuilder tags its group with
// userData.elementId = the access's id, so a click on it selects the access.
//
// Parts at a wall cut are built in the CUT's coordinates: origin at the center of the cut's bottom on the
// wall's OUTER face, x along the wall, y up, z out of the wall (the wall spans z = -thickness .. 0).
import * as THREE from "three";
import type { AccessElement, FoundationElement } from "../document/types";
import { FOUNDATION_TYPES, accessPlan, accessRect, footprintEdges, foundationLevels, partLabel } from "../document/foundations";
import { getElement, getStory } from "../document/document";
import { glassMaterial } from "./appearance";
import { Solid, part } from "./meshKit";
import { Tris, circlePolygon, inwardNormal, prism, rectPolygon, splitAtGrade, type Vec2 } from "./foundationMath";
import { FOUNDATION_COLORS, outlineOf } from "./foundation";
import type { GeometryContext } from "./index";

const IN = 0.0254, FT = 0.3048;

/** Colors of what accesses are made of. */
export const ACCESS_COLORS: Record<string, string> = {
  "treated-wood": "#8a7a57", steel: "#79828a", composite: "#6d675f", vinyl: "#e9e7e0",
  aluminum: "#aeb3b7", wood: "#a0703f", fiberglass: "#d8d1c2",
  pvc: "#f1f1ee", "cast-iron": "#3f3b38", hdpe: "#2c2c2c",
  "galvanized-steel": "#b9bec2", concrete: FOUNDATION_COLORS.concrete, stone: "#9a9286",
  frame: "#f2f1ec", unlisted: "#8b929a", hardware: "#3a3d40", seal: "#2f3133", grout: "#b8b5ad",
};
const mat = (name: string, color: string, roughness = 0.7, metalness = 0) => new THREE.MeshStandardMaterial({ name, color, roughness, metalness });

/** What a cut in a wall gives the builders: its size and where the wall and grade are, in the cut's coordinates. */
interface Cut { width: number; height: number; thickness: number; grade: number }

/**
 * The object drawn for an access: in the coordinates of its foundation's story group (like the foundation).
 * Null when its foundation or edge is gone.
 */
export function buildAccess(a: AccessElement, ctx: GeometryContext): THREE.Object3D | null {
  const f = getElement(ctx.doc, a.foundationId);
  if (!f || f.kind !== "foundation") return null;
  const base = getStory(ctx.doc, f.storyId)?.baseElevation ?? 0;
  const lv = foundationLevels(ctx.doc, f);
  const group = new THREE.Group();
  group.name = a.name ?? a.id;
  if ("slab" in a.host) {
    if (!a.point) return null;
    const top = (lv.slabTop ?? lv.top) - base, bottom = (lv.slabBottom ?? lv.top - f.slab.thickness) - base;
    const holder = new THREE.Group();
    holder.position.set(a.point.x, top, a.point.z);
    for (const mesh of slabAccess(a, top - bottom)) holder.add(mesh);
    group.add(holder);
    return group;
  }
  const edge = footprintEdges(f).find((e) => "edgeId" in a.host && e.id === a.host.edgeId);
  if (!edge) return null;
  const rect = accessRect(ctx.doc, a);
  const has = FOUNDATION_TYPES[f.foundationType].has;
  const wallBottom = lv.wallBottom ?? accessPlan(ctx.doc, a)?.bottom ?? lv.top;
  const left = rect?.left ?? a.distanceAlongEdge - a.width / 2, right = rect?.right ?? a.distanceAlongEdge + a.width / 2;
  const bottom = wallBottom + (rect?.bottom ?? a.sillHeight);
  const cut: Cut = {
    width: right - left, height: (rect ? rect.top - rect.bottom : a.height),
    thickness: has.wall ? f.wall.thickness : f.thickenedEdge.width,
    grade: lv.grade - bottom,
  };
  const holder = new THREE.Group();
  const inward = inwardNormal(outlineOf(f), edge.index);
  const out = new THREE.Vector3(-inward[0], 0, -inward[1]), up = new THREE.Vector3(0, 1, 0), x = new THREE.Vector3().crossVectors(up, out);
  const u = (left + right) / 2;
  holder.matrix.makeBasis(x, up, out).setPosition(edge.start.x + edge.dir.x * u, bottom - base, edge.start.z + edge.dir.z * u);
  holder.matrix.decompose(holder.position, holder.quaternion, holder.scale);
  for (const mesh of wallAccess(a, f, cut)) holder.add(mesh);
  group.add(holder);
  return group;
}

// ---------- in a wall ----------

function wallAccess(a: AccessElement, f: FoundationElement, cut: Cut): THREE.Object3D[] {
  switch (a.type) {
    case "crawlspace-access": return crawlspaceAccess(a, f, cut);
    case "basement-window": return basementWindow(a, f, cut);
    case "basement-door": return basementDoor(a, f, cut);
    case "utility-sleeve": return [sleeveInWall(a, cut)];
    default: return [lining("Unlisted Access", cut, 1 * IN, mat("Unlisted Access", ACCESS_COLORS.unlisted))];
  }
}

/** Boards lining the four sides of the cut, through the wall's thickness (a buck, a jamb, or the mark of an unlisted cut). */
function lining(name: string, cut: Cut, board: number, material: THREE.Material, z0 = -cut.thickness, z1 = 0): THREE.Mesh {
  const { width: w, height: h } = cut, s = new Solid();
  s.box(-w / 2, 0, z0, -w / 2 + board, h, z1).box(w / 2 - board, 0, z0, w / 2, h, z1);
  s.box(-w / 2 + board, 0, z0, w / 2 - board, board, z1).box(-w / 2 + board, h - board, z0, w / 2 - board, h, z1);
  return part(name, s, material);
}

function crawlspaceAccess(a: AccessElement, f: FoundationElement, cut: Cut): THREE.Object3D[] {
  const spec = a.crawlspaceAccess ?? { panel: "hinged-door", material: "treated-wood" };
  const color = ACCESS_COLORS[spec.material] ?? ACCESS_COLORS["treated-wood"];
  const panelLook = mat("Access Panel", color, 0.8), hardware = mat("Hardware", ACCESS_COLORS.hardware, 0.4, 0.4);
  const { width: w, height: h } = cut, buck = 1.5 * IN;
  const out: THREE.Object3D[] = [lining("Access Frame", cut, buck, mat("Access Frame", ACCESS_COLORS["treated-wood"], 0.85))];
  if (spec.panel === "hinged-door") {
    const gap = 0.125 * IN, s = new Solid();
    s.box(-w / 2 + buck + gap, buck + gap, -1.75 * IN, w / 2 - buck - gap, h - buck - gap, -0.25 * IN);
    out.push(part("Access Door", s, panelLook));
    const hw = new Solid();
    for (const y of [buck + h * 0.2, h - buck - h * 0.2]) hw.box(-w / 2 + buck - 0.5 * IN, y - 1.5 * IN, -0.25 * IN, -w / 2 + buck + 2.5 * IN, y + 1.5 * IN, 0);
    hw.box(w / 2 - buck - 2 * IN, h / 2 - 0.75 * IN, -0.25 * IN, w / 2 - buck - 1 * IN, h / 2 + 0.75 * IN, 0.75 * IN); // the latch
    out.push(part("Hinges and Latch", hw, hardware));
  } else {
    // A removable panel covers the cut from outside, lapping the wall 1 1/2 in all round; a well-and-hatch adds an areaway with a lid.
    const lap = 1.5 * IN, s = new Solid();
    s.box(-w / 2 - lap, -lap, 0, w / 2 + lap, h + lap, 0.75 * IN);
    out.push(part("Access Panel", s, panelLook));
    const hw = new Solid();
    hw.box(-3 * IN, h / 2 - 0.4 * IN, 0.75 * IN, 3 * IN, h / 2 + 0.4 * IN, 1.75 * IN);
    out.push(part("Handle", hw, hardware));
    if (spec.panel === "well-and-hatch") out.push(...well(a, f, cut, "composite", 3 * FT, cut.grade + 6 * IN, true));
  }
  return out;
}

function basementWindow(a: AccessElement, f: FoundationElement, cut: Cut): THREE.Object3D[] {
  const spec = a.basementWindow ?? { preset: "hopper", frame: "vinyl", well: "galvanized-steel", wellDepth: 3 * FT };
  const frameLook = mat("Window Frame", spec.frame === "vinyl" ? ACCESS_COLORS.frame : ACCESS_COLORS[spec.frame] ?? ACCESS_COLORS.frame, 0.5, spec.frame === "aluminum" ? 0.3 : 0);
  const { width: w, height: h } = cut, member = 2 * IN, z0 = -3.25 * IN, z1 = -0.25 * IN, gap = 0.25 * IN;
  const frame = new Solid();
  // The frame, set in the cut with a 1/4 in shim space, near the outside of the wall.
  const fx0 = -w / 2 + gap, fx1 = w / 2 - gap, fy0 = gap, fy1 = h - gap;
  frame.box(fx0, fy0, z0, fx0 + member, fy1, z1).box(fx1 - member, fy0, z0, fx1, fy1, z1);
  frame.box(fx0 + member, fy0, z0, fx1 - member, fy0 + member, z1).box(fx0 + member, fy1 - member, z0, fx1 - member, fy1, z1);
  const ix0 = fx0 + member, ix1 = fx1 - member, iy0 = fy0 + member, iy1 = fy1 - member;
  const glass: [number, number, number, number, number][] = []; // x0, x1, y0, y1, z
  const sash = 1.25 * IN;
  const sashRing = (x0: number, x1: number, y0: number, y1: number, za: number, zb: number) => {
    frame.box(x0, y0, za, x0 + sash, y1, zb).box(x1 - sash, y0, za, x1, y1, zb);
    frame.box(x0 + sash, y0, za, x1 - sash, y0 + sash, zb).box(x0 + sash, y1 - sash, za, x1 - sash, y1, zb);
    glass.push([x0 + sash, x1 - sash, y0 + sash, y1 - sash, (za + zb) / 2]);
  };
  const hw = new Solid();
  if (spec.preset === "fixed") glass.push([ix0, ix1, iy0, iy1, (z0 + z1) / 2]);
  else if (spec.preset === "slider") {
    const mid = (ix0 + ix1) / 2, lap = 0.75 * IN;
    sashRing(ix0, mid + lap, iy0, iy1, -2.25 * IN, -1.25 * IN);
    sashRing(mid - lap, ix1, iy0, iy1, -3.25 * IN, -2.25 * IN);
    hw.box(mid - lap - 0.75 * IN, (iy0 + iy1) / 2 - 1.5 * IN, -3.6 * IN, mid - lap, (iy0 + iy1) / 2 + 1.5 * IN, -3.25 * IN);
  } else {
    sashRing(ix0, ix1, iy0, iy1, -2.75 * IN, -1.25 * IN);
    if (spec.preset === "hopper") hw.box(-1.5 * IN, iy1 - sash - 1 * IN, -3.6 * IN, 1.5 * IN, iy1 - sash, -2.75 * IN); // latch at the top
    else hw.box(ix1 - sash - 3 * IN, iy0 + 0.5 * IN, -4 * IN, ix1 - sash - 0.5 * IN, iy0 + 1.5 * IN, -2.75 * IN); // casement crank, bottom right
  }
  const out: THREE.Object3D[] = [part("Window Frame", frame, frameLook)];
  if (!hw.empty) out.push(part("Window Hardware", hw, mat("Window Hardware", ACCESS_COLORS.hardware, 0.4, 0.3)));
  const panes = new Solid();
  for (const [x0, x1, y0, y1, z] of glass) panes.box(x0, y0, z - 0.125 * IN, x1, y1, z + 0.125 * IN);
  out.push(part("Glass", panes, glassMaterial("clear")));
  // The well: as deep below grade as the window says (by default to 6 in below the window's bottom); an egress
  // window's well reaches the IRC's 36 in out from the wall (R310.2.3.1), any other 24 in.
  if (spec.well !== "none" && f.basement.windowWells)
    out.push(...well(a, f, cut, spec.well, spec.preset === "egress-casement" ? 36 * IN : 24 * IN, spec.wellDepth > 0 ? spec.wellDepth : cut.grade + 6 * IN, false));
  return out;
}

/**
 * A window well (or a crawlspace access's areaway): a U outside the cut, `depth` deep below grade and 4 in
 * above it, `projection` out from the wall, on a 6 in bed of gravel - round for steel and composite wells,
 * square for concrete and stone. It is part "well:<accessId>", split at grade like the foundation's own parts.
 */
function well(a: AccessElement, f: FoundationElement, cut: Cut, kind: string, projection: number, depth: number, hatch: boolean): THREE.Object3D[] {
  const halfWidth = cut.width / 2 + 6 * IN, bottom = cut.grade - depth, top = cut.grade + 4 * IN;
  if (top - bottom < 2 * IN) return [];
  const thick = kind === "concrete" ? 6 * IN : kind === "stone" ? 8 * IN : kind === "composite" ? 1 * IN : 0.5 * IN;
  // The path of the well's wall in plan (x along the wall, z out of it).
  const path: Vec2[] = kind === "concrete" || kind === "stone"
    ? [[-halfWidth, 0], [-halfWidth, projection], [halfWidth, projection], [halfWidth, 0]]
    : Array.from({ length: 17 }, (_, k) => { const t = Math.PI - (Math.PI * k) / 16; return [Math.cos(t) * halfWidth, Math.sin(t) * projection] as Vec2; });
  const below = new Tris(), above = new Tris();
  for (let k = 0; k + 1 < path.length; k++) {
    const [p, q] = [path[k], path[k + 1]];
    const dx = q[0] - p[0], dz = q[1] - p[1], l = Math.hypot(dx, dz) || 1;
    // the wall piece outside the path, a little longer so the pieces overlap at the bends
    const ex = (dx / l) * thick / 2, ez = (dz / l) * thick / 2, nx = (dz / l) * thick, nz = (-dx / l) * thick;
    const outward = (p[0] + q[0]) * nx + (p[1] + q[1]) * nz > 0 ? 1 : -1;
    const poly: Vec2[] = [[p[0] - ex, p[1] - ez], [q[0] + ex, q[1] + ez], [q[0] + ex + outward * nx, q[1] + ez + outward * nz], [p[0] - ex + outward * nx, p[1] - ez + outward * nz]];
    for (const r of splitAtGrade(bottom, top, cut.grade)) prism(r.belowGrade ? below : above, poly, r.y0, r.y1);
  }
  const name = partLabel(f, "well:" + a.id);
  const wellLook = mat(name, ACCESS_COLORS[kind] ?? ACCESS_COLORS.composite, kind === "galvanized-steel" ? 0.45 : 0.85, kind === "galvanized-steel" ? 0.35 : 0);
  const meshes: THREE.Object3D[] = [];
  const tag = (mesh: THREE.Mesh, below: boolean) => {
    mesh.userData.part = "well:" + a.id;
    if (below) { mesh.userData.belowGrade = true; mesh.name += " (below grade)"; }
    meshes.push(mesh);
  };
  if (below.count) tag(part(name, below.build(), wellLook), true);
  if (above.count) tag(part(name, above.build(), wellLook), false);
  // The gravel bed: the well's floor, 6 in deep (drains the well).
  const floor = prism(new Tris(), [...path.map(([x, z]) => [x, z] as Vec2)], bottom - 6 * IN, bottom);
  if (floor.count) tag(part(name + " - gravel", floor.build(), mat("Gravel", FOUNDATION_COLORS.gravel, 1)), true);
  if (hatch) {
    const lid = prism(new Tris(), path.map(([x, z]) => [x * 1.04, z * 1.04] as Vec2), top, top + 1.5 * IN);
    if (lid.count) tag(part(name + " - hatch", lid.build(), mat("Hatch", ACCESS_COLORS.composite, 0.6)), false);
  }
  return meshes;
}

function basementDoor(a: AccessElement, f: FoundationElement, cut: Cut): THREE.Object3D[] {
  const spec = a.basementDoor ?? { style: "walkout-slab", material: "steel" };
  const { width: w, height: h, thickness: t } = cut, jamb = 1.5 * IN, gap = 0.125 * IN;
  const out: THREE.Object3D[] = [];
  const frame = new Solid();
  frame.box(-w / 2, 0, -t, -w / 2 + jamb, h, 0).box(w / 2 - jamb, 0, -t, w / 2, h, 0).box(-w / 2 + jamb, h - jamb, -t, w / 2 - jamb, h, 0);
  out.push(part("Door Frame", frame, mat("Door Frame", ACCESS_COLORS.frame, 0.55)));
  const leaf = new Solid();
  // The leaf swings in: it sits at the inside of the wall.
  leaf.box(-w / 2 + jamb + gap, 0.5 * IN, -t + 0.5 * IN, w / 2 - jamb - gap, h - jamb - gap, -t + 2.25 * IN);
  out.push(part("Door", leaf, mat("Door", ACCESS_COLORS[spec.material] ?? ACCESS_COLORS.steel, 0.55, spec.material === "steel" ? 0.25 : 0)));
  const hw = new Solid();
  for (const z of [-t + 0.5 * IN - 0.6 * IN, -t + 2.25 * IN + 0.6 * IN]) hw.ball(new THREE.Vector3(w / 2 - jamb - 2.75 * IN, 36 * IN, z), 1.1 * IN, 0.8);
  hw.box(-w / 2 + 0.25 * IN, 0, -t, w / 2 - 0.25 * IN, 0.5 * IN, 0); // threshold
  out.push(part("Door Hardware", hw, mat("Door Hardware", "#b4b8bc", 0.35, 0.4)));
  out.push(...doorOutside(spec.style, cut));
  return out;
}

/**
 * Outside a basement door: a landing slab (walkout), or an areaway - a landing, steps up to grade (7 3/4 in
 * risers, 10 in treads: IRC R311.7) between two retaining walls - under a sloped steel bulkhead for "bulkhead".
 */
function doorOutside(style: "walkout-slab" | "areaway-stair" | "bulkhead", cut: Cut): THREE.Object3D[] {
  const half = cut.width / 2 + 6 * IN, concreteLook = mat("Concrete", FOUNDATION_COLORS.concrete, 0.9);
  const rise = cut.grade;
  const below = new Tris(), above = new Tris();
  const block = (x0: number, x1: number, z0: number, z1: number, y0: number, y1: number) => {
    for (const r of splitAtGrade(y0, y1, cut.grade)) prism(r.belowGrade ? below : above, [[x0, z0], [x1, z0], [x1, z1], [x0, z1]], r.y0, r.y1);
  };
  const out: THREE.Object3D[] = [];
  const landing = 3 * FT;
  if (style === "walkout-slab" || rise <= 4 * IN) {
    block(-half - 6 * IN, half + 6 * IN, 0, 4 * FT, -4 * IN, 0);
  } else {
    const risers = Math.max(1, Math.ceil(rise / (7.75 * IN))), riser = rise / risers, tread = 10 * IN;
    const run = landing + (risers - 1) * tread;
    block(-half, half, 0, landing, -4 * IN, 0);
    for (let k = 1; k < risers; k++) block(-half, half, landing + (k - 1) * tread, landing + k * tread, -4 * IN, k * riser);
    const wall = 6 * IN;
    for (const side of [-1, 1]) {
      const x0 = side * half, x1 = side * (half + wall);
      block(Math.min(x0, x1), Math.max(x0, x1), 0, run, -12 * IN, rise + 4 * IN);
    }
    if (style === "bulkhead") out.push(bulkheadCover(half + wall, run, rise));
  }
  const name = style === "walkout-slab" ? "Landing" : "Areaway";
  if (below.count) { const m = part(name + " (below grade)", below.build(), concreteLook); m.userData.belowGrade = true; out.push(m); }
  if (above.count) out.push(part(name, above.build(), concreteLook));
  return out;
}

/** A sloped steel bulkhead over an areaway: two leaves from high at the wall down toward grade, with side cheeks. */
function bulkheadCover(half: number, run: number, rise: number): THREE.Mesh {
  const near = rise + 30 * IN, far = rise + 10 * IN, t = 0.25 * IN, s = new Solid();
  const slope = Math.atan2(near - far, run), length = Math.hypot(run, near - far);
  for (const side of [-1, 1]) {
    const m = new THREE.Matrix4().makeRotationX(slope);
    m.setPosition(side * half / 2, (near + far) / 2, run / 2);
    s.add(new THREE.BoxGeometry(half - 0.25 * IN, t, length), m);
  }
  const cheeks = new Tris();
  for (const side of [-1, 1]) {
    const x0 = side * half, x1 = side * (half - 2 * IN);
    const face = (x: number): [number, number, number][] => [[x, rise, 0], [x, rise, run], [x, far, run], [x, near, 0]];
    cheeks.polygon(face(x0), [side, 0, 0]).polygon(face(x1), [-side, 0, 0]);
    const a = face(x0), b = face(x1);
    const center = [...a, ...b].reduce((c, p) => [c[0] + p[0] / 8, c[1] + p[1] / 8, c[2] + p[2] / 8], [0, 0, 0]);
    for (let k = 0; k < 4; k++) {
      const j = (k + 1) % 4, q = [a[k], a[j], b[j], b[k]];
      const mid = q.reduce((c, p) => [c[0] + p[0] / 4, c[1] + p[1] / 4, c[2] + p[2] / 4], [0, 0, 0]);
      cheeks.quad(q[0], q[1], q[2], q[3], [mid[0] - center[0], mid[1] - center[1], mid[2] - center[2]]);
    }
  }
  s.add(cheeks.build());
  return part("Bulkhead", s, mat("Bulkhead", "#5d6a61", 0.5, 0.3));
}

/** Pipe material colors and the pipe's diameter (the spec's, else fitted in the cut). */
function sleeveSpec(a: AccessElement, fit: number): { diameter: number; look: THREE.Material } {
  const spec = a.utilitySleeve ?? { purpose: "water", material: "pvc", diameter: 4 * IN };
  const diameter = spec.diameter > 0 ? Math.min(spec.diameter, fit) : fit * 0.75;
  const metal = spec.material === "steel" || spec.material === "cast-iron";
  return { diameter, look: mat("Sleeve", ACCESS_COLORS[spec.material] ?? ACCESS_COLORS.pvc, metal ? 0.5 : 0.6, metal ? 0.3 : 0) };
}

/** A pipe (hollow: a sleeve is open through its length) of outer radius r along +Y from y0 to y1. */
function pipe(r: number, y0: number, y1: number): THREE.BufferGeometry {
  const wall = Math.max(0.125 * IN, Math.min(r * 0.12, 0.5 * IN));
  return prism(new Tris(), circlePolygon([0, 0], r, 24), y0, y1, [circlePolygon([0, 0], r - wall, 24)]).build();
}

/** A sleeve through a wall: the pipe, grouted in the cut, with a seal at the outer face. */
function sleeveInWall(a: AccessElement, cut: Cut): THREE.Object3D {
  const { width: w, height: h, thickness: t } = cut;
  const { diameter, look } = sleeveSpec(a, Math.min(w, h));
  const r = diameter / 2, group = new THREE.Group();
  group.name = "Utility Sleeve";
  // the pipe along the wall's thickness (+Y turned onto +Z), 2 in past the inside and 3 in past the outside
  const sleeve = pipe(r, -t - 2 * IN, 3 * IN).applyMatrix4(new THREE.Matrix4().makeRotationX(Math.PI / 2).premultiply(new THREE.Matrix4().makeTranslation(0, h / 2, 0)));
  group.add(part("Sleeve", sleeve, look));
  const seal = new Solid();
  seal.rod(new THREE.Vector3(0, h / 2, -0.25 * IN), new THREE.Vector3(0, h / 2, 0.75 * IN), r + 0.75 * IN, 20);
  group.add(part("Seal", seal, mat("Seal", ACCESS_COLORS.seal, 0.8)));
  // the rest of the cut, grouted round the pipe
  const grout = new THREE.Shape([new THREE.Vector2(-w / 2, 0), new THREE.Vector2(w / 2, 0), new THREE.Vector2(w / 2, h), new THREE.Vector2(-w / 2, h)]);
  grout.holes.push(new THREE.Path(circlePolygon([0, h / 2], r + 0.01 * IN, 20).map(([x, y]) => new THREE.Vector2(x, y))));
  const fill = new THREE.ExtrudeGeometry(grout, { depth: t - 0.02 * IN, bevelEnabled: false });
  fill.translate(0, 0, -t + 0.01 * IN);
  group.add(part("Grout", new Solid().add(fill), mat("Grout", ACCESS_COLORS.grout, 0.95)));
  return group;
}

// ---------- through the slab ----------

/** Meshes for a slab access, with y = 0 at the slab's top and the slab \`thickness\` deep. */
function slabAccess(a: AccessElement, thickness: number): THREE.Object3D[] {
  const w = a.width > 0 ? a.width : 4 * IN;
  if (a.type !== "utility-sleeve") {
    const s = new Solid(), b = 1 * IN;
    s.box(-w / 2, -thickness, -w / 2, -w / 2 + b, 0, w / 2).box(w / 2 - b, -thickness, -w / 2, w / 2, 0, w / 2);
    s.box(-w / 2 + b, -thickness, -w / 2, w / 2 - b, 0, -w / 2 + b).box(-w / 2 + b, -thickness, w / 2 - b, w / 2 - b, 0, w / 2);
    return [part("Unlisted Access", s, mat("Unlisted Access", ACCESS_COLORS.unlisted))];
  }
  const { diameter, look } = sleeveSpec(a, w);
  const r = diameter / 2;
  const out: THREE.Object3D[] = [part("Sleeve", pipe(r, -thickness - 4 * IN, 3 * IN), look)];
  if (w / 2 - r > 0.05 * IN) {
    const grout = prism(new Tris(), circlePolygon([0, 0], w / 2, 20), -thickness, -0.01 * IN, [circlePolygon([0, 0], r + 0.01 * IN, 20)]);
    out.push(part("Grout", grout.build(), mat("Grout", ACCESS_COLORS.grout, 0.95)));
  }
  const seal = new Solid();
  seal.rod(new THREE.Vector3(0, -0.5 * IN, 0), new THREE.Vector3(0, 0.25 * IN, 0), r + 0.5 * IN, 20);
  out.push(part("Seal", seal, mat("Seal", ACCESS_COLORS.seal, 0.8)));
  return out;
}

