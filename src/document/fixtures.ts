// Fixtures and services hosted on a wall: outlets, switches, lights and plumbing outlets (U.S. devices
// and mounting heights). The wall supplies the mount location and the face; the electrical or plumbing
// system owns the connection and the route (wiring and piping come later, with their own tool and view).
import type { BuildingDocument, FixtureElement, Id, SystemType, WallElement, WallFaceRole } from "./types";
import { openingsOn, wallLength } from "./host";
import { casedOf, doorOf, isThrough, nicheOf, roughRect } from "./openings";
import { trimFootprints } from "./trim";

const IN = 0.0254; // meters per inch
const tidy = (v: number) => Number(v.toFixed(6)) + 0;

/** A fixture's EDGE must stay this far from the wall's four edges and from every opening: no outlet in a corner or flush with an end. */
export const FIXTURE_EDGE_MARGIN = 4 * IN;

export interface FixtureTypeDef {
  label: string;
  system: SystemType;
  /** Size of what shows on the face (cover plate, trim or body): width along the wall, height, and how far it stands out. */
  width: number;
  height: number;
  depth: number;
  /** Usual height of its center above the finished floor. */
  defaultElevation: number;
  /** A 24 x 24 inline SVG drawn with currentColor: the Wall Tool's cursor and button show it. */
  icon: string;
  /** Where it is used and the usual mounting height. */
  note: string;
}

const svg = (body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
const PLATE = '<rect x="6" y="2.5" width="12" height="19" rx="2"/>';
const WIDE_PLATE = '<rect x="3.5" y="3.5" width="17" height="17" rx="2"/>';
/** One receptacle face: two slots and a ground hole, centered on y. */
const outlet = (y: number) => `<path d="M10.2 ${y - 1.3}v2.2M13.8 ${y - 1.3}v2.2"/><circle cx="12" cy="${y + 2.2}" r="0.5"/>`;

const plate = { width: 2.75 * IN, height: 4.5 * IN, depth: 0.25 * IN };

/** Every fixture that can be placed, in the order the Wall Tool cycles through them: electrical first, then plumbing. */
export const FIXTURE_TYPES: Record<string, FixtureTypeDef> = {
  // ----- electrical -----
  "duplex-receptacle": {
    label: "Duplex Receptacle", system: "electrical", ...plate, defaultElevation: 16 * IN,
    icon: svg(PLATE + outlet(8) + outlet(15)),
    note: "The standard 120 V, 15 / 20 A wall outlet; 12 to 18 in above the floor.",
  },
  "gfci-receptacle": {
    label: "GFCI Receptacle", system: "electrical", ...plate, defaultElevation: 44 * IN,
    icon: svg(PLATE + outlet(6.6) + outlet(16.2) + '<rect x="10" y="10.6" width="4" height="1.6"/><rect x="10" y="12.8" width="4" height="1.6"/>'),
    note: "Ground-fault protected, with Test and Reset buttons: kitchens, baths, garages; above a counter at about 44 in.",
  },
  "weatherproof-receptacle": {
    label: "Weatherproof Receptacle", system: "electrical", width: 3.5 * IN, height: 5.5 * IN, depth: 2.75 * IN, defaultElevation: 18 * IN,
    icon: svg(PLATE + outlet(9) + '<path d="M6 14.5h12M9 21.5v-2.5h6v2.5"/>'),
    note: "An outdoor GFCI receptacle under an in-use cover; 12 to 24 in above grade.",
  },
  "receptacle-240v": {
    label: "240 V Receptacle (Range / Dryer)", system: "electrical", width: 4.5 * IN, height: 4.5 * IN, depth: 0.5 * IN, defaultElevation: 36 * IN,
    icon: svg(WIDE_PLATE + '<circle cx="12" cy="12" r="5.5"/><path d="M9.2 9.6l1 2M14.8 9.6l-1 2M12 13.6v2"/><path d="M11 8.2h2"/>'),
    note: "A 30 A dryer or 50 A range receptacle (NEMA 14-30 / 14-50).",
  },
  "single-pole-switch": {
    label: "Single-Pole Switch", system: "electrical", ...plate, defaultElevation: 48 * IN,
    icon: svg(PLATE + '<rect x="10.2" y="8" width="3.6" height="8" rx="0.6"/><path d="M10.2 11.5h3.6"/>'),
    note: "A toggle switch controlling a light from one place; 48 in above the floor.",
  },
  "three-way-switch": {
    label: "Three-Way Switch", system: "electrical", ...plate, defaultElevation: 48 * IN,
    icon: svg(PLATE + '<rect x="10.2" y="8" width="3.6" height="8" rx="0.6"/><path d="M10.2 11.5h3.6"/><text x="12" y="6.8" font-size="4" text-anchor="middle" fill="currentColor" stroke="none">3</text>'),
    note: "One of two switches controlling the same light, e.g. at both ends of a hall or stair.",
  },
  "dimmer-switch": {
    label: "Dimmer Switch", system: "electrical", ...plate, defaultElevation: 48 * IN,
    icon: svg(PLATE + '<rect x="9.4" y="6.5" width="3.4" height="11" rx="0.6"/><path d="M15 7.5v9M14.2 10h1.6"/>'),
    note: "A rocker with a slide dimmer.",
  },
  "wall-sconce": {
    label: "Wall Sconce", system: "electrical", width: 5 * IN, height: 10 * IN, depth: 6 * IN, defaultElevation: 66 * IN,
    icon: svg('<path d="M8 4h8l2.5 8h-13z"/><path d="M12 12v5"/><rect x="9.5" y="17" width="5" height="3.5" rx="1"/>'),
    note: "A wall-mounted light; centered 60 to 66 in above the floor.",
  },
  "exterior-light": {
    label: "Exterior Wall Light", system: "electrical", width: 6 * IN, height: 11 * IN, depth: 7 * IN, defaultElevation: 72 * IN,
    icon: svg('<path d="M9 6h6l1.5 2.5v8L15 19H9l-1.5-2.5v-8z"/><path d="M12 3v3M10 12h4M12 10v4"/>'),
    note: "A lantern beside an entry or garage door; centered about 66 to 72 in above the floor.",
  },
  "junction-box": {
    label: "Junction Box", system: "electrical", width: 4.5 * IN, height: 4.5 * IN, depth: 0.25 * IN, defaultElevation: 84 * IN,
    icon: svg(WIDE_PLATE + '<circle cx="6.6" cy="6.6" r="0.6"/><circle cx="17.4" cy="17.4" r="0.6"/><path d="M8 16l8-8"/>'),
    note: "A 4 in square box with a blank cover, where cables are spliced; it must stay accessible.",
  },
  "thermostat": {
    label: "Thermostat", system: "electrical", width: 4.5 * IN, height: 3.25 * IN, depth: 1 * IN, defaultElevation: 60 * IN,
    icon: svg('<rect x="3.5" y="6" width="17" height="12" rx="2.5"/><circle cx="12" cy="12" r="3.2"/><path d="M12 12l1.6-1.6"/>'),
    note: "Low-voltage HVAC control; 52 to 60 in above the floor, on an interior wall.",
  },
  "data-jack": {
    label: "Data Jack (Ethernet)", system: "electrical", ...plate, defaultElevation: 16 * IN,
    icon: svg(PLATE + '<path d="M9.5 10h5v4h-1.2v1.2h-2.6V14H9.5z"/>'),
    note: "A low-voltage RJ45 jack on the same plate size as a receptacle.",
  },
  "coax-jack": {
    label: "Coax Jack (Cable / TV)", system: "electrical", ...plate, defaultElevation: 16 * IN,
    icon: svg(PLATE + '<circle cx="12" cy="12" r="2.6"/><circle cx="12" cy="12" r="0.5"/>'),
    note: "A low-voltage F-connector for cable, antenna or satellite.",
  },
  // ----- plumbing -----
  "hose-bibb": {
    label: "Hose Bibb", system: "plumbing", width: 3 * IN, height: 4 * IN, depth: 4.5 * IN, defaultElevation: 18 * IN,
    icon: svg('<path d="M3 11h9a4 4 0 0 1 4 4v4h-3.4v-3.2a.8.8 0 0 0-.8-.8H3z"/><path d="M8.5 11V7M6 7h5"/><path d="M14.3 21.5v.1"/>'),
    note: "An outdoor faucet (sillcock), frost-proof in cold climates; 12 to 24 in above grade.",
  },
  "stop-valve": {
    label: "Stop Valve (Angle Stop)", system: "plumbing", width: 2.5 * IN, height: 2.5 * IN, depth: 3 * IN, defaultElevation: 20 * IN,
    icon: svg('<circle cx="8" cy="13" r="3"/><path d="M3 13h2M11 13h4v-8"/><ellipse cx="15" cy="4.5" rx="3" ry="1.3"/><path d="M8 16v5"/>'),
    note: "The shutoff under a sink (about 20 in) or beside a toilet (about 8 in), with an escutcheon at the wall.",
  },
  "shower-valve": {
    label: "Shower Valve", system: "plumbing", width: 7 * IN, height: 7 * IN, depth: 3 * IN, defaultElevation: 48 * IN,
    icon: svg('<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="2.2"/><path d="M13.6 13.6l4 4"/>'),
    note: "The mixing valve's round trim plate and lever; 48 in above the shower floor (28 in over a tub).",
  },
  "shower-head": {
    label: "Shower Head", system: "plumbing", width: 4 * IN, height: 4 * IN, depth: 8 * IN, defaultElevation: 80 * IN,
    icon: svg('<path d="M4 5h6a5 5 0 0 1 5 5v1"/><path d="M10.5 11h9l-1.8 3.2h-5.4z"/><path d="M12.5 17v2M15 17v3M17.5 17v2"/>'),
    note: "On a shower arm with a flange; 80 in above the shower floor.",
  },
  "tub-spout": {
    label: "Tub Spout", system: "plumbing", width: 2.75 * IN, height: 2.75 * IN, depth: 5.5 * IN, defaultElevation: 20 * IN,
    icon: svg('<path d="M3 9h11a5 5 0 0 1 5 5v1.5h-3.5V14a1 1 0 0 0-1-1H3z"/><path d="M17.2 18.5v2.5"/>'),
    note: "Fills the tub; about 4 in above the tub's rim.",
  },
  "washer-outlet-box": {
    label: "Washing-Machine Outlet Box", system: "plumbing", width: 9 * IN, height: 7.5 * IN, depth: 0.5 * IN, defaultElevation: 42 * IN,
    icon: svg('<rect x="2.5" y="5" width="19" height="14" rx="1.5"/><circle cx="7.5" cy="10.5" r="1.8"/><circle cx="16.5" cy="10.5" r="1.8"/><circle cx="12" cy="15" r="1.6"/>'),
    note: "A recessed box with hot and cold valves and the standpipe drain; about 42 in above the floor.",
  },
  "ice-maker-box": {
    label: "Ice-Maker Outlet Box", system: "plumbing", width: 6 * IN, height: 6 * IN, depth: 0.5 * IN, defaultElevation: 40 * IN,
    icon: svg('<rect x="4" y="4" width="16" height="16" rx="1.5"/><circle cx="12" cy="10.5" r="2"/><path d="M12 12.5V17"/><path d="M9 7l-1.5-1.5M15 7l1.5-1.5"/>'),
    note: "A recessed box with one cold-water valve behind the refrigerator.",
  },
  "sink-drain-stub": {
    label: "Sink Drain Stub-Out", system: "plumbing", width: 3 * IN, height: 3 * IN, depth: 3 * IN, defaultElevation: 18 * IN,
    icon: svg('<circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="3.5"/>'),
    note: "The capped 1 1/2 in drain pipe a sink's trap connects to; 16 to 20 in above the floor.",
  },
  "cleanout": {
    label: "Drain Cleanout", system: "plumbing", width: 5 * IN, height: 5 * IN, depth: 0.375 * IN, defaultElevation: 12 * IN,
    icon: svg('<circle cx="12" cy="12" r="8.5"/><rect x="9.5" y="9.5" width="5" height="5"/>'),
    note: "An access plug for clearing the drain line, behind a round cover.",
  },
};

/** The fixture types in cycling order. */
export const FIXTURE_TYPE_KEYS: string[] = Object.keys(FIXTURE_TYPES);
export const DEFAULT_FIXTURE_TYPE = "duplex-receptacle";

/** The automatic name of a fixture: its type and the number of its id, e.g. "GFCI Receptacle 4". */
export function fixtureName(fixture: Pick<FixtureElement, "id" | "fixtureType">): string {
  const number = /-(\d+)$/.exec(fixture.id)?.[1];
  const label = (FIXTURE_TYPES[fixture.fixtureType]?.label ?? "Fixture").replace(/ \(.*\)$/, "");
  return number ? `${label} ${number}` : fixture.id;
}

function nextFixtureId(doc: BuildingDocument): string {
  let max = 0;
  for (const item of [...doc.stories, ...doc.materials, ...doc.elements]) {
    const m = /^fixture-(\d+)$/.exec(item.id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `fixture-${max + 1}`;
}

/**
 * Mount a fixture on a face of a wall, its center at a distance along the wall and a height above the
 * wall's bottom. It joins the system its type belongs to (a receptacle is electrical, a hose bibb plumbing).
 */
export function newFixture(doc: BuildingDocument, wallId: Id, face: WallFaceRole, type: string, distanceAlongWall: number, elevation: number): FixtureElement {
  const def = FIXTURE_TYPES[type];
  if (!def) throw new Error(`Unknown fixture type "${type}"`);
  const fixture: FixtureElement = {
    id: nextFixtureId(doc),
    kind: "fixture",
    name: "",
    wallId,
    face,
    fixtureType: type,
    system: def.system,
    distanceAlongWall: tidy(distanceAlongWall),
    elevation: tidy(elevation),
    rotation: 0,
  };
  fixture.name = fixtureName(fixture);
  doc.elements.push(fixture);
  return fixture;
}

/** A rotation as the document keeps it: degrees from 0 up to (not including) 360. */
export const normalizeRotation = (degrees: number): number => (Number.isFinite(degrees) ? ((degrees % 360) + 360) % 360 : 0);

/** Change what a fixture is. It moves to the new type's system; an automatic name follows. Its place is kept. */
export function setFixtureType(fixture: FixtureElement, type: string): void {
  const def = FIXTURE_TYPES[type];
  if (!def || fixture.fixtureType === type) return;
  const autoNamed = !fixture.name?.trim() || fixture.name === fixtureName(fixture);
  fixture.fixtureType = type;
  fixture.system = def.system;
  if (autoNamed) fixture.name = fixtureName(fixture);
}

/** A rectangle of a face: x along the wall from its start, y above the wall's bottom. */
export interface FaceRect { left: number; right: number; bottom: number; top: number }

/**
 * The size a fixture takes up on the face: its type's width and height, turned with it (the box around
 * the turned plate). An unknown type has no size.
 */
export function fixtureExtent(type: string, rotation = 0): { width: number; height: number } {
  const def = Object.hasOwn(FIXTURE_TYPES, type) ? FIXTURE_TYPES[type] : undefined;
  if (!def) return { width: 0, height: 0 };
  const a = (normalizeRotation(rotation) * Math.PI) / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
  return { width: tidy(def.width * c + def.height * s), height: tidy(def.width * s + def.height * c) };
}

/** Why a stretch of a face is closed to a fixture, and the element in the way. */
export type FixtureNoGoReason = "edge" | "opening" | "niche" | "casing" | "trim";
export interface FixtureNoGoRect extends FaceRect { reason: FixtureNoGoReason; openingId?: Id; trimId?: Id }

/**
 * Where the CENTER of a fixture of this type may not be on a face of a wall, as rectangles:
 *  - "edge": a band along each of the wall's four edges - the fixture's own edge keeps FIXTURE_EDGE_MARGIN from them;
 *  - "opening" / "niche": every opening that cuts through the wall, and a niche on this face, grown by the
 *    margin and half the fixture's size - its edge keeps the margin from the rough opening;
 *  - "casing": the casing a door or cased opening has on this face, grown by half the fixture's size;
 *  - "trim": every piece of trim on this face (trimFootprints: baseboard, rails, battens, a wainscoting's cap
 *    - not its paneling, where outlets are usual -, casing, reveals, transitions ...), grown by half the
 *    fixture's size - a fixture cannot sit on trim, but it may touch it.
 * The Wall Tool draws these; fixtureSpot and the rules test a spot against them.
 */
export function fixtureNoGoRects(doc: BuildingDocument, wall: WallElement, face: WallFaceRole, type: string, rotation = 0): FixtureNoGoRect[] {
  const size = fixtureExtent(type, rotation), hw = size.width / 2, hh = size.height / 2;
  const m = FIXTURE_EDGE_MARGIN, length = wallLength(wall), height = wall.height;
  const rects: FixtureNoGoRect[] = [
    { reason: "edge", left: 0, right: m + hw, bottom: 0, top: height },
    { reason: "edge", left: length - m - hw, right: length, bottom: 0, top: height },
    { reason: "edge", left: 0, right: length, bottom: 0, top: m + hh },
    { reason: "edge", left: 0, right: length, bottom: height - m - hh, top: height },
  ];
  for (const opening of openingsOn(doc, wall.id)) {
    const through = isThrough(opening);
    if (!through && nicheOf(opening)?.face !== face) continue;
    const r = roughRect(opening);
    rects.push({ reason: through ? "opening" : "niche", openingId: opening.id, left: r.left - m - hw, right: r.right + m + hw, bottom: r.bottom - m - hh, top: r.top + m + hh });
    const casing = doorOf(opening)?.frame.casing ?? casedOf(opening)?.casing;
    if (casing && casing[face] !== "none" && casing.width > 0) {
      const c = casing.width;
      rects.push({ reason: "casing", openingId: opening.id, left: r.left - c - hw, right: r.right + c + hw, bottom: r.bottom - hh, top: r.top + c + hh });
    }
  }
  for (const t of trimFootprints(doc, wall, face)) {
    rects.push({ reason: "trim", trimId: t.trimId, left: t.left - hw, right: t.right + hw, bottom: t.bottom - hh, top: t.top + hh });
  }
  return rects;
}

/** Whether a fixture may be at a spot of a wall's face, or why not. */
export type FixtureSpot =
  | { ok: true }
  | { ok: false; reason: FixtureNoGoReason; openingId?: Id; trimId?: Id };

/**
 * Check a spot for a fixture of a type (its center at a distance along the wall and a height above the
 * wall's bottom): its edge must keep FIXTURE_EDGE_MARGIN from the wall's four edges and from every
 * opening, and it cannot sit on trim (see fixtureNoGoRects). The first thing in the way is named.
 */
export function fixtureSpot(doc: BuildingDocument, wall: WallElement, face: WallFaceRole, type: string, distanceAlongWall: number, elevation: number, rotation = 0): FixtureSpot {
  const e = 1e-9; // a fixture exactly at the margin, or just touching trim, is fine
  const size = fixtureExtent(type, rotation), mx = FIXTURE_EDGE_MARGIN + size.width / 2 - e, my = FIXTURE_EDGE_MARGIN + size.height / 2 - e;
  if (distanceAlongWall < mx || distanceAlongWall > wallLength(wall) - mx || elevation < my || elevation > wall.height - my) return { ok: false, reason: "edge" };
  for (const r of fixtureNoGoRects(doc, wall, face, type, rotation)) {
    if (r.reason === "edge") continue; // checked above, the wall's outline itself included
    if (distanceAlongWall > r.left + e && distanceAlongWall < r.right - e && elevation > r.bottom + e && elevation < r.top - e)
      return { ok: false, reason: r.reason, openingId: r.openingId, trimId: r.trimId };
  }
  return { ok: true };
}

const MARGIN_TEXT = "4 in"; // FIXTURE_EDGE_MARGIN in words, for the sentences below

/** The same check as a sentence for the user, or null when the spot is fine. */
export function fixtureSpotProblem(doc: BuildingDocument, wall: WallElement, face: WallFaceRole, type: string, distanceAlongWall: number, elevation: number, rotation = 0): string | null {
  const spot = fixtureSpot(doc, wall, face, type, distanceAlongWall, elevation, rotation);
  if (spot.ok) return null;
  const named = (id: Id | undefined, fallback: string) => doc.elements.find((el) => el.id === id)?.name?.trim() || fallback;
  switch (spot.reason) {
    case "edge": return `A fixture cannot sit in a corner or flush with an edge of the wall: keep its edge at least ${MARGIN_TEXT} from the wall's ends, top and bottom.`;
    case "trim": return `A fixture cannot sit on trim: ${named(spot.trimId, "a trim")} is in the way.`;
    case "casing": return `A fixture cannot sit on the casing of ${named(spot.openingId, "an opening")}.`;
    default: return `A fixture cannot sit in or right beside ${named(spot.openingId, spot.reason === "niche" ? "a niche" : "an opening")}: keep its edge at least ${MARGIN_TEXT} from the opening.`;
  }
}

/**
 * A wall is hot when it hosts an electrical fixture (wiring runs in it) and wet when it hosts a plumbing
 * one (pipes run in it). Both are derived, like a wall's thickness: this sets `hot` and `wet` of every
 * wall from the fixtures on it. The editor calls it after every change, parseDocument after loading.
 */
export function syncHotWet(doc: BuildingDocument): void {
  const hot = new Set<Id>(), wet = new Set<Id>();
  for (const el of doc.elements) if (el.kind === "fixture") (el.system === "plumbing" ? wet : hot).add(el.wallId);
  for (const el of doc.elements) if (el.kind === "wall") { el.hot = hot.has(el.id); el.wet = wet.has(el.id); }
}
