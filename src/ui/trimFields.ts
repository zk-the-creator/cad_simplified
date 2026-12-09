// The settings of a trim run (or other finish detail on a face) shown in the Property Inspector, as data:
// one flat list, as in a millwork catalog - what it is and where (Application, Face), its cross-section
// (Profile, Height, Projection, Material), how far it runs (Extent), its place on the face (Elevation,
// Spacing), what some applications add, and how its two ends are cut. Option lists come from
// ../document/trim.ts. A custom profile's points are edited by hand (trimSection.ts).
import type { BuildingDocument, EndTreatment, TrimApplication, TrimElement, TrimExtent, TrimProfile, WallElement, WallFaceRole } from "../document/types";
import { END_TREATMENT_LABELS, EXTENT_LABELS, setTrimApplication, TRIM_APPLICATIONS, TRIM_MATERIALS, TRIM_PROFILES } from "../document/trim";
import { openingsOn, wallLength } from "../document/host";
import { displayName } from "../document/document";
import { FACE_OPTIONS, opts, type Field, type FieldContext } from "./fields";

type F = Field<TrimElement>;

const app = (t: TrimElement) => TRIM_APPLICATIONS[t.application];
const is = (...applications: TrimApplication[]) => (t: TrimElement) => applications.includes(t.application);
const not = (...applications: TrimApplication[]) => (t: TrimElement) => !applications.includes(t.application);
/** Applications at a fixed place on the face (the floor, the ceiling, an opening, the corners): no elevation of their own. */
const atFixedPlace = is("baseboard", "crown", "casing", "corner-trim");
const aroundOpening = (t: TrimElement) => app(t).runs === "opening" || t.extent.mode === "around-opening";
const openingsOf = ({ doc, wall }: FieldContext, t: TrimElement) => openingsOn(doc, wall?.id ?? t.wallId);

/**
 * Change where a trim run goes (setTrimApplication: it takes the new application's usual size, profile,
 * material and end treatment), then make sure a run that goes around an opening has one to go around.
 * Returns a reason when it cannot be done.
 */
export function changeApplication(doc: BuildingDocument, wall: WallElement, trim: TrimElement, application: TrimApplication): string | null {
  const openings = openingsOn(doc, wall.id);
  if (TRIM_APPLICATIONS[application].runs === "opening" && !openings.length) return "casing goes around an opening: cut one in the wall first.";
  const around = trim.openingId;
  setTrimApplication(trim, application);
  if (aroundOpening(trim)) trim.openingId = openings.some((o) => o.id === around) ? around : openings[0]?.id ?? null;
  else trim.openingId = null;
  return null;
}

// ---------- the custom profile: the document keeps shares, the editor shows meters ----------

/** A point of a custom profile as the editor shows it: x up the face, y out from it (meters). */
export interface ProfilePoint { x: number; y: number }
/** The document keeps a custom profile as shares of the projection (first) and the height (second). */
export const profilePointOut = (t: TrimElement, p: [number, number]): ProfilePoint => ({ x: p[1] * t.height, y: p[0] * t.projection });
export const profilePointIn = (t: TrimElement, p: ProfilePoint): [number, number] => [t.projection > 0 ? p.y / t.projection : 0, t.height > 0 ? p.x / t.height : 0];
/** A custom profile starts as the plain rectangle of the run's size, for the user to reshape. */
export const RECTANGLE_PROFILE: [number, number][] = [[0, 0], [1, 0], [1, 1], [0, 1]];

// ---------- the fields ----------

const SIZE_NOTE = "How far it stands out from the face (a reveal: how deep it is cut in).";

export const TRIM_FIELDS: F[] = [
  { key: "application", label: "Application", kind: "choice", options: () => opts(TRIM_APPLICATIONS), get: (t) => t.application,
    check: (t, v, ctx) => (TRIM_APPLICATIONS[v as TrimApplication].runs === "opening" && !openingsOf(ctx, t).length ? "casing goes around an opening: cut one in the wall first." : null),
    set: (t, v, { doc, wall }) => { if (wall) changeApplication(doc, wall, t, v as TrimApplication); } },
  { key: "face", label: "Face", kind: "choice", options: () => FACE_OPTIONS, get: (t) => t.face, set: (t, v) => { t.face = v as WallFaceRole; } },
  { key: "profile", label: "Profile", kind: "choice", options: () => opts(TRIM_PROFILES), get: (t) => t.profile,
    set: (t, v) => { t.profile = v as TrimProfile; if (v === "custom" && !t.customProfile?.length) t.customProfile = RECTANGLE_PROFILE.map((p) => [...p] as [number, number]); },
    note: "The cross-section: what you would see slicing across the run." },
  // (wainscoting's two sizes are its cap rail's height and its paneling's thickness: they are named so)
  { key: "height", label: "Height", kind: "length", small: true, min: 0.003, max: 3, when: not("wainscot"), get: (t) => t.height, set: (t, m) => { t.height = m; } },
  { key: "projection", label: "Projection", kind: "length", small: true, min: 0.001, max: 0.6, when: not("wainscot"), get: (t) => t.projection, set: (t, m) => { t.projection = m; }, note: SIZE_NOTE },
  { key: "capHeight", label: "Cap height", kind: "length", small: true, min: 0.003, max: 3, when: is("wainscot"), get: (t) => t.height, set: (t, m) => { t.height = m; } },
  { key: "panelThickness", label: "Panel thickness", kind: "length", small: true, min: 0.001, max: 0.6, when: is("wainscot"), get: (t) => t.projection, set: (t, m) => { t.projection = m; },
    note: "How far the paneling stands out from the face." },
  { key: "material", label: "Material", kind: "choice", options: () => opts(TRIM_MATERIALS), get: (t) => t.material, set: (t, v) => { t.material = v; t.color = null; } },
  { key: "color", label: "Color", kind: "color", get: (t) => t.color ?? "", shown: (t) => TRIM_MATERIALS[t.material]?.color ?? "#ffffff", set: (t, v) => { t.color = v || null; } },
  { key: "extent", label: "Extent", kind: "choice", options: (_ctx, t) => app(t).extents.map((mode) => ({ value: mode, label: EXTENT_LABELS[mode] })),
    get: (t) => t.extent.mode,
    check: (t, v, ctx) => (v === "around-opening" && !openingsOf(ctx, t).length ? "this wall has no openings to run around yet." : null),
    set: (t, v, ctx) => {
      t.extent.mode = v as TrimExtent["mode"];
      if (t.extent.mode === "around-opening") t.openingId ??= openingsOf(ctx, t)[0]?.id ?? null;
      else if (app(t).runs !== "opening") t.openingId = null;
      // "Between two points" starts as the whole wall, to be narrowed
      if (t.extent.mode === "between" && !(t.extent.to > t.extent.from) && ctx.wall) { t.extent.from = 0; t.extent.to = wallLength(ctx.wall); }
    } },
  { key: "from", label: "From", kind: "length", min: 0, when: (t) => t.extent.mode === "between", get: (t) => t.extent.from, set: (t, m) => { t.extent.from = m; },
    check: (t, m) => (m >= t.extent.to ? "From must be less than To." : null) },
  { key: "to", label: "To", kind: "length", min: 0, when: (t) => t.extent.mode === "between", get: (t) => t.extent.to, set: (t, m) => { t.extent.to = m; },
    check: (t, m) => (m <= t.extent.from ? "To must be more than From." : null) },
  { key: "opening", label: "Opening", kind: "choice", when: aroundOpening,
    options: (ctx, t) => openingsOf(ctx, t).map((o) => ({ value: o.id, label: displayName(o) })),
    get: (t) => t.openingId ?? "", set: (t, v) => { t.openingId = v; } },
  { key: "elevation", label: "Elevation", kind: "length", min: 0, when: (t) => !atFixedPlace(t) && !is("wainscot")(t), get: (t) => t.elevation, set: (t, m) => { t.elevation = m; },
    check: (_t, m, ctx) => (ctx.wall && m > ctx.wall.height ? "that is above the top of the wall." : null),
    note: "Bottom of the run above the wall's bottom." },
  { key: "topElevation", label: "Top elevation", kind: "length", min: 0.05, when: is("wainscot"), get: (t) => t.elevation, set: (t, m) => { t.elevation = m; },
    check: (_t, m, ctx) => (ctx.wall && m > ctx.wall.height ? "that is above the top of the wall." : null),
    note: "Top of the wainscoting above the wall's bottom." },
  { key: "spacing", label: "Spacing", kind: "length", small: true, min: 0, max: 10, when: is("batten", "panel-molding"), get: (t) => t.spacing, set: (t, m) => { t.spacing = m; },
    note: (t) => (t.application === "batten" ? "Battens repeat at this spacing (0 = a single batten)." : "Panels repeat at this spacing (0 = a single panel).") },
  { key: "panel.width", label: "Panel width", kind: "length", small: true, min: 0.05, max: 10, when: is("panel-molding"), get: (t) => t.panel.width, set: (t, m) => { t.panel.width = m; } },
  { key: "panel.height", label: "Panel height", kind: "length", small: true, min: 0.05, max: 10, when: is("panel-molding"), get: (t) => t.panel.height, set: (t, m) => { t.panel.height = m; } },
  { key: "pilaster.base", label: "Base", kind: "toggle", when: is("pilaster"), get: (t) => t.pilaster.base, set: (t, v) => { t.pilaster.base = v; } },
  { key: "pilaster.capital", label: "Capital", kind: "toggle", when: is("pilaster"), get: (t) => t.pilaster.capital, set: (t, v) => { t.pilaster.capital = v; } },
  { key: "wrapsEnd", label: "Wraps the end", kind: "toggle", when: is("corner-trim"), get: (t) => t.wrapsEnd, set: (t, v) => { t.wrapsEnd = v; },
    note: "Yes: it turns around the wall's end onto the end surface and the other face. No: it stays on this face." },
  { key: "capsRegion", label: "Caps region", kind: "choice", when: is("chair-rail"),
    options: ({ wall }, t) => [{ value: "", label: "None" }, ...(wall?.faces[t.face].regions ?? []).map((r) => ({ value: r.id, label: r.name }))],
    get: (t) => t.capsRegionId ?? "", set: (t, v) => { t.capsRegionId = v || null; },
    note: "The finish region (wainscoting) this cap sits on." },
  { key: "wainscot.material", label: "Finish material", kind: "choice", when: is("wainscot"), options: ({ doc }) => doc.materials.map((m) => ({ value: m.id, label: m.name })),
    get: (t) => t.wainscot.materialId, set: (t, v) => { t.wainscot.materialId = v; } },
  { key: "wainscot.capped", label: "Capped by a rail", kind: "toggle", when: is("wainscot"), get: (t) => t.wainscot.capped, set: (t, v) => { t.wainscot.capped = v; } },
  { key: "ends.start", label: "At start", kind: "choice", options: () => opts(END_TREATMENT_LABELS), get: (t) => t.ends.start, set: (t, v) => { t.ends.start = v as EndTreatment; } },
  { key: "ends.end", label: "At end", kind: "choice", options: () => opts(END_TREATMENT_LABELS), get: (t) => t.ends.end, set: (t, v) => { t.ends.end = v as EndTreatment; },
    note: "A return turns the exposed end back toward the wall." },
];
