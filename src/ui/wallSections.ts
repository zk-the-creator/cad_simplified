// The wall sections of the Property Inspector that are more than a plain list of fields: the layers of the
// assembly, the finish regions of a face, what each face adjoins, and what the wall's ends meet.
import type { FinishRegion, WallElement, WallFaceRole } from "../document/types";
import { LAYER_ROLE_LABELS, layersThickness, wallLayers } from "../document/assemblies";
import { ADJOINING, addFinishRegion, removeFinishRegion } from "../document/wallTypes";
import { displayName, getMaterial } from "../document/document";
import { wallLength } from "../document/host";
import { boundaryFields, CONNECTION_FIELDS } from "./wallFields";
import { labelOf, opts } from "./fields";
import { endMeeting, junctionsAlong, type EndMeeting } from "./wallEnds";
import { partName } from "./parts";
import { el, ICONS, type Kit, type RowItem } from "./kit";

const FACES: { role: WallFaceRole; title: string }[] = [{ role: "interior", title: "Interior" }, { role: "exterior", title: "Exterior" }];
const same = <T>(values: T[]): boolean => values.every((v) => JSON.stringify(v) === JSON.stringify(values[0]));

// ---------- Wall Type & Assembly > Layers ----------

/** The ordered layers of the assembly and their thicknesses, exterior side first, with the total. Read-only: the thickness follows from them. */
export function layersBlock(kit: Kit, walls: WallElement[]): HTMLElement {
  const lists = walls.map((w) => wallLayers(w));
  if (!same(lists)) return kit.subsection("layers", "Layers", [kit.note("The selected walls have different assemblies. Select one wall to see its layers.")]);
  const why = "A layer of the assembly. Choose another assembly (or stud size) to change it.";
  // With one wall selected each layer's name is a link to the layer on its own (a part of the wall, like a face or a stud).
  const label = (text: string, i: number): string | Node => (walls.length === 1 ? kit.partLink(text, partName({ kind: "layer", index: i }), `Show layer ${i + 1} on its own`) : text);
  const items: RowItem[] = lists[0].map((layer, i) => [label(`${i + 1}. ${layer.name}`, i), kit.fixedField(kit.small(layer.thickness), `Layer ${i + 1}: ${layer.name}`, `${LAYER_ROLE_LABELS[layer.role] ?? layer.role}. ${why}`), "read-only layer"]);
  items.push(["Total thickness", kit.fixedField(kit.small(layersThickness(lists[0])), "Total thickness", "The sum of the layers"), "read-only total"]);
  const list = kit.rows(items);
  list.classList.add("layers");
  return kit.subsection("layers", "Layers", [list, kit.note("Exterior side first. The wall's thickness is the sum of its layers.")]);
}

// ---------- Faces > finish regions ----------

/** Why a band from..to cannot be a finish region of this face (ignoring the region being edited), or null. */
function regionProblem(kit: Kit, wall: WallElement, role: WallFaceRole, from: number, to: number, ignoreId?: string): string | null {
  if (from < 0) return "From cannot be below the bottom of the wall.";
  if (!(to > from)) return "To must be higher than From.";
  if (to > wall.height + 1e-9) return `the wall is only ${kit.len(wall.height)} high.`;
  const clash = wall.faces[role].regions.find((r) => r.id !== ignoreId && from < r.to - 1e-9 && to > r.from + 1e-9);
  return clash ? `that would overlap ${clash.name} (${kit.len(clash.from)} to ${kit.len(clash.to)}). Regions of a face cannot overlap.` : null;
}

/** The finish regions of one face: bands with their own finish (tile below 4 ft, paint above). Each can be edited and removed; one can be added. */
export function regionsBlock(kit: Kit, wall: WallElement, role: WallFaceRole): HTMLElement {
  const { doc, units } = kit.editor;
  const face = wall.faces[role];
  const box = el("div", "regions");
  box.dataset.regions = role;
  const head = el("div", "list-head");
  head.append(el("span", "list-title", "Finish regions"));
  head.append(kit.iconButton(ICONS.plus, "Add region", () => {
    // Ceramic tile on the first 4 ft (1.2 m); if that is taken, the same height above the highest region.
    const span = Math.min(units === "imperial" ? 1.2192 : 1.2, wall.height);
    const from = face.regions.length ? Math.max(...face.regions.map((r) => r.to)) : 0;
    const to = Math.min(from + span, wall.height);
    const problem = regionProblem(kit, wall, role, from, to);
    if (problem) { kit.notify(`Add region: there is no room left above the regions of this face.`, true); return; }
    const tile = doc.materials.find((m) => m.pattern === "tile") ?? getMaterial(doc, face.materialId);
    const region = addFinishRegion(wall, role, { from, to, materialId: tile?.id ?? face.materialId });
    region.name = tile ? `${tile.name} ${/(\d+)$/.exec(region.id)?.[1] ?? ""}`.trim() : region.name;
    kit.commit();
  }, "add-region"));
  box.append(head);
  if (!face.regions.length) box.append(kit.note("None: the whole face has the finish above. Add a region for a band with its own finish, such as tile below 4 ft."));
  const ordered = [...face.regions].sort((a, b) => a.from - b.from);
  for (const region of ordered) box.append(regionCard(kit, wall, role, region));
  return box;
}

function regionCard(kit: Kit, wall: WallElement, role: WallFaceRole, region: FinishRegion): HTMLElement {
  const { doc } = kit.editor;
  const card = el("div", "region");
  card.dataset.region = region.id;
  const bound = (key: "from" | "to", label: string) => kit.lengthField(`${region.name} ${label}`, region[key], (m) => { region[key] = m; },
    (m) => regionProblem(kit, wall, role, key === "from" ? m : region.from, key === "to" ? m : region.to, region.id));
  const name = kit.textField(`${region.name} name`, region.name, (text) => { if (text) region.name = text; });
  name.classList.add("name-field");
  const top = el("div", "region-top");
  top.append(name, kit.iconButton(ICONS.cross, `Remove ${region.name}`, () => { removeFinishRegion(wall, role, region.id); kit.commit(); }, "remove"));
  const material = getMaterial(doc, region.materialId);
  card.append(top,
    kit.rows([["From", bound("from", "From")], ["To", bound("to", "To")]], true),
    kit.rows([
      ["Material", kit.choice(`${region.name} material`, doc.materials.map((m) => ({ value: m.id, label: m.name })), region.materialId, (v) => { region.materialId = v; region.color = null; kit.commit(); })],
      ["Color", kit.colorPicker(`${region.name} color`, region.color ?? "", material?.color ?? "#cccccc", (v) => { region.color = v || null; kit.commit(); })],
    ]));
  return card;
}

// ---------- Boundaries & Exposure ----------

/** What each face adjoins (chips, with a drop-down that adds one), how much moisture it sees, and a wet band of it. */
export function boundariesSection(kit: Kit, walls: WallElement[]): HTMLElement {
  const parts: Node[] = FACES.map(({ role, title }) => {
    const block = kit.subsection(`boundary-${role}`, title, boundaryContent(kit, walls, role), { extraClass: role });
    block.dataset.face = role;
    return block;
  });
  parts.push(kit.note("Exposure and wet areas will drive moisture details when foundations come."));
  return kit.collapsible("boundaries", "Boundaries & Exposure", parts);
}

/** One face's boundary: what it adjoins, then its exposure and wet band. (Also what a face shown on its own reports.) */
export function boundaryContent(kit: Kit, walls: WallElement[], role: WallFaceRole): Node[] {
  if (walls.length === 1) return [adjoinsEditor(kit, walls[0], role), kit.fieldRows(walls, boundaryFields(role))];
  const box = el("div", "adjoins");
  const head = el("div", "adjoins-head");
  head.append(el("span", "list-title", "Adjoins"), kit.note("Select one wall to edit what its faces adjoin."));
  box.append(head);
  return [box, kit.fieldRows(walls, boundaryFields(role))];
}

/**
 * The spaces a face adjoins: the title with, to its right and on to the box's edge, the drop-down that adds
 * one; under them the spaces as chips with a remove mark.
 */
function adjoinsEditor(kit: Kit, wall: WallElement, role: WallFaceRole): HTMLElement {
  const boundary = wall.boundaries[role];
  const editor = el("div", "adjoins");
  editor.dataset.adjoins = role;
  const head = el("div", "adjoins-head");
  head.append(el("span", "list-title", "Adjoins"));
  const box = el("div", "chips");
  for (const key of boundary.adjoins) {
    const label = labelOf(ADJOINING, key);
    const chip = el("span", "chip", label);
    chip.dataset.space = key;
    chip.append(kit.iconButton(ICONS.cross, `Remove ${label}`, () => { boundary.adjoins = boundary.adjoins.filter((k) => k !== key); kit.commit(); }, "chip-remove"));
    box.append(chip);
  }
  if (!boundary.adjoins.length) box.append(kit.note("Nothing yet."));
  // offer what the face does not list yet
  const missing = opts(ADJOINING).filter((o) => !boundary.adjoins.includes(o.value));
  const add = kit.choice(`Add what the ${role} face adjoins`, missing, "", (key) => { boundary.adjoins.push(key); kit.commit(); }, missing.length ? "Add\u2026" : "All listed");
  add.classList.add("adjoins-add");
  if (!missing.length) add.querySelector("button")!.disabled = true;
  head.append(add);
  editor.append(head, box);
  return editor;
}

// ---------- Connections & Ends ----------

function meetingText(m: EndMeeting): string {
  if (m.kind === "corner") return `Corner with ${m.walls.map(displayName).join(", ")}`;
  if (m.kind === "t-junction") return `T-junction into ${displayName(m.wall)}`;
  return "Free end";
}

/** What was found at each end of the wall (read-only), then how corners, T-junctions, free ends, the bottom and the top are to be made. */
export function connectionsSection(kit: Kit, walls: WallElement[]): HTMLElement {
  const { doc } = kit.editor;
  const parts: Node[] = [];
  if (walls.length === 1) {
    const wall = walls[0];
    const found = (label: string, text: string): RowItem => [label, el("span", "field-text found", text), "found"];
    const items: RowItem[] = [found("Start", meetingText(endMeeting(doc, wall, "start"))), found("End", meetingText(endMeeting(doc, wall, "end")))];
    const along = junctionsAlong(doc, wall).filter((j) => j.at < wallLength(wall));
    if (along.length) items.push(found("Along", along.map((j) => `${displayName(j.wall)} at ${kit.len(j.at)}`).join(", ")));
    const list = kit.rows(items);
    list.classList.add("found-list");
    parts.push(kit.subsection("ends", "Found at the Ends", [list, kit.note("Worked out from the drawing: a shared end point is a corner; an end on the side of another wall is a T-junction.")]));
  }
  parts.push(kit.subsection("behavior", "Behavior & Finish", [kit.fieldRows(walls, CONNECTION_FIELDS),
    kit.note("Recorded with the wall. Corners are still drawn with the generated fill.")]));
  return kit.collapsible("connections", "Connections & Ends", parts);
}
