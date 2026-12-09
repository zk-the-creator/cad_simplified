// The settings of an opening shown in the Property Inspector, as data: the Type row, then for each opening
// type the foldable panes and the fields in them. Every option list comes from the catalogs in
// ../document/openings.ts. A door's sides are given as Face A (the interior face) and Face B (the exterior).
import type {
  CasingStyle, DoorSpec, GlazingLook, JambStyle, Movement, OpeningElement, OpeningTreatment, OpeningType, TransomKind, WallFaceRole, WindowPreset, WindowSpec,
} from "../document/types";
import {
  applyHardware, applyWindowPreset, CASING_STYLE_LABELS, DOOR_FRAME_COLOR, DOOR_HANDLE_HEIGHT, DOOR_LEAF_DESIGN_LABELS, DOOR_MATERIALS, DOOR_LEAVES_LABELS, DOOR_OPERATION_LABELS, DOOR_PANEL_COUNTS,
  fitDoorToRough, fitUnitToRough, FRAME_MATERIALS, GLAZING_LABELS, GRILLE_LABELS, HARDWARE_FINISHES, HARDWARE_OPTIONS, hardwareOf, HEAD_LABELS, JAMB_LABELS, LATCH_LABELS,
  LINING_LABELS, MOVEMENT_AXIS_LABELS, NICHE_BACK_LABELS, OPENING_TYPES, PASSAGE_CORNER_LABELS, ROUGH_ALLOWANCE, setOpeningType, SIDELIGHT_LABELS,
  SIDE_LABELS, SILL_LABELS, syncDoorMovement, THRESHOLD_LABELS, TRANSOM_LABELS, WINDOW_HANDLE_LABELS, WINDOW_PRESETS,
} from "../document/openings";
import { TRIM_MATERIALS } from "../document/trim";
import { faceLook } from "../geometry/appearance";
import { FACE_OPTIONS, opts, type Field, type FieldContext, type FieldPane } from "./fields";

type F = Field<OpeningElement>;
type Pane = FieldPane<OpeningElement>;

const win = (o: OpeningElement) => o.window!;
const door = (o: OpeningElement) => o.door!;
const fromFloor = (o: OpeningElement) => OPENING_TYPES[o.type].fromFloor;
/** The window or door unit's size, whichever the opening holds. */
/** A door with no handle or lockset has no handle height or hardware finish to set. */
const hasHardware = (o: OpeningElement): boolean => hardwareOf(door(o)) !== "none";
/** The width of a door's moving leaf: the whole unit for a single leaf, its share of a pair or a panel-plus-fixed unit. */
const leafWidth = (o: OpeningElement): number => {
  const d = door(o);
  if (d.leaves === "single") return d.unitWidth;
  if (d.leaves === "pair-unequal") return d.unitWidth * d.activeShare;
  return d.unitWidth / 2;
};
const unit = (o: OpeningElement): { unitWidth: number; unitHeight: number } | undefined => (o.type === "window" ? o.window : o.type === "door" ? o.door : undefined);
/** The color of the wall face an opening's finish would otherwise match. */
const wallColor = (ctx: FieldContext, role: WallFaceRole = "interior") => (ctx.wall ? faceLook(ctx.doc, ctx.wall.faces[role]).color : "#ffffff");
const EPS = 1e-6;

/** What the opening is: the first row of its settings. */
export const TYPE_FIELD: F = {
  key: "type", label: "Type", kind: "choice", options: () => opts(OPENING_TYPES), get: (o) => o.type,
  set: (o, v, { doc }) => setOpeningType(doc, o, v as OpeningType),
};

// ---------- Rough Opening (every type) ----------

/**
 * Change the rough opening on one axis. The unit inside keeps its own size - unless it would then stick
 * out of the hole, in which case it is fitted to the hole again.
 */
function setRough(o: OpeningElement, axis: "width" | "height", meters: number) {
  o[axis] = meters;
  const u = unit(o);
  if (u && (u.unitWidth > o.width - ROUGH_ALLOWANCE + EPS || u.unitHeight > o.height - ROUGH_ALLOWANCE + EPS)) fitUnitToRough(o);
}

const DEPTH_OPTIONS = [{ value: "through", label: "Through the wall" }, { value: "recess", label: "Recess / niche" }];
/** Types with something set into the hole, which a recess cannot hold. */
const holdsUnit = (o: OpeningElement) => o.type !== "unlisted" && o.type !== "niche";
const treatment = <K extends keyof OpeningTreatment>(key: K, label: string, labels: Record<OpeningTreatment[K], string>, when?: (o: OpeningElement) => boolean): F => ({
  key: `treatment.${key}`, label, kind: "choice", options: () => opts(labels), when,
  get: (o) => o.treatment[key], set: (o, v) => { o.treatment[key] = v as OpeningTreatment[K]; },
});

const ROUGH_SILL_NOTE = "Height of the cut's bottom above the wall's bottom.";
const ROUGH_PANE: Pane = {
  key: "rough", title: "Rough Opening",
  fields: [
    { key: "roughWidth", label: "Rough width", kind: "length", small: true, min: 0.01, get: (o) => o.width, set: (o, m) => setRough(o, "width", m),
      note: "The cut in the wall; the unit set into it has its own size below." },
    { key: "roughHeight", label: "Rough height", kind: "length", small: true, min: 0.01, get: (o) => o.height, set: (o, m) => setRough(o, "height", m) },
    { key: "sill", label: "Rough sill", kind: "length", min: 0, when: (o) => !fromFloor(o), get: (o) => o.sillHeight, set: (o, m) => { o.sillHeight = m; }, note: ROUGH_SILL_NOTE },
    { key: "sill-floor", label: "Rough sill", kind: "length", when: fromFloor, get: (o) => o.sillHeight,
      why: "A door, cased opening or passage starts at the bottom of the wall.", note: ROUGH_SILL_NOTE },
    { key: "along", label: "Along wall", kind: "length", min: 0, get: (o) => o.distanceAlongWall, set: (o, m) => { o.distanceAlongWall = m; },
      note: "Center of the cut, from the wall's start." },
    { key: "depth", label: "Depth", kind: "choice", options: () => DEPTH_OPTIONS, get: (o) => (o.type === "niche" ? "recess" : "through"),
      // a recess is our "niche" type; the hole of a window, door, cased opening or passage goes through by definition
      check: (o, v) => (v === "recess" && holdsUnit(o) ? `this opening holds a ${OPENING_TYPES[o.type].label.toLowerCase()}: choose Unlisted first.` : null),
      set: (o, v, { doc }) => setOpeningType(doc, o, v === "recess" ? "niche" : "unlisted") },
    { key: "recessDepth", label: "Recess depth", kind: "length", small: true, min: 0.005, when: (o) => o.type === "niche", get: (o) => o.niche!.depth, set: (o, m) => { o.niche!.depth = m; },
      check: (_o, m, ctx) => (ctx.wall && m >= ctx.wall.thickness ? "a recess stops inside the wall: enter less than the wall's thickness." : null) },
    { key: "recessFace", label: "Recess face", kind: "choice", when: (o) => o.type === "niche", options: () => FACE_OPTIONS,
      get: (o) => o.niche!.face, set: (o, v) => { o.niche!.face = v as WallFaceRole; } },
    // how the hole itself is finished (a cased opening and a passage show the head in their own pane)
    treatment("head", "Head", HEAD_LABELS, (o) => o.type !== "cased-opening" && o.type !== "passage"),
    treatment("lining", "Jamb finish", LINING_LABELS),
    treatment("sill", "Sill finish", SILL_LABELS, (o) => !fromFloor(o)),
  ],
};

// ---------- movement (windows and doors) ----------

const slides = (m: Movement) => m.axis.startsWith("slide");
const hinges = (m: Movement) => m.axis !== "none" && !slides(m);
const previewField = (of: (o: OpeningElement) => Movement, note: string): F => ({
  key: "openPercent", label: "Preview open", kind: "number", min: 0, max: 100, unit: " %", when: (o) => of(o).axis !== "none",
  get: (o) => of(o).openPercent, set: (o, v) => { of(o).openPercent = v; }, note,
});
/** Travel is kept in degrees for a hinge or fold, and as 0 - 1 of the moving part's own size for a slide. */
const hingeTravelField = (label: string, of: (o: OpeningElement) => Movement): F => ({
  key: "travelDegrees", label, kind: "number", min: 0, max: 180, unit: "\u00b0", when: (o) => hinges(of(o)),
  get: (o) => of(o).maxTravel, set: (o, v) => { of(o).maxTravel = v; },
});
/** A slide's travel, shown as a length: its share of the moving part's size along the slide. */
const slideTravelField = (label: string, of: (o: OpeningElement) => Movement, span: (o: OpeningElement) => number, refusal: string): F => ({
  key: "travelLength", label, kind: "length", min: 0, when: (o) => slides(of(o)),
  get: (o) => of(o).maxTravel * span(o), set: (o, m) => { of(o).maxTravel = span(o) > 0 ? m / span(o) : 0; },
  check: (o, m) => (m > span(o) + EPS ? refusal : null),
});

// ---------- window ----------

const hasSplit = (o: OpeningElement) => win(o).layout.sections.length > 1;
const SPLIT_OPTIONS = [{ value: "none", label: "Single section" }, { value: "columns", label: "Columns" }, { value: "rows", label: "Rows" }];
/** The most sections a window unit can be split into. */
const MAX_SECTIONS = 8;

/** "1, 2, 1" -> [1, 2, 1]: two to eight positive numbers, or null. */
export function parseProportions(text: string): number[] | null {
  const parts = text.split(/[,\s]+/).filter(Boolean).map(Number);
  return parts.length >= 2 && parts.length <= MAX_SECTIONS && parts.every((n) => Number.isFinite(n) && n > 0) ? parts : null;
}

/**
 * The size of the moving sash along its slide: the unit's width (or height for a sash that slides up),
 * or the operable section's share of it when the unit is split that way.
 */
export function sashSpan(o: OpeningElement): number {
  const w = win(o), { direction, sections } = w.layout;
  const upward = w.movement.axis === "slide-up";
  const whole = upward ? w.unitHeight : w.unitWidth;
  if (sections.length < 2 || direction !== (upward ? "rows" : "columns")) return whole;
  const moving = sections.find((s) => s.operable) ?? sections[0];
  const total = sections.reduce((sum, s) => sum + s.proportion, 0);
  return total > 0 ? (whole * moving.proportion) / total : whole;
}

const WINDOW_SIZE_PANE: Pane = {
  key: "size", title: "Size & Placement",
  fields: [
    { key: "preset", label: "Preset", kind: "choice", reapply: true, options: () => opts(WINDOW_PRESETS),
      get: (o) => win(o).preset, set: (o, v) => applyWindowPreset(o, v as WindowPreset),
      note: "Choosing a preset sets how the sash moves and its hardware." },
    { key: "unitWidth", label: "Unit width", kind: "length", small: true, min: 0.05, get: (o) => win(o).unitWidth, set: (o, m) => { win(o).unitWidth = m; },
      check: (o, m) => (m > o.width + EPS ? "the unit must fit inside the rough opening (make the rough opening wider first)." : null) },
    { key: "unitHeight", label: "Unit height", kind: "length", small: true, min: 0.05, get: (o) => win(o).unitHeight, set: (o, m) => { win(o).unitHeight = m; },
      check: (o, m) => (m > o.height + EPS ? "the unit must fit inside the rough opening (make the rough opening taller first)." : null) },
    // the unit is centered in its rough opening, so these two follow from the Rough Opening pane
    { key: "unitSill", label: "Sill height", kind: "length", get: (o) => o.sillHeight + (o.height - win(o).unitHeight) / 2,
      why: "Follows from the rough opening: the unit is centered in it.",
      note: "Bottom of the unit above the wall's bottom; the rough opening keeps its own sill." },
    { key: "unitAlong", label: "Along wall", kind: "length", get: (o) => o.distanceAlongWall, why: "Follows from the rough opening: the unit is centered in it." },
  ],
};
const WINDOW_FRAME_PANE: Pane = {
  key: "frame", title: "Frame & Sash",
  fields: [
    { key: "frame.faceWidth", label: "Frame face width", kind: "length", small: true, min: 0.005, max: 0.5, get: (o) => win(o).frame.faceWidth, set: (o, m) => { win(o).frame.faceWidth = m; },
      note: "The fixed perimeter of the unit (not the wall's rough framing)." },
    { key: "frame.depth", label: "Frame jamb depth", kind: "length", small: true, min: 0.005, max: 1, get: (o) => win(o).frame.depth, set: (o, m) => { win(o).frame.depth = m; } },
    { key: "sash.faceWidth", label: "Sash stile width", kind: "length", small: true, min: 0.005, max: 0.5, get: (o) => win(o).sash.faceWidth, set: (o, m) => { win(o).sash.faceWidth = m; },
      note: "The sash holds the glass and may move." },
    { key: "sash.thickness", label: "Sash thickness", kind: "length", small: true, min: 0.005, max: 0.5, get: (o) => win(o).sash.thickness, set: (o, m) => { win(o).sash.thickness = m; } },
  ],
};
/** Layout: one section, or columns / rows in the proportions typed, each fixed or operable. The fields depend on how many sections there are. */
function windowLayoutPane(o: OpeningElement): Pane {
  const sectionFields: F[] = win(o).layout.sections.map((_, i) => ({
    key: `section.${i}`, label: `Section ${i + 1}`, kind: "choice", when: hasSplit,
    options: () => [{ value: "fixed", label: "Fixed" }, { value: "operable", label: "Operable" }],
    get: (o) => (win(o).layout.sections[i]?.operable ? "operable" : "fixed"),
    set: (o, v) => { const s = win(o).layout.sections[i]; if (s) s.operable = v === "operable"; },
  }));
  return {
    key: "layout", title: "Layout",
    fields: [
      { key: "split", label: "Split into", kind: "choice", options: () => SPLIT_OPTIONS,
        get: (o) => (hasSplit(o) ? win(o).layout.direction : "none"),
        set: (o, v) => {
          const layout = win(o).layout;
          if (v === "none") { layout.sections = [layout.sections[0] ?? { proportion: 1, operable: true }]; return; }
          layout.direction = v as WindowSpec["layout"]["direction"];
          // a split needs at least two sections: a second one like the first
          if (layout.sections.length < 2) layout.sections = [layout.sections[0] ?? { proportion: 1, operable: true }, { proportion: 1, operable: layout.sections[0]?.operable ?? true }];
        } },
      { key: "proportions", label: "Proportions", kind: "text", when: hasSplit,
        get: (o) => win(o).layout.sections.map((s) => String(Number(s.proportion.toFixed(3)))).join(", "),
        check: (_o, v) => (parseProportions(v) ? null : `enter one positive number per section, separated by commas, e.g. 1, 2, 1 (up to ${MAX_SECTIONS} sections).`),
        set: (o, v) => {
          const layout = win(o).layout, sizes = parseProportions(v)!;
          layout.sections = sizes.map((proportion, i) => ({ proportion, operable: layout.sections[i]?.operable ?? true }));
        },
        note: "Relative sizes of the sections, e.g. 1, 2, 1 for a wide center." },
      ...sectionFields,
    ],
    note: (o) => (hasSplit(o) ? (win(o).layout.direction === "columns" ? "Columns are listed left to right as seen from the interior face." : "Rows are listed from top to bottom.") : undefined),
  };
}
const WINDOW_LOOK_PANE: Pane = {
  key: "appearance", title: "Appearance & Hardware",
  fields: [
    { key: "frame.material", label: "Frame material", kind: "choice", options: () => opts(FRAME_MATERIALS),
      get: (o) => win(o).frame.material, set: (o, v) => { win(o).frame.material = v; win(o).frame.color = null; } },
    { key: "frame.color", label: "Frame color", kind: "color", get: (o) => win(o).frame.color ?? "",
      shown: (o) => FRAME_MATERIALS[win(o).frame.material]?.color ?? "#ffffff", set: (o, v) => { win(o).frame.color = v || null; } },
    { key: "glazing", label: "Glazing", kind: "choice", options: () => opts(GLAZING_LABELS), get: (o) => win(o).glazing, set: (o, v) => { win(o).glazing = v as GlazingLook; } },
    { key: "grille", label: "Grille pattern", kind: "choice", options: () => opts(GRILLE_LABELS), get: (o) => win(o).grille, set: (o, v) => { win(o).grille = v as WindowSpec["grille"]; } },
    { key: "latch", label: "Latch", kind: "choice", options: () => opts(LATCH_LABELS), get: (o) => win(o).latch, set: (o, v) => { win(o).latch = v as WindowSpec["latch"]; },
      note: "\"Double latch\" is hardware; \"double-hung\" is how the sashes move." },
    { key: "handle", label: "Handle", kind: "choice", options: () => opts(WINDOW_HANDLE_LABELS), get: (o) => win(o).handle, set: (o, v) => { win(o).handle = v as WindowSpec["handle"]; } },
  ],
};
/** Change how a sash moves; the allowed travel is brought into the new kind's range (degrees or a share). */
function setAxis(movement: Movement, axis: Movement["axis"]) {
  const wasSlide = slides(movement), wasNone = movement.axis === "none";
  movement.axis = axis;
  if (axis === "none") { movement.openPercent = 0; return; }
  if (slides(movement) && (!wasSlide || wasNone || movement.maxTravel > 1)) movement.maxTravel = 1;
  else if (!slides(movement) && (wasSlide || wasNone || movement.maxTravel <= 1)) movement.maxTravel = 90;
}
const WINDOW_MOVEMENT_PANE: Pane = {
  key: "movement", title: "Movement",
  fields: [
    { key: "axis", label: "Moves", kind: "choice", options: () => opts(MOVEMENT_AXIS_LABELS).filter((x) => x.value !== "fold"), // folding is for bi-fold doors
      get: (o) => win(o).movement.axis, set: (o, v) => setAxis(win(o).movement, v as Movement["axis"]) },
    hingeTravelField("Opens to", (o) => win(o).movement),
    slideTravelField("Travel", (o) => win(o).movement, sashSpan, "the sash cannot slide further than its own size."),
    previewField((o) => win(o).movement, "The moving sash is exported as a named child mesh with its pivot."),
  ],
};
const WINDOW_PANES = (o: OpeningElement): Pane[] => [WINDOW_SIZE_PANE, WINDOW_FRAME_PANE, windowLayoutPane(o), WINDOW_LOOK_PANE, WINDOW_MOVEMENT_PANE];

// ---------- door ----------

const swings = (o: OpeningElement) => door(o).operation === "hinged" || door(o).operation === "bifold";
const paired = (o: OpeningElement) => door(o).leaves !== "single";
/** Set part of the door frame and refit the leaf to what is left of the rough opening. */
const refit = (change: (d: DoorSpec, v: string) => void) => (o: OpeningElement, v: string) => { change(door(o), v); fitDoorToRough(o); };
const casingOn = (o: OpeningElement) => door(o).frame.casing.interior !== "none" || door(o).frame.casing.exterior !== "none";

const DOOR_LEAF_PANE: Pane = {
  key: "leaf", title: "Operation & Leaf",
  fields: [
    { key: "operation", label: "Operation", kind: "choice", options: () => opts(DOOR_OPERATION_LABELS),
      get: (o) => door(o).operation,
      set: (o, v) => {
        const d = door(o);
        d.operation = v as DoorSpec["operation"];
        syncDoorMovement(d);
        // a door in a track takes a flush pull; a door that swings gets a lever back
        if (!swings(o)) applyHardware(d, "flush-pull"); else if (d.frame.handle === "flush-pull") applyHardware(d, "lever-passage");
      },
      note: "Choosing an operation sets its travel, jamb and hardware defaults." },
    { key: "leaves", label: "Leaves", kind: "choice", options: () => opts(DOOR_LEAVES_LABELS),
      get: (o) => door(o).leaves, set: (o, v) => { door(o).leaves = v as DoorSpec["leaves"]; syncDoorMovement(door(o)); } },
    { key: "activeLeaf", label: "Active leaf", kind: "choice", when: paired, options: () => opts(SIDE_LABELS),
      get: (o) => door(o).activeLeaf, set: (o, v) => { door(o).activeLeaf = v as "left" | "right"; } },
    { key: "activeShare", label: "Active leaf share", kind: "number", min: 50, max: 80, unit: " %", when: (o) => door(o).leaves === "pair-unequal",
      get: (o) => Math.round(door(o).activeShare * 1000) / 10, set: (o, v) => { door(o).activeShare = v / 100; } },
    { key: "hingeSide", label: "Hinge side", kind: "choice", when: swings, options: () => [{ value: "left", label: "Left (seen from Face A)" }, { value: "right", label: "Right (seen from Face A)" }],
      get: (o) => door(o).hingeSide, set: (o, v) => { door(o).hingeSide = v as "left" | "right"; syncDoorMovement(door(o)); } },
    { key: "swing", label: "Swings toward", kind: "choice", when: swings, options: () => [{ value: "interior", label: "Toward Face A" }, { value: "exterior", label: "Toward Face B" }],
      get: (o) => door(o).swing, set: (o, v) => { door(o).swing = v as WallFaceRole; syncDoorMovement(door(o)); },
      note: "The swing arc is drawn in plan so it can be checked." },
    { key: "slideDirection", label: "Slides", kind: "choice", when: (o) => !swings(o), options: () => [{ value: "left", label: "To the left" }, { value: "right", label: "To the right" }],
      get: (o) => door(o).slideDirection, set: (o, v) => { door(o).slideDirection = v as "left" | "right"; syncDoorMovement(door(o)); },
      note: "The travel arrow is drawn in plan; a pocket door's cavity is reserved." },
    { key: "leafDesign", label: "Leaf design", kind: "choice", options: () => opts(DOOR_LEAF_DESIGN_LABELS),
      get: (o) => door(o).leafDesign, set: (o, v) => { door(o).leafDesign = v as DoorSpec["leafDesign"]; } },
    { key: "panels", label: "Panels", kind: "choice", when: (o) => door(o).leafDesign === "paneled",
      options: () => DOOR_PANEL_COUNTS.map((n) => ({ value: String(n), label: `${n} panels` })),
      get: (o) => String(door(o).panels), set: (o, v) => { door(o).panels = Number(v); } },
    { key: "glazing", label: "Glazing", kind: "choice", options: () => opts(GLAZING_LABELS), get: (o) => door(o).glazing, set: (o, v) => { door(o).glazing = v as GlazingLook; } },
    // what the leaf is made of, and a color of its own over that (choosing a material goes back to the material's color)
    { key: "leafMaterial", label: "Leaf material", kind: "choice", options: () => opts(DOOR_MATERIALS),
      get: (o) => door(o).leafMaterial, set: (o, v) => { door(o).leafMaterial = v; door(o).leafColor = null; } },
    { key: "leafColor", label: "Leaf color", kind: "color", get: (o) => door(o).leafColor ?? "",
      shown: (o) => DOOR_MATERIALS[door(o).leafMaterial]?.color ?? "#ffffff", set: (o, v) => { door(o).leafColor = v || null; },
      note: (o) => (DOOR_MATERIALS[door(o).leafMaterial]?.paintable === false ? "A stained or factory-finished leaf normally keeps its own color." : undefined) },
    { key: "unitWidth", label: "Unit width", kind: "length", small: true, min: 0.05, get: (o) => door(o).unitWidth, set: (o, m) => { door(o).unitWidth = m; },
      check: (o, m) => (m > o.width + EPS ? "the unit must fit inside the rough opening (make the rough opening wider first)." : null) },
    { key: "unitHeight", label: "Unit height", kind: "length", small: true, min: 0.05, get: (o) => door(o).unitHeight, set: (o, m) => { door(o).unitHeight = m; },
      check: (o, m) => (m > o.height + EPS ? "the unit must fit inside the rough opening (make the rough opening taller first)." : null) },
    { key: "leafThickness", label: "Leaf thickness", kind: "length", small: true, min: 0.01, max: 0.2, get: (o) => door(o).leafThickness, set: (o, m) => { door(o).leafThickness = m; } },
  ],
  note: "Face A is the interior face, Face B the exterior.",
};
const DOOR_FRAME_PANE: Pane = {
  key: "frame", title: "Frame & Accessories",
  fields: [
    { key: "jamb", label: "Jamb", kind: "choice", options: () => opts(JAMB_LABELS), get: (o) => door(o).frame.jamb, set: (o, v) => { door(o).frame.jamb = v as JambStyle; } },
    { key: "jambThickness", label: "Jamb thickness", kind: "length", small: true, min: 0.005, max: 0.2, get: (o) => door(o).frame.jambThickness,
      set: (o, m) => { door(o).frame.jambThickness = m; fitDoorToRough(o); } },
    { key: "casing.interior", label: "Casing, Face A", kind: "choice", options: () => opts(CASING_STYLE_LABELS),
      get: (o) => door(o).frame.casing.interior, set: (o, v) => { door(o).frame.casing.interior = v as CasingStyle; } },
    { key: "casing.exterior", label: "Casing, Face B", kind: "choice", options: () => opts(CASING_STYLE_LABELS),
      get: (o) => door(o).frame.casing.exterior, set: (o, v) => { door(o).frame.casing.exterior = v as CasingStyle; } },
    { key: "casing.width", label: "Casing width", kind: "length", small: true, min: 0.01, max: 0.5, when: casingOn, get: (o) => door(o).frame.casing.width, set: (o, m) => { door(o).frame.casing.width = m; } },
    { key: "frameColor", label: "Frame color", kind: "color", get: (o) => door(o).frameColor ?? "", shown: () => DOOR_FRAME_COLOR, set: (o, v) => { door(o).frameColor = v || null; },
      note: "The jambs and the casing." },
    { key: "threshold", label: "Threshold", kind: "choice", options: () => opts(THRESHOLD_LABELS),
      get: (o) => door(o).frame.threshold, set: (o, v) => { door(o).frame.threshold = v as DoorSpec["frame"]["threshold"]; } },
    { key: "hardware", label: "Handle / lockset", kind: "choice", options: () => HARDWARE_OPTIONS.map(({ value, label }) => ({ value, label })),
      get: (o) => hardwareOf(door(o)), set: (o, v) => applyHardware(door(o), v) },
    { key: "handleHeight", label: "Handle height", kind: "length", small: true, min: DOOR_HANDLE_HEIGHT.min, max: DOOR_HANDLE_HEIGHT.max, when: hasHardware,
      get: (o) => door(o).frame.handleHeight, set: (o, m) => { door(o).frame.handleHeight = m; },
      note: "Center of the handle / lockset above the bottom of the leaf." },
    { key: "hardwareFinish", label: "Hardware finish", kind: "choice", when: hasHardware, options: () => opts(HARDWARE_FINISHES),
      get: (o) => door(o).hardwareFinish, set: (o, v) => { door(o).hardwareFinish = v; },
      note: "The handle, lockset and hinges." },
    { key: "sidelight", label: "Sidelight", kind: "choice", options: () => opts(SIDELIGHT_LABELS),
      get: (o) => door(o).frame.sidelight, set: refit((d, v) => { d.frame.sidelight = v as DoorSpec["frame"]["sidelight"]; }),
      note: "A sidelight shares the rough opening: the leaf is refitted to the room it leaves." },
    { key: "sidelightWidth", label: "Sidelight width", kind: "length", small: true, min: 0.05, max: 2, when: (o) => door(o).frame.sidelight !== "none",
      get: (o) => door(o).frame.sidelightWidth, set: (o, m) => { door(o).frame.sidelightWidth = m; fitDoorToRough(o); } },
    { key: "peephole", label: "Peephole", kind: "toggle", get: (o) => door(o).frame.peephole, set: (o, v) => { door(o).frame.peephole = v; } },
    { key: "transom", label: "Transom", kind: "choice", options: () => opts(TRANSOM_LABELS),
      get: (o) => door(o).frame.transom, set: refit((d, v) => { d.frame.transom = v as TransomKind; }),
      note: "A transom shares the rough opening: the leaf is refitted below it." },
    { key: "transomHeight", label: "Transom height", kind: "length", small: true, min: 0.05, max: 2, when: (o) => door(o).frame.transom !== "none",
      get: (o) => door(o).frame.transomHeight, set: (o, m) => { door(o).frame.transomHeight = m; fitDoorToRough(o); } },
  ],
};
/** Movement: the note under it (what the swing or slide runs into) is added by the section, from the document's rules. */
const DOOR_MOVEMENT_PANE: Pane = {
  key: "movement", title: "Movement",
  fields: [
    hingeTravelField("Max travel", (o) => door(o).movement),
    slideTravelField("Max travel", (o) => door(o).movement, (o) => leafWidth(o), "a leaf cannot slide further than its own width."),
    previewField((o) => door(o).movement, "0 % = closed. The leaf is exported as a named child mesh pivoted at its hinge or track."),
  ],
};
const DOOR_PANES: Pane[] = [DOOR_LEAF_PANE, DOOR_FRAME_PANE, DOOR_MOVEMENT_PANE];

// ---------- cased opening, passage, niche ----------

const casedCasingOn = (o: OpeningElement) => o.cased!.casing.interior !== "none" || o.cased!.casing.exterior !== "none";
const CASED_PANES: Pane[] = [{
  key: "cased", title: "Jambs & Casing",
  fields: [
    { key: "jamb", label: "Jamb", kind: "choice", options: () => opts(JAMB_LABELS), get: (o) => o.cased!.jamb, set: (o, v) => { o.cased!.jamb = v as JambStyle; } },
    { key: "jambThickness", label: "Jamb thickness", kind: "length", small: true, min: 0.005, max: 0.2, get: (o) => o.cased!.jambThickness, set: (o, m) => { o.cased!.jambThickness = m; } },
    { key: "jambMaterial", label: "Jamb material", kind: "choice", options: () => opts(TRIM_MATERIALS),
      get: (o) => o.cased!.jambMaterial, set: (o, v) => { o.cased!.jambMaterial = v; o.cased!.color = null; } },
    { key: "color", label: "Color", kind: "color", get: (o) => o.cased!.color ?? "", shown: (o) => TRIM_MATERIALS[o.cased!.jambMaterial]?.color ?? "#ffffff", set: (o, v) => { o.cased!.color = v || null; } },
    { key: "casing.interior", label: "Casing, Face A", kind: "choice", options: () => opts(CASING_STYLE_LABELS),
      get: (o) => o.cased!.casing.interior, set: (o, v) => { o.cased!.casing.interior = v as CasingStyle; } },
    { key: "casing.exterior", label: "Casing, Face B", kind: "choice", options: () => opts(CASING_STYLE_LABELS),
      get: (o) => o.cased!.casing.exterior, set: (o, v) => { o.cased!.casing.exterior = v as CasingStyle; } },
    treatment("head", "Head", HEAD_LABELS),
    { key: "casing.width", label: "Casing width", kind: "length", small: true, min: 0.01, max: 0.5, when: casedCasingOn, get: (o) => o.cased!.casing.width, set: (o, m) => { o.cased!.casing.width = m; } },
  ],
  note: "Face A is the interior face, Face B the exterior.",
}];

const PASSAGE_PANES: Pane[] = [{
  key: "passage", title: "Passage",
  fields: [
    treatment("head", "Head", HEAD_LABELS),
    { key: "cornerFinish", label: "Corner bead", kind: "choice", options: () => opts(PASSAGE_CORNER_LABELS),
      get: (o) => o.passage!.cornerFinish, set: (o, v) => { o.passage!.cornerFinish = v as NonNullable<OpeningElement["passage"]>["cornerFinish"]; },
      note: "The wall's own finish wraps through the passage." },
    { key: "color", label: "Color", kind: "color", get: (o) => o.passage!.color ?? "", shown: (_o, ctx) => wallColor(ctx), set: (o, v) => { o.passage!.color = v || null; } },
  ],
}];

/** A niche's depth and face are in the Rough Opening pane (Depth: "Recess / niche"); this is what is inside. */
const NICHE_PANES: Pane[] = [{
  key: "niche", title: "Recess",
  fields: [
    { key: "shelves", label: "Shelves", kind: "number", min: 0, max: 12, integer: true, get: (o) => o.niche!.shelves, set: (o, v) => { o.niche!.shelves = v; } },
    { key: "backFinish", label: "Back finish", kind: "choice", options: () => opts(NICHE_BACK_LABELS),
      get: (o) => o.niche!.backFinish, set: (o, v) => { o.niche!.backFinish = v as NonNullable<OpeningElement["niche"]>["backFinish"]; } },
    { key: "color", label: "Color", kind: "color", get: (o) => o.niche!.color ?? "", shown: (o, ctx) => wallColor(ctx, o.niche!.face), set: (o, v) => { o.niche!.color = v || null; } },
  ],
  note: "A recess is cut into one face and stops inside the wall: its depth and face are under Rough Opening.",
}];

/** The panes of an opening: the rough opening first, then what its type adds. */
export function openingPanes(opening: OpeningElement): Pane[] {
  switch (opening.type) {
    case "window": return [ROUGH_PANE, ...WINDOW_PANES(opening)];
    case "door": return [ROUGH_PANE, ...DOOR_PANES];
    case "cased-opening": return [ROUGH_PANE, ...CASED_PANES];
    case "passage": return [ROUGH_PANE, ...PASSAGE_PANES];
    case "niche": return [ROUGH_PANE, ...NICHE_PANES];
    default: return [ROUGH_PANE];
  }
}
