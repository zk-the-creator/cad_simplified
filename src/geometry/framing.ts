// Wall framing: the studs, plates, headers and blocking inside a framed wall, worked out from the wall's
// framing settings and rebuilt around every rough opening. framingLayout is pure (no three.js);
// buildWallFraming turns the layout into meshes on the "framing" layer.
import * as THREE from "three";
import type { OpeningElement, WallElement } from "../document/types";
import { CORE_TYPES, STUD_SIZES, wallLayers } from "../document/assemblies";
import { faceSign, wallLength } from "../document/host";
import { headerDepth, isThrough, roughRect } from "../document/openings";

const IN = 0.0254;

export type FramingRole = "bottom-plate" | "top-plate" | "stud" | "king-stud" | "jack-stud" | "header" | "rough-sill" | "cripple" | "blocking";

/**
 * One piece of lumber, as a box in wall-local X / Y: `x`, `y` is its lower-left corner (x along the wall
 * from its start, y above the wall's bottom). A vertical member is `width` wide along the wall and
 * `length` tall; a horizontal one is `length` long along the wall and `width` tall. `depth` is its size
 * across the wall (the stud depth).
 */
export interface FramingMember {
  role: FramingRole;
  x: number;
  y: number;
  length: number;
  vertical: boolean;
  width: number;
  depth: number;
}

const EPS = 1e-6;
/** No cavity may run taller than this without fire blocking (10 ft). */
const FIRE_BLOCK_MAX = 120 * IN;

/**
 * The framing of a wall, rebuilt around its openings:
 *  - bottom and top plates (the bottom plate is cut out under a door);
 *  - studs at the wall's spacing, measured from its start, with one at each end - left out where an
 *    opening and its own framing are;
 *  - beside each rough opening, jack studs carrying the header and king studs running full height;
 *  - the header across the top of the opening, resting on the jacks; cripples from it up to the top plate;
 *  - under a window, a rough sill (single or double) on cripples;
 *  - blocking between the studs: one row at mid-height, or fire blocking so no cavity is taller than 10 ft.
 * A niche is framed like an opening with a flat header. Concrete and block walls have no framing.
 */
export function framingLayout(wall: WallElement, openings: OpeningElement[]): FramingMember[] {
  const framing = wall.framing;
  if (!framing || CORE_TYPES[framing.core]?.studs !== true) return [];
  const stud = STUD_SIZES[framing.studSize] ?? STUD_SIZES["2x4"];
  const w = stud.width, depth = stud.depth;
  const length = wallLength(wall), height = wall.height;
  if (!(length > 0) || !(height > 0)) return [];
  const members: FramingMember[] = [];
  const vertical = (role: FramingRole, x: number, y0: number, y1: number) => {
    if (y1 - y0 > EPS) members.push({ role, x, y: y0, length: y1 - y0, vertical: true, width: w, depth });
  };
  const horizontal = (role: FramingRole, x0: number, x1: number, y: number, tall = w) => {
    if (x1 - x0 > EPS && tall > EPS) members.push({ role, x: x0, y, length: x1 - x0, vertical: false, width: tall, depth });
  };

  const plateBottom = Math.min(framing.bottomPlates * w, height / 2);
  const plateTop = height - Math.min(framing.topPlates * w, height / 2);

  // Each opening with the stretch of wall its own framing takes.
  const frames = openings
    .map((opening) => {
      const r = roughRect(opening);
      const through = isThrough(opening);
      const jacks = framing.opening.jackStuds, kings = framing.opening.kingStuds;
      const left = Math.max(0, r.left), right = Math.min(length, r.right);
      const bottom = Math.max(0, r.bottom), top = Math.min(r.top, plateTop);
      const header = Math.min(through ? headerDepth(wall) : w, Math.max(0, plateTop - top));
      return { left, right, bottom, top, header, jacks, kings, from: left - (jacks + kings) * w, to: right + (jacks + kings) * w };
    })
    .filter((f) => f.right - f.left > EPS && f.top - f.bottom > EPS && f.top > plateBottom)
    .sort((a, b) => a.left - b.left);

  // Plates. A door (an opening that reaches down into the bottom plate) interrupts the bottom plate.
  const doorways = frames.filter((f) => f.bottom <= plateBottom + EPS);
  for (let i = 0; i < framing.bottomPlates; i++) {
    let at = 0;
    for (const d of doorways) { horizontal("bottom-plate", at, d.left, i * w); at = Math.max(at, d.right); }
    horizontal("bottom-plate", at, length, i * w);
  }
  for (let i = 0; i < framing.topPlates; i++) horizontal("top-plate", 0, length, height - (i + 1) * w);

  // The layout positions: where a stud's left edge would be if nothing were in the way.
  const spacing = framing.spacing > 0.05 ? framing.spacing : 16 * IN;
  const layout: number[] = [0];
  for (let center = spacing; center + w / 2 < length - w - EPS; center += spacing) layout.push(center - w / 2);
  if (length - w > w - EPS) layout.push(length - w);
  const blockedBy = (x: number) => frames.find((f) => x + w > f.from + EPS && x < f.to - EPS);
  for (const x of layout) if (!blockedBy(x)) vertical("stud", x, plateBottom, plateTop);

  for (const f of frames) {
    // Jacks carry the header; kings run past it to the top plate. (Clamped into the wall at its ends.)
    for (const side of [-1, 1]) {
      for (let i = 0; i < f.jacks + f.kings; i++) {
        const x = side < 0 ? f.left - (i + 1) * w : f.right + i * w;
        if (x < -EPS || x + w > length + EPS) continue;
        if (i < f.jacks) vertical("jack-stud", x, plateBottom, f.top);
        else vertical("king-stud", x, plateBottom, plateTop);
      }
    }
    const headerFrom = Math.max(0, f.left - f.jacks * w), headerTo = Math.min(length, f.right + f.jacks * w);
    horizontal("header", headerFrom, headerTo, f.top, f.header);
    // Cripples keep the stud layout going above the header and below the sill, so sheathing and drywall have nailing.
    const inOpening = layout.filter((x) => x + w > f.left + EPS && x < f.right - EPS).map((x) => Math.min(Math.max(x, f.left), f.right - w));
    const headerTop = f.top + f.header;
    if (plateTop - headerTop > 1 * IN) for (const x of inOpening) vertical("cripple", x, headerTop, plateTop);
    if (f.bottom > plateBottom + EPS) {
      const sills = framing.opening.roughSill === "double" ? 2 : 1;
      const sillBottom = Math.max(plateBottom, f.bottom - sills * w);
      for (let i = 0; i < sills; i++) if (f.bottom - (i + 1) * w >= plateBottom - EPS) horizontal("rough-sill", f.left, f.right, f.bottom - (i + 1) * w);
      if (sillBottom - plateBottom > 1 * IN) {
        const under = new Set([f.left, ...inOpening, f.right - w]);
        for (const x of under) vertical("cripple", x, plateBottom, sillBottom);
      }
    }
  }

  // Blocking: short pieces between neighboring full-height members, skipped where an opening is in the way.
  if (framing.blocking !== "none") {
    const cavity = plateTop - plateBottom;
    const rows = framing.blocking === "fire" ? Math.max(1, Math.ceil(cavity / FIRE_BLOCK_MAX) - 1) : 1;
    const full = members.filter((m) => m.vertical && (m.role === "stud" || m.role === "king-stud")).map((m) => m.x).sort((a, b) => a - b);
    for (let row = 1; row <= rows; row++) {
      const y = plateBottom + (cavity * row) / (rows + 1) - w / 2;
      for (let i = 0; i + 1 < full.length; i++) {
        const x0 = full[i] + w, x1 = full[i + 1];
        const crossesOpening = frames.some((f) => x1 > f.left - f.jacks * w + EPS && x0 < f.right + f.jacks * w - EPS && y + w > f.bottom - EPS && y < f.top + f.header + EPS);
        if (!crossesOpening) horizontal("blocking", x0, x1, y);
      }
    }
  }
  return members;
}

/** Where the core layer (the studs) sits across the wall: wall-local Z of its middle. Off center when one side has more layers. */
export function coreOffset(wall: WallElement): number {
  const layers = wallLayers(wall);
  const coreAt = layers.findIndex((l) => l.role === "core");
  if (coreAt < 0) return 0;
  const before = layers.slice(0, coreAt).reduce((sum, l) => sum + l.thickness, 0);
  const total = layers.reduce((sum, l) => sum + l.thickness, 0);
  // Layers are listed from the exterior face inward.
  return faceSign(wall, "exterior") * (total / 2 - before - layers[coreAt].thickness / 2);
}

const FRAMING_COLORS: Record<"lumber" | "header" | "steel", string> = { lumber: "#d9b77e", header: "#c99a5b", steel: "#aab0b5" };

/** The name of a framing member as a part of its wall: "framing:<n>", n = its index in framingLayout(wall, openings). */
export const framingPart = (index: number): string => `framing:${index}`;

/**
 * The framing as meshes, in WALL-LOCAL coordinates: a group named "<wallId>-framing" on the "framing"
 * layer with ONE MESH PER MEMBER, in the order of framingLayout - so each stud, plate or header can be
 * clicked on its own. A member's mesh is named for its role and its number among that role ("stud-3",
 * "header-1") and carries userData.part = "framing:<index in the layout>" and userData.role.
 * The group is hidden until the Framing View shows it (BuiltModel.setModelView).
 */
export function buildWallFraming(wall: WallElement, openings: OpeningElement[]): THREE.Group {
  const group = new THREE.Group();
  group.name = `${wall.id}-framing`;
  group.userData.layer = "framing";
  group.visible = false;
  const z = coreOffset(wall);
  const steel = wall.framing?.core === "steel-stud";
  // Two materials for the whole wall (headers read a little darker), shared by its members.
  const material = (color: string) => new THREE.MeshStandardMaterial({ color, roughness: 0.85, name: steel ? "Steel Framing" : "Framing Lumber" });
  const lumber = material(steel ? FRAMING_COLORS.steel : FRAMING_COLORS.lumber);
  let header: THREE.Material | null = null;
  const counts = new Map<FramingRole, number>();
  framingLayout(wall, openings).forEach((m, index) => {
    const sx = m.vertical ? m.width : m.length, sy = m.vertical ? m.length : m.width;
    const geometry = new THREE.BoxGeometry(sx, sy, m.depth).translate(m.x + sx / 2, m.y + sy / 2, z);
    const mesh = new THREE.Mesh(geometry, m.role === "header" && !steel ? (header ??= material(FRAMING_COLORS.header)) : lumber);
    const number = (counts.get(m.role) ?? 0) + 1;
    counts.set(m.role, number);
    mesh.name = `${m.role}-${number}`;
    mesh.userData.layer = "framing";
    mesh.userData.part = framingPart(index);
    mesh.userData.role = m.role;
    group.add(mesh);
  });
  return group;
}
