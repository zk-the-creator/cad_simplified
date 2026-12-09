// Opening geometry: what goes INTO the hole a wall leaves for an opening - a window unit, a door in its
// frame, the jambs and casing of a cased opening, the corner finish of a passage, the inside of a niche -
// and the plan marks that show how a door or sash moves.
//
// Everything is returned in WALL-LOCAL coordinates (see wall.ts). Window and door units are built in their
// own UNIT coordinates and then placed: origin at the bottom center of the rough opening on the wall's
// centerline, X to the right AS SEEN FROM THE INTERIOR, Y up, Z toward the interior. So "left", "right",
// "interior" and "exterior" in the specs read directly as -X, +X, +Z and -Z.
//
// Moving parts (a sash, a door leaf) are their own child objects whose ORIGIN IS THE PIVOT - the hinge line,
// or the closed position of a slider - so another program can animate them; the opening percentage is
// applied as that child's rotation or position.
//
// Under an arched or segmental head the unit itself follows the curve: the frame, each sash with its
// glass, and a door's leaves are cut to it (see Head below) - there is no separate arch-top piece.
import * as THREE from "three";
import type { CasingStyle, DoorSpec, Movement, OpeningElement, WallElement, WindowSpec } from "../document/types";
import { faceSign } from "../document/host";
import {
  DOOR_MATERIALS, FRAME_MATERIALS, ROUGH_ALLOWANCE, casingProfile, doorFrameColor, doorLeafColor, doorLeafPattern, doorLeaves, handleHeightOf,
  hardwareColor, isThrough, roughRect, sashHingeAxis,
} from "../document/openings";
import { TRIM_MATERIALS, profileOutline } from "../document/trim";
import { faceLook, glassMaterial, materialLook, surfaceMaterial } from "./appearance";
import { Solid, part, planarUVs, sweepOnFace, type Vec2 } from "./meshKit";
import { openingHeadPath, openingOutline, openingShape } from "./wall";
import type { GeometryContext } from "./index";

const IN = 0.0254;

// ---------- shared looks ----------

const COLORS = {
  /** Painted millwork: door leaves, jambs, casing, stools. */
  paint: "#f3f1ea",
  /** The thin frame that marks an unlisted opening. */
  unlisted: "#8b929a",
  hardware: "#b4b8bc",
  track: "#4a4e53",
  threshold: "#b0a894",
  aluminum: "#aeb3b7",
  dark: "#26282b",
};

const paintMaterial = (name: string, color: string = COLORS.paint) => new THREE.MeshStandardMaterial({ name, color, roughness: 0.6 });
// Only a little metalness: with no environment to reflect, a fully metallic surface would render almost black.
const metalMaterial = (name: string, color: string = COLORS.hardware) => new THREE.MeshStandardMaterial({ name, color, roughness: 0.4, metalness: 0.3 });

/** A point on a face of the wall, in wall-local coordinates: `out` is the distance out of that face. */
const onFace = (wall: WallElement, sign: number) => (x: number, y: number, out: number) =>
  new THREE.Vector3(x, y, sign * (wall.thickness / 2 + out));

/** Shim space between a door jamb and the framing, and the gap under a door leaf (the document sizes doors with the same numbers). */
const DOOR_SHIM = 0.25 * IN;
const DOOR_UNDERCUT = 0.5 * IN;
/** How much of a jamb's edge shows inside the casing. */
const CASING_REVEAL = (3 / 16) * IN;
const CASING_THICKNESS = (11 / 16) * IN;

// ---------- entry point ----------

/**
 * The meshes of one opening, in wall-local coordinates. The hole itself - and the cut surfaces of the wall
 * inside it - belong to the wall's own mesh (buildFinishedWall); this is what is put into the hole.
 */
export function buildOpening(opening: OpeningElement, wall: WallElement, ctx: GeometryContext): THREE.Object3D {
  const root = new THREE.Group();
  root.name = `${opening.id}-${opening.type}`;
  root.userData.layer = "finish";
  const add = (object: THREE.Object3D | null) => { if (object) root.add(object); };
  switch (opening.type) {
    case "window": if (opening.window) add(buildWindow(opening, opening.window, wall)); break;
    case "door": if (opening.door) buildDoor(opening, opening.door, wall).forEach(add); break;
    case "cased-opening": buildCasedOpening(opening, wall).forEach(add); break;
    case "passage": buildPassage(opening, wall, ctx).forEach(add); break;
    case "niche": buildNiche(opening, wall, ctx).forEach(add); break;
    default: add(buildUnlisted(opening, wall));
  }
  if (isThrough(opening)) {
    buildSill(opening, wall).forEach(add);
    // "Bullnose corners" is a lining any opening can have; a passage has its own corner finish.
    if (opening.treatment?.lining === "bullnose" && opening.type !== "passage")
      cornerBeads(opening, wall, "bullnose", paintMaterial("Bullnose Corner", faceLook(ctx.doc, wall.faces.interior).color)).forEach(add);
  }
  return root;
}

// ---------- a curved head, as the things built under it see it ----------

/** A height that varies along X (a curved top edge). */
type Edge = (x: number) => number;

/**
 * The curved head of an opening in UNIT coordinates (x from the opening's center, y from its bottom).
 * Everything built under it is set in from the rough opening by some distance - the frame by the shim
 * space, the sash by the frame's width more, the glass by the sash's - so the curve is asked for at an
 * inset: the same curve moved that far into the opening, keeping its shape.
 */
interface Head {
  /** The height of the curve moved `inset` into the opening, at x. (Past that curve's own ends: its height at the end.) */
  at(inset: number): Edge;
  /** The X positions where the curve moved `inset` in bends (it is drawn as straight pieces). */
  bends(inset: number): number[];
  /** The height where the curve starts, at the sides of the rough opening. */
  spring: number;
}

/** How many straight pieces a curved head is built with (the hole itself uses the same numbers: see openingShape). */
const HEAD_PIECES = { arched: 24, segmental: 14 };

/** The head of an opening for what is built under it, or null when it is square. */
function headOf(opening: OpeningElement): Head | null {
  const shape = openingShape(opening);
  const kind = opening.treatment?.head ?? "square";
  const rise = shape.top - shape.springY, half = (shape.right - shape.left) / 2;
  if (kind === "square" || rise < 1e-9 || half < 1e-9) return null;
  const spring = shape.springY - shape.bottom;
  if (kind === "arched") {
    // A half circle (or, in a low opening, a half ellipse): moved in, both its half-width and its rise shrink.
    return {
      spring,
      at: (inset) => {
        const a = Math.max(1e-6, half - inset), b = Math.max(0, rise - inset);
        return (x) => spring + b * Math.sqrt(Math.max(0, 1 - Math.min(1, (x / a) ** 2)));
      },
      bends: (inset) => {
        const a = Math.max(1e-6, half - inset), n = HEAD_PIECES.arched;
        return Array.from({ length: n + 1 }, (_, i) => -a * Math.cos((Math.PI * i) / n));
      },
    };
  }
  // A segment of a circle: moved in, it is the circle about the same center with a smaller radius.
  const radius = (half * half + rise * rise) / (2 * rise), centerY = spring + rise - radius;
  return {
    spring,
    at: (inset) => {
      const r = Math.max(1e-6, radius - inset), a = Math.min(Math.max(1e-6, half - inset), r);
      return (x) => centerY + Math.sqrt(Math.max(0, r * r - Math.min(a, Math.abs(x)) ** 2));
    },
    bends: (inset) => {
      const a = Math.max(1e-6, half - inset), n = HEAD_PIECES.segmental;
      return Array.from({ length: n + 1 }, (_, i) => -a + (2 * a * i) / n);
    },
  };
}

/** An edge seen from a part's own coordinates: the part's origin is at (dx, dy), and its X may run the other way. */
const shifted = (edge: Edge, dx: number, dy: number, dir = 1): Edge => (x) => edge(dx + dir * x) - dy;
const shiftedBends = (bends: number[], dx: number, dir = 1): number[] => bends.map((x) => (x - dx) * dir);

/** What a piece needs to follow a curved head: the edge above it, and where that edge bends. */
interface Cap { edge: Edge; bends: number[] }

/** A box - cut to the curve above it, when there is one and it comes down into the box. */
function slab(solid: Solid, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, cap?: Cap | null): Solid {
  if (!cap) return solid.box(x0, y0, z0, x1, y1, z1);
  const top = Math.max(y0, y1), bottom = Math.min(y0, y1), left = Math.min(x0, x1), right = Math.max(x0, x1);
  // Most pieces sit wholly below the curve (it only comes down toward the sides): those stay plain boxes.
  if (cap.edge(left) >= top && cap.edge(right) >= top && cap.bends.every((x) => x <= left || x >= right || cap.edge(x) >= top)) return solid.box(x0, y0, z0, x1, y1, z1);
  return solid.between(x0, x1, () => bottom, (x) => Math.min(top, cap.edge(x)), cap.bends, z0, z1);
}

/**
 * A frame of four members round a rectangle: two sides, a bottom and a top, `side` / `bottom` / `top` wide.
 * Under a curved head the sides are cut to the `outer` curve and the top member lies between the `inner`
 * and the outer one - a curved rail - so the frame keeps its width all the way round.
 */
function ringFrame(solid: Solid, x0: number, x1: number, y0: number, y1: number, side: number, bottom: number, top: number, z0: number, z1: number,
  outer?: Cap | null, inner?: Cap | null): Solid {
  slab(solid, x0, y0, z0, x0 + side, y1, z1, outer);
  slab(solid, x1 - side, y0, z0, x1, y1, z1, outer);
  solid.box(x0 + side, y0, z0, x1 - side, y0 + bottom, z1);
  if (!outer || !inner) return solid.box(x0 + side, y1 - top, z0, x1 - side, y1, z1);
  return solid.between(x0 + side, x1 - side, (x) => Math.min(y1 - top, inner.edge(x)), (x) => Math.min(y1, outer.edge(x)), [...outer.bends, ...inner.bends], z0, z1);
}

/** A group in UNIT coordinates (see the top of this file), placed on the wall. */
function unitGroup(opening: OpeningElement, wall: WallElement): THREE.Group {
  const group = new THREE.Group();
  group.name = "unit";
  group.position.set(opening.distanceAlongWall, opening.sillHeight, 0);
  // Turning half way round swaps both X and Z, so the unit's +Z lands on the wall's interior side.
  if (faceSign(wall, "interior") < 0) group.rotation.y = Math.PI;
  return group;
}

/** How far a sash or leaf is open: its travel (degrees, or a share of its size) times the preview percentage. */
const openAmount = (m: Movement | undefined): number =>
  m ? Math.max(0, m.maxTravel) * Math.min(100, Math.max(0, m.openPercent ?? 0)) / 100 : 0;

// ---------- unlisted: just the hole ----------

/** A thin neutral frame lining the cut, a little proud of both faces, so the bare hole can be seen and clicked. */
function buildUnlisted(opening: OpeningElement, wall: WallElement): THREE.Object3D {
  const proud = 0.004, width = 0.012;
  const closed = opening.sillHeight > 1e-6;
  // Walk the edge clockwise, so the inside of the hole is on the right of the path.
  const path = closed ? [...openingOutline(opening)].reverse() : openingHeadPath(opening);
  const profile: Vec2[] = [[-wall.thickness - proud, -width], [proud, -width], [proud, 0], [-wall.thickness - proud, 0]];
  return part("outline", sweepOnFace(path, profile, onFace(wall, 1), closed), paintMaterial("Unlisted Opening", COLORS.unlisted));
}

// ---------- sills and corner finishes (wall-local) ----------

/** The sill treatment of a through-opening that starts above the floor: a stool and apron inside, or a sloped sill outside. */
function buildSill(opening: OpeningElement, wall: WallElement): THREE.Object3D[] {
  const sill = opening.treatment?.sill ?? "none";
  if (opening.sillHeight <= 1e-6 || (sill !== "stool-and-apron" && sill !== "sloped-exterior")) return [];
  const { left, right, bottom } = roughRect(opening);
  const half = wall.thickness / 2, horn = 1 * IN;
  if (sill === "stool-and-apron") {
    const s = faceSign(wall, "interior");
    const stoolThickness = 0.75 * IN, nosing = 1.25 * IN;
    // The stool lies on the rough sill from the window to the room, and runs past the opening as "horns".
    const inner = opening.type === "window" && opening.window ? windowFrameZ(opening.window, wall).max : 0;
    const stool = new Solid()
      .box(left, bottom, s * inner, right, bottom + stoolThickness, s * half)
      .box(left - horn, bottom, s * half, right + horn, bottom + stoolThickness, s * (half + nosing));
    const apron = new Solid().box(left - horn / 2, bottom - 2.5 * IN, s * half, right + horn / 2, bottom, s * (half + 0.6 * IN));
    const material = paintMaterial("Window Stool and Apron");
    return [part("stool", stool, material), part("apron", apron, material)];
  }
  // A sloped sill sheds water: it runs from the unit out past the exterior face, dropping as it goes.
  const depth = half * 0.6, projection = 1.5 * IN;
  const profile: Vec2[] = [[-depth, 0], [projection, -0.75 * IN], [projection, 0.25 * IN], [-depth, 1.25 * IN]];
  const geometry = sweepOnFace([[left - horn, bottom], [right + horn, bottom]], profile, onFace(wall, faceSign(wall, "exterior")));
  return [part("sill-exterior", geometry, paintMaterial("Sloped Exterior Sill", "#d9d6cc"))];
}

/**
 * Cross-sections of the three corner finishes, as (out of the face, across the face) points. The wall's
 * sharp corner is at (0, 0); the wall itself is where "out" is negative and "across" positive.
 */
const CORNER_PROFILES: Record<"square-bead" | "bullnose" | "chamfer", Vec2[]> = {
  // A crisp metal bead: a thin angle wrapping the corner.
  "square-bead": [[0, 1.25 * IN], [0.0015, 1.25 * IN], [0.0015, -0.0015], [-1.25 * IN, -0.0015], [-1.25 * IN, 0], [0, 0]],
  // A 3/4 in radius round: an arc through the corner, from the face round to the cut surface.
  "bullnose": (() => {
    const r = 0.75 * IN, R = r * Math.SQRT2, points: Vec2[] = [];
    for (let i = 0; i <= 12; i++) { const a = Math.PI / 4 - (Math.PI * i) / 12; points.push([-r + R * Math.cos(a), r + R * Math.sin(a)]); }
    return points;
  })(),
  // A flat 45-degree face across the corner.
  "chamfer": [[0, 0.75 * IN], [0.375 * IN, 0.375 * IN], [-0.375 * IN, -0.375 * IN], [-0.75 * IN, 0]],
};

/** A corner finish run round the hole's edge on both faces of the wall. */
function cornerBeads(opening: OpeningElement, wall: WallElement, kind: keyof typeof CORNER_PROFILES, material: THREE.Material): THREE.Object3D[] {
  const closed = opening.sillHeight > 1e-6;
  // Clockwise, so "across" (to the left of the path) points away from the hole, onto the face.
  const path = closed ? [...openingOutline(opening)].reverse() : openingHeadPath(opening);
  return (["interior", "exterior"] as const).map((role) =>
    part(`corner-${role}`, sweepOnFace(path, CORNER_PROFILES[kind], onFace(wall, faceSign(wall, role)), closed), material));
}

/** An untrimmed passage: the wall finish turns the corner into the hole; only the corner finish is added. */
function buildPassage(opening: OpeningElement, wall: WallElement, ctx: GeometryContext): THREE.Object3D[] {
  const spec = opening.passage;
  const color = spec?.color ?? faceLook(ctx.doc, wall.faces.interior).color;
  return cornerBeads(opening, wall, spec?.cornerFinish ?? "square-bead", paintMaterial("Passage Corner Finish", color));
}

// ---------- casing and jambs along the hole's edge (wall-local) ----------

/** Casing on one face: up one side, over the head (following an arch) and down the other, mitered at the corners. */
function casingOnFace(opening: OpeningElement, wall: WallElement, role: "interior" | "exterior", _width: number, inset: number,
  profile: Vec2[], material: THREE.Material): THREE.Mesh {
  return part(`casing-${role}`, sweepOnFace(openingHeadPath(opening, -inset), profile, onFace(wall, faceSign(wall, role))), material);
}

/**
 * The cross-section of casing in a style, `width` across the face and 11/16 in thick, or null for "none".
 * The profile's thick back edge goes to the outside of the casing, its shaped edge toward the opening.
 */
function casingSection(style: CasingStyle, width: number): Vec2[] | null {
  const profile = casingProfile(style);
  if (!profile) return null;
  return profileOutline(profile, width, CASING_THICKNESS).map(([out, y]): Vec2 => [out, width - y]);
}

/** A cased opening: jambs lining the hole through the wall, and casing on either face. */
function buildCasedOpening(opening: OpeningElement, wall: WallElement): THREE.Object3D[] {
  const spec = opening.cased;
  if (!spec) return [];
  const wood = TRIM_MATERIALS[spec.jambMaterial];
  const color = spec.color ?? wood?.color ?? COLORS.paint;
  const material = wood?.pattern && wood.pattern !== "smooth"
    ? surfaceMaterial(wood.pattern, color, 1, 1, 1, 90, wood.label)
    : paintMaterial(wood?.label ?? "Jamb", color);
  const jamb = Math.max(0.003, spec.jambThickness);
  // The jamb: a board as deep as the wall, inside the hole (to the right of the clockwise path).
  const jambProfile: Vec2[] = [[-wall.thickness, -jamb], [0, -jamb], [0, 0], [-wall.thickness, 0]];
  const parts: THREE.Object3D[] = [part("jamb", sweepOnFace(openingHeadPath(opening), jambProfile, onFace(wall, 1)), material)];
  const width = Math.max(0.01, spec.casing.width);
  for (const role of ["interior", "exterior"] as const) {
    const section = casingSection(spec.casing[role], width);
    if (section) parts.push(casingOnFace(opening, wall, role, width, jamb - CASING_REVEAL, section, material));
  }
  return parts;
}

// ---------- niche ----------

/** A niche: the recess's sides and back (the wall only cuts the hole in its face), and shelves. */
function buildNiche(opening: OpeningElement, wall: WallElement, ctx: GeometryContext): THREE.Object3D[] {
  const spec = opening.niche;
  if (!spec) return [];
  const sign = faceSign(wall, spec.face), half = wall.thickness / 2;
  const depth = Math.min(Math.max(0.005, spec.depth), wall.thickness - 0.003);
  const face = wall.faces[spec.face];
  const wallLook = faceLook(ctx.doc, face);
  const outline = openingOutline(opening);
  const { left, right, bottom } = roughRect(opening);
  const zFace = sign * half, zBack = sign * (half - depth);

  // Sides: the outline pushed in from the face to the back, seen from inside the recess.
  const positions: number[] = [], uvs: number[] = [];
  const quad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, uv: Vec2[]) => {
    // wound so that each side faces into the recess
    const order = sign < 0 ? [a, b, c, a, c, d] : [a, c, b, a, d, c];
    const uvOrder = sign < 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
    for (const p of order) positions.push(p.x, p.y, p.z);
    for (const k of uvOrder) uvs.push(uv[k][0], uv[k][1]);
  };
  let run = 0;
  for (let i = 0; i < outline.length; i++) {
    const p = outline[i], q = outline[(i + 1) % outline.length];
    const step = Math.hypot(q[0] - p[0], q[1] - p[1]);
    quad(new THREE.Vector3(p[0], p[1], zBack), new THREE.Vector3(q[0], q[1], zBack), new THREE.Vector3(q[0], q[1], zFace), new THREE.Vector3(p[0], p[1], zFace),
      [[run, 0], [run + step, 0], [run + step, depth], [run, depth]]);
    run += step;
  }
  const sides = new THREE.BufferGeometry();
  sides.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  sides.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  sides.computeVertexNormals();
  const sideMaterial = paintMaterial("Niche Sides", spec.backFinish === "match-wall" ? spec.color ?? wallLook.color : wallLook.color);

  // Back: the outline as a flat shape facing out of the recess, with UVs in meters so tile comes out at real size.
  const backLook = spec.backFinish === "tile" ? materialLook(ctx.doc, "lib-tile", spec.color)
    : spec.backFinish === "wood" ? materialLook(ctx.doc, "lib-wood-paneling", spec.color)
    : { ...wallLook, color: spec.color ?? wallLook.color };
  const backPattern = spec.backFinish === "tile" ? "tile" : spec.backFinish === "wood" ? "wood" : wallLook.pattern;
  const back = new THREE.ShapeGeometry(new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(sign > 0 ? x : -x, y))));
  const uv = back.getAttribute("uv"), pos = back.getAttribute("position");
  for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) - (sign > 0 ? left : -right), pos.getY(i) - bottom);
  if (sign < 0) back.rotateY(Math.PI); // face the other way; x comes back to wall-local
  back.translate(0, 0, zBack);
  const backMaterial = surfaceMaterial(backPattern, backLook.color, 1, 1, face.textureScale, spec.backFinish === "match-wall" ? face.textureAngle ?? 90 : 90, `Niche Back (${backLook.name})`);

  const parts: THREE.Object3D[] = [part("niche-sides", sides, sideMaterial), part("niche-back", back, backMaterial)];
  const shape = openingShape(opening);
  const shelves = Math.max(0, Math.min(12, Math.round(spec.shelves)));
  const clearHeight = shape.springY - bottom, thickness = 0.75 * IN;
  for (let i = 1; i <= shelves; i++) {
    const y = bottom + (clearHeight * i) / (shelves + 1);
    parts.push(part(`shelf-${i}`, new Solid().box(left, y - thickness / 2, zBack, right, y + thickness / 2, zFace), paintMaterial("Niche Shelf", COLORS.paint)));
  }
  return parts;
}

// ---------- windows ----------

/** Where the window frame sits across the wall, in UNIT Z (+ = interior): near the exterior face, or centered in a thin wall. */
function windowFrameZ(win: WindowSpec, wall: WallElement): { min: number; max: number; center: number } {
  const depth = Math.min(Math.max(0.01, win.frame.depth), wall.thickness);
  const setback = 0.5 * IN;
  const center = wall.thickness - depth > 2 * setback + 1e-6 ? -wall.thickness / 2 + setback + depth / 2 : 0;
  return { min: center - depth / 2, max: center + depth / 2, center };
}

/** One section of a window's layout, in UNIT X / Y (Y measured from the rough opening's bottom). */
export interface WindowSectionRect {
  index: number; x0: number; x1: number; y0: number; y1: number;
  operable: boolean;
  /** How this sash moves. "slide-down" is the upper sash of a double-hung window. */
  axis: Movement["axis"] | "slide-down";
}

/**
 * The rectangle of the window unit inside its rough opening: centered. Under a curved head the unit follows
 * the curve, as far inside it as it is inside the sides of the opening; the rectangle then runs up to the
 * crown (the unit height is not asked: the head gives it).
 */
function windowUnitRect(opening: OpeningElement, win: WindowSpec): { x0: number; x1: number; y0: number; y1: number } {
  const width = Math.min(Math.max(0.05, win.unitWidth), opening.width);
  if (headOf(opening)) {
    const gap = (opening.width - width) / 2;
    return { x0: -width / 2, x1: width / 2, y0: Math.min(gap, ROUGH_ALLOWANCE / 2), y1: opening.height - gap };
  }
  const height = Math.min(Math.max(0.05, win.unitHeight), opening.height);
  const y0 = (opening.height - height) / 2;
  return { x0: -width / 2, x1: width / 2, y0, y1: y0 + height };
}

/**
 * The sashes of a window: one per layout section (columns run left to right seen from the interior, rows
 * top to bottom), each fixed or moving the way the window's movement says. In a sliding window the sashes
 * overlap at their meeting rails and there is nothing between them; otherwise a mullion of the frame
 * separates them. A top sash that "slides up" (double-hung) slides down instead, and a sliding sash with
 * nothing to slide across on that side goes the other way. Side-hinged sashes side by side are mirrored:
 * each hinges on its outer edge (sashHingeAxis in the document, which the rules use too).
 * Under a curved head the rectangles run up to the crown; the sashes are cut to the curve when built.
 */
export function windowSections(opening: OpeningElement): WindowSectionRect[] {
  const win = opening.type === "window" ? opening.window : undefined; // (a door may still carry the window it was before)
  if (!win) return [];
  const unit = windowUnitRect(opening, win);
  const fw = Math.min(win.frame.faceWidth, (unit.x1 - unit.x0) / 4, (unit.y1 - unit.y0) / 4);
  const inner = { x0: unit.x0 + fw, x1: unit.x1 - fw, y0: unit.y0 + fw, y1: unit.y1 - fw };
  const sections = win.layout.sections.length ? win.layout.sections : [{ proportion: 1, operable: false }];
  const columns = win.layout.direction === "columns";
  const fixed = win.preset === "fixed";
  const sliding = !fixed && win.movement.axis.startsWith("slide");
  const total = sections.reduce((sum, s) => sum + Math.max(0.01, s.proportion), 0);
  const span = columns ? inner.x1 - inner.x0 : inner.y1 - inner.y0;
  const count = sections.length;
  // Between sections: a mullion (its own width taken out of the span), or for sliders an overlap added to each sash.
  const between = sliding ? -Math.min(win.sash.faceWidth, span / (4 * count)) : windowMullion(win);
  const usable = span - between * (count - 1);
  const rects: WindowSectionRect[] = [];
  let at = 0;
  sections.forEach((section, index) => {
    const size = (usable * Math.max(0.01, section.proportion)) / total;
    const from = at, to = at + size;
    at = to + between;
    // Rows are listed from the top down; Y runs up.
    const rect = columns
      ? { x0: inner.x0 + from, x1: inner.x0 + to, y0: inner.y0, y1: inner.y1 }
      : { x0: inner.x0, x1: inner.x1, y0: inner.y1 - to, y1: inner.y1 - from };
    let own: WindowSectionRect["axis"] = section.operable && !fixed ? sashHingeAxis(win, index) : "none";
    if (own === "slide-up" && !columns && index < count - 1) own = "slide-down"; // an upper sash comes down
    if (columns && count > 1) {
      if (own === "slide-right" && index === count - 1) own = "slide-left";
      if (own === "slide-left" && index === 0) own = "slide-right";
    }
    rects.push({ index, ...rect, operable: own !== "none", axis: own });
  });
  return rects;
}

const windowMullion = (win: WindowSpec): number => Math.max(0.01, win.frame.faceWidth * 0.75);

/** A window unit: the fixed frame (with mullions), a sash per layout section with its glass and grille, and the hardware. */
function buildWindow(opening: OpeningElement, win: WindowSpec, wall: WallElement): THREE.Object3D {
  const group = unitGroup(opening, wall);
  const unit = windowUnitRect(opening, win);
  const z = windowFrameZ(win, wall);
  const fw = Math.min(win.frame.faceWidth, (unit.x1 - unit.x0) / 4, (unit.y1 - unit.y0) / 4);
  const frameColor = win.frame.color ?? FRAME_MATERIALS[win.frame.material]?.color ?? COLORS.paint;
  const frameMaterial = paintMaterial(`Window Frame (${FRAME_MATERIALS[win.frame.material]?.label ?? win.frame.material})`, frameColor);
  const hardware = metalMaterial("Window Hardware");
  const sections = windowSections(opening);
  const sliding = sections.some((s) => s.axis.startsWith("slide"));
  const columns = win.layout.direction === "columns";

  // Under a curved head: the curve at the frame's outer edge, at its inner edge (where the sashes sit), and
  // - per sash, below - at the sash's inner edge (where the glass is).
  const head = headOf(opening);
  const inset = opening.width / 2 - unit.x1; // how far the unit is inside the rough opening
  const capAt = (more: number): Cap | null => (head ? { edge: head.at(inset + more), bends: head.bends(inset + more) } : null);
  const outerCap = capAt(0), innerCap = capAt(fw);

  // The frame: the fixed perimeter of the unit, plus a mullion between sections that do not slide past each other.
  const frame = ringFrame(new Solid(), unit.x0, unit.x1, unit.y0, unit.y1, fw, fw, fw, z.min, z.max, outerCap, innerCap);
  if (!sliding) for (let i = 0; i + 1 < sections.length; i++) {
    const a = sections[i], b = sections[i + 1];
    if (columns) slab(frame, a.x1, a.y0, z.min, b.x0, a.y1, z.max, innerCap);
    else slab(frame, a.x0, b.y1, z.min, a.x1, a.y0, z.max, innerCap);
  }
  group.add(part("frame", frame, frameMaterial));

  const st = Math.min(Math.max(0.008, win.sash.thickness), (z.max - z.min) * (sliding ? 0.48 : 0.9));
  const amount = openAmount(win.movement);
  const frameHardware = new Solid(), frameHandles = new Solid();
  for (const s of sections) {
    const w = s.x1 - s.x0, h = s.y1 - s.y0;
    // Sliding sashes ride in two tracks: the one that moves (or, stacked, the lower one) on the interior track.
    const interiorTrack = columns ? s.index % 2 === 0 : (sections.length - 1 - s.index) % 2 === 0;
    const zs = sliding ? z.center + (interiorTrack ? 1 : -1) * st * 0.52 : z.center;
    // The pivot: the hinge line of a swinging sash (on its exterior edge: casements and awnings open outward;
    // a bottom-hinged hopper tilts in, so its hinge is on the interior edge), or the sash's closed corner.
    const pivot = new THREE.Vector3(s.axis === "hinge-right" ? s.x1 : s.x0, s.axis === "hinge-top" ? s.y1 : s.y0,
      s.axis === "hinge-bottom" ? zs + st / 2 : s.axis.startsWith("hinge") ? zs - st / 2 : zs);
    const sash = new THREE.Group();
    sash.name = `sash-${s.index + 1}`;
    sash.position.copy(pivot);
    sash.userData.layer = "finish";
    sash.userData.moves = s.axis;
    const offset = new THREE.Vector3(s.x0, s.y0, zs).sub(pivot);
    const place = (mesh: THREE.Mesh) => { mesh.position.copy(offset); sash.add(mesh); };

    const sfw = Math.min(win.sash.faceWidth, w / 4, h / 4);
    // The curve over this sash, in the sash's own coordinates: at its outer edge and at its glass.
    const local = (cap: Cap | null): Cap | null => cap && { edge: shifted(cap.edge, s.x0, s.y0), bends: shiftedBends(cap.bends, s.x0) };
    const sashCap = local(innerCap), glassCap = local(capAt(fw + sfw));
    place(part(`sash-${s.index + 1}-frame`, ringFrame(new Solid(), 0, w, 0, h, sfw, sfw, sfw, -st / 2, st / 2, sashCap, glassCap), frameMaterial));
    const gw = w - 2 * sfw, gh = h - 2 * sfw, glassHalf = Math.min(0.009, st * 0.3);
    place(part(`glass-${s.index + 1}`, slab(new Solid(), sfw, sfw, -glassHalf, w - sfw, h - sfw, glassHalf, glassCap), glassMaterial(win.glazing, gw, gh)));
    const grille = grilleBars(win.grille, gw, gh, glassHalf + 0.004, glassCap ? shifted(glassCap.edge, sfw, sfw) : undefined);
    if (grille) { const mesh = part(`grille-${s.index + 1}`, grille, frameMaterial); place(mesh); mesh.position.add(new THREE.Vector3(sfw, sfw, 0)); }

    // Hardware. What a latch or handle looks like is the window's choice; where it goes follows how this sash moves.
    if (s.operable) {
      const latch = new Solid(), handle = new Solid();
      const zFace = st / 2; // the sash's interior face
      if (s.axis === "slide-up") {
        // On the meeting rail (the top rail of the lower sash), and the lift on the bottom rail.
        const xs = win.latch === "double-cam" || win.latch === "awning-lock" ? [w * 0.25, w * 0.75] : [w / 2];
        for (const x of xs) latchShape(latch, win.latch, x, h - sfw / 2, zFace, "x");
        handleShape(handle, win.handle, w / 2, sfw / 2, zFace, "x", w);
      } else if (s.axis === "slide-left" || s.axis === "slide-right") {
        // On the stile that closes against the jamb: the one away from the way it slides.
        const x = s.axis === "slide-right" ? sfw / 2 : w - sfw / 2;
        const ys = win.latch === "double-cam" || win.latch === "awning-lock" ? [h * 0.3, h * 0.7] : [h / 2 + 3 * IN];
        for (const y of ys) latchShape(latch, win.latch, x, y, zFace, "y");
        handleShape(handle, win.handle, x, h / 2 - 3 * IN, zFace, "y", h);
      } else if (s.axis.startsWith("hinge")) {
        // A swinging sash is locked and cranked from the frame, which stays put when it opens.
        const zf = z.max;
        if (s.axis === "hinge-left" || s.axis === "hinge-right") {
          const x = s.axis === "hinge-left" ? s.x1 + fw * 0.35 : s.x0 - fw * 0.35;
          const ys = win.latch === "double-cam" || win.latch === "awning-lock" ? [s.y0 + h * 0.3, s.y0 + h * 0.7] : [s.y0 + h / 2];
          for (const y of ys) latchShape(frameHardware, win.latch, x, y, zf, "y");
        } else {
          const y = s.axis === "hinge-top" ? s.y0 - fw * 0.35 : s.y1 + fw * 0.35;
          const xs = win.latch === "single-cam" || win.latch === "casement-lock" ? [s.x0 + w / 2] : [s.x0 + w * 0.2, s.x0 + w * 0.8];
          for (const x of xs) latchShape(frameHardware, win.latch, x, y, zf, "x");
        }
        const low = s.axis === "hinge-bottom" ? s.y1 + fw * 0.5 : s.y0 - fw * 0.5;
        handleShape(frameHandles, win.handle, s.x0 + w / 2, low, zf, "x", w);
      }
      if (!latch.empty) place(part("latch", latch, hardware));
      if (!handle.empty) place(part("handle", handle, hardware));
    }

    // The preview: how far open it is shown.
    const degrees = THREE.MathUtils.degToRad(amount);
    if (s.axis === "hinge-left") sash.rotation.y = degrees;
    else if (s.axis === "hinge-right") sash.rotation.y = -degrees;
    else if (s.axis === "hinge-top" || s.axis === "hinge-bottom") sash.rotation.x = degrees;
    else if (s.axis === "slide-up") sash.position.y += Math.min(1, amount) * h;
    else if (s.axis === "slide-down") sash.position.y -= Math.min(1, amount) * h;
    else if (s.axis === "slide-left") sash.position.x -= Math.min(1, amount) * w;
    else if (s.axis === "slide-right") sash.position.x += Math.min(1, amount) * w;
    group.add(sash);
  }
  if (!frameHardware.empty) group.add(part("latch", frameHardware, hardware));
  if (!frameHandles.empty) group.add(part("handle", frameHandles, hardware));

  const root = new THREE.Group();
  root.name = "window";
  root.add(group);
  return root;
}

/**
 * Grille bars over a pane `width` x `height` (origin at its bottom-left corner), or null for none.
 * `top` is the pane's top edge when it is curved (under an arched head): every bar stops at it.
 */
function grilleBars(pattern: WindowSpec["grille"], width: number, height: number, halfDepth: number, top?: Edge): Solid | null {
  if (pattern === "none" || width <= 0.1 || height <= 0.1) return null;
  const bar = 0.75 * IN, bars = new Solid();
  /** The stretch of a horizontal line at height y that lies under the curved top (the curve only comes down toward the sides). */
  const under = (y: number): [number, number] | null => {
    if (!top) return [0, width];
    const steps = 48, inside = Array.from({ length: steps + 1 }, (_, i) => (width * i) / steps).filter((x) => top(x) >= y);
    return inside.length > 1 ? [inside[0], inside[inside.length - 1]] : null;
  };
  const vertical = (x: number, y0 = 0, y1 = height) => {
    const to = top ? Math.min(y1, top(x - bar / 2), top(x + bar / 2)) : y1;
    if (to > y0) bars.box(x - bar / 2, y0, -halfDepth, x + bar / 2, to, halfDepth);
  };
  const horizontal = (y: number) => {
    const span = under(y + bar / 2);
    if (span) bars.box(span[0], y - bar / 2, -halfDepth, span[1], y + bar / 2, halfDepth);
  };
  const lites = (size: number, each: number) => Math.min(6, Math.max(2, Math.round(size / each)));
  if (pattern === "colonial") {
    const cols = lites(width, 10 * IN), rows = lites(height, 13 * IN);
    for (let i = 1; i < cols; i++) vertical((width * i) / cols);
    for (let i = 1; i < rows; i++) horizontal((height * i) / rows);
  } else if (pattern === "prairie") {
    const inset = Math.min(7 * IN, Math.min(width, height) * 0.28);
    vertical(inset); vertical(width - inset); horizontal(inset); horizontal(height - inset);
  } else if (pattern === "top-row") {
    const y = height - Math.min(12 * IN, height * 0.3), cols = lites(width, 10 * IN);
    horizontal(y);
    for (let i = 1; i < cols; i++) vertical((width * i) / cols, y);
  } else if (pattern === "diamond") {
    // Two sets of diagonals; each line is cut to the pane.
    const step = 8 * IN * Math.SQRT2;
    for (const slope of [1, -1]) {
      for (let c = -Math.ceil(height / step) * step; c < width + height; c += step) {
        // the line x - slope * y = c (slope 1) or x + y = c (slope -1), from y = 0 to y = height
        const at = (y: number): Vec2 => [slope === 1 ? c + y : c - y, y];
        const clipped = clipUnder(clipSegment(at(0), at(height), width), top);
        if (clipped) bars.bar(clipped[0], clipped[1], bar * 0.7, -halfDepth, halfDepth);
      }
    }
  }
  return bars.empty ? null : bars;
}

/** Cut a segment (already within 0..height in Y) to 0 <= x <= width. */
function clipSegment(a: Vec2, b: Vec2, width: number): [Vec2, Vec2] | null {
  const dx = b[0] - a[0];
  let t0 = 0, t1 = 1;
  if (Math.abs(dx) < 1e-9) return a[0] < 0 || a[0] > width ? null : [a, b];
  const ta = (0 - a[0]) / dx, tb = (width - a[0]) / dx;
  t0 = Math.max(t0, Math.min(ta, tb));
  t1 = Math.min(t1, Math.max(ta, tb));
  if (t1 - t0 < 1e-3) return null;
  const at = (t: number): Vec2 => [a[0] + dx * t, a[1] + (b[1] - a[1]) * t];
  return [at(t0), at(t1)];
}

/** Cut a segment to the part that lies under a curved top edge (the region under it is convex, so that is one stretch). */
function clipUnder(segment: [Vec2, Vec2] | null, top?: Edge): [Vec2, Vec2] | null {
  if (!segment || !top) return segment;
  const [a, b] = segment, steps = 32;
  const at = (t: number): Vec2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const inside = Array.from({ length: steps + 1 }, (_, i) => i / steps).filter((t) => { const p = at(t); return p[1] <= top(p[0]); });
  return inside.length > 1 ? [at(inside[0]), at(inside[inside.length - 1])] : null;
}

/**
 * One window latch, mounted on an interior-facing surface at (x, y, z) and lying along the rail ("x") or
 * stile ("y") it is on. A cam latch is a low base with a turning lever; a casement lock is a tall plate with
 * a lever that folds down; an awning lock is a short hooked lever.
 */
function latchShape(solid: Solid, latch: WindowSpec["latch"], x: number, y: number, z: number, along: "x" | "y"): void {
  if (latch === "none") return;
  const local = new Solid();
  if (latch === "single-cam" || latch === "double-cam") {
    local.box(-1.25 * IN, -0.4 * IN, 0, 1.25 * IN, 0.4 * IN, 0.35 * IN);
    local.rod(new THREE.Vector3(0, 0, 0.3 * IN), new THREE.Vector3(0, 0, 0.6 * IN), 0.38 * IN);
    local.bar([0, 0], [1.3 * IN, 0.55 * IN], 0.4 * IN, 0.5 * IN, 0.75 * IN);
  } else if (latch === "casement-lock") {
    local.box(-2.25 * IN, -0.45 * IN, 0, 2.25 * IN, 0.45 * IN, 0.3 * IN);
    local.box(-1.9 * IN, -0.28 * IN, 0.3 * IN, 0.6 * IN, 0.28 * IN, 0.75 * IN);
    local.rod(new THREE.Vector3(0.6 * IN, 0, 0.1 * IN), new THREE.Vector3(0.6 * IN, 0, 0.8 * IN), 0.32 * IN);
  } else {
    local.box(-0.9 * IN, -0.4 * IN, 0, 0.9 * IN, 0.4 * IN, 0.3 * IN);
    local.bar([-0.2 * IN, 0], [1.4 * IN, 0], 0.35 * IN, 0.3 * IN, 0.65 * IN);
    local.box(1.1 * IN, -0.18 * IN, 0.3 * IN, 1.4 * IN, 0.18 * IN, 1.0 * IN);
  }
  mount(solid, local, x, y, z, along);
}

/** One window handle: a lift rail (a long lip), finger lifts (two short lips), a crank operator, or a pull. */
function handleShape(solid: Solid, handle: WindowSpec["handle"], x: number, y: number, z: number, along: "x" | "y", span: number): void {
  if (handle === "none") return;
  const local = new Solid();
  if (handle === "lift-rail") {
    const half = Math.max(2 * IN, span * 0.35);
    local.box(-half, -0.2 * IN, 0, half, 0.2 * IN, 0.6 * IN);
    local.box(-half, 0.2 * IN, 0.4 * IN, half, 0.45 * IN, 0.6 * IN);
  } else if (handle === "finger-lifts") {
    for (const at of [-span * 0.25, span * 0.25]) {
      local.box(at - 1 * IN, -0.2 * IN, 0, at + 1 * IN, 0.2 * IN, 0.5 * IN);
      local.box(at - 1 * IN, 0.2 * IN, 0.3 * IN, at + 1 * IN, 0.4 * IN, 0.5 * IN);
    }
  } else if (handle === "crank") {
    local.box(-1.1 * IN, -0.5 * IN, 0, 1.1 * IN, 0.5 * IN, 0.55 * IN);
    local.rod(new THREE.Vector3(0, 0, 0.5 * IN), new THREE.Vector3(0, 0, 1.0 * IN), 0.3 * IN);
    local.bar([0, 0], [2.4 * IN, 0.7 * IN], 0.35 * IN, 0.85 * IN, 1.1 * IN);
    local.rod(new THREE.Vector3(2.4 * IN, 0.7 * IN, 1.0 * IN), new THREE.Vector3(2.4 * IN, 0.7 * IN, 1.9 * IN), 0.3 * IN);
  } else {
    local.rod(new THREE.Vector3(-2 * IN, 0, 0.9 * IN), new THREE.Vector3(2 * IN, 0, 0.9 * IN), 0.22 * IN);
    for (const at of [-1.6 * IN, 1.6 * IN]) local.rod(new THREE.Vector3(at, 0, 0), new THREE.Vector3(at, 0, 0.9 * IN), 0.18 * IN);
  }
  mount(solid, local, x, y, z, along);
}

/** Put a piece of hardware drawn along X at the origin onto a surface point, lying along X or turned up along Y. */
function mount(solid: Solid, local: Solid, x: number, y: number, z: number, along: "x" | "y"): void {
  const m = along === "y" ? new THREE.Matrix4().makeRotationZ(Math.PI / 2) : new THREE.Matrix4();
  m.setPosition(x, y, z);
  solid.merge(local.transform(m));
}

// ---------- doors ----------

interface DoorLayout {
  /** UNIT X of the leaves' span, and of the whole frame (with sidelights). */
  leafLeft: number; leafRight: number; frameLeft: number; frameRight: number;
  jamb: number;
  /** UNIT Y: bottom and top of the leaves, top of the transom glass (= leafTop without one), top of the head jamb. */
  leafBottom: number; leafTop: number; transomTop: number; headTop: number;
  sidelightLeft: boolean; sidelightRight: boolean; sidelightWidth: number;
}

/** Where the parts of a door unit are. The leaves' span comes from the document (doorLeaves), so the mesh and the rules agree. */
function doorLayout(opening: OpeningElement, door: DoorSpec, wall: WallElement): DoorLayout {
  const s = faceSign(wall, "interior");
  const toUnit = (x: number) => (x - opening.distanceAlongWall) * s;
  const edges = doorLeaves(wall, opening).flatMap((l) => [toUnit(l.hingeX), toUnit(l.freeX)]);
  const f = door.frame;
  const jamb = Math.max(0.003, f.jambThickness);
  const leafLeft = Math.min(...edges), leafRight = Math.max(...edges);
  const sidelightLeft = f.sidelight === "left" || f.sidelight === "both";
  const sidelightRight = f.sidelight === "right" || f.sidelight === "both";
  const sidelightWidth = Math.max(0.02, f.sidelightWidth);
  const frameLeft = leafLeft - jamb - (sidelightLeft ? sidelightWidth + jamb : 0);
  const frameRight = leafRight + jamb + (sidelightRight ? sidelightWidth + jamb : 0);
  const leafBottom = DOOR_UNDERCUT;
  const sides = { leafLeft, leafRight, jamb, frameLeft, frameRight, leafBottom, sidelightLeft, sidelightRight, sidelightWidth };
  const head = headOf(opening);
  if (head) {
    // Under a curved head the frame follows the curve, as far inside it as it is inside the opening's sides.
    // Without a transom the leaves run up to the frame and are cut to the curve (the crown gives their
    // height); with one they stay square below the spring line and the transom takes the whole curve.
    const headTop = opening.height - Math.max(0, opening.width / 2 - (frameRight - frameLeft) / 2);
    const transomTop = headTop - jamb;
    const leafTop = f.transom === "none" ? transomTop
      : Math.max(leafBottom + 0.05, Math.min(leafBottom + door.unitHeight, head.spring - jamb));
    return { ...sides, leafTop, transomTop, headTop };
  }
  const clear = opening.height - DOOR_SHIM;
  // A fixed and an operable transom are drawn the same for now.
  const transom = f.transom !== "none" ? Math.max(0.02, f.transomHeight) + jamb : 0;
  const leafTop = Math.max(leafBottom + 0.05, Math.min(leafBottom + door.unitHeight, clear - jamb - transom));
  return { ...sides, leafTop, transomTop: leafTop + transom, headTop: leafTop + transom + jamb };
}

/** What a door's leaves are made of: its leaf material in its color, with the grain of a stained wood running up the leaf. */
function leafMaterial(door: DoorSpec): THREE.Material {
  const label = `Door Leaf (${DOOR_MATERIALS[door.leafMaterial]?.label ?? "Painted"})`;
  const pattern = doorLeafPattern(door), color = doorLeafColor(door);
  // width = height = 1: the leaf's UVs are in meters (planarUVs), so the pattern comes out at real size.
  return pattern === "smooth" ? paintMaterial(label, color) : surfaceMaterial(pattern, color, 1, 1, 1, 0, label);
}

/**
 * A door: frame (jambs, head, stops), leaves, sidelights, transom, threshold, track, casing, hardware.
 * Three looks: the leaves (leaf material and color), the frame - jambs, stops, the frames of sidelights and
 * transom, and the casing (frame color) - and the hardware (its finish).
 */
function buildDoor(opening: OpeningElement, door: DoorSpec, wall: WallElement): THREE.Object3D[] {
  const group = unitGroup(opening, wall);
  const L = doorLayout(opening, door, wall);
  const half = wall.thickness / 2, f = door.frame, jamb = L.jamb;
  const paint = paintMaterial("Door Frame", doorFrameColor(door));
  const leafLook = leafMaterial(door);
  const hardware = metalMaterial("Door Hardware", hardwareColor(door));
  const s = faceSign(wall, "interior");
  const toUnit = (x: number) => (x - opening.distanceAlongWall) * s;
  const swing = door.swing === "exterior" ? -1 : 1; // UNIT Z of the side a swinging leaf opens toward
  const t = Math.min(Math.max(0.01, door.leafThickness), wall.thickness);
  const surface = door.operation === "sliding" && door.leaves !== "panel-fixed"; // hung on the wall's face, barn-door style
  const patio = door.operation === "sliding" && door.leaves === "panel-fixed";

  // Under a curved head: the curve at the frame's outer edge, and further in - at the inside of the jamb,
  // where the leaves and lites end, and past that for their rails and glass. The frame is centered in the
  // opening, so one inset serves both sides.
  const head = headOf(opening);
  const frameInset = Math.max(0, opening.width / 2 - (L.frameRight - L.frameLeft) / 2);
  const capAt = (more: number): Cap | null => (head ? { edge: head.at(frameInset + more), bends: head.bends(frameInset + more) } : null);
  const frameCap = capAt(0), clearCap = capAt(jamb);
  // Leaves are cut to the curve only when they reach it: not under a transom, and not a leaf hung on the wall's face.
  const shapedLeaves = !!head && f.transom === "none" && !surface;

  // ----- frame -----
  const frame = ringFrame(new Solid(), L.frameLeft, L.frameRight, 0, L.headTop, jamb, 0, jamb, -half, half, frameCap, clearCap);
  // A mullion between the door and each sidelight, up to the head (or to the transom bar, which runs across them all).
  if (L.sidelightLeft) slab(frame, L.leafLeft - jamb, 0, -half, L.leafLeft, L.leafTop, half, clearCap);
  if (L.sidelightRight) slab(frame, L.leafRight, 0, -half, L.leafRight + jamb, L.leafTop, half, clearCap);
  if (f.transom !== "none") frame.box(L.frameLeft + jamb, L.leafTop, -half, L.frameRight - jamb, L.leafTop + jamb, half);
  if (door.operation === "hinged") {
    // Stops: the strips the closed leaf rests against, on the side it does not swing to.
    const stop = 0.375 * IN, zA = swing * (half - t), zB = swing * (half - t - 1.25 * IN);
    const shaped = shapedLeaves ? clearCap : null;
    ringFrame(frame, L.leafLeft, L.leafRight, 0, L.leafTop, stop, 0, stop, zA, zB, shaped, shaped && capAt(jamb + stop));
  }
  group.add(part("jamb", frame, paint));

  // ----- sidelights and transom: fixed glazed panels in the frame -----
  const lite = (name: string, x0: number, x1: number, y0: number, y1: number) => {
    const stile = Math.min(1.5 * IN, (x1 - x0) / 4, (y1 - y0) / 4), zh = Math.min(t, 1.375 * IN) / 2;
    const glassCap = capAt(jamb + stile);
    group.add(part(name, ringFrame(new Solid(), x0, x1, y0, y1, stile, stile, stile, -zh, zh, clearCap, glassCap), paint));
    group.add(part(`${name}-glass`, slab(new Solid(), x0 + stile, y0 + stile, -0.009, x1 - stile, y1 - stile, 0.009, glassCap),
      glassMaterial(door.glazing, x1 - x0 - 2 * stile, y1 - y0 - 2 * stile)));
  };
  if (L.sidelightLeft) lite("sidelight-left", L.frameLeft + jamb, L.leafLeft - jamb, 0, L.leafTop);
  if (L.sidelightRight) lite("sidelight-right", L.leafRight + jamb, L.frameRight - jamb, 0, L.leafTop);
  if (f.transom !== "none") lite("transom", L.frameLeft + jamb, L.frameRight - jamb, L.leafTop + jamb, L.transomTop);

  // ----- threshold -----
  const threshold = thresholdSolid(f.threshold, L.frameLeft + jamb, L.frameRight - jamb, half);
  if (threshold) group.add(part("threshold", threshold, metalMaterial(f.threshold === "adjustable-sill" ? "Aluminum Sill" : "Threshold",
    f.threshold === "adjustable-sill" ? COLORS.aluminum : COLORS.threshold)));

  // ----- leaves -----
  const amount = openAmount(door.movement);
  const leafHeight = L.leafTop - L.leafBottom;
  const leaves = doorLeaves(wall, opening);
  const track = new Solid();
  let reach = { min: L.leafLeft, max: L.leafRight }; // how far a surface-hung leaf travels: the track covers it
  for (const leaf of leaves) {
    const hingeX = toUnit(leaf.hingeX), freeX = toUnit(leaf.freeX);
    const dir = Math.sign(freeX - hingeX) || 1; // from the pivot edge toward the free edge
    const name = !leaf.moving ? "leaf-fixed" : leaf.active ? "leaf-active" : "leaf-inactive";
    const pivot = new THREE.Group();
    pivot.name = name;
    pivot.userData.layer = "finish";
    // Where the slab sits across the wall (UNIT Z of its middle), relative to the pivot line.
    let pivotZ = 0, slabZ = 0;
    if (door.operation === "hinged" || door.operation === "bifold") { pivotZ = swing * half; slabZ = -swing * t / 2; }
    else if (surface) { pivotZ = half + 0.5 * IN + t / 2; }
    else if (patio) { pivotZ = (leaf.moving ? 1 : -1) * (t / 2 + 0.002); }
    pivot.position.set(hingeX, L.leafBottom, pivotZ);
    const withHardware = leaf.moving;
    /** The curve over a leaf panel whose pivot edge is at UNIT x `from`, in the panel's own coordinates (u from that edge, y from the leaf's bottom). */
    const leafHead = (from: number): LeafHead | undefined => (shapedLeaves && head ? {
      at: (more) => shifted(head.at(frameInset + jamb + more), from, L.leafBottom, dir),
      bends: (more) => shiftedBends(head.bends(frameInset + jamb + more), from, dir),
    } : undefined);
    const handleOptions: LeafHardware = {
      handle: withHardware ? f.handle : "none",
      // Only the active leaf latches; the other leaf of a pair has a matching dummy handle.
      lockset: leaf.active && withHardware ? f.lockset : "dummy",
      peephole: f.peephole && leaf.active,
    };
    if (door.operation === "bifold" && leaf.moving) {
      // Two panels: the first turns about the jamb pivot, the second is hinged to it and folds back so its
      // far edge stays on the track.
      const panelWidth = leaf.width / 2, angle = THREE.MathUtils.degToRad(Math.min(89, amount));
      const turn = -angle * dir * swing;
      addLeafPanels(pivot, name, panelWidth, leafHeight, t, dir, slabZ, door, leafLook, hardware, { handle: "none", lockset: "dummy", peephole: false }, leafHead(hingeX));
      const fold = new THREE.Group();
      fold.name = `${name}-fold`;
      fold.userData.layer = "finish";
      fold.position.set(dir * panelWidth, 0, 0);
      addLeafPanels(fold, `${name}-fold`, panelWidth, leafHeight, t, dir, slabZ, door, leafLook, hardware,
        // The pull goes on the second panel beside the fold, where a hand draws the fold out.
        { ...handleOptions, lockset: "dummy", peephole: false, at: Math.max(panelWidth / 2, panelWidth - 3 * IN), oneSide: swing },
        leafHead(hingeX + dir * panelWidth));
      fold.rotation.y = -2 * turn;
      pivot.add(fold);
      pivot.rotation.y = turn;
    } else {
      addLeafPanels(pivot, name, leaf.width, leafHeight, t, dir, slabZ, door, leafLook, hardware, handleOptions, leafHead(hingeX));
      if (leaf.moving) {
        if (door.operation === "hinged") pivot.rotation.y = -THREE.MathUtils.degToRad(amount) * dir * swing;
        else {
          // Sliding and pocket leaves travel toward their trailing edge and on past it.
          const travel = -dir * Math.min(1, amount) * leaf.width;
          pivot.position.x += travel;
          const far = hingeX - dir * Math.min(1, Math.max(0, door.movement.maxTravel)) * leaf.width;
          reach = { min: Math.min(reach.min, far), max: Math.max(reach.max, far) };
        }
      }
      if (surface && leaf.moving) {
        // Hanger straps that carry the leaf on the track; they ride with it.
        const hangers = new Solid();
        for (const u of [leaf.width * 0.2, leaf.width * 0.8])
          hangers.box(dir * u - 0.75 * IN, leafHeight - 4 * IN, t / 2, dir * u + 0.75 * IN, leafHeight + 3 * IN, t / 2 + 0.25 * IN);
        pivot.add(part(`${name}-hangers`, hangers, metalMaterial("Door Track", COLORS.track)));
      }
    }
    group.add(pivot);
  }

  // ----- track -----
  if (surface) track.box(reach.min - 2 * IN, L.leafTop + 1.5 * IN, half, reach.max + 2 * IN, L.leafTop + 3.25 * IN, half + 0.5 * IN + t);
  else if (door.operation !== "hinged") {
    // In the head of the frame (and, for a sliding panel beside a fixed one, on the sill too).
    track.box(L.leafLeft, L.leafTop, -t * (patio ? 1.1 : 0.6), L.leafRight, L.leafTop + Math.min(jamb, 0.5 * IN) * 0.6, t * (patio ? 1.1 : 0.6));
    if (patio) track.box(L.leafLeft, 0, -t * 1.1, L.leafRight, L.leafBottom * 0.8, t * 1.1);
  }
  if (!track.empty) group.add(part("track", track, metalMaterial("Door Track", COLORS.track)));

  // ----- casing (wall-local; it follows a curved head by itself) -----
  const parts: THREE.Object3D[] = [group];
  for (const role of ["interior", "exterior"] as const) {
    const section = casingSection(f.casing[role], Math.max(0.01, f.casing.width));
    if (section) parts.push(casingOnFace(opening, wall, role, f.casing.width, DOOR_SHIM + jamb - CASING_REVEAL, section, paint));
  }
  return parts;
}

/** A threshold between two jambs, in UNIT coordinates, or null for none. */
function thresholdSolid(kind: DoorSpec["frame"]["threshold"], x0: number, x1: number, half: number): Solid | null {
  if (kind === "none" || x1 - x0 < 0.01) return null;
  const solid = new Solid();
  if (kind === "flat") return solid.box(x0, 0, -half, x1, 0.25 * IN, half);
  // Shapes with a slope are drawn as a cross-section (Z across the wall, Y up) pushed along the opening.
  const section: Vec2[] = kind === "saddle"
    // A saddle: a low hump, beveled on both sides.
    ? [[-half, 0], [half, 0], [half * 0.45, 0.5 * IN], [-half * 0.45, 0.5 * IN]]
    // An adjustable sill: a sloped nose running out past the exterior face, with a raised cap under the door.
    : [[-half - 1.5 * IN, 0], [half, 0], [half, 0.4 * IN], [0.9 * IN, 0.4 * IN], [0.9 * IN, 0.45 * IN], [-0.9 * IN, 0.45 * IN], [-0.9 * IN, 0.4 * IN], [-half - 1.5 * IN, 0.1 * IN]];
  const shape = new THREE.Shape(section.map(([z, y]) => new THREE.Vector2(-z, y)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: x1 - x0, bevelEnabled: false });
  // The shape was drawn in (-Z, Y) and extruded along +Z: turn it so the extrusion runs along +X and Z is Z again.
  g.rotateY(Math.PI / 2);
  g.translate(x0, 0, 0);
  return solid.add(g);
}

interface LeafHardware {
  handle: DoorSpec["frame"]["handle"];
  lockset: DoorSpec["frame"]["lockset"];
  peephole: boolean;
  /** Distance of the handle from the free edge (the backset); 2 3/4 in by default. */
  at?: number;
  /** Only put the handle on this side (UNIT Z sign). */
  oneSide?: number;
}

/**
 * The curved head over one leaf, in the leaf's own coordinates (u from its pivot edge, y from its bottom):
 * the curve `more` inside the leaf's top edge, and where it bends.
 */
interface LeafHead { at(more: number): Edge; bends(more: number): number[] }

/**
 * The meshes of one leaf (or one panel of a bi-fold), added to its pivot object. The slab runs from the
 * pivot line (x = 0) to `dir * width`, from y = 0 to `height`, centered on z = `slabZ`. Under a curved
 * `head` the leaf is cut to it: its stiles run up to the curve, its top rail follows it, and the panels or
 * glass under the rail are cut to the rail's lower edge (`height` is then the height to the crown).
 */
function addLeafPanels(parent: THREE.Object3D, name: string, width: number, height: number, t: number, dir: number, slabZ: number,
  door: DoorSpec, paint: THREE.Material, hardware: THREE.Material, options: LeafHardware, head?: LeafHead): void {
  const X = (u: number) => dir * u; // u runs from the pivot edge (0) to the free edge (width)
  const z0 = slabZ - t / 2, z1 = slabZ + t / 2;
  const leaf = new Solid();
  const glass = new Solid();
  let glassSize: [number, number] = [1, 1];
  const stile = Math.min(4.5 * IN, width * 0.22), topRail = Math.min(4.5 * IN, height * 0.1), bottomRail = Math.min(8 * IN, height * 0.14);
  // The solids are built in X (= dir * u), so the curve is handed over in X too.
  const capAt = (more: number): Cap | null => (head ? { edge: (x) => head.at(more)(x * dir), bends: head.bends(more).map((u) => u * dir) } : null);
  const edgeCap = capAt(0), fieldCap = capAt(topRail);
  /** A piece of the slab. Everything inside the rails (panels, glass, inner rails) stops at the top rail's lower edge; the stiles and a flush leaf run to the leaf's own edge. */
  const box = (u0: number, y0: number, u1: number, y1: number, za = z0, zb = z1, cap: Cap | null = fieldCap) => slab(leaf, X(u0), y0, za, X(u1), y1, zb, cap);
  /** The frame of stiles and rails round a field. */
  const rails = () => {
    box(0, 0, stile, height, z0, z1, edgeCap); box(width - stile, 0, width, height, z0, z1, edgeCap);
    box(stile, 0, width - stile, bottomRail, z0, z1, null);
    if (edgeCap && fieldCap) leaf.between(X(stile), X(width - stile), (x) => Math.min(height - topRail, fieldCap.edge(x)), (x) => Math.min(height, edgeCap.edge(x)), [...edgeCap.bends, ...fieldCap.bends], z0, z1);
    else box(stile, height - topRail, width - stile, height, z0, z1, null);
  };
  /** A raised panel: a thin field with a thicker center. */
  const raisedPanel = (u0: number, y0: number, u1: number, y1: number) => {
    const thin = t * 0.12, raised = t * 0.36, margin = Math.min(1.5 * IN, (u1 - u0) / 4, (y1 - y0) / 4);
    box(u0, y0, u1, y1, slabZ - thin, slabZ + thin);
    box(u0 + margin, y0 + margin, u1 - margin, y1 - margin, slabZ - raised, slabZ + raised);
  };
  const pane = (u0: number, y0: number, u1: number, y1: number) => {
    slab(glass, X(u0), y0, slabZ - 0.008, X(u1), y1, slabZ + 0.008, fieldCap);
    glassSize = [u1 - u0, y1 - y0];
  };
  const design = width < 0.2 || height < 0.5 ? "flush" : door.leafDesign;
  if (design === "flush") box(0, 0, width, height, z0, z1, edgeCap);
  else if (design === "full-lite") { rails(); pane(stile, bottomRail, width - stile, height - topRail); }
  else if (design === "half-lite") {
    // Glass above the lock rail, a raised panel below it.
    rails();
    const lockRail = Math.min(height * 0.45, 38 * IN), rail = Math.min(stile, 4.5 * IN);
    box(stile, lockRail - rail / 2, width - stile, lockRail + rail / 2);
    raisedPanel(stile, bottomRail, width - stile, lockRail - rail / 2);
    pane(stile, lockRail + rail / 2, width - stile, height - topRail);
  } else {
    // Paneled: 2 (one over one), 4 (two by two) or 6 (two by three) raised panels between stiles and rails.
    rails();
    const count = door.panels === 2 || door.panels === 4 ? door.panels : 6;
    const cols = count === 2 || width < 0.45 ? 1 : 2;
    const rowShares = count === 6 ? [0.2, 0.45, 0.35] : [0.58, 0.42]; // from the top down
    const mid = Math.min(stile, 4 * IN);
    const fieldHeight = height - topRail - bottomRail - mid * (rowShares.length - 1);
    const fieldWidth = (width - 2 * stile - mid * (cols - 1)) / cols;
    let top = height - topRail;
    rowShares.forEach((share, row) => {
      const rowHeight = fieldHeight * share;
      for (let col = 0; col < cols; col++) {
        const u0 = stile + col * (fieldWidth + mid);
        raisedPanel(u0, top - rowHeight, u0 + fieldWidth, top);
        if (col > 0) box(u0 - mid, top - rowHeight, u0, top);
      }
      top -= rowHeight;
      if (row < rowShares.length - 1) { box(stile, top - mid, width - stile, top); top -= mid; }
    });
  }
  // (UVs in meters, so a stained leaf's grain runs evenly over all the pieces it is made of)
  parent.add(part(`${name}-slab`, planarUVs(leaf.build()), paint));
  if (!glass.empty) parent.add(part(`${name}-glass`, glass, glassMaterial(door.glazing, glassSize[0], glassSize[1])));

  // ----- hardware -----
  const backset = options.at ?? 2.75 * IN;
  const u = width > backset + 2 * IN ? width - backset : width / 2;
  // The handle's height above the bottom of the leaf is the door's own setting (on a leaf too short for it: mid-height).
  const handleAt = handleHeightOf(door);
  const y = handleAt < height - 2 * IN ? handleAt : height / 2;
  const sides = options.oneSide ? [Math.sign(options.oneSide)] : [1, -1];
  const handle = new Solid(), recess = new Solid(), lock = new Solid();
  for (const side of sides) {
    const zf = slabZ + side * t / 2; // the leaf's face on this side
    const out = (d: number) => zf + side * d;
    const rose = () => handle.rod(new THREE.Vector3(X(u), y, zf), new THREE.Vector3(X(u), y, out(0.3 * IN)), 1.3 * IN, 20);
    const neck = (length: number) => handle.rod(new THREE.Vector3(X(u), y, zf), new THREE.Vector3(X(u), y, out(length)), 0.45 * IN);
    /** How far the middle of the handle stands out: where a privacy button or key cylinder shows. */
    let hub = 0.3 * IN;
    const knob = () => { rose(); neck(1.6 * IN); handle.ball(new THREE.Vector3(X(u), y, out(2.0 * IN)), 1.1 * IN, 0.8); hub = 2.88 * IN; };
    const lever = () => {
      rose(); neck(2.0 * IN);
      // The lever points back toward the hinge side.
      handle.box(X(u + 0.4 * IN), y - 0.3 * IN, out(1.7 * IN), X(u - 4.4 * IN), y + 0.3 * IN, out(2.3 * IN));
      hub = 2.3 * IN;
    };
    // A handleset has its grip outside and a plain knob inside; "outside" is the exterior side of the wall.
    const kind = options.handle === "handleset" && side > 0 ? "knob" : options.handle;
    if (kind === "knob") knob();
    else if (kind === "lever") lever();
    else if (kind === "pull") {
      handle.rod(new THREE.Vector3(X(u), y - 5 * IN, out(1.6 * IN)), new THREE.Vector3(X(u), y + 5 * IN, out(1.6 * IN)), 0.4 * IN);
      for (const dy of [-3.5 * IN, 3.5 * IN]) handle.rod(new THREE.Vector3(X(u), y + dy, zf), new THREE.Vector3(X(u), y + dy, out(1.6 * IN)), 0.28 * IN);
      hub = 0;
    } else if (kind === "handleset") {
      handle.box(X(u - 1.25 * IN), y - 9 * IN, zf, X(u + 1.25 * IN), y + 3 * IN, out(0.3 * IN));
      handle.rod(new THREE.Vector3(X(u), y - 7.5 * IN, out(1.7 * IN)), new THREE.Vector3(X(u), y - 1.5 * IN, out(1.7 * IN)), 0.42 * IN);
      for (const dy of [-7.5 * IN, -1.5 * IN]) handle.rod(new THREE.Vector3(X(u), y + dy, zf), new THREE.Vector3(X(u), y + dy, out(1.7 * IN)), 0.3 * IN);
      handle.box(X(u - 0.5 * IN), y + 0.4 * IN, out(0.3 * IN), X(u + 0.5 * IN), y + 1.1 * IN, out(1.2 * IN)); // the thumb piece
    } else if (kind === "flush-pull") {
      handle.box(X(u - 1.1 * IN), y - 2.5 * IN, zf, X(u + 1.1 * IN), y + 2.5 * IN, out(0.06 * IN));
      recess.box(X(u - 0.7 * IN), y - 2.0 * IN, zf, X(u + 0.7 * IN), y + 2.0 * IN, out(0.08 * IN));
      hub = 0;
    }
    if (options.handle === "none") continue;
    // The lockset: what is added to the handle on each side.
    const interior = side > 0;
    // (beside a pull or a flush pull, which have no hub, it sits on the leaf below the handle)
    const center = (d: number) => new THREE.Vector3(X(u), hub > 0 ? y : y - 7 * IN, out(d));
    if (options.lockset === "privacy") {
      // A turn button inside; a small emergency-release hole (drawn as a pin) outside.
      if (interior) lock.rod(center(hub), center(hub + 0.35 * IN), 0.28 * IN);
      else lock.rod(center(hub), center(hub + 0.05 * IN), 0.1 * IN);
    }
    if ((options.lockset === "keyed-entry" || options.lockset === "deadbolt") ) {
      // A key cylinder outside, a thumb turn inside.
      if (!interior) lock.rod(center(hub), center(hub + 0.12 * IN), 0.36 * IN, 16);
      else lock.box(X(u - 0.12 * IN), center(0).y - 0.4 * IN, out(hub), X(u + 0.12 * IN), center(0).y + 0.4 * IN, out(hub + 0.4 * IN));
    }
    if (options.lockset === "deadbolt") {
      // A separate deadbolt above the handle.
      const yb = y + 5.5 * IN, at = (d: number) => new THREE.Vector3(X(u), yb, out(d));
      lock.rod(at(0), at(0.45 * IN), 1.25 * IN, 20);
      if (!interior) lock.rod(at(0.45 * IN), at(0.6 * IN), 0.5 * IN, 16);
      else lock.box(X(u - 0.15 * IN), yb - 0.6 * IN, out(0.45 * IN), X(u + 0.15 * IN), yb + 0.6 * IN, out(1.0 * IN));
    }
  }
  if (options.handle !== "none" && options.lockset !== "dummy") {
    // The latch: a faceplate on the leaf's edge with the bolt showing (a dummy handle has none).
    lock.box(X(width - 0.004), y - 1.1 * IN, slabZ - 0.5 * IN, X(width + 0.0015), y + 1.1 * IN, slabZ + 0.5 * IN);
    lock.box(X(width), y - 0.4 * IN, slabZ - 0.3 * IN, X(width + 0.006), y + 0.4 * IN, slabZ + 0.3 * IN);
    if (options.lockset === "deadbolt") lock.box(X(width - 0.004), y + 4.4 * IN, slabZ - 0.5 * IN, X(width + 0.0015), y + 6.6 * IN, slabZ + 0.5 * IN);
  }
  if (options.peephole && height > 64 * IN) {
    const yp = 60 * IN - DOOR_UNDERCUT;
    parent.add(part("peephole", new Solid().rod(new THREE.Vector3(X(width / 2), yp, z0 - 0.004), new THREE.Vector3(X(width / 2), yp, z1 + 0.004), 0.3 * IN, 16), hardware));
  }
  if (!handle.empty) parent.add(part("handle", handle, hardware));
  if (!recess.empty) parent.add(part("handle-recess", recess, new THREE.MeshStandardMaterial({ name: "Flush Pull Recess", color: COLORS.dark, roughness: 0.8 })));
  if (!lock.empty) parent.add(part("lockset", lock, hardware));
}

// ---------- plan marks: how a door or sash moves ----------

const MARK_COLOR = 0x2f5f9e;
/** The marks of a leaf or sash whose movement the rules flag (it sweeps into a wall or another door, its pocket is in the way). */
const MARK_FLAGGED_COLOR = 0xd32f2f;
/** Height of the marks above the wall's bottom: just clear of the floor. */
const MARK_HEIGHT = 0.02;

function markLines(name: string, segments: number[], y: number, flagged = false): THREE.LineSegments {
  const geometry = new THREE.BufferGeometry();
  const positions: number[] = [];
  for (let i = 0; i < segments.length; i += 2) positions.push(segments[i], y, segments[i + 1]);
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  const lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: flagged ? MARK_FLAGGED_COLOR : MARK_COLOR, name: flagged ? "Movement Mark (Flagged)" : "Movement Mark" }));
  lines.name = name;
  // An annotation: drawn in the Floorplan and 3D views, never picked, never exported to .glb.
  lines.userData.layer = "annotation";
  lines.userData.noExport = true;
  lines.raycast = () => {};
  return lines;
}

/**
 * The plan-view marks for an opening, in wall-local coordinates just above the floor: for each swinging
 * door leaf the arc its free edge sweeps to full travel and the leaf drawn fully open ("swing-arc"; a
 * bi-fold shows its folded panels), for each sliding or pocket leaf an arrow along its travel
 * ("travel-arrow"). A side-hinged window sash gets its arc at sill height. Null when nothing moves.
 * `flagged`: the rules flag this movement (see movementFlagged in index.ts) - the marks are drawn red.
 */
export function buildSwingMarks(opening: OpeningElement, wall: WallElement, flagged = false): THREE.Object3D | null {
  const group = new THREE.Group();
  group.name = "movement-marks";
  group.userData.layer = "annotation";
  group.userData.noExport = true;
  group.userData.flagged = flagged;
  const half = wall.thickness / 2;
  /** Plan segments (x, z pairs) of an arc about a pivot, from angle 0 (along `dir`) to `angle`, bulging toward `side`. */
  const arc = (out: number[], px: number, pz: number, radius: number, dir: number, side: number, angle: number) => {
    const steps = Math.max(4, Math.ceil(angle / (Math.PI / 36)));
    for (let i = 0; i < steps; i++) {
      const a = (angle * i) / steps, b = (angle * (i + 1)) / steps;
      out.push(px + dir * radius * Math.cos(a), pz + side * radius * Math.sin(a), px + dir * radius * Math.cos(b), pz + side * radius * Math.sin(b));
    }
  };
  const door = opening.type === "door" ? opening.door : undefined;
  if (door) {
    const swings: number[] = [], arrows: number[] = [];
    const side = faceSign(wall, door.swing);
    const interior = faceSign(wall, "interior");
    for (const leaf of doorLeaves(wall, opening)) {
      if (!leaf.moving) continue;
      const dir = Math.sign(leaf.freeX - leaf.hingeX) || 1;
      if (door.operation === "hinged") {
        const angle = THREE.MathUtils.degToRad(Math.min(180, Math.max(0, door.movement.maxTravel)));
        const pz = side * half;
        arc(swings, leaf.hingeX, pz, leaf.width, dir, side, angle);
        swings.push(leaf.hingeX, pz, leaf.hingeX + dir * leaf.width * Math.cos(angle), pz + side * leaf.width * Math.sin(angle));
      } else if (door.operation === "bifold") {
        const angle = THREE.MathUtils.degToRad(Math.min(89, Math.max(0, door.movement.maxTravel)));
        const pz = side * half, w = leaf.width / 2;
        const fx = leaf.hingeX + dir * w * Math.cos(angle), fz = pz + side * w * Math.sin(angle);
        arc(swings, leaf.hingeX, pz, w, dir, side, angle);
        swings.push(leaf.hingeX, pz, fx, fz, fx, fz, leaf.hingeX + dir * 2 * w * Math.cos(angle), pz);
      } else {
        // An arrow beside the interior face, from the leaf's middle along its travel.
        const travel = Math.min(1, Math.max(0, door.movement.maxTravel)) * leaf.width;
        const z = interior * (half + 0.15), from = (leaf.hingeX + leaf.freeX) / 2, to = from - dir * travel, head = Math.min(0.08, travel / 3);
        arrows.push(from, z, to, z, to, z, to + dir * head, z + head * 0.6, to, z, to + dir * head, z - head * 0.6);
      }
    }
    if (swings.length) group.add(markLines("swing-arc", swings, MARK_HEIGHT, flagged));
    if (arrows.length) group.add(markLines("travel-arrow", arrows, MARK_HEIGHT, flagged));
  }
  const win = opening.type === "window" ? opening.window : undefined;
  if (win) {
    const swings: number[] = [];
    const interior = faceSign(wall, "interior");
    const z = windowFrameZ(win, wall);
    const angle = THREE.MathUtils.degToRad(Math.min(180, Math.max(0, win.movement.maxTravel)));
    for (const s of windowSections(opening)) {
      if (s.axis !== "hinge-left" && s.axis !== "hinge-right") continue;
      // UNIT -> wall-local: X and Z both flip when the interior is on the wall's left side.
      const hinge = opening.distanceAlongWall + interior * (s.axis === "hinge-left" ? s.x0 : s.x1);
      const dir = interior * (s.axis === "hinge-left" ? 1 : -1);
      const pz = interior * z.center, w = s.x1 - s.x0;
      arc(swings, hinge, pz, w, dir, -interior, angle);
      swings.push(hinge, pz, hinge + dir * w * Math.cos(angle), pz - interior * w * Math.sin(angle));
    }
    if (swings.length) group.add(markLines("swing-arc", swings, opening.sillHeight + MARK_HEIGHT, flagged));
  }
  return group.children.length ? group : null;
}
