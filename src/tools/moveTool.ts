// Move Tool: click an object to target all of it, or click one of its joints (a wall's end) to
// target just that; Shift + click adds more objects, which then move together as one.
// The arrow keys move the target in exact steps along the ground, relative to where the camera
// faces: up = away from the viewer, snapped to the nearest of north / east / south / west.
// Ctrl + arrows on a joint change the wall's length instead.
// A foundation moves like any object (everything that stands on it - its supported walls, its accesses - moves
// with it), and its joints are its footprint's outer corners: moving one reshapes the footprint, and the walls
// standing on the two edges that meet there follow. An edit that would leave an access without room (its edge
// got too short) is refused by the document's rules, and that access flashes red.
import type { BuildingElement } from "../document/types";
import { displayName, getElement, storyOf } from "../document/document";
import { canMove, jointsOf, lineDirection, moveElements, moveJoint, resizeAtJoint, MIN_WALL_LENGTH, type Joint } from "../document/move";
import type { PlanPoint } from "../document/types";
import { pickElement, type PlanPointer, type Tool, type ToolContext } from "./tool";
import { createCursorBadge, type CursorBadge } from "./cursorBadge";
import { MOVE_ICON } from "./toolIcons";

/** How close (in screen pixels) the pointer must be to a joint to pick it rather than the whole object. */
const JOINT_PICK_PIXELS = 13;

/** Each arrow as [steps forward, steps to the right], from the viewer's point of view. */
const ARROWS: Record<string, [forward: number, right: number]> = {
  ArrowUp: [1, 0], ArrowDown: [-1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1],
};

interface JointHit { element: BuildingElement; joint: Joint; distance: number }

export class MoveTool implements Tool {
  private handles: HTMLDivElement[] = [];
  /** The wall's direction when its joint was picked, and for which "id/joint" - it decides pivot vs. whole-wall moves. */
  private picked: { key: string; line: PlanPoint | null } | null = null;
  private hover: HTMLDivElement;
  /** The omni-directional arrow beside the pointer while it is over nothing that can be moved (an object or a joint). */
  private badge: CursorBadge;

  constructor(private ctx: ToolContext) {
    this.badge = createCursorBadge(ctx.layer);
    this.hover = document.createElement("div");
    this.hover.className = "joint-handle hover";
    this.hover.hidden = true;
    ctx.layer.appendChild(this.hover);
  }

  activate() { this.refresh(); }

  deactivate() {
    this.ctx.hover(null);
    this.hover.hidden = true;
    this.badge.hide();
    this.handles.forEach((h) => h.remove());
    this.handles = [];
  }

  /** Where a joint is on screen. Joints sit on the base of their element's story. */
  private jointOnScreen(element: BuildingElement, joint: Joint, y?: number) {
    const base = storyOf(this.ctx.editor.doc, element)?.baseElevation ?? 0;
    return this.ctx.viewer.worldToScreen(joint.point.x, y ?? base, joint.point.z);
  }

  /** The joints near the pointer, nearest first. */
  private jointsNear(p: PlanPointer, picked: ReturnType<typeof pickElement>): JointHit[] {
    const { editor } = this.ctx;
    const hits: JointHit[] = [];
    for (const element of editor.doc.elements) {
      if (!canMove(element)) continue;
      const object = this.ctx.built().objects.get(element.id);
      if (!object || this.ctx.built().isFaded(object)) continue;
      // A short wall on screen: its joints only catch near their own end, so the middle still takes the whole wall.
      const ends = jointsOf(element).map((j) => this.jointOnScreen(element, j));
      const onScreen = ends.length === 2 ? Math.hypot(ends[0].x - ends[1].x, ends[0].y - ends[1].y) : Infinity;
      const radius = Math.min(JOINT_PICK_PIXELS, Math.max(3, onScreen * 0.3));
      for (const joint of jointsOf(element)) {
        // On the ground line, or - when the pointer is on an object - at the height where that was hit
        // (so the top of a corner works like its foot).
        const heights = picked ? [undefined, picked.hit.point.y] : [undefined];
        const distance = Math.min(...heights.map((y) => {
          const s = this.jointOnScreen(element, joint, y);
          return Math.hypot(s.x - p.screenX, s.y - p.screenY);
        }));
        if (distance <= radius) hits.push({ element, joint, distance });
      }
    }
    // The object actually under the pointer comes first, then the nearest. A wall standing on a foundation hands
    // that first place to the foundation: at a corner where its end meets the footprint's, the foundation's corner is
    // what is meant (the walls on it follow) - a second click there still steps on to the wall's own end.
    const under = picked ? getElement(editor.doc, picked.hostId) : undefined;
    const first = under?.kind === "wall" && under.support ? under.support.foundationId : picked?.hostId;
    return hits.sort((a, b) => Number(b.element.id === first) - Number(a.element.id === first) || a.distance - b.distance);
  }

  pointerMove(p: PlanPointer) {
    // No joint ring while several objects are selected or Shift is held: then clicks take whole objects.
    const joints = p.inside && !p.shift && this.ctx.editor.selectedIds.length < 2;
    const under = p.inside ? pickElement(this.ctx, p) : null;
    this.ctx.hover(under?.hostId ?? null); // the object under the pointer is tinted faintly: it can be clicked (an opening, trim run or fixture counts as its wall)
    const near = joints ? this.jointsNear(p, under)[0] : undefined;
    this.hover.hidden = !near;
    if (near) {
      const s = this.jointOnScreen(near.element, near.joint);
      this.hover.style.left = `${s.x}px`;
      this.hover.style.top = `${s.y}px`;
    }
    // Over nothing movable, the tool says what it does with a small icon beside the pointer.
    this.badge.update(p, under || near ? null : MOVE_ICON, "Move");
    this.refresh();
  }

  pointerDown(p: PlanPointer) {
    const { editor } = this.ctx;
    const picked = pickElement(this.ctx, p);
    if (p.shift) {
      // Shift + click adds the whole object to the selection (or takes it out). Joints are one object's business.
      if (picked) editor.toggleSelected(picked.hostId);
      this.refresh();
      return;
    }
    const near = this.jointsNear(p, picked);
    if (near.length) {
      // Several walls can end at the same corner: clicking again steps through them.
      const current = near.findIndex((h) => h.element.id === editor.selectedId && h.joint.key === editor.selectedJoint);
      const next = near[(current + 1) % near.length];
      editor.select(next.element.id, next.joint.key);
      this.picked = { key: `${next.element.id}/${next.joint.key}`, line: lineDirection(next.element) };
    } else if (picked) {
      editor.select(picked.hostId); // what is hosted on a wall moves with it: a hit on it is a hit on the wall
    } else {
      editor.select(null);
    }
    this.refresh();
  }

  keyDown(e: KeyboardEvent): boolean {
    const { editor, viewer } = this.ctx;
    if (e.key === "Escape" && editor.hasSelection) { editor.select(null); return true; }
    // By key position (e.code), so the numpad's 2/4/6/8 - arrows when Num Lock is off - stay view keys.
    const arrow = ARROWS[e.code];
    if (!arrow || e.metaKey || e.altKey) return false;
    const elements = editor.selectedElements;
    if (!elements.length) return true; // keep the arrow keys from scrolling anything
    // One press = one step of the snap grid; with Shift, a fine step.
    const step = e.shiftKey ? editor.grid.fine : editor.grid.snap;
    const forward = viewer.facing(), right = { x: -forward.z, z: forward.x };
    const dx = (forward.x * arrow[0] + right.x * arrow[1]) * step;
    const dz = (forward.z * arrow[0] + right.z * arrow[1]) * step;

    if (e.ctrlKey) {
      // Ctrl + arrow: change the wall's length at the targeted joint.
      const element = editor.selected;
      if (!element || !editor.selectedJoint || element.kind !== "wall") {
        this.ctx.notify("Ctrl + arrow keys change a wall's length: pick one of its ends with the Move Tool first.");
        return true;
      }
      const result = resizeAtJoint(element, editor.selectedJoint, dx, dz);
      if (result === "across") { this.ctx.notify("Ctrl + arrow keys change the length: press an arrow that points along the wall."); return true; }
      if (result === "too short") { this.ctx.notify(`The wall cannot get shorter than ${MIN_WALL_LENGTH * 100} cm.`); return true; }
      if (result === "nothing") return true;
      editor.documentChanged();
      return true;
    }

    const movable = elements.filter(canMove);
    if (!movable.length) {
      const element = elements[0];
      const parent = getElement(editor.doc, element.kind === "access" ? element.foundationId : (element as { wallId?: string }).wallId);
      this.ctx.notify(`${displayName(element)} is attached to ${parent ? displayName(parent) : "its parent"} and moves with it.`);
      return true;
    }
    if (elements.length === 1 && editor.selectedJoint) {
      const key = `${elements[0].id}/${editor.selectedJoint}`;
      if (this.picked?.key !== key) this.picked = { key, line: lineDirection(elements[0]) };
      // (with the document: a foundation corner takes the walls standing on its two edges along)
      moveJoint(elements[0], editor.selectedJoint, dx, dz, this.picked.line ?? undefined, editor.doc);
    }
    // Several objects move together, as one. A foundation takes what stands on it along (its supported walls),
    // once - a supported wall that is selected too is not moved twice.
    else moveElements(editor.doc, movable, dx, dz);
    editor.documentChanged();
    return true;
  }

  keyUp() {}

  /** Draw a handle on each joint of the targeted object; the targeted joint is filled. With several objects selected there are none. */
  refresh() {
    const { editor } = this.ctx;
    const element = editor.tool === "move" && editor.view !== "free" ? editor.selected : undefined;
    const joints = element ? jointsOf(element) : [];
    while (this.handles.length > joints.length) this.handles.pop()!.remove();
    while (this.handles.length < joints.length) {
      const handle = document.createElement("div");
      handle.className = "joint-handle";
      this.ctx.layer.appendChild(handle);
      this.handles.push(handle);
    }
    joints.forEach((joint, i) => {
      const s = this.jointOnScreen(element!, joint);
      const handle = this.handles[i];
      handle.style.left = `${s.x}px`;
      handle.style.top = `${s.y}px`;
      handle.classList.toggle("targeted", joint.key === editor.selectedJoint);
      handle.dataset.joint = joint.key;
    });
  }
}
