// The settings of a foundation and of its accesses and penetrations, as data (like wallFields.ts and
// openingFields.ts): each field says how to read its value and how to change it; the Property Inspector draws
// the controls. A field that the foundation's type does not have is not shown (FOUNDATION_TYPES[type].has).
// Elevations: the pane shows every elevation ABSOLUTE (from the project datum, like a story's Base Elevation and
// like grade); the document keeps them relative to the reference story's base, so they are converted here.
// Vertical offset is the one relative value: the foundation's top above its story's floor.
import type { AccessElement, AccessType, FoundationElement, FoundationType, PavementTexture, SlabFinish } from "../document/types";
import {
  ACCESS_TYPES, applyFoundationAssembly, BASEMENT_DOOR_MATERIAL_LABELS, BASEMENT_DOOR_STYLE_LABELS, BASEMENT_WINDOW_FRAME_LABELS,
  BASEMENT_WINDOW_PRESET_LABELS, CRAWLSPACE_ACCESS_MATERIAL_LABELS, CRAWLSPACE_PANEL_LABELS, FOUNDATION_ASSEMBLIES, FOUNDATION_TYPE_ORDER,
  FOUNDATION_TYPES, FOUNDATION_WALL_MATERIAL_LABELS, foundationLevels, foundationTypeText, footprintEdges, PAVEMENT_TEXTURE_LABELS, PIER_SHAPE_LABELS,
  accessPlacementProblem, accessTypesFor, setAccessType, setBasementFloor, setCrawlGround, setFoundationTop, setGrade, setSleeveDiameter, setSleevePurpose,
  setSlabThickness, setSlabTop, setVerticalOffset, setWallBottom, setWallHeight, setWallTop, SLAB_FINISH_LABELS, SLEEVE_MATERIAL_LABELS,
  SLEEVE_PURPOSE_LABELS, WINDOW_WELL_LABELS, defaultPierHeight, pierPad,
} from "../document/foundations";
import { getElement, getStory } from "../document/document";
import { len } from "../document/messages";
import type { BuildingDocument } from "../document/types";
import { opts, type Field, type FieldContext, type FieldPane, type Option } from "./fields";

type FF = Field<FoundationElement>;
type AF = Field<AccessElement>;

const IN = 0.0254;
/** What a foundation's type has: its slab, perimeter wall, footing ... */
export type FoundationFeature = keyof (typeof FOUNDATION_TYPES)[FoundationType]["has"];
export const hasFeature = (f: FoundationElement, feature: FoundationFeature): boolean => !!FOUNDATION_TYPES[f.foundationType]?.has[feature];
const has = (feature: FoundationFeature) => (f: FoundationElement) => hasFeature(f, feature);
const levels = (f: FoundationElement, doc: BuildingDocument) => foundationLevels(doc, f);
/** One of the foundation's levels (absolute); 0 where its type has none (such a field is not shown). */
type Levels = ReturnType<typeof foundationLevels>;
const level = (f: FoundationElement, doc: BuildingDocument, key: keyof Levels): number => (levels(f, doc)[key] as number | null) ?? 0;
/** The reference story's floor (absolute): what the document's relative elevations are measured from. */
const base = (f: FoundationElement, doc: BuildingDocument) => foundationLevels(doc, f).storyBase;
/** How far an elevation may be typed from the datum. */
const REACH = 100;
const absolute = { min: -REACH, max: REACH };

/** "1 - Slab-on-grade | Thickened Edge": a type with its number, as the Foundation Tool counts them. */
export const typeText = (type: FoundationType): string => foundationTypeText(type);

/** Every assembly preset, in the order of the types, each with its type's number in front. */
export const assemblyOptions = (): Option[] =>
  FOUNDATION_TYPE_ORDER.flatMap((type) => Object.entries(FOUNDATION_ASSEMBLIES)
    .filter(([, a]) => a.type === type)
    .map(([id, a]) => ({ value: id, label: `${FOUNDATION_TYPES[type].number} - ${a.label}` })));

// ---------- Foundation ----------

export const GENERAL_FIELDS: FF[] = [
  { key: "type", label: "Foundation type", kind: "text", get: (f) => typeText(f.foundationType) },
  {
    key: "assembly", label: "Assembly preset", kind: "choice", options: () => assemblyOptions(), reapply: true,
    get: (f) => f.assemblyId, set: (f, v, { doc }) => applyFoundationAssembly(f, v, doc),
    note: "Choosing one sets the type, rebuilds the foundation and resets every size to the preset (choose it again to reset); the sections it changes open.",
  },
];

// ---------- Elevation ----------

/** The foundation's top (what Vertical offset places): the top of the slab for a slab, of the wall for a walled type. */
const topLabel = (f: FoundationElement): string =>
  hasFeature(f, "wall") ? "Top of foundation wall" : hasFeature(f, "slab") ? "Top of slab" : "Top of foundation";

export const ELEVATION_FIELDS: FF[] = [
  {
    key: "verticalOffset", label: "Vertical offset", kind: "length", min: -10, max: 10,
    get: (f) => f.elevation.verticalOffset, set: (f, m, { doc }) => setVerticalOffset(f, m, doc),
    note: "Its top above the reference story's floor (not above the datum). A new offset moves the whole foundation.",
  },
  {
    key: "grade", label: "Grade elevation", kind: "length", ...absolute,
    get: (f) => f.elevation.grade, set: (f, m) => setGrade(f, m),
    note: "The outdoor ground surface, above the project's zero level (the datum); independent of the story elevations.",
  },
  // (the label says which top it is: one field per kind of top, so a multi-selection of different types shows none)
  ...(["wall", "slab", "piers"] as const).map((which): FF => ({
    key: `top-${which}`, label: which === "wall" ? "Top of foundation wall" : which === "slab" ? "Top of slab" : "Top of foundation",
    kind: "length", ...absolute,
    when: (f) => topLabel(f) === (which === "wall" ? "Top of foundation wall" : which === "slab" ? "Top of slab" : "Top of foundation"),
    get: (f, { doc }) => level(f, doc, "top"), set: (f, m, { doc }) => setFoundationTop(f, m - base(f, doc), doc),
    note: (f, { doc }) => topNote(f, doc) + (which === "wall" ? " A new top keeps the wall's bottom in place." : ""),
  })),
];

/** What a top elevation is measured from: "Above the project's zero level (the datum). Story 1's floor is at 0 in: this is that floor plus Vertical offset." */
export function topNote(f: FoundationElement, doc: BuildingDocument): string {
  const story = getStory(doc, f.storyId);
  const floor = story ? `${story.name}'s floor is at ${len(story.baseElevation)}` : "the reference story's floor is at its Base Elevation";
  return `Above the project's zero level (the datum). ${floor}: this is that floor plus Vertical offset.`;
}

/** Read-only: how the foundation sits against the ground. */
export function gradeReport(f: FoundationElement, doc: BuildingDocument): { above: number; below: number } {
  const l = levels(f, doc);
  return { above: l.top - l.grade, below: l.grade - l.bottom };
}

// ---------- Slab ----------


export const SLAB_FIELDS: FF[] = [
  {
    key: "slab.thickness", label: "Thickness", kind: "length", small: true, min: 2 * IN, max: 0.6,
    get: (f) => f.slab.thickness, set: (f, m) => setSlabThickness(f, m),
    note: "Changing it keeps the top where it is and moves the underside, so door thresholds and floors stay aligned.",
  },
  {
    key: "slab.material", label: "Material", kind: "choice",
    options: ({ doc }) => doc.materials.map((m) => ({ value: m.id, label: m.name })),
    get: (f) => f.slab.materialId, set: (f, v) => { f.slab.materialId = v; },
  },
  {
    key: "slab.finish", label: "Top finish", kind: "choice", when: (f) => !hasFeature(f, "pavement"), options: () => opts(SLAB_FINISH_LABELS),
    get: (f) => f.slab.finish, set: (f, v) => { f.slab.finish = v as SlabFinish; },
  },
  {
    key: "slab.top", label: "Top elevation", kind: "length", ...absolute,
    get: (f, { doc }) => level(f, doc, "slabTop"), set: (f, m, { doc }) => setSlabTop(f, m - base(f, doc), doc),
    note: (f) => (hasFeature(f, "basement") ? "The basement floor. The slab keeps its thickness."
      : hasFeature(f, "pavement") ? "At its high side (along the first edge); it falls from there by the slope."
      : "The finished floor. The slab keeps its thickness."),
  },
  {
    key: "slab.bottom", label: "Bottom elevation", kind: "length",
    get: (f, { doc }) => level(f, doc, "slabBottom"), why: "Follows from the top and the thickness",
  },
];

// ---------- Perimeter Wall ----------

export const WALL_FIELDS: FF[] = [
  {
    key: "wall.thickness", label: "Thickness", kind: "length", small: true, min: 4 * IN, max: 1,
    get: (f) => f.wall.thickness, set: (f, m) => { f.wall.thickness = m; },
  },
  {
    key: "wall.material", label: "Material", kind: "choice", options: () => opts(FOUNDATION_WALL_MATERIAL_LABELS),
    get: (f) => f.wall.material, set: (f, v) => { f.wall.material = v as FoundationElement["wall"]["material"]; },
  },
  {
    key: "wall.top", label: "Top elevation", kind: "length", ...absolute,
    get: (f, { doc }) => level(f, doc, "wallTop"), set: (f, m, { doc }) => setWallTop(f, m - base(f, doc), doc),
  },
  {
    key: "wall.bottom", label: "Bottom elevation", kind: "length", ...absolute,
    get: (f, { doc }) => level(f, doc, "wallBottom"), set: (f, m, { doc }) => setWallBottom(f, m - base(f, doc)),
    check: (f, m, { doc }) => (m >= level(f, doc, "wallTop") - 1e-6 ? "the bottom must be below the top of the wall." : null),
    note: "Where the wall stands on its footing.",
  },
  {
    key: "wall.height", label: "Height", kind: "length", min: 0.1, max: 10,
    get: (f, { doc }) => level(f, doc, "wallTop") - level(f, doc, "wallBottom"),
    set: (f, m) => setWallHeight(f, m),
    note: "A new height moves the bottom; the top stays with the floor.",
  },
];

// ---------- Footings & Supports ----------

export const FOOTING_FIELDS: FF[] = [
  {
    key: "footing.width", label: "Footing width", kind: "length", small: true, min: 6 * IN, max: 2,
    get: (f) => f.footing.width, set: (f, m) => { f.footing.width = m; },
  },
  {
    key: "footing.thickness", label: "Footing thickness", kind: "length", small: true, min: 4 * IN, max: 1,
    get: (f) => f.footing.thickness, set: (f, m) => { f.footing.thickness = m; },
  },
  {
    key: "footing.bottom", label: "Bottom of footing", kind: "length",
    get: (f, { doc }) => level(f, doc, "footingBottom"), why: "Follows from the wall's bottom and the footing's thickness",
  },
];

// ---------- the type's own section ----------

export const THICKENED_EDGE_FIELDS: FF[] = [
  {
    key: "edge.width", label: "Edge width", kind: "length", small: true, min: 6 * IN, max: 2,
    get: (f) => f.thickenedEdge.width, set: (f, m) => { f.thickenedEdge.width = m; },
    note: "How far in from the slab's edge the deeper band reaches (at its bottom).",
  },
  {
    key: "edge.depth", label: "Total edge depth", kind: "length", small: true, min: 4 * IN, max: 2,
    get: (f) => f.thickenedEdge.depth, set: (f, m) => { f.thickenedEdge.depth = m; },
    check: (f, m) => (m <= f.slab.thickness + 1e-6 ? "the edge must reach deeper than the slab's thickness." : null),
    note: "From the top of the slab to the bottom of the edge.",
  },
  {
    key: "edge.bottom", label: "Bottom of edge", kind: "length",
    get: (f, { doc }) => level(f, doc, "edgeBottom"), why: "Follows from the slab's top and the edge's depth",
  },
];

const vents = (f: FoundationElement) => f.crawlspace.vents;
const ventsOn = (f: FoundationElement) => vents(f).enabled;
export const CRAWLSPACE_FIELDS: FF[] = [
  {
    key: "crawl.ground", label: "Ground elevation", kind: "length", ...absolute,
    get: (f, { doc }) => level(f, doc, "crawlGround"), set: (f, m, { doc }) => setCrawlGround(f, m - base(f, doc)),
    note: "The crawlspace floor (ground with a vapor barrier).",
  },
  {
    key: "crawl.clearance", label: "Clearance", kind: "length",
    get: (f, { doc }) => level(f, doc, "wallTop") - level(f, doc, "crawlGround"),
    why: "From the crawlspace floor to the top of the foundation wall (IRC: at least 18 in under the floor framing)",
  },
  { key: "vents", label: "Vents", kind: "toggle", get: ventsOn, set: (f, v) => { vents(f).enabled = v; }, words: ["Vented", "Unvented"] },
  { key: "vents.spacing", label: "Vent spacing", kind: "length", min: 0.5, max: 20, when: ventsOn, get: (f) => vents(f).spacing, set: (f, m) => { vents(f).spacing = m; } },
  { key: "vents.width", label: "Vent width", kind: "length", small: true, min: 2 * IN, max: 1, when: ventsOn, get: (f) => vents(f).width, set: (f, m) => { vents(f).width = m; } },
  { key: "vents.height", label: "Vent height", kind: "length", small: true, min: 2 * IN, max: 1, when: ventsOn, get: (f) => vents(f).height, set: (f, m) => { vents(f).height = m; } },
];

export const BASEMENT_FIELDS: FF[] = [
  {
    key: "basement.floor", label: "Floor elevation", kind: "length", ...absolute,
    get: (f, { doc }) => level(f, doc, "basementFloor"), set: (f, m, { doc }) => setBasementFloor(f, m - base(f, doc)),
    note: "The top of the basement floor slab: it may sit below grade while the main floor sits above it.",
  },
  {
    key: "basement.height", label: "Floor to wall top", kind: "length",
    get: (f, { doc }) => level(f, doc, "wallTop") - level(f, doc, "basementFloor"), why: "From the basement floor to the top of the foundation wall",
  },
  { key: "basement.wells", label: "Window wells", kind: "toggle", get: (f) => f.basement.windowWells, set: (f, v) => { f.basement.windowWells = v; }, words: ["At windows", "None"], note: "A well around each basement window whose sill is below grade." },
];

export const PAVEMENT_FIELDS: FF[] = [
  {
    key: "pavement.slope", label: "Slope", kind: "number", min: -20, max: 20, unit: " %",
    get: (f) => Number((f.pavement.slope * 100).toFixed(3)), set: (f, v) => { f.pavement.slope = v / 100; },
    note: "The fall across the pavement, so water runs off (1 - 2 % is usual for a driveway or sidewalk).",
  },
  {
    key: "pavement.sections", label: "Sections", kind: "number", min: 1, max: 100, integer: true,
    get: (f) => f.pavement.sections, set: (f, v) => { f.pavement.sections = v; },
    note: "How many pieces control joints divide it into.",
  },
  {
    key: "pavement.texture", label: "Texture", kind: "choice", options: () => opts(PAVEMENT_TEXTURE_LABELS),
    get: (f) => f.pavement.texture, set: (f, v) => { f.pavement.texture = v as PavementTexture; },
  },
];

/** A crawlspace's piers carry girders and stand on pads of their own; a pier-and-beam foundation's carry beams, on its footing. */
const crawl = (f: FoundationElement) => f.foundationType === "crawlspace";
const pierAndBeam = (f: FoundationElement) => !crawl(f);
export const PIER_FIELDS: FF[] = [
  // pier and beam: each pier stands on a square footing pad - the foundation's footing width and thickness
  { key: "piers.padWidth", label: "Pad width", kind: "length", small: true, min: 8 * IN, max: 3, when: pierAndBeam, get: (f) => f.footing.width, set: (f, m) => { f.footing.width = m; } },
  { key: "piers.padThickness", label: "Pad thickness", kind: "length", small: true, min: 4 * IN, max: 1, when: pierAndBeam, get: (f) => f.footing.thickness, set: (f, m) => { f.footing.thickness = m; } },
  // a crawlspace: the pads follow from the piers (the footing is the perimeter's)
  { key: "piers.crawlPadWidth", label: "Pad width", kind: "length", small: true, when: crawl, get: (f) => pierPad(f).width, why: "At least 24 in, and 4 in wider than the pier on every side" },
  { key: "piers.crawlPadThickness", label: "Pad thickness", kind: "length", small: true, when: crawl, get: (f) => pierPad(f).thickness, why: "At least 10 in, and as thick as the perimeter footing" },
  { key: "piers.shape", label: "Pier shape", kind: "choice", options: () => opts(PIER_SHAPE_LABELS), get: (f) => f.piers.shape, set: (f, v) => { f.piers.shape = v as "square" | "round"; } },
  { key: "piers.size", label: "Pier size", kind: "length", small: true, min: 4 * IN, max: 2, get: (f) => f.piers.size, set: (f, m) => { f.piers.size = m; } },
  { key: "piers.height", label: "Pier height", kind: "length", min: 0.1, max: 10, when: pierAndBeam, get: (f) => f.piers.height, set: (f, m) => { f.piers.height = m; },
    note: "From the top of its footing pad to the underside of the beams." },
  { key: "piers.crawlHeight", label: "Pier height", kind: "length", when: crawl, get: (f) => defaultPierHeight(f),
    why: "From the underside of the girders down to the crawlspace ground: it follows the floor and the ground" },
  { key: "piers.beamWidth", label: "Beam width", kind: "length", small: true, min: 1.5 * IN, max: 1, when: pierAndBeam, get: (f) => f.piers.beamWidth, set: (f, m) => { f.piers.beamWidth = m; } },
  { key: "piers.beamDepth", label: "Beam depth", kind: "length", small: true, min: 3 * IN, max: 2, when: pierAndBeam, get: (f) => f.piers.beamDepth, set: (f, m) => { f.piers.beamDepth = m; } },
  { key: "piers.girderWidth", label: "Girder width", kind: "length", small: true, min: 1.5 * IN, max: 1, when: crawl, get: (f) => f.piers.beamWidth, set: (f, m) => { f.piers.beamWidth = m; } },
  { key: "piers.girderDepth", label: "Girder depth", kind: "length", small: true, min: 3 * IN, max: 2, when: crawl, get: (f) => f.piers.beamDepth, set: (f, m) => { f.piers.beamDepth = m; } },
];

// ---------- accesses and penetrations ----------

const foundationOf = (a: AccessElement, ctx: FieldContext): FoundationElement | undefined => {
  const f = ctx.foundation ?? getElement(ctx.doc, a.foundationId);
  return f?.kind === "foundation" ? f : undefined;
};
const onSlab = (a: AccessElement) => "slab" in a.host;
const edgeOf = (a: AccessElement, ctx: FieldContext) => {
  const f = foundationOf(a, ctx);
  return f && !onSlab(a) ? footprintEdges(f).find((e) => e.id === (a.host as { edgeId: string }).edgeId) : undefined;
};

export const ACCESS_TYPE_FIELD: AF = {
  key: "type", label: "Type", kind: "choice",
  // only the types that can go where the cut is (a window or door only in a foundation wall, a basement window only in a basement ...)
  options: (ctx, a) => {
    const fits = accessTypesFor(foundationOf(a, ctx), a.host);
    if (!fits.includes(a.type)) fits.push(a.type); // (what it is now, even if it no longer fits: the rules say why)
    return opts(ACCESS_TYPES).filter((o) => fits.includes(o.value as AccessType));
  },
  get: (a) => a.type,
  // a door or window only in a foundation wall: refused with the reason where the cut is on the slab
  check: (a, v, ctx) => accessPlacementProblem(foundationOf(a, ctx), { host: a.host, type: v as AccessType, name: a.name }),
  set: (a, v, { doc }) => { setAccessType(doc, a, v as AccessType); },
};

/** Where an access is: a wall edge of its foundation (by the edge's stable id), or the slab. */
const HOST_FIELD: AF = {
  key: "host", label: "On", kind: "choice",
  options: (ctx, a) => {
    const f = foundationOf(a, ctx);
    if (!f) return [];
    const type = ACCESS_TYPES[a.type];
    const edges = hasFeature(f, "wall") && type.onWall ? footprintEdges(f).map((e) => ({ value: e.id, label: e.name })) : [];
    const slab = hasFeature(f, "slab") && type.onSlab ? [{ value: "slab", label: "Slab" }] : [];
    return [...edges, ...slab];
  },
  get: (a) => (onSlab(a) ? "slab" : (a.host as { edgeId: string }).edgeId),
  set: (a, v, ctx) => {
    const f = foundationOf(a, ctx);
    if (!f) return;
    if (v === "slab") {
      // through the slab: at the middle of the footprint (it can be moved from there)
      const xs = f.footprint.map((c) => c.x), zs = f.footprint.map((c) => c.z);
      a.host = { slab: true };
      a.point = { x: (Math.min(...xs) + Math.max(...xs)) / 2, z: (Math.min(...zs) + Math.max(...zs)) / 2 };
      a.height = 0;
      return;
    }
    const edge = footprintEdges(f).find((e) => e.id === v);
    if (!edge) return;
    const wasSlab = onSlab(a);
    a.host = { edgeId: v };
    a.point = null;
    // in the middle of that wall, keeping its size (a sleeve from the slab gets a square cut of its diameter)
    a.distanceAlongEdge = edge.length / 2;
    if (wasSlab && a.height <= 0) a.height = a.width;
  },
};

const onEdge = (a: AccessElement) => !onSlab(a);
/** A cut's width or height; a sleeve is round, so both follow its diameter. */
const sizeCut = (a: AccessElement, axis: "width" | "height", m: number) => {
  if (a.type === "utility-sleeve" && a.utilitySleeve) setSleeveDiameter(a, m); else a[axis] = m;
};
const POSITION_FIELDS: AF[] = [
  HOST_FIELD,
  {
    key: "along", label: "Along edge", kind: "length", min: 0, when: onEdge,
    get: (a) => a.distanceAlongEdge, set: (a, m) => { a.distanceAlongEdge = m; },
    check: (a, m, ctx) => { const e = edgeOf(a, ctx); return e && m > e.length ? "enter a distance within the edge's length." : null; },
    note: "Center of the cut, from the edge's start corner.",
  },
  { key: "width", label: "Width", kind: "length", small: true, min: 1 * IN, max: 10, when: onEdge, get: (a) => a.width, set: (a, m) => { sizeCut(a, "width", m); } },
  { key: "height", label: "Height", kind: "length", small: true, min: 1 * IN, max: 10, when: onEdge, get: (a) => a.height, set: (a, m) => { sizeCut(a, "height", m); } },
  {
    key: "sill", label: "Sill", kind: "length", min: 0, max: 10, when: onEdge, get: (a) => a.sillHeight, set: (a, m) => { a.sillHeight = m; },
    note: "Bottom of the cut above the bottom of the foundation wall (the top of the footing).",
  },
  { key: "x", label: "X", kind: "length", when: onSlab, get: (a) => a.point?.x ?? 0, set: (a, m) => { a.point = { x: m, z: a.point?.z ?? 0 }; } },
  { key: "z", label: "Z", kind: "length", when: onSlab, get: (a) => a.point?.z ?? 0, set: (a, m) => { a.point = { x: a.point?.x ?? 0, z: m }; } },
  {
    key: "size", label: "Size", kind: "length", small: true, min: 0.5 * IN, max: 2, when: onSlab, get: (a) => a.width, set: (a, m) => { sizeCut(a, "width", m); },
    note: "The cut through the slab (its diameter).",
  },
];

const spec = <K extends "crawlspaceAccess" | "basementWindow" | "basementDoor" | "utilitySleeve">(key: K) => (a: AccessElement) => a[key]!;
const choiceOf = <K extends "crawlspaceAccess" | "basementWindow" | "basementDoor" | "utilitySleeve", P extends keyof NonNullable<AccessElement[K]>>(
  key: K, prop: P, label: string, labels: Record<string, string>,
): AF => ({
  key: `${key}.${String(prop)}`, label, kind: "choice", options: () => opts(labels),
  get: (a) => String(spec(key)(a)[prop]),
  set: (a, v) => { (spec(key)(a) as Record<P, unknown>)[prop] = v; },
});

/** The panes inside an access's item: Position & Dimensions always, then its type's own. */
export function accessPanes(a: AccessElement): FieldPane<AccessElement>[] {
  const panes: FieldPane<AccessElement>[] = [{ key: "position", title: "Position & Dimensions", fields: POSITION_FIELDS }];
  switch (a.type) {
    case "crawlspace-access":
      panes.push({ key: "crawl", title: "Crawlspace Access", fields: [
        choiceOf("crawlspaceAccess", "panel", "Panel", CRAWLSPACE_PANEL_LABELS),
        choiceOf("crawlspaceAccess", "material", "Material", CRAWLSPACE_ACCESS_MATERIAL_LABELS),
      ], note: "IRC: a crawlspace access through a perimeter wall is at least 16 in x 24 in." });
      break;
    case "basement-window":
      panes.push({ key: "window", title: "Basement Window", fields: [
        choiceOf("basementWindow", "preset", "Window", BASEMENT_WINDOW_PRESET_LABELS),
        choiceOf("basementWindow", "frame", "Frame", BASEMENT_WINDOW_FRAME_LABELS),
        choiceOf("basementWindow", "well", "Window well", WINDOW_WELL_LABELS),
        { key: "basementWindow.wellDepth", label: "Well depth", kind: "length", min: 0.1, max: 3, when: (x) => x.basementWindow?.well !== "none",
          get: (x) => x.basementWindow!.wellDepth, set: (x, m) => { x.basementWindow!.wellDepth = m; }, note: "How deep the well goes below grade (at first 6 in below the window's bottom)." },
      ] });
      break;
    case "basement-door":
      panes.push({ key: "door", title: "Basement Door", fields: [
        choiceOf("basementDoor", "style", "Style", BASEMENT_DOOR_STYLE_LABELS),
        choiceOf("basementDoor", "material", "Material", BASEMENT_DOOR_MATERIAL_LABELS),
      ] });
      break;
    case "utility-sleeve":
      panes.push({ key: "sleeve", title: "Utility Sleeve", fields: [
        { key: "utilitySleeve.purpose", label: "Purpose", kind: "choice", options: () => opts(SLEEVE_PURPOSE_LABELS), get: (x) => x.utilitySleeve!.purpose,
          set: (x, v) => setSleevePurpose(x, v as NonNullable<AccessElement["utilitySleeve"]>["purpose"]), note: "Choosing one sets the usual sleeve size for that service." },
        choiceOf("utilitySleeve", "material", "Material", SLEEVE_MATERIAL_LABELS),
        { key: "utilitySleeve.diameter", label: "Diameter", kind: "length", small: true, min: 0.5 * IN, max: 1,
          get: (x) => x.utilitySleeve!.diameter, set: (x, m) => setSleeveDiameter(x, m), note: "The sleeve's outside diameter: the cut follows it." },
      ] });
      break;
    case "unlisted":
      break;
  }
  return panes;
}
