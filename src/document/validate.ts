// The file check for what is hosted on a wall - openings, trim and fixtures -, for foundations and their access
// and penetrations, and the upgrades of older files: the doors and windows of version 1, what version 3 added to
// hosted elements, and version 4's plain foundation slabs. parseDocument
// (document.ts) calls these; every problem comes back as a reason in words, so a bad file is refused
// whole instead of half-loading.
import type { AccessType, BuildingDocument, CasingStyle, OpeningElement, OpeningType, TrimProfile } from "./types";
import {
  CASING_PROFILES, CASING_STYLE_LABELS, DEFAULT_DOOR_MATERIAL, DEFAULT_HARDWARE_FINISH, DOOR_HANDLE_HEIGHT, DOOR_HANDLE_LABELS, DOOR_MATERIALS, HARDWARE_FINISHES, DOOR_LEAF_DESIGN_LABELS, DOOR_LEAVES_LABELS, DOOR_OPERATION_LABELS,
  DOOR_PANEL_COUNTS, FRAME_MATERIALS, GLAZING_LABELS, GRILLE_LABELS, HEAD_LABELS, JAMB_LABELS, LATCH_LABELS, LAYOUT_DIRECTION_LABELS,
  LINING_LABELS, LOCKSET_LABELS, MOVEMENT_AXIS_LABELS, NICHE_BACK_LABELS, OPENING_TYPES, PASSAGE_CORNER_LABELS, SIDELIGHT_LABELS,
  SILL_LABELS, THRESHOLD_LABELS, TRANSOM_LABELS, WINDOW_HANDLE_LABELS, WINDOW_PRESETS, doorFitsRough, fitDoorToRough, setOpeningType,
} from "./openings";
import { END_TREATMENT_LABELS, EXTENT_LABELS, TRIM_APPLICATIONS, TRIM_MATERIALS, TRIM_PROFILES } from "./trim";
import { FIXTURE_TYPES } from "./fixtures";
import {
  BASEMENT_DOOR_MATERIAL_LABELS, BASEMENT_DOOR_STYLE_LABELS, BASEMENT_WINDOW_FRAME_LABELS, BASEMENT_WINDOW_PRESET_LABELS, CRAWLSPACE_ACCESS_MATERIAL_LABELS,
  CRAWLSPACE_PANEL_LABELS, FOUNDATION_ASSEMBLIES, FOUNDATION_WALL_MATERIAL_LABELS, PAVEMENT_TEXTURE_LABELS, PIER_SHAPE_LABELS, SLAB_FINISH_LABELS,
  SLEEVE_MATERIAL_LABELS, SLEEVE_PURPOSE_LABELS, WINDOW_WELL_LABELS, makeFoundation,
} from "./foundations";

// ---------- small checks that say what is wrong ----------

type Check = (v: unknown, doc: BuildingDocument) => string | null;
/** A shape: a check per key; a nested shape for a nested object. */
interface Shape { [key: string]: Check | Shape }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= 1e6;
const HEX = /^#[0-9a-f]{6}$/i;

const positive: Check = (v) => (isNum(v) && v > 0 ? null : "must be a number more than 0");
const zeroOrMore: Check = (v) => (isNum(v) && v >= 0 ? null : "must be a number, 0 or more");
const anyNumber: Check = (v) => (isNum(v) ? null : "must be a number");
const between = (min: number, max: number): Check => (v) => (isNum(v) && v >= min && v <= max ? null : `must be a number from ${min} to ${max}`);
const bool: Check = (v) => (typeof v === "boolean" ? null : "must be true or false");
const colorOrNull: Check = (v) => (v === null || (typeof v === "string" && HEX.test(v)) ? null : "must be #rrggbb or null");
const keyOf = (record: Record<string, unknown>): Check => (v) =>
  (typeof v === "string" && Object.hasOwn(record, v) ? null : `must be one of ${Object.keys(record).join(", ")}`);
const oneOf = (values: readonly (string | number)[]): Check => (v) =>
  (values.includes(v as string | number) ? null : `must be one of ${values.join(", ")}`);
const FACES = ["interior", "exterior"] as const;
const SIDES = ["left", "right"] as const;

/** Check an object against a shape; problems come back as "path problem". */
function checkShape(value: unknown, shape: Shape, path: string, doc: BuildingDocument): string[] {
  if (!isObj(value)) return [`${path} is missing`];
  return Object.entries(shape).flatMap(([key, check]) => {
    const at = path ? `${path}.${key}` : key;
    if (typeof check !== "function") return checkShape(value[key], check, at, doc);
    const problem = value[key] === undefined ? "is missing" : check(value[key], doc);
    return problem ? [`${at} ${problem}`] : [];
  });
}

// ---------- openings ----------

const MOVEMENT: Shape = { axis: keyOf(MOVEMENT_AXIS_LABELS), maxTravel: between(0, 360), openPercent: between(0, 100) };

const sections: Check = (v) => {
  if (!Array.isArray(v) || v.length < 1 || v.length > 24) return "must be a list of 1 to 24 sections";
  return v.every((s) => isObj(s) && isNum(s.proportion) && s.proportion > 0 && typeof s.operable === "boolean")
    ? null : "must be a list of { proportion (more than 0), operable (true or false) }";
};

const TREATMENT: Shape = { head: keyOf(HEAD_LABELS), lining: keyOf(LINING_LABELS), sill: keyOf(SILL_LABELS) };
/** The casing of a door or cased opening: a style per face ("none" for no casing there) and one width. */
const CASING: Shape = { interior: keyOf(CASING_STYLE_LABELS), exterior: keyOf(CASING_STYLE_LABELS), width: positive };

const SPECS: Record<Exclude<OpeningType, "unlisted">, { key: "window" | "door" | "cased" | "passage" | "niche"; shape: Shape }> = {
  "window": {
    key: "window",
    shape: {
      preset: keyOf(WINDOW_PRESETS), unitWidth: positive, unitHeight: positive,
      frame: { faceWidth: positive, depth: positive, material: keyOf(FRAME_MATERIALS), color: colorOrNull },
      sash: { faceWidth: positive, thickness: positive },
      layout: { direction: keyOf(LAYOUT_DIRECTION_LABELS), sections },
      glazing: keyOf(GLAZING_LABELS), grille: keyOf(GRILLE_LABELS), latch: keyOf(LATCH_LABELS), handle: keyOf(WINDOW_HANDLE_LABELS),
      movement: MOVEMENT,
    },
  },
  "door": {
    key: "door",
    shape: {
      operation: keyOf(DOOR_OPERATION_LABELS), leaves: keyOf(DOOR_LEAVES_LABELS), activeLeaf: oneOf(SIDES), activeShare: between(0.5, 0.8),
      hingeSide: oneOf(SIDES), swing: oneOf(FACES), slideDirection: oneOf(SIDES),
      unitWidth: positive, unitHeight: positive, leafThickness: positive,
      leafDesign: keyOf(DOOR_LEAF_DESIGN_LABELS), panels: oneOf(DOOR_PANEL_COUNTS), glazing: keyOf(GLAZING_LABELS),
      leafMaterial: keyOf(DOOR_MATERIALS), leafColor: colorOrNull, frameColor: colorOrNull, hardwareFinish: keyOf(HARDWARE_FINISHES),
      frame: {
        jamb: keyOf(JAMB_LABELS), jambThickness: positive,
        casing: CASING,
        threshold: keyOf(THRESHOLD_LABELS), handle: keyOf(DOOR_HANDLE_LABELS), lockset: keyOf(LOCKSET_LABELS),
        // A hair of tolerance: 48 in typed by the user is 48 * 0.0254 = 1.2191999999999998.
        handleHeight: (v) => (isNum(v) && v >= DOOR_HANDLE_HEIGHT.min - 1e-6 && v <= DOOR_HANDLE_HEIGHT.max + 1e-6 ? null : `must be a number from ${DOOR_HANDLE_HEIGHT.min} to ${DOOR_HANDLE_HEIGHT.max}`),
        sidelight: keyOf(SIDELIGHT_LABELS), sidelightWidth: positive, transom: keyOf(TRANSOM_LABELS), transomHeight: positive, peephole: bool,
      },
      movement: MOVEMENT,
    },
  },
  "cased-opening": {
    key: "cased",
    shape: {
      jamb: keyOf(JAMB_LABELS), jambThickness: positive, jambMaterial: keyOf(TRIM_MATERIALS),
      casing: CASING,
      color: colorOrNull,
    },
  },
  "passage": { key: "passage", shape: { cornerFinish: keyOf(PASSAGE_CORNER_LABELS), color: colorOrNull } },
  "niche": {
    key: "niche",
    shape: {
      face: oneOf(FACES), depth: positive,
      shelves: (v) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 20 ? null : "must be a whole number from 0 to 20"),
      backFinish: keyOf(NICHE_BACK_LABELS), color: colorOrNull,
    },
  },
};

/** Problems with an opening beyond its schema fields: its type, its treatment and the options of its type. */
export function checkOpening(el: Record<string, unknown>, doc: BuildingDocument): string[] {
  const problems: string[] = [];
  const typeProblem = keyOf(OPENING_TYPES)(el.type, doc);
  if (typeProblem) problems.push(`type ${typeProblem}`);
  problems.push(...checkShape(el.treatment, TREATMENT, "treatment", doc));
  for (const [type, spec] of Object.entries(SPECS)) {
    // The options of its own type must be there. The options it had as another type may be there too (they come
    // back when the type does); they are checked just the same, so nothing unsound is kept.
    if (el.type === type || el[spec.key] !== undefined) problems.push(...checkShape(el[spec.key], spec.shape, spec.key, doc));
  }
  if (el.remembered !== undefined) {
    if (!isObj(el.remembered)) problems.push("remembered must be an object (the hole the opening had as each earlier type)");
    else for (const [type, was] of Object.entries(el.remembered)) {
      if (!Object.hasOwn(OPENING_TYPES, type)) problems.push(`remembered.${type} is not a type of opening`);
      else problems.push(...checkShape(was, { width: positive, height: positive, sillHeight: zeroOrMore, treatment: TREATMENT }, `remembered.${type}`, doc));
    }
  }
  return problems;
}

// ---------- trim ----------

const customProfile: Check = (v) => {
  if (v === null) return null;
  if (!Array.isArray(v) || v.length > 200) return "must be null or a list of up to 200 points [x, y]";
  return v.every((p) => Array.isArray(p) && p.length === 2 && isNum(p[0]) && isNum(p[1]) && p[0] >= 0 && p[0] <= 1 && p[1] >= 0 && p[1] <= 1)
    ? null : "must be points [x, y] with both shares from 0 to 1";
};

const TRIM: Shape = {
  application: keyOf(TRIM_APPLICATIONS), face: oneOf(FACES), profile: keyOf(TRIM_PROFILES), customProfile,
  height: positive, projection: positive, material: keyOf(TRIM_MATERIALS), color: colorOrNull,
  extent: { mode: keyOf(EXTENT_LABELS), from: anyNumber, to: anyNumber },
  elevation: zeroOrMore, ends: { start: keyOf(END_TREATMENT_LABELS), end: keyOf(END_TREATMENT_LABELS) }, spacing: zeroOrMore,
  capsRegionId: (v) => (v === null || (typeof v === "string" && v.length > 0) ? null : "must be the id of a finish region, or null"),
  panel: { width: positive, height: positive },
  pilaster: { base: bool, capital: bool },
  wrapsEnd: bool,
  wainscot: {
    materialId: (v, doc) => (doc.materials.some((m) => m?.id === v) ? null : `names a material that does not exist ("${v}")`),
    capped: bool,
  },
};

/** A trim that runs "between" two distances must run forward, within its wall. */
function checkBetween(el: Record<string, unknown>, doc: BuildingDocument): string[] {
  const extent = el.extent;
  if (!isObj(extent) || extent.mode !== "between" || !isNum(extent.from) || !isNum(extent.to)) return [];
  const problems: string[] = [];
  if (extent.from < 0) problems.push("extent.from must be 0 or more (a distance along the wall from its start)");
  if (!(extent.to > extent.from)) problems.push("extent.to must be more than extent.from");
  const wall = (doc.elements as unknown[]).find((e) => isObj(e) && e.kind === "wall" && e.id === el.wallId);
  if (isObj(wall) && isObj(wall.start) && isObj(wall.end) && [wall.start.x, wall.start.z, wall.end.x, wall.end.z].every(isNum)) {
    const length = Math.hypot((wall.end.x as number) - (wall.start.x as number), (wall.end.z as number) - (wall.start.z as number));
    if (extent.to > length + 1e-6) problems.push(`extent.to must be no more than the length of its wall (${Number(length.toFixed(6))})`);
  }
  return problems;
}

export function checkTrim(el: Record<string, unknown>, doc: BuildingDocument): string[] {
  const problems = checkShape(el, TRIM, "", doc);
  problems.push(...checkBetween(el, doc));
  if (el.openingId === undefined) problems.push("openingId is missing (null for trim that is not around an opening)");
  else if (el.openingId !== null) {
    const opening = (doc.elements as unknown[]).find((e) => isObj(e) && e.id === el.openingId);
    if (!isObj(opening) || opening.kind !== "opening") problems.push(`openingId names an opening that does not exist ("${el.openingId}")`);
    else if (opening.wallId !== el.wallId) problems.push("openingId names an opening in another wall");
  }
  return problems;
}

// ---------- fixtures ----------

export function checkFixture(el: Record<string, unknown>, doc: BuildingDocument): string[] {
  const problems = checkShape(el, { face: oneOf(FACES), fixtureType: keyOf(FIXTURE_TYPES), distanceAlongWall: anyNumber, elevation: anyNumber, rotation: between(-360, 360) }, "", doc);
  const def = typeof el.fixtureType === "string" && Object.hasOwn(FIXTURE_TYPES, el.fixtureType) ? FIXTURE_TYPES[el.fixtureType] : undefined;
  if (def && el.system !== def.system) problems.push(`system must be "${def.system}" for a ${def.label}`);
  return problems;
}

// ---------- version 1 -> 2 ----------

/**
 * Version 1 had separate "door" and "window" kinds holding only the rough opening. Each becomes an
 * opening of that type with the type's default options. Its id ("door-1") and its name are kept.
 * Anything unsound is left as it is for the file check to report.
 */
export function upgradeOldOpenings(doc: BuildingDocument): void {
  for (const el of doc.elements as unknown[]) {
    if (!isObj(el) || (el.kind !== "door" && el.kind !== "window")) continue;
    const type = el.kind as "door" | "window";
    el.kind = "opening";
    el.type = "unlisted";
    el.treatment = { head: "square", lining: "none", sill: "none" };
    const sound = typeof el.id === "string" && [el.distanceAlongWall, el.width, el.height, el.sillHeight].every(isNum) && (el.width as number) > 0 && (el.height as number) > 0;
    if (sound) setOpeningType(doc, el as unknown as OpeningElement, type);
    else el.type = type;
  }
}

// ---------- version 2 -> 3 and 3 -> 4: what hosted elements gained ----------

/** The casing style that draws like an old casing profile (a version 2 cased opening chose a profile, not a style). */
function casingStyleOf(on: unknown, profile: unknown): CasingStyle {
  if (on !== true) return "none";
  const match = (Object.entries(CASING_PROFILES) as [CasingStyle, TrimProfile | null][]).find(([style, p]) => style !== "flat" && p === profile);
  return match?.[0] ?? "colonial";
}

/** Casing that was on / off per face becomes a style per face; the old profile field of a cased opening is dropped. */
function upgradeCasing(casing: unknown): void {
  if (!isObj(casing)) return;
  for (const face of FACES) if (typeof casing[face] === "boolean") casing[face] = casingStyleOf(casing[face], casing.profile);
  delete casing.profile;
}

/**
 * Version 3 gave hosted elements more to say. An older file's elements get the defaults: a trim's one end
 * treatment applies to both ends and it caps no region; a fixture stands upright; a door's or cased
 * opening's casing becomes a style per face (on -> the style drawn like its profile, else Colonial; off ->
 * none) with a flat jamb; a door's transom becomes "fixed" if it had one. A caps region that names no
 * finish region on the trim's face is dropped.
 * Version 4: a door gets a leaf material (painted wood), no color overrides, satin-nickel hardware and its
 * handle at the usual 36 in; corner trim wraps the wall's end, other trim does not.
 * Anything unsound is left for the file check to report.
 */
export function upgradeHosted(doc: BuildingDocument): void {
  const elements = doc.elements as unknown[];
  for (const el of elements) {
    if (!isObj(el)) continue;
    if (el.kind === "trim") {
      if (el.ends === undefined && "endTreatment" in el) el.ends = { start: el.endTreatment, end: el.endTreatment };
      delete el.endTreatment;
      if (el.capsRegionId === undefined) el.capsRegionId = null;
      else if (typeof el.capsRegionId === "string" && !regionExists(elements, el, el.capsRegionId)) el.capsRegionId = null;
      el.wrapsEnd ??= el.application === "corner-trim";
    }
    if (el.kind === "fixture") el.rotation ??= 0;
    if (el.kind === "opening") {
      if (isObj(el.door)) {
        el.door.leafMaterial ??= DEFAULT_DOOR_MATERIAL;
        el.door.leafColor ??= null;
        el.door.frameColor ??= null;
        el.door.hardwareFinish ??= DEFAULT_HARDWARE_FINISH;
      }
      const door = isObj(el.door) && isObj(el.door.frame) ? el.door.frame : undefined;
      if (door) {
        door.handleHeight ??= DOOR_HANDLE_HEIGHT.usual;
        door.jamb ??= "flat";
        upgradeCasing(door.casing);
        if (typeof door.transom === "boolean") {
          door.transom = door.transom ? "fixed" : "none";
          // Version 2 sized the leaf without taking the transom off the height, so the unit an old file
          // carries may no longer fit its rough opening: fit it again rather than load with a rule error.
          if (door.transom === "fixed") refitUpgradedDoor(el);
        }
      }
      if (isObj(el.cased)) {
        el.cased.jamb ??= "flat";
        upgradeCasing(el.cased.casing);
      }
    }
  }
}

/**
 * Fits an upgraded door's leaf to its rough opening when it no longer fits. Only when every size involved
 * is a number: anything unsound is left as it is for the file check to report.
 */
function refitUpgradedDoor(el: Record<string, unknown>): void {
  const door = el.door, frame = isObj(door) ? door.frame : undefined;
  if (!isObj(door) || !isObj(frame)) return;
  const sizes = [el.width, el.height, door.unitWidth, door.unitHeight, frame.jambThickness, frame.sidelightWidth, frame.transomHeight];
  if (!sizes.every((n) => typeof n === "number" && Number.isFinite(n))) return;
  const opening = el as unknown as OpeningElement;
  if (!doorFitsRough(opening, opening.door!)) fitDoorToRough(opening);
}

/** Whether the trim's wall has a finish region with this id on the trim's face. */
function regionExists(elements: unknown[], trim: Record<string, unknown>, regionId: string): boolean {
  const wall = elements.find((e) => isObj(e) && e.kind === "wall" && e.id === trim.wallId);
  const face = isObj(wall) && isObj(wall.faces) ? wall.faces[trim.face as string] : undefined;
  return isObj(face) && Array.isArray(face.regions) && face.regions.some((r) => isObj(r) && r.id === regionId);
}

// ---------- foundations and access (version 5) ----------

const text: Check = (v) => (typeof v === "string" && v.length > 0 ? null : "must be text");
const planPoint: Check = (v) => (isObj(v) && isNum(v.x) && isNum(v.z) ? null : "must be a point { x, z }");
const material: Check = (v, doc) => (doc.materials.some((m) => m?.id === v) ? null : `names a material that does not exist ("${v}")`);
const wholeNumber = (min: number, max: number): Check => (v) => (Number.isInteger(v) && (v as number) >= min && (v as number) <= max ? null : `must be a whole number from ${min} to ${max}`);

/** A list of items of one shape, each with an id of its own. */
function listOf(v: unknown, shape: Shape, path: string, doc: BuildingDocument): string[] {
  if (!Array.isArray(v)) return [`${path} must be a list`];
  const problems: string[] = [];
  const ids = new Set<unknown>();
  v.forEach((item, i) => {
    problems.push(...checkShape(item, shape, `${path}[${i}]`, doc));
    if (isObj(item)) { if (ids.has(item.id)) problems.push(`${path}: id "${item.id}" is used more than once`); ids.add(item.id); }
  });
  return problems;
}

const FOUNDATION: Shape = {
  elevation: { verticalOffset: anyNumber, grade: anyNumber },
  slab: { thickness: positive, materialId: material, finish: keyOf(SLAB_FINISH_LABELS), topElevation: anyNumber },
  wall: { thickness: positive, material: keyOf(FOUNDATION_WALL_MATERIAL_LABELS), topElevation: anyNumber, bottomElevation: anyNumber },
  footing: { width: positive, thickness: positive },
  thickenedEdge: { width: positive, depth: positive },
  crawlspace: { groundElevation: anyNumber, vents: { enabled: bool, spacing: positive, width: positive, height: positive } },
  basement: { floorElevation: anyNumber, windowWells: bool },
  pavement: { slope: between(0, 1), sections: wholeNumber(1, 1000), texture: keyOf(PAVEMENT_TEXTURE_LABELS) },
  piers: { shape: keyOf(PIER_SHAPE_LABELS), size: positive, height: zeroOrMore, beamWidth: positive, beamDepth: positive },
};

/** Problems with a foundation beyond its schema fields: its preset, its corners and edge ids, and every part's sizes. */
export function checkFoundation(el: Record<string, unknown>, doc: BuildingDocument): string[] {
  const problems = checkShape(el, FOUNDATION, "", doc);
  if (typeof el.assemblyId !== "string" || !Object.hasOwn(FOUNDATION_ASSEMBLIES, el.assemblyId)) problems.push("assemblyId is not a known foundation assembly");
  if (Array.isArray(el.footprint)) {
    const ids = new Set<unknown>();
    el.footprint.forEach((c, i) => {
      if (!isObj(c) || typeof c.edgeId !== "string" || !c.edgeId) problems.push(`footprint[${i}].edgeId must be text (the id of the edge that starts at this corner)`);
      else if (ids.has(c.edgeId)) problems.push(`footprint: edge id "${c.edgeId}" is used more than once`);
      else ids.add(c.edgeId);
      if (isObj(c) && c.edgeName !== undefined && typeof c.edgeName !== "string") problems.push(`footprint[${i}].edgeName must be text`);
    });
  }
  if (isObj(el.supports)) {
    problems.push(...listOf(el.supports.paths, { id: text, from: planPoint, to: planPoint, width: positive, thickness: positive }, "supports.paths", doc));
    problems.push(...listOf(el.supports.pads, { id: text, point: planPoint, width: positive, thickness: positive }, "supports.pads", doc));
  } else problems.push("supports is missing");
  if (isObj(el.piers)) {
    problems.push(...listOf(el.piers.positions, { id: text, point: planPoint }, "piers.positions", doc));
    if (Array.isArray(el.piers.positions)) el.piers.positions.forEach((p, i) => {
      if (!isObj(p)) return;
      if (p.size !== undefined && positive(p.size, doc)) problems.push(`piers.positions[${i}].size must be a number more than 0`);
      if (p.height !== undefined && zeroOrMore(p.height, doc)) problems.push(`piers.positions[${i}].height must be a number, 0 or more`);
      if (p.shape !== undefined && keyOf(PIER_SHAPE_LABELS)(p.shape, doc)) problems.push(`piers.positions[${i}].shape must be square or round`);
    });
    problems.push(...listOf(el.piers.beams, { id: text, from: planPoint, to: planPoint }, "piers.beams", doc));
  }
  return problems;
}

const ACCESS_SPECS: Record<Exclude<AccessType, "unlisted">, { key: "crawlspaceAccess" | "basementWindow" | "basementDoor" | "utilitySleeve"; shape: Shape }> = {
  "crawlspace-access": { key: "crawlspaceAccess", shape: { panel: keyOf(CRAWLSPACE_PANEL_LABELS), material: keyOf(CRAWLSPACE_ACCESS_MATERIAL_LABELS) } },
  "basement-window": { key: "basementWindow", shape: { preset: keyOf(BASEMENT_WINDOW_PRESET_LABELS), frame: keyOf(BASEMENT_WINDOW_FRAME_LABELS), well: keyOf(WINDOW_WELL_LABELS), wellDepth: positive } },
  "basement-door": { key: "basementDoor", shape: { style: keyOf(BASEMENT_DOOR_STYLE_LABELS), material: keyOf(BASEMENT_DOOR_MATERIAL_LABELS) } },
  "utility-sleeve": { key: "utilitySleeve", shape: { purpose: keyOf(SLEEVE_PURPOSE_LABELS), material: keyOf(SLEEVE_MATERIAL_LABELS), diameter: positive } },
};

/** Problems with an access beyond its schema fields: its host (an edge of its foundation, or the slab with a point) and its type's options. */
export function checkAccess(el: Record<string, unknown>, doc: BuildingDocument): string[] {
  const problems: string[] = [];
  const host = el.host;
  if (isObj(host) && host.slab === true) {
    if (planPoint(el.point, doc)) problems.push("point must be a point { x, z } (the center of a cut through the slab)");
  } else if (isObj(host) && typeof host.edgeId === "string") {
    const f = (doc.elements as unknown[]).find((e) => isObj(e) && e.id === el.foundationId);
    if (isObj(f) && Array.isArray(f.footprint) && !f.footprint.some((c) => isObj(c) && c.edgeId === host.edgeId))
      problems.push(`host.edgeId names an edge its foundation does not have ("${host.edgeId}")`);
    if (el.point !== null && el.point !== undefined) problems.push("point must be null for a cut in a foundation wall");
  } else problems.push("host must be { edgeId } (a foundation wall) or { slab: true }");
  for (const [type, spec] of Object.entries(ACCESS_SPECS)) {
    if (el.type === type || el[spec.key] !== undefined) problems.push(...checkShape(el[spec.key], spec.shape, spec.key, doc));
  }
  return problems;
}

/** A wall's support: null, or a foundation that exists and one of its edges. */
export function checkWallSupport(el: Record<string, unknown>, doc: BuildingDocument): string[] {
  const s = el.support;
  if (s === null) return [];
  if (!isObj(s) || typeof s.foundationId !== "string" || typeof s.edgeId !== "string") return ["support must be null or { foundationId, edgeId }"];
  const f = (doc.elements as unknown[]).find((e) => isObj(e) && e.id === s.foundationId);
  if (!isObj(f) || f.kind !== "foundation") return [`support names a foundation that does not exist ("${s.foundationId}")`];
  if (Array.isArray(f.footprint) && !f.footprint.some((c) => isObj(c) && c.edgeId === s.edgeId)) return [`support names an edge its foundation does not have ("${s.edgeId}")`];
  return [];
}

// ---------- version 4 -> 5 ----------

/**
 * Up to version 4 a "foundation" was a plain slab: a footprint of points, a thickness and a material. It becomes a
 * FoundationElement of type 1 (slab-on-grade, thickened edge) with the default preset, its footprint turned
 * counter-clockwise with edge ids, and its own thickness and material kept. Its id and name are kept.
 * Anything unsound is left as it is for the file check to report.
 */
export function upgradeFoundations(doc: BuildingDocument): void {
  doc.elements = (doc.elements as unknown[]).map((el) => {
    if (!isObj(el) || el.kind !== "foundation" || el.foundationType !== undefined) return el;
    const points = el.footprint;
    if (typeof el.id !== "string" || !Array.isArray(points) || points.length < 3 || !points.every((p) => isObj(p) && isNum(p.x) && isNum(p.z))) return el;
    const storyId = typeof el.storyId === "string" ? el.storyId : "";
    const base = (doc.stories as unknown[]).find((s): s is { id: string; baseElevation: number } => isObj(s) && s.id === storyId && isNum(s.baseElevation))?.baseElevation ?? 0;
    const f = makeFoundation(el.id, storyId, base, "slab-thickened-edge", points as { x: number; z: number }[]);
    if (typeof el.name === "string" && el.name.trim()) f.name = el.name;
    if (isNum(el.thickness) && el.thickness > 0) f.slab.thickness = el.thickness;
    if (typeof el.materialId === "string") f.slab.materialId = el.materialId;
    return f;
  }) as typeof doc.elements;
}
