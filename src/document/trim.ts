// Trim and transitions on a wall face: the catalog (U.S. millwork terms) and the functions that make a
// trim element and work out where its pieces run. Three separate choices describe a trim:
//   application - WHERE it runs (baseboard at the floor, crown at the ceiling, casing around an opening...)
//   profile     - its CROSS-SECTION, the shape you would see if you sliced across it
//   ends        - how it TERMINATES at each end (miter, butt, cope, return)
// Everything here is data and pure functions.
import type {
  BuildingDocument, EndTreatment, Id, OpeningElement, SurfacePattern, TrimApplication, TrimElement, TrimExtent, TrimProfile,
  WallElement, WallFaceRole,
} from "./types";
import { hostWall, openingsOn, wallLength } from "./host";
import { casedOf, doorOf, isThrough, nicheOf, roughRect } from "./openings";

const IN = 0.0254; // meters per inch
const tidy = (v: number) => Number(v.toFixed(6)) + 0;

/** How an application's pieces are laid out on the face (see trimRuns). */
export type TrimRunKind = "floor" | "ceiling" | "opening" | "face-horizontal" | "face-vertical" | "closed-path" | "region" | "recess";

export interface TrimApplicationDef {
  label: string;
  plural: string;
  description: string;
  runs: TrimRunKind;
  /** The extents that make sense for it. */
  extents: TrimExtent["mode"][];
  /** What the two sizes are called for this application, e.g. a batten has a width, a reveal a depth. */
  sizeLabels: { height: string; projection: string };
  defaults: {
    profile: TrimProfile;
    height: number;
    projection: number;
    elevation: number;
    material: string;
    /** The usual cut at both ends. */
    ends: EndTreatment;
    spacing: number;
  };
}

const FACE_EXTENTS: TrimExtent["mode"][] = ["whole-wall", "between"];

export const TRIM_APPLICATIONS: Record<TrimApplication, TrimApplicationDef> = {
  "baseboard": {
    label: "Baseboard", plural: "Baseboards", runs: "floor", extents: FACE_EXTENTS,
    description: "Runs along the floor; stops at doors and other openings that reach the floor.",
    sizeLabels: { height: "Height", projection: "Projection" },
    defaults: { profile: "eased", height: 5.5 * IN, projection: 0.75 * IN, elevation: 0, material: "painted-mdf", ends: "miter", spacing: 0 },
  },
  "crown": {
    label: "Crown Molding", plural: "Crown Molding", runs: "ceiling", extents: FACE_EXTENTS,
    description: "Runs along the top of the wall, where it meets the ceiling.",
    sizeLabels: { height: "Height (Drop)", projection: "Projection" },
    defaults: { profile: "decorative", height: 4.625 * IN, projection: 3 * IN, elevation: 0, material: "primed-pine", ends: "cope", spacing: 0 },
  },
  "casing": {
    label: "Casing", plural: "Casings", runs: "opening", extents: ["around-opening"],
    description: "Frames an opening on one face: both sides and the head, and the sill of a window.",
    sizeLabels: { height: "Width", projection: "Projection" },
    defaults: { profile: "eased", height: 2.25 * IN, projection: 0.6875 * IN, elevation: 0, material: "painted-mdf", ends: "miter", spacing: 0 },
  },
  "chair-rail": {
    label: "Chair Rail / Wainscot Cap", plural: "Chair Rails", runs: "face-horizontal", extents: FACE_EXTENTS,
    description: "A horizontal trim run across the face at a set elevation.",
    sizeLabels: { height: "Height", projection: "Projection" },
    defaults: { profile: "decorative", height: 2.5 * IN, projection: 0.75 * IN, elevation: 36 * IN, material: "painted-wood", ends: "return", spacing: 0 },
  },
  "wainscot": {
    label: "Wainscoting", plural: "Wainscoting", runs: "region", extents: FACE_EXTENTS,
    description: "Paneling from the floor up to a top elevation, optionally capped by a rail.",
    sizeLabels: { height: "Cap Height", projection: "Panel Thickness" },
    defaults: { profile: "eased", height: 1.5 * IN, projection: 0.25 * IN, elevation: 36 * IN, material: "painted-wood", ends: "butt", spacing: 0 },
  },
  "panel-molding": {
    label: "Panel Molding (Picture-Frame)", plural: "Panel Molding", runs: "closed-path", extents: FACE_EXTENTS,
    description: "Closed rectangles of molding on the face, repeated along the wall.",
    sizeLabels: { height: "Molding Width", projection: "Projection" },
    defaults: { profile: "decorative", height: 1.375 * IN, projection: 0.6875 * IN, elevation: 8 * IN, material: "painted-wood", ends: "miter", spacing: 30 * IN },
  },
  "batten": {
    label: "Batten", plural: "Battens", runs: "face-vertical", extents: FACE_EXTENTS,
    description: "A vertical strip, usually repeated at a spacing (board and batten).",
    sizeLabels: { height: "Width", projection: "Projection" },
    defaults: { profile: "square", height: 1.5 * IN, projection: 0.75 * IN, elevation: 0, material: "painted-mdf", ends: "butt", spacing: 16 * IN },
  },
  "pilaster": {
    label: "Pilaster", plural: "Pilasters", runs: "face-vertical", extents: FACE_EXTENTS,
    description: "A flat column standing out from the face, with an optional base and capital.",
    sizeLabels: { height: "Width", projection: "Depth" },
    defaults: { profile: "square", height: 6 * IN, projection: 1 * IN, elevation: 0, material: "painted-wood", ends: "butt", spacing: 0 },
  },
  "corner-trim": {
    label: "Corner Trim", plural: "Corner Trim", runs: "face-vertical", extents: FACE_EXTENTS,
    description: "A vertical strip at the ends of the face, covering or protecting a corner.",
    sizeLabels: { height: "Width", projection: "Projection" },
    defaults: { profile: "eased", height: 1.125 * IN, projection: 0.375 * IN, elevation: 0, material: "painted-wood", ends: "butt", spacing: 0 },
  },
  "reveal": {
    label: "Reveal / Shadow Gap", plural: "Reveals", runs: "recess", extents: FACE_EXTENTS,
    description: "A recessed joint cut into the face at a set elevation.",
    sizeLabels: { height: "Width", projection: "Depth" },
    defaults: { profile: "square", height: 0.5 * IN, projection: 0.5 * IN, elevation: 0, material: "aluminum", ends: "butt", spacing: 0 },
  },
  "finish-transition": {
    label: "Finish Transition", plural: "Finish Transitions", runs: "face-horizontal", extents: FACE_EXTENTS,
    description: "A thin strip on the shared boundary between two finish regions, e.g. a tile edge.",
    sizeLabels: { height: "Height", projection: "Projection" },
    defaults: { profile: "eased", height: 0.5 * IN, projection: 0.375 * IN, elevation: 48 * IN, material: "aluminum", ends: "butt", spacing: 0 },
  },
};

// ---------- profiles ----------

export const TRIM_PROFILES: Record<TrimProfile, { label: string; description: string }> = {
  "square": { label: "Square", description: "A plain rectangle (S4S board)." },
  "eased": { label: "Eased", description: "A rectangle with its exposed corner rounded over." },
  "beveled": { label: "Beveled", description: "The top slopes back to the wall." },
  "stepped": { label: "Stepped", description: "Flat tiers stepping back toward the wall (Craftsman)." },
  "decorative": { label: "Decorative (Ogee)", description: "A curved, colonial-style molding." },
  "custom": { label: "Custom", description: "A cross-section you draw yourself." },
};

/** Points along a quarter circle from angle a0 to a1 (radians) about (cx, cy). */
function arc(cx: number, cy: number, rx: number, ry: number, a0: number, a1: number, steps: number): [number, number][] {
  return Array.from({ length: steps + 1 }, (_, i) => {
    const a = a0 + ((a1 - a0) * i) / steps;
    return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)] as [number, number];
  });
}

/** The unit shapes: x = 0 at the wall to 1 at full projection, y = 0 at the bottom to 1 at the top. Counter-clockwise. */
const UNIT_PROFILES: Record<Exclude<TrimProfile, "custom">, (aspect: number) => [number, number][]> = {
  "square": () => [[0, 0], [1, 0], [1, 1], [0, 1]],
  // The round-over has the same radius both ways in real size: aspect = projection / height.
  "eased": (aspect) => {
    const rx = 0.35, ry = Math.min(0.35, 0.35 * aspect);
    return [[0, 0], [1, 0], ...arc(1 - rx, 1 - ry, rx, ry, 0, Math.PI / 2, 4), [0, 1]];
  },
  "beveled": (aspect) => [[0, 0], [1, 0], [1, 1 - Math.min(0.4, 0.6 * aspect)], [0.4, 1], [0, 1]],
  "stepped": () => [[0, 0], [1, 0], [1, 0.55], [0.68, 0.55], [0.68, 0.8], [0.36, 0.8], [0.36, 1], [0, 1]],
  // A flat lower face, a small bead, then an ogee (S-curve) sweeping back to a thin top edge.
  "decorative": () => {
    const ogee = Array.from({ length: 9 }, (_, i) => {
      const t = i / 8;
      return [1 - 0.1 - 0.62 * (t - Math.sin(2 * Math.PI * t) / (2 * Math.PI)), 0.58 + 0.36 * t] as [number, number];
    });
    return [[0, 0], [1, 0], [1, 0.5], [0.9, 0.53], [0.9, 0.58], ...ogee.slice(1), [0.28, 1], [0, 1]];
  },
};

const signedArea = (points: [number, number][]): number =>
  points.reduce((sum, p, i) => { const q = points[(i + 1) % points.length]; return sum + (p[0] * q[1] - q[0] * p[1]) / 2; }, 0);

/**
 * The cross-section of a trim as a closed polygon (the first point is not repeated), counter-clockwise:
 * x = out from the wall, 0 to `projection`; y = 0 at the bottom to `height`. For the "custom" profile
 * the user's points (shares 0 - 1 of projection and height) are used; without at least three usable
 * points it falls back to a square.
 */
export function profileOutline(profile: TrimProfile, height: number, projection: number, custom?: [number, number][] | null): [number, number][] {
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  let unit: [number, number][];
  const drawn = (custom ?? []).filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])).map((p) => [clamp(p[0]), clamp(p[1])] as [number, number]);
  if (profile === "custom" && drawn.length >= 3 && Math.abs(signedArea(drawn)) > 1e-6) unit = signedArea(drawn) < 0 ? [...drawn].reverse() : drawn;
  else unit = (UNIT_PROFILES[profile === "custom" ? "square" : profile] ?? UNIT_PROFILES.square)(height > 0 ? projection / height : 1);
  return unit.map(([x, y]) => [tidy(x * projection), tidy(y * height)]);
}

// ---------- materials and finishes ----------

/** What trim is made of and how it is finished - the choices of a U.S. millwork catalog. `paintable`: a color override makes sense. */
export const TRIM_MATERIALS: Record<string, { label: string; color: string; pattern?: SurfacePattern; paintable: boolean }> = {
  "painted-wood": { label: "Painted Wood", color: "#f3f1ea", paintable: true },
  "painted-mdf": { label: "Painted MDF", color: "#f5f3ee", paintable: true },
  "primed-mdf": { label: "Primed MDF", color: "#ecebe6", paintable: true },
  "primed-pine": { label: "Primed Finger-Joint Pine", color: "#eeece4", paintable: true },
  "painted-poplar": { label: "Painted Poplar", color: "#f2efe6", paintable: true },
  "stained-wood": { label: "Stained Wood", color: "#8a5a34", pattern: "wood", paintable: false },
  "clear-pine": { label: "Clear Pine (Natural)", color: "#dcb984", pattern: "wood", paintable: false },
  "knotty-pine": { label: "Knotty Pine", color: "#d2a96d", pattern: "wood", paintable: false },
  "poplar": { label: "Poplar (Natural)", color: "#cdbf94", pattern: "wood", paintable: false },
  "red-oak": { label: "Red Oak", color: "#b8814f", pattern: "wood", paintable: false },
  "white-oak": { label: "White Oak", color: "#b99a68", pattern: "wood", paintable: false },
  "maple": { label: "Maple", color: "#dcc39a", pattern: "wood", paintable: false },
  "cherry": { label: "Cherry", color: "#9a4f32", pattern: "wood", paintable: false },
  "walnut": { label: "Walnut", color: "#5d4030", pattern: "wood", paintable: false },
  "mahogany": { label: "Mahogany", color: "#6f3524", pattern: "wood", paintable: false },
  "douglas-fir": { label: "Douglas Fir", color: "#c98f58", pattern: "wood", paintable: false },
  "cedar": { label: "Cedar", color: "#b5714a", pattern: "wood", paintable: false },
  "pvc": { label: "Cellular PVC", color: "#fafaf8", paintable: true },
  "polyurethane": { label: "Polyurethane (Molded)", color: "#f4f2ec", paintable: true },
  "polystyrene": { label: "Polystyrene", color: "#f6f5f1", paintable: true },
  "plaster": { label: "Plaster", color: "#efeadf", paintable: true },
  "fiber-cement": { label: "Fiber Cement", color: "#e2e0d8", paintable: true },
  "aluminum": { label: "Aluminum", color: "#b8bcc0", paintable: false },
  "stainless-steel": { label: "Stainless Steel", color: "#c9ccce", paintable: false },
  "brass": { label: "Brass", color: "#b5964d", paintable: false },
  "tile-bullnose": { label: "Tile (Bullnose)", color: "#e6eaec", pattern: "tile", paintable: false },
  "stone": { label: "Stone", color: "#cfc9bd", paintable: false },
};

// ---------- how it terminates, and where it extends ----------

export const END_TREATMENT_LABELS: Record<EndTreatment, string> = {
  "miter": "Miter",
  "butt": "Butt",
  "cope": "Cope",
  "return": "Return",
};
export const END_TREATMENT_NOTES: Record<EndTreatment, string> = {
  "miter": "Each end is cut at an angle to meet the next piece.",
  "butt": "Each end is cut square.",
  "cope": "An end is cut to the profile of the piece it meets at an inside corner.",
  "return": "A return turns the exposed end back toward the wall.",
};
export const EXTENT_LABELS: Record<TrimExtent["mode"], string> = {
  "whole-wall": "Whole Wall",
  "between": "Between Two Points",
  "around-opening": "Around an Opening",
};

// ---------- making trim ----------

/** The automatic name of a trim: its application and the number of its id, e.g. "Baseboard 2". */
export function trimName(trim: Pick<TrimElement, "id" | "application">): string {
  const number = /-(\d+)$/.exec(trim.id)?.[1];
  const label = (TRIM_APPLICATIONS[trim.application]?.label ?? "Trim").split(" / ")[0].replace(/ \(.*\)$/, "");
  return number ? `${label} ${number}` : trim.id;
}

function nextTrimId(doc: BuildingDocument): string {
  let max = 0;
  for (const item of [...doc.stories, ...doc.materials, ...doc.elements]) {
    const m = /^trim-(\d+)$/.exec(item.id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `trim-${max + 1}`;
}

/**
 * Add a trim to a face of a wall, with its application's U.S. defaults. Casing goes around an opening:
 * pass its id (without one, the casing has nowhere to run until it is given one). A finish transition
 * starts on the first boundary between finish regions of that face, if there is one.
 */
export function newTrim(doc: BuildingDocument, wallId: Id, application: TrimApplication, face: WallFaceRole, openingId: Id | null = null): TrimElement {
  const def = TRIM_APPLICATIONS[application];
  const wall = doc.elements.find((e) => e.id === wallId);
  const length = wall?.kind === "wall" ? wallLength(wall) : 0;
  let elevation = def.defaults.elevation;
  if (application === "finish-transition" && wall?.kind === "wall") {
    const boundary = wall.faces[face].regions.map((r) => r.to).find((to) => to > 0 && to < wall.height);
    if (boundary !== undefined) elevation = boundary;
  }
  const trim: TrimElement = {
    id: nextTrimId(doc),
    kind: "trim",
    name: "",
    wallId,
    application,
    face,
    openingId: application === "casing" ? openingId : null,
    profile: def.defaults.profile,
    customProfile: null,
    height: def.defaults.height,
    projection: def.defaults.projection,
    material: def.defaults.material,
    color: null,
    extent: { mode: def.extents[0], from: 0, to: tidy(length) },
    elevation: tidy(elevation),
    ends: { start: def.defaults.ends, end: def.defaults.ends },
    capsRegionId: null,
    wrapsEnd: application === "corner-trim",
    spacing: def.defaults.spacing,
    panel: { width: 24 * IN, height: 30 * IN },
    pilaster: { base: true, capital: true },
    wainscot: { materialId: "lib-beadboard", capped: true },
  };
  trim.name = trimName(trim);
  doc.elements.push(trim);
  return trim;
}

/** Change what a trim is: it takes the new application's default sizes, profile and elevation; an automatic name follows. */
export function setTrimApplication(trim: TrimElement, application: TrimApplication): void {
  const def = TRIM_APPLICATIONS[application];
  if (!def || trim.application === application) return;
  const autoNamed = !trim.name?.trim() || trim.name === trimName(trim);
  trim.application = application;
  Object.assign(trim, { profile: def.defaults.profile, height: def.defaults.height, projection: def.defaults.projection, elevation: def.defaults.elevation,
    material: def.defaults.material, ends: { start: def.defaults.ends, end: def.defaults.ends }, spacing: def.defaults.spacing });
  if (application !== "chair-rail") trim.capsRegionId = null;
  trim.wrapsEnd = application === "corner-trim"; // only corner trim goes around the wall's end
  if (!def.extents.includes(trim.extent.mode)) trim.extent.mode = def.extents[0];
  if (application !== "casing") trim.openingId = null;
  if (autoNamed) trim.name = trimName(trim);
}

// ---------- where the pieces run ----------

/**
 * One piece of a trim in wall-local face coordinates: x along the wall from its start, y above the wall's bottom.
 *  - a horizontal piece (baseboard, crown, rail, reveal, finish transition): from = [x0, y], to = [x1, y], x0 < x1, y = its BOTTOM edge
 *  - a vertical piece (batten, pilaster, corner trim): from = [x, y0], to = [x, y1], x = its CENTER
 *  - a closed path (one panel of panel molding) or a region (wainscoting): a rectangle, from = bottom-left corner, to = top-right corner
 *  - casing: one run per side along the EDGE OF THE ROUGH OPENING (the casing's inner edge): left leg up,
 *    head across, right leg down, and - when the opening's bottom is above the floor - the sill back
 */
export interface TrimRun { from: [number, number]; to: [number, number] }

type Span = [number, number];
/** Pieces shorter than this are not worth a cut. */
const MIN_PIECE = 0.5 * IN;

/** What is left of a span after cutting the blocks out of it. */
export function cutSpan(span: Span, blocks: Span[]): Span[] {
  let pieces: Span[] = [span];
  for (const [b0, b1] of blocks) {
    pieces = pieces.flatMap(([a, b]): Span[] => {
      if (b1 <= a || b0 >= b) return [[a, b]];
      return [[a, Math.min(b, b0)] as Span, [Math.max(a, b1), b] as Span].filter(([p, q]) => q - p > 1e-9);
    });
  }
  return pieces.filter(([a, b]) => b - a >= MIN_PIECE).map(([a, b]) => [tidy(a), tidy(b)]);
}

interface Block { left: number; right: number; bottom: number; top: number }

/** The width of casing around an opening on a face: its own (a door's or cased opening's frame), or a casing trim's. */
function casingWidth(doc: BuildingDocument, opening: OpeningElement, face: WallFaceRole): number {
  const own = doorOf(opening)?.frame.casing ?? casedOf(opening)?.casing;
  const built = own && own[face] !== "none" ? own.width : 0;
  const trims = doc.elements.filter((e): e is TrimElement => e.kind === "trim" && e.application === "casing" && e.openingId === opening.id && e.face === face);
  return Math.max(built, ...trims.map((t) => t.height), 0);
}

/**
 * The rectangles of a face that trim cannot cross: every through-opening and every niche on that face,
 * grown by the casing around it - so a baseboard stops at a door's casing and a chair rail at a window's.
 */
export function trimBlocks(doc: BuildingDocument, wall: WallElement, face: WallFaceRole, except?: Id | null): Block[] {
  return openingsOn(doc, wall.id)
    .filter((o) => o.id !== except && (isThrough(o) || nicheOf(o)?.face === face))
    .map((o) => {
      const r = roughRect(o), c = casingWidth(doc, o, face);
      return { left: r.left - c, right: r.right + c, bottom: r.bottom > 0 ? r.bottom - c : 0, top: r.top + c };
    });
}

/** The stretch of the wall a trim covers: the whole wall, or between its two points. */
function extentSpan(trim: TrimElement, length: number): Span {
  if (trim.extent.mode !== "between") return [0, length];
  const a = Math.min(trim.extent.from, trim.extent.to), b = Math.max(trim.extent.from, trim.extent.to);
  return [Math.min(length, Math.max(0, a)), Math.min(length, Math.max(0, b))];
}

const overlaps = (a0: number, a1: number, b0: number, b1: number) => a0 < b1 - 1e-9 && b0 < a1 - 1e-9;

/** Horizontal pieces with their bottom edge at y, `height` tall, cut where a block crosses that band. */
function horizontalRuns(span: Span, y: number, height: number, blocks: Block[]): TrimRun[] {
  const cuts = blocks.filter((b) => overlaps(y, y + height, b.bottom, b.top)).map((b): Span => [b.left, b.right]);
  return cutSpan(span, cuts).map(([x0, x1]) => ({ from: [x0, tidy(y)], to: [x1, tidy(y)] }));
}

/** A vertical piece centered on x, `width` wide, from y0 to y1, cut where a block crosses that strip. */
function verticalRuns(x: number, width: number, y0: number, y1: number, blocks: Block[]): TrimRun[] {
  const cuts = blocks.filter((b) => overlaps(x - width / 2, x + width / 2, b.left, b.right)).map((b): Span => [b.bottom, b.top]);
  return cutSpan([y0, y1], cuts).map(([a, b]) => ({ from: [tidy(x), a], to: [tidy(x), b] }));
}

/** Where repeated pieces of a given width go in a span: every `spacing` from the span's start, or a single one in its middle. */
function repeatCenters(span: Span, width: number, spacing: number): number[] {
  const [a, b] = span;
  if (b - a < width) return [];
  if (!(spacing > 0)) return [(a + b) / 2];
  const centers: number[] = [];
  for (let x = a + width / 2; x <= b - width / 2 + 1e-9 && centers.length < 2000; x += Math.max(spacing, MIN_PIECE)) centers.push(x);
  return centers;
}

function casingRuns(doc: BuildingDocument, trim: TrimElement): TrimRun[] {
  const opening = doc.elements.find((e) => e.id === trim.openingId);
  if (opening?.kind !== "opening" || opening.wallId !== trim.wallId) return [];
  const niche = nicheOf(opening);
  if (niche && niche.face !== trim.face) return []; // a niche only shows on its own face
  const r = roughRect(opening);
  const [l, rt, b, t] = [r.left, r.right, r.bottom, r.top].map(tidy);
  const runs: TrimRun[] = [{ from: [l, b], to: [l, t] }, { from: [l, t], to: [rt, t] }, { from: [rt, t], to: [rt, b] }];
  if (b > 0) runs.push({ from: [rt, b], to: [l, b] });
  return runs;
}

/**
 * The resolved pieces of a trim on its wall's face (see TrimRun for what from / to mean for each kind),
 * already cut where an opening interrupts them: a baseboard stops at a door, a chair rail at a window,
 * a batten is split above and below a window, a panel that would cross an opening is left out, and
 * wainscoting goes around an opening and continues under a window sill.
 */
export function trimRuns(doc: BuildingDocument, trim: TrimElement): TrimRun[] {
  const wall = hostWall(doc, trim);
  const def = TRIM_APPLICATIONS[trim.application];
  if (!wall || !def) return [];
  if (def.runs === "opening") return casingRuns(doc, trim);
  const length = wallLength(wall), top = wall.height;
  const span = extentSpan(trim, length);
  if (span[1] - span[0] < MIN_PIECE) return [];
  const blocks = trimBlocks(doc, wall, trim.face);
  const elevation = Math.min(Math.max(0, trim.elevation), top);
  switch (def.runs) {
    case "floor": return horizontalRuns(span, 0, trim.height, blocks);
    case "ceiling": return horizontalRuns(span, Math.max(0, top - trim.height), trim.height, blocks);
    case "face-horizontal": case "recess": return horizontalRuns(span, elevation, trim.height, blocks);
    case "face-vertical": {
      const width = trim.height;
      // Corner trim stands at the two ends of its extent; battens and pilasters repeat (or stand alone in the middle).
      const centers = trim.application === "corner-trim"
        ? [...new Set([span[0] + width / 2, span[1] - width / 2].map(tidy))]
        : repeatCenters(span, width, trim.spacing);
      return centers.flatMap((x) => verticalRuns(x, width, elevation, top, blocks));
    }
    case "closed-path": {
      const width = Math.min(trim.panel.width, span[1] - span[0]);
      const height = Math.min(trim.panel.height, top - elevation);
      if (width < MIN_PIECE || height < MIN_PIECE) return [];
      // The row of panels is centered in the extent, so the margins at both ends match.
      const count = trim.spacing > 0 ? Math.min(2000, Math.floor((span[1] - span[0] - width) / Math.max(trim.spacing, width) + 1e-9) + 1) : 1;
      const step = Math.max(trim.spacing, width);
      const first = (span[0] + span[1]) / 2 - ((count - 1) * step + width) / 2;
      return Array.from({ length: count }, (_, i) => first + i * step)
        .filter((x) => !blocks.some((b) => overlaps(x, x + width, b.left, b.right) && overlaps(elevation, elevation + height, b.bottom, b.top)))
        .map((x) => ({ from: [tidy(x), tidy(elevation)], to: [tidy(x + width), tidy(elevation + height)] }));
    }
    case "region": {
      if (elevation < MIN_PIECE) return [];
      const inBand = blocks.filter((b) => b.bottom < elevation - 1e-9);
      const beside = cutSpan(span, inBand.map((b): Span => [b.left, b.right])).map(([x0, x1]): TrimRun => ({ from: [x0, 0], to: [x1, tidy(elevation)] }));
      // Under a window whose sill is inside the band, the paneling continues up to the sill (or its casing).
      const under = inBand.filter((b) => b.bottom >= MIN_PIECE).flatMap((b) => {
        const others = inBand.filter((o) => o !== b && o.bottom < b.bottom).map((o): Span => [o.left, o.right]);
        return cutSpan([Math.max(span[0], b.left), Math.min(span[1], b.right)], others).map(([x0, x1]): TrimRun => ({ from: [x0, 0], to: [x1, tidy(b.bottom)] }));
      });
      return [...beside, ...under].sort((p, q) => p.from[0] - q.from[0]);
    }
    default: return [];
  }
}

/** A rectangle of a face (x along the wall from its start, y above the wall's bottom) that a trim covers. */
export interface TrimFootprint { trimId: Id; left: number; right: number; bottom: number; top: number }

/**
 * The parts of a face that trim covers where nothing can be mounted, as rectangles: every piece of every trim on
 * that face at its real size (a baseboard's strip, a batten's, the four moldings of a panel, a wainscoting's cap
 * rail, a casing's legs, head and sill, a reveal's groove) - see fixtureNoGoRects in fixtures.ts. Wainscoting's
 * paneling itself is left out: outlets and switches are mounted on wainscoting as they are on drywall (its cap
 * still counts).
 */
export function trimFootprints(doc: BuildingDocument, wall: WallElement, face: WallFaceRole): TrimFootprint[] {
  const found: TrimFootprint[] = [];
  for (const trim of doc.elements) {
    if (trim.kind !== "trim" || trim.wallId !== wall.id || trim.face !== face) continue;
    const kind = TRIM_APPLICATIONS[trim.application]?.runs;
    const size = trim.height; // the piece's size across its run
    const add = (left: number, right: number, bottom: number, top: number) => {
      if (right - left > 1e-9 && top - bottom > 1e-9) found.push({ trimId: trim.id, left: tidy(left), right: tidy(right), bottom: tidy(bottom), top: tidy(top) });
    };
    for (const run of trimRuns(doc, trim)) {
      const x0 = Math.min(run.from[0], run.to[0]), x1 = Math.max(run.from[0], run.to[0]);
      const y0 = Math.min(run.from[1], run.to[1]), y1 = Math.max(run.from[1], run.to[1]);
      switch (kind) {
        case "floor": case "ceiling": case "face-horizontal": case "recess": add(x0, x1, y0, y0 + size); break;
        case "face-vertical": add(x0 - size / 2, x0 + size / 2, y0, y1); break;
        case "region": break; // wainscoting: a fixture may sit on the paneling (only its cap, below, blocks)
        case "closed-path": // the moldings lie inside the panel's rectangle; the field they frame is plain wall
          add(x0, x1, y0, y0 + size); add(x0, x1, y1 - size, y1); add(x0, x0 + size, y0, y1); add(x1 - size, x1, y0, y1);
          break;
        case "opening": // a run follows an edge of the rough opening; the casing lies outside it, corners included
          if (x0 === x1) { const outward = run.from[1] < run.to[1] ? -size : size; add(Math.min(x0, x0 + outward), Math.max(x0, x0 + outward), y0 - size, y1 + size); }
          else { const outward = run.from[0] < run.to[0] ? size : -size; add(x0 - size, x1 + size, Math.min(y0, y0 + outward), Math.max(y0, y0 + outward)); }
          break;
      }
    }
    for (const run of wainscotCapRuns(doc, trim)) add(run.from[0], run.to[0], run.from[1], run.from[1] + size);
  }
  return found;
}

/**
 * Where capped wainscoting gets its cap rail: horizontal runs at the wainscoting's top (y = its elevation
 * is the cap's bottom edge), cut at openings. Empty when the wainscoting is not capped.
 */
export function wainscotCapRuns(doc: BuildingDocument, trim: TrimElement): TrimRun[] {
  const wall = hostWall(doc, trim);
  if (!wall || trim.application !== "wainscot" || !trim.wainscot.capped) return [];
  const span = extentSpan(trim, wallLength(wall));
  const elevation = Math.min(Math.max(0, trim.elevation), wall.height);
  return horizontalRuns(span, elevation, trim.height, trimBlocks(doc, wall, trim.face));
}
