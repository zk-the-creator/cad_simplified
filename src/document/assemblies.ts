// Wall assemblies: named, ordered build-ups of layers (U.S. residential construction). A wall's finished
// thickness is never typed in - it is the sum of its assembly's layers. Everything here is data; the
// Property Inspector lists it, and the wall geometry is placed from it.
import type { Cladding, CoreType, PlanPoint, WallAlignment, WallElement, WallLayer, WallType } from "./types";
import { faceSign } from "./host";

const IN = 0.0254; // meters per inch

// ---------- what a wall is built around ----------

export const CORE_TYPES: Record<CoreType, { label: string; studs: boolean }> = {
  "wood-stud": { label: "Wood studs", studs: true },
  "steel-stud": { label: "Steel studs", studs: true },
  "poured-concrete": { label: "Poured concrete", studs: false },
  "concrete-block": { label: "Concrete block", studs: false },
};

/** Nominal stud sizes and their actual cross-section (width x depth, meters). */
export const STUD_SIZES: Record<string, { width: number; depth: number }> = {
  "2x3": { width: 1.5 * IN, depth: 2.5 * IN },
  "2x4": { width: 1.5 * IN, depth: 3.5 * IN },
  "2x6": { width: 1.5 * IN, depth: 5.5 * IN },
  "2x8": { width: 1.5 * IN, depth: 7.25 * IN },
};

// ---------- layers ----------

export const LAYER_ROLE_LABELS: Record<WallLayer["role"], string> = {
  "finish": "Finish",
  "sheathing": "Sheathing",
  "membrane": "Membrane",
  "core": "Core",
  "insulation": "Insulation",
  "air-gap": "Air Gap",
};

const layer = (name: string, inches: number, role: WallLayer["role"]): WallLayer => ({ name, thickness: inches * IN, role });
const gypsum = (inches = 0.5, name = `${inches === 0.625 ? "5/8" : "1/2"} in gypsum board`) => layer(name, inches, "finish");
const studs = (size: "2x3" | "2x4" | "2x6", note = "") => layer(`${size} wood studs${note}`, STUD_SIZES[size].depth / IN, "core");
const osb = () => layer("1/2 in OSB sheathing and house wrap", 0.5, "sheathing");

export interface AssemblyDef {
  label: string;
  wallType: WallType;
  /** A short note on what it is for. */
  description: string;
  /** Listed from the exterior face to the interior face. */
  layers: WallLayer[];
  core: CoreType;
  /** The stud size the preset is built with (framed cores). */
  studSize?: string;
  /** The cladding the exterior finish layer stands for, if it is one. */
  cladding?: Cladding;
}

/**
 * The assembly presets. The first one listed for a wall type is that type's default (see DEFAULT_ASSEMBLY).
 * For an interior or short wall, which has no outdoors, "exterior" is simply the wall's other face.
 */
export const ASSEMBLIES: Record<string, AssemblyDef> = {
  // ----- interior partitions -----
  "int-2x4": {
    label: "2x4 Partition, 1/2 in Gypsum Board", wallType: "interior", core: "wood-stud", studSize: "2x4",
    description: "The standard room divider.",
    layers: [gypsum(), studs("2x4"), gypsum()],
  },
  "int-2x6-plumbing": {
    label: "2x6 Plumbing Wall, 1/2 in Gypsum Board", wallType: "interior", core: "wood-stud", studSize: "2x6",
    description: "A deeper cavity for drain, waste and vent piping.",
    layers: [gypsum(), studs("2x6"), gypsum()],
  },
  "int-2x4-type-x": {
    label: "2x4 Partition, 5/8 in Type X Gypsum Board", wallType: "interior", core: "wood-stud", studSize: "2x4",
    description: "A one-hour fire-rated partition, e.g. between a house and its garage.",
    layers: [gypsum(0.625, "5/8 in Type X gypsum board"), studs("2x4"), gypsum(0.625, "5/8 in Type X gypsum board")],
  },
  "int-2x4-sound": {
    label: "2x4 Sound Wall, Resilient Channel", wallType: "interior", core: "wood-stud", studSize: "2x4",
    description: "Quiets a bedroom, bath or home theater: insulated cavity, gypsum board hung on resilient channel on one side.",
    layers: [gypsum(0.625, "5/8 in gypsum board"), layer("1/2 in resilient channel", 0.5, "air-gap"), studs("2x4", " with sound batts"), gypsum(0.625, "5/8 in gypsum board")],
  },
  "int-2x4-tile-backer": {
    label: "2x4 Wet Wall, Cement Backer Board", wallType: "interior", core: "wood-stud", studSize: "2x4",
    description: "Cement board on one side to carry tile in a shower or tub surround.",
    layers: [layer("1/2 in cement backer board", 0.5, "finish"), studs("2x4"), gypsum()],
  },
  "int-2x3": {
    label: "2x3 Partition, 1/2 in Gypsum Board", wallType: "interior", core: "wood-stud", studSize: "2x3",
    description: "A thin, non-bearing partition for closets.",
    layers: [gypsum(), studs("2x3"), gypsum()],
  },
  // ----- exterior walls -----
  "ext-2x6-lap": {
    label: "2x6 Wall, Lap Siding", wallType: "exterior", core: "wood-stud", studSize: "2x6", cladding: "lap-siding",
    description: "Lap siding over sheathing, insulated 2x6 studs, gypsum board inside.",
    layers: [layer("3/4 in lap siding", 0.75, "finish"), osb(), studs("2x6", " with batt insulation"), gypsum()],
  },
  "ext-2x4-lap": {
    label: "2x4 Wall, Lap Siding", wallType: "exterior", core: "wood-stud", studSize: "2x4", cladding: "lap-siding",
    description: "The lighter exterior wall of older houses and mild climates.",
    layers: [layer("3/4 in lap siding", 0.75, "finish"), osb(), studs("2x4", " with batt insulation"), gypsum()],
  },
  "ext-2x6-board-batten": {
    label: "2x6 Wall, Board and Batten", wallType: "exterior", core: "wood-stud", studSize: "2x6", cladding: "board-and-batten",
    description: "Vertical boards with battens over the joints.",
    layers: [layer("3/4 in board and batten siding", 0.75, "finish"), osb(), studs("2x6", " with batt insulation"), gypsum()],
  },
  "ext-2x6-brick": {
    label: "2x6 Wall, Brick Veneer", wallType: "exterior", core: "wood-stud", studSize: "2x6", cladding: "brick-veneer",
    description: "A single wythe of brick, with a 1 in air gap behind it to drain.",
    layers: [layer("3 5/8 in brick veneer", 3.625, "finish"), layer("1 in air gap", 1, "air-gap"), osb(), studs("2x6", " with batt insulation"), gypsum()],
  },
  "ext-2x6-stucco": {
    label: "2x6 Wall, Stucco", wallType: "exterior", core: "wood-stud", studSize: "2x6", cladding: "stucco",
    description: "Three-coat stucco on lath over sheathing.",
    layers: [layer("7/8 in three-coat stucco", 0.875, "finish"), osb(), studs("2x6", " with batt insulation"), gypsum()],
  },
  "ext-2x6-lap-foam": {
    label: "2x6 Wall, Lap Siding, 1 in Continuous Insulation", wallType: "exterior", core: "wood-stud", studSize: "2x6", cladding: "lap-siding",
    description: "Rigid foam outside the sheathing for cold climates.",
    layers: [layer("3/4 in lap siding", 0.75, "finish"), layer("1 in rigid foam insulation", 1, "insulation"), osb(), studs("2x6", " with batt insulation"), gypsum()],
  },
  // ----- foundation walls -----
  "fdn-8-poured": {
    label: "8 in Poured Concrete", wallType: "foundation", core: "poured-concrete",
    description: "The standard basement or stem wall.",
    layers: [layer("8 in poured concrete", 8, "core")],
  },
  "fdn-10-poured": {
    label: "10 in Poured Concrete", wallType: "foundation", core: "poured-concrete",
    description: "For taller backfill or a brick ledge.",
    layers: [layer("10 in poured concrete", 10, "core")],
  },
  "fdn-8-cmu": {
    label: "8 in Concrete Block (CMU)", wallType: "foundation", core: "concrete-block",
    description: "Nominal 8 in block, 7 5/8 in actual.",
    layers: [layer("8 in concrete block (7 5/8 in actual)", 7.625, "core")],
  },
  "fdn-12-cmu": {
    label: "12 in Concrete Block (CMU)", wallType: "foundation", core: "concrete-block",
    description: "Nominal 12 in block, 11 5/8 in actual.",
    layers: [layer("12 in concrete block (11 5/8 in actual)", 11.625, "core")],
  },
  "fdn-8-poured-furred": {
    label: "8 in Poured Concrete, Furred and Finished Inside", wallType: "foundation", core: "poured-concrete",
    description: "A finished basement wall: furring with insulation and gypsum board on the inside.",
    layers: [layer("8 in poured concrete", 8, "core"), layer("1 1/2 in furring with rigid insulation", 1.5, "insulation"), gypsum()],
  },
  "fdn-8-poured-foam": {
    label: "8 in Poured Concrete, 2 in Exterior Insulation", wallType: "foundation", core: "poured-concrete",
    description: "Rigid foam and dampproofing on the soil side.",
    layers: [layer("2 in rigid foam insulation", 2, "insulation"), layer("8 in poured concrete", 8, "core")],
  },
  // ----- short walls (pony walls) -----
  "short-2x4": {
    label: "2x4 Pony Wall, 1/2 in Gypsum Board", wallType: "short", core: "wood-stud", studSize: "2x4",
    description: "A half wall with a cap.",
    layers: [gypsum(), studs("2x4"), gypsum()],
  },
  "short-2x6": {
    label: "2x6 Pony Wall, 1/2 in Gypsum Board", wallType: "short", core: "wood-stud", studSize: "2x6",
    description: "A sturdier half wall, e.g. to carry a countertop or a shower glass panel.",
    layers: [gypsum(), studs("2x6"), gypsum()],
  },
};

/** The assembly a new wall of each type gets. These keep the thicknesses walls always had: 4 1/2 in, 7 1/4 in, 8 in, 4 1/2 in. */
export const DEFAULT_ASSEMBLY: Record<WallType, string> = {
  interior: "int-2x4",
  exterior: "ext-2x6-lap",
  foundation: "fdn-8-poured",
  short: "short-2x4",
};

/** The presets offered for a wall type, default first. */
export function assembliesFor(type: WallType): { id: string; def: AssemblyDef }[] {
  const all = Object.entries(ASSEMBLIES).filter(([, def]) => def.wallType === type).map(([id, def]) => ({ id, def }));
  return all.sort((a, b) => Number(b.id === DEFAULT_ASSEMBLY[type]) - Number(a.id === DEFAULT_ASSEMBLY[type]));
}

/** The preset a wall is built from (an unknown id falls back to its type's default, so nothing downstream can crash). */
export function assemblyOf(wall: Pick<WallElement, "assemblyId" | "wallType">): AssemblyDef {
  return (Object.hasOwn(ASSEMBLIES, wall.assemblyId) ? ASSEMBLIES[wall.assemblyId] : undefined)
    ?? ASSEMBLIES[DEFAULT_ASSEMBLY[wall.wallType]] ?? ASSEMBLIES[DEFAULT_ASSEMBLY.interior];
}

/**
 * The wall's layers, exterior to interior: its preset's, except that a framed core is as deep as the
 * wall's own studs (Framing > stud size), so changing the stud size changes the wall's thickness.
 */
export function wallLayers(wall: Pick<WallElement, "assemblyId" | "wallType" | "framing">): WallLayer[] {
  const def = assemblyOf(wall);
  const stud = wall.framing ? STUD_SIZES[wall.framing.studSize] : undefined;
  const framed = CORE_TYPES[def.core].studs && !!wall.framing && CORE_TYPES[wall.framing.core]?.studs === true && !!stud;
  return def.layers.map((l) => {
    if (l.role !== "core" || !framed) return { ...l };
    const name = l.name.replace(/^2x\d+/, wall.framing.studSize).replace("wood studs", wall.framing.core === "steel-stud" ? "steel studs" : "wood studs");
    return { ...l, name, thickness: stud!.depth };
  });
}

const tidy = (v: number) => Number(v.toFixed(6)) + 0;

/** The finished thickness of a build-up: the sum of its layers. */
export const layersThickness = (layers: WallLayer[]): number => tidy(layers.reduce((sum, l) => sum + l.thickness, 0));

/** Put the derived thickness back on the wall (it is kept in the document so a saved file explains itself). */
export function syncWallThickness(wall: WallElement): void {
  wall.thickness = layersThickness(wallLayers(wall));
}

/**
 * Choose an assembly preset: the wall takes its core and stud size, the cladding its exterior finish
 * stands for, and the thickness that follows from its layers.
 */
export function applyAssembly(wall: WallElement, id: string): void {
  if (!Object.hasOwn(ASSEMBLIES, id)) return;
  const def = ASSEMBLIES[id];
  wall.assemblyId = id;
  wall.framing.core = def.core;
  if (def.studSize) wall.framing.studSize = def.studSize;
  if (def.cladding) {
    const exterior = wall.faces.exterior;
    if (exterior.cladding !== def.cladding) {
      exterior.cladding = def.cladding;
      exterior.textureAngle = def.cladding === "board-and-batten" ? 0 : 90; // boards run up, courses run across
    }
  }
  syncWallThickness(wall);
}

// ---------- alignment: what the drawn line stands for ----------

export const ALIGNMENT_LABELS: Record<WallAlignment, string> = {
  "centerline": "Wall Centerline",
  "core-exterior": "Core Face, Exterior Side",
  "core-interior": "Core Face, Interior Side",
  "finish-exterior": "Finished Face, Exterior",
  "finish-interior": "Finished Face, Interior",
};

/** The note shown under the Alignment field. */
export const ALIGNMENT_NOTE = "Alignment determines whether the drawn line represents the wall's center, one face of its core (the studs or concrete), or a finished face.";

/**
 * Signed distance from the DRAWN line to the wall body's centerline, measured toward the wall's right
 * side (wall-local +Z; looking from start to end, seen from above). 0 for "centerline"; for
 * "finish-exterior" the line is the exterior finished face, so the whole body lies on the interior side of it.
 */
export function alignmentOffset(wall: Pick<WallElement, "alignment" | "assemblyId" | "wallType" | "framing" | "exteriorSide">): number {
  if (!wall.alignment || wall.alignment === "centerline") return 0;
  const layers = wallLayers(wall);
  const total = layers.reduce((sum, l) => sum + l.thickness, 0);
  const coreAt = Math.max(0, layers.findIndex((l) => l.role === "core"));
  const beforeCore = layers.slice(0, coreAt).reduce((sum, l) => sum + l.thickness, 0);
  const core = layers[coreAt]?.thickness ?? total;
  /** How far the drawn line is from the exterior finished face, going inward. */
  const lineDepth: Record<Exclude<WallAlignment, "centerline">, number> = {
    "finish-exterior": 0,
    "core-exterior": beforeCore,
    "core-interior": beforeCore + core,
    "finish-interior": total,
  };
  // The centerline is total / 2 in from the exterior face; "in" points away from the exterior side.
  return tidy(-faceSign(wall, "exterior") * (total / 2 - lineDepth[wall.alignment]));
}

/** The wall body's centerline in plan: the drawn line shifted sideways by alignmentOffset. */
export function wallAxis(wall: Pick<WallElement, "start" | "end" | "alignment" | "assemblyId" | "wallType" | "framing" | "exteriorSide">): { start: PlanPoint; end: PlanPoint } {
  const offset = alignmentOffset(wall);
  const dx = wall.end.x - wall.start.x, dz = wall.end.z - wall.start.z, length = Math.hypot(dx, dz);
  if (offset === 0 || length === 0) return { start: { ...wall.start }, end: { ...wall.end } };
  // The right side of the drawn direction, seen from above: (-dir.z, dir.x).
  const rx = (-dz / length) * offset, rz = (dx / length) * offset;
  return { start: { x: wall.start.x + rx, z: wall.start.z + rz }, end: { x: wall.end.x + rx, z: wall.end.z + rz } };
}
