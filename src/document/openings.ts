// Openings in walls: the catalog of types and options (U.S. terms), and the functions that make an
// opening, give it a type, and answer where it is. Everything here is data and pure functions; the
// Property Inspector builds its controls from the catalogs and the geometry reads the specs.
//
// Words used here:
//   rough opening - the hole the framing leaves free (what the user cut out): width, height, sill height
//   unit          - the window or door that goes into it, a little smaller (ROUGH_ALLOWANCE)
//   left / right  - as seen standing on the INTERIOR side looking at the wall (see sideSign in host.ts)
import type {
  BuildingDocument, CasedOpeningSpec, CasingStyle, DoorSpec, GlazingLook, JambStyle, Movement, NicheSpec, OpeningElement,
  OpeningTreatment, OpeningType, PassageSpec, SurfacePattern, TransomKind, TrimProfile, WallElement, WallFaceRole, WindowPreset, WindowSpec,
} from "./types";
import { CORE_TYPES, STUD_SIZES } from "./assemblies";
import { HEADER_DEPTHS } from "./wallTypes";
import { hostWall, sideSign } from "./host";

const IN = 0.0254; // meters per inch
const tidy = (v: number) => Number(v.toFixed(6)) + 0;

// ---------- types of opening ----------

export const OPENING_TYPES: Record<OpeningType, {
  label: string;
  /** The heading of its list in the inspector. */
  plural: string;
  description: string;
  /** Cuts all the way through the wall (a niche does not). */
  through: boolean;
  /** Always starts at the bottom of the wall. */
  fromFloor: boolean;
}> = {
  "unlisted": { label: "Unlisted", plural: "Unlisted", description: "Just the hole that was cut. Choose a type to finish it.", through: true, fromFloor: false },
  "window": { label: "Window", plural: "Windows", description: "A window unit: frame, sashes and glass.", through: true, fromFloor: false },
  "door": { label: "Door", plural: "Doors", description: "A door in its frame.", through: true, fromFloor: true },
  "cased-opening": { label: "Cased Opening", plural: "Cased Openings", description: "A doorway without a door: jambs and casing.", through: true, fromFloor: true },
  "passage": { label: "Untrimmed Passage", plural: "Untrimmed Passages", description: "A plain pass-through: the wall finish turns the corner into the hole.", through: true, fromFloor: true },
  "niche": { label: "Niche", plural: "Niches", description: "A recess that stops inside the wall.", through: false, fromFloor: false },
};

/**
 * The options of the opening's CURRENT type. An opening also keeps the options of types it used to be
 * (see setOpeningType), so always ask by type - `opening.door` alone may be a door it no longer is.
 */
export const windowOf = (opening: OpeningElement): WindowSpec | undefined => (opening.type === "window" ? opening.window : undefined);
export const doorOf = (opening: OpeningElement): DoorSpec | undefined => (opening.type === "door" ? opening.door : undefined);
export const casedOf = (opening: OpeningElement): CasedOpeningSpec | undefined => (opening.type === "cased-opening" ? opening.cased : undefined);
export const passageOf = (opening: OpeningElement): PassageSpec | undefined => (opening.type === "passage" ? opening.passage : undefined);
export const nicheOf = (opening: OpeningElement): NicheSpec | undefined => (opening.type === "niche" ? opening.niche : undefined);

/** Whether the opening cuts through the whole wall (everything but a niche). */
export const isThrough = (opening: Pick<OpeningElement, "type">): boolean => OPENING_TYPES[opening.type]?.through !== false;

// ---------- opening treatment (every type) ----------

export const HEAD_LABELS: Record<OpeningTreatment["head"], string> = {
  "square": "Square",
  "arched": "Arched (Half Round)",
  "segmental": "Segmental Arch",
};
export const LINING_LABELS: Record<OpeningTreatment["lining"], string> = {
  "none": "None (Raw Cut)",
  "drywall-return": "Drywall Return",
  "wood-jamb": "Wood Jamb",
  "bullnose": "Bullnose Corners",
};
export const SILL_LABELS: Record<OpeningTreatment["sill"], string> = {
  "none": "None",
  "drywall": "Drywall Sill",
  "stool-and-apron": "Stool and Apron",
  "sloped-exterior": "Sloped Exterior Sill",
};

/** The treatment an opening gets when its type is chosen. */
const DEFAULT_TREATMENT: Record<OpeningType, OpeningTreatment> = {
  "unlisted": { head: "square", lining: "none", sill: "none" },
  "window": { head: "square", lining: "wood-jamb", sill: "stool-and-apron" },
  "door": { head: "square", lining: "wood-jamb", sill: "none" },
  "cased-opening": { head: "square", lining: "wood-jamb", sill: "none" },
  "passage": { head: "square", lining: "drywall-return", sill: "none" },
  "niche": { head: "square", lining: "drywall-return", sill: "drywall" },
};

// ---------- windows ----------

/**
 * The window presets. A preset says how the sashes are arranged and how they move; the hardware (latch,
 * handle) is a separate choice that merely starts out as the preset's usual one.
 * Layout sections are listed left to right (columns, seen from the interior) or top to bottom (rows).
 */
export const WINDOW_PRESETS: Record<WindowPreset, {
  label: string;
  description: string;
  layout: WindowSpec["layout"];
  axis: Movement["axis"];
  maxTravel: number;
  latch: WindowSpec["latch"];
  handle: WindowSpec["handle"];
}> = {
  "fixed": {
    label: "Fixed / Picture", description: "The glazing is stationary.",
    layout: { direction: "columns", sections: [{ proportion: 1, operable: false }] },
    axis: "none", maxTravel: 0, latch: "none", handle: "none",
  },
  "single-hung": {
    label: "Single-Hung", description: "The bottom sash slides up; the top sash is fixed.",
    layout: { direction: "rows", sections: [{ proportion: 1, operable: false }, { proportion: 1, operable: true }] },
    axis: "slide-up", maxTravel: 0.9, latch: "single-cam", handle: "lift-rail",
  },
  "double-hung": {
    label: "Double-Hung", description: "Both sashes slide: the bottom one up, the top one down.",
    layout: { direction: "rows", sections: [{ proportion: 1, operable: true }, { proportion: 1, operable: true }] },
    axis: "slide-up", maxTravel: 0.9, latch: "single-cam", handle: "finger-lifts",
  },
  "slider": {
    label: "Horizontal Slider / Glider", description: "One sash slides sideways past the other.",
    layout: { direction: "columns", sections: [{ proportion: 1, operable: true }, { proportion: 1, operable: false }] },
    axis: "slide-right", maxTravel: 0.9, latch: "single-cam", handle: "pull",
  },
  "casement": {
    label: "Casement", description: "Hinged at the side; swings outward with a crank.",
    layout: { direction: "columns", sections: [{ proportion: 1, operable: true }] },
    axis: "hinge-left", maxTravel: 90, latch: "casement-lock", handle: "crank",
  },
  "awning": {
    label: "Awning", description: "Hinged at the top; the bottom swings outward.",
    layout: { direction: "columns", sections: [{ proportion: 1, operable: true }] },
    axis: "hinge-top", maxTravel: 45, latch: "awning-lock", handle: "crank",
  },
};

/** What a window frame (or a door frame) is made of, with its usual color. */
export const FRAME_MATERIALS: Record<string, { label: string; color: string }> = {
  "vinyl": { label: "Vinyl", color: "#f4f4f0" },
  "wood": { label: "Wood", color: "#b98a5a" },
  "clad-wood": { label: "Aluminum-Clad Wood", color: "#4d5156" },
  "aluminum": { label: "Aluminum", color: "#b8bcc0" },
  "fiberglass": { label: "Fiberglass", color: "#e9e6dc" },
  "steel": { label: "Steel", color: "#33363a" },
  "composite": { label: "Composite", color: "#d8d2c4" },
};

export const GLAZING_LABELS: Record<GlazingLook, string> = {
  "clear": "Clear",
  "frosted": "Frosted / Obscure",
  "tinted": "Tinted",
  "patterned": "Patterned",
};
export const GRILLE_LABELS: Record<WindowSpec["grille"], string> = {
  "none": "None",
  "colonial": "Colonial (Full Grid)",
  "prairie": "Prairie (Perimeter)",
  "diamond": "Diamond",
  "top-row": "Top Row Only (Craftsman)",
};
/** Latches are hardware: "Double Cam Latch" is two latches on one sash, nothing to do with double-hung. */
export const LATCH_LABELS: Record<WindowSpec["latch"], string> = {
  "none": "None",
  "single-cam": "Single Cam Latch",
  "double-cam": "Double Cam Latch",
  "casement-lock": "Casement Lock (Multi-Point)",
  "awning-lock": "Awning Lock",
};
export const WINDOW_HANDLE_LABELS: Record<WindowSpec["handle"], string> = {
  "none": "None",
  "lift-rail": "Lift Rail",
  "finger-lifts": "Finger Lifts",
  "crank": "Crank (Operator)",
  "pull": "Pull Handle",
};
export const LAYOUT_DIRECTION_LABELS: Record<WindowSpec["layout"]["direction"], string> = {
  "columns": "Columns (Side by Side)",
  "rows": "Rows (Stacked)",
};
export const MOVEMENT_AXIS_LABELS: Record<Movement["axis"], string> = {
  "none": "Fixed (Does Not Move)",
  "hinge-left": "Hinged on the Left",
  "hinge-right": "Hinged on the Right",
  "hinge-top": "Hinged at the Top",
  "hinge-bottom": "Hinged at the Bottom",
  "slide-left": "Slides Left",
  "slide-right": "Slides Right",
  "slide-up": "Slides Up",
  "fold": "Folds (Bi-Fold)",
};
/** Whether travel along this axis is an angle in degrees (hinges, folds) or a share of the leaf's own size (slides). */
export const movementUnit = (axis: Movement["axis"]): "degrees" | "fraction" | "none" =>
  axis === "none" ? "none" : axis.startsWith("slide") ? "fraction" : "degrees";

// ---------- doors ----------

export const DOOR_OPERATION_LABELS: Record<DoorSpec["operation"], string> = {
  "hinged": "Hinged",
  "sliding": "Sliding",
  "pocket": "Pocket",
  "bifold": "Bi-Fold",
};
export const DOOR_LEAVES_LABELS: Record<DoorSpec["leaves"], string> = {
  "single": "Single",
  "pair-equal": "Pair, Equal Width",
  "pair-unequal": "Pair, Unequal Width",
  "panel-fixed": "Moving Panel + Fixed Panel",
};
export const DOOR_LEAF_DESIGN_LABELS: Record<DoorSpec["leafDesign"], string> = {
  "flush": "Flush",
  "paneled": "Paneled",
  "half-lite": "Partially Glazed (Half-Lite)",
  "full-lite": "Full-Lite",
};
export const DOOR_PANEL_COUNTS = [2, 4, 6];
export const THRESHOLD_LABELS: Record<DoorSpec["frame"]["threshold"], string> = {
  "none": "None",
  "flat": "Flat Threshold",
  "saddle": "Saddle Threshold",
  "adjustable-sill": "Adjustable Sill (Exterior)",
};
export const DOOR_HANDLE_LABELS: Record<DoorSpec["frame"]["handle"], string> = {
  "knob": "Knob",
  "lever": "Lever",
  "pull": "Pull Handle",
  "handleset": "Handleset (Entry)",
  "flush-pull": "Flush Pull",
  "none": "None",
};
export const LOCKSET_LABELS: Record<DoorSpec["frame"]["lockset"], string> = {
  "passage": "Passage (No Lock)",
  "privacy": "Privacy (Bed / Bath)",
  "keyed-entry": "Keyed Entry",
  "deadbolt": "Keyed Entry + Deadbolt",
  "dummy": "Dummy (Fixed)",
};
export const SIDELIGHT_LABELS: Record<DoorSpec["frame"]["sidelight"], string> = {
  "none": "None",
  "left": "Left",
  "right": "Right",
  "both": "Both Sides",
};
export const SIDE_LABELS: Record<"left" | "right", string> = { left: "Left", right: "Right" };
export const TRANSOM_LABELS: Record<TransomKind, string> = {
  "none": "None",
  "fixed": "Fixed",
  "operable": "Operable",
};

// ---------- jambs and casing (doors and cased openings) ----------

export const JAMB_LABELS: Record<JambStyle, string> = {
  "flat": "Flat jamb",
  "split": "Split jamb",
  "rabbeted": "Rabbeted jamb",
};
export const CASING_STYLE_LABELS: Record<CasingStyle, string> = {
  "none": "None",
  "colonial": "Colonial",
  "ranch": "Ranch",
  "craftsman": "Craftsman",
  "stepped": "Stepped",
  "flat": "Flat",
};
/** The trim profile each casing style is drawn with; "none" has no casing at all. */
export const CASING_PROFILES: Record<CasingStyle, TrimProfile | null> = {
  "none": null,
  "colonial": "decorative",
  "ranch": "eased",
  "craftsman": "square",
  "stepped": "stepped",
  "flat": "square",
};
/** The profile to draw a face's casing with, or null for no casing on that face. */
export const casingProfile = (style: CasingStyle): TrimProfile | null => CASING_PROFILES[style] ?? null;

/**
 * Handle and lockset offered as one choice. A door stores them apart (frame.handle, frame.lockset);
 * hardwareOf finds the combination nearest to what it has, applyHardware sets both.
 */
export const HARDWARE_OPTIONS: { value: string; label: string; handle: DoorSpec["frame"]["handle"]; lockset: DoorSpec["frame"]["lockset"] }[] = [
  { value: "lever-passage", label: "Lever, passage", handle: "lever", lockset: "passage" },
  { value: "lever-privacy", label: "Lever, privacy", handle: "lever", lockset: "privacy" },
  { value: "lever-keyed", label: "Lever, keyed entry", handle: "lever", lockset: "keyed-entry" },
  { value: "knob-passage", label: "Knob, passage", handle: "knob", lockset: "passage" },
  { value: "knob-privacy", label: "Knob, privacy", handle: "knob", lockset: "privacy" },
  { value: "knob-keyed", label: "Knob, keyed entry", handle: "knob", lockset: "keyed-entry" },
  { value: "handleset-keyed", label: "Handleset, keyed entry + deadbolt", handle: "handleset", lockset: "deadbolt" },
  { value: "pull-dummy", label: "Pull, dummy", handle: "pull", lockset: "dummy" },
  { value: "flush-pull", label: "Flush pull (pocket / sliding)", handle: "flush-pull", lockset: "dummy" },
  { value: "none", label: "None", handle: "none", lockset: "dummy" },
];

/** The hardware combination a door has: an exact match, else the first with the same handle, else the first with the same lockset, else "none". */
export function hardwareOf(door: Pick<DoorSpec, "frame">): string {
  const { handle, lockset } = door.frame;
  const exact = HARDWARE_OPTIONS.find((o) => o.handle === handle && o.lockset === lockset)
    ?? HARDWARE_OPTIONS.find((o) => o.handle === handle)
    ?? HARDWARE_OPTIONS.find((o) => o.lockset === lockset);
  return exact?.value ?? "none";
}

/** Give a door the handle and lockset of a hardware combination (a value of HARDWARE_OPTIONS; unknown values are ignored). */
export function applyHardware(door: Pick<DoorSpec, "frame">, value: string): void {
  const option = HARDWARE_OPTIONS.find((o) => o.value === value);
  if (!option) return;
  door.frame.handle = option.handle;
  door.frame.lockset = option.lockset;
}
export const FACE_ROLE_LABELS: Record<WallFaceRole, string> = { interior: "Interior Face", exterior: "Exterior Face" };

// ---------- door materials, colors and hardware finishes ----------

/**
 * What a door leaf is made of and how it is finished, with its usual color. `paintable`: a color override
 * (door.leafColor) makes sense - a stained or factory-finished leaf normally keeps its own color.
 */
export const DOOR_MATERIALS: Record<string, { label: string; color: string; pattern?: SurfacePattern; paintable: boolean }> = {
  "painted-wood": { label: "Painted Wood", color: "#f3f1ea", paintable: true },
  "primed-mdf": { label: "Primed MDF", color: "#ecebe6", paintable: true },
  "stained-oak": { label: "Stained Oak", color: "#b0824f", pattern: "wood", paintable: false },
  "stained-walnut": { label: "Stained Walnut", color: "#5d4030", pattern: "wood", paintable: false },
  "stained-mahogany": { label: "Stained Mahogany", color: "#6f3524", pattern: "wood", paintable: false },
  "fiberglass": { label: "Fiberglass", color: "#e9e6dc", paintable: true },
  "steel": { label: "Steel", color: "#d9dcdf", paintable: true },
  "black-steel-glass": { label: "Black Steel & Glass", color: "#26282b", paintable: false },
};
export const DEFAULT_DOOR_MATERIAL = "painted-wood";

/** The color of a door's jambs and casing when the door has no frame color of its own: painted white. */
export const DOOR_FRAME_COLOR = "#f3f1ea";

/** The finish of a door's hardware - handle, lockset, hinges - with the color it is drawn in. */
export const HARDWARE_FINISHES: Record<string, { label: string; color: string }> = {
  "satin-nickel": { label: "Satin Nickel", color: "#b4b8bc" },
  "polished-chrome": { label: "Polished Chrome", color: "#dfe3e6" },
  "matte-black": { label: "Matte Black", color: "#26282b" },
  "oil-rubbed-bronze": { label: "Oil-Rubbed Bronze", color: "#3f2d22" },
  "polished-brass": { label: "Polished Brass", color: "#c9a54a" },
};
export const DEFAULT_HARDWARE_FINISH = "satin-nickel";

/** Where the center of a door's handle / lockset sits above the bottom of the leaf: the usual height and the range allowed. */
export const DOOR_HANDLE_HEIGHT = { usual: 0.9144, min: 0.762, max: 1.2192 }; // 36 in, 30 in, 48 in

type DoorLook = Partial<Pick<DoorSpec, "leafMaterial" | "leafColor" | "frameColor" | "hardwareFinish">>;
/** The color a door's leaf is drawn in: its own color, else its material's. */
export const doorLeafColor = (door: DoorLook): string =>
  door.leafColor ?? (DOOR_MATERIALS[door.leafMaterial ?? ""] ?? DOOR_MATERIALS[DEFAULT_DOOR_MATERIAL]).color;
/** The surface pattern of a door's leaf ("wood" for a stained one). */
export const doorLeafPattern = (door: DoorLook): SurfacePattern => DOOR_MATERIALS[door.leafMaterial ?? ""]?.pattern ?? "smooth";
/** The color a door's jambs and casing are drawn in. */
export const doorFrameColor = (door: DoorLook): string => door.frameColor ?? DOOR_FRAME_COLOR;
/** The color a door's handle, lockset and hinges are drawn in. */
export const hardwareColor = (door: DoorLook): string =>
  (HARDWARE_FINISHES[door.hardwareFinish ?? ""] ?? HARDWARE_FINISHES[DEFAULT_HARDWARE_FINISH]).color;
/**
 * The height of the handle's center above the bottom of the leaf, as drawn: the door's handle height, kept
 * on the leaf (a leaf shorter than the handle height gets it at mid-height).
 */
export function handleHeightOf(door: Pick<DoorSpec, "unitHeight"> & { frame: { handleHeight?: number } }): number {
  const height = door.frame.handleHeight ?? DOOR_HANDLE_HEIGHT.usual;
  return height < door.unitHeight ? height : door.unitHeight / 2;
}

// ---------- cased openings, passages, niches ----------

export const PASSAGE_CORNER_LABELS: Record<PassageSpec["cornerFinish"], string> = {
  "square-bead": "Square Corner Bead",
  "bullnose": "Bullnose (Rounded)",
  "chamfer": "Chamfered",
};
export const NICHE_BACK_LABELS: Record<NicheSpec["backFinish"], string> = {
  "match-wall": "Match the Wall",
  "tile": "Tile",
  "wood": "Wood",
};

// ---------- sizes ----------

/** A window unit is this much smaller than its rough opening, in width and in height (1/4 in of shim space all round). */
export const ROUGH_ALLOWANCE = 0.5 * IN;
/** Space under a door leaf. */
const DOOR_UNDERCUT = 0.5 * IN;
/** Shim space between a door jamb and the framing, each side and at the head. */
const DOOR_SHIM = 0.25 * IN;
const STUD_WIDTH = 1.5 * IN;

/** The rough opening as a rectangle on the wall: x along the wall from its start, y above the wall's bottom. */
export function roughRect(opening: Pick<OpeningElement, "distanceAlongWall" | "width" | "height" | "sillHeight">): { left: number; right: number; bottom: number; top: number } {
  return {
    left: opening.distanceAlongWall - opening.width / 2,
    right: opening.distanceAlongWall + opening.width / 2,
    bottom: opening.sillHeight,
    top: opening.sillHeight + opening.height,
  };
}

const framed = (wall: Pick<WallElement, "framing">) => CORE_TYPES[wall.framing.core]?.studs === true;

/** The width of wall the framing needs on each side of a rough opening: its king and jack studs. None in a concrete or block wall. */
export function framingAllowance(wall: Pick<WallElement, "framing">): number {
  if (!framed(wall)) return 0;
  const stud = STUD_SIZES[wall.framing.studSize]?.width ?? STUD_WIDTH;
  return tidy((wall.framing.opening.kingStuds + wall.framing.opening.jackStuds) * stud);
}

/** How tall the header over an opening in this wall stands. None in a concrete or block wall. */
export function headerDepth(wall: Pick<WallElement, "framing">): number {
  return framed(wall) ? HEADER_DEPTHS[wall.framing.opening.header] ?? 0 : 0;
}

/** The thickness of the wall's top plates (the framing that must stay above every opening). */
export function topPlateDepth(wall: Pick<WallElement, "framing">): number {
  return framed(wall) ? wall.framing.topPlates * STUD_WIDTH : 0;
}

// ---------- making openings ----------

/** The automatic name of an opening: its type and the number of its id, e.g. "Window 3". */
export function openingName(opening: Pick<OpeningElement, "id" | "type">): string {
  const number = /-(\d+)$/.exec(opening.id)?.[1];
  const label = opening.type === "unlisted" ? "Opening" : OPENING_TYPES[opening.type]?.label ?? "Opening";
  return number ? `${label} ${number}` : opening.id;
}

const AUTO_NAME = new RegExp(`^(Opening|${Object.values(OPENING_TYPES).map((t) => t.label).join("|")}) \\d+$`);

/** The id the next opening cut into the document gets ("opening-7"). */
export function nextOpeningId(doc: BuildingDocument): string {
  let max = 0;
  for (const item of [...doc.stories, ...doc.materials, ...doc.elements]) {
    const m = /^opening-(\d+)$/.exec(item.id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `opening-${max + 1}`;
}

/**
 * Cut a rough opening into a wall. It starts "unlisted": just the hole. The rectangle is given the way
 * the opening stores it: its center along the wall, its width and height, and its bottom above the wall's bottom.
 */
export function newOpening(doc: BuildingDocument, wallId: string, rect: { distanceAlongWall: number; width: number; height: number; sillHeight: number }): OpeningElement {
  const opening: OpeningElement = {
    id: nextOpeningId(doc),
    kind: "opening",
    name: "",
    wallId,
    type: "unlisted",
    distanceAlongWall: tidy(rect.distanceAlongWall),
    width: tidy(rect.width),
    height: tidy(rect.height),
    sillHeight: tidy(rect.sillHeight),
    treatment: { ...DEFAULT_TREATMENT.unlisted },
  };
  opening.name = openingName(opening);
  doc.elements.push(opening);
  return opening;
}

const movement = (axis: Movement["axis"], maxTravel: number, openPercent = 0): Movement => ({ axis, maxTravel, openPercent });

function defaultWindow(opening: OpeningElement, wall: WallElement | undefined): WindowSpec {
  const preset = WINDOW_PRESETS.fixed;
  const thickness = wall?.thickness ?? 4.5 * IN;
  return {
    preset: "fixed",
    unitWidth: tidy(Math.max(opening.width - ROUGH_ALLOWANCE, opening.width / 2)),
    unitHeight: tidy(Math.max(opening.height - ROUGH_ALLOWANCE, opening.height / 2)),
    frame: { faceWidth: 2 * IN, depth: tidy(Math.min(3.25 * IN, thickness)), material: "vinyl", color: null },
    sash: { faceWidth: 1.5 * IN, thickness: 1.375 * IN },
    layout: structuredClone(preset.layout),
    glazing: "clear",
    grille: "none",
    latch: preset.latch,
    handle: preset.handle,
    movement: movement(preset.axis, preset.maxTravel),
  };
}

function defaultDoor(opening: OpeningElement, wall: WallElement | undefined): DoorSpec {
  const entry = wall?.wallType === "exterior";
  const door: DoorSpec = {
    operation: "hinged",
    leaves: "single",
    activeLeaf: "left",
    activeShare: 0.65,
    hingeSide: "left",
    swing: "interior",
    slideDirection: "right",
    unitWidth: opening.width,
    unitHeight: opening.height,
    leafThickness: (entry ? 1.75 : 1.375) * IN,
    leafDesign: "paneled",
    panels: 6,
    glazing: "clear",
    leafMaterial: DEFAULT_DOOR_MATERIAL,
    leafColor: null,
    frameColor: null,
    hardwareFinish: DEFAULT_HARDWARE_FINISH,
    frame: {
      jamb: "flat",
      jambThickness: 0.75 * IN,
      casing: { interior: "colonial", exterior: "colonial", width: 2.25 * IN },
      threshold: entry ? "adjustable-sill" : "none",
      handle: entry ? "handleset" : "knob",
      lockset: entry ? "keyed-entry" : "passage",
      handleHeight: DOOR_HANDLE_HEIGHT.usual,
      sidelight: "none",
      sidelightWidth: 12 * IN,
      transom: "none",
      transomHeight: 14 * IN,
      peephole: false,
    },
    movement: movement("hinge-left", 90),
  };
  fitDoor(opening, door);
  return door;
}

/** A jamb or mullion stands between the door and each sidelight, and between the door and a transom. */
function fitDoor(opening: Pick<OpeningElement, "width" | "height">, door: DoorSpec): void {
  const f = door.frame;
  const sidelights = f.sidelight === "both" ? 2 : f.sidelight === "none" ? 0 : 1;
  const width = opening.width - 2 * (f.jambThickness + DOOR_SHIM) - sidelights * (f.sidelightWidth + f.jambThickness);
  const height = opening.height - (f.jambThickness + DOOR_SHIM) - DOOR_UNDERCUT - (f.transom !== "none" ? f.transomHeight + f.jambThickness : 0);
  // Never negative, however small the hole: the rules report a door that cannot fit.
  door.unitWidth = tidy(Math.max(width, opening.width * 0.25));
  door.unitHeight = tidy(Math.max(height, opening.height * 0.25));
}

/**
 * Size the door leaf (all leaves together) to its rough opening: what is left after the jambs, the shim
 * space, the gap under the door, and any sidelights and transom. Call it after changing the rough
 * opening, the jamb thickness, or turning a sidelight or the transom on or off.
 */
export function fitDoorToRough(opening: OpeningElement): void {
  const door = doorOf(opening);
  if (door) fitDoor(opening, door);
}

/**
 * Whether a door - its leaf with the jambs, any sidelights and a transom - fits its rough opening (what the
 * "unit-size" rule asks for). tolerance is in meters.
 */
export function doorFitsRough(opening: Pick<OpeningElement, "width" | "height">, door: DoorSpec, tolerance = 1e-6): boolean {
  const f = door.frame;
  const sidelights = f.sidelight === "both" ? 2 : f.sidelight === "none" ? 0 : 1;
  const needWidth = door.unitWidth + 2 * f.jambThickness + sidelights * (f.sidelightWidth + f.jambThickness);
  const needHeight = door.unitHeight + f.jambThickness + (f.transom !== "none" ? f.transomHeight + f.jambThickness : 0);
  return door.unitWidth > 0 && door.unitHeight > 0 && needWidth <= opening.width + tolerance && needHeight <= opening.height + tolerance;
}

/**
 * Size the unit to its rough opening again: a window unit becomes the rough opening less ROUGH_ALLOWANCE,
 * a door is refitted (fitDoorToRough). For when the rough opening was resized and the unit should follow.
 */
export function fitUnitToRough(opening: OpeningElement): void {
  const win = windowOf(opening);
  if (win) {
    win.unitWidth = tidy(Math.max(opening.width - ROUGH_ALLOWANCE, opening.width / 2));
    win.unitHeight = tidy(Math.max(opening.height - ROUGH_ALLOWANCE, opening.height / 2));
  }
  fitDoorToRough(opening);
}

/** How far each way of moving usually goes, and the most it can: degrees for a swing or a fold, a share of the leaf's width for a slide. */
export const DOOR_TRAVEL: Record<"hinge" | "fold" | "slide", { usual: number; max: number }> = {
  hinge: { usual: 90, max: 180 },
  fold: { usual: 85, max: 90 },
  slide: { usual: 1, max: 1 },
};
const travelKind = (axis: Movement["axis"]): keyof typeof DOOR_TRAVEL | null =>
  axis.startsWith("hinge") ? "hinge" : axis === "fold" ? "fold" : axis.startsWith("slide") ? "slide" : null;

/**
 * Bring a door's movement in line with how it operates: a hinged door swings about its hinge side, a
 * sliding or pocket door travels in its slide direction, a bi-fold folds. Call it after changing the
 * operation, the hinge side or the slide direction. The preview percentage is kept.
 *
 * Maximum travel: kept while the door moves the same way (a hinge changing sides, sliding <-> pocket).
 * When the way it moves changes, it becomes the new way's usual travel (hinged 90 degrees, bi-fold 85
 * degrees, a slide its full width) - unless the user had set a value of their own (not simply the old
 * way's usual one) that is also possible for the new way.
 */
export function syncDoorMovement(door: DoorSpec): void {
  const before = door.movement;
  const axis: Movement["axis"] = door.operation === "hinged" ? `hinge-${door.hingeSide}`
    : door.operation === "bifold" ? "fold" : `slide-${door.slideDirection}`;
  const was = travelKind(before.axis), now = travelKind(axis)!;
  const limits = DOOR_TRAVEL[now];
  const valid = before.maxTravel > 0 && before.maxTravel <= limits.max;
  // Degrees and shares of a width do not translate into each other.
  const sameUnit = movementUnit(axis) === movementUnit(before.axis);
  const ownValue = was !== null && before.maxTravel !== DOOR_TRAVEL[was].usual;
  const keep = valid && (was === now || (sameUnit && ownValue));
  door.movement = movement(axis, keep ? before.maxTravel : limits.usual, before.openPercent);
}

function defaultCased(): CasedOpeningSpec {
  return { jamb: "flat", jambThickness: 0.75 * IN, jambMaterial: "painted-wood", casing: { interior: "colonial", exterior: "colonial", width: 2.25 * IN }, color: null };
}

function defaultNiche(wall: WallElement | undefined): NicheSpec {
  const thickness = wall?.thickness ?? 4.5 * IN;
  // As deep as a 2x4 stud bay, but always leaving the far face's board in place.
  return { face: "interior", depth: tidy(Math.min(3.5 * IN, Math.max(thickness - 1 * IN, thickness / 2))), shelves: 0, backFinish: "match-wall", color: null };
}

const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;

/**
 * Choose what an opening is. The first time it is a type, it gets that type's options with U.S. defaults
 * sized from the rough opening. The options of the type it was are NOT thrown away: they stay stored on the
 * opening (with the hole and the treatment it had, in `remembered`), so window -> door -> window brings
 * the same window back. Only the current type's options are used (windowOf, doorOf, ...).
 *
 * A door, a cased opening and a passage start at the floor: the hole is extended down to the bottom of
 * the wall, keeping its top where it was. Coming back to a type that does not (a window, a niche), the
 * hole gets the sill and height it had as that type if it is otherwise unchanged (same width, same top);
 * a window or door unit that no longer matches its hole is fitted to it again.
 * An automatic name ("Opening 3") follows the type ("Window 3"); a name the user typed is kept.
 */
export function setOpeningType(doc: BuildingDocument, opening: OpeningElement, type: OpeningType): void {
  if (!Object.hasOwn(OPENING_TYPES, type) || opening.type === type) return;
  const wall = hostWall(doc, opening);
  const autoNamed = !opening.name?.trim() || opening.name === openingName(opening) || AUTO_NAME.test(opening.name);
  // Remember the hole and its treatment as the type it stops being.
  const memory = (opening.remembered ??= {});
  if (Object.hasOwn(OPENING_TYPES, opening.type)) {
    memory[opening.type] = { width: opening.width, height: opening.height, sillHeight: opening.sillHeight, treatment: { ...opening.treatment } };
  }
  const had = memory[type];
  delete memory[type];
  const top = opening.sillHeight + opening.height;
  if (OPENING_TYPES[type].fromFloor) {
    if (opening.sillHeight !== 0) { opening.height = tidy(top); opening.sillHeight = 0; }
  } else if (had && had.sillHeight >= 0 && near(had.width, opening.width) && near(had.sillHeight + had.height, top)) {
    opening.sillHeight = had.sillHeight;
    opening.height = had.height;
  }
  opening.type = type;
  const head = opening.treatment?.head ?? "square"; // the shape of the hole stays whatever it becomes
  opening.treatment = { ...DEFAULT_TREATMENT[type], ...(had?.treatment ?? {}), head };
  if (type === "window") opening.window ??= defaultWindow(opening, wall);
  if (type === "door") opening.door ??= defaultDoor(opening, wall);
  if (type === "cased-opening") opening.cased ??= defaultCased();
  if (type === "passage") opening.passage ??= { cornerFinish: "square-bead", color: null };
  if (type === "niche") opening.niche ??= defaultNiche(wall);
  // A unit that comes back keeps its own size while its hole is the one it was made for.
  const sameHole = had && near(had.width, opening.width) && near(had.height, opening.height) && near(had.sillHeight, opening.sillHeight);
  if (!sameHole) fitUnitToRough(opening);
  // A recess that comes back in a thinner wall must still stop inside it.
  if (type === "niche" && wall && opening.niche!.depth > wall.thickness - 1e-6) opening.niche!.depth = defaultNiche(wall).depth;
  if (autoNamed) opening.name = openingName(opening);
}

/**
 * Apply a window preset: its arrangement of sashes, the way they move, and its usual latch and handle.
 * Sizes, frame, glazing and grille are kept. (A side-hinged casement keeps the hinge side it had.)
 */
export function applyWindowPreset(opening: OpeningElement, preset: WindowPreset): void {
  const win = opening.window;
  const def = WINDOW_PRESETS[preset];
  if (!win || !def) return;
  const keepHinge = preset === "casement" && (win.movement.axis === "hinge-left" || win.movement.axis === "hinge-right");
  win.preset = preset;
  win.layout = structuredClone(def.layout);
  win.latch = def.latch;
  win.handle = def.handle;
  win.movement = movement(keepHinge ? win.movement.axis : def.axis, def.maxTravel, def.axis === "none" ? 0 : win.movement.openPercent);
}

/**
 * The way section `index` of a window moves. Side-hinged sashes (casements) side by side are mirrored: each
 * hinges on its OUTER edge - those left of the middle on the left, those right of it on the right - so a
 * pair opens like French casements and "casement + fixed + casement" swings away from the center. The
 * exact middle one of an odd number, a single section, stacked rows and every other movement keep the
 * window's own axis. (Left and right as seen from the interior, like the order of the sections.)
 */
export function sashHingeAxis(win: Pick<WindowSpec, "layout" | "movement">, index: number): Movement["axis"] {
  const axis = win.movement.axis, count = win.layout.sections.length;
  if (win.layout.direction !== "columns" || count < 2 || (axis !== "hinge-left" && axis !== "hinge-right")) return axis;
  const middle = (count - 1) / 2;
  return index < middle ? "hinge-left" : index > middle ? "hinge-right" : axis;
}

// ---------- where a door's leaves are ----------

export interface DoorLeaf {
  /** Wall-local X of the edge the leaf pivots about (its hinge edge); for a sliding or pocket leaf, its edge on the side it slides toward. */
  hingeX: number;
  /** Wall-local X of its other edge when closed. */
  freeX: number;
  width: number;
  /** The leaf people use first (the only one, for a single door). */
  active: boolean;
  /** false for the fixed panel of "moving panel + fixed panel". */
  moving: boolean;
}

/** Wall-local X range the door leaves fill when closed: the rough opening less jambs and sidelights. */
export function doorSpan(wall: Pick<WallElement, "exteriorSide">, opening: OpeningElement): { from: number; to: number } {
  const door = doorOf(opening)!;
  const f = door.frame;
  const light = f.sidelightWidth + f.jambThickness;
  // A sidelight on one side pushes the door toward the other.
  const lowSide = sideSign(wall, "left") < 0 ? "left" : "right"; // which named side is toward the wall's start
  const lightsLow = f.sidelight === "both" || f.sidelight === lowSide ? light : 0;
  const lightsHigh = f.sidelight === "both" || (f.sidelight !== "none" && f.sidelight !== lowSide) ? light : 0;
  const center = opening.distanceAlongWall + (lightsLow - lightsHigh) / 2;
  return { from: center - door.unitWidth / 2, to: center + door.unitWidth / 2 };
}

/**
 * The leaves of a door, closed, along the wall. A single leaf hinges on the door's hinge side; the leaves
 * of a pair hinge on the two outer edges; of a moving + fixed panel, the active side moves. A sliding or
 * pocket leaf's "hinge" edge is the one on the side it slides toward.
 */
export function doorLeaves(wall: Pick<WallElement, "exteriorSide">, opening: OpeningElement): DoorLeaf[] {
  const door = doorOf(opening);
  if (!door) return [];
  const { from, to } = doorSpan(wall, opening);
  const width = to - from;
  const lowIs = sideSign(wall, "left") < 0 ? "left" : "right";
  /** A leaf filling [a, b] whose pivot edge is on the named side. */
  const leaf = (a: number, b: number, pivotSide: "left" | "right", active: boolean, moving = true): DoorLeaf => {
    const pivotLow = pivotSide === lowIs;
    return { hingeX: tidy(pivotLow ? a : b), freeX: tidy(pivotLow ? b : a), width: tidy(b - a), active, moving };
  };
  const slides = door.operation === "sliding" || door.operation === "pocket";
  const other = (side: "left" | "right") => (side === "left" ? "right" : "left");
  // A swinging leaf pivots on its hinge side; a sliding one leads with the edge on the side it slides toward.
  const singlePivot = slides ? door.slideDirection : door.hingeSide;
  if (door.leaves === "single") return [leaf(from, to, singlePivot, true)];
  const activeShare = door.leaves === "pair-unequal" ? Math.min(0.8, Math.max(0.5, door.activeShare)) : 0.5;
  const activeLow = door.activeLeaf === lowIs;
  const split = activeLow ? from + width * activeShare : to - width * activeShare;
  const lowSide = lowIs, highSide = other(lowIs);
  // Each leaf of a pair pivots (or slides away) on its own outer edge.
  const low = leaf(from, split, lowSide, activeLow, door.leaves !== "panel-fixed" || activeLow);
  const high = leaf(split, to, highSide, !activeLow, door.leaves !== "panel-fixed" || !activeLow);
  if (door.leaves === "panel-fixed" && slides) {
    // The moving panel slides across the fixed one, whichever side that is.
    const moving = activeLow ? low : high, fixedSide = activeLow ? highSide : lowSide;
    Object.assign(moving, leaf(activeLow ? from : split, activeLow ? split : to, fixedSide, true));
  }
  return [low, high];
}

/**
 * The stretches of wall (wall-local X) a pocket door's leaves retract into: each is as long as its leaf,
 * beside the opening on the side the leaf slides toward. Empty for any other door.
 */
export function pocketCavity(wall: Pick<WallElement, "exteriorSide">, opening: OpeningElement): { from: number; to: number }[] {
  if (doorOf(opening)?.operation !== "pocket") return [];
  return doorLeaves(wall, opening).filter((l) => l.moving).map((l) => {
    const away = Math.sign(l.hingeX - l.freeX) || 1; // the way the leaf slides
    const far = l.hingeX + away * l.width * Math.min(1, Math.max(0, opening.door!.movement.maxTravel || 1));
    return { from: tidy(Math.min(l.hingeX, far)), to: tidy(Math.max(l.hingeX, far)) };
  });
}
