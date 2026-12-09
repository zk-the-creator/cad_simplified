// The editable wall settings shown in the Property Inspector, as data: each field says how to read its
// value from a wall and how to change it. The inspector draws a control for each, and a change is
// applied to every selected wall at once.
import type { Cladding, CoreType, WallAlignment, WallConnections, WallElement, WallFace, WallFaceRole, WallFraming, WallType, WetArea } from "../document/types";
import {
  applyBearing, applyWallType, BLOCKING_LABELS, CLADDINGS, CORE_TYPES, CORNER_BACKING_LABELS, CORNER_LABELS, defaultTextureAngle,
  FREE_END_LABELS, HEADERS, MEETS_ABOVE_LABELS, MEETS_FLOOR_LABELS, STUD_SIZES, STUD_SPACINGS, T_JUNCTION_LABELS, WALL_TYPES, wetAreaDefault,
} from "../document/wallTypes";
import { ALIGNMENT_LABELS, ALIGNMENT_NOTE, applyAssembly, ASSEMBLIES, assembliesFor, syncWallThickness } from "../document/assemblies";
import { getStory } from "../document/document";
import { MIN_WALL_LENGTH, setWallLength } from "../document/move";
import { wallLength } from "../document/host";
import { faceLook } from "../geometry/appearance";
import { opts, type Field, type Option } from "./fields";

export type { Option };
export type WallField = Field<WallElement>;

const IN = 0.0254;
const FRACTIONS: Record<string, string> = { "1/2": "\u00bd", "1/4": "\u00bc", "3/4": "\u00be" };
/** A small size in inches with a fraction, kept short for a drop-down: 0.0381 -> "1\u00bd", 0.184 -> "7\u00bc". */
export function inchText(meters: number): string {
  let n = Math.round((meters / IN) * 16), d = 16;
  const whole = Math.floor(n / d);
  n -= whole * d;
  while (n && n % 2 === 0) { n /= 2; d /= 2; }
  if (!n) return String(whole);
  const fraction = FRACTIONS[`${n}/${d}`];
  return fraction ? `${whole || ""}${fraction}` : `${whole ? whole + " " : ""}${n}/${d}`;
}

const hasStuds = (w: WallElement) => CORE_TYPES[w.framing.core].studs;
const framing = (w: WallElement) => w.framing;
/** Set one framing value; the wall's thickness follows (the stud size is the depth of the core layer). */
const setFraming = <K extends keyof WallFraming>(key: K, parse: (v: string) => WallFraming[K]) =>
  (w: WallElement, v: string) => { w.framing[key] = parse(v); syncWallThickness(w); };
const ONE_OR_TWO: Option[] = [{ value: "1", label: "Single" }, { value: "2", label: "Double" }];
const EACH_SIDE: Option[] = [{ value: "1", label: "1 each side" }, { value: "2", label: "2 each side" }];

/** Position & Dimensions > Placement: the story the wall is on (read-only), how far above its floor it starts, and what the drawn line stands for. */
export const PLACEMENT_FIELDS: WallField[] = [
  // Stated, not chosen: an object is not re-assigned to another story from here (it is drawn on its story, and deleted there).
  { key: "story", label: "Story", kind: "text", get: (w, { doc }) => getStory(doc, w.storyId)?.name ?? "Not on a story" },
  { key: "baseOffset", label: "Base Offset", kind: "length", min: -100, max: 100, get: (w) => w.baseOffset, set: (w, m) => { w.baseOffset = m; } },
  {
    key: "alignment", label: "Alignment", kind: "choice", options: () => opts(ALIGNMENT_LABELS),
    get: (w) => w.alignment, set: (w, v) => { w.alignment = v as WallAlignment; }, note: ALIGNMENT_NOTE,
  },
];

/** Position & Dimensions > Dimensions. The thickness is not typed: it is the sum of the assembly's layers. */
export const DIMENSION_FIELDS: WallField[] = [
  { key: "length", label: "Length", kind: "length", min: MIN_WALL_LENGTH, max: 1000, get: (w) => wallLength(w), set: (w, m) => setWallLength(w, m) },
  { key: "height", label: "Height", kind: "length", min: 0.1, max: 100, get: (w) => w.height, set: (w, m) => { w.height = m; } },
  { key: "thickness", label: "Thickness", kind: "length", small: true, get: (w) => w.thickness, why: "Follows from the assembly's layers" },
];

export const TYPE_FIELDS: WallField[] = [
  {
    key: "wallType", label: "Wall Type", kind: "choice",
    options: () => opts(WALL_TYPES),
    get: (w) => w.wallType,
    set: (w, v, { doc }) => applyWallType(w, v as WallType, getStory(doc, w.storyId)?.defaultWallHeight ?? w.height),
  },
  {
    key: "assembly", label: "Assembly", kind: "choice",
    options: (_ctx, w) => assembliesFor(w.wallType).map(({ id, def }) => ({ value: id, label: def.label })),
    get: (w) => w.assemblyId,
    set: (w, v) => applyAssembly(w, v),
    note: (w) => (Object.hasOwn(ASSEMBLIES, w.assemblyId) ? ASSEMBLIES[w.assemblyId].description : undefined),
  },
];

export const FRAMING_FIELDS: WallField[] = [
  { key: "core", label: "Core type", kind: "choice", options: () => opts(CORE_TYPES),
    get: (w) => framing(w).core, set: setFraming("core", (v) => v as CoreType) },
  { key: "bearing", label: "Bearing", kind: "choice", options: () => [{ value: "true", label: "Bearing" }, { value: "false", label: "Non-bearing" }],
    get: (w) => String(framing(w).bearing), set: (w, v) => { applyBearing(w, v === "true"); syncWallThickness(w); }, reapply: true,
    note: "Choosing one applies its framing preset (choose it again to reset to the preset)." },
  { key: "studSize", label: "Stud size", kind: "choice", when: hasStuds,
    options: () => Object.entries(STUD_SIZES).map(([k, s]) => ({ value: k, label: `${k.replace("x", "\u00d7")} (${inchText(s.width)} \u00d7 ${inchText(s.depth)} in)` })),
    get: (w) => framing(w).studSize, set: setFraming("studSize", (v) => v) },
  { key: "spacing", label: "Spacing", kind: "choice", when: hasStuds,
    options: () => STUD_SPACINGS.map((s) => ({ value: String(s.value), label: s.label })),
    get: (w) => String(framing(w).spacing), set: setFraming("spacing", Number) },
  { key: "bottomPlates", label: "Bottom plate", kind: "choice", when: hasStuds, options: () => ONE_OR_TWO,
    get: (w) => String(framing(w).bottomPlates), set: setFraming("bottomPlates", Number) },
  { key: "topPlates", label: "Top plate", kind: "choice", when: hasStuds, options: () => ONE_OR_TWO,
    get: (w) => String(framing(w).topPlates), set: setFraming("topPlates", Number) },
  { key: "blocking", label: "Blocking", kind: "choice", when: hasStuds, options: () => opts(BLOCKING_LABELS),
    get: (w) => framing(w).blocking, set: setFraming("blocking", (v) => v as WallFraming["blocking"]) },
  { key: "cornerBacking", label: "Corner backing", kind: "choice", when: hasStuds, options: () => opts(CORNER_BACKING_LABELS),
    get: (w) => framing(w).cornerBacking, set: setFraming("cornerBacking", (v) => v as WallFraming["cornerBacking"]) },
];

const setOpening = <K extends keyof WallFraming["opening"]>(key: K, parse: (v: string) => WallFraming["opening"][K]) =>
  (w: WallElement, v: string) => { w.framing.opening[key] = parse(v); };

/** Framing > Opening: how the rough openings (doors, windows, cased openings) in the wall are framed. */
export const OPENING_FIELDS: WallField[] = [
  { key: "header", label: "Header", kind: "choice", when: hasStuds,
    options: () => HEADERS.map((h) => ({ value: h, label: h === "none" ? "None" : h.replace(/(\d)x(\d)/g, "$1 \u00d7 $2") })),
    get: (w) => w.framing.opening.header, set: setOpening("header", (v) => v) },
  { key: "kingStuds", label: "King studs", kind: "choice", when: hasStuds, options: () => EACH_SIDE,
    get: (w) => String(w.framing.opening.kingStuds), set: setOpening("kingStuds", Number) },
  { key: "jackStuds", label: "Jack studs", kind: "choice", when: hasStuds, options: () => EACH_SIDE,
    get: (w) => String(w.framing.opening.jackStuds), set: setOpening("jackStuds", Number) },
  { key: "roughSill", label: "Rough sill", kind: "choice", when: hasStuds, options: () => [{ value: "single", label: "Single" }, { value: "double", label: "Double" }],
    get: (w) => w.framing.opening.roughSill, set: setOpening("roughSill", (v) => v as "single" | "double") },
];

/** The note under the faces: which way a texture direction points. */
export const TEXTURE_ANGLE_NOTE = "Texture direction: 0\u00b0 points up, 90\u00b0 to the right, 180\u00b0 down.";

/** The fields of one face (interior or exterior). Its finish regions are a list of their own (wallSections.ts). */
export function faceFields(role: WallFaceRole): WallField[] {
  const f = (w: WallElement): WallFace => w.faces[role];
  const fields: WallField[] = [
    { key: `${role}.material`, label: "Finish material", kind: "choice",
      options: ({ doc }) => doc.materials.map((m) => ({ value: m.id, label: m.name })),
      get: (w) => f(w).materialId, set: (w, v) => { f(w).materialId = v; f(w).color = null; } },
    { key: `${role}.color`, label: "Color", kind: "color",
      get: (w) => f(w).color ?? "", shown: (w, { doc }) => faceLook(doc, f(w)).color, set: (w, v) => { f(w).color = v || null; } },
    { key: `${role}.scale`, label: "Texture scale", kind: "number", min: 0, max: 100, aboveMin: true, hint: "(1 = natural size)",
      get: (w) => f(w).textureScale, set: (w, v) => { f(w).textureScale = v; } },
    { key: `${role}.direction`, label: "Texture direction", kind: "number", min: 0, max: 359, unit: "\u00b0",
      get: (w) => f(w).textureAngle, set: (w, v) => { f(w).textureAngle = v; } },
  ];
  if (role === "exterior") fields.splice(1, 0, {
    key: "exterior.cladding", label: "Cladding", kind: "choice",
    options: () => opts(CLADDINGS),
    get: (w) => f(w).cladding ?? "none",
    set: (w, v) => {
      f(w).cladding = v as Cladding;
      f(w).color = null;
      // boards and battens run up the wall; lap siding, brick and stucco run across it
      f(w).textureAngle = defaultTextureAngle(v as Cladding);
    },
  });
  return fields;
}

/** Boundaries & Exposure: how much moisture a face sees, and a band of it that gets wet (what it adjoins is a list of its own, wallSections.ts). */
export function boundaryFields(role: WallFaceRole): WallField[] {
  const b = (w: WallElement) => w.boundaries[role];
  const wet = (w: WallElement) => !!b(w).wetArea;
  const band = (get: (a: WetArea) => number, set: (a: WetArea, m: number) => void, key: string, label: string): WallField => ({
    key: `${role}.wet.${key}`, label, kind: "length", min: 0, when: wet, get: (w) => get(b(w).wetArea!), set: (w, m) => set(b(w).wetArea!, m),
  });
  return [
    { key: `${role}.moisture`, label: "Exposure", kind: "number", min: 0, max: 100, unit: " %",
      get: (w) => b(w).moistureExposure, set: (w, v) => { b(w).moistureExposure = v; },
      note: "Moisture exposure; foundations will refine this later." },
    { key: `${role}.wetArea`, label: "Wet area", kind: "choice",
      options: () => [{ value: "none", label: "None" }, { value: "band", label: "A band of the face" }],
      get: (w) => (wet(w) ? "band" : "none"), set: (w, v) => { b(w).wetArea = v === "band" ? wetAreaDefault(w) : null; } },
    band((a) => a.along.from, (a, m) => { a.along.from = m; }, "from", "Along from"),
    band((a) => a.along.to, (a, m) => { a.along.to = m; }, "to", "Along to"),
    band((a) => a.height.from, (a, m) => { a.height.from = m; }, "bottom", "Height from"),
    band((a) => a.height.to, (a, m) => { a.height.to = m; }, "top", "Height to"),
  ];
}

const connection = <K extends keyof WallConnections>(key: K, label: string, labels: Record<WallConnections[K], string>): WallField => ({
  key: `connections.${key}`, label, kind: "choice", options: () => opts(labels),
  get: (w) => w.connections[key], set: (w, v) => { w.connections[key] = v as WallConnections[K]; },
});

/** Connections & Ends: how the wall is joined and finished at its ends, bottom and top. */
export const CONNECTION_FIELDS: WallField[] = [
  connection("corner", "Corners", CORNER_LABELS),
  connection("tJunction", "T-junctions", T_JUNCTION_LABELS),
  connection("freeEnd", "Free ends", FREE_END_LABELS),
  connection("meetsFloor", "Meets floor", MEETS_FLOOR_LABELS),
  connection("meetsAbove", "Meets above", MEETS_ABOVE_LABELS),
];
