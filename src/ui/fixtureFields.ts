// The settings of a fixture (an outlet, switch, light or plumbing outlet mounted on a wall face) shown in the
// Property Inspector, as data. The wall supplies the mount location and the face; the fixture's system owns
// the connection and the route.
import type { FixtureElement, WallFaceRole } from "../document/types";
import { FIXTURE_TYPES, fixtureSpotProblem, setFixtureType } from "../document/fixtures";
import { FACE_OPTIONS, opts, type Field } from "./fields";

export const FIXTURE_FIELDS: Field<FixtureElement>[] = [
  {
    key: "type", label: "Type", kind: "choice",
    // only the types of the fixture's own system: the system owns its connection and route
    options: (_ctx, f) => opts(FIXTURE_TYPES).filter((o) => FIXTURE_TYPES[o.value].system === f.system),
    get: (f) => f.fixtureType, set: (f, v) => setFixtureType(f, v),
    note: "Only types of the same system; the system owns the connection and route.",
  },
  { key: "face", label: "Face", kind: "choice", options: () => FACE_OPTIONS, get: (f) => f.face, set: (f, v) => { f.face = v as WallFaceRole; } },
  { key: "along", label: "Along wall", kind: "length", min: 0, get: (f) => f.distanceAlongWall, set: (f, m) => { f.distanceAlongWall = m; },
    check: (f, m, { doc, wall }) => (wall ? fixtureSpotProblem(doc, wall, f.face, f.fixtureType, m, f.elevation, f.rotation) : null) },
  { key: "elevation", label: "Height", kind: "length", min: 0, get: (f) => f.elevation, set: (f, m) => { f.elevation = m; },
    check: (f, m, { doc, wall }) => (wall ? fixtureSpotProblem(doc, wall, f.face, f.fixtureType, f.distanceAlongWall, m, f.rotation) : null),
    note: "Center above the wall's bottom." },
  { key: "rotation", label: "Rotation", kind: "number", min: -360, max: 360, unit: "\u00b0", get: (f) => f.rotation, set: (f, v) => { f.rotation = ((v % 360) + 360) % 360; } },
];
