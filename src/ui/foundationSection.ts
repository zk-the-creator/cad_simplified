// Property Inspector for a foundation: its sections, grouped the way U.S. foundation plans are (the foundation as a
// whole, its footprint, its elevations, then slab, perimeter wall, footings & supports, the type's own section,
// access & penetrations, and what it supports). A section or field the foundation's type does not have is left out
// (FOUNDATION_TYPES[type].has); with several foundations selected only what they share is shown, and nothing
// type-specific. Also: an access's item (the same in the list and in its own pane) and a foundation PART on its
// own (foundationPart.ts names: "Perimeter Footing", "Foundation Wall" ...).
import type { AccessElement, AccessType, BuildingElement, FoundationElement, PlanPoint, WallElement } from "../document/types";
import {
  ACCESS_TYPE_ORDER, ACCESS_TYPES, accessesOf, accessTypesFor, addBeam, addInteriorFooting, addPad, addPier, facing, footprintArea, footprintBounds, footprintEdges,
  footprintPerimeter, FOUNDATION_TYPES, defaultPierHeight, padPier, pavementFall, pavementRun, insertCorner, ventPositions, moveFootprintCorner, pierLevels, relayoutPiers, removeCorner, removeSupport, setEdgeName,
  supportOffsets, type SupportOffset,
} from "../document/foundations";
import { displayName, getElement, getStory } from "../document/document";
import { moveElement } from "../document/move";
import { formatArea } from "../units";
import { foundationSection } from "../geometry/foundationSection";
import type { FieldContext } from "./fields";
import {
  ACCESS_TYPE_FIELD, accessPanes, BASEMENT_FIELDS, CRAWLSPACE_FIELDS, ELEVATION_FIELDS, FOOTING_FIELDS, GENERAL_FIELDS, gradeReport, hasFeature,
  PAVEMENT_FIELDS, PIER_FIELDS, SLAB_FIELDS, THICKENED_EDGE_FIELDS, typeText, WALL_FIELDS,
} from "./foundationFields";
import { FOUNDATION_PART_KINDS, foundationPartName, type FoundationPart } from "./foundationParts";
import { sectionSvg } from "./foundationPreview";
import { flagOf, problemNotes } from "./openingSection";
import { el, ICONS, type Kit, type RowItem } from "./kit";
import type { ChoiceField, Field } from "./fields";
import type { Problem } from "../document/rules";
import { placeProblems, worst, type PlacedProblems } from "./foundationProblems";

/** The folding sections of a foundation's pane (what "Collapse all" folds), in order. */
export const FOUNDATION_SECTIONS = ["fd-foundation", "fd-footprint", "fd-elevation", "fd-slab", "fd-wall", "fd-footings", "fd-thickened", "fd-crawlspace", "fd-basement", "fd-pavement", "fd-piers", "fd-access", "fd-support"];


/** Which edge the section preview cuts across, per foundation (kept while the editor is open). */
const previewEdge = new Map<string, string>();

const IN = 0.0254;
/** Support offsets under this read as flush (the rules warn above 1/4 in). */
const FLUSH = IN / 4;


const boundsOf = (f: FoundationElement) => footprintBounds(f);
const centerOf = (f: FoundationElement): PlanPoint => footprintBounds(f).center;

// ---------- the foundation's pane ----------

/** Every section of the pane after the heading and Location, for one foundation or several. */
export function foundationSections(kit: Kit, foundations: FoundationElement[]): Node[] {
  if (foundations.length !== 1) return sharedSections(kit, foundations);
  const f = foundations[0];
  const pc = paneProblems(kit, f);
  const parts: Node[] = [];
  // the foundation's own problems first (errors, then warnings); each is also in the section it concerns
  if (pc.placed.all.length) {
    const top = el("div", "problem-notes");
    top.append(...notesOf(kit, pc.placed.all));
    parts.push(top);
  }
  parts.push(
    generalSection(kit, f, pc),
    footprintSection(kit, f, pc),
    elevationSection(kit, [f], pc),
  );
  if (hasFeature(f, "slab")) parts.push(section(kit, pc, "fd-slab", hasFeature(f, "pavement") ? "Slab (Pavement)" : hasFeature(f, "basement") ? "Slab (Basement Floor)" : "Slab",
    () => [fieldRowsOf(kit, f, SLAB_FIELDS, pc)]));
  if (hasFeature(f, "wall")) parts.push(section(kit, pc, "fd-wall", "Perimeter Wall", () => [
    fieldRowsOf(kit, f, WALL_FIELDS, pc),
    kit.note("The same all the way around; click a wall in the view to see one side on its own."),
  ]));
  if (hasFeature(f, "footing") || hasFeature(f, "supports")) parts.push(footingsSection(kit, f, pc));
  const own = typeSection(kit, f, pc);
  if (own) parts.push(own);
  if (hasFeature(f, "piers")) parts.push(piersSection(kit, f, pc));
  if (!hasFeature(f, "pavement") || accessesOf(kit.editor.doc, f.id).length) parts.push(accessesSection(kit, f));
  if (!hasFeature(f, "pavement")) parts.push(supportSection(kit, f));
  return parts;
}

/** Several foundations: the general fields they share (a value they differ in shows Mixed) - no type-specific controls. */
function sharedSections(kit: Kit, foundations: FoundationElement[]): Node[] {
  const { doc } = kit.editor;
  const types = new Set(foundations.map((f) => f.foundationType));
  const stories = new Set(foundations.map((f) => f.storyId));
  const story = stories.size === 1 ? getStory(doc, foundations[0].storyId) : undefined;
  const general = kit.collapsible("fd-foundation", "Foundation", [kit.subsection("fd-general", "General", [kit.rows([
    ["Foundation type", types.size === 1 ? el("span", "field-text", typeText(foundations[0].foundationType)) : el("span", "mixed", "Mixed")],
    ["Reference story", story ? kit.storyLink(story) : el("span", "mixed", "Mixed")],
  ])]), kit.note("Several foundations are selected: only the settings they share are shown. Select one to see its footprint, its parts and its type's own settings.")]);
  return [general, elevationSection(kit, foundations)];
}

// ----- the foundation's own problems, in the sections they concern -----

/** What the rules found about the foundation, sorted into its pane, and the fields drawn so far (a problem whose field is not drawn goes to its section's top). */
interface PaneProblems { placed: PlacedProblems; shown: Set<string> }

const paneProblems = (kit: Kit, f: FoundationElement): PaneProblems => ({ placed: placeProblems(kit.problems(), f), shown: new Set() });

/** Red notes for errors, amber for warnings. */
const notesOf = (kit: Kit, list: Problem[]): HTMLElement[] => list.map((p) => kit.note(p.message, p.severity === "error" ? "problem" : "warning"));

/** The flag for a section's head: its worst problem, and a title that says what it is. */
const flagFor = (list: Problem[]) => {
  const flag = worst(list);
  return flag ? { flag, flagTitle: list.map((p) => p.message).join("\n") } : {};
};

/** A foundation's fields, with what the rules found about each under it. */
function fieldRowsOf(kit: Kit, f: FoundationElement, fields: Field<FoundationElement>[], pc?: PaneProblems): HTMLElement {
  if (!pc) return kit.fieldRows([f], fields);
  const ctx = { doc: kit.editor.doc };
  for (const x of fields) if (!x.when || x.when(f, ctx)) pc.shown.add(x.key);
  return kit.fieldRows([f], fields, undefined, (key) => notesOf(kit, pc.placed.field(key)));
}

/**
 * A section of the foundation's pane: flagged "!" when the rules found something there; what belongs to none of
 * its fields drawn (or to a field it does not show) is noted at its top. (The parts are made first, so the fields
 * they draw are known.)
 */
function section(kit: Kit, pc: PaneProblems | undefined, name: string, title: string, parts: () => Node[], extra?: HTMLElement): HTMLElement {
  const content = parts();
  if (!pc) return kit.collapsible(name, title, content, extra);
  const here = pc.placed.section(name);
  const atTop = here.filter((p) => {
    const at = pc.placed.place(p);
    return !at.support && (!at.field || !pc.shown.has(at.field));
  });
  return kit.collapsible(name, title, [...notesOf(kit, atTop), ...content], extra, flagFor(here));
}

function generalSection(kit: Kit, f: FoundationElement, pc?: PaneProblems): HTMLElement {
  const { doc } = kit.editor;
  const story = getStory(doc, f.storyId);
  const type = FOUNDATION_TYPES[f.foundationType];
  const rows = kit.rows([
    ["Name", kit.textField("Name", displayName(f), (text) => { f.name = text || undefined; })],
    ["Foundation type", el("span", "field-text", typeText(f.foundationType))],
    ["Reference story", story ? kit.storyLink(story) : el("span", "mixed", "Not on a story")],
  ]);
  // the preset names are long ("8 in CMU Crawlspace, 24 in Clearance, 16 x 8 in Footing"): its own line, full width
  const general = GENERAL_FIELDS.find((x) => x.key === "assembly")! as ChoiceField<FoundationElement>;
  // a new preset changes sizes in sections that are likely folded: open the ones it changed (the others stay as they are)
  const preset: ChoiceField<FoundationElement> = {
    ...general,
    set: (target, v, ctx) => {
      const before = structuredClone(target);
      general.set!(target, v, ctx);
      kit.unfold(changedSections(before, target));
    },
  };
  const stack = el("div", "stack-field");
  stack.append(el("span", "stack-label", "Assembly preset"), kit.fieldControl([f], preset), kit.note(typeof preset.note === "string" ? preset.note : ""));
  return section(kit, pc, "fd-foundation", "Foundation", () => [
    kit.subsection("fd-general", "General", [rows, kit.note(type.description), stack]),
    previewBlock(kit, f),
  ]);
}

/** The part of a foundation each section of its pane shows (for telling which ones a preset changed). */
const SECTION_DATA: [section: string, shown: (f: FoundationElement) => boolean, data: (f: FoundationElement) => unknown][] = [
  ["fd-elevation", () => true, (f) => f.elevation],
  ["fd-slab", (f) => hasFeature(f, "slab"), (f) => f.slab],
  ["fd-wall", (f) => hasFeature(f, "wall"), (f) => f.wall],
  ["fd-footings", (f) => hasFeature(f, "footing") || hasFeature(f, "supports"), (f) => [f.footing, f.supports]],
  ["fd-thickened", (f) => f.foundationType === "slab-thickened-edge", (f) => f.thickenedEdge],
  ["fd-crawlspace", (f) => f.foundationType === "crawlspace", (f) => f.crawlspace],
  ["fd-basement", (f) => f.foundationType === "basement", (f) => f.basement],
  ["fd-pavement", (f) => f.foundationType === "pavement", (f) => f.pavement],
  ["fd-piers", (f) => hasFeature(f, "piers"), (f) => [f.piers, f.footing]],
];

/**
 * The sections of the pane whose values changed from `before` to `after` (an assembly preset was chosen): those
 * the foundation now shows and whose values differ - all of them when its type changed (they are new to it).
 */
export function changedSections(before: FoundationElement, after: FoundationElement): string[] {
  const typeChanged = before.foundationType !== after.foundationType;
  return SECTION_DATA.filter(([name, shown, data]) => shown(after) && ((typeChanged && name !== "fd-elevation") || JSON.stringify(data(before)) !== JSON.stringify(data(after))))
    .map(([name]) => name);
}

/** The section preview: a cut across one edge of the foundation (chosen here), drawn from the geometry's section data. */
function previewBlock(kit: Kit, f: FoundationElement): HTMLElement {
  const { doc } = kit.editor;
  const edges = footprintEdges(f);
  let edgeId = previewEdge.get(f.id);
  if (!edges.some((e) => e.id === edgeId)) edgeId = undefined;
  const content: Node[] = [];
  let section: ReturnType<typeof foundationSection> = null;
  try { section = foundationSection(doc, f, edgeId); } catch (error) {
    content.push(kit.note(`The section cannot be drawn: ${(error as Error).message}`));
  }
  const picker = kit.choice("Section across", edges.map((e) => ({ value: e.id, label: e.name })), section?.edgeId ?? edgeId ?? "", (v) => { previewEdge.set(f.id, v); kit.redraw(); });
  content.unshift(kit.rows([["Across", picker]]));
  if (section) {
    const figure = el("div", "section-preview");
    // (on the drawing, metric values to the centimeter: "0.61 m", not "0.6096 m" - the rows under it are exact)
    const short = kit.editor.units === "metric" ? (m: number) => `${Number(m.toFixed(2))} m` : (m: number) => kit.len(m);
    const extras = hasFeature(f, "pavement") ? { pavement: { thickness: f.slab.thickness, slope: f.pavement.slope, fall: pavementFall(f) } } : {};
    figure.innerHTML = sectionSvg(section, { len: (m) => kit.len(m), small: (m) => kit.small(m), short }, "fsec", extras);
    // a part in the drawing (or its name) is a link to it on its own, like the parts in the view
    figure.addEventListener("click", (e) => {
      const part = (e.target as Element).closest?.("[data-part]")?.getAttribute("data-part");
      if (part) kit.editor.focusPart(part);
    });
    content.push(figure);
    if (section.dims.length) content.push(kit.reportRows(section.dims.map((d) => [d.label, kit.len(Math.abs(d.value))] as [string, string])));
    if (hasFeature(f, "pavement")) content.push(kit.reportRows(pavementReport(kit, f).map(([label, value]) => [label, value] as [string, string])));
    const wall = section.wallAbove;
    if (wall && section.offset !== null && Math.abs(section.offset) > FLUSH) content.push(kit.note(wall.message ?? offsetText(kit, section.offset), wall.overhang ? "warning" : undefined));
  }
  content.push(kit.note("Left is outside, right is inside. Grade (brown) is the outdoor ground; the dashed blue line is the reference story's floor."));
  return kit.subsection("fd-preview", "Section", content);
}

/** "The wall's outer face extends 2 in beyond the edge" / "... sits 1 in inside the edge". */
function offsetText(kit: Kit, offset: number): string {
  return offset > 0 ? `The wall above extends ${kit.small(offset)} beyond its support.` : `The wall above sits ${kit.small(-offset)} in from the edge.`;
}

// ----- Footprint -----

function footprintSection(kit: Kit, f: FoundationElement, pc?: PaneProblems): HTMLElement {
  const { doc } = kit.editor;
  const center = centerOf(f);
  const coord = (axis: "x" | "z") => kit.lengthField(`Position ${axis.toUpperCase()}`, center[axis], (m) =>
    moveElement(f, axis === "x" ? m - center.x : 0, axis === "z" ? m - center.z : 0, doc), siteCheck(kit));
  const position = kit.subsection("fd-position", "Position (center)", [
    kit.rows([["X", coord("x")], ["Z", coord("z")]], true),
    kit.note("Moving the foundation takes the walls it supports along."),
  ]);

  // Corners: one row each - the joints the Move Tool moves (its handles are at these outer corners)
  const list = el("div", "joint-list corner-list");
  f.footprint.forEach((c, i) => {
    const targeted = kit.editor.selectedJoint === String(i);
    const row = el("div", "joint-row" + (targeted ? " targeted" : ""));
    row.dataset.joint = String(i);
    const name = el("span", "joint-name", String(i + 1));
    name.title = targeted ? `Corner ${i + 1}: the corner the arrow keys move` : `Corner ${i + 1}`;
    const field = (axis: "x" | "z") => kit.lengthField(`Corner ${i + 1} ${axis.toUpperCase()}`, c[axis], (m) =>
      moveFootprintCorner(doc, f, i, { x: axis === "x" ? m : c.x, z: axis === "z" ? m : c.z }), siteCheck(kit));
    const remove = kit.iconButton(ICONS.cross, `Remove corner ${i + 1}`, () => {
      if (removeCorner(doc, f, i) && kit.commit()) kit.notify(`Removed corner ${i + 1}`);
    }, "remove");
    remove.disabled = f.footprint.length <= 3;
    if (remove.disabled) remove.title = "A footprint needs at least 3 corners";
    row.append(name, kit.rows([["X", field("x")], ["Z", field("z")]], true), remove);
    list.append(row);
  });
  const corners = kit.subsection("fd-corners", "Corners", [list, kit.note("Corners run counter-clockwise seen from above, on the outside face. The walls on the two edges of a corner follow it.")]);

  const b = boundsOf(f);
  const dimensions = kit.subsection("fd-dimensions", "Dimensions", [kit.reportRows([
    ["Area", formatArea(footprintArea(f), kit.editor.units)],
    ["Perimeter", kit.len(footprintPerimeter(f))],
    ["Overall", `${kit.len(b.maxX - b.minX)} \u00d7 ${kit.len(b.maxZ - b.minZ)}`],
  ])]);

  // Edges: name (editable), length, and a link to the edge on its own; + splits it in two at its middle
  const edgeList = el("div", "edge-list");
  for (const e of footprintEdges(f)) {
    const row = el("div", "edge-row");
    row.dataset.edge = e.id;
    const name = kit.textField(`Name of edge ${e.index + 1}`, e.name, (text) => setEdgeName(f, e.id, text));
    name.title = `Edge ${e.index + 1} (faces ${facing(e.outward).toLowerCase()}) - type a name, or clear it for the default`;
    const length = el("span", "edge-length", kit.len(e.length));
    length.title = "Length along the outside face";
    const split = kit.iconButton(ICONS.plus, `Add a corner in the middle of ${e.name}`, () => {
      insertCorner(doc, f, e.id, e.mid);
      if (kit.commit()) kit.notify(`Split ${e.name} in two: move the new corner to reshape the footprint`);
    }, "add-corner");
    const show = kit.partLink("\u2192", foundationPartName({ kind: "edge", edgeId: e.id }), `Show ${e.name} on its own`);
    show.classList.add("edge-show");
    row.append(name, length, split, show);
    edgeList.append(row);
  }
  const edges = kit.subsection("fd-edges", "Edges", [edgeList, kit.note("Each edge keeps its id while the footprint changes, so what is placed on it (a window, a wall) stays with it.")]);
  return section(kit, pc, "fd-footprint", "Footprint", () => [position, corners, dimensions, edges]);
}

const siteCheck = (kit: Kit) => (m: number): string | null => (Math.abs(m) > 10000 ? `enter a coordinate between ${kit.len(-10000)} and ${kit.len(10000)}.` : null);


// ----- Elevation -----

function elevationSection(kit: Kit, foundations: FoundationElement[], pc?: PaneProblems): HTMLElement {
  const { doc } = kit.editor;
  const stories = new Set(foundations.map((f) => f.storyId));
  const story = stories.size === 1 ? getStory(doc, foundations[0].storyId) : undefined;
  const parts: Node[] = [
    kit.rows([["Reference story", story ? kit.storyLink(story) : el("span", "mixed", "Mixed")]]),
    foundations.length === 1 ? fieldRowsOf(kit, foundations[0], ELEVATION_FIELDS, pc) : kit.fieldRows(foundations, ELEVATION_FIELDS),
  ];
  if (foundations.length === 1) {
    const g = gradeReport(foundations[0], doc);
    parts.push(kit.reportRows([
      ["Top above grade", kit.len(g.above), "From grade up to the foundation's top (negative: the top is below grade)"],
      ["Reaches below grade", kit.len(g.below), "From grade down to the foundation's lowest point"],
    ]));
  }
  parts.push(kit.note("Every elevation here is measured from the project's zero level (the datum), like a story's Base Elevation - except Vertical offset, measured from the reference story's floor."));
  return section(kit, pc, "fd-elevation", "Elevation", () => parts);
}

// ----- Footings & Supports -----

function footingsSection(kit: Kit, f: FoundationElement, pc?: PaneProblems): HTMLElement {
  const parts: Node[] = [];
  if (hasFeature(f, "footing")) {
    parts.push(kit.subsection("fd-continuous", "Continuous Footing", [fieldRowsOf(kit, f, FOOTING_FIELDS, pc)],
      { part: f.footprint[0] ? foundationPartName({ kind: "footing", edgeId: f.footprint[0].edgeId }) : undefined }));
  }
  if (hasFeature(f, "supports")) {
    parts.push(supportList(kit, f, "interior-footing", "Interior Footings", f.supports.paths.map((p) => p.id), "Add an interior footing (under a bearing line)", () => {
      const b = boundsOf(f), c = centerOf(f), inset = f.footing.width || 0.4;
      const across = b.maxX - b.minX >= b.maxZ - b.minZ;
      return addInteriorFooting(f, across ? { x: b.minX + inset, z: c.z } : { x: c.x, z: b.minZ + inset }, across ? { x: b.maxX - inset, z: c.z } : { x: c.x, z: b.maxZ - inset }).id;
    }, pc));
    parts.push(supportList(kit, f, "pad", "Footing Pads", f.supports.pads.map((p) => p.id), "Add an isolated footing pad", () => addPad(f, centerOf(f)).id, pc));
  }
  return section(kit, pc, "fd-footings", "Footings & Supports", () => parts);
}

type SupportKind = "interior-footing" | "pad" | "pier" | "beam";

/** A list of interior supports (footing paths, pads, piers, beams): one box each with its fields and a remove button, and an Add button. */
function supportList(kit: Kit, f: FoundationElement, kind: SupportKind, title: string, ids: string[], addTitle: string, add: () => string, pc?: PaneProblems): HTMLElement {
  // (piers come by the dozen: a compact row each - where it stands; its overrides are in its own pane)
  const list = el("div", kind === "pier" ? "joint-list pier-list" : "support-list");
  const problemsOf = (id: string) => pc?.placed.support(id) ?? [];
  ids.forEach((id, i) => list.append(kind === "pier" ? pierRow(kit, f, id, i, problemsOf(id)) : supportBox(kit, f, kind, id, i, problemsOf(id))));
  const mine = ids.flatMap(problemsOf);
  const addButton = el("button", "add-row", "Add");
  addButton.type = "button";
  addButton.title = addTitle;
  addButton.dataset.add = kind;
  addButton.addEventListener("click", () => {
    const id = add();
    if (kit.commit()) { kit.notify(`Added ${FOUNDATION_PART_KINDS[kind].label} ${ids.length + 1}`); void id; }
  });
  // (a pier's row is too small for a note: what the rules found about the piers is written over the list)
  const content: Node[] = kind === "pier" ? notesOf(kit, mine) : [];
  if (ids.length) content.push(list); else content.push(kit.note("None."));
  content.push(addButton);
  return kit.subsection(`fd-${kind}`, title, content, flagFor(mine));
}

/** One pier in the list: its name (a link to it on its own, where its overrides are), where it stands, a mark if it has overrides, and a remove button. */
function pierRow(kit: Kit, f: FoundationElement, id: string, index: number, problems: Problem[] = []): HTMLElement {
  const pier = f.piers.positions.find((p) => p.id === id)!;
  const row = el("div", "joint-row pier-row");
  row.dataset.support = id;
  const label = `Pier ${index + 1}`;
  const link = kit.partLink(String(index + 1), foundationPartName({ kind: "pier", id }), `Show ${label} on its own (its size, height and shape can differ from the others there)`);
  const field = (axis: "x" | "z") => kit.lengthField(`${label} ${axis.toUpperCase()}`, pier.point[axis], (m) => { pier.point[axis] = m; }, siteCheck(kit));
  row.append(link, kit.rows([["X", field("x")], ["Z", field("z")]], true));
  const overridden = pier.size !== undefined || pier.height !== undefined || pier.shape !== undefined;
  const mark = el("span", "override-mark" + (overridden ? " on" : ""), overridden ? "\u2731" : "");
  if (overridden) mark.title = "Has its own size, height or shape";
  const flag = worst(problems);
  if (flag) { row.classList.add(flag); row.title = problems.map((p) => p.message).join("\n"); }
  row.append(mark, kit.iconButton(ICONS.trash, `Remove ${label}`, () => { removeSupport(f, id); if (kit.commit()) kit.notify(`Removed ${label}`); }, "remove"));
  return row;
}

/** One interior support's box: its name as a link to it on its own, its fields, and a remove button. */
function supportBox(kit: Kit, f: FoundationElement, kind: SupportKind, id: string, index: number, problems: Problem[] = []): HTMLElement {
  const box = el("div", "region support");
  box.dataset.support = id;
  const label = `${FOUNDATION_PART_KINDS[kind].label} ${index + 1}`;
  const top = el("div", "region-top");
  const link = kit.partLink(label, foundationPartName({ kind, id }));
  const remove = kit.iconButton(ICONS.trash, `Remove ${label}`, () => {
    removeSupport(f, id);
    if (kit.commit()) kit.notify(`Removed ${label}`);
  }, "remove");
  top.append(link);
  const flag = worst(problems);
  if (flag) { const mark = el("span", `item-flag ${flag}`, "!"); mark.title = problems.map((p) => p.message).join("\n"); top.append(mark); }
  top.append(el("span", "sub-line"), remove);
  box.append(top, ...notesOf(kit, problems), ...supportFields(kit, f, kind, id));
  return box;
}

/** The fields of one interior support (also its own pane's). */
export function supportFields(kit: Kit, f: FoundationElement, kind: SupportKind, id: string): Node[] {
  const point = (label: string, p: PlanPoint) => {
    const field = (axis: "x" | "z") => kit.lengthField(`${label} ${axis.toUpperCase()}`, p[axis], (m) => { p[axis] = m; }, siteCheck(kit));
    return kit.rows([[`${label} X`, field("x")], ["Z", field("z")]], true);
  };
  const size = (label: string, value: number, set: (m: number) => void, min: number) =>
    [label, kit.lengthField(label, value, set, (m) => (m < min ? `enter at least ${kit.small(min)}.` : m > 3 ? `enter at most ${kit.small(3)}.` : null), true)] as RowItem;
  switch (kind) {
    case "interior-footing": {
      const path = f.supports.paths.find((p) => p.id === id);
      if (!path) return [kit.note("This footing was not found.")];
      return [point("From", path.from), point("To", path.to), kit.rows([
        size("Width", path.width, (m) => { path.width = m; }, 6 * IN),
        size("Thickness", path.thickness, (m) => { path.thickness = m; }, 4 * IN),
      ])];
    }
    case "pad": {
      const pad = f.supports.pads.find((p) => p.id === id);
      if (!pad) return [kit.note("This pad was not found.")];
      return [point("At", pad.point), kit.rows([
        size("Width", pad.width, (m) => { pad.width = m; }, 6 * IN),
        size("Thickness", pad.thickness, (m) => { pad.thickness = m; }, 4 * IN),
      ])];
    }
    case "pier": {
      const pier = f.piers.positions.find((p) => p.id === id);
      if (!pier) return [kit.note("This pier was not found.")];
      // an override is blank until typed; clearing it goes back to the foundation's own size
      const override = (label: string, key: "size" | "height", small: boolean) => {
        const input = kit.lengthField(label, pier[key] ?? null, (m) => { pier[key] = m; }, (m) => (m <= 0 ? "enter a positive length." : null), small);
        const typical = key === "height" ? defaultPierHeight(f) : f.piers.size;
        input.placeholder = `${small ? kit.small(typical) : kit.len(typical)} (default)`;
        const wrap = el("div", "override");
        wrap.append(input);
        if (pier[key] !== undefined) wrap.append(kit.iconButton(ICONS.reset, `Back to the foundation's ${label.toLowerCase()}`, () => { delete pier[key]; kit.commit(); }, "reset"));
        return [label, wrap] as RowItem;
      };
      const shape = kit.choice("Shape", [{ value: "", label: `Default (${f.piers.shape === "round" ? "Round" : "Square"})` }, { value: "square", label: "Square" }, { value: "round", label: "Round" }],
        pier.shape ?? "", (v) => { if (v) pier.shape = v as "square" | "round"; else delete pier.shape; kit.commit(); });
      return [point("At", pier.point), kit.rows([override("Size", "size", true), override("Height", "height", false), ["Shape", shape]])];
    }
    case "beam": {
      const beam = f.piers.beams.find((b) => b.id === id);
      if (!beam) return [kit.note("This beam was not found.")];
      return [point("From", beam.from), point("To", beam.to)];
    }
  }
}

// ----- the type's own section -----

function typeSection(kit: Kit, f: FoundationElement, pc?: PaneProblems): HTMLElement | null {
  switch (f.foundationType) {
    case "slab-thickened-edge":
      return section(kit, pc, "fd-thickened", "Thickened Edge", () => [fieldRowsOf(kit, f, THICKENED_EDGE_FIELDS, pc),
        kit.note("A monolithic slab: its perimeter is poured deeper than its interior, in one piece.")]);
    case "crawlspace":
      return section(kit, pc, "fd-crawlspace", "Crawlspace", () => [fieldRowsOf(kit, f, CRAWLSPACE_FIELDS, pc),
        kit.note("The wall-top elevation is under Perimeter Wall; the access opening under Access & Penetrations; the piers and girders under Girders & Piers; other interior footings under Footings & Supports.")]);
    case "basement":
      return section(kit, pc, "fd-basement", "Basement", () => [fieldRowsOf(kit, f, BASEMENT_FIELDS, pc),
        kit.note("Basement windows and doors are under Access & Penetrations.")]);
    case "pavement":
      return section(kit, pc, "fd-pavement", "Pavement", () => [fieldRowsOf(kit, f, PAVEMENT_FIELDS, pc), kit.reportRows(pavementReport(kit, f))]);
    default:
      return null;
  }
}

/** Piers & Beams (pier and beam) / Girders & Piers (a crawlspace's interior supports): the typical sizes, the piers, the beams. */
function piersSection(kit: Kit, f: FoundationElement, pc?: PaneProblems): HTMLElement {
  const crawl = f.foundationType === "crawlspace";
  const relayout = el("button", "text-button", "Lay out again");
  relayout.type = "button";
  relayout.title = `Place the piers and ${crawl ? "girders" : "beams"} again on a regular grid inside the footprint (drops the per-pier changes)`;
  relayout.addEventListener("click", () => { relayoutPiers(f); if (kit.commit()) kit.notify("Laid the piers and beams out again"); });
  return section(kit, pc, "fd-piers", crawl ? "Girders & Piers" : "Piers & Beams", () => [
    // (the sizes every pier and beam has unless one is given its own)
    kit.subsection("fd-pier-defaults", "Typical Sizes", [fieldRowsOf(kit, f, PIER_FIELDS, pc)]),
    supportList(kit, f, "pier", "Piers", f.piers.positions.map((p) => p.id), "Add a pier", () => addPier(f, centerOf(f)).id, pc),
    supportList(kit, f, "beam", crawl ? "Girders" : "Beams", f.piers.beams.map((b) => b.id), crawl ? "Add a girder" : "Add a beam", () => {
      const b = boundsOf(f), c = centerOf(f);
      return addBeam(f, { x: b.minX, z: c.z }, { x: b.maxX, z: c.z }).id;
    }, pc),
    relayout,
    kit.note("Click a pier's number to give it a size, height or shape of its own (marked \u2731); the Typical Sizes are what the others have."),
  ]);
}

/** A pavement's thickness, slope and fall, read-only (also under its section preview). */
export function pavementReport(kit: Pick<Kit, "len" | "small">, f: FoundationElement): [string, string, string?][] {
  const run = pavementRun(f);
  return [
    ["Thickness", kit.small(f.slab.thickness), "Under Slab (Pavement)"],
    ["Slope", `${Number((f.pavement.slope * 100).toFixed(2))} %`, "Its rise over run; set it above"],
    ["Fall", kit.len(pavementFall(f)), `How much lower its far side is than its high edge (${kit.len(run)} away)`],
  ];
}

// ----- Access & Penetrations -----


function accessesSection(kit: Kit, f: FoundationElement): HTMLElement {
  const accesses = accessesOf(kit.editor.doc, f.id);
  const problems = kit.problems();
  const parts: Node[] = [];
  for (const type of ACCESS_TYPE_ORDER) {
    const mine = accesses.filter((a) => a.type === type);
    if (!mine.length) continue;
    const items = mine.map((a) => kit.item(a.id, displayName(a), () => accessContent(kit, f, a, { typeRow: type !== "unlisted" }), {
      flag: flagOf(problems, a.id),
      extra: type === "unlisted" ? kit.fieldControl([a], ACCESS_TYPE_FIELD, accessCtx(kit, f)) : undefined,
    }));
    if (type === "unlisted") items.push(kit.note("Cut, but nothing in them yet: choose a type."));
    parts.push(kit.subsection(`access-${type}`, type === "unlisted" ? "Unlisted" : ACCESS_TYPES[type].plural, items));
  }
  if (!accesses.length) parts.push(kit.note("None. With the foundation selected, press Alt in the Foundation Tool to cut one into a foundation wall (or through the slab)."));
  const ids = new Set(accesses.map((a) => a.id));
  return kit.collapsible("fd-access", "Access & Penetrations", parts, undefined, flagFor(problems.filter((p) => ids.has(p.elementId))));
}

const accessCtx = (kit: Kit, f: FoundationElement): FieldContext => ({ doc: kit.editor.doc, foundation: f });


/**
 * Everything inside an access's item: what the rules found, the Type row, then Position & Dimensions (always) and
 * its type's own pane. The same in the foundation's list and in the access's own pane.
 */
export function accessContent(kit: Kit, f: FoundationElement, a: AccessElement, options: { typeRow?: boolean } = {}): Node[] {
  const ctx = accessCtx(kit, f);
  const parts: Node[] = [...problemNotes(kit, kit.problems(), a.id)];
  if (options.typeRow !== false) parts.push(kit.fieldRows([a], [ACCESS_TYPE_FIELD], ctx));
  if (a.type === "unlisted") parts.push(kit.note(unlistedNote(f, a)));
  else parts.push(kit.note(ACCESS_TYPES[a.type].description));
  const extra: Record<string, () => Node[]> = {};
  if (a.type === "basement-window" && a.basementWindow && a.basementWindow.well !== "none") {
    const well = kit.partLink("Window Well", foundationPartName({ kind: "well", id: a.id }), "Show the window well on its own");
    const links = el("span", "links");
    links.append(well);
    extra.window = () => [kit.rows([["Well", links]])];
  }
  parts.push(...kit.fieldPanes(a.id, a, accessPanes(a), ctx, extra));
  return parts;
}

/** What an unlisted cut can become, by where it is: through the slab only a utility sleeve; in a wall, what fits that foundation. */
export function unlistedNote(f: FoundationElement, a: AccessElement): string {
  const types = accessTypesFor(f, a.host).filter((t) => t !== "unlisted");
  const where = "slab" in a.host ? "through the slab" : "in the foundation wall";
  if (!types.length) return `Only the cut so far: nothing can be fitted ${where} of this foundation.`;
  const names = types.map((t) => ACCESS_TYPES[t].label.toLowerCase());
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}`;
  return types.length === 1
    ? `Only the cut so far ${where}: choose ${ACCESS_TYPES[types[0]].label} as its type to make it one.`
    : `Only the cut so far ${where}: choose a type to make it a ${list}.`;
}

// ----- Support -----

/** What the foundation supports: for each edge, the walls standing on it and how far their outer core face is from it. */
function supportSection(kit: Kit, f: FoundationElement): HTMLElement {
  const { doc } = kit.editor;
  const offsets = supportOffsets(doc).filter((o) => o.foundationId === f.id);
  const parts: Node[] = [];
  const list = el("div", "support-walls");
  for (const e of footprintEdges(f)) {
    const on = offsets.filter((o) => o.edgeId === e.id);
    const row = el("div", "support-row");
    row.dataset.edge = e.id;
    row.append(kit.partLink(e.name, foundationPartName({ kind: "edge", edgeId: e.id }), `Show ${e.name} on its own`));
    const walls = el("div", "support-wall-list");
    if (!on.length) walls.append(el("span", "note", "No wall"));
    for (const o of on) walls.append(supportLine(kit, o));
    row.append(walls);
    list.append(row);
  }
  parts.push(list);
  for (const o of offsets.filter((x) => x.message && x.overhang)) parts.push(kit.note(o.message!, "warning"));
  parts.push(kit.note("A wall placed along the perimeter stands with its outer core face on the edge; siding and trim do not move it. In the Foundation Tool, right-click the foundation for Place walls along perimeter."));
  const walls = new Set(offsets.map((o) => o.wallId));
  return kit.collapsible("fd-support", "Support", parts, undefined, flagFor(kit.problems().filter((p) => walls.has(p.elementId) && /^support-/.test(p.code))));
}

/** One supported wall: a link to it and its offset from the edge ("flush", "2 in over", "1 in in"). */
function supportLine(kit: Kit, o: SupportOffset): HTMLElement {
  const line = el("span", "support-wall");
  const wall = getElement(kit.editor.doc, o.wallId);
  if (wall) line.append(kit.elementLink(wall));
  line.append(el("span", "support-offset" + (o.overhang ? " over" : o.offset < -FLUSH ? " inside" : ""), offsetWords(kit, o.offset)));
  return line;
}

export function offsetWords(kit: Pick<Kit, "small">, offset: number): string {
  if (Math.abs(offset) <= FLUSH) return "flush";
  return offset > 0 ? `${kit.small(offset)} beyond` : `${kit.small(-offset)} inside`;
}

/** Position & Dimensions > Placement of a wall: the foundation edge it stands on (a link) and its offset, or None. */
export function wallSupportRows(kit: Kit, wall: WallElement): Node[] {
  const { doc } = kit.editor;
  const o = supportOffsets(doc).find((x) => x.wallId === wall.id);
  const foundation = o?.foundationId ? getElement(doc, o.foundationId) : wall.support ? getElement(doc, wall.support.foundationId) : undefined;
  if (!foundation || foundation.kind !== "foundation") {
    return [kit.rows([["Support", el("span", "field-text", "None")]])];
  }
  const edgeId = o?.edgeId ?? wall.support?.edgeId;
  const edge = footprintEdges(foundation).find((e) => e.id === edgeId);
  const link = kit.elementLink(foundation, () => {
    kit.editor.select(foundation.id);
    if (edge) kit.editor.focusPart(foundationPartName({ kind: "edge", edgeId: edge.id }));
  });
  link.textContent = edge ? `${displayName(foundation)} - ${edge.name}` : displayName(foundation);
  link.title = edge ? `Show ${edge.name} of ${displayName(foundation)}` : `Show ${displayName(foundation)}`;
  const value = el("div", "with-note");
  value.append(link);
  if (o && wall.support) value.append(el("div", "note", `Outer core face: ${offsetWords(kit, o.offset)}${Math.abs(o.offset) > FLUSH ? " the edge" : " with the edge"}.`));
  else if (o && !wall.support) value.append(el("div", "note", "Over this foundation, but not placed on it."));
  const nodes: Node[] = [kit.rows([["Support", value]])];
  if (o?.overhang && o.message) nodes.push(kit.note(o.message, "warning"));
  return nodes;
}

// ---------- a part of a foundation on its own ----------

/** The fields of one part of the foundation shown on its own (Details). */
export function foundationPartContent(kit: Kit, f: FoundationElement, part: FoundationPart): Node[] {
  return [...notesOf(kit, partProblems(placeProblems(kit.problems(), f), part, f)), ...partContent(kit, f, part)];
}

/** What the rules found about one part shown on its own: its own (a pier, a pad) and those of the section it belongs to. */
export function partProblems(placed: PlacedProblems, part: FoundationPart, f: FoundationElement): Problem[] {
  const section = FOUNDATION_PART_KINDS[part.kind].section;
  const general = placed.section(section).filter((p) => !placed.place(p).support);
  switch (part.kind) {
    case "interior-footing": return placed.support(part.id ?? "");
    case "pad": return f.piers.positions.some((p) => p.id === part.id) ? [...placed.support(part.id ?? ""), ...placed.section("fd-piers").filter((p) => /pad|footing-thickness/.test(p.code))] : placed.support(part.id ?? "");
    case "pier": case "beam": return [...placed.support(part.id ?? ""), ...general];
    case "vent": return placed.field("vents");
    case "ground": return general.filter((p) => placed.place(p).field !== "vents");
    case "well": return [];
    default: return general;
  }
}

function partContent(kit: Kit, f: FoundationElement, part: FoundationPart): Node[] {
  const { doc } = kit.editor;
  const edge = part.edgeId ? footprintEdges(f).find((e) => e.id === part.edgeId) : undefined;
  const edgeRows = (): Node[] => (edge ? [kit.reportRows([["Edge", edge.name], ["Length", kit.len(edge.length), "Along the outside face"], ["Faces", facing(edge.outward)]])] : []);
  const shared = (what: string) => kit.note(`The ${what} is the same all the way around the foundation: a change here applies to every edge.`);
  switch (part.kind) {
    case "slab":
      return [kit.fieldRows([f], SLAB_FIELDS)];
    case "thickened-edge":
      return [kit.fieldRows([f], THICKENED_EDGE_FIELDS)];
    case "wall":
      return [...edgeRows(), kit.fieldRows([f], WALL_FIELDS), shared("foundation wall"), ...accessLinks(kit, f, part.edgeId!)];
    case "footing":
      return [...edgeRows(), kit.fieldRows([f], FOOTING_FIELDS), shared("perimeter footing")];
    case "pad": {
      // the pad under a pier (its id is the pier's): its size follows the foundation (pier and beam: the Pad fields)
      const pier = padPier(f, part.id!);
      if (!pier) return supportFields(kit, f, "pad", part.id!);
      const l = pierLevels(doc, f, pier), n = f.piers.positions.indexOf(pier) + 1;
      const nodes: Node[] = [kit.rows([["Pier", kit.partLink(`Pier ${n}`, foundationPartName({ kind: "pier", id: pier.id }), `Show Pier ${n} on its own`)]])];
      if (f.foundationType === "pier-and-beam") nodes.push(kit.fieldRows([f], PIER_FIELDS.filter((x) => x.key === "piers.padWidth" || x.key === "piers.padThickness")), kit.note("Every pier's pad has this size."));
      else nodes.push(kit.reportRows([["Width", kit.small(l.padWidth), "At least 24 in, and 4 in wider than the pier on every side"], ["Thickness", kit.small(l.padThickness), "At least 10 in, and as thick as the perimeter footing"]]));
      nodes.push(kit.reportRows([["Top", kit.len(l.bottom), "The bottom of its pier"], ["Bottom", kit.len(l.padBottom)]]));
      return nodes;
    }
    case "interior-footing": case "beam":
      return [...supportFields(kit, f, part.kind, part.id!), ...(part.kind === "beam" ? [kit.fieldRows([f], PIER_FIELDS.filter((x) => /^piers\.(beam|girder)/.test(x.key)))] : [])];
    case "pier": {
      const pier = f.piers.positions.find((p) => p.id === part.id);
      const nodes = supportFields(kit, f, "pier", part.id!);
      if (pier) {
        const l = pierLevels(doc, f, pier);
        nodes.push(kit.reportRows([["Top", kit.len(l.top), "The underside of the beams"], ["Bottom", kit.len(l.bottom), "The top of its footing pad"], ["Pad bottom", kit.len(l.padBottom)]]));
      }
      return nodes;
    }
    case "ground":
      return [kit.fieldRows([f], CRAWLSPACE_FIELDS.filter((x) => x.key.startsWith("crawl.")))];
    case "section":
      return [kit.reportRows([["Section", `${(part.index ?? 0) + 1} of ${f.pavement.sections}`]]), kit.fieldRows([f], PAVEMENT_FIELDS)];
    case "vent": {
      const vent = ventPositions(doc, f).find((v) => v.edgeId === part.edgeId && v.n === part.index);
      const at: Node[] = vent ? [kit.reportRows([
        ["Along edge", kit.len(vent.distance), "Its center, from the edge's start corner: the vents are spaced evenly along each wall"],
        ["Sill", kit.len(vent.sill), "Above the bottom of the foundation wall"],
      ])] : [];
      return [...edgeRows(), ...at, kit.fieldRows([f], CRAWLSPACE_FIELDS.filter((x) => x.key.startsWith("vents"))), shared("vent layout")];
    }
    case "well": {
      const access = getElement(doc, part.id);
      if (!access || access.kind !== "access") return [kit.note("The window this well belongs to was not found.")];
      const nodes: Node[] = [kit.rows([["Window", kit.elementLink(access)]])];
      const pane = accessPanes(access).find((p) => p.key === "window");
      if (pane) nodes.push(kit.fieldRows([access], pane.fields.filter((x) => x.key.startsWith("basementWindow.well")), accessCtx(kit, f)));
      return nodes;
    }
    case "edge":
      return edgeContent(kit, f, part.edgeId!);
  }
}

/** A footprint edge on its own: its name, size, corners, what is cut into it and the walls standing on it. */
function edgeContent(kit: Kit, f: FoundationElement, edgeId: string): Node[] {
  const { doc } = kit.editor;
  const edge = footprintEdges(f).find((e) => e.id === edgeId);
  if (!edge) return [kit.note("This edge is gone: the footprint changed.")];
  const nodes: Node[] = [
    kit.rows([["Name", kit.textField("Edge name", edge.name, (text) => setEdgeName(f, edge.id, text))]]),
    kit.note("Clear the name to go back to the one its direction gives it."),
    kit.reportRows([
      ["Length", kit.len(edge.length), "Along the outside face"],
      ["Faces", facing(edge.outward)],
      ["From", `corner ${edge.index + 1} (${kit.len(edge.start.x)}, ${kit.len(edge.start.z)})`],
      ["To", `corner ${(edge.index + 1) % f.footprint.length + 1} (${kit.len(edge.end.x)}, ${kit.len(edge.end.z)})`],
    ]),
    ...accessLinks(kit, f, edge.id),
  ];
  const offsets = supportOffsets(doc).filter((o) => o.foundationId === f.id && o.edgeId === edge.id);
  const walls = el("div", "support-wall-list");
  if (!offsets.length) walls.append(el("span", "field-text", "None"));
  for (const o of offsets) walls.append(supportLine(kit, o));
  nodes.push(kit.rows([["Walls on it", walls]]));
  for (const o of offsets) if (o.overhang && o.message) nodes.push(kit.note(o.message, "warning"));
  return nodes;
}

/** The accesses cut into one edge's wall, as links. */
function accessLinks(kit: Kit, f: FoundationElement, edgeId: string): Node[] {
  const on = accessesOf(kit.editor.doc, f.id).filter((a) => !("slab" in a.host) && a.host.edgeId === edgeId);
  const list = el("span", "links");
  for (const a of on) list.append(kit.elementLink(a));
  return [kit.rows([["Accesses", on.length ? list : el("span", "field-text", "None")]])];
}

export type { BuildingElement };
