// The Building Document: a plain-data description of the structure.
// Everything is in METERS; plan coordinates are X/Z (ground plane), Y is up.
// The document holds no meshes - the geometry functions in src/geometry turn its elements into meshes.

export type Id = string;

/** A point on the ground plane (plan view). */
export interface PlanPoint { x: number; z: number }
/** A point in 3D space. */
export interface Point3 { x: number; y: number; z: number }

/** Story 1 is the ground floor, Story 2 the floor above, Story 0 the first basement level. */
export interface Story {
  id: Id;
  /** Position in the stack of stories: 1 = ground floor, 0 = first basement level. */
  level: number;
  name: string;
  /**
   * Height of the story's drawing plane above the project origin. Never edited directly: stories
   * are stacked, so it follows from the heights of the stories beneath (see restackStories).
   */
  baseElevation: number;
  /** "New Wall Height": the height of this story, and of every wall on it (short walls keep their own). */
  defaultWallHeight: number;
}

/** A reusable appearance assigned to objects. */
export interface Material {
  id: Id;
  name: string;
  /** Display color as #rrggbb. */
  color: string;
  /** The surface pattern drawn with it (default: smooth). */
  pattern?: SurfacePattern;
}

export type SurfacePattern = "smooth" | "concrete" | "block" | "wood" | "lap-siding" | "board-and-batten" | "brick" | "stucco" | "tile" | "beadboard";

/** The service systems. A system is a second way of grouping, independent of stories. */
export type SystemType = "electrical" | "plumbing";

/** What every placed element has. */
export interface ElementBase {
  id: Id;
  /** The name shown to the user, which they can change. The id never changes. */
  name?: string;
}

/** Floor: a slab with top, bottom and side faces. (Foundations are FoundationElement.) */
export interface SlabElement extends ElementBase {
  kind: "floor";
  storyId: Id;
  footprint: PlanPoint[];
  thickness: number;
  materialId: Id;
}

/**
 * A wall: a wall assembly along a drawn line (the line is the wall's centerline), with two independently
 * editable faces. The assembly (type, framing) describes how the wall is built; each face describes what
 * someone sees from that side. Doors, windows and fixtures attach to the wall by its id.
 */
export interface WallElement extends ElementBase {
  kind: "wall";
  storyId: Id;
  start: PlanPoint;
  end: PlanPoint;
  height: number;
  thickness: number;
  /** The core: what shows on the top and the ends of the wall. */
  materialId: Id;
  /** Derived, never edited: true = hot (the wall hosts an electrical fixture, so wiring runs in it), false = cold. See syncHotWet in fixtures.ts. */
  hot: boolean;
  /** Derived, never edited: true = wet (the wall hosts a plumbing fixture, so pipes run in it), false = dry. */
  wet: boolean;
  /**
   * Derived, never edited: the sum of the assembly's layers (see wallLayers in assemblies.ts). It is kept
   * in the document so a saved file explains itself, and is recomputed whenever the document changes.
   */
  // (the `thickness` field above)
  /** Height of the wall's bottom above its story's base (0 = standing on the story's floor). */
  baseOffset: number;
  /** What the drawn line (start - end) stands for; the wall's body is placed across it accordingly. */
  alignment: WallAlignment;
  wallType: WallType;
  /** The assembly preset: a named, ordered build-up of layers (ASSEMBLIES in assemblies.ts). */
  assemblyId: Id;
  /** What each face adjoins, and how much moisture it sees. */
  boundaries: { interior: FaceBoundary; exterior: FaceBoundary };
  /** How the wall's ends, bottom and top are finished and joined. Recorded; corner geometry is still the generated fill. */
  connections: WallConnections;
  framing: WallFraming;
  /**
   * Which physical side the exterior face is on, looking along the wall from start to end (seen from
   * above). "Swap Orientation" flips it: the two faces change sides.
   */
  exteriorSide: "left" | "right";
  faces: { interior: WallFace; exterior: WallFace };
  /**
   * The foundation edge that carries this wall, or null. Set when walls are placed along a foundation's perimeter
   * or a foundation is made from walls: the wall's outer core face stands on that edge (its drawn line is the edge,
   * alignment "core-exterior"), and it follows the edge when the foundation is reshaped. Siding and trim changes
   * leave it alone (they change the finish, not the core).
   */
  support: { foundationId: Id; edgeId: Id } | null;
}

export type WallType = "interior" | "exterior" | "foundation" | "short";

/**
 * What the drawn line represents: the wall's centerline, a face of the core (the studs or concrete), or a
 * finished face. "exterior" / "interior" name the wall's two faces.
 */
export type WallAlignment = "centerline" | "core-exterior" | "core-interior" | "finish-exterior" | "finish-interior";

/** One layer of a wall assembly, listed from the exterior face to the interior face. */
export interface WallLayer {
  name: string;
  /** Meters. Always positive. */
  thickness: number;
  /** What the layer does. The "core" is the structural layer (studs or concrete). */
  role: "finish" | "sheathing" | "membrane" | "core" | "insulation" | "air-gap";
}

/** What one face of a wall adjoins, and its exposure to moisture. */
export interface FaceBoundary {
  /** Everything the face adjoins, in the order added (keys of ADJOINING in wallTypes.ts), e.g. ["conditioned-room"]. */
  adjoins: string[];
  /** Moisture exposure of the face, 0 - 100 (percent). */
  moistureExposure: number;
  /** A band of the face that gets wet (a tub or shower surround), or null for none. Recorded now; moisture details come with foundations. */
  wetArea: WetArea | null;
}

/** A band of a face: along the wall from its start, and up from the wall's bottom (meters). */
export interface WetArea {
  along: { from: number; to: number };
  height: { from: number; to: number };
}

export interface WallConnections {
  /** How this wall behaves where it meets another wall's end at a corner. */
  corner: "miter" | "butt-through" | "butt-against";
  /** How it behaves where its end meets the side of another wall. */
  tJunction: "butt" | "framed-intersection" | "ladder-blocking";
  /** The finish of an end that meets nothing. */
  freeEnd: "drywall-wrap" | "corner-bead" | "end-cap-trim" | "exposed-core";
  /** What the wall stands on. */
  meetsFloor: "subfloor" | "slab" | "foundation" | "footing";
  /** What the top of the wall meets. */
  meetsAbove: "ceiling" | "floor-framing" | "roof" | "open";
}

/** What the wall is built around. */
export type CoreType = "wood-stud" | "steel-stud" | "poured-concrete" | "concrete-block";

/** How a framed wall is built. Only stored for now; framing geometry (the Framing View) comes later. */
export interface WallFraming {
  core: CoreType;
  /** Bearing walls carry loads from above; choosing bearing or non-bearing applies a matching preset. */
  bearing: boolean;
  /** Nominal stud size, e.g. "2x4" (see STUD_SIZES for the actual dimensions). */
  studSize: string;
  /** Distance between stud centers, in meters. */
  spacing: number;
  bottomPlates: number;
  topPlates: number;
  blocking: "none" | "mid-height" | "fire";
  cornerBacking: "none" | "three-stud" | "california" | "ladder" | "clips";
  /** Framing around openings (doors, windows, archways) in this wall. */
  opening: {
    header: string;
    kingStuds: number;
    jackStuds: number;
    roughSill: "single" | "double";
  };
}

/** What someone sees from one side of a wall. */
export interface WallFace {
  materialId: Id;
  /** Color override (#rrggbb); null = the material's own color. */
  color: string | null;
  /** 1 = the pattern at its natural size; 2 = twice as large. */
  textureScale: number;
  /** The way the pattern runs, in degrees clockwise as you look at the face: 0 points up, 90 to the right, 180 down. */
  textureAngle: number;
  /** Bands of the face with a different finish (e.g. tile below 4 ft, paint above). Drawn over the face. */
  regions: FinishRegion[];
  /** Exterior face only: a cladding over the face, such as siding or brick veneer. */
  cladding?: Cladding;
}

export type Cladding = "none" | "lap-siding" | "board-and-batten" | "brick-veneer" | "stucco";

/** A band of a face, measured up from the bottom of the wall, with its own finish. */
export interface FinishRegion {
  id: Id;
  name: string;
  from: number;
  to: number;
  materialId: Id;
  color: string | null;
}

// ---------- foundations ----------
// A foundation is an editable assembly (like a wall's): one footprint with a slab, perimeter walls, footings and
// supports that keep their own sizes and materials. ELEVATIONS are in meters relative to the reference story's
// base (0 = that story's floor level) unless a field says "absolute" (project datum, like Story.baseElevation).

export type FoundationType = "slab-thickened-edge" | "slab-stem-wall" | "crawlspace" | "basement" | "pavement" | "pier-and-beam";

/** A corner of a footprint. The edge from this corner to the next one carries a stable id (and an optional name). */
export interface FootprintCorner {
  x: number;
  z: number;
  /** Id of the edge that STARTS at this corner. Never reused; kept when corners move, new when an edge is split. */
  edgeId: Id;
  /** e.g. "East foundation wall"; default names are worked out from the edge's direction. */
  edgeName?: string;
}

export interface FoundationElement extends ElementBase {
  kind: "foundation";
  /** The reference story: the story whose floor this foundation supports (drawn on the bottom story). */
  storyId: Id;
  foundationType: FoundationType;
  /** Foundation assembly preset (FOUNDATION_ASSEMBLIES); it is filled in from the type, and choosing another resets the sizes below. */
  assemblyId: Id;
  /**
   * The OUTSIDE outline (slab edge or foundation wall's outer face) as a closed, simple polygon, counter-clockwise
   * seen from above (+Y down onto X/Z with north = -Z). Corner i starts edge i, which ends at corner i + 1 (wrapping).
   */
  footprint: FootprintCorner[];
  elevation: {
    /** The foundation's top (top of slab, or of the foundation wall) relative to the reference story's base. */
    verticalOffset: number;
    /** ABSOLUTE elevation of the outdoor ground surface (grade) at this foundation - independent of the stories. */
    grade: number;
  };
  /** The slab (slab-on-grade types, the basement floor slab, pavement); its TOP stays put when its thickness changes. */
  slab: { thickness: number; materialId: Id; finish: SlabFinish; topElevation: number };
  /** Perimeter foundation walls (stem wall, crawlspace, basement). */
  wall: { thickness: number; material: "poured-concrete" | "cmu"; topElevation: number; bottomElevation: number };
  /** Continuous perimeter footing under the walls (or under a thickened edge: none). */
  footing: { width: number; thickness: number };
  /** Slab-on-grade, thickened edge: the perimeter band that goes deeper than the slab. depth = total edge depth from the slab top. */
  thickenedEdge: { width: number; depth: number };
  /** Interior footing paths (under bearing lines) and isolated pads. */
  supports: { paths: InteriorFooting[]; pads: FootingPad[] };
  crawlspace: { groundElevation: number; vents: { enabled: boolean; spacing: number; width: number; height: number } };
  basement: { floorElevation: number; windowWells: boolean };
  pavement: { slope: number; sections: number; texture: PavementTexture };
  piers: { shape: "square" | "round"; size: number; height: number; positions: PierSupport[]; beams: BeamPath[]; beamWidth: number; beamDepth: number };
}

export type SlabFinish = "steel-troweled" | "broom" | "polished" | "stained" | "exposed-aggregate" | "sealed";
export type PavementTexture = "broom" | "smooth" | "exposed-aggregate" | "stamped-cobble" | "stamped-slate" | "pavers";

export interface InteriorFooting { id: Id; from: PlanPoint; to: PlanPoint; width: number; thickness: number }
export interface FootingPad { id: Id; point: PlanPoint; width: number; thickness: number }
/** A pier; size / height / shape override the foundation's defaults when set. */
export interface PierSupport { id: Id; point: PlanPoint; size?: number; height?: number; shape?: "square" | "round" }
export interface BeamPath { id: Id; from: PlanPoint; to: PlanPoint }

export type AccessType = "unlisted" | "crawlspace-access" | "basement-window" | "basement-door" | "utility-sleeve";

/**
 * An access or penetration cut into a foundation: on one foundation WALL (by its footprint edge's stable id), or
 * through the SLAB (utility sleeves only). It starts "unlisted" - just the cut - and gets its type's settings when
 * its type is chosen. A door or window can only be on a wall edge.
 */
export interface AccessElement extends ElementBase {
  kind: "access";
  foundationId: Id;
  host: { edgeId: Id } | { slab: true };
  type: AccessType;
  /** On a wall edge: distance from the edge's start to the cut's center, along the edge. (Ignored on the slab.) */
  distanceAlongEdge: number;
  /** On the slab: the plan position of the cut's center. (null on a wall edge.) */
  point: PlanPoint | null;
  /** Width x height of the cut in the wall face; on the slab width = the sleeve's diameter / opening size and height = unused (0). */
  width: number;
  height: number;
  /** Bottom of the cut above the bottom of the foundation wall (top of footing). */
  sillHeight: number;
  crawlspaceAccess?: { panel: "hinged-door" | "removable-panel" | "well-and-hatch"; material: "treated-wood" | "steel" | "composite" | "vinyl" };
  basementWindow?: { preset: "hopper" | "slider" | "fixed" | "egress-casement"; frame: "vinyl" | "aluminum" | "wood"; well: "none" | "galvanized-steel" | "composite" | "concrete" | "stone"; wellDepth: number };
  basementDoor?: { style: "walkout-slab" | "areaway-stair" | "bulkhead"; material: "steel" | "fiberglass" | "wood" };
  utilitySleeve?: { purpose: "water" | "sewer" | "electrical" | "gas" | "communications" | "radon"; material: "pvc" | "steel" | "cast-iron" | "hdpe"; diameter: number };
}

// ---------- hosted on a wall: openings, trim, fixtures ----------
// Each is an element of its own with a wallId, placed by a distance along the wall (from the wall's start)
// and a height above the wall's bottom - so it follows the wall through every edit.

export type WallFaceRole = "interior" | "exterior";

/**
 * An opening in a wall. It starts "unlisted" - just the hole that was cut (the rough opening) - and
 * becomes a window, door, cased opening, untrimmed passage or niche when its type is chosen.
 * The rough opening is what the framing leaves free; the window or door unit inside it has its own size.
 */
export interface OpeningElement extends ElementBase {
  kind: "opening";
  wallId: Id;
  type: OpeningType;
  /** Distance from the wall's start to the CENTER of the rough opening, along the wall. */
  distanceAlongWall: number;
  /** Rough opening width and height. */
  width: number;
  height: number;
  /** Bottom of the rough opening above the wall's bottom (0 for a door or passage). */
  sillHeight: number;
  /** How the edges of the hole are finished (every type). */
  treatment: OpeningTreatment;
  /**
   * The options per type. Only the one of the CURRENT `type` is in use (read it with windowOf / doorOf /
   * casedOf / passageOf / nicheOf in openings.ts); the others may all be present too: they are the settings
   * the opening had as another type, kept so that changing the type back brings them back.
   */
  window?: WindowSpec;
  door?: DoorSpec;
  cased?: CasedOpeningSpec;
  passage?: PassageSpec;
  niche?: NicheSpec;
  /** The hole and the treatment the opening had as each type it used to be (written by setOpeningType, for the same reason). */
  remembered?: Partial<Record<OpeningType, { width: number; height: number; sillHeight: number; treatment: OpeningTreatment }>>;
}

export type OpeningType = "unlisted" | "window" | "door" | "cased-opening" | "passage" | "niche";

/** How the hole itself is finished: its head shape and what lines the cut. */
export interface OpeningTreatment {
  head: "square" | "arched" | "segmental";
  /** What covers the cut edges of the wall (the jambs, head and sill of the hole). */
  lining: "none" | "drywall-return" | "wood-jamb" | "bullnose";
  /** A stool and apron under a window, or a plain sill. */
  sill: "none" | "drywall" | "stool-and-apron" | "sloped-exterior";
}

export type WindowPreset = "fixed" | "single-hung" | "double-hung" | "slider" | "casement" | "awning";

export interface WindowSpec {
  preset: WindowPreset;
  /** Size of the window unit itself (frame outside to frame outside) - smaller than the rough opening. */
  unitWidth: number;
  unitHeight: number;
  /** Window frame: the fixed perimeter of the unit. */
  frame: { faceWidth: number; depth: number; material: string; color: string | null };
  /** Sash: the part that holds the glass and may move. */
  sash: { faceWidth: number; thickness: number };
  /** The unit split into sections side by side (columns) or stacked (rows). */
  layout: { direction: "columns" | "rows"; sections: WindowSection[] };
  glazing: GlazingLook;
  grille: "none" | "colonial" | "prairie" | "diamond" | "top-row";
  latch: "none" | "single-cam" | "double-cam" | "casement-lock" | "awning-lock";
  handle: "none" | "lift-rail" | "finger-lifts" | "crank" | "pull";
  movement: Movement;
}

export interface WindowSection {
  /** Share of the unit's width (columns) or height (rows); only the ratios matter. */
  proportion: number;
  /** Operable sections move the way the preset says (a casement swings, a slider slides); fixed ones do not. */
  operable: boolean;
}

export type GlazingLook = "clear" | "frosted" | "tinted" | "patterned";

/** How a sash or door leaf moves. Angles in degrees, slides as a fraction of the leaf's own width or height. */
export interface Movement {
  /** "hinge-*": swings about that edge. "slide-*": travels that way. "fold": bi-fold. "none": fixed. */
  axis: "none" | "hinge-left" | "hinge-right" | "hinge-top" | "hinge-bottom" | "slide-left" | "slide-right" | "slide-up" | "fold";
  /** Furthest it can go: degrees for a hinge or fold, 0 - 1 of its own size for a slide. */
  maxTravel: number;
  /** How far open it is shown, 0 - 100 (percent of maxTravel). */
  openPercent: number;
}

export interface DoorSpec {
  operation: "hinged" | "sliding" | "pocket" | "bifold";
  leaves: "single" | "pair-equal" | "pair-unequal" | "panel-fixed";
  /** For a pair (or a moving panel beside a fixed one): which leaf is the active one, seen from the interior face. */
  activeLeaf: "left" | "right";
  /** Share of the width taken by the active leaf of an unequal pair (0.5 - 0.8). */
  activeShare: number;
  /** Hinge side of the (active) leaf, seen from the interior face. */
  hingeSide: "left" | "right";
  /** The face a hinged or bi-fold door swings toward. */
  swing: WallFaceRole;
  /** The way a sliding or pocket door travels to open, seen from the interior face. */
  slideDirection: "left" | "right";
  /** Size of the door leaf (or of all leaves together). */
  unitWidth: number;
  unitHeight: number;
  leafThickness: number;
  leafDesign: "flush" | "paneled" | "half-lite" | "full-lite";
  /** Number of raised panels on a paneled leaf (2, 4 or 6). */
  panels: number;
  glazing: GlazingLook;
  /** What the leaf is made of and how it is finished: a key of DOOR_MATERIALS (openings.ts). */
  leafMaterial: string;
  /** Color override of the leaf (#rrggbb); null = the leaf material's own color. */
  leafColor: string | null;
  /** Color of the frame - the jambs and the casing on both faces (#rrggbb); null = painted white (DOOR_FRAME_COLOR). */
  frameColor: string | null;
  /** The finish of the handle, lockset and hinges: a key of HARDWARE_FINISHES (openings.ts). */
  hardwareFinish: string;
  /** Door frame and what goes with it. */
  frame: {
    /** The kind of jamb (the frame member lining the opening). */
    jamb: JambStyle;
    /** Jamb thickness. */
    jambThickness: number;
    /** The casing on each face ("none" for no casing there) and its width. */
    casing: { interior: CasingStyle; exterior: CasingStyle; width: number };
    threshold: "none" | "flat" | "saddle" | "adjustable-sill";
    /** Handle and lockset are stored apart; the inspector offers them as one choice (HARDWARE_OPTIONS in openings.ts). */
    handle: "knob" | "lever" | "pull" | "handleset" | "flush-pull" | "none";
    lockset: "passage" | "privacy" | "keyed-entry" | "deadbolt" | "dummy";
    /** Height of the center of the handle / lockset above the bottom of the leaf (DOOR_HANDLE_HEIGHT: usually 36 in, 30 - 48 in). */
    handleHeight: number;
    sidelight: "none" | "left" | "right" | "both";
    sidelightWidth: number;
    /** A lite over the door: none, or one that is fixed or can be opened (drawn the same for now). */
    transom: TransomKind;
    transomHeight: number;
    peephole: boolean;
  };
  movement: Movement;
}

/** The kinds of jamb a door or cased opening can have. */
export type JambStyle = "flat" | "split" | "rabbeted";
/**
 * The casing styles of a door or cased opening, per face. Each is drawn with a trim profile
 * (CASING_PROFILES in openings.ts); "none" means no casing on that face.
 */
export type CasingStyle = "none" | "colonial" | "ranch" | "craftsman" | "stepped" | "flat";
export type TransomKind = "none" | "fixed" | "operable";

/** A finished opening with no door: jambs and casing, like a doorway. */
export interface CasedOpeningSpec {
  jamb: JambStyle;
  jambThickness: number;
  jambMaterial: string;
  /** The casing on each face ("none" for no casing there) and its width. The style says the profile (CASING_PROFILES). */
  casing: { interior: CasingStyle; exterior: CasingStyle; width: number };
  color: string | null;
}

/** A plain passage: the wall finish simply turns the corner into the hole. */
export interface PassageSpec {
  cornerFinish: "square-bead" | "bullnose" | "chamfer";
  color: string | null;
}

/** A recess that stops inside the wall. */
export interface NicheSpec {
  face: WallFaceRole;
  /** How far it goes into the wall (less than the wall's thickness). */
  depth: number;
  shelves: number;
  backFinish: "match-wall" | "tile" | "wood";
  color: string | null;
}

export type TrimProfile = "square" | "eased" | "beveled" | "stepped" | "decorative" | "custom";

/** Where a trim run goes - which also says what kind of trim it is. */
export type TrimApplication =
  | "baseboard" | "crown" | "casing" | "chair-rail" | "wainscot" | "panel-molding" | "batten" | "pilaster"
  | "corner-trim" | "reveal" | "finish-transition";

/**
 * A trim run, or another finish detail on a face: baseboard, crown, casing, chair rail / wainscot cap,
 * wainscoting, panel (picture-frame) molding, battens, a pilaster, corner trim, a reveal, a finish transition.
 * It belongs to a face of its wall or to an opening in it.
 */
export interface TrimElement extends ElementBase {
  kind: "trim";
  wallId: Id;
  application: TrimApplication;
  /** The face it is on. (Casing is on this face of its opening.) */
  face: WallFaceRole;
  /** The opening it goes around (casing), or null. */
  openingId: Id | null;
  profile: TrimProfile;
  /** A hand-drawn cross-section for the "custom" profile: points from (0,0) at the wall and floor side, x = projection share 0-1, y = height share 0-1. */
  customProfile: [number, number][] | null;
  /** Size on the face: height for a horizontal run, width for a vertical one (batten, pilaster, corner trim). */
  height: number;
  /** How far it stands out from the face (for a reveal: how deep it is cut in). */
  projection: number;
  material: string;
  /** Color override (#rrggbb), or null for the material's own. */
  color: string | null;
  extent: TrimExtent;
  /** Height of the run above the wall's bottom: the bottom edge of a rail or panel, the top of wainscoting. */
  elevation: number;
  /** How each end of a run is cut: at the wall's start and at its end (a closed path or casing uses `start` at every corner). */
  ends: { start: EndTreatment; end: EndTreatment };
  /** Chair rail / wainscot cap: the finish region (wainscoting) it sits on top of, or null. Informational. */
  capsRegionId: Id | null;
  /** Corner trim: it wraps around the wall's end onto the end surface and the other face (true for new corner trim; not used by other trim). */
  wrapsEnd: boolean;
  /** Battens and panel molding repeat at this spacing along the wall (0 = a single one). */
  spacing: number;
  /** Panel molding: each panel's width and height. Pilaster: base and capital. Wainscoting: its cap. */
  panel: { width: number; height: number };
  pilaster: { base: boolean; capital: boolean };
  wainscot: { materialId: Id; capped: boolean };
}

/** How an end of a trim run is cut: at 45 degrees to meet the next piece, square, to the profile it meets, or turned back to the wall. */
export type EndTreatment = "miter" | "butt" | "cope" | "return";

export interface TrimExtent {
  mode: "whole-wall" | "between" | "around-opening";
  /** Distances along the wall from its start (used by "between"). */
  from: number;
  to: number;
}

/** An outlet, switch, light or plumbing outlet mounted on a face of a wall. The wall gives it its place; its system owns the connection. */
export interface FixtureElement extends ElementBase {
  kind: "fixture";
  wallId: Id;
  face: WallFaceRole;
  /** A key of FIXTURE_TYPES (fixtures.ts), e.g. "duplex-receptacle". */
  fixtureType: string;
  system: SystemType;
  /** Distance from the wall's start to the fixture's center, along the wall. */
  distanceAlongWall: number;
  /** Height of the fixture's center above the wall's bottom. */
  elevation: number;
  /** Degrees the fixture is turned about the face's normal, counterclockwise as you look at the face; 0 = upright. */
  rotation: number;
}

/** Framing: repeating studs and plates inside the parent wall. */
export interface FramingElement extends ElementBase {
  kind: "framing";
  wallId: Id;
  /** Stud cross-section, e.g. a 2x4 is 0.038 x 0.089. */
  studSize: { width: number; depth: number };
  /** Distance between stud centers. */
  spacing: number;
}

/** A simple gable roof. */
export interface RoofElement extends ElementBase {
  kind: "roof";
  footprint: PlanPoint[];
  eaveElevation: number;
  /** The axis the ridge runs along. */
  ridgeDirection: "x" | "z";
  /** Rise over run, e.g. 0.5 for a 6:12 roof. */
  pitch: number;
  overhang: number;
}

/** Electrical or Plumbing: a conduit or pipe through ordered 3D points. */
export interface RunElement extends ElementBase {
  kind: "run";
  system: SystemType;
  /** Optional: a run can belong to a story as well as to its system. */
  storyId?: Id;
  /** When the run belongs to a story, y is measured from that story's base, so the run moves with its story. */
  points: Point3[];
  /** Diameter (pipe, round conduit) or width. */
  size: number;
}

export type BuildingElement = SlabElement | FoundationElement | AccessElement | WallElement | OpeningElement | TrimElement | FixtureElement | FramingElement | RoofElement | RunElement;
/** The kinds that live on a wall. */
export type HostedElement = OpeningElement | TrimElement | FixtureElement;
export type ElementKind = BuildingElement["kind"];

export const DOCUMENT_FORMAT = "cad-simplified/building-document";
/**
 * 2: openings became one kind with a type; walls gained alignment, base offset, assemblies with layers, boundaries and connections; trim and fixtures were added.
 * 3: faces gained a wet area; fixtures a rotation; trim two end treatments and a caps region; doors and cased openings a jamb kind and casing styles per face; a door's transom became a choice.
 * 4: doors gained a leaf material and color, a frame color, a hardware finish and a handle height; trim gained wrapsEnd; a wall's hot / wet became derived from its fixtures.
 * Older files are upgraded when loaded (completeWall, upgradeOldOpenings, upgradeHosted, syncHotWet).
 */
/** 5: foundations became FoundationElement (with edges, assemblies, access and penetrations: AccessElement), walls gained support. */
export const DOCUMENT_VERSION = 5;

export interface BuildingDocument {
  format: typeof DOCUMENT_FORMAT;
  version: number;
  /** Always meters. Written into the file so it explains itself. */
  units: "m";
  stories: Story[];
  materials: Material[];
  elements: BuildingElement[];
}
