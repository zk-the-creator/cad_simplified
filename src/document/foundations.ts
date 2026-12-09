// Foundations: the Foundation Tool's building principles, as data and pure functions on the Building Document.
//
// A foundation is an editable ASSEMBLY (like a wall's): one footprint - the OUTSIDE outline of the slab edge or
// of the foundation wall's outer face, counter-clockwise seen from above, each edge with a stable id - and a slab,
// perimeter walls, footings and supports that keep their own sizes and materials. Six types (FOUNDATION_TYPES)
// say which of those parts it has; assembly presets (FOUNDATION_ASSEMBLIES) fill in U.S. sizes.
//
// Elevations in the element are relative to the reference story's base, except the grade, which is absolute:
// the outdoor ground does not move with the stories. foundationLevels() turns them into absolute elevations in
// ONE place, so the geometry, the Properties pane and the rules agree. Walls can stand on a footprint edge
// (wall.support): they follow the foundation when it is reshaped or moved.
// Access and penetrations (AccessElement) are cut into a foundation wall (by edge id) or through the slab.
import type {
  AccessElement, AccessType, BeamPath, BuildingDocument, FootprintCorner, FoundationElement, FoundationType, Id,
  InteriorFooting, FootingPad, PavementTexture, PierSupport, PlanPoint, SlabFinish, WallElement,
} from "./types";
import { getElement, getStory, nextId } from "./document";
import { area, len } from "./messages";

const IN = 0.0254; // meters per inch
const FT = 0.3048; // meters per foot
const EPS = 1e-9;
const tidy = (v: number) => Number(v.toFixed(6)) + 0;
const tidyPoint = (p: PlanPoint): PlanPoint => ({ x: tidy(p.x), z: tidy(p.z) });

// ---------- the six types ----------

export interface FoundationTypeDef {
  /** 1 - 6: the number the Foundation Tool's cursor shows (Up / Down cycle through them). */
  number: number;
  label: string;
  short: string;
  description: string;
  /** The parts the type has. A section or field of a part the type does not have is not shown. */
  has: {
    slab: boolean; wall: boolean; footing: boolean; thickenedEdge: boolean;
    crawlspace: boolean; basement: boolean; pavement: boolean;
    /** Piers on pads and beams (girders) on them: pier and beam, and a crawlspace's interior supports. Not "is pier and beam". */
    piers: boolean;
    /** Interior footing paths and isolated pads (under bearing lines and posts). */
    supports: boolean;
  };
  /** What one edge of the footprint is called: "East foundation wall", "North slab edge". */
  edgeNoun: string;
}

const has = (parts: Partial<FoundationTypeDef["has"]>): FoundationTypeDef["has"] => ({
  slab: false, wall: false, footing: false, thickenedEdge: false, crawlspace: false, basement: false, pavement: false, piers: false, supports: false, ...parts,
});

export const FOUNDATION_TYPES: Record<FoundationType, FoundationTypeDef> = {
  "slab-thickened-edge": {
    number: 1, label: "Slab-on-grade | Thickened Edge", short: "Thickened Edge", edgeNoun: "slab edge",
    description: "A solid floor slab whose perimeter extends deeper than its interior (a monolithic slab).",
    has: has({ slab: true, thickenedEdge: true, supports: true }),
  },
  "slab-stem-wall": {
    number: 2, label: "Slab-on-grade | Stem Wall", short: "Stem Wall", edgeNoun: "stem wall",
    description: "A perimeter footing, a short foundation wall on it, and a slab inside the perimeter.",
    has: has({ slab: true, wall: true, footing: true, supports: true }),
  },
  "crawlspace": {
    number: 3, label: "Crawlspace", short: "Crawlspace", edgeNoun: "foundation wall",
    description: "Perimeter foundation walls and footings enclosing a shallow space below the supported floor, with girders on piers inside where it is wider than a joist span.",
    has: has({ wall: true, footing: true, crawlspace: true, supports: true, piers: true }),
  },
  "basement": {
    number: 4, label: "Basement", short: "Basement", edgeNoun: "foundation wall",
    description: "Full-height perimeter foundation walls, continuous footings, and a basement floor slab.",
    has: has({ slab: true, wall: true, footing: true, basement: true, supports: true }),
  },
  "pavement": {
    number: 5, label: "Pavement", short: "Pavement", edgeNoun: "pavement edge",
    description: "Poured concrete in sections separated by control joints, sloped to drain: driveways, sidewalks and patios.",
    has: has({ slab: true, pavement: true }),
  },
  "pier-and-beam": {
    number: 6, label: "Pier and Beam", short: "Pier and Beam", edgeNoun: "edge",
    description: "Individual footings and piers with beams supporting the floor above.",
    has: has({ piers: true }),
  },
};

/** The types in their number order, 1 to 6. */
export const FOUNDATION_TYPE_ORDER: FoundationType[] = (Object.keys(FOUNDATION_TYPES) as FoundationType[])
  .sort((a, b) => FOUNDATION_TYPES[a].number - FOUNDATION_TYPES[b].number);

/** The type with this number (1 - 6); numbers outside wrap around, so Up from 6 is 1. */
export function foundationTypeByNumber(n: number): FoundationType {
  const count = FOUNDATION_TYPE_ORDER.length;
  return FOUNDATION_TYPE_ORDER[((((Math.round(n) - 1) % count) + count) % count)];
}

/** "1 - Slab-on-grade | Thickened Edge": the type as the pane writes it. */
export const foundationTypeText = (type: FoundationType): string => `${FOUNDATION_TYPES[type].number} - ${FOUNDATION_TYPES[type].label}`;

// ---------- label catalogs ----------

export const SLAB_FINISH_LABELS: Record<SlabFinish, string> = {
  "steel-troweled": "Steel-troweled", "broom": "Broom", "polished": "Polished", "stained": "Stained",
  "exposed-aggregate": "Exposed aggregate", "sealed": "Sealed",
};
export const PAVEMENT_TEXTURE_LABELS: Record<PavementTexture, string> = {
  "broom": "Broom", "smooth": "Smooth (troweled)", "exposed-aggregate": "Exposed aggregate",
  "stamped-cobble": "Stamped cobblestone", "stamped-slate": "Stamped slate", "pavers": "Pavers",
};
export const FOUNDATION_WALL_MATERIAL_LABELS: Record<FoundationElement["wall"]["material"], string> = {
  "poured-concrete": "Poured concrete", "cmu": "Concrete masonry unit (CMU)",
};
export const PIER_SHAPE_LABELS: Record<FoundationElement["piers"]["shape"], string> = { square: "Square", round: "Round" };

export interface AccessTypeDef {
  label: string;
  /** The heading of its list in the pane. */
  plural: string;
  /** Where it may be cut: a foundation wall (by its footprint edge) and / or the slab. */
  onWall: boolean;
  onSlab: boolean;
  description: string;
}

export const ACCESS_TYPES: Record<AccessType, AccessTypeDef> = {
  "unlisted": { label: "Unlisted", plural: "Unlisted", onWall: true, onSlab: true, description: "Just the cut. Choose a type to finish it." },
  "crawlspace-access": {
    label: "Crawlspace Access", plural: "Crawlspace Accesses", onWall: true, onSlab: false,
    description: "An opening into the crawlspace through a foundation wall, at least 16 x 24 in (IRC R408.4), closed by a door, a panel, or a well with a hatch.",
  },
  "basement-window": {
    label: "Basement Window", plural: "Basement Windows", onWall: true, onSlab: false,
    description: "A window unit in a basement wall, with a window well where it is below grade. An egress window needs a 5.7 sq ft clear opening (IRC R310).",
  },
  "basement-door": {
    label: "Basement Door", plural: "Basement Doors", onWall: true, onSlab: false,
    description: "A door through a basement wall at the basement floor: a walkout, an areaway stair, or a bulkhead.",
  },
  "utility-sleeve": {
    label: "Utility Sleeve", plural: "Utility Sleeves", onWall: true, onSlab: true,
    description: "A sleeve for a pipe or cable through a foundation wall or the slab: water, sewer, electrical, gas, communications or radon.",
  },
};
export const ACCESS_TYPE_ORDER: AccessType[] = ["unlisted", "crawlspace-access", "basement-window", "basement-door", "utility-sleeve"];

type Spec<K extends keyof AccessElement> = NonNullable<AccessElement[K]>;
export const CRAWLSPACE_PANEL_LABELS: Record<Spec<"crawlspaceAccess">["panel"], string> = {
  "hinged-door": "Hinged door", "removable-panel": "Removable panel", "well-and-hatch": "Areaway well and hatch",
};
export const CRAWLSPACE_ACCESS_MATERIAL_LABELS: Record<Spec<"crawlspaceAccess">["material"], string> = {
  "treated-wood": "Pressure-treated wood", "steel": "Steel", "composite": "Composite", "vinyl": "Vinyl",
};
export const BASEMENT_WINDOW_PRESET_LABELS: Record<Spec<"basementWindow">["preset"], string> = {
  "hopper": "Hopper", "slider": "Slider", "fixed": "Fixed", "egress-casement": "Egress casement",
};
export const BASEMENT_WINDOW_FRAME_LABELS: Record<Spec<"basementWindow">["frame"], string> = { vinyl: "Vinyl", aluminum: "Aluminum", wood: "Wood" };
export const WINDOW_WELL_LABELS: Record<Spec<"basementWindow">["well"], string> = {
  "none": "None", "galvanized-steel": "Galvanized steel", "composite": "Composite", "concrete": "Concrete", "stone": "Stone (landscape block)",
};
export const BASEMENT_DOOR_STYLE_LABELS: Record<Spec<"basementDoor">["style"], string> = {
  "walkout-slab": "Walkout (at grade)", "areaway-stair": "Areaway stair", "bulkhead": "Bulkhead (cellar door)",
};
export const BASEMENT_DOOR_MATERIAL_LABELS: Record<Spec<"basementDoor">["material"], string> = { steel: "Steel", fiberglass: "Fiberglass", wood: "Wood" };
export const SLEEVE_PURPOSE_LABELS: Record<Spec<"utilitySleeve">["purpose"], string> = {
  "water": "Water service", "sewer": "Sewer", "electrical": "Electrical", "gas": "Gas", "communications": "Communications", "radon": "Radon vent",
};
export const SLEEVE_MATERIAL_LABELS: Record<Spec<"utilitySleeve">["material"], string> = { "pvc": "PVC", "steel": "Steel", "cast-iron": "Cast iron", "hdpe": "HDPE" };
/** The usual sleeve for each service (inside diameter): a sleeve is a size or two larger than what runs through it. */
export const SLEEVE_DIAMETERS: Record<Spec<"utilitySleeve">["purpose"], number> = {
  "water": 2 * IN, "sewer": 6 * IN, "electrical": 2 * IN, "gas": 2 * IN, "communications": 2 * IN, "radon": 4 * IN,
};

// ---------- parts: what a click on the model picks ----------
// Meshes of a foundation carry userData.part; the selection, the pane and the geometry share these names.
// "wall:<edgeId>", "footing:<edgeId>", "vent:<edgeId>:<n>", "edge:<edgeId>": one per footprint edge;
// "interior-footing:<id>", "pad:<id>", "pier:<id>", "beam:<id>": one per support; "well:<accessId>"; "section:<n>" (n counts from 0; labels count from 1).

export type FoundationPartKind = "slab" | "thickened-edge" | "wall" | "footing" | "interior-footing" | "pad" | "pier" | "beam" | "ground" | "section" | "vent" | "well" | "edge";

export const FOUNDATION_PART_LABELS: Record<FoundationPartKind, string> = {
  "slab": "Slab", "thickened-edge": "Thickened Edge", "wall": "Foundation Wall", "footing": "Perimeter Footing",
  "interior-footing": "Interior Footing", "pad": "Footing Pad", "pier": "Pier", "beam": "Beam", "ground": "Crawlspace Floor",
  "section": "Pavement Section", "vent": "Foundation Vent", "well": "Window Well", "edge": "Footprint Edge",
};

/** A part name taken apart: "vent:edge-2:3" -> { kind: "vent", id: "edge-2", n: 3 }. null when it is not a part name. */
export function parsePart(part: string): { kind: FoundationPartKind; id?: string; n?: number } | null {
  const [kind, id, n] = part.split(":");
  if (!Object.hasOwn(FOUNDATION_PART_LABELS, kind)) return null;
  const k = kind as FoundationPartKind;
  if (k === "section") return { kind: k, n: Number(id) };
  return { kind: k, ...(id !== undefined ? { id } : {}), ...(n !== undefined ? { n: Number(n) } : {}) };
}

/**
 * What a part is called: its label, and for a part of one edge the edge's name - "Perimeter Footing - East
 * foundation wall"; a support its number - "Pier 3"; a pavement section its number (counted from 1; the part
 * name counts from 0) - "Pavement Section 2". The meshes are named with it, and the pane's heading shows it.
 */
export function partLabel(f: FoundationElement, part: string): string {
  const p = parsePart(part);
  if (!p) return part;
  const label = FOUNDATION_PART_LABELS[p.kind];
  switch (p.kind) {
    case "wall": case "footing": case "edge":
      return p.id ? `${label} - ${edgeName(f, p.id)}` : label;
    case "vent":
      return p.id ? `${label} ${(p.n ?? 0) + 1} - ${edgeName(f, p.id)}` : label;
    case "section":
      return `${label} ${(p.n ?? 0) + 1}`;
    case "interior-footing": case "pad": case "pier": case "beam": {
      if (p.kind === "pad" && p.id && padPier(f, p.id)) return `${label} - ${partLabel(f, "pier:" + p.id)}`;
      const number = p.id ? /(\d+)$/.exec(p.id)?.[1] : undefined;
      return number ? `${label} ${number}` : label;
    }
    default: return label;
  }
}

/**
 * The pier a pad part stands under: the pad of a pier is the part "pad:<pierId>" (isolated pads under posts are
 * "pad:<padId>", from supports.pads). undefined when the id is not one of the foundation's piers.
 */
export const padPier = (f: Pick<FoundationElement, "piers">, padId: string): PierSupport | undefined =>
  f.piers.positions.find((p) => p.id === padId);

// ---------- assemblies: U.S. presets ----------
// A preset fills in every size of its type. Heights are measured DOWN from the foundation's top, so choosing
// another preset keeps the top (the floor it carries) and the grade where they are.

export interface FoundationAssemblyValues {
  slab: { thickness: number; finish: SlabFinish };
  /** height: from the top of the footing to the top of the wall. */
  wall: { thickness: number; material: FoundationElement["wall"]["material"]; height: number };
  footing: { width: number; thickness: number };
  thickenedEdge: { width: number; depth: number };
  /** clearance: from the top of the foundation wall down to the crawlspace ground. */
  crawlspace: { clearance: number; vents: FoundationElement["crawlspace"]["vents"] };
  basement: { windowWells: boolean };
  /** jointSpacing: control joints about this far apart decide the number of sections. */
  pavement: { slope: number; jointSpacing: number; texture: PavementTexture };
  /** spacing: the most between two piers along a beam, and between two lines of beams. */
  piers: { shape: "square" | "round"; size: number; height: number; spacing: number; beamWidth: number; beamDepth: number };
  /** A NEW foundation's top is this far above grade (the grade is then kept: it belongs to the site). */
  aboveGrade: number;
}

export interface FoundationAssemblyDef { label: string; type: FoundationType; values: FoundationAssemblyValues }

/** Sizes every preset starts from (U.S. minimums or the usual): each preset changes what makes it what it is. */
const BASE: FoundationAssemblyValues = {
  slab: { thickness: 4 * IN, finish: "steel-troweled" },
  wall: { thickness: 8 * IN, material: "poured-concrete", height: 24 * IN },
  footing: { width: 16 * IN, thickness: 8 * IN },
  thickenedEdge: { width: 12 * IN, depth: 18 * IN },
  // Vents: 16 x 8 in, about 1 per 6 ft of wall - with the usual 50 sq in of free area that meets 1 sq ft per 150 sq ft (IRC R408.1).
  crawlspace: { clearance: 24 * IN, vents: { enabled: true, spacing: 6 * FT, width: 16 * IN, height: 8 * IN } },
  basement: { windowWells: true },
  pavement: { slope: 0.02, jointSpacing: 10 * FT, texture: "broom" },
  piers: { shape: "round", size: 12 * IN, height: 24 * IN, spacing: 8 * FT, beamWidth: 3.5 * IN, beamDepth: 9.25 * IN },
  aboveGrade: 8 * IN,
};

/** A crawlspace's interior supports: 16 in square CMU piers at 8 ft under a 3-ply 2x10 girder (4 1/2 x 9 1/4 in). */
const CRAWL_PIERS: Partial<FoundationAssemblyValues["piers"]> = { shape: "square", size: 16 * IN, spacing: 8 * FT, beamWidth: 4.5 * IN, beamDepth: 9.25 * IN };

/** A crawlspace wider than this (its shorter way) gets a girder line mid-span under its floor joists. */
export const CRAWLSPACE_GIRDER_WIDTH = 12 * FT;
/** The most the floor joists span between girders (2x10 at 16 in on center: about 16 ft, IRC Table R502.3.1(2)): more girder lines where wider. */
export const CRAWLSPACE_JOIST_SPAN = 16 * FT;

type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? Partial<T[K]> : T[K] };
function preset(label: string, type: FoundationType, changes: DeepPartial<FoundationAssemblyValues>): FoundationAssemblyDef {
  const values = structuredClone(BASE);
  for (const [key, value] of Object.entries(changes)) {
    const k = key as keyof FoundationAssemblyValues;
    if (typeof value === "object" && value !== null) Object.assign(values[k] as object, value);
    else (values as unknown as Record<string, unknown>)[k] = value;
  }
  return { label, type, values };
}

export const FOUNDATION_ASSEMBLIES: Record<string, FoundationAssemblyDef> = {
  // 1 - slab-on-grade, thickened edge (monolithic). IRC: slab at least 3 1/2 in (R506.1); the edge at least 12 in
  // below grade (R403.1.4) with the slab 6 in above it (R404.1.6, 4 in with masonry veneer): 18 in deep at least.
  "te-4-12x18": preset("4 in Slab, 12 x 18 in Thickened Edge", "slab-thickened-edge", { aboveGrade: 6 * IN }),
  "te-4-12x24": preset("4 in Slab, 12 x 24 in Thickened Edge", "slab-thickened-edge", { thickenedEdge: { width: 12 * IN, depth: 24 * IN } }),
  "te-4-garage": preset("4 in Garage Slab, 12 x 18 in Thickened Edge, Broom Finish", "slab-thickened-edge", { slab: { thickness: 4 * IN, finish: "broom" }, thickenedEdge: { width: 12 * IN, depth: 18 * IN }, aboveGrade: 4 * IN }),
  "te-6-16x24": preset("6 in Slab, 16 x 24 in Thickened Edge (cold climate)", "slab-thickened-edge", { slab: { thickness: 6 * IN }, thickenedEdge: { width: 16 * IN, depth: 24 * IN } }),
  // 2 - slab-on-grade, stem wall
  "sw-8-16x8": preset("8 in Stem Wall on 16 x 8 in Footing, 4 in Slab", "slab-stem-wall", { aboveGrade: 12 * IN }),
  "sw-8cmu-16x8": preset("8 in CMU Stem Wall on 16 x 8 in Footing, 4 in Slab", "slab-stem-wall", { wall: { material: "cmu" }, aboveGrade: 12 * IN }),
  "sw-6-12x6": preset("6 in Stem Wall on 12 x 6 in Footing, 3 1/2 in Slab (IRC minimum)", "slab-stem-wall", { slab: { thickness: 3.5 * IN }, wall: { thickness: 6 * IN, height: 18 * IN }, footing: { width: 12 * IN, thickness: 6 * IN } }),
  "sw-10-20x10": preset("10 in Stem Wall on 20 x 10 in Footing, 4 in Slab", "slab-stem-wall", { wall: { thickness: 10 * IN, height: 32 * IN }, footing: { width: 20 * IN, thickness: 10 * IN }, aboveGrade: 16 * IN }),
  // 3 - crawlspace. IRC R408.4: 18 in under the floor joists at least; 24 in is the usual. Wider than a joist span
  // (CRAWLSPACE_JOIST_SPAN), a girder line on 16 in square CMU piers (24 x 24 x 10 in pads) carries the joists
  // mid-span: a 3-ply 2x10 girder, its top flush with the top of the wall (sill), at least 12 in above the ground (R317.1).
  "cs-8cmu-24": preset("8 in CMU Crawlspace, 24 in Clearance, 16 x 8 in Footing", "crawlspace", { wall: { material: "cmu", height: 32 * IN }, piers: CRAWL_PIERS, aboveGrade: 16 * IN }),
  "cs-8-24": preset("8 in Poured Crawlspace, 24 in Clearance, 16 x 8 in Footing", "crawlspace", { wall: { height: 32 * IN }, piers: CRAWL_PIERS, aboveGrade: 16 * IN }),
  "cs-8cmu-36": preset("8 in CMU Crawlspace, 36 in Clearance, 16 x 8 in Footing", "crawlspace", { wall: { material: "cmu", height: 44 * IN }, crawlspace: { clearance: 36 * IN }, piers: CRAWL_PIERS, aboveGrade: 16 * IN }),
  // (18 in to the joists leaves no room for a 2x10 girder 12 in above the ground: 3-ply 2x6 girders on piers 4 ft apart)
  "cs-8-18": preset("8 in Poured Crawlspace, 18 in Clearance (IRC minimum), 2x6 Girders", "crawlspace", { wall: { height: 26 * IN }, crawlspace: { clearance: 18 * IN }, piers: { ...CRAWL_PIERS, spacing: 4 * FT, beamDepth: 5.5 * IN }, aboveGrade: 12 * IN }),
  "cs-sealed-24": preset("8 in Poured Sealed Crawlspace (unvented), 24 in Clearance", "crawlspace", { wall: { height: 32 * IN }, crawlspace: { vents: { enabled: false, spacing: 6 * FT, width: 16 * IN, height: 8 * IN } }, piers: CRAWL_PIERS, aboveGrade: 16 * IN }),
  // 4 - basement
  "bs-8ft-8-20x10": preset("8 ft Basement, 8 in Poured Wall on 20 x 10 in Footing, 4 in Slab", "basement", { wall: { height: 8 * FT }, footing: { width: 20 * IN, thickness: 10 * IN } }),
  "bs-9ft-10-24x12": preset("9 ft Basement, 10 in Poured Wall on 24 x 12 in Footing, 4 in Slab", "basement", { wall: { thickness: 10 * IN, height: 9 * FT }, footing: { width: 24 * IN, thickness: 12 * IN } }),
  "bs-8ft-12cmu-24x12": preset("8 ft Basement, 12 in CMU Wall on 24 x 12 in Footing, 4 in Slab", "basement", { wall: { thickness: 12 * IN, material: "cmu", height: 8 * FT }, footing: { width: 24 * IN, thickness: 12 * IN } }),
  "bs-walkout-8ft": preset("8 ft Walkout Basement, 8 in Poured Wall, 4 in Slab, No Window Wells", "basement", { wall: { height: 8 * FT }, footing: { width: 20 * IN, thickness: 10 * IN }, basement: { windowWells: false } }),
  // 5 - pavement: control joints no farther apart than 2 to 3 times the thickness in feet (4 in -> 8 to 12 ft)
  "pv-driveway-4": preset("4 in Driveway, Broom Finish, Joints at 10 ft", "pavement", { aboveGrade: 0 }),
  "pv-driveway-6": preset("6 in Driveway (heavy vehicles), Broom Finish, Joints at 12 ft", "pavement", { slab: { thickness: 6 * IN }, pavement: { jointSpacing: 12 * FT }, aboveGrade: 0 }),
  "pv-sidewalk-4": preset("4 in Sidewalk, Broom Finish, Joints at 5 ft", "pavement", { pavement: { jointSpacing: 5 * FT }, aboveGrade: 0 }),
  "pv-patio-slate": preset("4 in Patio, Stamped Slate, Joints at 10 ft", "pavement", { pavement: { texture: "stamped-slate", slope: 0.01 }, aboveGrade: 0 }),
  "pv-walk-cobble": preset("4 in Walkway, Stamped Cobblestone", "pavement", { pavement: { texture: "stamped-cobble", jointSpacing: 5 * FT }, aboveGrade: 0 }),
  "pv-patio-exposed": preset("4 in Patio, Exposed Aggregate", "pavement", { pavement: { texture: "exposed-aggregate", slope: 0.01 }, aboveGrade: 0 }),
  "pv-pavers": preset("Paver Walkway, 2 3/8 in Pavers", "pavement", { slab: { thickness: 2.375 * IN }, pavement: { texture: "pavers", jointSpacing: 20 * FT }, aboveGrade: 0 }),
  // 6 - pier and beam: pads (footing) under each pier; beam top = the foundation's top
  "pb-12round-8ft": preset("12 in Round Piers at 8 ft, 4x10 Beams, 24 x 24 x 10 in Pads", "pier-and-beam", { footing: { width: 24 * IN, thickness: 10 * IN }, aboveGrade: 24 * IN }),
  "pb-12sq-6ft": preset("12 in Square Piers (CMU) at 6 ft, 4x8 Beams, 24 x 24 x 8 in Pads", "pier-and-beam", { piers: { shape: "square", spacing: 6 * FT, beamDepth: 7.25 * IN }, footing: { width: 24 * IN, thickness: 8 * IN }, aboveGrade: 24 * IN }),
  "pb-16sq-8ft": preset("16 in Square Piers at 8 ft, 6x10 Beams, 30 x 30 x 12 in Pads", "pier-and-beam", { piers: { shape: "square", size: 16 * IN, beamWidth: 5.5 * IN, beamDepth: 9.5 * IN }, footing: { width: 30 * IN, thickness: 12 * IN }, aboveGrade: 24 * IN }),
};

/** The preset a new foundation of each type gets. */
export const DEFAULT_FOUNDATION_ASSEMBLY: Record<FoundationType, string> = {
  "slab-thickened-edge": "te-4-12x18", "slab-stem-wall": "sw-8-16x8", "crawlspace": "cs-8cmu-24",
  "basement": "bs-8ft-8-20x10", "pavement": "pv-driveway-4", "pier-and-beam": "pb-12round-8ft",
};

/** The presets of one type, in catalog order. */
export const foundationAssembliesFor = (type: FoundationType): { id: string; def: FoundationAssemblyDef }[] =>
  Object.entries(FOUNDATION_ASSEMBLIES).filter(([, def]) => def.type === type).map(([id, def]) => ({ id, def }));

/** The preset a foundation is built from (an unknown id falls back to its type's default). */
export const foundationAssemblyOf = (f: Pick<FoundationElement, "assemblyId" | "foundationType">): FoundationAssemblyDef =>
  (Object.hasOwn(FOUNDATION_ASSEMBLIES, f.assemblyId) ? FOUNDATION_ASSEMBLIES[f.assemblyId] : undefined) ?? FOUNDATION_ASSEMBLIES[DEFAULT_FOUNDATION_ASSEMBLY[f.foundationType]];

/**
 * Choose an assembly preset: the foundation takes its type and EVERY size ("changes the mesh and all values").
 * What stays: the footprint, the top (the floor it carries: verticalOffset), the grade, the slab's material, the
 * interior footings and pads the user placed, and its accesses. Pier and beam (and a crawlspace's girders) lays
 * its piers and beams out again.
 * @param site the document (or the reference story's base elevation): with it, the heights are fitted to the
 *   foundation's grade (fitToGrade) so the preset is valid where the ground really is; without it, the preset's
 *   heights are taken as they are (measured down from the top).
 */
export function applyFoundationAssembly(f: FoundationElement, id: string, site?: BuildingDocument | number): void {
  if (!Object.hasOwn(FOUNDATION_ASSEMBLIES, id)) return;
  const { type, values: v } = FOUNDATION_ASSEMBLIES[id];
  const top = f.elevation.verticalOffset;
  f.assemblyId = id;
  f.foundationType = type;
  f.slab.thickness = v.slab.thickness;
  f.slab.finish = v.slab.finish;
  f.wall = { thickness: v.wall.thickness, material: v.wall.material, topElevation: top, bottomElevation: tidy(top - v.wall.height) };
  f.footing = { ...v.footing };
  f.thickenedEdge = { ...v.thickenedEdge };
  f.crawlspace = { groundElevation: tidy(top - v.crawlspace.clearance), vents: { ...v.crawlspace.vents } };
  // The basement slab rests on the footings: its underside at the bottom of the walls.
  f.basement = { floorElevation: tidy(top - v.wall.height + v.slab.thickness), windowWells: v.basement.windowWells };
  const b = footprintBounds(f.footprint);
  f.pavement = { slope: v.pavement.slope, texture: v.pavement.texture, sections: Math.max(1, Math.round(Math.max(b.width, b.depth) / v.pavement.jointSpacing)) };
  f.piers = { ...f.piers, shape: v.piers.shape, size: v.piers.size, height: v.piers.height, beamWidth: v.piers.beamWidth, beamDepth: v.piers.beamDepth };
  f.slab.topElevation = top;
  if (site !== undefined) fitToGrade(f, v, typeof site === "number" ? site : getStory(site, f.storyId)?.baseElevation ?? 0);
  syncFoundation(f);
  if (FOUNDATION_TYPES[type].has.piers) relayoutPiers(f);
  else { f.piers.positions = []; f.piers.beams = []; }
}

/** Footings go at least this far below grade (IRC R403.1.4; deeper below the local frost line). */
const FROST_DEPTH = 12 * IN;

/**
 * How far a foundation's top must stand above grade for it to meet the rules without a warning; null: no such
 * limit (pavement IS the ground surface).
 *  - pier and beam: its beams 12 in above the ground (IRC R317.1) - the beam depth plus 12 in;
 *  - crawlspace: the floor framing on its walls 8 in above the ground (R317.1), its vents (when it has them) above grade;
 *  - slabs, stem walls, basements: 4 in (R404.1.6).
 */
export function minTopAboveGrade(f: Pick<FoundationElement, "foundationType" | "piers" | "crawlspace">): number | null {
  switch (f.foundationType) {
    case "pavement": return null;
    case "pier-and-beam": return tidy(f.piers.beamDepth + 12 * IN);
    case "crawlspace": return tidy(Math.max(8 * IN, f.crawlspace.vents.enabled ? f.crawlspace.vents.height + 2 * IN : 0));
    default: return 4 * IN;
  }
}

/**
 * Fit a foundation's type-specific heights to its grade, keeping its top (the floor it carries) - so a foundation
 * drawn on ground another foundation set (the ground is one surface), or changed to another type or preset, is valid
 * as it comes: the preset's sizes are the least it gets, and what reaches into the ground goes as deep below grade as
 * the preset meant (never less than the frost depth):
 *  - thickened edge: deep enough that its bottom is that far below grade;
 *  - stem wall / crawlspace: the wall's bottom (top of footing) so the footing's bottom is that far below grade (a
 *    crawlspace's footings also stay under its ground);
 *  - basement: the footing 12 in below grade and the floor at least 12 in below grade, the preset's height at least;
 *  - pier and beam: the piers reach pads that far below grade (the beams stay at the top).
 * Where the grade is too high for the type at all with its top at the floor (pier and beam 6 in above the ground,
 * whose beams would be in it), this foundation's (local) grade is lowered to the least that works: the ground
 * around it is dug out. Pavement: nothing to fit.
 */
function fitToGrade(f: FoundationElement, v: FoundationAssemblyValues, storyBase: number): void {
  const top = f.elevation.verticalOffset;
  const need = minTopAboveGrade(f);
  if (need !== null && f.elevation.grade - storyBase > top - need + 1e-9) f.elevation.grade = tidy(storyBase + top - need);
  const g = f.elevation.grade - storyBase; // the grade relative to the story, like the other elevations
  const embed = (presetDepth: number) => Math.max(FROST_DEPTH, presetDepth); // how far below grade the preset reaches
  switch (f.foundationType) {
    case "slab-thickened-edge":
      f.thickenedEdge.depth = tidy(Math.max(v.thickenedEdge.depth, top - g + embed(v.thickenedEdge.depth - v.aboveGrade)));
      break;
    case "slab-stem-wall": case "crawlspace": {
      let footingBottom = Math.min(top - v.wall.height - v.footing.thickness, g - embed(v.wall.height + v.footing.thickness - v.aboveGrade));
      if (f.foundationType === "crawlspace") footingBottom = Math.min(footingBottom, f.crawlspace.groundElevation - v.footing.thickness);
      f.wall.bottomElevation = tidy(footingBottom + v.footing.thickness);
      break;
    }
    case "basement":
      f.wall.bottomElevation = tidy(Math.min(top - v.wall.height, g - FROST_DEPTH + v.footing.thickness, g - FROST_DEPTH - v.slab.thickness));
      f.basement.floorElevation = tidy(f.wall.bottomElevation + v.slab.thickness);
      break;
    case "pier-and-beam": {
      const beamBottom = top - v.piers.beamDepth;
      const padBottom = Math.min(beamBottom - v.piers.height - v.footing.thickness, g - embed(v.piers.beamDepth + v.piers.height + v.footing.thickness - v.aboveGrade));
      f.piers.height = tidy(beamBottom - v.footing.thickness - padBottom);
      break;
    }
    default: break;
  }
}

// ---------- footprint geometry ----------

type Points = readonly PlanPoint[] | { footprint: readonly PlanPoint[] };
const pointsOf = (p: Points): readonly PlanPoint[] => ("footprint" in p ? p.footprint : p);

/** Twice-halved shoelace sum in X / Z. NEGATIVE for a footprint that runs counter-clockwise seen from above (north = -Z). */
function signedArea(points: readonly PlanPoint[]): number {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    sum += a.x * b.z - b.x * a.z;
  }
  return sum / 2;
}

/** True when the outline runs counter-clockwise seen from above - the way every footprint is stored. */
export const isCounterClockwise = (points: Points): boolean => signedArea(pointsOf(points)) < 0;

/** The plan area inside a footprint (m2). */
export const footprintArea = (points: Points): number => Math.abs(signedArea(pointsOf(points)));

/** The length of a footprint's outline (m). */
export function footprintPerimeter(points: Points): number {
  const p = pointsOf(points);
  return p.reduce((sum, a, i) => sum + dist(a, p[(i + 1) % p.length]), 0);
}

/** The footprint's extent in plan: width along X (east - west), depth along Z (north - south). */
export function footprintBounds(points: Points): { minX: number; maxX: number; minZ: number; maxZ: number; width: number; depth: number; center: PlanPoint } {
  const p = pointsOf(points);
  const xs = p.map((q) => q.x), zs = p.map((q) => q.z);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs);
  if (!p.length) return { minX: 0, maxX: 0, minZ: 0, maxZ: 0, width: 0, depth: 0, center: { x: 0, z: 0 } };
  return { minX, maxX, minZ, maxZ, width: maxX - minX, depth: maxZ - minZ, center: { x: (minX + maxX) / 2, z: (minZ + maxZ) / 2 } };
}

const dist = (a: PlanPoint, b: PlanPoint) => Math.hypot(b.x - a.x, b.z - a.z);
const cross = (o: PlanPoint, a: PlanPoint, b: PlanPoint) => (a.x - o.x) * (b.z - o.z) - (a.z - o.z) * (b.x - o.x);

/** Whether a point is inside a plan polygon (on the outline counts as neither reliably: use a margin). */
export function pointInFootprint(p: PlanPoint, points: Points): boolean {
  const poly = pointsOf(points);
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.z > p.z) !== (b.z > p.z) && p.x < ((b.x - a.x) * (p.z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}

/** Distance from a point to a segment. */
export function distanceToSegment(p: PlanPoint, a: PlanPoint, b: PlanPoint): number {
  const dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz;
  const t = l2 > 0 ? Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.z - a.z) * dz) / l2)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.z - (a.z + t * dz));
}

/** The least distance between two segments (0 when they cross or touch). */
function segmentGap(a: PlanPoint, b: PlanPoint, c: PlanPoint, d: PlanPoint): number {
  const d1 = cross(c, d, a), d2 = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0;
  return Math.min(distanceToSegment(a, c, d), distanceToSegment(b, c, d), distanceToSegment(c, a, b), distanceToSegment(d, a, b));
}

/** Where two lines (each a point and a direction) meet, or null when they are parallel. */
export function lineIntersection(p: PlanPoint, u: PlanPoint, q: PlanPoint, v: PlanPoint): PlanPoint | null {
  const den = u.x * v.z - u.z * v.x;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((q.x - p.x) * v.z - (q.z - p.z) * v.x) / den;
  return { x: p.x + u.x * t, z: p.z + u.z * t };
}

/** One edge of a footprint, from the corner that starts it to the next. */
export interface FootprintEdge {
  id: Id;
  index: number;
  name: string;
  start: PlanPoint;
  end: PlanPoint;
  length: number;
  /** Unit direction from start to end. */
  dir: PlanPoint;
  /** Unit normal pointing OUT of the footprint (the right of dir, seen from above, as the footprint runs counter-clockwise). */
  outward: PlanPoint;
  mid: PlanPoint;
}

const COMPASS = ["North", "Northeast", "East", "Southeast", "South", "Southwest", "West", "Northwest"];

/** Which way an outward normal faces: "North" (-Z), "East" (+X), "Southwest"... */
export function facing(outward: PlanPoint): string {
  const degrees = (Math.atan2(outward.x, -outward.z) * 180) / Math.PI; // 0 = north, 90 = east
  return COMPASS[((Math.round(degrees / 45) % 8) + 8) % 8];
}

function edgeGeometry(points: readonly PlanPoint[], i: number) {
  const start = points[i], end = points[(i + 1) % points.length];
  const length = dist(start, end);
  const dir = length > 0 ? { x: (end.x - start.x) / length, z: (end.z - start.z) / length } : { x: 1, z: 0 };
  return { start: { x: start.x, z: start.z }, end: { x: end.x, z: end.z }, length, dir, outward: { x: -dir.z, z: dir.x }, mid: { x: (start.x + end.x) / 2, z: (start.z + end.z) / 2 } };
}

/** The default names of a footprint's edges, by the way each faces: "East foundation wall"; edges facing the same way are numbered along the outline. */
function defaultEdgeNames(f: Pick<FoundationElement, "footprint" | "foundationType">): string[] {
  const noun = FOUNDATION_TYPES[f.foundationType]?.edgeNoun ?? "edge";
  const facings = f.footprint.map((_, i) => facing(edgeGeometry(f.footprint, i).outward));
  const seen = new Map<string, number>();
  return facings.map((dir) => {
    const count = facings.filter((d) => d === dir).length;
    const n = (seen.get(dir) ?? 0) + 1;
    seen.set(dir, n);
    return count > 1 ? `${dir} ${noun} ${n}` : `${dir} ${noun}`;
  });
}

/** The edges of a footprint with their names, lengths and directions. */
export function footprintEdges(f: Pick<FoundationElement, "footprint" | "foundationType">): FootprintEdge[] {
  const names = defaultEdgeNames(f);
  return f.footprint.map((corner, index) => ({ id: corner.edgeId, index, name: corner.edgeName?.trim() || names[index], ...edgeGeometry(f.footprint, index) }));
}

/** One edge by its id. */
export const footprintEdge = (f: Pick<FoundationElement, "footprint" | "foundationType">, edgeId: Id): FootprintEdge | undefined =>
  footprintEdges(f).find((e) => e.id === edgeId);

/** An edge's name: the one the user gave it, or its default by facing ("East foundation wall"). */
export function edgeName(f: Pick<FoundationElement, "footprint" | "foundationType">, edgeId: Id): string {
  const index = f.footprint.findIndex((c) => c.edgeId === edgeId);
  if (index < 0) return "a removed edge";
  return f.footprint[index].edgeName?.trim() || defaultEdgeNames(f)[index];
}

/** Rename an edge ("" goes back to the default name). */
export function setEdgeName(f: FoundationElement, edgeId: Id, name: string): void {
  const corner = f.footprint.find((c) => c.edgeId === edgeId);
  if (!corner) return;
  if (name.trim()) corner.edgeName = name.trim();
  else delete corner.edgeName;
}

// ---------- the footprint's rules ----------

/** Shortest edge a footprint may have. */
export const MIN_FOUNDATION_EDGE = 1 * FT;
/** Least area per type: a house foundation at least 100 sq ft; a walk, a pad or a pier-and-beam porch 16 sq ft. */
export const MIN_FOUNDATION_AREA: Record<FoundationType, number> = {
  "slab-thickened-edge": 100 * FT * FT, "slab-stem-wall": 100 * FT * FT, "crawlspace": 100 * FT * FT, "basement": 100 * FT * FT,
  "pavement": 16 * FT * FT, "pier-and-beam": 16 * FT * FT,
};

/** A drawn outline without the closing click: a last point on the first one is dropped. */
export function openOutline(points: readonly PlanPoint[]): PlanPoint[] {
  const p = points.map((q) => ({ x: q.x, z: q.z }));
  while (p.length > 1 && dist(p[0], p[p.length - 1]) < 1e-6) p.pop();
  return p;
}

/**
 * Why a footprint cannot be built, in words, or null when it can: it must be closed (3 corners or more), have no
 * two corners on the same point, no edge shorter than MIN_FOUNDATION_EDGE, must not cross or touch itself, and
 * must enclose at least MIN_FOUNDATION_AREA for its type. Either direction is fine (it is stored counter-clockwise).
 */
export function footprintProblem(points: readonly PlanPoint[], type: FoundationType): string | null {
  const p = openOutline(points);
  const n = p.length;
  if (n < 3) return "A footprint needs at least 3 corners: keep clicking, and finish on the first corner.";
  for (let i = 0; i < n; i++) {
    const l = dist(p[i], p[(i + 1) % n]);
    if (l < 1e-6) return `Corners ${i + 1} and ${((i + 1) % n) + 1} of the footprint are on the same point.`;
  }
  for (let i = 0; i < n; i++) {
    const l = dist(p[i], p[(i + 1) % n]);
    if (l < MIN_FOUNDATION_EDGE - 1e-6) return `Edge ${i + 1} of the footprint is only ${len(l)} long: every edge must be at least ${len(MIN_FOUNDATION_EDGE)}.`;
  }
  const crossing = selfCrossing(p);
  if (crossing) return `The footprint crosses itself (edges ${crossing[0] + 1} and ${crossing[1] + 1}): draw a simple outline that does not cross or touch itself.`;
  const a = footprintArea(p), min = MIN_FOUNDATION_AREA[type];
  if (a < min - 1e-9) return `A ${FOUNDATION_TYPES[type].label} footprint needs at least ${area(min)}; this one is ${area(a)}.`;
  return null;
}

/** The first two edges of an outline that cross, touch or fold back onto each other, or null. */
function selfCrossing(p: readonly PlanPoint[]): [number, number] | null {
  const n = p.length;
  for (let i = 0; i < n; i++) {
    // An edge that turns straight back on the one before it folds over it.
    const a = p[(i + n - 1) % n], o = p[i], b = p[(i + 1) % n];
    const u = { x: a.x - o.x, z: a.z - o.z }, v = { x: b.x - o.x, z: b.z - o.z };
    const lu = Math.hypot(u.x, u.z), lv = Math.hypot(v.x, v.z);
    if (lu > 0 && lv > 0 && Math.abs(u.x * v.z - u.z * v.x) / (lu * lv) < 1e-6 && u.x * v.x + u.z * v.z > 0) return [(i + n - 1) % n, i];
  }
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
    if (i === 0 && j === n - 1) continue; // neighbors through the closing corner
    if (segmentGap(p[i], p[(i + 1) % n], p[j], p[(j + 1) % n]) < 1e-6) return [i, j];
  }
  return null;
}

// ---------- making a foundation ----------

/** The next unused edge id of a foundation ("edge-7"). Edge ids are never reused within a foundation. */
function nextEdgeId(f: Pick<FoundationElement, "footprint">, taken: readonly string[] = []): Id {
  let max = 0;
  for (const id of [...f.footprint.map((c) => c.edgeId), ...taken]) {
    const m = /^edge-(\d+)$/.exec(id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `edge-${max + 1}`;
}

/** Corners of a drawn outline, counter-clockwise (the first point stays the first corner), each starting an edge with a fresh id. */
export function footprintCorners(points: readonly PlanPoint[]): FootprintCorner[] {
  let p = openOutline(points).map(tidyPoint);
  if (p.length >= 3 && !isCounterClockwise(p)) p = [p[0], ...p.slice(1).reverse()];
  return p.map((q, i) => ({ x: q.x, z: q.z, edgeId: `edge-${i + 1}` }));
}

/**
 * A foundation as data, not yet in a document (newFoundation adds one; the file upgrade uses this too). Its sizes
 * come from the type's default preset; its top is at the story's floor (pavement: at grade).
 * @param grade absolute elevation of the ground; default: the preset's aboveGrade below the story's floor.
 */
export function makeFoundation(id: Id, storyId: Id, storyBase: number, type: FoundationType, points: readonly PlanPoint[], grade?: number): FoundationElement {
  const assemblyId = DEFAULT_FOUNDATION_ASSEMBLY[type];
  const v = FOUNDATION_ASSEMBLIES[assemblyId].values;
  const g = grade ?? tidy(storyBase - (type === "pavement" ? BASE.aboveGrade : v.aboveGrade));
  // Pavement lies at grade; everything else carries the story's floor.
  const top = type === "pavement" ? tidy(g - storyBase + v.aboveGrade) : 0;
  const f: FoundationElement = {
    id, kind: "foundation", name: "", storyId, foundationType: type, assemblyId,
    footprint: footprintCorners(points),
    elevation: { verticalOffset: top, grade: g },
    slab: { thickness: v.slab.thickness, materialId: "lib-concrete", finish: v.slab.finish, topElevation: top },
    wall: { thickness: v.wall.thickness, material: v.wall.material, topElevation: top, bottomElevation: top - v.wall.height },
    footing: { ...v.footing },
    thickenedEdge: { ...v.thickenedEdge },
    supports: { paths: [], pads: [] },
    crawlspace: { groundElevation: 0, vents: { ...v.crawlspace.vents } },
    basement: { floorElevation: 0, windowWells: v.basement.windowWells },
    pavement: { slope: v.pavement.slope, sections: 1, texture: v.pavement.texture },
    piers: { shape: v.piers.shape, size: v.piers.size, height: v.piers.height, positions: [], beams: [], beamWidth: v.piers.beamWidth, beamDepth: v.piers.beamDepth },
  };
  const number = /-(\d+)$/.exec(id)?.[1];
  f.name = number ? `Foundation ${number}` : id;
  applyFoundationAssembly(f, assemblyId, storyBase); // sized to the grade: valid as drawn
  return f;
}

/**
 * Draw a foundation: a footprint (either direction; a closing point on the first is ignored) on a story, of a
 * type. It gets the type's default preset, edge ids "edge-1".., and the name "Foundation N". Its grade is the
 * grade of the foundations already on that story (the ground is one), else the preset's height above grade below
 * the floor (IRC R404.1.6: the foundation shows at least 4 to 6 in above finished grade); its heights are fitted
 * to that grade (fitToGrade), so a pier and beam drawn next to a slab still has its beams 12 in above the ground.
 * Throws when footprintProblem has a reason.
 */
export function newFoundation(doc: BuildingDocument, storyId: Id, type: FoundationType, points: readonly PlanPoint[]): FoundationElement {
  const story = getStory(doc, storyId);
  if (!story) throw new Error(`Unknown story "${storyId}"`);
  if (!Object.hasOwn(FOUNDATION_TYPES, type)) throw new Error(`Unknown foundation type "${type}"`);
  const problem = footprintProblem(points, type);
  if (problem) throw new Error(problem);
  const neighbor = doc.elements.find((e): e is FoundationElement => e.kind === "foundation" && e.storyId === storyId);
  const f = makeFoundation(nextId(doc, "foundation"), storyId, story.baseElevation, type, points, neighbor?.elevation.grade);
  doc.elements.push(f);
  return f;
}

/** The outer corners of the foundations (on one story, or all): where the Foundation Tool shows a green box to continue from. */
export function foundationCornerPoints(doc: BuildingDocument, storyId?: Id): { point: PlanPoint; foundationId: Id; index: number }[] {
  return doc.elements.filter((e): e is FoundationElement => e.kind === "foundation" && (!storyId || e.storyId === storyId))
    .flatMap((f) => f.footprint.map((c, index) => ({ point: { x: c.x, z: c.z }, foundationId: f.id, index })));
}

// ---------- elevations ----------

/**
 * A foundation's elevations, ABSOLUTE (project datum, like Story.baseElevation), worked out in this one place
 * for the geometry, the pane and the rules. null where the type has no such part.
 *  - top: the foundation's top (storyBase + verticalOffset): top of slab, of the foundation wall, or of the beams.
 *  - slabTop / slabBottom: the slab (basement: the basement floor slab; pavement: its top at edge 0, the high side).
 *  - edgeBottom: underside of a thickened edge. wallTop / wallBottom: the foundation walls; the footing is under them.
 *  - crawlGround: the crawlspace floor. basementFloor: top of the basement slab.
 *  - beamTop / beamBottom, pierTop (= beamBottom) / pierBottom (= top of its pad) / padBottom: pier and beam.
 *  - bottom: the lowest point of the whole foundation.
 */
export interface FoundationLevels {
  storyBase: number; top: number; grade: number;
  slabTop: number | null; slabBottom: number | null; edgeBottom: number | null;
  wallTop: number | null; wallBottom: number | null; footingTop: number | null; footingBottom: number | null;
  crawlGround: number | null; basementFloor: number | null;
  beamTop: number | null; beamBottom: number | null; pierTop: number | null; pierBottom: number | null; padBottom: number | null;
  bottom: number;
}

export function foundationLevels(doc: BuildingDocument, f: FoundationElement): FoundationLevels {
  const base = getStory(doc, f.storyId)?.baseElevation ?? 0;
  const h = FOUNDATION_TYPES[f.foundationType]?.has ?? has({});
  const t = (v: number) => tidy(base + v);
  const top = t(f.elevation.verticalOffset);
  const slabTop = h.slab ? t(f.foundationType === "basement" ? f.basement.floorElevation : f.slab.topElevation) : null;
  const slabBottom = slabTop === null ? null : tidy(slabTop - f.slab.thickness);
  const edgeBottom = h.thickenedEdge && slabTop !== null ? tidy(slabTop - f.thickenedEdge.depth) : null;
  const wallTop = h.wall ? t(f.wall.topElevation) : null;
  const wallBottom = h.wall ? t(f.wall.bottomElevation) : null;
  const footingBottom = h.footing && wallBottom !== null ? tidy(wallBottom - f.footing.thickness) : null;
  // Beams / girders: their top is the foundation's top (a crawlspace's girders are flush with the top of its walls).
  const beamTop = h.piers ? top : null;
  const beamBottom = beamTop === null ? null : tidy(beamTop - f.piers.beamDepth);
  const pierBottom = beamBottom === null ? null : tidy(beamBottom - defaultPierHeight(f));
  const padBottom = pierBottom === null ? null : tidy(pierBottom - pierPad(f).thickness);
  const crawlGround = h.crawlspace ? t(f.crawlspace.groundElevation) : null;
  const lows = [top, slabBottom, edgeBottom, footingBottom, padBottom, crawlGround].filter((v): v is number => v !== null);
  if (h.piers) for (const pier of f.piers.positions) lows.push(pierLevels(doc, f, pier).padBottom);
  if (h.pavement && slabBottom !== null) lows.push(tidy(slabBottom - pavementFall(f)));
  return {
    storyBase: base, top, grade: f.elevation.grade,
    slabTop, slabBottom, edgeBottom, wallTop, wallBottom, footingTop: h.footing ? wallBottom : null, footingBottom,
    crawlGround, basementFloor: f.foundationType === "basement" ? slabTop : null,
    beamTop, beamBottom, pierTop: beamBottom, pierBottom, padBottom,
    bottom: Math.min(...lows),
  };
}

/**
 * The height of a pier that has no override: pier and beam - the foundation's pier height; a crawlspace - from
 * the underside of its girders down to its ground (the pads are buried just under the crawlspace floor), so the
 * piers follow the ground and the top.
 */
export function defaultPierHeight(f: FoundationElement): number {
  if (f.foundationType === "crawlspace") return tidy(Math.max(0, f.elevation.verticalOffset - f.piers.beamDepth - f.crawlspace.groundElevation));
  return f.piers.height;
}

/**
 * The footing pad under a pier (drawn as the part "pad:<pierId>"), square in plan: pier and beam - the foundation's
 * footing width and thickness (its Pad fields); a crawlspace (whose footing is the perimeter's) - 24 x 24 x 10 in,
 * or 4 in wider than the pier on every side and as thick as the perimeter footing when those are more.
 */
export function pierPad(f: FoundationElement, pier?: PierSupport): { width: number; thickness: number } {
  if (f.foundationType === "crawlspace") {
    const size = pier?.size ?? f.piers.size;
    return { width: tidy(Math.max(24 * IN, size + 8 * IN)), thickness: tidy(Math.max(10 * IN, f.footing.thickness)) };
  }
  return { width: f.footing.width, thickness: f.footing.thickness };
}

/** One pier's sizes and elevations (absolute), with its overrides applied, and its pad's size. */
export function pierLevels(doc: BuildingDocument, f: FoundationElement, pier: PierSupport): {
  top: number; bottom: number; padBottom: number; size: number; height: number; shape: "square" | "round"; padWidth: number; padThickness: number;
} {
  const base = getStory(doc, f.storyId)?.baseElevation ?? 0;
  const top = tidy(base + f.elevation.verticalOffset - f.piers.beamDepth);
  const height = pier.height ?? defaultPierHeight(f);
  const pad = pierPad(f, pier);
  return {
    top, bottom: tidy(top - height), padBottom: tidy(top - height - pad.thickness), size: pier.size ?? f.piers.size, height, shape: pier.shape ?? f.piers.shape,
    padWidth: pad.width, padThickness: pad.thickness,
  };
}

/** How far a pavement runs away from its high edge (edge 0), across the footprint (m). */
export function pavementRun(f: Pick<FoundationElement, "footprint">): number {
  if (f.footprint.length < 3) return 0;
  const e = edgeGeometry(f.footprint, 0);
  return Math.max(0, ...f.footprint.map((c) => -((c.x - e.start.x) * e.outward.x + (c.z - e.start.z) * e.outward.z)));
}

/** How much lower the pavement's far side is than its high edge: slope x run. */
export const pavementFall = (f: FoundationElement): number => (f.foundationType === "pavement" ? tidy(Math.max(0, f.pavement.slope) * pavementRun(f)) : 0);

/**
 * The top of a pavement at a plan point (absolute): it is highest along edge 0 (slab.topElevation) and falls away
 * from it by pavement.slope (rise / run), along edge 0's inward normal. Other types: the flat slab top.
 */
export function pavementTopAt(doc: BuildingDocument, f: FoundationElement, point: PlanPoint): number {
  const base = getStory(doc, f.storyId)?.baseElevation ?? 0;
  const top = base + f.slab.topElevation;
  if (f.foundationType !== "pavement" || f.footprint.length < 3) return tidy(top);
  const e = edgeGeometry(f.footprint, 0);
  const inward = -((point.x - e.start.x) * e.outward.x + (point.z - e.start.z) * e.outward.z);
  return tidy(top - f.pavement.slope * Math.max(0, inward));
}

// The slab IS the floor (and so the foundation's top) for a slab-on-grade - thickened edge or stem wall, its slab
// flush with the top of the stem wall - and for pavement; a basement's slab is its floor, down inside the walls.
const usesSlabTop = (type: FoundationType) => type === "slab-thickened-edge" || type === "slab-stem-wall" || type === "pavement";
const usesWallTop = (type: FoundationType) => FOUNDATION_TYPES[type]?.has.wall ?? false;

/**
 * Keep the foundation's derived elevations consistent - the ONE place that says which field follows which:
 * the top (verticalOffset) is the slab top for the slab-on-grade types and pavement, and the wall top for types
 * with walls (a stem wall: both); a basement's slab top is its basement floor elevation; a crawlspace's piers reach
 * from its girders down to its ground (piers.height). Run after loading and after any edit of these fields.
 */
export function syncFoundation(f: FoundationElement): void {
  if (usesSlabTop(f.foundationType)) f.slab.topElevation = f.elevation.verticalOffset;
  if (usesWallTop(f.foundationType)) f.wall.topElevation = f.elevation.verticalOffset;
  if (f.foundationType === "basement") f.slab.topElevation = f.basement.floorElevation;
  if (f.foundationType === "crawlspace") f.piers.height = defaultPierHeight(f);
}

/** Walls standing on the foundation's edges move up or down with its top, so the floor and their door thresholds stay together. */
function carryWalls(doc: BuildingDocument | undefined, f: FoundationElement, delta: number): void {
  if (!doc || Math.abs(delta) < EPS) return;
  for (const w of supportedWalls(doc, f.id)) w.baseOffset = tidy((w.baseOffset ?? 0) + delta);
}

/**
 * Set the foundation's TOP (relative to the story's base): the top of slab for a slab or pavement, the top of the
 * foundation wall for a stem wall (whose slab is flush with it), crawlspace or basement (its bottom stays: the wall
 * gets taller or shorter), the top of the beams for pier and beam (the pads stay in the ground: the piers get
 * taller or shorter). With the document, the walls standing on its edges follow (carryWalls).
 */
export function setFoundationTop(f: FoundationElement, value: number, doc?: BuildingDocument): void {
  if (!Number.isFinite(value)) return;
  const delta = value - f.elevation.verticalOffset;
  if (f.foundationType === "pier-and-beam") {
    f.piers.height = tidy(f.piers.height + delta);
    for (const p of f.piers.positions) if (p.height !== undefined) p.height = tidy(p.height + delta);
  }
  f.elevation.verticalOffset = tidy(value);
  syncFoundation(f);
  carryWalls(doc, f, delta);
}

/**
 * Move the WHOLE foundation up or down (vertical offset): every elevation relative to the story moves together; the
 * grade stays. With the document, the walls standing on its edges follow.
 */
export function setVerticalOffset(f: FoundationElement, value: number, doc?: BuildingDocument): void {
  if (!Number.isFinite(value)) return;
  const d = value - f.elevation.verticalOffset;
  f.elevation.verticalOffset = tidy(value);
  f.slab.topElevation = tidy(f.slab.topElevation + d);
  f.wall.topElevation = tidy(f.wall.topElevation + d);
  f.wall.bottomElevation = tidy(f.wall.bottomElevation + d);
  f.crawlspace.groundElevation = tidy(f.crawlspace.groundElevation + d);
  f.basement.floorElevation = tidy(f.basement.floorElevation + d);
  syncFoundation(f);
  carryWalls(doc, f, d);
}

/** Change the slab's thickness. Its TOP stays where it is and its underside moves: door thresholds and the floor stay aligned. */
export function setSlabThickness(f: FoundationElement, thickness: number): void {
  if (!(thickness > 0)) return;
  f.slab.thickness = tidy(thickness);
}

/**
 * Set the top of the slab (relative to the story). Where the slab is the floor - a thickened-edge or stem-wall slab,
 * pavement - that is the foundation's top: the stem wall's top moves with it (never a slab above or below its stem
 * wall), and with the document the walls standing on it follow, so floors and thresholds stay aligned. A basement:
 * its basement floor.
 */
export function setSlabTop(f: FoundationElement, value: number, doc?: BuildingDocument): void {
  if (!Number.isFinite(value)) return;
  if (usesSlabTop(f.foundationType)) setFoundationTop(f, value, doc);
  else if (f.foundationType === "basement") setBasementFloor(f, value);
  else f.slab.topElevation = tidy(value);
}

/** Set the top of the foundation wall (= the foundation's top for the types with walls). */
export const setWallTop = (f: FoundationElement, value: number, doc?: BuildingDocument): void => setFoundationTop(f, value, doc);

/** Set the bottom of the foundation wall (= the top of its footing; the footing moves with it). */
export function setWallBottom(f: FoundationElement, value: number): void {
  if (Number.isFinite(value)) f.wall.bottomElevation = tidy(value);
}

/** Set the foundation wall's height: its top stays, its bottom (and footing) moves. */
export function setWallHeight(f: FoundationElement, height: number): void {
  if (height > 0) f.wall.bottomElevation = tidy(f.wall.topElevation - height);
}

/** Set the basement floor (top of the basement slab, relative to the story). */
export function setBasementFloor(f: FoundationElement, value: number): void {
  if (!Number.isFinite(value)) return;
  f.basement.floorElevation = tidy(value);
  syncFoundation(f);
}

/** Set the crawlspace ground (relative to the story). */
export function setCrawlGround(f: FoundationElement, value: number): void {
  if (!Number.isFinite(value)) return;
  f.crawlspace.groundElevation = tidy(value);
  syncFoundation(f); // its piers reach down to the ground
}

/** Set the grade: the ABSOLUTE elevation of the outdoor ground at this foundation. Nothing else moves. */
export function setGrade(f: FoundationElement, value: number): void {
  if (Number.isFinite(value)) f.elevation.grade = tidy(value);
}

/**
 * Change the foundation's type: it takes that type's default preset (every size), like choosing a preset of the
 * type - with the document, fitted to its grade (see applyFoundationAssembly).
 */
export function setFoundationType(f: FoundationElement, type: FoundationType, site?: BuildingDocument | number): void {
  if (!Object.hasOwn(FOUNDATION_TYPES, type) || f.foundationType === type) return;
  applyFoundationAssembly(f, DEFAULT_FOUNDATION_ASSEMBLY[type], site);
}

// ---------- supports: interior footings, pads, piers, beams ----------

/** The next id of a support list ("pier-4"): one more than the highest used in that foundation. */
function nextSupportId(items: readonly { id: Id }[], prefix: string): Id {
  let max = 0;
  for (const item of items) {
    const m = new RegExp(`^${prefix}-(\\d+)$`).exec(item.id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${prefix}-${max + 1}`;
}

/** Add an interior footing path (under a bearing line), as wide and thick as the perimeter footing. */
export function addInteriorFooting(f: FoundationElement, from: PlanPoint, to: PlanPoint): InteriorFooting {
  const path: InteriorFooting = { id: nextSupportId(f.supports.paths, "path"), from: tidyPoint(from), to: tidyPoint(to), width: f.footing.width, thickness: f.footing.thickness };
  f.supports.paths.push(path);
  return path;
}

/** Add an isolated footing pad (under a post or column): 24 x 24 x 10 in unless the footing is bigger. */
export function addPad(f: FoundationElement, point: PlanPoint): FootingPad {
  const pad: FootingPad = { id: nextSupportId(f.supports.pads, "pad"), point: tidyPoint(point), width: Math.max(24 * IN, f.footing.width), thickness: Math.max(10 * IN, f.footing.thickness) };
  f.supports.pads.push(pad);
  return pad;
}

/** Add a pier (pier and beam) at a point; it takes the foundation's pier size, height and shape until overridden. */
export function addPier(f: FoundationElement, point: PlanPoint): PierSupport {
  const pier: PierSupport = { id: nextSupportId(f.piers.positions, "pier"), point: tidyPoint(point) };
  f.piers.positions.push(pier);
  return pier;
}

/** Add a beam path (pier and beam). */
export function addBeam(f: FoundationElement, from: PlanPoint, to: PlanPoint): BeamPath {
  const beam: BeamPath = { id: nextSupportId(f.piers.beams, "beam"), from: tidyPoint(from), to: tidyPoint(to) };
  f.piers.beams.push(beam);
  return beam;
}

/** Remove an interior footing, pad, pier or beam by its id. */
export function removeSupport(f: FoundationElement, id: Id): boolean {
  const before = f.supports.paths.length + f.supports.pads.length + f.piers.positions.length + f.piers.beams.length;
  f.supports.paths = f.supports.paths.filter((s) => s.id !== id);
  f.supports.pads = f.supports.pads.filter((s) => s.id !== id);
  f.piers.positions = f.piers.positions.filter((s) => s.id !== id);
  f.piers.beams = f.piers.beams.filter((s) => s.id !== id);
  return f.supports.paths.length + f.supports.pads.length + f.piers.positions.length + f.piers.beams.length < before;
}

/** Clear a pier's overrides (size, height, shape): it takes the foundation's again. */
export function clearPierOverrides(pier: PierSupport): void {
  delete pier.size; delete pier.height; delete pier.shape;
}

/**
 * The footprint moved inward by a distance (each edge parallel to itself; corners where neighbors meet). Good for
 * the small insets of supports; an inset larger than the narrowest part of the footprint is not meaningful.
 */
export function insetFootprint(points: readonly PlanPoint[], d: number): PlanPoint[] {
  const n = points.length;
  const lines = points.map((_, i) => {
    const e = edgeGeometry(points, i);
    return { p: { x: e.start.x - e.outward.x * d, z: e.start.z - e.outward.z * d }, dir: e.dir };
  });
  return points.map((corner, i) => {
    const a = lines[(i + n - 1) % n], b = lines[i];
    const hit = lineIntersection(a.p, a.dir, b.p, b.dir);
    if (hit) return hit;
    const e = edgeGeometry(points, i);
    return { x: corner.x - e.outward.x * d, z: corner.z - e.outward.z * d }; // in line: straight in
  });
}

/** Points along a segment no more than 'spacing' apart, both ends included. */
function alongSegment(a: PlanPoint, b: PlanPoint, spacing: number): PlanPoint[] {
  const count = Math.max(1, Math.ceil(dist(a, b) / spacing - 1e-6));
  return Array.from({ length: count + 1 }, (_, i) => ({ x: a.x + ((b.x - a.x) * i) / count, z: a.z + ((b.z - a.z) * i) / count }));
}

/** The pieces of a straight line (point + unit direction) inside a polygon, as segments. */
function clipLine(p: PlanPoint, u: PlanPoint, poly: readonly PlanPoint[]): [PlanPoint, PlanPoint][] {
  const ts: number[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const v = { x: b.x - a.x, z: b.z - a.z };
    const den = u.x * v.z - u.z * v.x;
    if (Math.abs(den) < 1e-12) continue;
    const t = ((a.x - p.x) * v.z - (a.z - p.z) * v.x) / den;
    const s = ((a.x - p.x) * u.z - (a.z - p.z) * u.x) / den;
    if (s >= -1e-9 && s < 1 - 1e-9) ts.push(t);
  }
  ts.sort((x, y) => x - y);
  const out: [PlanPoint, PlanPoint][] = [];
  for (let i = 0; i + 1 < ts.length; i++) {
    const m = (ts[i] + ts[i + 1]) / 2;
    if (ts[i + 1] - ts[i] > 1e-6 && pointInFootprint({ x: p.x + u.x * m, z: p.z + u.z * m }, poly)) {
      out.push([{ x: p.x + u.x * ts[i], z: p.z + u.z * ts[i] }, { x: p.x + u.x * ts[i + 1], z: p.z + u.z * ts[i + 1] }]);
    }
  }
  return out;
}

/**
 * Lay out a foundation's piers and beams again from its footprint (the pane's "Lay out again"; a new foundation,
 * a preset or a reshaped footprint):
 *  - pier and beam: a beam along every edge with its OUTER face on the edge (its centerline set in half the beam's
 *    width), so the walls standing on the edges sit on it; interior beam lines across the shorter way no more than
 *    the preset's spacing apart; piers centered under the beams at every corner and along every beam no more than
 *    that spacing apart;
 *  - crawlspace: where it is wider than 12 ft (CRAWLSPACE_GIRDER_WIDTH), girder lines along its long axis, one or
 *    more so the joists span no more than CRAWLSPACE_JOIST_SPAN, from the inside face of one foundation wall to the other (their ends bear on the walls), with
 *    piers under them no more than the spacing apart (none at the ends).
 * Piers at (nearly) the same place as before keep their ids and overrides. Other types: none.
 */
export function relayoutPiers(f: FoundationElement, spacing = foundationAssemblyOf(f).values.piers.spacing): void {
  if (f.footprint.length < 3) return;
  const s = Math.max(2 * FT, spacing);
  if (f.foundationType === "crawlspace") { layoutGirders(f, s); return; }
  if (f.foundationType !== "pier-and-beam") { f.piers.positions = []; f.piers.beams = []; return; }
  const inset = insetFootprint(f.footprint, f.piers.beamWidth / 2); // beam centerlines: outer faces on the edges
  const segments: [PlanPoint, PlanPoint][] = inset.map((p, i) => [p, inset[(i + 1) % inset.length]]);
  const b = footprintBounds(inset);
  // Interior lines run along the longer side, so the joists between them span the shorter way.
  const alongX = b.width >= b.depth;
  const across = alongX ? b.depth : b.width;
  const lines = Math.max(0, Math.ceil(across / s - 1e-6) - 1);
  for (let k = 1; k <= lines; k++) {
    const c = (alongX ? b.minZ : b.minX) + (across * k) / (lines + 1);
    const p = alongX ? { x: b.minX - 1, z: c } : { x: c, z: b.minZ - 1 };
    segments.push(...clipLine(p, alongX ? { x: 1, z: 0 } : { x: 0, z: 1 }, inset));
  }
  // Piers: at every corner and at both ends of every beam, then between them no more than the spacing apart
  // (a perimeter beam is split where interior beams land on it, so the piers stay evenly spaced).
  const interior = segments.slice(inset.length);
  const points: PlanPoint[] = [];
  const add = (q: PlanPoint) => { if (!points.some((o) => dist(o, q) < 1e-3)) points.push(tidyPoint(q)); };
  for (const [a, c] of segments.slice(0, inset.length)) {
    const l = dist(a, c);
    const u = { x: (c.x - a.x) / (l || 1), z: (c.z - a.z) / (l || 1) };
    const stops = [0, l, ...interior.flatMap((s) => s).filter((q) => distanceToSegment(q, a, c) < 1e-3).map((q) => (q.x - a.x) * u.x + (q.z - a.z) * u.z)]
      .sort((x, y) => x - y).filter((t, i, all) => i === 0 || t - all[i - 1] > 1e-3);
    for (let i = 0; i + 1 < stops.length; i++) {
      for (const q of alongSegment({ x: a.x + u.x * stops[i], z: a.z + u.z * stops[i] }, { x: a.x + u.x * stops[i + 1], z: a.z + u.z * stops[i + 1] }, s)) add(q);
    }
  }
  for (const [a, c] of interior) for (const q of alongSegment(a, c, s)) add(q);
  setPiersAndBeams(f, points, segments);
}

/** A crawlspace's girder lines and their piers (see relayoutPiers). */
function layoutGirders(f: FoundationElement, spacing: number): void {
  const b = footprintBounds(f.footprint);
  const alongX = b.width >= b.depth; // girders along the long axis: the joists span the short way onto them
  const across = alongX ? b.depth : b.width;
  const lines = across > CRAWLSPACE_GIRDER_WIDTH + 1e-6 ? Math.max(1, Math.ceil(across / CRAWLSPACE_JOIST_SPAN - 1e-6) - 1) : 0;
  const inner = insetFootprint(f.footprint, f.wall.thickness); // the inside faces of the foundation walls
  const segments: [PlanPoint, PlanPoint][] = [];
  for (let k = 1; k <= lines; k++) {
    const c = (alongX ? b.minZ : b.minX) + (across * k) / (lines + 1);
    const p = alongX ? { x: b.minX - 1, z: c } : { x: c, z: b.minZ - 1 };
    segments.push(...clipLine(p, alongX ? { x: 1, z: 0 } : { x: 0, z: 1 }, inner).filter(([a, c]) => dist(a, c) > 1 * FT));
  }
  const points: PlanPoint[] = [];
  for (const [a, c] of segments) for (const q of alongSegment(a, c, spacing).slice(1, -1)) points.push(tidyPoint(q));
  setPiersAndBeams(f, points, segments);
}

/** Store laid-out piers (a pier at nearly the same place as an old one keeps its id and overrides) and beams ("beam-1"...). */
function setPiersAndBeams(f: FoundationElement, points: readonly PlanPoint[], segments: readonly [PlanPoint, PlanPoint][]): void {
  const old = f.piers.positions;
  const positions: PierSupport[] = [];
  for (const q of points) {
    const keep = old.find((o) => dist(o.point, q) < 1 * IN && !positions.includes(o));
    positions.push(keep ? { ...keep, point: q } : { id: "", point: q });
  }
  for (const p of positions) if (!p.id) p.id = nextSupportId([...old, ...positions.filter((x) => x.id)], "pier");
  f.piers.positions = positions;
  f.piers.beams = segments.map(([a, c], i) => ({ id: `beam-${i + 1}`, from: tidyPoint(a), to: tidyPoint(c) }));
}

/**
 * The footprint edge a beam runs along as a PERIMETER beam: parallel to it (within 2 degrees), overlapping it, with
 * its centerline inside the edge by no more than its width (laid out: half its width, its outer face on the edge).
 * null for an interior beam or girder.
 */
export function beamEdge(f: FoundationElement, beam: BeamPath): FootprintEdge | null {
  const l = dist(beam.from, beam.to);
  if (l < EPS) return null;
  const dir = { x: (beam.to.x - beam.from.x) / l, z: (beam.to.z - beam.from.z) / l };
  const mid = { x: (beam.from.x + beam.to.x) / 2, z: (beam.from.z + beam.to.z) / 2 };
  let best: FootprintEdge | null = null, bestGap = Infinity;
  for (const e of footprintEdges(f)) {
    if (Math.abs(dir.x * e.dir.z - dir.z * e.dir.x) > 0.035) continue;
    const t = (p: PlanPoint) => (p.x - e.start.x) * e.dir.x + (p.z - e.start.z) * e.dir.z;
    const t0 = Math.min(t(beam.from), t(beam.to)), t1 = Math.max(t(beam.from), t(beam.to));
    if (t1 <= 1e-6 || t0 >= e.length - 1e-6) continue;
    const inside = -((mid.x - e.start.x) * e.outward.x + (mid.z - e.start.z) * e.outward.z); // centerline's distance in from the edge
    if (inside < -1e-6 || inside > f.piers.beamWidth + 1e-6) continue;
    if (inside < bestGap) { bestGap = inside; best = e; }
  }
  return best;
}

// ---------- moving a foundation, and reshaping its footprint ----------

/** The walls that stand on a foundation (on one of its edges, or only that edge). */
export const supportedWalls = (doc: BuildingDocument, foundationId: Id, edgeId?: Id): WallElement[] =>
  doc.elements.filter((e): e is WallElement => e.kind === "wall" && e.support?.foundationId === foundationId && (!edgeId || e.support.edgeId === edgeId));

/** The accesses of a foundation (on one edge, or all). */
export const accessesOf = (doc: BuildingDocument, foundationId: Id, edgeId?: Id): AccessElement[] =>
  doc.elements.filter((e): e is AccessElement => e.kind === "access" && e.foundationId === foundationId && (!edgeId || ("edgeId" in e.host && e.host.edgeId === edgeId)));

const shift = (p: PlanPoint, dx: number, dz: number): PlanPoint => ({ x: tidy(p.x + dx), z: tidy(p.z + dz) });

/**
 * Move a whole foundation across the plan with everything that sits on it: its supported walls (and so what they
 * host), its supports, piers and beams, and its sleeves through the slab. Walls in 'skip' are left alone (the
 * Move Tool moves them itself when they are selected too).
 */
export function moveFoundation(doc: BuildingDocument, f: FoundationElement, dx: number, dz: number, skip: ReadonlySet<Id> = new Set()): void {
  for (const c of f.footprint) { c.x = tidy(c.x + dx); c.z = tidy(c.z + dz); }
  for (const p of f.supports.paths) { p.from = shift(p.from, dx, dz); p.to = shift(p.to, dx, dz); }
  for (const p of f.supports.pads) p.point = shift(p.point, dx, dz);
  for (const p of f.piers.positions) p.point = shift(p.point, dx, dz);
  for (const b of f.piers.beams) { b.from = shift(b.from, dx, dz); b.to = shift(b.to, dx, dz); }
  for (const a of accessesOf(doc, f.id)) if (a.point) a.point = shift(a.point, dx, dz);
  for (const w of supportedWalls(doc, f.id)) {
    if (skip.has(w.id)) continue;
    w.start = shift(w.start, dx, dz);
    w.end = shift(w.end, dx, dz);
  }
}

/**
 * Carry the walls standing on a foundation along after its footprint changed from 'before': a wall end on a
 * corner stays on that corner; any other end keeps its share of the way along its edge and its distance from it.
 */
function followFootprint(doc: BuildingDocument, f: FoundationElement, before: readonly FootprintCorner[]): void {
  const corners = new Map(f.footprint.map((c) => [c.edgeId, c]));
  const oldEdges = new Map(before.map((c, i) => [c.edgeId, edgeGeometry(before, i)]));
  const newEdges = new Map(f.footprint.map((c, i) => [c.edgeId, edgeGeometry(f.footprint, i)]));
  const place = (p: PlanPoint, edgeId: Id): PlanPoint => {
    const at = before.find((c) => dist(c, p) < 1e-4);
    if (at) { const now = corners.get(at.edgeId); if (now) return { x: now.x, z: now.z }; }
    const was = oldEdges.get(edgeId), is = newEdges.get(edgeId);
    if (!was || !is || was.length < EPS) return p;
    const t = ((p.x - was.start.x) * was.dir.x + (p.z - was.start.z) * was.dir.z) / was.length;
    const off = (p.x - was.start.x) * was.outward.x + (p.z - was.start.z) * was.outward.z;
    return tidyPoint({ x: is.start.x + is.dir.x * t * is.length + is.outward.x * off, z: is.start.z + is.dir.z * t * is.length + is.outward.z * off });
  };
  for (const w of supportedWalls(doc, f.id)) {
    w.start = place(w.start, w.support!.edgeId);
    w.end = place(w.end, w.support!.edgeId);
  }
  if (FOUNDATION_TYPES[f.foundationType].has.piers) relayoutPiers(f);
}

/**
 * Move one corner of the footprint to a point: its two edges keep their ids (and so the accesses on them, at their
 * distances from each edge's start), and the walls that stand on those edges follow - their ends move with the
 * corner. Whether the result is buildable (an edge too short for a basement window on it...) is for the rules to say.
 */
export function moveFootprintCorner(doc: BuildingDocument, f: FoundationElement, index: number, point: PlanPoint): void {
  const corner = f.footprint[index];
  if (!corner || !Number.isFinite(point.x) || !Number.isFinite(point.z)) return;
  const before = f.footprint.map((c) => ({ ...c }));
  corner.x = tidy(point.x);
  corner.z = tidy(point.z);
  followFootprint(doc, f, before);
}

/** Set one coordinate of a corner (the pane's X / Z fields). */
export function setFootprintCorner(doc: BuildingDocument, f: FoundationElement, index: number, axis: "x" | "z", value: number): void {
  const corner = f.footprint[index];
  if (corner) moveFootprintCorner(doc, f, index, { x: axis === "x" ? value : corner.x, z: axis === "z" ? value : corner.z });
}

/**
 * Split an edge at a point (projected onto the edge): the first half keeps the edge's id and name, the second half
 * gets a new id. Accesses beyond the split move to the second half at their distances from its start. Returns the
 * new corner's index, or -1 when the point is not strictly inside the edge.
 */
export function insertCorner(doc: BuildingDocument, f: FoundationElement, edgeId: Id, point: PlanPoint): number {
  const index = f.footprint.findIndex((c) => c.edgeId === edgeId);
  if (index < 0) return -1;
  const e = edgeGeometry(f.footprint, index);
  const along = (point.x - e.start.x) * e.dir.x + (point.z - e.start.z) * e.dir.z;
  if (!(along > 1e-6 && along < e.length - 1e-6)) return -1;
  const corner: FootprintCorner = { x: tidy(e.start.x + e.dir.x * along), z: tidy(e.start.z + e.dir.z * along), edgeId: nextEdgeId(f) };
  f.footprint.splice(index + 1, 0, corner);
  for (const a of accessesOf(doc, f.id, edgeId)) {
    if (a.distanceAlongEdge > along) { a.host = { edgeId: corner.edgeId }; a.distanceAlongEdge = tidy(a.distanceAlongEdge - along); }
  }
  return index + 1;
}

/**
 * Remove a corner (a footprint keeps at least 3): the edge before it and the edge it started merge into one that
 * keeps the first one's id. Accesses and walls on the removed edge move to it (accesses at their distance along
 * it, as near as the new line allows); wall ends on the removed corner move onto the merged edge.
 */
export function removeCorner(doc: BuildingDocument, f: FoundationElement, index: number): boolean {
  const n = f.footprint.length;
  if (n <= 3 || index < 0 || index >= n) return false;
  const prev = f.footprint[(index + n - 1) % n], gone = f.footprint[index];
  const oldGone = edgeGeometry(f.footprint, index);
  f.footprint.splice(index, 1);
  const merged = edgeGeometry(f.footprint, f.footprint.indexOf(prev));
  const project = (p: PlanPoint) => (p.x - merged.start.x) * merged.dir.x + (p.z - merged.start.z) * merged.dir.z;
  for (const a of accessesOf(doc, f.id, gone.edgeId)) {
    const c = { x: oldGone.start.x + oldGone.dir.x * a.distanceAlongEdge, z: oldGone.start.z + oldGone.dir.z * a.distanceAlongEdge };
    a.host = { edgeId: prev.edgeId };
    a.distanceAlongEdge = tidy(project(c));
  }
  for (const w of supportedWalls(doc, f.id, gone.edgeId)) w.support = { foundationId: f.id, edgeId: prev.edgeId };
  for (const w of supportedWalls(doc, f.id)) {
    for (const key of ["start", "end"] as const) {
      if (dist(w[key], gone) < 1e-4) { const t = project(w[key]); w[key] = tidyPoint({ x: merged.start.x + merged.dir.x * t, z: merged.start.z + merged.dir.z * t }); }
    }
  }
  if (FOUNDATION_TYPES[f.foundationType].has.piers) relayoutPiers(f);
  return true;
}

// ---------- access and penetrations ----------

/** "Access 3" while unlisted, else its type and number: "Basement Window 3". */
export function accessName(a: Pick<AccessElement, "id" | "type">): string {
  const number = /-(\d+)$/.exec(a.id)?.[1];
  const label = a.type === "unlisted" ? "Access" : ACCESS_TYPES[a.type]?.label ?? "Access";
  return number ? `${label} ${number}` : a.id;
}
const AUTO_ACCESS_NAME = new RegExp(`^(Access|${Object.values(ACCESS_TYPES).map((t) => t.label).join("|")}) \\d+$`);

/** Where an access is cut: on a footprint edge (its foundation wall) with a rectangle, or through the slab at a point. */
export type AccessHost = { edgeId: Id } | { slab: true };
export type AccessCut = { distanceAlongEdge: number; width: number; height: number; sillHeight: number } | { point: PlanPoint; width: number };

/** The access as data, not yet in the document (the Foundation Tool's preview checks it with the rules). */
export function makeAccess(id: Id, foundationId: Id, host: AccessHost, cut: AccessCut): AccessElement {
  const onSlab = "slab" in host;
  const a: AccessElement = {
    id, kind: "access", name: "", foundationId, host: onSlab ? { slab: true } : { edgeId: host.edgeId }, type: "unlisted",
    distanceAlongEdge: "distanceAlongEdge" in cut ? tidy(cut.distanceAlongEdge) : 0,
    point: "point" in cut ? tidyPoint(cut.point) : null,
    width: tidy(cut.width),
    height: "height" in cut ? tidy(cut.height) : 0,
    sillHeight: "sillHeight" in cut ? tidy(cut.sillHeight) : 0,
  };
  a.name = accessName(a);
  return a;
}

/**
 * Cut an access into a foundation: into the foundation wall on an edge ({ edgeId } with its center's distance
 * from the edge's start, width, height and sill above the bottom of the wall), or through the slab ({ slab: true }
 * with a plan point and a width). It starts unlisted - just the cut - named "Access N".
 */
export function newAccess(doc: BuildingDocument, foundationId: Id, host: AccessHost, cut: AccessCut): AccessElement {
  const a = makeAccess(nextId(doc, "access"), foundationId, host, cut);
  doc.elements.push(a);
  return a;
}

/** The foundation an access is cut into. */
export function accessFoundation(doc: BuildingDocument, a: AccessElement): FoundationElement | undefined {
  const f = getElement(doc, a.foundationId);
  return f?.kind === "foundation" ? f : undefined;
}

/** The cut in its foundation wall's face: X along the edge's outer face from its start, Y up from the bottom of the wall. null for a slab access. */
export function accessRect(_doc: BuildingDocument, a: AccessElement): { left: number; right: number; bottom: number; top: number } | null {
  if ("slab" in a.host) return null;
  return { left: tidy(a.distanceAlongEdge - a.width / 2), right: tidy(a.distanceAlongEdge + a.width / 2), bottom: tidy(a.sillHeight), top: tidy(a.sillHeight + a.height) };
}

/**
 * Where an access is in plan and height: its center (on the outer face of the edge, or its point on the slab), the
 * edge's direction and outward normal, and the ABSOLUTE elevation of the cut's bottom (a slab access: the slab's underside).
 */
export function accessPlan(doc: BuildingDocument, a: AccessElement): { center: PlanPoint; along: PlanPoint; outward: PlanPoint; bottom: number; edgeId: Id | null } | null {
  const f = accessFoundation(doc, a);
  if (!f) return null;
  const levels = foundationLevels(doc, f);
  if ("slab" in a.host) {
    if (!a.point) return null;
    return { center: { ...a.point }, along: { x: 1, z: 0 }, outward: { x: 0, z: 0 }, bottom: levels.slabBottom ?? levels.top, edgeId: null };
  }
  const e = footprintEdge(f, a.host.edgeId);
  if (!e) return null;
  return {
    center: { x: e.start.x + e.dir.x * a.distanceAlongEdge, z: e.start.z + e.dir.z * a.distanceAlongEdge },
    along: e.dir, outward: e.outward, bottom: tidy((levels.wallBottom ?? levels.top) + a.sillHeight), edgeId: e.id,
  };
}

/** Height of the foundation wall (top of footing to top of wall); 0 for a type without walls. */
export const foundationWallHeight = (f: FoundationElement): number =>
  (FOUNDATION_TYPES[f.foundationType]?.has.wall ? tidy(f.wall.topElevation - f.wall.bottomElevation) : 0);

/**
 * Whether an access of this type may be cut where it is: a door or window only in a foundation wall, never the
 * slab; a sleeve through the slab only where there is one; nothing in the walls of a foundation that has none.
 * Null = fine. (accessKindProblem adds what the type needs of the foundation: a crawlspace, a basement.)
 */
export function accessHostProblem(f: FoundationElement | undefined, a: Pick<AccessElement, "host" | "type"> & { name?: string }, label = a.name?.trim() || "This access"): string | null {
  const def = ACCESS_TYPES[a.type];
  if (!def || !f) return null;
  const onSlab = "slab" in a.host;
  const what = a.type === "unlisted" ? label : `A ${def.label.toLowerCase()}`;
  if (onSlab && !def.onSlab) return `${what} can only be cut into a foundation wall, not through the slab.`;
  if (onSlab && !FOUNDATION_TYPES[f.foundationType].has.slab) return `${displayNameOf(f)} has no slab to cut through.`;
  if (!onSlab && !def.onWall) return `${what} can only go through the slab.`;
  if (!onSlab && !FOUNDATION_TYPES[f.foundationType].has.wall) return `${displayNameOf(f)} has no foundation walls (${FOUNDATION_TYPES[f.foundationType].label}): only a utility sleeve through the slab can be cut.`;
  return null;
}

/** Whether the foundation is of a kind the access's type belongs to: a crawlspace access needs a crawlspace, a basement window or door a basement. */
export function accessKindProblem(f: FoundationElement | undefined, a: Pick<AccessElement, "type">): string | null {
  if (!f) return null;
  if (a.type === "crawlspace-access" && f.foundationType !== "crawlspace") return `${displayNameOf(f)} has no crawlspace (it is ${FOUNDATION_TYPES[f.foundationType].label}).`;
  if ((a.type === "basement-window" || a.type === "basement-door") && f.foundationType !== "basement") return `${displayNameOf(f)} has no basement (it is ${FOUNDATION_TYPES[f.foundationType].label}).`;
  return null;
}

/** Both: whether a type may be chosen for an access where it is (setAccessType refuses otherwise). */
export const accessPlacementProblem = (f: FoundationElement | undefined, a: Pick<AccessElement, "host" | "type"> & { name?: string }, label = a.name?.trim() || "This access"): string | null =>
  accessHostProblem(f, a, label) ?? accessKindProblem(f, a);
const displayNameOf = (f: FoundationElement) => f.name?.trim() || f.id;

/** The types an access may take where it is cut (for the pane's Type drop-down): "unlisted" always, then what fits its host and foundation. */
export function accessTypesFor(f: FoundationElement | undefined, host: AccessHost): AccessType[] {
  return ACCESS_TYPE_ORDER.filter((type) => type === "unlisted" || (f !== undefined && accessPlacementProblem(f, { host, type }) === null));
}

/**
 * Where a vented crawlspace's foundation vents go: on every edge, evenly spaced no more than vents.spacing apart
 * (so the end ones are within half the spacing of the corners - IRC R408.1 wants one within 3 ft of each corner),
 * centered in the wall's height above grade (or its top part), and left out where they would hit an access.
 * n counts from 0 on each edge: part "vent:<edgeId>:<n>". distance is from the edge's start to the vent's center;
 * sill is the vent's bottom above the bottom of the wall. Empty unless the type is a crawlspace with vents on.
 */
export function ventPositions(doc: BuildingDocument, f: FoundationElement): { edgeId: Id; n: number; distance: number; sill: number; width: number; height: number }[] {
  const v = f.crawlspace.vents;
  if (f.foundationType !== "crawlspace" || !v.enabled || !(v.spacing > 0)) return [];
  const L = foundationLevels(doc, f);
  if (L.wallTop === null || L.wallBottom === null) return [];
  const low = Math.max(L.wallBottom, Math.min(L.grade, L.wallTop - v.height)); // above grade when the wall allows
  const sill = tidy(Math.max(0, (low + L.wallTop) / 2 - v.height / 2 - L.wallBottom));
  const out: { edgeId: Id; n: number; distance: number; sill: number; width: number; height: number }[] = [];
  for (const e of footprintEdges(f)) {
    const clear = f.wall.thickness + v.width / 2;
    if (e.length < 2 * clear) continue;
    const count = Math.max(1, Math.ceil(e.length / v.spacing - 1e-6));
    const cuts = accessesOf(doc, f.id, e.id).map((a) => accessRect(doc, a)!);
    for (let i = 0; i < count; i++) {
      const distance = tidy(Math.min(e.length - clear, Math.max(clear, (e.length * (i + 0.5)) / count)));
      const hits = cuts.some((r) => distance + v.width / 2 > r.left && distance - v.width / 2 < r.right && sill + v.height > r.bottom && sill < r.top);
      if (!hits) out.push({ edgeId: e.id, n: i, distance, sill, width: v.width, height: v.height });
    }
  }
  return out;
}

/**
 * Give an access its type. It keeps its place and size (the cut), and gets the type's own options with U.S.
 * defaults the first time (options it had as another type stay, so changing back brings them back):
 *  - crawlspace access: a hinged treated-wood door; its bottom no lower than the crawlspace ground;
 *  - basement window: a hopper (an egress casement when the cut is 24 in tall or more), vinyl; a galvanized window
 *    well when its bottom is below grade (its depth: 6 in below the window's bottom);
 *  - basement door: its bottom on the basement floor (its top stays), steel; an areaway stair when the floor is
 *    more than 2 ft below grade, else a walkout;
 *  - utility sleeve: a PVC water sleeve as wide as the cut (a round sleeve: a wall cut becomes square).
 * A door or window on the slab is refused: the reason comes back and nothing changes. Returns null when done.
 */
export function setAccessType(doc: BuildingDocument, a: AccessElement, type: AccessType): string | null {
  if (!Object.hasOwn(ACCESS_TYPES, type)) return `Unknown access type "${type}".`;
  if (a.type === type) return null;
  const f = accessFoundation(doc, a);
  const problem = accessPlacementProblem(f, { host: a.host, type });
  if (problem) return problem;
  const autoNamed = !a.name?.trim() || a.name === accessName(a) || AUTO_ACCESS_NAME.test(a.name);
  a.type = type;
  if (autoNamed) a.name = accessName(a);
  const levels = f ? foundationLevels(doc, f) : null;
  const wallBottom = levels?.wallBottom ?? null;
  const onWall = !("slab" in a.host);
  if (type === "crawlspace-access") {
    a.crawlspaceAccess ??= { panel: "hinged-door", material: "treated-wood" };
    if (onWall && levels?.crawlGround != null && wallBottom !== null) {
      const top = a.sillHeight + a.height;
      const low = tidy(levels.crawlGround - wallBottom);
      if (a.sillHeight < low && top - low > 0) { a.sillHeight = low; a.height = tidy(top - low); }
    }
  }
  if (type === "basement-window" && !a.basementWindow) {
    const bottom = wallBottom !== null ? wallBottom + a.sillHeight : 0;
    const below = levels !== null && bottom < levels.grade;
    a.basementWindow = {
      preset: a.height >= 24 * IN ? "egress-casement" : "hopper", frame: "vinyl",
      well: below ? "galvanized-steel" : "none",
      wellDepth: below && levels ? tidy(levels.grade - bottom + 6 * IN) : 36 * IN,
    };
  }
  if (type === "basement-door") {
    if (onWall && levels?.basementFloor != null && wallBottom !== null) {
      const top = a.sillHeight + a.height;
      const sill = Math.max(0, tidy(levels.basementFloor - wallBottom));
      if (top - sill > 0) { a.sillHeight = sill; a.height = tidy(top - sill); }
    }
    a.basementDoor ??= { style: levels && levels.basementFloor !== null && levels.grade - levels.basementFloor > 2 * FT ? "areaway-stair" : "walkout-slab", material: "steel" };
  }
  if (type === "utility-sleeve") {
    const diameter = tidy(onWall ? Math.min(a.width, a.height > 0 ? a.height : a.width) : a.width);
    a.utilitySleeve ??= { purpose: "water", material: "pvc", diameter };
    setSleeveDiameter(a, a.utilitySleeve.diameter);
  }
  return null;
}

/** A sleeve's diameter is its cut: width (and height, in a wall) follow it, centered where the cut was. */
export function setSleeveDiameter(a: AccessElement, diameter: number): void {
  if (!(diameter > 0) || !a.utilitySleeve) return;
  a.utilitySleeve.diameter = tidy(diameter);
  if (!("slab" in a.host)) {
    const middle = a.sillHeight + a.height / 2;
    a.height = tidy(diameter);
    a.sillHeight = tidy(Math.max(0, middle - diameter / 2));
  }
  a.width = tidy(diameter);
}

/** The sleeve size for a service (PURPOSE -> the usual diameter), for the pane's Purpose field. */
export function setSleevePurpose(a: AccessElement, purpose: Spec<"utilitySleeve">["purpose"]): void {
  if (!a.utilitySleeve || !Object.hasOwn(SLEEVE_PURPOSE_LABELS, purpose)) return;
  a.utilitySleeve.purpose = purpose;
  setSleeveDiameter(a, SLEEVE_DIAMETERS[purpose]);
}

export * from "./foundationWalls";
