// Property Inspector > Trim & Transitions: the wall's trim runs and other finish details (baseboard, crown,
// casing, chair rail, wainscoting, panel molding, battens, pilasters, corner trim, reveals, finish
// transitions), listed by application. Each is an item whose name links to the run's own pane. A row at the
// bottom adds one: [application] over [face] [+ Add].
import type { TrimApplication, TrimElement, WallElement, WallFaceRole } from "../document/types";
import { newTrim, TRIM_APPLICATIONS } from "../document/trim";
import { hostedOn, openingsOn } from "../document/host";
import { displayName } from "../document/document";
import { FACE_OPTIONS, opts } from "./fields";
import { profilePointIn, profilePointOut, RECTANGLE_PROFILE, TRIM_FIELDS } from "./trimFields";
import { flagOf, problemNotes } from "./openingSection";
import type { Problem } from "../document/rules";
import { el, ICONS, type Kit } from "./kit";

/** What the Add row is set to; kept while the editor is open so several runs of a kind can be added in a row. */
const draft: { application: TrimApplication; face: WallFaceRole } = { application: "baseboard", face: "interior" };

export function trimSection(kit: Kit, wall: WallElement): HTMLElement {
  const { doc } = kit.editor;
  const trims = hostedOn(doc, wall.id).filter((e): e is TrimElement => e.kind === "trim");
  const problems = kit.problems();
  const parts: Node[] = [];
  for (const [application, def] of Object.entries(TRIM_APPLICATIONS) as [TrimApplication, typeof TRIM_APPLICATIONS[TrimApplication]][]) {
    const mine = trims.filter((t) => t.application === application);
    if (mine.length) parts.push(kit.subsection(`trim-${application}`, def.label, mine.map((t) => trimItem(kit, wall, t, problems))));
  }
  if (!trims.length) parts.push(kit.note("No trim yet. Trim is cut around the wall's openings; add a run below."));
  parts.push(addRow(kit, wall));
  return kit.collapsible("trim", "Trim & Transitions", parts);
}

/** The Add row: which application, then under it on which face, with the button beside that. Casing goes around the wall's first opening (the run's Opening field can change it). */
function addRow(kit: Kit, wall: WallElement): HTMLElement {
  const { doc } = kit.editor;
  const row = el("div", "add-trim-row");
  row.id = "add-trim";
  const application = kit.choice("Trim to add", opts(TRIM_APPLICATIONS), draft.application, (v) => { draft.application = v as TrimApplication; });
  const face = kit.choice("Face of the new trim", FACE_OPTIONS, draft.face, (v) => { draft.face = v as WallFaceRole; });
  const add = el("button", "add-row", "Add");
  add.type = "button";
  add.id = "trim-add";
  add.title = "Add a run of the chosen application on the chosen face";
  add.addEventListener("click", () => {
    const openings = openingsOn(doc, wall.id);
    const needsOpening = TRIM_APPLICATIONS[draft.application].runs === "opening";
    if (needsOpening && !openings.length) { kit.notify("Casing runs around an opening: cut one in the wall first.", true); return; }
    const trim = newTrim(doc, wall.id, draft.application, draft.face, needsOpening ? openings[0].id : null);
    const name = displayName(trim);
    if (kit.commit()) { kit.notify(`Added ${name}`); kit.reveal(trim.id); }
  });
  // the application on a line of its own (its names are long); under it the face, with the button beside it
  application.classList.add("add-trim-application");
  const second = el("div", "add-trim-face");
  second.append(face, add);
  row.append(application, second);
  return row;
}

function trimItem(kit: Kit, wall: WallElement, trim: TrimElement, problems: Problem[]): HTMLElement {
  return kit.item(trim.id, displayName(trim), () => trimContent(kit, wall, trim), { flag: flagOf(problems, trim.id) });
}

/** Everything inside a trim run's item: what the rules found, its fields, and the point editor of a custom profile. */
export function trimContent(kit: Kit, wall: WallElement, trim: TrimElement): Node[] {
  const ctx = { doc: kit.editor.doc, wall };
  const parts: Node[] = [...problemNotes(kit, kit.problems(), trim.id), kit.fieldRows([trim], TRIM_FIELDS, ctx)];
  if (trim.profile === "custom") parts.push(el("div", "list-title", "Custom profile"), profileEditor(kit, trim));
  return parts;
}

/** The points of a custom cross-section: x up the face, y out from it; add or remove points. */
function profileEditor(kit: Kit, trim: TrimElement): HTMLElement {
  const points = (trim.customProfile ??= RECTANGLE_PROFILE.map((p) => [...p] as [number, number]));
  const box = el("div", "point-editor");
  const within = (limit: number) => (m: number) => (m < 0 || m > limit + 1e-9 ? `enter a length from 0 to ${kit.small(limit)}.` : null);
  points.forEach((p, i) => {
    const shown = profilePointOut(trim, p);
    const coord = (axis: "x" | "y") => kit.lengthField(`Point ${i + 1} ${axis}`, shown[axis], (m) => {
      shown[axis] = m;
      points[i] = profilePointIn(trim, shown);
    }, within(axis === "x" ? trim.height : trim.projection), true);
    const row = el("div", "point-row");
    row.append(el("span", "point-index", String(i + 1)), kit.rows([["x", coord("x")], ["y", coord("y")]], true),
      kit.iconButton(ICONS.cross, `Remove point ${i + 1}`, () => { points.splice(i, 1); kit.commit(); }, "remove"));
    box.append(row);
  });
  const add = el("button", "add-row", "Add point");
  add.type = "button";
  add.addEventListener("click", () => {
    const last = points[points.length - 1];
    points.push(last ? [last[0], last[1]] : [0, 0]);
    kit.commit();
  });
  box.append(add, kit.note("x runs up the face, y out from it; the points are joined in order."));
  return box;
}
