import type * as THREE from "three";
import type { PlanPoint } from "../document/types";
import type { Editor } from "../editor/editor";
import type { Viewer } from "../scene/viewer";
import type { BuiltModel } from "../scene/modelBuilder";
import { getElement } from "../document/document";
import { wallPartAt } from "../geometry";
import { elevationFacePoint, openingAtFacePoint } from "./elevation";

/** A pointer event in the 3D or Floorplan view, already mapped onto the active story's drawing plane. */
export interface PlanPointer {
  /** Pixels relative to the viewport's top-left corner. */
  screenX: number;
  screenY: number;
  clientX: number;
  clientY: number;
  /** False once the pointer has left the viewport. */
  inside: boolean;
  /** The position on the drawing plane, or null if the pointer is off it. */
  point: PlanPoint | null;
  shift: boolean;
  /** Ctrl (or Cmd) is held. */
  ctrl?: boolean;
  /** True when this is not a real mouse movement but a re-read of a still cursor after the camera moved. */
  replay?: boolean;
}

export interface Tool {
  activate(): void;
  /** Drop anything half-done and hide previews. */
  deactivate(): void;
  pointerMove(p: PlanPointer): void;
  /** Left button pressed. Runs before the camera controls see the press. */
  pointerDown(p: PlanPointer): void;
  /** Ctrl + Z, before the document's Undo: return true if the tool took back a step of its own (e.g. a wall chain's start point). */
  undoStep?(): boolean;
  /** The document was swapped by Undo / Redo. Without this the tool is simply restarted. */
  restore?(): void;
  /**
   * A right-click - the right button pressed and released without dragging (a drag pans, and RMB never places).
   * The Foundation Tool opens its menu at the cursor. Return true if it was used.
   */
  contextMenu?(p: PlanPointer): boolean;
  /** Return true if the key was used, so global hotkeys do not also act on it. */
  keyDown(e: KeyboardEvent): boolean;
  keyUp(e: KeyboardEvent): void;
  /** The camera moved, or the document, selection or display units changed: redraw anything on screen. */
  refresh(): void;
}

/** What the tools work with. */
export interface ToolContext {
  editor: Editor;
  viewer: Viewer;
  /** The current model (it is rebuilt whenever the document changes). */
  built(): BuiltModel;
  /** The layer for markers and labels drawn over the viewport. */
  layer: HTMLElement;
  notify(message: string, isError?: boolean): void;
  /**
   * Show what the pointer is over (a faint tint), or nothing.
   * @param part with a wall's id: just that part of the wall (a face, a layer, a framing member - see Picked.part)
   */
  hover(id: string | null, part?: string | null): void;
}

export interface Picked {
  /** The element that was hit: a wall, or something hosted on one (an opening, a trim run, a fixture); a foundation, or an access / penetration cut into one. */
  id: string;
  /** The wall a hosted element is on (the foundation of an access); for anything else the same as `id`. Whole-object actions (selecting, moving) use this. */
  hostId: string;
  /**
   * A named part of the element. For a hosted element: the first userData.part walking up from the hit mesh,
   * e.g. a wainscot's "cap". For a wall: "face:interior" / "face:exterior" (a side face), "layer:<n>" (a layer
   * of its assembly, on the wall's top or ends), "framing:<n>" (a framing member, in Framing View) - or null
   * where the hit is on no part (the cut sides of an opening). For a foundation: the userData.part of the mesh that
   * was hit - "slab", "wall:<edgeId>", "footing:<edgeId>", "pier:<id>"... (the contract in foundations.ts).
   */
  part: string | null;
  hit: THREE.Intersection;
}

/**
 * The id of the wall a hosted element (opening, trim, fixture) is on, or of the foundation an access / penetration
 * is cut into; any other id is returned as it is.
 */
export function hostIdOf(ctx: ToolContext, id: string): string {
  const element = getElement(ctx.editor.doc, id);
  if (element?.kind === "access") return element.foundationId;
  return element && (element.kind === "opening" || element.kind === "trim" || element.kind === "fixture") ? element.wallId : id;
}

/**
 * The document element under the pointer, if any. Generated meshes (corner fills), faded stories and
 * drawing marks (a door's swing arc) are looked through.
 */
export function pickElement(ctx: ToolContext, p: PlanPointer): Picked | null {
  const owner = (object: THREE.Object3D): string | null => {
    for (let o: THREE.Object3D | null = object; o; o = o.parent) if (o.userData.elementId) return o.userData.elementId as string;
    return null;
  };
  const annotation = (object: THREE.Object3D): boolean => {
    for (let o: THREE.Object3D | null = object; o; o = o.parent) if (o.userData.layer === "annotation") return true;
    return false;
  };
  const hit = ctx.viewer.pick(p.clientX, p.clientY, (object) => owner(object) !== null && !annotation(object) && !ctx.built().isFaded(object));
  if (!hit) return null;
  const id = owner(hit.object)!;
  let part: string | null = null;
  for (let o: THREE.Object3D | null = hit.object; o && !part; o = o.userData.elementId ? null : o.parent) part = (o.userData.part as string | undefined) ?? null;
  // A wall's own mesh is one object: which of its faces or layers was hit is read from the hit itself.
  if (!part && hit.object.userData.elementId === id && getElement(ctx.editor.doc, id)?.kind === "wall") part = wallPartAt(hit.object as THREE.Mesh, hit);
  return { id, hostId: hostIdOf(ctx, id), part, hit };
}

/** What was picked, without the hit itself (an opening picked by its hole has none). */
export type PickedElement = Pick<Picked, "id" | "hostId" | "part">;

/**
 * pickElement for the Selector, with one thing more in a Wall Elevation: any object of the elevation's wall can
 * be picked there, and an opening that is just a hole (an Unlisted one, a passage, an open door) has nothing in
 * it to hit - the ray goes through to whatever is behind the wall, or to nothing. So where the pointer is inside
 * the rough opening of one of the wall's openings, and nothing in front of the wall's face was hit, that opening
 * is what is picked. (Outside the wall's outline nothing changes: that is empty space, or another object.)
 */
export function pickInElevation(ctx: ToolContext, p: PlanPointer): PickedElement | null {
  const picked = pickElement(ctx, p);
  const elevation = ctx.editor.elevation;
  if (!elevation || !ctx.viewer.inElevation || picked?.hostId === elevation.wallId) return picked;
  const wall = getElement(ctx.editor.doc, elevation.wallId);
  if (wall?.kind !== "wall") return picked;
  const at = elevationFacePoint(ctx.editor.doc, wall, elevation.face, ctx.viewer.pointerRay(p.clientX, p.clientY));
  if (!at || (picked && picked.hit.distance < at.distance)) return picked; // (something stands in front of the face there)
  const opening = openingAtFacePoint(ctx.editor.doc, wall.id, at.x, at.y);
  return opening ? { id: opening.id, hostId: wall.id, part: null } : picked;
}

/** What a plain click in the Selector acts on. */
export interface ClickTarget {
  /** The wall, or the hosted element (component). */
  id: string;
  /** True: `id` is a component of the selected wall, to be focused on its own. */
  component: boolean;
  /** A part to focus: of the component (a wainscot's "cap"), or - with component false - of the wall itself ("face:interior", "layer:2", "framing:14"). */
  part: string | null;
}

/**
 * What a plain click in the Selector would act on, given what is selected now:
 *  - the first click on a wall always takes the whole wall, whatever part of it (or whatever hosted on it) was hit;
 *  - once that wall is the single selection, a click on one of its hosted elements takes that element, and a
 *    click on one of the wall's own parts - a face, a layer of its assembly showing on its top or ends, a framing
 *    member - takes that part;
 *  - a click on the part that already has the focus goes back to the whole wall (so does a click on a
 *    surface that is no part: the cut sides of an opening).
 * A foundation works the same way: the first click takes the foundation; once it is the single selection, a click
 * on one of its accesses / penetrations takes that access (a component), and a click on one of its parts - the
 * slab, a footing, a foundation wall, a pier, a footprint edge - takes that part.
 * Only what was actually hit counts: seen from above in Floorplan View, that is the wall's top (its layers) and
 * whatever stands out past it - not the openings hidden inside the wall. (A Wall Elevation shows the face, and
 * there every object of the wall can be hit.)
 */
export function clickTargetFor(
  selection: { selectedId: string | null; selectedComponent: string | null; selectedPart: string | null },
  picked: PickedElement | null,
): ClickTarget | null {
  if (!picked) return null;
  const onSelectedWall = selection.selectedId === picked.hostId;
  if (picked.id !== picked.hostId) {
    return onSelectedWall ? { id: picked.id, component: true, part: picked.part } : { id: picked.hostId, component: false, part: null };
  }
  const focused = !selection.selectedComponent && selection.selectedPart === picked.part;
  return { id: picked.id, component: false, part: onSelectedWall && !focused ? picked.part : null };
}

export function clickTarget(ctx: ToolContext, picked: PickedElement | null): ClickTarget | null {
  return clickTargetFor(ctx.editor, picked);
}
