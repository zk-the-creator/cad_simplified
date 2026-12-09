// Creating, changing, querying, saving and loading a Building Document.
import {
  DOCUMENT_FORMAT, DOCUMENT_VERSION,
  type BuildingDocument, type BuildingElement, type ElementKind, type Id, type Material,
  type PlanPoint, type Story, type SurfacePattern, type SystemType, type WallElement, type WallType,
} from "./types";
import { ELEMENT_KINDS, parentFieldOf, type FieldDef } from "./schema";
import { checkWallAssembly, completeWall, DEFAULT_WALL_TYPE, ensureLibrary, WALL_TYPES, wallTypeDefaults } from "./wallTypes";
import { openingName } from "./openings";
import { trimName } from "./trim";
import { fixtureName, syncHotWet } from "./fixtures";
import { accessName, syncFoundation } from "./foundations";
import { checkAccess, checkFixture, checkFoundation, checkOpening, checkTrim, checkWallSupport, upgradeFoundations, upgradeHosted, upgradeOldOpenings } from "./validate";

/** Defaults used for new documents and new elements (meters). */
export const DEFAULTS = {
  wallHeight: 2.4,
  storyName: (level: number) => `Story ${level}`,
  material: { name: "Wall - plain", color: "#d9d4c7" },
};

/** A new, empty building: Story 1 (the ground floor) and one material. */
export function createDocument(): BuildingDocument {
  const doc: BuildingDocument = {
    format: DOCUMENT_FORMAT,
    version: DOCUMENT_VERSION,
    units: "m",
    stories: [{ id: "story-1", level: 1, name: DEFAULTS.storyName(1), baseElevation: 0, defaultWallHeight: DEFAULTS.wallHeight }],
    materials: [{ id: "material-1", ...DEFAULTS.material }],
    elements: [],
  };
  ensureLibrary(doc);
  return doc;
}

/** A fresh id such as "wall-3": one more than the highest number already used with that prefix. */
export function nextId(doc: BuildingDocument, prefix: string): Id {
  let max = 0;
  const all = [...doc.stories, ...doc.materials, ...doc.elements];
  for (const item of all) {
    const m = new RegExp(`^${prefix}-(\\d+)$`).exec(item.id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${prefix}-${max + 1}`;
}

// ---------- lookups ----------

/**
 * The name an element gets when it is made: its kind and number, e.g. "Wall 3" for wall-3. What is hosted
 * on a wall is named after what it is: "Window 3", "Baseboard 1", "Duplex Receptacle 4".
 */
export function defaultName(el: Pick<BuildingElement, "id" | "kind">): string {
  if (el.kind === "opening") return openingName(el as Extract<BuildingElement, { kind: "opening" }>);
  if (el.kind === "trim") return trimName(el as Extract<BuildingElement, { kind: "trim" }>);
  if (el.kind === "fixture") return fixtureName(el as Extract<BuildingElement, { kind: "fixture" }>);
  if (el.kind === "access") return accessName(el as Extract<BuildingElement, { kind: "access" }>);
  const number = /-(\d+)$/.exec(el.id)?.[1];
  const label = el.kind === "run" ? "Run" : ELEMENT_KINDS[el.kind].label;
  return number ? `${label} ${number}` : el.id;
}

/** The name to show for an element: the one the user gave it, or else its default. */
export const displayName = (el: BuildingElement): string => el.name?.trim() || defaultName(el);

/**
 * Where an element sits in the structure (not in space): the chain of things it belongs to,
 * nearest first - a window's wall, then that wall's story.
 */
export function locationOf(doc: BuildingDocument, el: BuildingElement): { parents: BuildingElement[]; story: Story | undefined } {
  const parents: BuildingElement[] = [];
  for (let p = parentOf(doc, el); p && !parents.includes(p); p = parentOf(doc, p)) parents.push(p);
  return { parents, story: storyOf(doc, el) };
}

export const getStory = (doc: BuildingDocument, id: Id | undefined): Story | undefined => doc.stories.find((s) => s.id === id);
export const getMaterial = (doc: BuildingDocument, id: Id | undefined): Material | undefined => doc.materials.find((m) => m.id === id);
export const getElement = (doc: BuildingDocument, id: Id | null | undefined): BuildingElement | undefined => doc.elements.find((e) => e.id === id);

/** Stories from the lowest level to the highest. */
export const storiesInOrder = (doc: BuildingDocument): Story[] => [...doc.stories].sort((a, b) => a.level - b.level);

/** The element this one is attached to (an opening's wall), if any. */
export function parentOf(doc: BuildingDocument, el: BuildingElement): BuildingElement | undefined {
  const field = parentFieldOf(el.kind);
  return field ? getElement(doc, (el as any)[field.key]) : undefined;
}

/** Everything attached to this element (a wall's openings, trim, fixtures and framing). */
export function childrenOf(doc: BuildingDocument, id: Id): BuildingElement[] {
  return doc.elements.filter((e) => {
    const field = parentFieldOf(e.kind);
    return field !== undefined && (e as any)[field.key] === id;
  });
}

/** The story an element belongs to: its own, or else its parent's (a door is on its wall's story). */
export function storyOf(doc: BuildingDocument, el: BuildingElement): Story | undefined {
  const own = (el as { storyId?: Id }).storyId;
  if (own) return getStory(doc, own);
  const parent = parentOf(doc, el);
  return parent ? storyOf(doc, parent) : undefined;
}

/** The service system an element belongs to, if any. Independent of its story. */
export function systemOf(el: BuildingElement): SystemType | undefined {
  return (el as { system?: SystemType }).system;
}

/** All elements of one story, whatever their system - "isolate the second floor". */
export const elementsInStory = (doc: BuildingDocument, storyId: Id): BuildingElement[] =>
  doc.elements.filter((e) => storyOf(doc, e)?.id === storyId);

/** All elements of one system, whatever their story - "isolate all plumbing". */
export const elementsInSystem = (doc: BuildingDocument, system: SystemType): BuildingElement[] =>
  doc.elements.filter((e) => systemOf(e) === system);

// ---------- changes ----------

/**
 * Work out every story's base elevation from the stack. Story 1 sits on the project origin (0);
 * each story above starts where the one beneath it ends, and basements hang below the origin.
 * Elevations are never set by hand - this is the only place they come from - and because every
 * element is placed relative to its story, changing one story's height moves everything above it.
 */
export function restackStories(doc: BuildingDocument): void {
  const ordered = storiesInOrder(doc);
  let top = 0;
  for (const story of ordered.filter((s) => s.level >= 1)) {
    story.baseElevation = tidyNumber(top);
    top += story.defaultWallHeight;
  }
  let bottom = 0;
  for (const story of ordered.filter((s) => s.level < 1).reverse()) {
    bottom -= story.defaultWallHeight;
    story.baseElevation = tidyNumber(bottom);
  }
}
const tidyNumber = (v: number) => Number(v.toFixed(6)) + 0;

export function addStory(doc: BuildingDocument, level: number, props: Partial<Pick<Story, "name" | "defaultWallHeight">> = {}): Story {
  if (!Number.isInteger(level)) throw new Error("A story's level must be a whole number");
  if (doc.stories.some((s) => s.level === level)) throw new Error(`Story ${level} already exists`);
  const story: Story = {
    id: nextId(doc, "story"),
    level,
    name: props.name ?? DEFAULTS.storyName(level),
    baseElevation: 0,
    defaultWallHeight: props.defaultWallHeight ?? DEFAULTS.wallHeight,
  };
  doc.stories.push(story);
  restackStories(doc);
  return story;
}

/** Add a story on top of the building. It takes the height of the story beneath it. */
export function addStoryOnTop(doc: BuildingDocument): Story {
  const top = storiesInOrder(doc).pop()!;
  return addStory(doc, top.level + 1, { defaultWallHeight: top.defaultWallHeight });
}

/** Add a story underneath the building (Story 0 under Story 1: a basement). It takes the height of the story above it. */
export function addStoryAtBottom(doc: BuildingDocument): Story {
  const bottom = storiesInOrder(doc)[0];
  return addStory(doc, bottom.level - 1, { defaultWallHeight: bottom.defaultWallHeight });
}

/**
 * "New Wall Height": set the height of a story. Every wall on the story takes the new height
 * (except short walls, which keep their own), and the stories above (or, for a basement, below) move to their new elevations.
 */
export function setStoryWallHeight(doc: BuildingDocument, storyId: Id, height: number): void {
  const story = getStory(doc, storyId);
  if (!story) throw new Error(`Unknown story "${storyId}"`);
  if (!(height > 0)) throw new Error("The height must be more than 0");
  story.defaultWallHeight = height;
  // Short walls (pony walls) keep their own height.
  for (const el of doc.elements) if (el.kind === "wall" && el.storyId === storyId && el.wallType !== "short") el.height = height;
  restackStories(doc);
}

/**
 * Delete a story with everything on it. The stories beyond it close the gap: they are renumbered
 * (and renamed, if they still carry their automatic "Story N" name) and restacked.
 */
export function removeStory(doc: BuildingDocument, storyId: Id): Id[] {
  const story = getStory(doc, storyId);
  if (!story) throw new Error(`Unknown story "${storyId}"`);
  if (doc.stories.length === 1) throw new Error("A building needs at least one story");
  const removed: Id[] = [];
  for (const el of elementsInStory(doc, storyId)) if (getElement(doc, el.id)) removed.push(...removeElement(doc, el.id));
  doc.stories = doc.stories.filter((s) => s.id !== storyId);
  for (const other of doc.stories) {
    const shift = story.level >= 1 && other.level > story.level ? -1 : story.level < 1 && other.level < story.level ? 1 : 0;
    if (!shift) continue;
    if (other.name === DEFAULTS.storyName(other.level)) other.name = DEFAULTS.storyName(other.level + shift);
    other.level += shift;
  }
  restackStories(doc);
  return removed;
}

/**
 * Whether a wall may be placed here. A wall will need a foundation or floor under it;
 * for now the ground plane stands in for the foundation, so every wall is allowed.
 */
export function canPlaceWall(_doc: BuildingDocument, _storyId: Id, _start: PlanPoint, _end: PlanPoint): { ok: true } | { ok: false; reason: string } {
  return { ok: true };
}

/** Add a wall of a type (default: Interior Partition). Its thickness is not given: it follows from the type's assembly. */
export function addWall(
  doc: BuildingDocument,
  props: { storyId: Id; start: PlanPoint; end: PlanPoint; wallType?: WallType } & Partial<Pick<WallElement, "height" | "materialId" | "hot" | "wet">>,
): WallElement {
  const story = getStory(doc, props.storyId);
  if (!story) throw new Error(`Unknown story "${props.storyId}"`);
  const type = props.wallType ?? DEFAULT_WALL_TYPE;
  const assembly = wallTypeDefaults(type);
  const wall: WallElement = {
    id: nextId(doc, "wall"),
    kind: "wall",
    name: "",
    storyId: story.id,
    start: { x: props.start.x, z: props.start.z },
    end: { x: props.end.x, z: props.end.z },
    height: props.height ?? WALL_TYPES[type].height ?? story.defaultWallHeight,
    thickness: assembly.thickness,
    materialId: props.materialId ?? doc.materials[0].id,
    hot: props.hot ?? false,
    wet: props.wet ?? false,
    baseOffset: assembly.baseOffset,
    alignment: assembly.alignment,
    wallType: type,
    assemblyId: assembly.assemblyId,
    boundaries: assembly.boundaries,
    connections: assembly.connections,
    framing: assembly.framing,
    exteriorSide: assembly.exteriorSide,
    faces: assembly.faces,
    support: null,
  };
  wall.name = defaultName(wall);
  doc.elements.push(wall);
  return wall;
}

/** Add any element; its id is filled in. Used for kinds that have no dedicated helper yet. */
export function addElement<T extends BuildingElement>(doc: BuildingDocument, el: Omit<T, "id">): T {
  const withId = { ...el, id: nextId(doc, (el as { kind: string }).kind) } as T;
  if (!withId.name) withId.name = defaultName(withId);
  doc.elements.push(withId);
  return withId;
}

/**
 * Remove an element together with everything attached to it: a wall takes its openings, trim and
 * fixtures along, an opening takes the casing that goes around it, and a foundation its access and
 * penetrations. Walls that stood on a removed foundation stay, with no support.
 */
export function removeElement(doc: BuildingDocument, id: Id): Id[] {
  const removed: Id[] = [];
  const visit = (target: Id) => {
    if (removed.includes(target)) return;
    for (const child of childrenOf(doc, target)) visit(child.id);
    for (const el of doc.elements) if (el.kind === "trim" && el.openingId === target) visit(el.id);
    removed.push(target);
  };
  visit(id);
  doc.elements = doc.elements.filter((e) => !removed.includes(e.id));
  for (const el of doc.elements) if (el.kind === "wall" && el.support && removed.includes(el.support.foundationId)) el.support = null;
  return removed;
}

// ---------- saving and loading ----------

/** Add a material to the document's list. */
export function addMaterial(doc: BuildingDocument, name: string, color: string): Material {
  const material: Material = { id: nextId(doc, "material"), name, color };
  doc.materials.push(material);
  return material;
}

export function serializeDocument(doc: BuildingDocument): string {
  return JSON.stringify(doc, null, 2) + "\n";
}

const SURFACE_PATTERNS: SurfacePattern[] = ["smooth", "concrete", "block", "wood", "lap-siding", "board-and-batten", "brick", "stucco", "tile", "beadboard"];

export type ParseDocumentResult = { ok: true; doc: BuildingDocument } | { ok: false; errors: string[] };

/** A finite number of sane size: nothing in a building is a million meters from anything else. */
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= 1e6;
const isStr = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isPlanPoint = (v: unknown) => isObj(v) && isNum(v.x) && isNum(v.z);

function checkField(doc: BuildingDocument, el: Record<string, unknown>, f: FieldDef): string | null {
  const v = el[f.key];
  if (v === undefined || v === null) return f.optional ? null : "is missing";
  switch (f.type) {
    case "text": return typeof v === "string" ? null : "must be text";
    case "length": case "number":
      if (!isNum(v)) return "must be a number";
      if (f.min === "positive" && v <= 0) return "must be more than 0";
      if (f.min === "zero" && v < 0) return "must not be negative";
      return null;
    case "boolean": return typeof v === "boolean" ? null : "must be true or false";
    case "choice": return f.options!.includes(v as string) ? null : `must be one of ${f.options!.join(", ")}`;
    case "planPoint": return isPlanPoint(v) ? null : "must be a point { x, z }";
    case "planPolygon": return Array.isArray(v) && v.length >= 3 && v.every(isPlanPoint) ? null : "must be a list of at least 3 points { x, z }";
    case "points3": return Array.isArray(v) && v.length >= 2 && v.every((p) => isObj(p) && isNum(p.x) && isNum(p.y) && isNum(p.z)) ? null : "must be a list of at least 2 points { x, y, z }";
    case "size2": return isObj(v) && isNum(v.width) && isNum(v.depth) && v.width > 0 && v.depth > 0 ? null : "must be { width, depth }, both more than 0";
    case "story": return doc.stories.some((s) => s.id === v) ? null : `names a story that does not exist ("${v}")`;
    case "material": return doc.materials.some((m) => m.id === v) ? null : `names a material that does not exist ("${v}")`;
    case "system": return v === "electrical" || v === "plumbing" ? null : 'must be "electrical" or "plumbing"';
    case "parent": {
      const parent = (doc.elements as unknown[]).find((e): e is BuildingElement => isObj(e) && e.id === v);
      if (!parent) return `names a parent that does not exist ("${v}")`;
      return f.parentKinds!.includes(parent.kind) ? null : `must be attached to a ${f.parentKinds!.join(" or ")}`;
    }
  }
}

/** Read a saved Building Document, checking it thoroughly so a bad file cannot half-load. */
export function parseDocument(text: string): ParseDocumentResult {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { ok: false, errors: ["The file is not valid JSON."] }; }
  if (!isObj(raw) || raw.format !== DOCUMENT_FORMAT) return { ok: false, errors: ["This is not a CAD Simplified Building Document."] };
  if (!Number.isInteger(raw.version) || (raw.version as number) < 1) return { ok: false, errors: ["The file does not say which version of the format it uses."] };
  if ((raw.version as number) > DOCUMENT_VERSION) return { ok: false, errors: [`The file was made by a newer version of CAD Simplified (format version ${raw.version}).`] };
  const errors: string[] = [];
  if (raw.units !== "m") errors.push('units must be "m"');
  for (const key of ["stories", "materials", "elements"]) if (!Array.isArray(raw[key])) errors.push(`"${key}" must be a list`);
  if (errors.length) return { ok: false, errors };
  const doc = raw as unknown as BuildingDocument;

  const ids = new Set<string>();
  const checkId = (what: string, item: unknown): item is Record<string, unknown> => {
    if (!isObj(item) || !isStr(item.id)) { errors.push(`${what} has no id`); return false; }
    if (ids.has(item.id)) errors.push(`id "${item.id}" is used more than once`);
    ids.add(item.id);
    return true;
  };
  if (doc.stories.length === 0) errors.push("there must be at least one story");
  // Older files are brought up to date first, then checked like any other: the material library and
  // whatever walls have gained since (type, assembly, alignment, boundaries, connections) are filled in,
  // version 1's doors and windows become openings of those types, and hosted elements from before
  // version 3 get what it added (ends per end, casing styles, a jamb kind, a rotation...).
  if (Array.isArray(doc.materials)) ensureLibrary(doc);
  for (const e of doc.elements as unknown[]) {
    if (isObj(e) && e.kind === "wall") completeWall(e as unknown as WallElement);
  }
  upgradeOldOpenings(doc);
  upgradeHosted(doc);
  if ((raw.version as number) <= 4) upgradeFoundations(doc); // version 4's "foundation" was a plain slab outline
  doc.version = DOCUMENT_VERSION;
  const levels = new Set<number>();
  for (const s of doc.stories as unknown[]) {
    if (!checkId("a story", s)) continue;
    if (!Number.isInteger(s.level)) errors.push(`story "${s.id}": level must be a whole number`);
    else if (levels.has(s.level as number)) errors.push(`story level ${s.level} is used more than once`);
    else levels.add(s.level as number);
    if (!isStr(s.name)) errors.push(`story "${s.id}": name is missing`);
    if (!isNum(s.baseElevation)) errors.push(`story "${s.id}": baseElevation must be a number`);
    if (!isNum(s.defaultWallHeight) || s.defaultWallHeight <= 0) errors.push(`story "${s.id}": defaultWallHeight must be a number more than 0`);
  }
  if (doc.materials.length === 0) errors.push("there must be at least one material");
  for (const m of doc.materials as unknown[]) {
    if (!checkId("a material", m)) continue;
    if (!isStr(m.name)) errors.push(`material "${m.id}": name is missing`);
    if (!isStr(m.color) || !/^#[0-9a-f]{6}$/i.test(m.color)) errors.push(`material "${m.id}": color must look like #rrggbb`);
    if (m.pattern !== undefined && !SURFACE_PATTERNS.includes(m.pattern as SurfacePattern))
      errors.push(`material "${m.id}": pattern "${m.pattern}" is not known`);
  }
  for (const e of doc.elements as unknown[]) {
    if (!checkId("an element", e)) continue;
    const def = typeof e.kind === "string" && Object.hasOwn(ELEMENT_KINDS, e.kind) ? ELEMENT_KINDS[e.kind as ElementKind] : undefined;
    if (!def) { errors.push(`element "${e.id}": unknown kind "${e.kind}"`); continue; }
    for (const f of def.fields) {
      const problem = checkField(doc, e, f);
      if (problem) errors.push(`${def.label.toLowerCase()} "${e.id}": ${f.key} ${problem}`);
    }
    if (e.kind === "wall") {
      const materialIds = new Set(doc.materials.map((m) => m?.id));
      for (const problem of checkWallAssembly(e, materialIds)) errors.push(`wall "${e.id}": ${problem}`);
    }
    if (e.kind === "wall") for (const problem of checkWallSupport(e, doc)) errors.push(`wall "${e.id}": ${problem}`);
    const hostedCheck = e.kind === "opening" ? checkOpening : e.kind === "trim" ? checkTrim : e.kind === "fixture" ? checkFixture
      : e.kind === "foundation" ? checkFoundation : e.kind === "access" ? checkAccess : null;
    if (hostedCheck) for (const problem of hostedCheck(e, doc)) errors.push(`${def.label.toLowerCase()} "${e.id}": ${problem}`);
    if (e.kind === "wall" && isPlanPoint(e.start) && isPlanPoint(e.end)) {
      const start = e.start as PlanPoint, end = e.end as PlanPoint;
      if (start.x === end.x && start.z === end.z) errors.push(`wall "${e.id}": start and end are the same point`);
    }
  }
  if (errors.length) return { ok: false, errors };
  restackStories(doc); // elevations always follow from the stack, whatever the file says
  syncHotWet(doc); // and so do hot / wet: from the fixtures each wall hosts
  for (const el of doc.elements) if (el.kind === "foundation") syncFoundation(el); // and a foundation's tops from its top
  return { ok: true, doc };
}
