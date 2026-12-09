// Wall geometry: pure math first (no three.js), then the mesh.
//
// WALL-LOCAL coordinates, used by everything hosted on a wall (openings, trim, fixtures, framing):
// the origin is at the wall's start, on the centerline of the wall's body (the drawn line shifted by the
// wall's alignment), at the wall's bottom; X runs along the wall toward its end, Y up, Z across the wall
// (+Z is the wall's right side looking from start to end, -Z its left side). wallLocalGroup() gives a group
// with that transform.
import * as THREE from "three";
import type { BuildingDocument, OpeningElement, PlanPoint, Point3, WallElement, WallFaceRole, WallLayer } from "../document/types";
import { faceLook, faceOnSide, materialLook, surfaceMaterial } from "./appearance";
import { getElement, getStory } from "../document/document";
import { wallAxis, wallLayers } from "../document/assemblies";
import { faceSign, openingsOn } from "../document/host";
import { isThrough, roughRect } from "../document/openings";
import type { Vec2 } from "./meshKit";
import { revealGrooves } from "./trim";

export interface WallFrame {
  /** The wall's start point. */
  origin: PlanPoint;
  /** Unit vector from start to end. */
  dir: PlanPoint;
  /** Unit vector across the wall, toward its LEFT side (looking from start to end, seen from above). Wall-local +Z is the opposite way. */
  normal: PlanPoint;
  length: number;
  /** Rotation about +Y (radians) that turns the +X axis onto the wall's direction. */
  angleY: number;
}

/** The frame of a wall's drawn line. (The wall's body may sit beside the line: see wallAxis and wallLocalGroup.) */
export function wallFrame(wall: Pick<WallElement, "start" | "end">): WallFrame {
  const dx = wall.end.x - wall.start.x;
  const dz = wall.end.z - wall.start.z;
  const length = Math.hypot(dx, dz);
  const dir = length > 0 ? { x: dx / length, z: dz / length } : { x: 1, z: 0 };
  return { origin: { ...wall.start }, dir, normal: { x: dir.z, z: -dir.x }, length, angleY: Math.atan2(-dir.z, dir.x) };
}

/** The centerline of the wall's body. A wall without an alignment (a tool's preview) is taken as drawn on its centerline. */
function bodyAxis(wall: WallElement): { start: PlanPoint; end: PlanPoint } {
  return wall.alignment && wall.alignment !== "centerline" ? wallAxis(wall) : { start: wall.start, end: wall.end };
}

/**
 * A world point given as a distance along the wall's body, a height above the story base and an offset
 * across the wall (positive toward wall-local +Z, the right side).
 */
export function pointOnWall(wall: WallElement, baseElevation: number, distance: number, height = 0, across = 0): Point3 {
  const f = wallFrame(bodyAxis(wall));
  return {
    x: f.origin.x + f.dir.x * distance - f.normal.x * across,
    y: baseElevation + height,
    z: f.origin.z + f.dir.z * distance - f.normal.z * across,
  };
}

/**
 * Where an opening sits in the world (the center of its rough opening). It is worked out from the parent
 * wall every time, which is why moving or rotating the wall carries its openings along.
 */
export function openingPlacement(doc: BuildingDocument, opening: OpeningElement): { center: Point3; angleY: number; depth: number } | null {
  const wall = getElement(doc, opening.wallId);
  if (!wall || wall.kind !== "wall") return null;
  const story = getStory(doc, wall.storyId);
  if (!story) return null;
  return {
    center: pointOnWall(wall, story.baseElevation + (wall.baseOffset ?? 0), opening.distanceAlongWall, opening.sillHeight + opening.height / 2),
    angleY: wallFrame(wall).angleY,
    depth: wall.thickness,
  };
}

/**
 * A group carrying a wall's WALL-LOCAL transform, in the coordinates of the wall's story group: whatever is
 * put in it is placed along the wall (X), above its bottom (Y) and across it (Z, + = right side).
 */
export function wallLocalGroup(wall: WallElement): THREE.Group {
  const axis = bodyAxis(wall);
  const group = new THREE.Group();
  group.position.set(axis.start.x, wall.baseOffset ?? 0, axis.start.z);
  group.rotation.y = wallFrame(axis).angleY;
  return group;
}

// ---------- the shape of an opening's hole ----------

/** How many straight pieces an arched or segmental head is drawn with. */
const ARCH_SEGMENTS = { arched: 24, segmental: 14 };

/** The hole an opening cuts, in wall-local X / Y: its rough rectangle, with the head curved if the treatment says so. */
export interface OpeningShape {
  left: number; right: number; bottom: number;
  /** The highest point of the hole (the crown of an arch). */
  top: number;
  /** Where the head's curve starts; equal to `top` for a square head. */
  springY: number;
  /** Height of the hole's top edge at a distance along the wall. */
  topAt(x: number): number;
  /** The X positions (left to right, both ends included) between which the head is straight. */
  headXs: number[];
}

/**
 * The hole's shape. An arched head is a half circle (flattened to a half ellipse when the opening is too
 * low for one); a segmental head is a shallow arc rising about a sixth of the width. Either way the crown is
 * at the top of the rough opening, so the whole hole stays inside the rectangle the framing leaves free.
 */
export function openingShape(opening: OpeningElement): OpeningShape {
  const { left, right, bottom, top } = roughRect(opening);
  const width = right - left, height = top - bottom, center = (left + right) / 2;
  const head = opening.treatment?.head ?? "square";
  if (head === "square" || width <= 0 || height <= 0) return { left, right, bottom, top, springY: top, topAt: () => top, headXs: [left, right] };
  if (head === "arched") {
    const rise = Math.min(width / 2, height * 0.6);
    const springY = top - rise, n = ARCH_SEGMENTS.arched;
    return {
      left, right, bottom, top, springY,
      topAt: (x) => springY + rise * Math.sqrt(Math.max(0, 1 - ((x - center) / (width / 2)) ** 2)),
      // evenly spaced round the curve, so the steep ends are as smooth as the crown
      headXs: Array.from({ length: n + 1 }, (_, i) => (i === 0 ? left : i === n ? right : center - (width / 2) * Math.cos((Math.PI * i) / n))),
    };
  }
  const rise = Math.min(width / 6, height * 0.3);
  const springY = top - rise, radius = (width * width / 4 + rise * rise) / (2 * rise), n = ARCH_SEGMENTS.segmental;
  return {
    left, right, bottom, top, springY,
    topAt: (x) => springY + Math.sqrt(Math.max(0, radius * radius - (x - center) ** 2)) - (radius - rise),
    headXs: Array.from({ length: n + 1 }, (_, i) => (i === 0 ? left : i === n ? right : left + (width * i) / n)),
  };
}

/** The hole's outline as a closed polygon in wall-local X / Y, counterclockwise from its bottom-left corner. */
export function openingOutline(opening: OpeningElement): Vec2[] {
  const s = openingShape(opening);
  const outline: Vec2[] = [[s.left, s.bottom], [s.right, s.bottom]];
  for (let i = s.headXs.length - 1; i >= 0; i--) outline.push([s.headXs[i], s.topAt(s.headXs[i])]);
  return outline;
}

/** The hole's edge without its bottom: up the left side, over the head, down the right side (for casing and jambs). */
export function openingHeadPath(opening: OpeningElement, grow = 0): Vec2[] {
  const s = openingShape(opening);
  if (s.springY >= s.top - 1e-9) return [[s.left - grow, s.bottom], [s.left - grow, s.top + grow], [s.right + grow, s.top + grow], [s.right + grow, s.bottom]];
  // Grown arches keep their shape by scaling about the center of the spring line.
  const cx = (s.left + s.right) / 2, half = (s.right - s.left) / 2, rise = s.top - s.springY;
  const kx = (half + grow) / half, ky = (rise + grow) / rise;
  const path: Vec2[] = [[s.left - grow, s.bottom]];
  for (const x of s.headXs) path.push([cx + (x - cx) * kx, s.springY + (s.topAt(x) - s.springY) * ky]);
  path.push([s.right + grow, s.bottom]);
  return path;
}

// ---------- cutting a face into pieces ----------

const EPS = 1e-6;

interface Hole { shape: OpeningShape; opening: OpeningElement }

/**
 * The part of a wall face (0..length by 0..height) that is left around its holes, as convex polygons
 * (counterclockwise). The face is cut into upright strips at every hole edge and arch point; in each strip
 * the solid parts are the gaps below, between and above the holes.
 */
export function facePieces(length: number, height: number, holes: OpeningShape[]): Vec2[][] {
  const clampX = (x: number) => Math.min(length, Math.max(0, x));
  const clampY = (y: number) => Math.min(height, Math.max(0, y));
  const xs = [0, length];
  for (const h of holes) for (const x of h.headXs) xs.push(clampX(x));
  xs.sort((a, b) => a - b);
  const pieces: Vec2[][] = [];
  for (let i = 0; i + 1 < xs.length; i++) {
    const xa = xs[i], xb = xs[i + 1];
    if (xb - xa < EPS) continue;
    const mid = (xa + xb) / 2;
    const inStrip = holes.filter((h) => h.left < mid && mid < h.right).sort((p, q) => p.bottom - q.bottom);
    let ya = 0, yb = 0; // the top of what has been passed so far, at each side of the strip
    const emit = (topA: number, topB: number) => {
      if (topA - ya > EPS || topB - yb > EPS) pieces.push([[xa, ya], [xb, yb], [xb, Math.max(yb, topB)], [xa, Math.max(ya, topA)]]);
    };
    for (const h of inStrip) {
      const bottom = clampY(h.bottom);
      emit(bottom, bottom);
      ya = Math.max(ya, clampY(h.topAt(xa)));
      yb = Math.max(yb, clampY(h.topAt(xb)));
    }
    emit(height, height);
  }
  return pieces;
}

/** Cut a convex polygon to the band y0 <= y <= y1. */
export function clipToBand(polygon: Vec2[], y0: number, y1: number): Vec2[] {
  const cut = (points: Vec2[], keep: (y: number) => boolean, at: number): Vec2[] => {
    const out: Vec2[] = [];
    for (let i = 0; i < points.length; i++) {
      const p = points[i], q = points[(i + 1) % points.length];
      const pin = keep(p[1]), qin = keep(q[1]);
      if (pin) out.push(p);
      if (pin !== qin) { const t = (at - p[1]) / (q[1] - p[1]); out.push([p[0] + (q[0] - p[0]) * t, at]); }
    }
    return out;
  };
  return cut(cut(polygon, (y) => y >= y0, y0), (y) => y <= y1, y1);
}

const area = (p: Vec2[]): number => {
  let a = 0;
  for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1]; }
  return a / 2;
};

/**
 * The bands of a face from its bottom up: which finish region (by index in `regions`) owns each stretch
 * of height, or -1 for the face's own finish. Regions are drawn over the face in list order, so where two
 * overlap the later one shows.
 */
export function faceBands(height: number, regions: { from: number; to: number }[]): { from: number; to: number; region: number }[] {
  const cuts = [0, height];
  for (const r of regions) for (const y of [r.from, r.to]) if (y > 0 && y < height) cuts.push(y);
  cuts.sort((a, b) => a - b);
  const bands: { from: number; to: number; region: number }[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const from = cuts[i], to = cuts[i + 1];
    if (to - from < EPS) continue;
    const mid = (from + to) / 2;
    let region = -1;
    regions.forEach((r, k) => { if (r.from < mid && mid < r.to) region = k; });
    const last = bands[bands.length - 1];
    if (last && last.region === region) last.to = to;
    else bands.push({ from, to, region });
  }
  return bands;
}

// ---------- the mesh ----------

/**
 * The wall as a plain box, in the coordinates of its story group (y = 0 is the story's base) - the Wall
 * Tool's preview. Local axes: X = along the wall, Y = up, Z = across the wall (local -Z is the wall's left
 * side, local +Z its right side, looking from start to end); the origin is the center of the wall's body.
 * With an array of materials, they go on the box's faces in three.js order: +X end, -X end, top, bottom,
 * right side (+Z), left side (-Z).
 */
export function buildWallMesh(wall: WallElement, material: THREE.Material | THREE.Material[]): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(wallFrame(wall).length, wall.height, wall.thickness), material);
  placeWallMesh(mesh, wall);
  return mesh;
}

function placeWallMesh(mesh: THREE.Mesh, wall: WallElement): void {
  const axis = bodyAxis(wall);
  mesh.position.set((axis.start.x + axis.end.x) / 2, (wall.baseOffset ?? 0) + wall.height / 2, (axis.start.z + axis.end.z) / 2);
  mesh.rotation.y = wallFrame(axis).angleY;
  mesh.userData.dimensionLabels = { x: "Length", y: "Height", z: "Thickness" };
}

/** Height of the cap board on top of a short wall, and how far it overhangs each side. */
const CAP = { height: 0.025, overhang: 0.02, color: "#b98a5a" };

/**
 * Material slots of the finished wall's mesh. Slots from FIRST_EXTRA on are the linings of its holes, its
 * finish regions and the layers of its assembly (which is what the top and the ends are drawn with, so
 * slots 0 - 2 are only there to keep the box order).
 */
export const WALL_MATERIAL = { endPlus: 0, endMinus: 1, top: 2, bottom: 3, right: 4, left: 5, FIRST_EXTRA: 6 } as const;

/** Triangles sorted by material slot, in the wall mesh's own (centered) coordinates. */
class WallSurfaces {
  private buckets = new Map<number, { p: number[]; n: number[]; uv: number[] }>();
  constructor(private length: number, private height: number) {}

  /** A flat polygon given in wall-local coordinates (origin at the wall's start and bottom), wound counterclockwise seen from its front. */
  polygon(slot: number, points: THREE.Vector3[], normal: THREE.Vector3, uvs: Vec2[]) {
    let b = this.buckets.get(slot);
    if (!b) this.buckets.set(slot, (b = { p: [], n: [], uv: [] }));
    for (let i = 1; i + 1 < points.length; i++) {
      for (const k of [0, i, i + 1]) {
        b.p.push(points[k].x - this.length / 2, points[k].y - this.height / 2, points[k].z);
        b.n.push(normal.x, normal.y, normal.z);
        b.uv.push(uvs[k][0], uvs[k][1]);
      }
    }
  }

  geometry(): THREE.BufferGeometry {
    const p: number[] = [], n: number[] = [], uv: number[] = [];
    const g = new THREE.BufferGeometry();
    for (const slot of [...this.buckets.keys()].sort((a, b) => a - b)) {
      const b = this.buckets.get(slot)!;
      g.addGroup(p.length / 3, b.p.length / 3, slot);
      p.push(...b.p); n.push(...b.n); uv.push(...b.uv);
    }
    g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(n, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    return g;
  }
}

/**
 * What the cut edge of each kind of layer is tinted, where the assembly shows on the wall's top and ends.
 * The core is not listed: it shows the wall's own core material (studs, concrete, block).
 */
export const LAYER_TINTS: Record<Exclude<WallLayer["role"], "core">, string> = {
  "finish": "#e6e1d5",
  "sheathing": "#c39a5f",
  "membrane": "#3d4853",
  "insulation": "#efb3c2",
  "air-gap": "#9fb2c4",
};

/** A layer of the wall's assembly as a slab across the wall: wall-local Z from z0 to z1 (z0 < z1). */
export interface LayerSlab { index: number; role: WallLayer["role"]; name: string; z0: number; z1: number }

/**
 * Where each layer of the wall's assembly lies across the wall. Layers are listed from the exterior face
 * inward, so the first one starts at the exterior face's Z. Should the layers not add up to the wall's
 * thickness (a preview wall), they are stretched to fill it, so the strips always cover the whole top.
 */
export function layerSlabs(wall: WallElement): LayerSlab[] {
  const layers = wallLayers(wall);
  const total = layers.reduce((sum, l) => sum + l.thickness, 0);
  if (!(total > 0) || !(wall.thickness > 0)) return [];
  const scale = wall.thickness / total, exterior = faceSign(wall, "exterior"), half = wall.thickness / 2;
  let depth = 0;
  return layers.map((layer, index) => {
    const a = exterior * (half - depth * scale), b = exterior * (half - (depth + layer.thickness) * scale);
    depth += layer.thickness;
    return { index, role: layer.role, name: layer.name, z0: Math.min(a, b), z1: Math.max(a, b) };
  });
}

/** The stretches of 0..length that are not covered by any of the given intervals. */
function gaps(length: number, covered: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  let at = 0;
  for (const [from, to] of [...covered].sort((a, b) => a[0] - b[0])) {
    if (from - at > EPS) out.push([at, Math.min(from, length)]);
    at = Math.max(at, to);
  }
  if (length - at > EPS) out.push([at, length]);
  return out;
}

/** What lines the cut edges of a through-opening: the key says which material to make (one per kind per wall). */
function liningKind(opening: OpeningElement): "core" | "finish" | "wood" {
  // An untrimmed passage is, by definition, the wall finish turning the corner into the hole.
  if (opening.type === "passage") return "finish";
  const lining = opening.treatment?.lining ?? "none";
  return lining === "wood-jamb" ? "wood" : lining === "none" ? "core" : "finish";
}

/**
 * The finished wall as ONE mesh built from real surfaces: both faces with a hole for every through-opening
 * (and, on its own face only, for a niche), the cut surfaces of each through-opening (jambs, head, sill),
 * the top, the bottom and the two ends. Each side shows its face (material or cladding, color, pattern at
 * real size, turned by the face's texture angle); finish regions are bands of the face with their own
 * material; a reveal (trim) is a real groove: the face is cut away over it, and the trim draws the groove's
 * inside. The top and the ends show the ASSEMBLY: one strip per layer across the thickness, tinted by
 * the layer's role (LAYER_TINTS; the core shows the core material), so the build-up can be seen and a layer
 * clicked. The bottom shows the core. A short wall gets a cap board on top.
 *
 * Materials: slots 0-5 are as on a box (+X end, -X end, top, bottom, right side, left side); further slots
 * are the opening linings, the finish regions and the layers (their material.userData says which).
 * Which PART of the wall each slot belongs to ("face:interior", "layer:2", ...) is kept beside the mesh:
 * see wallPartAt and wallPartGeometry.
 */
export function buildFinishedWall(wall: WallElement, doc: BuildingDocument, core: THREE.Material): THREE.Mesh {
  const length = wallFrame(wall).length, height = wall.height, half = wall.thickness / 2;
  const holes: Hole[] = openingsOn(doc, wall.id).map((opening) => ({ opening, shape: openingShape(opening) }))
    .filter((h) => h.shape.right > h.shape.left && h.shape.top > h.shape.bottom);
  const through = holes.filter((h) => isThrough(h.opening));
  const surfaces = new WallSurfaces(length, height);
  const materials: THREE.Material[] = [core, core, core, core, core, core]; // slots 4 and 5 are filled in below
  /** The part of the wall each material slot draws (null: not a part - the bottom, the cut surfaces of an opening). */
  const slotParts: (string | null)[] = [null, null, null, null, null, null];
  const addSlot = (material: THREE.Material, part: string | null): number => {
    materials.push(material);
    slotParts.push(part);
    return materials.length - 1;
  };
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

  // The two faces. UVs are in meters from the bottom corner that is on the viewer's left, so patterns come
  // out at real size and a texture angle means the same thing on both sides.
  for (const side of ["right", "left"] as const) {
    const sign = side === "right" ? 1 : -1;
    const { role, face } = faceOnSide(wall, side);
    const look = faceLook(doc, face);
    const slot = side === "right" ? WALL_MATERIAL.right : WALL_MATERIAL.left;
    const faceMaterial = surfaceMaterial(look.pattern, look.color, 1, 1, face.textureScale, face.textureAngle ?? 90, `${look.name} (${role})`);
    faceMaterial.userData.face = role;
    materials[slot] = faceMaterial;
    slotParts[slot] = `face:${role}`;
    const regions = (face.regions ?? []).filter((r) => r.to > r.from);
    const regionSlots = regions.map((region) => {
      const rl = materialLook(doc, region.materialId, region.color);
      const m = surfaceMaterial(rl.pattern, rl.color, 1, 1, face.textureScale, face.textureAngle ?? 90, `${region.name || rl.name} (${role})`);
      m.userData.face = role;
      m.userData.regionId = region.id;
      return addSlot(m, `face:${role}`); // a finish region is part of its face
    });
    const bands = faceBands(height, regions);
    const cut = holes.filter((h) => isThrough(h.opening) || faceSign(wall, nicheFace(h.opening)) === sign).map((h) => h.shape);
    // A reveal is cut out of the face like a hole; its trim lines the groove (buildTrim).
    for (const g of revealGrooves(doc, wall, role)) cut.push(rectShape(g.x0, g.x1, g.y0, g.y1));
    const normal = v(0, 0, sign);
    for (const piece of facePieces(length, height, cut)) {
      for (const band of bands) {
        const clipped = bands.length === 1 ? piece : clipToBand(piece, band.from, band.to);
        if (clipped.length < 3 || area(clipped) < EPS * EPS) continue;
        const ordered = sign > 0 ? clipped : [...clipped].reverse();
        surfaces.polygon(band.region < 0 ? slot : regionSlots[band.region],
          ordered.map(([x, y]) => v(x, y, sign * half)), normal,
          ordered.map(([x, y]) => [sign > 0 ? x : length - x, y]));
      }
    }
  }

  // The cut surfaces of each through-opening: what you see of the wall's thickness inside the hole.
  const liningSlots = new Map<string, number>();
  const liningSlot = (kind: "core" | "finish" | "wood"): number => {
    let slot = liningSlots.get(kind);
    if (slot === undefined) {
      const interior = faceLook(doc, wall.faces.interior);
      const material = kind === "core" ? core
        : kind === "wood" ? surfaceMaterial("wood", "#c8a06e", 1, 1, 1, 0, "Wood Jamb Lining")
        : new THREE.MeshStandardMaterial({ color: interior.color, roughness: 0.9, name: "Opening Return" });
      if (material !== core) material.userData.lining = kind; // (the core material is shared with other walls)
      liningSlots.set(kind, (slot = addSlot(material, null)));
    }
    return slot;
  };
  for (const hole of through) {
    const outline = openingOutline(hole.opening).map(([x, y]): Vec2 => [Math.min(length, Math.max(0, x)), Math.min(height, Math.max(0, y))]);
    const slot = liningSlot(liningKind(hole.opening));
    let run = 0;
    for (let i = 0; i < outline.length; i++) {
      const a = outline[i], b = outline[(i + 1) % outline.length];
      const dx = b[0] - a[0], dy = b[1] - a[1], step = Math.hypot(dx, dy);
      if (step < EPS) continue;
      // An edge lying on the wall's own boundary (a door's bottom, a hole reaching an end) has no surface.
      const onEdge = (k: 0 | 1, at: number) => Math.abs(a[k] - at) < EPS && Math.abs(b[k] - at) < EPS;
      if (!(onEdge(1, 0) || onEdge(1, height) || onEdge(0, 0) || onEdge(0, length))) {
        surfaces.polygon(slot, [v(a[0], a[1], -half), v(a[0], a[1], half), v(b[0], b[1], half), v(b[0], b[1], -half)],
          v(-dy / step, dx / step, 0), [[0, run], [2 * half, run], [2 * half, run + step], [0, run + step]]);
      }
      run += step;
    }
  }

  // Ends and top: the assembly, one strip per layer across the thickness. The top and bottom are left
  // open where a hole reaches them (under a door).
  const reaching = (edge: "top" | "bottom"): [number, number][] => through
    .filter((h) => (edge === "top" ? h.shape.springY >= height - EPS : h.shape.bottom <= EPS))
    .map((h) => [Math.max(0, h.shape.left), Math.min(length, h.shape.right)]);
  const topGaps = gaps(length, reaching("top"));
  const tints = new Map<string, THREE.Material>(); // one material per role per wall, used in as many slots as there are layers of that role
  for (const slab of layerSlabs(wall)) {
    if (slab.z1 - slab.z0 < EPS) continue;
    let material: THREE.Material = core;
    if (slab.role !== "core") {
      material = tints.get(slab.role) ?? new THREE.MeshStandardMaterial({ color: LAYER_TINTS[slab.role], roughness: 0.9, name: `Layer (${slab.role})` });
      tints.set(slab.role, material);
    }
    const slot = addSlot(material, `layer:${slab.index}`);
    const { z0, z1 } = slab;
    surfaces.polygon(slot, [v(length, 0, z1), v(length, 0, z0), v(length, height, z0), v(length, height, z1)], v(1, 0, 0), [[0, 0], [1, 0], [1, 1], [0, 1]]);
    surfaces.polygon(slot, [v(0, 0, z0), v(0, 0, z1), v(0, height, z1), v(0, height, z0)], v(-1, 0, 0), [[0, 0], [1, 0], [1, 1], [0, 1]]);
    for (const [from, to] of topGaps)
      surfaces.polygon(slot, [v(from, height, z1), v(to, height, z1), v(to, height, z0), v(from, height, z0)], v(0, 1, 0), [[0, 1], [1, 1], [1, 0], [0, 0]]);
  }
  for (const [from, to] of gaps(length, reaching("bottom")))
    surfaces.polygon(WALL_MATERIAL.bottom, [v(from, 0, -half), v(to, 0, -half), v(to, 0, half), v(from, 0, half)], v(0, -1, 0), [[0, 1], [1, 1], [1, 0], [0, 0]]);

  const mesh = new THREE.Mesh(surfaces.geometry(), materials);
  placeWallMesh(mesh, wall);
  parts.set(mesh, { slots: slotParts, geometries: new Map() });
  outlines.set(mesh, outlineGeometry(wallOutlineSegments(length, height, wall.thickness, holes.map((h) => ({
    outline: openingOutline(h.opening), shape: h.shape,
    side: isThrough(h.opening) ? 0 : faceSign(wall, nicheFace(h.opening)),
  }))), length, height));
  if (wall.wallType === "short") {
    const cap = new THREE.Mesh(
      new THREE.BoxGeometry(length, CAP.height, wall.thickness + 2 * CAP.overhang),
      new THREE.MeshStandardMaterial({ color: CAP.color, name: "Cap board" }),
    );
    cap.name = `${wall.id}-cap`;
    cap.position.y = height / 2 + CAP.height / 2;
    cap.userData.layer = "finish";
    mesh.add(cap);
  }
  return mesh;
}

// ---------- the wall's outline ----------

/** A hole as the outline needs it: its polygon, its shape, and the face it is cut into (0 = right through, +1 / -1 = a niche on the +Z / -Z face). */
export interface OutlineHole { outline: Vec2[]; shape: Pick<OpeningShape, "left" | "right" | "bottom" | "springY" | "top">; side: 0 | 1 | -1 }

/** A line segment in wall-local coordinates: x1, y1, z1, x2, y2, z2. */
export type Segment3 = [number, number, number, number, number, number];

/**
 * The wall's real edges as line segments in wall-local coordinates: the 12 edges of its body (the long top
 * and bottom edges are left out where a through-opening reaches them, e.g. under a door), the outline of
 * every through-opening on both faces with a depth edge at each of its four corners, and the outline of a
 * niche on the face it is cut into. This is what the selection highlight draws - the mesh itself is made of
 * many flat pieces per face, and the seams between them are not edges of the wall.
 */
export function wallOutlineSegments(length: number, height: number, thickness: number, holes: OutlineHole[]): Segment3[] {
  const half = thickness / 2, out: Segment3[] = [];
  const through = holes.filter((h) => h.side === 0);
  const reaching = (edge: "top" | "bottom"): [number, number][] => through
    .filter((h) => (edge === "top" ? h.shape.springY >= height - EPS : h.shape.bottom <= EPS))
    .map((h) => [Math.max(0, h.shape.left), Math.min(length, h.shape.right)]);
  for (const z of [half, -half]) {
    for (const [from, to] of gaps(length, reaching("bottom"))) out.push([from, 0, z, to, 0, z]);
    for (const [from, to] of gaps(length, reaching("top"))) out.push([from, height, z, to, height, z]);
    for (const x of [0, length]) out.push([x, 0, z, x, height, z]);
  }
  for (const x of [0, length]) for (const y of [0, height]) out.push([x, y, -half, x, y, half]);

  const clampX = (x: number) => Math.min(length, Math.max(0, x)), clampY = (y: number) => Math.min(height, Math.max(0, y));
  for (const hole of holes) {
    const outline = hole.outline.map(([x, y]): Vec2 => [clampX(x), clampY(y)]);
    const zs = hole.side === 0 ? [half, -half] : [hole.side * half];
    for (let i = 0; i < outline.length; i++) {
      const a = outline[i], b = outline[(i + 1) % outline.length];
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < EPS) continue;
      // A through-opening's edge lying on the wall's own boundary is open (the gap left above); a niche never opens the boundary.
      const onEdge = (k: 0 | 1, at: number) => Math.abs(a[k] - at) < EPS && Math.abs(b[k] - at) < EPS;
      if (hole.side === 0 && (onEdge(1, 0) || onEdge(1, height))) continue;
      if (onEdge(0, 0) || onEdge(0, length)) continue; // (the body's own end edge is already there)
      for (const z of zs) out.push([a[0], a[1], z, b[0], b[1], z]);
    }
    if (hole.side !== 0) continue;
    // The depth edges: where the hole's sides meet its bottom and its head (the spring line of an arch).
    const s = hole.shape;
    for (const x of [clampX(s.left), clampX(s.right)]) for (const y of [clampY(s.bottom), clampY(s.springY)]) out.push([x, y, -half, x, y, half]);
  }
  return out;
}

/** The segments as a line geometry in the wall mesh's own (centered) coordinates. */
function outlineGeometry(segments: Segment3[], length: number, height: number): THREE.BufferGeometry {
  const positions: number[] = [];
  for (const [x1, y1, z1, x2, y2, z2] of segments) positions.push(x1 - length / 2, y1 - height / 2, z1, x2 - length / 2, y2 - height / 2, z2);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  return geometry;
}

// Kept beside the mesh rather than in its userData, which is written into exported .glb files.
const outlines = new WeakMap<THREE.Object3D, THREE.BufferGeometry>();

/**
 * The clean outline of a finished wall mesh (see wallOutlineSegments) as a geometry for THREE.LineSegments,
 * in the mesh's own coordinates; undefined for any other object. It belongs to the mesh: clone it to keep it.
 */
export function wallOutline(mesh: THREE.Object3D): THREE.BufferGeometry | undefined {
  return outlines.get(mesh);
}

// ---------- the parts of a wall: its two faces and the layers of its assembly ----------
// A part is named by a string: "face:interior" | "face:exterior" | "layer:<n>" (n = index into
// wallLayers(wall), 0 = the exterior-most). (Framing members are parts too - "framing:<n>" - but each is a
// mesh of its own: see buildWallFraming.)

/** What is known about a finished wall mesh's parts. Kept beside the mesh (not in userData, which is exported). */
const parts = new WeakMap<THREE.Object3D, { slots: (string | null)[]; geometries: Map<string, THREE.BufferGeometry | null> }>();

/** The material slot a hit landed in: three.js gives it for a multi-material mesh; otherwise it is found from the triangle. */
function slotOfHit(mesh: THREE.Mesh, hit: Pick<THREE.Intersection, "face" | "faceIndex">): number | undefined {
  if (hit.face && hit.face.materialIndex !== undefined) return hit.face.materialIndex;
  const first = hit.faceIndex !== undefined && hit.faceIndex !== null ? hit.faceIndex * 3 : -1;
  return mesh.geometry.groups.find((g) => first >= g.start && first < g.start + g.count)?.materialIndex;
}

/**
 * The part of a finished wall that a pick landed on: a side face (a finish region counts as its face) ->
 * "face:interior" / "face:exterior"; the top or an end, which show the assembly -> "layer:<n>"; anything
 * else (the cut surfaces of an opening, the bottom, the cap board of a short wall, another mesh) -> null.
 */
export function wallPartAt(mesh: THREE.Mesh, hit: THREE.Intersection): string | null {
  const known = parts.get(mesh);
  if (!known || (hit.object && hit.object !== mesh)) return null;
  const slot = slotOfHit(mesh, hit);
  return slot === undefined ? null : known.slots[slot] ?? null;
}

/**
 * Just one part of a finished wall - that face with its finish regions, or that layer's strips on the top
 * and the ends - as a geometry in the mesh's own coordinates, for the highlight. Null when the wall has no
 * such part (and for "framing:<n>": a framing member is its own mesh). The geometry belongs to the mesh
 * and is made once: do not dispose of it.
 */
export function wallPartGeometry(mesh: THREE.Mesh, part: string): THREE.BufferGeometry | null {
  const known = parts.get(mesh);
  if (!known) return null;
  if (known.geometries.has(part)) return known.geometries.get(part)!;
  const source = mesh.geometry;
  const groups = source.groups.filter((g) => g.materialIndex !== undefined && known.slots[g.materialIndex] === part);
  let geometry: THREE.BufferGeometry | null = null;
  if (groups.length) {
    geometry = new THREE.BufferGeometry();
    for (const name of ["position", "normal", "uv"]) {
      const from = source.getAttribute(name) as THREE.BufferAttribute, size = from.itemSize;
      const values: number[] = [];
      for (const g of groups) for (let i = g.start * size; i < (g.start + g.count) * size; i++) values.push(from.array[i]);
      geometry.setAttribute(name, new THREE.Float32BufferAttribute(values, size));
    }
  }
  known.geometries.set(part, geometry);
  return geometry;
}

/** Free the part geometries made for a wall mesh (wallPartGeometry), when the mesh itself is thrown away. */
export function disposeWallParts(mesh: THREE.Object3D): void {
  const known = parts.get(mesh);
  if (!known) return;
  for (const geometry of known.geometries.values()) geometry?.dispose();
  known.geometries.clear();
}

/** A plain rectangle as a hole's shape. */
function rectShape(left: number, right: number, bottom: number, top: number): OpeningShape {
  return { left, right, bottom, top, springY: top, topAt: () => top, headXs: [left, right] };
}

/** The face a niche is cut into (through-openings cut both). */
function nicheFace(opening: OpeningElement): WallFaceRole {
  return opening.niche?.face ?? "interior";
}
