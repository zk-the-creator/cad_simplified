// Foundation Tool (key 4): draw a foundation's footprint on the bottom story, and - Alt - cut its accesses and
// penetrations (foundationAccessTool.ts).
// Footprint mode works like the Wall Tool: the same cursor (grid, grid-line crossings pull, green boxes on ends,
// Shift axis lock, Ctrl free - snap.ts cursorSnap), typed lengths with the length bar. LMB starts a chain, every
// LMB adds a corner (never one crossing or touching the outline so far - not even at an earlier corner), and the
// chain only ends by clicking its FIRST corner: the document then decides whether the
// footprint is a valid one (closed, simple, big enough - footprintProblem) and the foundation is built, of the
// type the Up / Down arrows chose (1 - 6, shown on the cursor badge). Esc, switching tools or views, or any other
// way out abandons the chain: nothing is built. The outer corners of existing foundations show as green boxes, so
// a new footprint (of any type: a house, then its garage pavement) can start and end on them.
// Right-click (a press and release without dragging - a drag still pans) opens a small menu at the cursor: on a
// foundation "Place walls along perimeter" (not on a pavement: no walls stand on it), inside a closed loop of walls "Create foundation from walls".
import * as THREE from "three";
import type { FoundationElement, FoundationType, PlanPoint, WallElement } from "../document/types";
import { displayName, getElement, storiesInOrder } from "../document/document";
import {
  FOUNDATION_TYPES, FOUNDATION_TYPE_ORDER, closedWallLoop, footprintProblem, foundationCornerPoints, foundationFromWalls,
  newFoundation, placeWallsAlongPerimeter,
} from "../document/foundations";
import { formatLength } from "../units";
import type { LengthBar } from "../ui/lengthBar";
import { pickElement, type PlanPointer, type Tool, type ToolContext } from "./tool";
import { cursorSnap, direction, distance, tidyPoint, type CursorEnd, type CursorSnap } from "./snap";
import { createCursorBadge, type CursorBadge } from "./cursorBadge";
import { FOUNDATION_ICON } from "./toolIcons";
import { FoundationAccessTool } from "./foundationAccessTool";
import "./foundationTool.css";

/** What the Foundation Tool is doing. Alt switches; changing the tool or the view goes back to "footprint". */
export type FoundationMode = "footprint" | "access";
export const FOUNDATION_MODES: FoundationMode[] = ["footprint", "access"];

/** The type after (+1) or before (-1) this one in the 1 - 6 order, wrapping around. */
export function nextFoundationType(type: FoundationType, step: 1 | -1): FoundationType {
  const order = FOUNDATION_TYPE_ORDER;
  return order[(order.indexOf(type) + step + order.length) % order.length];
}

/** The story foundations are drawn on: the bottom one. */
export const bottomStoryId = (doc: Parameters<typeof storiesInOrder>[0]): string | undefined => storiesInOrder(doc)[0]?.id;

/** The view label's line for the mode. Kept short: it has to fit beside the inspector. */
export function foundationModeLabel(mode: FoundationMode, type: FoundationType): string {
  return mode === "access" ? "Access & Penetrations (Alt)" : `Foundation ${FOUNDATION_TYPES[type].number} - ${FOUNDATION_TYPES[type].label}`;
}

/** What the tool says when its footprint mode starts. */
export function footprintHint(type: FoundationType): string {
  return `Foundation ${FOUNDATION_TYPES[type].number}: ${FOUNDATION_TYPES[type].label}. Click the corners of the footprint and click the first corner again to close it. Up / Down arrows change the type, Alt cuts accesses.`;
}

const same = (a: PlanPoint, b: PlanPoint) => Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.z - b.z) < 1e-9;

/** Whether the segments a-b and c-d cross or touch (anywhere but at a shared end point). */
export function segmentsTouch(a: PlanPoint, b: PlanPoint, c: PlanPoint, d: PlanPoint): boolean {
  const cross = (o: PlanPoint, p: PlanPoint, q: PlanPoint) => (p.x - o.x) * (q.z - o.z) - (p.z - o.z) * (q.x - o.x);
  const d1 = cross(c, d, a), d2 = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d);
  const eps = 1e-12;
  if (((d1 > eps && d2 < -eps) || (d1 < -eps && d2 > eps)) && ((d3 > eps && d4 < -eps) || (d3 < -eps && d4 > eps))) return true;
  // collinear or touching: a point of one segment lies on the other
  const on = (p: PlanPoint, q: PlanPoint, r: PlanPoint) =>
    Math.abs(cross(p, q, r)) <= eps && Math.min(p.x, q.x) - 1e-9 <= r.x && r.x <= Math.max(p.x, q.x) + 1e-9 && Math.min(p.z, q.z) - 1e-9 <= r.z && r.z <= Math.max(p.z, q.z) + 1e-9;
  const shared = (p: PlanPoint) => same(p, c) || same(p, d);
  return (on(c, d, a) && !shared(a)) || (on(c, d, b) && !shared(b)) || (on(a, b, c) && !same(c, a) && !same(c, b)) || (on(a, b, d) && !same(d, a) && !same(d, b));
}

/**
 * Whether the next side of a footprint being drawn - from its last corner to `next` - would cross (or run along)
 * one of the sides already drawn. Closing the chain (next = the first corner) is checked against the sides that do
 * not meet the first corner. A footprint must be a simple polygon, so such a corner is refused at once.
 */
export function chainWouldCross(chain: PlanPoint[], next: PlanPoint): boolean {
  if (revisitsCorner(chain, next)) return true;
  if (chain.length < 2) return false;
  const last = chain[chain.length - 1];
  const closing = same(next, chain[0]);
  for (let i = 0; i < chain.length - 2; i++) {
    if (closing && i === 0) continue; // (the first side meets the closing side at the first corner)
    if (segmentsTouch(last, next, chain[i], chain[i + 1])) return true;
  }
  // Coming straight back along the last side also folds the outline onto itself.
  const before = chain[chain.length - 2], d1 = direction(before, last), d2 = direction(last, next);
  return !!d1 && !!d2 && Math.abs(d1.x + d2.x) < 1e-9 && Math.abs(d1.z + d2.z) < 1e-9;
}

/**
 * Whether `next` lands on a corner already placed other than the first one (and the last: clicking that again adds
 * nothing). Only the first corner closes a footprint; coming back to any other corner makes the outline touch itself
 * at that corner - not a simple polygon - so it is refused at the click, like a crossing.
 */
export function revisitsCorner(chain: PlanPoint[], next: PlanPoint): boolean {
  for (let i = 1; i < chain.length - 1; i++) if (same(chain[i], next)) return true;
  return false;
}

/** Why the next corner (not the closing one) is refused, or null. */
export function nextCornerProblem(chain: PlanPoint[], next: PlanPoint): string | null {
  if (revisitsCorner(chain, next)) return "Only the first corner closes a footprint: it cannot touch itself at another corner.";
  return chainWouldCross(chain, next) ? CROSSING : null;
}
const CROSSING = "A footprint cannot cross or fold back over itself.";

/**
 * Whether the right-click menu offers "Place walls along perimeter" on a foundation of this type: not on a pavement
 * (a driveway, sidewalk or patio carries no walls).
 */
export const offersPerimeterWalls = (type: FoundationType): boolean => !FOUNDATION_TYPES[type].has.pavement;

/** What the tool says when a foundation is built: its type, and - where walls can stand on it - the right-click. */
export function builtMessage(name: string, type: FoundationType): string {
  return offersPerimeterWalls(type)
    ? `${name}: ${FOUNDATION_TYPES[type].label}. Right-click it to place walls along its perimeter.`
    : `${name}: ${FOUNDATION_TYPES[type].label} (a driveway, sidewalk or patio: no walls stand on it).`;
}

/** The footprint's translucent preview: the slab this thick, under the drawing plane. */
const PREVIEW_SLAB = 4 * 0.0254;
const ACCENT = 0x2563eb, BLOCKED = 0xc62828;
const fillMaterial = new THREE.MeshBasicMaterial({ color: ACCENT, transparent: true, opacity: 0.28, depthTest: false, side: THREE.DoubleSide });
const blockedFill = new THREE.MeshBasicMaterial({ color: BLOCKED, transparent: true, opacity: 0.28, depthTest: false, side: THREE.DoubleSide });
const lineMaterial = new THREE.LineBasicMaterial({ color: 0x1741a6, depthTest: false });
const blockedLine = new THREE.LineBasicMaterial({ color: BLOCKED, depthTest: false });
const closingLine = new THREE.LineDashedMaterial({ color: 0x1741a6, dashSize: 0.15, gapSize: 0.1, transparent: true, opacity: 0.7, depthTest: false });

/** One entry of the right-click menu. */
export interface MenuAction { label: string; hint: string; run: () => void }

export class FoundationTool implements Tool {
  mode: FoundationMode = "footprint";
  /** The type a closed footprint gets (Up / Down arrows). */
  type: FoundationType = "slab-thickened-edge";
  /** Called whenever the mode or the type changes (toolbar icon, view label). */
  onModeChange: () => void = () => {};
  /** Access & Penetrations (Alt). */
  readonly access: FoundationAccessTool;

  /** The corners placed so far; empty = no footprint being drawn. */
  private chain: PlanPoint[] = [];
  private pointer: PlanPointer | null = null;
  private ctrl = false;
  private shift = false;
  private latched = false;
  private aim: PlanPoint = { x: 1, z: 0 };
  private holdAim = false;
  private beforeTyping: PlanPoint | null = null;
  private pinned: PlanPoint | null = null;
  private altAlone = false;
  private resumeMode: FoundationMode | null = null;

  private marker: HTMLDivElement;
  private startMarker: HTMLDivElement;
  private label: HTMLDivElement;
  private badge: CursorBadge;
  private menu: HTMLDivElement;
  private preview = new THREE.Group();

  constructor(private ctx: ToolContext, private bar: LengthBar) {
    const make = (cls: string) => { const d = document.createElement("div"); d.className = cls; d.hidden = true; ctx.layer.appendChild(d); return d; };
    this.marker = make("snap-marker");
    this.startMarker = make("snap-marker start");
    this.label = make("length-label");
    this.menu = make("tool-menu");
    this.menu.setAttribute("role", "menu");
    this.badge = createCursorBadge(ctx.layer);
    this.preview.name = "FoundationPreview";
    ctx.viewer.overlay.add(this.preview);
    this.access = new FoundationAccessTool(ctx);
    this.access.onChange = () => this.onModeChange();
    // Alt on its own only: not Alt + another key, not with a mouse button pressed meanwhile, not Alt + Tab away.
    window.addEventListener("keydown", (e) => { if (e.key !== "Alt") this.altAlone = false; }, true);
    for (const press of ["pointerdown", "mousedown"]) window.addEventListener(press, () => { this.altAlone = false; }, true);
    window.addEventListener("blur", () => { this.altAlone = false; });
  }

  private get editor() { return this.ctx.editor; }
  private get viewer() { return this.ctx.viewer; }
  get typeNumber(): number { return FOUNDATION_TYPES[this.type].number; }
  /** The view label's line for the mode. */
  get modeLabel(): string { return foundationModeLabel(this.mode, this.type); }
  /** The corners of the footprint being drawn (for the automated checks). */
  get corners(): PlanPoint[] { return this.chain.map((p) => ({ ...p })); }
  private get onBottomStory(): boolean { return this.editor.activeStoryId === bottomStoryId(this.editor.doc); }
  private get locked(): boolean { return this.latched || (this.shift && !this.bar.isOpen); }

  // ---------- modes ----------

  private setMode(mode: FoundationMode) {
    if (mode === this.mode) return;
    this.mode = mode;
    if (mode === "footprint") this.access.leave();
    else { this.dropChain(); this.access.enter(); }
    this.closeMenu();
    this.onModeChange();
    this.refresh();
  }

  /** Alt: footprint <-> access & penetrations (the Selector's Alt on a foundation in Floorplan View comes in here too). */
  stepMode() {
    const next: FoundationMode = this.mode === "footprint" ? "access" : "footprint";
    const hadElevation = !!this.editor.elevation;
    this.setMode(next);
    if (next === "footprint") {
      this.editor.setElevation(null);
      this.ctx.notify(hadElevation ? "Back to drawing footprints, in the aerial Floorplan View." : footprintHint(this.type));
      return;
    }
    this.ctx.notify(this.access.hint());
  }

  /** Up / Down: the next or previous foundation type. */
  cycleType(step: 1 | -1) {
    this.type = nextFoundationType(this.type, step);
    this.ctx.notify(`Foundation ${this.typeNumber}: ${FOUNDATION_TYPES[this.type].label}`);
    this.onModeChange();
    this.refresh();
  }

  activate() {
    const resume = this.editor.elevation ? this.resumeMode : null;
    this.resumeMode = null;
    if (resume) this.setMode(resume);
    this.refresh();
  }

  deactivate() {
    this.altAlone = false;
    // As the Wall Tool: the Selector may take over inside an elevation (to pick the accesses there); it stays up
    // and the mode is resumed when the Foundation Tool comes back. Anything else goes back to footprints.
    const toSelector = !!this.editor.elevation && this.editor.tool === "select" && this.mode !== "footprint";
    this.resumeMode = toSelector ? this.mode : null;
    this.setMode("footprint");
    if (!toSelector) this.editor.setElevation(null);
    this.dropChain(); // an unfinished footprint is abandoned: nothing is built
    this.closeMenu();
    this.pointer = null;
    this.marker.hidden = true;
    this.badge.hide();
  }

  private dropChain() {
    this.chain = [];
    this.pinned = null;
    this.bar.close();
    this.latched = false;
    this.refresh();
  }

  // ---------- pointer ----------

  pointerMove(p: PlanPointer) {
    this.pointer = p;
    this.shift = p.shift;
    this.ctrl = !!p.ctrl;
    if (this.mode === "access") { this.access.pointerMove(p); this.badge.hide(); return; }
    if (!p.replay) { this.holdAim = false; this.pinned = null; }
    this.refresh();
  }

  pointerDown(p: PlanPointer) {
    // A click elsewhere closes the right-click menu - and does only that.
    if (!this.menu.hidden) { this.closeMenu(); return; }
    if (this.mode === "access") { this.access.pointerDown(p); return; }
    if (this.chain.length && this.bar.isOpen) {
      if (this.bar.submit() === "commit") this.commitTyped(); else this.refresh();
      return;
    }
    this.pointer = p;
    this.shift = p.shift;
    this.ctrl = !!p.ctrl;
    this.holdAim = false;
    this.pinned = null;
    if (!this.onBottomStory) { this.ctx.notify(this.bottomStoryMessage()); return; }
    const target = this.target();
    if (!target) return;
    this.addCorner(target.point);
  }

  private bottomStoryMessage(): string {
    const bottom = storiesInOrder(this.editor.doc)[0];
    return `Foundations are drawn on the bottom story${bottom ? ` (${bottom.name})` : ""}: make it the active story first.`;
  }

  /** Add a corner - or, on the first corner, close the footprint and build the foundation. */
  private addCorner(raw: PlanPoint) {
    const point = tidyPoint(raw);
    if (!this.chain.length) {
      this.chain = [point];
      this.aim = { x: 1, z: 0 };
      this.refresh();
      return;
    }
    const last = this.chain[this.chain.length - 1];
    if (same(point, last)) return; // (a second click on the same spot adds nothing)
    if (same(point, this.chain[0])) {
      if (this.chain.length < 3) { this.ctx.notify("A footprint needs at least three corners before it can be closed.", true); return; }
      this.close();
      return;
    }
    const problem = nextCornerProblem(this.chain, point);
    if (problem) { this.ctx.notify(problem, true); return; }
    this.chain.push(point);
    this.bar.close();
    this.latched = false;
    this.refresh();
  }

  /** The chain was closed on its first corner: build the foundation if the footprint is a valid one. */
  private close() {
    const { editor } = this;
    if (chainWouldCross(this.chain, this.chain[0])) { this.ctx.notify("A footprint cannot cross or fold back over itself.", true); return; }
    const problem = footprintProblem(this.chain, this.type);
    if (problem) { this.ctx.notify(problem, true); return; } // the chain stays: a corner can be taken back (Ctrl + Z) or moved on
    const foundation = newFoundation(editor.doc, editor.activeStoryId, this.type, this.chain);
    if (!editor.documentChanged()) { this.refresh(); return; }
    this.chain = [];
    this.bar.close();
    this.latched = false;
    editor.select(foundation.id);
    this.ctx.notify(builtMessage(displayName(foundation), this.type));
    this.refresh();
  }

  private commitTyped() {
    const length = this.bar.meters()!;
    const dir = this.currentDirection();
    const last = this.chain[this.chain.length - 1];
    this.holdAim = true;
    const point = tidyPoint({ x: last.x + dir.x * length, z: last.z + dir.z * length });
    // A typed length that lands on the first corner closes the footprint like a click there.
    this.addCorner(distance(point, this.chain[0]) < 1e-6 ? this.chain[0] : point);
    this.pinned = this.chain.length ? this.chain[this.chain.length - 1] : null;
    this.refresh();
  }

  // ---------- keys ----------

  keyDown(e: KeyboardEvent): boolean {
    if (e.key === "Alt") { if (!e.repeat) this.altAlone = true; return true; }
    if (e.key === "Escape" && !this.menu.hidden) { this.closeMenu(); return true; }
    if (this.mode === "access") return this.access.keyDown(e);
    if (e.key === "Shift") { this.shift = true; this.refresh(); return false; }
    if (e.key === "Control" || e.key === "Meta") { this.ctrl = true; this.refresh(); return false; }
    if ((e.code === "ArrowUp" || e.code === "ArrowDown") && !e.ctrlKey && !e.metaKey && !this.bar.isOpen) {
      this.cycleType(e.code === "ArrowUp" ? 1 : -1);
      return true;
    }
    if (!this.chain.length) return false;
    if (e.key === "Escape") {
      this.dropChain();
      this.ctx.notify("Footprint abandoned: nothing was built.");
      return true;
    }
    const wasOpen = this.bar.isOpen;
    const dotBefore = wasOpen ? null : this.pinned ?? this.target()?.point ?? null;
    const result = this.bar.key(e);
    if (!wasOpen && this.bar.isOpen) { if (this.shift) this.latched = true; this.beforeTyping = dotBefore; }
    if (wasOpen && !this.bar.isOpen) this.pinned = this.beforeTyping;
    if (!this.bar.isOpen) this.latched = false;
    if (result === "commit") { this.commitTyped(); return true; }
    if (result === "handled") { this.refresh(); return true; }
    return false;
  }

  keyUp(e: KeyboardEvent) {
    if (e.key === "Alt") {
      const alone = this.altAlone;
      this.altAlone = false;
      if (alone) this.stepMode();
      return;
    }
    if (this.mode === "access") { this.access.keyUp(e); return; }
    if (e.key === "Shift") { this.shift = false; this.refresh(); }
    if (e.key === "Control" || e.key === "Meta") { this.ctrl = false; this.refresh(); }
  }

  /** Ctrl + Z while drawing: take back the last corner (the footprint is not in the document yet). */
  undoStep(): boolean {
    if (this.mode === "access") return this.access.undoStep();
    if (!this.chain.length) return false;
    this.chain.pop();
    this.bar.close();
    this.latched = false;
    this.pinned = null;
    this.ctx.notify(this.chain.length ? "Took back the last corner" : "Took back the first corner");
    this.refresh();
    return true;
  }

  /** Undo / Redo swapped the document: a footprint being drawn is not in it, so it simply carries on. */
  restore() {
    this.closeMenu();
    this.access.restore();
    this.refresh();
  }

  // ---------- right-click menu ----------

  /** What the right-click menu offers at this spot. */
  menuActions(p: PlanPointer): MenuAction[] {
    const { editor } = this;
    const actions: MenuAction[] = [];
    const picked = p.inside ? pickElement(this.ctx, p) : null;
    const hit = picked ? getElement(editor.doc, picked.hostId) : undefined;
    if (hit?.kind === "foundation" && offersPerimeterWalls(hit.foundationType)) {
      const foundation = hit;
      actions.push({
        label: "Place walls along perimeter",
        hint: `Exterior walls on every edge of ${displayName(foundation)} that has none, their outer core faces on the foundation's edge`,
        run: () => this.placeWalls(foundation),
      });
    }
    const storyId = bottomStoryId(editor.doc);
    const loop = storyId ? closedWallLoop(editor.doc, storyId, p.point ?? undefined) : null;
    if (loop && loop.length) {
      actions.push({
        label: "Create foundation from walls",
        hint: `Foundation ${this.typeNumber} (${FOUNDATION_TYPES[this.type].label}) under these ${loop.length} walls, along their outer core faces`,
        run: () => this.fromWalls(loop),
      });
    }
    return actions;
  }

  /** A right-click (press and release without dragging): open the menu at the cursor. */
  contextMenu(p: PlanPointer): boolean {
    this.closeMenu();
    const actions = this.menuActions(p);
    if (!actions.length) {
      const picked = p.inside ? pickElement(this.ctx, p) : null;
      const hit = picked ? getElement(this.editor.doc, picked.hostId) : undefined;
      const onPavement = hit?.kind === "foundation" && !offersPerimeterWalls(hit.foundationType);
      this.ctx.notify(onPavement
        ? `No walls stand on a pavement (${displayName(hit)}). Right-click a house foundation to place walls along its perimeter, or inside a closed loop of walls to create a foundation from them.`
        : "Right-click a foundation to place walls along its perimeter, or inside a closed loop of walls to create a foundation from them.");
      return true;
    }
    this.menu.replaceChildren(...actions.map((action) => {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "tool-menu-item";
      item.setAttribute("role", "menuitem");
      item.textContent = action.label;
      item.title = action.hint;
      item.addEventListener("pointerdown", (e) => e.stopPropagation());
      item.addEventListener("click", () => { this.closeMenu(); action.run(); });
      return item;
    }));
    this.menu.hidden = false;
    // Beside the cursor, kept inside the part of the viewport the inspector does not cover (else it flips to the cursor's left).
    const layer = this.ctx.layer;
    const inspector = document.getElementById("inspector")?.getBoundingClientRect();
    const layerBox = layer.getBoundingClientRect();
    const right = inspector && inspector.width > 0 && inspector.left > layerBox.left ? inspector.left - layerBox.left : layer.clientWidth || Infinity;
    const width = this.menu.offsetWidth;
    const left = p.screenX + 4 + width <= right - 4 ? p.screenX + 4 : Math.max(4, p.screenX - 4 - width);
    const top = Math.min(p.screenY + 4, Math.max(0, (layer.clientHeight || Infinity) - this.menu.offsetHeight - 4));
    this.menu.style.left = `${left}px`;
    this.menu.style.top = `${top}px`;
    this.marker.hidden = true;
    return true;
  }

  get menuOpen(): boolean { return !this.menu.hidden; }

  closeMenu() { this.menu.hidden = true; }

  private placeWalls(foundation: FoundationElement) {
    const { editor } = this;
    const walls = placeWallsAlongPerimeter(editor.doc, foundation);
    if (!walls.length) { this.ctx.notify(`Every edge of ${displayName(foundation)} already has a wall standing on it.`); return; }
    if (!editor.documentChanged()) return;
    this.ctx.notify(`Placed ${walls.length} wall${walls.length === 1 ? "" : "s"} along ${displayName(foundation)}'s perimeter.`);
  }

  private fromWalls(walls: WallElement[]) {
    const { editor } = this;
    const result = foundationFromWalls(editor.doc, walls, this.type);
    if (!result.ok) { this.ctx.notify(result.reason, true); return; }
    if (!editor.documentChanged()) return;
    editor.select(result.foundation.id);
    this.ctx.notify(`${displayName(result.foundation)}: ${FOUNDATION_TYPES[this.type].label}, under ${walls.length} walls.`);
  }

  // ---------- the cursor ----------

  /** Ends the cursor catches: the footprint's own corners, the outer corners of other foundations, wall ends of this story (and the one above, as anchors). */
  private ends(): CursorEnd[] {
    const { doc, activeStoryId } = this.editor;
    const ends: CursorEnd[] = this.chain.map((point) => ({ point }));
    for (const corner of foundationCornerPoints(doc)) ends.push({ point: corner.point });
    const ordered = storiesInOrder(doc);
    const index = ordered.findIndex((s) => s.id === activeStoryId);
    const above = ordered[index + 1];
    for (const el of doc.elements) {
      if (el.kind !== "wall") continue;
      if (el.storyId === activeStoryId) ends.push({ point: el.start }, { point: el.end });
      else if (above && el.storyId === above.id) ends.push({ point: el.start, y: above.baseElevation }, { point: el.end, y: above.baseElevation });
    }
    return ends;
  }

  private target(): CursorSnap | null {
    const p = this.pointer;
    if (!p?.point || !p.inside) return null;
    const last = this.chain[this.chain.length - 1];
    return cursorSnap({
      raw: p.point,
      screen: { x: p.screenX, y: p.screenY },
      toScreen: (q, y) => (y === undefined ? this.viewer.planeToScreen(q) : this.viewer.worldToScreen(q.x, y, q.z)),
      metersPerPixel: this.viewer.metersPerPixelAt(p.point),
      grid: this.editor.grid,
      ends: this.ends(),
      ctrl: this.ctrl,
      lockFrom: last && this.locked ? last : null,
    });
  }

  private currentDirection(): PlanPoint {
    const last = this.chain[this.chain.length - 1];
    const target = this.target();
    const toward = last && target && !this.holdAim ? direction(last, target.point) : null;
    if (toward) { this.aim = toward; return toward; }
    if (this.locked) return Math.abs(this.aim.x) >= Math.abs(this.aim.z) ? { x: Math.sign(this.aim.x) || 1, z: 0 } : { x: 0, z: Math.sign(this.aim.z) };
    return this.aim;
  }

  /** The next corner the preview shows: the typed length if there is one, else the cursor. */
  private previewEnd(): PlanPoint | null {
    const last = this.chain[this.chain.length - 1];
    if (!last) return null;
    const typed = this.bar.isOpen ? this.bar.meters() : null;
    if (typed !== null) { const d = this.currentDirection(); return { x: last.x + d.x * typed, z: last.z + d.z * typed }; }
    return this.target()?.point ?? null;
  }

  // ---------- drawing ----------

  private clearPreview() {
    for (const child of [...this.preview.children]) { this.preview.remove(child); (child as THREE.Mesh).geometry.dispose(); }
  }

  refresh() {
    if (this.mode === "access") {
      if (this.editor.view === "free" || this.editor.tool !== "foundation") { this.setMode("footprint"); return; }
      this.marker.hidden = this.startMarker.hidden = this.label.hidden = true;
      this.clearPreview();
      this.badge.hide();
      this.access.refresh();
      return;
    }
    const live = this.editor.tool === "foundation" && this.editor.view !== "free";
    const target = live && this.onBottomStory && this.menu.hidden ? this.target() : null;
    if (this.chain.length) this.currentDirection();
    const place = (el: HTMLElement, p: PlanPoint | null) => {
      el.hidden = !p;
      if (p) { const s = this.viewer.planeToScreen(p); el.style.left = `${s.x}px`; el.style.top = `${s.y}px`; }
    };
    // The dot - or, over nothing it can draw on (off the plane, another story than the bottom one), the badge.
    place(this.marker, this.bar.isOpen ? null : this.pinned ?? target?.point ?? null);
    if (!this.bar.isOpen && !this.pinned && target?.kind === "anchor" && target.y !== undefined) {
      const s = this.viewer.worldToScreen(target.point.x, target.y, target.point.z);
      this.marker.style.left = `${s.x}px`; this.marker.style.top = `${s.y}px`;
    }
    const caught = this.pinned ? null : target;
    for (const kind of ["endpoint", "anchor", "free"]) this.marker.classList.toggle(kind, caught?.kind === kind);
    this.marker.classList.toggle("crossing", caught?.kind === "intersection" && !caught.major);
    this.marker.classList.toggle("crossing-major", caught?.kind === "intersection" && !!caught.major);
    this.badge.update(live && this.menu.hidden ? this.pointer : null, target || this.pinned ? null : FOUNDATION_ICON(this.typeNumber), "Draw a footprint");
    place(this.startMarker, this.chain[0] ?? null);
    if (this.pointer) this.bar.moveTo(this.pointer.screenX, this.pointer.screenY);

    // The outline so far, the side being drawn, and a translucent slab of what would be built.
    this.clearPreview();
    this.label.hidden = true;
    this.label.classList.remove("refused", "footprint-reason");
    if (!this.chain.length || !live) return;
    const end = this.previewEnd();
    const y = this.viewer.elevation + 0.002;
    const closing = !!end && this.chain.length >= 3 && same(end, this.chain[0]);
    const outline = closing || !end ? [...this.chain] : [...this.chain, end];
    const refused = closing
      ? (chainWouldCross(this.chain, this.chain[0]) ? "A footprint cannot cross or fold back over itself." : footprintProblem(this.chain, this.type))
      : end && !same(end, this.chain[this.chain.length - 1]) ? nextCornerProblem(this.chain, end) : null;
    const v = (p: PlanPoint) => new THREE.Vector3(p.x, y, p.z);
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints((closing ? [...outline, outline[0]] : outline).map(v)), refused ? blockedLine : lineMaterial);
    line.renderOrder = 12;
    this.preview.add(line);
    if (!closing && end && this.chain.length >= 2) {
      const back = new THREE.Line(new THREE.BufferGeometry().setFromPoints([v(end), v(this.chain[0])]), closingLine);
      back.computeLineDistances();
      back.renderOrder = 12;
      this.preview.add(back);
    }
    if (outline.length >= 3) {
      const shape = new THREE.Shape(outline.map((p) => new THREE.Vector2(p.x, -p.z)));
      const slab = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: PREVIEW_SLAB, bevelEnabled: false }), refused && closing ? blockedFill : fillMaterial);
      slab.rotation.x = -Math.PI / 2;
      slab.position.y = this.viewer.elevation - PREVIEW_SLAB;
      slab.renderOrder = 11;
      this.preview.add(slab);
    }
    // The length of the side being drawn - or, closing, why the footprint would be refused.
    const last = this.chain[this.chain.length - 1];
    if (end && !same(end, last)) {
      place(this.label, { x: (last.x + end.x) / 2, z: (last.z + end.z) / 2 });
      this.label.textContent = refused ?? formatLength(distance(last, end), this.editor.units);
      this.label.classList.toggle("refused", !!refused);
      this.label.classList.toggle("footprint-reason", !!refused);
    }
  }
}
