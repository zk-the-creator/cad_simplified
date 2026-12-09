// The wall catalog: wall types and their presets, framing presets, stud spacings, claddings, what a face
// can adjoin, how a wall connects, and the built-in material library. Everything here is data; the
// Property Inspector builds its controls from it. (Assembly presets and their layers: assemblies.ts.)
import type {
  BuildingDocument, Cladding, FaceBoundary, FinishRegion, Material, WallConnections, WallElement, WallFace,
  WallFaceRole, WallFraming, WallType, WetArea,
} from "./types";
import { ALIGNMENT_LABELS, ASSEMBLIES, CORE_TYPES, DEFAULT_ASSEMBLY, STUD_SIZES, layersThickness, syncWallThickness } from "./assemblies";

export { CORE_TYPES, STUD_SIZES };

const IN = 0.0254; // meters per inch

// ---------- built-in materials ----------

/** Materials every document has, so walls can be finished without setting anything up. (A paint color is a face's color.) */
export const LIBRARY_MATERIALS: Material[] = [
  { id: "lib-drywall", name: "Painted drywall", color: "#efebe3", pattern: "smooth" },
  { id: "lib-plaster", name: "Plaster", color: "#e9e2d4", pattern: "stucco" },
  { id: "lib-sheathing", name: "OSB sheathing", color: "#c9a46b", pattern: "wood" },
  { id: "lib-concrete", name: "Poured concrete", color: "#a9a8a2", pattern: "concrete" },
  { id: "lib-block", name: "Concrete block", color: "#b5b2aa", pattern: "block" },
  { id: "lib-wood", name: "Wood boards", color: "#b98a5a", pattern: "wood" },
  { id: "lib-tile", name: "Ceramic tile", color: "#e6eaec", pattern: "tile" },
  { id: "lib-beadboard", name: "Beadboard paneling", color: "#f1efe9", pattern: "beadboard" },
  { id: "lib-wood-paneling", name: "Wood paneling", color: "#9c6b43", pattern: "wood" },
];

/** Add any missing library materials to a document (new documents, and files from before a material existed). */
export function ensureLibrary(doc: BuildingDocument): void {
  for (const m of LIBRARY_MATERIALS) if (!doc.materials.some((x) => x.id === m.id)) doc.materials.push({ ...m });
}

// ---------- claddings ----------

export const CLADDINGS: Record<Cladding, { label: string; pattern: Material["pattern"]; color: string }> = {
  "none": { label: "None", pattern: "smooth", color: "#efebe3" },
  "lap-siding": { label: "Lap siding", pattern: "lap-siding", color: "#dfe2de" },
  "board-and-batten": { label: "Board and batten", pattern: "board-and-batten", color: "#d9dccf" },
  "brick-veneer": { label: "Brick veneer", pattern: "brick", color: "#a65a3f" },
  "stucco": { label: "Stucco", pattern: "stucco", color: "#e4dccb" },
};

/**
 * The way a face's pattern runs by default, in degrees (0 points up, 90 to the right, 180 down): boards
 * of board-and-batten run up; siding courses, brick courses and everything else run across.
 */
export const defaultTextureAngle = (cladding?: Cladding): number => (cladding === "board-and-batten" ? 0 : 90);

// ---------- framing ----------

/** U.S. stud spacings, center to center ("o.c." = on center). */
export const STUD_SPACINGS: { value: number; label: string }[] = [
  { value: 12 * IN, label: "12 in o.c." },
  { value: 16 * IN, label: "16 in o.c." },
  { value: 19.2 * IN, label: "19.2 in o.c." },
  { value: 24 * IN, label: "24 in o.c." },
];

/** The U.S. spacing nearest to any spacing (files from before the list was U.S. only may hold 300, 400 or 600 mm). */
export const nearestStudSpacing = (spacing: number): number =>
  STUD_SPACINGS.reduce((best, s) => (Math.abs(s.value - spacing) < Math.abs(best - spacing) ? s.value : best), STUD_SPACINGS[1].value);

export const HEADERS = ["none", "flat 2x4", "2x6 doubled", "2x8 doubled", "2x10 doubled", "2x12 doubled", "LVL"];
/** How tall each header stands above the rough opening (meters). */
export const HEADER_DEPTHS: Record<string, number> = {
  "none": 0, "flat 2x4": 1.5 * IN, "2x6 doubled": 5.5 * IN, "2x8 doubled": 7.25 * IN, "2x10 doubled": 9.25 * IN, "2x12 doubled": 11.25 * IN, "LVL": 9.25 * IN,
};
export const BLOCKING_LABELS: Record<WallFraming["blocking"], string> = { "none": "None", "mid-height": "Mid-height row", "fire": "Fire blocking" };
export const CORNER_BACKING_LABELS: Record<WallFraming["cornerBacking"], string> = {
  "none": "None", "three-stud": "Three-stud corner", "california": "California corner", "ladder": "Ladder blocking", "clips": "Drywall clips",
};

/** Choosing "bearing" or "non-bearing" applies one of these. */
export const FRAMING_PRESETS: Record<"bearing" | "nonBearing", WallFraming> = {
  bearing: {
    core: "wood-stud", bearing: true, studSize: "2x6", spacing: 16 * IN, bottomPlates: 1, topPlates: 2,
    blocking: "fire", cornerBacking: "three-stud",
    opening: { header: "2x10 doubled", kingStuds: 1, jackStuds: 2, roughSill: "double" },
  },
  nonBearing: {
    core: "wood-stud", bearing: false, studSize: "2x4", spacing: 24 * IN, bottomPlates: 1, topPlates: 1,
    blocking: "none", cornerBacking: "clips",
    opening: { header: "flat 2x4", kingStuds: 1, jackStuds: 1, roughSill: "single" },
  },
};

// ---------- boundaries and exposure ----------

/** What a face of a wall can adjoin. `moisture` is a typical moisture exposure for it, in percent - a starting point the user can change. */
export const ADJOINING: Record<string, { label: string; moisture: number }> = {
  "conditioned-room": { label: "Conditioned Room", moisture: 0 },
  "unconditioned-room": { label: "Unconditioned Room", moisture: 10 },
  "garage": { label: "Garage (Unconditioned)", moisture: 15 },
  "outdoors": { label: "Outdoors", moisture: 50 },
  "covered-porch": { label: "Covered Porch", moisture: 30 },
  "soil": { label: "Soil / Below Grade", moisture: 80 },
  "crawl-space": { label: "Crawl Space", moisture: 60 },
  "attic": { label: "Attic", moisture: 15 },
  "wet-area": { label: "Wet Area (Shower or Tub Surround)", moisture: 90 },
  "adjacent-unit": { label: "Adjacent Dwelling Unit", moisture: 0 },
};

const boundary = (adjoins: string, moistureExposure: number): FaceBoundary => ({ adjoins: [adjoins], moistureExposure, wetArea: null });

/** A new wet area for a face: the whole length of the wall, from the floor up to 1.2 m (a tub surround, roughly). */
export function wetAreaDefault(wall: Pick<WallElement, "start" | "end" | "height">): WetArea {
  const length = Math.hypot(wall.end.x - wall.start.x, wall.end.z - wall.start.z);
  return { along: { from: 0, to: Number(length.toFixed(6)) + 0 }, height: { from: 0, to: Math.min(wall.height, 1.2) } };
}

/** What the two faces of a new wall of this type adjoin. */
export function defaultBoundaries(type: WallType): WallElement["boundaries"] {
  const interior = boundary("conditioned-room", 0);
  if (type === "exterior") return { interior, exterior: boundary("outdoors", 50) };
  if (type === "foundation") return { interior, exterior: boundary("soil", 80) };
  return { interior, exterior: boundary("conditioned-room", 0) };
}

// ---------- connections and ends ----------

export const CORNER_LABELS: Record<WallConnections["corner"], string> = {
  "miter": "Mitered",
  "butt-through": "Butt Joint, This Wall Runs Through",
  "butt-against": "Butt Joint, This Wall Stops Against the Other",
};
export const T_JUNCTION_LABELS: Record<WallConnections["tJunction"], string> = {
  "butt": "Butt Against the Other Wall",
  "framed-intersection": "Framed Intersection (Partition Post)",
  "ladder-blocking": "Ladder Blocking",
};
export const FREE_END_LABELS: Record<WallConnections["freeEnd"], string> = {
  "drywall-wrap": "Drywall Wrap",
  "corner-bead": "Corner Bead",
  "end-cap-trim": "End Cap Trim",
  "exposed-core": "Exposed Core",
};
export const MEETS_FLOOR_LABELS: Record<WallConnections["meetsFloor"], string> = {
  "subfloor": "Subfloor",
  "slab": "Concrete Slab",
  "foundation": "Foundation Wall",
  "footing": "Footing",
};
export const MEETS_ABOVE_LABELS: Record<WallConnections["meetsAbove"], string> = {
  "ceiling": "Ceiling",
  "floor-framing": "Floor Framing Above",
  "roof": "Roof",
  "open": "Open (Nothing Above)",
};

/** How a new wall of this type is joined and finished at its ends, bottom and top. */
export function defaultConnections(type: WallType): WallConnections {
  const base: WallConnections = { corner: "miter", tJunction: "butt", freeEnd: "drywall-wrap", meetsFloor: "subfloor", meetsAbove: "ceiling" };
  if (type === "foundation") return { ...base, freeEnd: "exposed-core", meetsFloor: "footing", meetsAbove: "floor-framing" };
  if (type === "short") return { ...base, freeEnd: "end-cap-trim", meetsAbove: "open" };
  return base;
}

// ---------- wall types ----------

const face = (materialId: string, extra: Partial<WallFace> = {}): WallFace =>
  ({ materialId, color: null, textureScale: 1, textureAngle: defaultTextureAngle(extra.cladding), regions: [], ...extra });

export interface WallTypeDef {
  label: string;
  /** A short note on what the type is. */
  description: string;
  /** The thickness of the type's default assembly. */
  thickness: number;
  /** A fixed height; undefined = the story's New Wall Height. */
  height?: number;
  framing: () => WallFraming;
  faces: () => WallElement["faces"];
}

const defaultThickness = (type: WallType) => layersThickness(ASSEMBLIES[DEFAULT_ASSEMBLY[type]].layers);

export const WALL_TYPES: Record<WallType, WallTypeDef> = {
  interior: {
    label: "Interior Partition",
    description: "2x4 studs, drywall on both sides; divides rooms.",
    thickness: defaultThickness("interior"),
    framing: () => structuredClone(FRAMING_PRESETS.nonBearing),
    faces: () => ({ interior: face("lib-drywall"), exterior: face("lib-drywall", { cladding: "none" }) }),
  },
  exterior: {
    label: "Exterior Wall",
    description: "2x6 studs, sheathing and siding outside, drywall inside.",
    thickness: defaultThickness("exterior"),
    framing: () => structuredClone(FRAMING_PRESETS.bearing),
    faces: () => ({ interior: face("lib-drywall"), exterior: face("lib-sheathing", { cladding: "lap-siding" }) }),
  },
  foundation: {
    label: "Foundation Wall",
    description: "Poured concrete, bearing; below grade.",
    thickness: defaultThickness("foundation"),
    framing: () => ({ ...structuredClone(FRAMING_PRESETS.bearing), core: "poured-concrete" }),
    faces: () => ({ interior: face("lib-concrete"), exterior: face("lib-concrete", { cladding: "none" }) }),
  },
  short: {
    label: "Short Wall (Pony Wall)",
    description: "A half wall, 42 in tall with a cap.",
    thickness: defaultThickness("short"),
    height: 42 * IN,
    framing: () => structuredClone(FRAMING_PRESETS.nonBearing),
    faces: () => ({ interior: face("lib-drywall"), exterior: face("lib-drywall", { cladding: "none" }) }),
  },
};

export const DEFAULT_WALL_TYPE: WallType = "interior";

/** The assembly part of a new wall of this type. */
export function wallTypeDefaults(type: WallType): Pick<WallElement,
  "wallType" | "assemblyId" | "framing" | "exteriorSide" | "faces" | "thickness" | "baseOffset" | "alignment" | "boundaries" | "connections"> {
  const def = WALL_TYPES[type];
  return {
    wallType: type, assemblyId: DEFAULT_ASSEMBLY[type], framing: def.framing(), exteriorSide: "left", faces: def.faces(), thickness: def.thickness,
    baseOffset: 0, alignment: "centerline", boundaries: defaultBoundaries(type), connections: defaultConnections(type),
  };
}

/**
 * Change a wall's type: it takes the type's default assembly, framing, faces, boundaries and connections
 * (and, for a short wall, its height; leaving the short type gives the wall its story's height back).
 * The faces' sides, the wall's alignment and its base offset are kept.
 */
export function applyWallType(wall: WallElement, type: WallType, storyHeight: number): void {
  const def = WALL_TYPES[type];
  const wasShort = wall.wallType === "short";
  wall.wallType = type;
  wall.assemblyId = DEFAULT_ASSEMBLY[type];
  wall.framing = def.framing();
  wall.faces = def.faces();
  wall.boundaries = defaultBoundaries(type);
  wall.connections = defaultConnections(type);
  syncWallThickness(wall);
  if (def.height !== undefined) wall.height = def.height;
  else if (wasShort) wall.height = storyHeight;
}

/** Choosing bearing / non-bearing applies the matching framing preset, keeping the wall's core and its stud size (which the assembly sets). */
export function applyBearing(wall: WallElement, bearing: boolean): void {
  const { core, studSize } = wall.framing;
  wall.framing = structuredClone(bearing ? FRAMING_PRESETS.bearing : FRAMING_PRESETS.nonBearing);
  wall.framing.core = core;
  // An assembly is built around its studs: a 2x6 plumbing wall stays 2x6 when it becomes non-bearing.
  if (ASSEMBLIES[wall.assemblyId]?.studSize) wall.framing.studSize = studSize;
  syncWallThickness(wall);
}

/** Swap Orientation: the interior and exterior faces change sides. */
export function swapOrientation(wall: WallElement): void {
  wall.exteriorSide = wall.exteriorSide === "left" ? "right" : "left";
}

// ---------- finish regions ----------

/**
 * Add a band with its own finish to a face (e.g. tile below 4 ft, paint above). Its id is unique within the wall.
 * Without props: ceramic tile from the bottom of the wall up to 48 in.
 */
export function addFinishRegion(wall: WallElement, role: WallFaceRole, props: Partial<Omit<FinishRegion, "id">> = {}): FinishRegion {
  const used = [...wall.faces.interior.regions, ...wall.faces.exterior.regions].map((r) => Number(/^region-(\d+)$/.exec(r.id)?.[1] ?? 0));
  const number = Math.max(0, ...used) + 1;
  const to = Math.min(48 * IN, wall.height);
  const region: FinishRegion = { id: `region-${number}`, name: `Region ${number}`, from: 0, to, materialId: "lib-tile", color: null, ...props };
  wall.faces[role].regions.push(region);
  return region;
}

export function removeFinishRegion(wall: WallElement, role: WallFaceRole, regionId: string): void {
  wall.faces[role].regions = wall.faces[role].regions.filter((r) => r.id !== regionId);
}

// ---------- loading: older files, and the file check ----------

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const HEX = /^#[0-9a-f]{6}$/i;

/**
 * Fill in whatever a wall from an older file lacks, so every wall in memory is complete:
 * a wall from before wall types becomes an Interior Partition; one from before assemblies gets its
 * type's default assembly, boundaries, connections, a base offset of 0 and centerline alignment; the
 * old "horizontal / vertical" texture direction becomes an angle; finish regions get ids; a metric
 * stud spacing becomes the nearest U.S. one. Thickness is always recomputed from the layers.
 * (Values that are present but wrong are left alone for the file check to report.)
 */
export function completeWall(wall: Partial<WallElement> & { kind: "wall" }): void {
  const known = wall.wallType !== undefined && Object.hasOwn(WALL_TYPES, wall.wallType);
  const type = known ? wall.wallType! : DEFAULT_WALL_TYPE;
  const defaults = wallTypeDefaults(type);
  wall.wallType ??= defaults.wallType;
  wall.framing ??= defaults.framing;
  wall.exteriorSide ??= defaults.exteriorSide;
  wall.faces ??= defaults.faces;
  wall.baseOffset ??= 0;
  wall.alignment ??= "centerline";
  wall.boundaries ??= defaults.boundaries;
  // Faces from before wet areas have none.
  for (const role of ["interior", "exterior"] as const) {
    const fb = isObj(wall.boundaries) ? wall.boundaries[role] : undefined;
    if (isObj(fb)) (fb as FaceBoundary).wetArea ??= null;
  }
  wall.connections ??= defaults.connections;
  wall.support ??= null; // version 5: the foundation edge that carries the wall
  if (wall.assemblyId === undefined || wall.assemblyId === null) {
    // Version 1 had no presets: pick the type's default, or for a framed wall the one built with its studs.
    const studSize = isObj(wall.framing) ? wall.framing.studSize : undefined;
    const match = Object.entries(ASSEMBLIES).find(([, def]) => def.wallType === type && def.studSize !== undefined && def.studSize === studSize);
    wall.assemblyId = ASSEMBLIES[DEFAULT_ASSEMBLY[type]].studSize === studSize || !match ? DEFAULT_ASSEMBLY[type] : match[0];
  }
  if (isObj(wall.framing) && typeof wall.framing.spacing === "number" && Number.isFinite(wall.framing.spacing)
    && !STUD_SPACINGS.some((s) => Math.abs(s.value - (wall.framing!.spacing as number)) < 1e-6)) {
    wall.framing.spacing = nearestStudSpacing(wall.framing.spacing);
  }
  if (isObj(wall.faces)) {
    if (isObj(wall.faces.exterior)) wall.faces.exterior.cladding ??= "none";
    let regionNumber = 0;
    const faces = [wall.faces.interior, wall.faces.exterior].filter(isObj) as unknown as (WallFace & { textureDirection?: string })[];
    const regionIds = new Set(faces.flatMap((f) => (Array.isArray(f.regions) ? f.regions : [])).map((r) => (isObj(r) ? r.id : undefined)).filter((id) => typeof id === "string"));
    for (const f of faces) {
      if (f.textureAngle === undefined) f.textureAngle = f.textureDirection === "vertical" ? 0 : f.textureDirection === "horizontal" ? 90 : defaultTextureAngle(f.cladding);
      delete f.textureDirection;
      if (!Array.isArray(f.regions)) continue;
      for (const r of f.regions) {
        if (!isObj(r) || typeof r.id === "string") continue;
        do regionNumber++; while (regionIds.has(`region-${regionNumber}`));
        r.id = `region-${regionNumber}`;
        regionIds.add(r.id as string);
      }
    }
  }
  // Derived, whatever the file says - but only once the parts it is derived from are sound.
  if (isObj(wall.framing) && Object.hasOwn(ASSEMBLIES, wall.assemblyId as string)) syncWallThickness(wall as WallElement);
}

const isPercent = (v: unknown) => typeof v === "number" && v >= 0 && v <= 100;

/** A wet area is null or two ranges of meters, each running forward from 0 or more. */
function wetAreaOk(v: unknown): boolean {
  if (v === null) return true;
  if (!isObj(v)) return false;
  const range = (r: unknown) => isObj(r) && typeof r.from === "number" && typeof r.to === "number" && Number.isFinite(r.from) && Number.isFinite(r.to) && r.from >= 0 && r.to >= r.from;
  return range(v.along) && range(v.height);
}

/** Problems with a wall's assembly, faces, boundaries and connections, for the file check. */
export function checkWallAssembly(wall: Record<string, unknown>, materialIds: Set<string>): string[] {
  const problems: string[] = [];
  if (!Object.hasOwn(WALL_TYPES, wall.wallType as string)) problems.push(`wallType must be one of ${Object.keys(WALL_TYPES).join(", ")}`);
  if (typeof wall.assemblyId !== "string" || !Object.hasOwn(ASSEMBLIES, wall.assemblyId)) problems.push("assemblyId is not a known assembly");
  if (wall.exteriorSide !== "left" && wall.exteriorSide !== "right") problems.push('exteriorSide must be "left" or "right"');
  if (!Object.hasOwn(ALIGNMENT_LABELS, wall.alignment as string)) problems.push(`alignment must be one of ${Object.keys(ALIGNMENT_LABELS).join(", ")}`);
  const f = wall.framing;
  if (!isObj(f)) problems.push("framing is missing");
  else {
    if (!Object.hasOwn(CORE_TYPES, f.core as string)) problems.push("framing.core is not a known core type");
    if (typeof f.bearing !== "boolean") problems.push("framing.bearing must be true or false");
    if (!Object.hasOwn(STUD_SIZES, f.studSize as string)) problems.push("framing.studSize is not a known stud size");
    if (!STUD_SPACINGS.some((sp) => Math.abs(sp.value - (f.spacing as number)) < 1e-6)) problems.push(`framing.spacing must be one of the stud spacings (${STUD_SPACINGS.map((sp) => sp.label).join(", ")})`);
    for (const k of ["bottomPlates", "topPlates"]) if (f[k] !== 1 && f[k] !== 2) problems.push(`framing.${k} must be 1 or 2`);
    if (!Object.hasOwn(BLOCKING_LABELS, f.blocking as string)) problems.push("framing.blocking is not known");
    if (!Object.hasOwn(CORNER_BACKING_LABELS, f.cornerBacking as string)) problems.push("framing.cornerBacking is not known");
    const o = f.opening;
    if (!isObj(o) || !HEADERS.includes(o.header as string) || ![1, 2].includes(o.kingStuds as number) || ![1, 2].includes(o.jackStuds as number) || !["single", "double"].includes(o.roughSill as string))
      problems.push("framing.opening is not valid");
  }
  const faces = wall.faces;
  if (!isObj(faces)) problems.push("faces are missing");
  else for (const role of ["interior", "exterior"]) {
    const fc = faces[role];
    if (!isObj(fc)) { problems.push(`faces.${role} is missing`); continue; }
    if (!materialIds.has(fc.materialId as string)) problems.push(`faces.${role}.materialId names a material that does not exist`);
    if (fc.color !== null && !(typeof fc.color === "string" && HEX.test(fc.color))) problems.push(`faces.${role}.color must be #rrggbb or null`);
    if (!(typeof fc.textureScale === "number" && fc.textureScale > 0 && fc.textureScale <= 100)) problems.push(`faces.${role}.textureScale must be a positive number`);
    if (!(typeof fc.textureAngle === "number" && Number.isFinite(fc.textureAngle) && Math.abs(fc.textureAngle) <= 360)) problems.push(`faces.${role}.textureAngle must be a number of degrees (0 points up, 90 right, 180 down)`);
    const regionOk = (r: unknown) => isObj(r) && typeof r.id === "string" && r.id.length > 0 && typeof r.name === "string"
      && typeof r.from === "number" && Number.isFinite(r.from) && typeof r.to === "number" && Number.isFinite(r.to)
      && materialIds.has(r.materialId as string) && (r.color === null || r.color === undefined || (typeof r.color === "string" && HEX.test(r.color)));
    if (!Array.isArray(fc.regions) || !fc.regions.every(regionOk))
      problems.push(`faces.${role}.regions must be a list of { id, name, from, to, materialId, color }`);
    if (role === "interior" && fc.cladding !== undefined && fc.cladding !== "none") problems.push("only the exterior face can have a cladding");
    if (fc.cladding !== undefined && !Object.hasOwn(CLADDINGS, fc.cladding as string)) problems.push(`faces.${role}.cladding is not known`);
  }
  if (isObj(faces)) {
    const ids = ["interior", "exterior"].flatMap((role) => (isObj(faces[role]) && Array.isArray((faces[role] as any).regions) ? (faces[role] as any).regions : [])).map((r: any) => r?.id);
    if (new Set(ids).size !== ids.length) problems.push("two finish regions share an id");
  }
  const b = wall.boundaries;
  if (!isObj(b)) problems.push("boundaries are missing");
  else for (const role of ["interior", "exterior"]) {
    const fb = b[role];
    if (!isObj(fb) || !Array.isArray(fb.adjoins) || !fb.adjoins.every((k) => typeof k === "string" && Object.hasOwn(ADJOINING, k)))
      problems.push(`boundaries.${role}.adjoins must be a list of ${Object.keys(ADJOINING).join(", ")}`);
    else if (!isPercent(fb.moistureExposure)) problems.push(`boundaries.${role}.moistureExposure must be a percentage, 0 to 100`);
    else if (!wetAreaOk(fb.wetArea)) problems.push(`boundaries.${role}.wetArea must be null or { along: { from, to }, height: { from, to } } in meters, each from 0 up`);
  }
  const c = wall.connections;
  const connectionLabels: Record<string, Record<string, string>> = {
    corner: CORNER_LABELS, tJunction: T_JUNCTION_LABELS, freeEnd: FREE_END_LABELS, meetsFloor: MEETS_FLOOR_LABELS, meetsAbove: MEETS_ABOVE_LABELS,
  };
  if (!isObj(c)) problems.push("connections are missing");
  else for (const [key, labels] of Object.entries(connectionLabels)) {
    if (!Object.hasOwn(labels, c[key] as string)) problems.push(`connections.${key} must be one of ${Object.keys(labels).join(", ")}`);
  }
  return problems;
}
