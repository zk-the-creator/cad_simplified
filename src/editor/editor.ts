// The editor's state in one place: the Building Document plus what the user is currently doing.
// Interface parts listen for changes here instead of talking to each other.
import type { BuildingDocument, BuildingElement, Id, Story, WallFaceRole } from "../document/types";
import { createDocument, getElement, getStory, storiesInOrder } from "../document/document";
import { syncWallThickness } from "../document/assemblies";
import { syncHotWet } from "../document/fixtures";
import { newErrors, rejectionMessage } from "../document/rules";
import type { UnitSystem } from "../units";
import type { ViewMode } from "../scene/viewer";

export type ToolId = "select" | "move" | "wall" | "foundation";
/** "restore" fires when the document is swapped for another one (undo, redo, loading a file). */
/** "rejected" fires when a change was refused by the document's rules and taken back (see lastRejection). */
/** "elevation" fires when Floorplan View turns to look at a wall's face, flips to its other face, or goes back to the aerial view. */
export type EditorEvent = "document" | "selection" | "activeStory" | "units" | "tool" | "view" | "visibility" | "restore" | "rejected" | "elevation";

/**
 * Floorplan View looking straight at one face of a wall instead of down from above ("Wall Elevation") - or at one
 * face of a foundation's perimeter wall: then wallId is the FOUNDATION's id and edgeId names the footprint edge
 * (the Foundation Tool's Access & Penetrations mode). Interior / exterior as for a wall.
 */
export interface WallElevation { wallId: Id; face: WallFaceRole; edgeId?: Id }

/** Which stories are shown in full in the 3D and Floorplan views; the rest are very faded. */
export type StoryVisibility = "active" | "below" | "all";
export const VISIBILITY_LABELS: Record<StoryVisibility, string> = {
  active: "Active Story Only",
  below: "Active Story + Floor Below",
  all: "All Stories",
};

/** Grid and snapping follow the display units, so drawn lengths come out round in the units on screen. */
export const GRID_SETTINGS: Record<UnitSystem, { cell: number; majorEvery: number; snap: number; fine: number }> = {
  metric: { cell: 1, majorEvery: 5, snap: 0.1, fine: 0.01 },
  imperial: { cell: 0.3048, majorEvery: 5, snap: 0.1524, fine: 0.0254 },
};

/**
 * Objects whose named parts can have the focus on their own (focusPart): a wall (faces, layers, framing members)
 * and a foundation (its slab, footings, foundation walls, piers, edges... - the userData.part names of its meshes).
 */
const hasParts = (element: BuildingElement | undefined): boolean => element?.kind === "wall" || element?.kind === "foundation";

/** How many steps Undo can go back. */
const HISTORY_LIMIT = 200;

interface Snapshot { doc: string; activeStoryId: Id }

export class Editor {
  doc: BuildingDocument = createDocument();
  activeStoryId: Id = this.doc.stories[0].id;
  /** Everything selected. Usually one object; Shift + click adds more. */
  selectedIds: Id[] = [];
  /** With the Move Tool and one object selected: its targeted joint (e.g. "start"), or null for the whole object. */
  selectedJoint: string | null = null;
  /**
   * A hosted element (an opening, trim run or fixture) of the single selected wall - or an access / penetration of
   * the single selected foundation - that has the focus: the Property Inspector shows it and the viewer highlights
   * it, with its wall (foundation) tinted faintly. Null = the wall (foundation) itself.
   */
  selectedComponent: Id | null = null;
  /**
   * With a focused component: a named part of it (e.g. a wainscot's "cap"), or null for all of it.
   * With no focused component: a part of the single selected wall that has the focus on its own - one of its
   * faces ("face:interior" / "face:exterior"), a layer of its assembly ("layer:<n>", 0 = exterior-most) or a
   * framing member ("framing:<n>", its index in the wall's framing layout). Null = the whole wall.
   * A foundation's parts are the userData.part names of its meshes: "slab", "wall:<edgeId>", "footing:<edgeId>",
   * "pier:<id>", "edge:<edgeId>"... (see src/document/foundations.ts FOUNDATION_PART_LABELS).
   */
  selectedPart: string | null = null;
  /** U.S. customary by default: the catalogs (stud sizes, door and window sizes, mounting heights) are U.S. standards. */
  units: UnitSystem = "imperial";
  tool: ToolId = "select";
  view: ViewMode = "3d";
  /** Set while Floorplan View looks at a wall's face (see setElevation); null = the aerial view. */
  elevation: WallElevation | null = null;
  visibility: StoryVisibility = "active";
  /** True when the document has changes that were not saved to a file. */
  dirty = false;
  /** Counts every change of the document (edits, refused edits, undo, redo, loading): a cheap "is this still the same document" for caches. */
  revision = 0;
  /** Why the last change was refused by the document's rules (set just before the "rejected" event). */
  lastRejection: string | null = null;
  /**
   * The element the last refused change was about, if it still exists once the change is taken back (an element
   * the change itself added does not - then the first existing element it ran into, e.g. the opening it overlapped).
   */
  lastRejectionId: Id | null = null;

  private listeners = new Map<EditorEvent, Set<() => void>>();
  private undoStack: Snapshot[] = [];
  private redoStack: Snapshot[] = [];
  /** The document as it was after the last recorded change: what Undo goes back to next. */
  private last: Snapshot = this.snapshot();

  on(event: EditorEvent, fn: () => void) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(fn);
  }
  private emit(event: EditorEvent) { this.listeners.get(event)?.forEach((fn) => fn()); }

  get activeStory(): Story { return getStory(this.doc, this.activeStoryId) ?? this.doc.stories[0]; }
  /** The selected object when exactly one is selected. */
  get selectedId(): Id | null { return this.selectedIds.length === 1 ? this.selectedIds[0] : null; }
  get selected(): BuildingElement | undefined { return getElement(this.doc, this.selectedId); }
  /** All selected objects. */
  get selectedElements(): BuildingElement[] {
    return this.selectedIds.map((id) => getElement(this.doc, id)).filter((e): e is BuildingElement => !!e);
  }
  get hasSelection(): boolean { return this.selectedIds.length > 0; }
  get grid() { return GRID_SETTINGS[this.units]; }

  private snapshot(): Snapshot { return { doc: JSON.stringify(this.doc), activeStoryId: this.activeStoryId }; }

  /**
   * Values that follow from others are recomputed, never trusted: a wall's thickness is the sum of its
   * assembly's layers; a wall is "hot" / "wet" exactly while it hosts an electrical / a plumbing fixture.
   */
  private syncDerived() {
    for (const el of this.doc.elements) if (el.kind === "wall") syncWallThickness(el);
    syncHotWet(this.doc);
  }

  /** Make sure the active story and the selection still point at things that exist. */
  private repair() {
    this.syncDerived();
    if (!getStory(this.doc, this.activeStoryId)) {
      const ordered = storiesInOrder(this.doc);
      this.activeStoryId = (ordered.find((s) => s.level === 1) ?? ordered[0]).id;
    }
    const kept = this.selectedIds.filter((id) => getElement(this.doc, id));
    if (kept.length !== this.selectedIds.length) this.selectedIds = kept;
    if (this.selectedIds.length !== 1) this.selectedJoint = null;
    if (this.selectedComponent && this.hostOf(this.selectedComponent) !== this.selectedId) this.dropComponent();
    // A part of a wall (or of a foundation) only has the focus while that object is the single selection.
    if (!this.selectedComponent && this.selectedPart && !hasParts(this.selected)) this.selectedPart = null;
  }

  /**
   * Call after changing the document in place. Each call is one step for Undo.
   *
   * The change is first checked against the document's rules (src/document/rules.ts). If it would
   * introduce an error - an opening that no longer fits its wall, two openings in the same place, a
   * wall without length... - the document is put back as it was, `lastRejection` says why (naming the
   * element in the way), "rejected" fires, and false is returned. Errors that were already there
   * do not block, so a document can always be fixed step by step.
   * @param activeStoryId switch the active story as part of the same step (adding a story)
   * @returns false if the change was refused and taken back
   */
  documentChanged(activeStoryId?: Id): boolean {
    this.revision++;
    this.syncDerived();
    const refused = newErrors(() => JSON.parse(this.last.doc), this.doc);
    if (refused.length > 0) {
      this.doc = JSON.parse(this.last.doc);
      this.repair();
      this.lastRejection = rejectionMessage(refused);
      this.lastRejectionId = [refused[0].elementId, ...(refused[0].relatedIds ?? [])].find((id) => getElement(this.doc, id)) ?? null;
      this.emit("restore"); // tools drop anything half-done, as with Undo
      this.emit("document");
      this.emit("selection");
      this.emit("rejected");
      return false;
    }
    this.undoStack.push(this.last);
    if (this.undoStack.length > HISTORY_LIMIT) this.undoStack.shift();
    this.redoStack = [];
    const storyBefore = this.activeStoryId;
    if (activeStoryId) this.activeStoryId = activeStoryId;
    this.repair();
    this.last = this.snapshot();
    this.dirty = true;
    this.emit("document");
    if (this.activeStoryId !== storyBefore) this.emit("activeStory");
    return true;
  }

  private restore(from: Snapshot[], to: Snapshot[]): boolean {
    const target = from.pop();
    if (!target) return false;
    to.push(this.last);
    const storyBefore = this.activeStoryId;
    this.revision++;
    this.doc = JSON.parse(target.doc);
    this.activeStoryId = target.activeStoryId;
    this.repair();
    this.last = this.snapshot();
    this.dirty = true;
    this.emit("restore"); // first, so tools drop anything half-done before the scene is rebuilt
    this.emit("document");
    if (this.activeStoryId !== storyBefore) this.emit("activeStory");
    this.emit("selection");
    return true;
  }

  /** Take back the last change. Returns false if there is nothing to undo. */
  undo(): boolean { return this.restore(this.undoStack, this.redoStack); }
  /** Put back the change that was last undone. */
  redo(): boolean { return this.restore(this.redoStack, this.undoStack); }

  /** Replace the whole document (loading a file). Starts a fresh undo history. */
  setDocument(doc: BuildingDocument) {
    this.revision++;
    this.doc = doc;
    this.dirty = false;
    this.selectedIds = [];
    this.selectedJoint = null;
    this.dropComponent();
    const ordered = storiesInOrder(doc);
    this.activeStoryId = (ordered.find((s) => s.level === 1) ?? ordered[0]).id;
    this.undoStack = [];
    this.redoStack = [];
    this.last = this.snapshot();
    this.emit("restore");
    this.emit("document");
    this.emit("activeStory");
    this.emit("selection");
  }

  markSaved() { this.dirty = false; }

  /** The wall a hosted element (opening, trim, fixture) is on, or the foundation an access is cut into; null for anything else. */
  private hostOf(id: Id | null): Id | null {
    const element = getElement(this.doc, id);
    if (element?.kind === "access") return element.foundationId;
    return element && (element.kind === "opening" || element.kind === "trim" || element.kind === "fixture") ? element.wallId : null;
  }
  private dropComponent() { this.selectedComponent = null; this.selectedPart = null; }
  /** The focused component of the selected wall, if any. */
  get component(): BuildingElement | undefined { return getElement(this.doc, this.selectedComponent); }

  /**
   * Select one object (or nothing), optionally one of its joints. Anything else selected is dropped.
   * The id of a hosted element (an opening, trim run or fixture) selects its wall and focuses that component.
   */
  select(id: Id | null, joint: string | null = null) {
    if (id && this.hostOf(id)) { this.focusComponent(id); return; }
    const ids = id ? [id] : [];
    if (ids.join() === this.selectedIds.join() && joint === this.selectedJoint && !this.selectedComponent && !this.selectedPart) return;
    this.selectedIds = ids;
    this.selectedJoint = id ? joint : null;
    this.dropComponent();
    this.emit("selection");
  }

  /**
   * Focus one hosted element of a wall (and optionally a named part of it), or with null go back to the wall
   * alone. The wall becomes the single selection if it is not already.
   */
  focusComponent(id: Id | null, part: string | null = null) {
    const wallId = this.hostOf(id);
    if (!wallId) id = part = null; // not a hosted element (or null): no component
    const sameWall = !wallId || (this.selectedId === wallId && !this.selectedJoint);
    if (sameWall && id === this.selectedComponent && part === this.selectedPart) return;
    if (wallId) { this.selectedIds = [wallId]; this.selectedJoint = null; }
    this.selectedComponent = id;
    this.selectedPart = part;
    this.emit("selection");
  }

  /**
   * Focus one part of the single selected wall on its own - a face, an assembly layer or a framing member - or of
   * the single selected foundation (its slab, a footing, a foundation wall, a pier, an edge...; see selectedPart
   * for the names), or with null go back to the whole object. Any focused component is dropped.
   * Without exactly one selected wall or foundation there is nothing to focus a part of, and nothing happens.
   */
  focusPart(part: string | null) {
    if (part && !hasParts(this.selected)) return;
    if (!this.selectedComponent && part === this.selectedPart && !(part && this.selectedJoint)) return;
    this.selectedComponent = null;
    this.selectedPart = part;
    if (part) this.selectedJoint = null;
    this.emit("selection");
  }

  /** Replace the selection with these objects (no joint). */
  setSelection(ids: Id[]) {
    if (ids.join() === this.selectedIds.join() && !this.selectedJoint && !this.selectedComponent && !this.selectedPart) return;
    this.selectedIds = [...ids];
    this.selectedJoint = null;
    this.dropComponent();
    this.emit("selection");
  }

  /**
   * Shift + click: add an object to the selection, or take it out if it is already in. Joints are dropped.
   * Only whole walls (and other free-standing objects) are toggled: a hosted element counts as its wall.
   */
  toggleSelected(id: Id) {
    id = this.hostOf(id) ?? id;
    this.selectedIds = this.selectedIds.includes(id) ? this.selectedIds.filter((x) => x !== id) : [...this.selectedIds, id];
    this.selectedJoint = null;
    this.dropComponent();
    this.emit("selection");
  }

  setActiveStory(id: Id) {
    if (id === this.activeStoryId || !getStory(this.doc, id)) return;
    this.activeStoryId = id;
    this.last = this.snapshot(); // so an Undo later does not also jump back to the other story
    this.emit("activeStory");
  }

  setUnits(units: UnitSystem) {
    if (units === this.units) return;
    this.units = units;
    this.emit("units");
  }

  setTool(tool: ToolId) {
    if (tool === this.tool) return;
    this.tool = tool;
    this.emit("tool");
  }

  setView(view: ViewMode) {
    if (view === this.view) return;
    this.setElevation(null); // an elevation belongs to the Floorplan View it was entered from
    this.view = view;
    this.emit("view");
  }

  /**
   * Turn Floorplan View to look straight at a face of a wall (the wall should be the single selection), flip to
   * the other face, or with null go back to the aerial view. Only Floorplan View has an elevation.
   */
  setElevation(elevation: WallElevation | null) {
    if (elevation && this.view !== "floorplan") elevation = null;
    if ((elevation?.wallId ?? null) === (this.elevation?.wallId ?? null) && elevation?.face === this.elevation?.face &&
      elevation?.edgeId === this.elevation?.edgeId) return;
    this.elevation = elevation ? { wallId: elevation.wallId, face: elevation.face, ...(elevation.edgeId ? { edgeId: elevation.edgeId } : {}) } : null;
    this.emit("elevation");
  }

  setVisibility(visibility: StoryVisibility) {
    if (visibility === this.visibility) return;
    this.visibility = visibility;
    this.emit("visibility");
  }
}
