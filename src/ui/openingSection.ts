// Property Inspector > Openings: the wall's openings, listed by type. An opening starts under "Unlisted"
// (just the hole drawn with the Wall Tool) and moves to its type's list when a type is chosen. Each is an
// item: its name is a link to the opening's own pane, the chevron folds its settings out right here.
import type { OpeningElement, OpeningType, WallElement } from "../document/types";
import { openingsOn } from "../document/host";
import { displayName } from "../document/document";
import type { Problem } from "../document/rules";
import { openingPanes, TYPE_FIELD } from "./openingFields";
import type { Kit } from "./kit";

/** The lists of the Openings section, in order, and the kind tag an opening of that type gets. */
export const OPENING_GROUPS: { type: OpeningType; title: string; tag: string }[] = [
  { type: "unlisted", title: "Unlisted", tag: "Opening" },
  { type: "window", title: "Windows", tag: "Window" },
  { type: "door", title: "Doors", tag: "Door" },
  { type: "cased-opening", title: "Cased Openings", tag: "Cased opening" },
  { type: "passage", title: "Passages", tag: "Passage" },
  { type: "niche", title: "Niches", tag: "Niche" },
];
export const openingTag = (opening: OpeningElement): string => OPENING_GROUPS.find((g) => g.type === opening.type)?.tag ?? "Opening";

/** Warnings about a door's swing or slide (rules.ts): shown under its Movement pane rather than at the top of its item. */
const aboutMovement = (p: Problem) => p.severity === "warning" && /^(sweep|pocket)-/.test(p.code);

/** The notes for what the document's rules found wrong with an element: errors first, then warnings. */
export function problemNotes(kit: Kit, problems: Problem[], id: string, skip: (p: Problem) => boolean = () => false): HTMLElement[] {
  const mine = problems.filter((p) => p.elementId === id && !skip(p));
  return [...mine.filter((p) => p.severity === "error"), ...mine.filter((p) => p.severity !== "error")]
    .map((p) => kit.note(p.message, p.severity === "error" ? "problem" : "warning"));
}

/** The worst of what the rules found for an element, to mark its title with. */
export const flagOf = (problems: Problem[], id: string): "problem" | "warning" | undefined => {
  const mine = problems.filter((p) => p.elementId === id);
  return mine.some((p) => p.severity === "error") ? "problem" : mine.length ? "warning" : undefined;
};

export function openingsSection(kit: Kit, wall: WallElement): HTMLElement {
  const { doc } = kit.editor;
  const openings = openingsOn(doc, wall.id);
  const problems = kit.problems();
  const parts: Node[] = [];
  for (const group of OPENING_GROUPS) {
    const mine = openings.filter((o) => o.type === group.type);
    if (!mine.length) continue;
    const items = mine.map((o) => openingItem(kit, wall, o, problems));
    if (group.type === "unlisted") items.push(kit.note("Cut, but nothing in them yet: choose a type."));
    parts.push(kit.subsection(`openings-${group.type}`, group.title, items));
  }
  if (!openings.length) parts.push(kit.note("No openings. With the wall selected, press Alt in the Wall Tool to draw one on its face."));
  return kit.collapsible("openings", "Openings", parts);
}

/** An opening in a list: an unlisted cut has its Type drop-down right in the row, so it can be named without unfolding it. */
function openingItem(kit: Kit, wall: WallElement, opening: OpeningElement, problems: Problem[]): HTMLElement {
  const unlisted = opening.type === "unlisted";
  return kit.item(opening.id, displayName(opening), () => openingContent(kit, wall, opening, { typeRow: !unlisted }), {
    flag: flagOf(problems, opening.id),
    extra: unlisted ? kit.fieldControl([opening], TYPE_FIELD, { doc: kit.editor.doc, wall }) : undefined,
  });
}

/**
 * Everything inside an opening's item: what the rules found, the Type row, then its panes (the rough opening,
 * then what its type adds). The same in the wall's list and in the opening's own pane.
 */
export function openingContent(kit: Kit, wall: WallElement, opening: OpeningElement, options: { typeRow?: boolean } = {}): Node[] {
  const ctx = { doc: kit.editor.doc, wall };
  const problems = kit.problems();
  const parts: Node[] = [...problemNotes(kit, problems, opening.id, aboutMovement)];
  if (options.typeRow !== false) parts.push(kit.fieldRows([opening], [TYPE_FIELD], ctx));
  if (opening.type === "unlisted") parts.push(kit.note("Only the hole so far: choose a type to fit a window, door, cased opening, passage or niche into the cut."));
  // a door's Movement pane ends with what its swing or slide runs into (or that it is clear)
  const movement = opening.type === "door"
    ? () => { const hits = problemNotes(kit, problems, opening.id, (p) => !aboutMovement(p)); return hits.length ? hits : [kit.note(clearNote(opening))]; }
    : undefined;
  parts.push(...kit.fieldPanes(opening.id, opening, openingPanes(opening), ctx, movement ? { movement } : {}));
  return parts;
}

const clearNote = (opening: OpeningElement) => {
  const slides = opening.door!.operation === "sliding" || opening.door!.operation === "pocket";
  return slides ? "The slide is clear of other walls, openings and fixtures." : "The swing is clear of other walls and fixtures.";
};

/** The sub-section an opening's item sits in (data-group), for the link back from its own pane. */
export const openingGroupName = (opening: OpeningElement): string => `openings-${opening.type}`;
