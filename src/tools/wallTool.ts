// Wall tool: click a start point, then keep clicking (or typing lengths) to chain walls. Esc ends the chain.
// A typed length is placed with a click (or Enter). The right button only ever pans the camera.
// Alt steps through the tool's three modes: drawing walls, then - on the face of the single selected wall -
// drawing openings, then placing fixtures, and back to walls (see wallFaceTool.ts for the two face modes).
// The face modes need to see the wall's face: in 3D View (and Framing View) they work on the face turned
// toward the camera; in Floorplan View the camera itself turns to look straight at the face - a Wall
// Elevation (editor.elevation) - and goes back to the aerial view when Alt returns the tool to walls.
// The cursor stays the ordinary arrow in every mode; while the pointer is over nothing the mode can work on,
// a small badge beside it shows the mode's icon (brick wall, scissors, the fixture) - see cursorBadge.ts.
import * as THREE from "three";
import type { PlanPoint, WallElement } from "../document/types";
import { addWall, canPlaceWall, storiesInOrder } from "../document/document";
import { DEFAULT_WALL_TYPE, WALL_TYPES, wallTypeDefaults } from "../document/wallTypes";
import { buildWallMesh } from "../geometry/wall";
import { formatLength } from "../units";
import type { LengthBar } from "../ui/lengthBar";
import type { PlanPointer, Tool, ToolContext } from "./tool";
import { direction, distance, lockToAxis, nearestIntersection, snapPoint, tidyPoint, type SnapKind } from "./snap";
import { FIXTURE_TYPES } from "../document/fixtures";
import { NO_HOST_MESSAGE, WallFaceTool } from "./wallFaceTool";
import { FIRST_ELEVATION_FACE } from "./elevation";
import { createCursorBadge, type CursorBadge } from "./cursorBadge";
import { SCISSORS_ICON, WALL_ICON } from "./toolIcons";

/** What the Wall Tool is doing. Alt steps to the next mode; changing the tool or the view goes back to "walls". */
export type WallMode = "walls" | "openings" | "fixtures";
export const WALL_MODES: WallMode[] = ["walls", "openings", "fixtures"];
/** The mode after this one when Alt is pressed. */
export const nextWallMode = (mode: WallMode): WallMode => WALL_MODES[(WALL_MODES.indexOf(mode) + 1) % WALL_MODES.length];

/**
 * The mode's line in the view label; empty while drawing walls. Kept short: the label has to fit beside the
 * inspector in a narrow window.
 */
export function wallModeLabel(mode: WallMode, fixtureLabel: string): string {
  return mode === "openings" ? "Openings (Alt)" : mode === "fixtures" ? `Fixtures - ${fixtureLabel} (Alt)` : "";
}

/**
 * The cursor badge's icon for the Wall Tool (see cursorBadge.ts): the mode's icon while the pointer is over
 * nothing the mode can work on - a brick wall (drawing walls: off the drawing plane), scissors (openings:
 * off the host wall's face grid), the fixture to place (fixtures: off the face grid) - and null while the
 * tool's own marker shows (the dot and boxes on the plane, the square or the fixture on the face).
 */
export function wallBadgeIcon(mode: WallMode, onTarget: boolean, fixtureType: string): string | null {
  if (onTarget) return null;
  return mode === "walls" ? WALL_ICON : mode === "openings" ? SCISSORS_ICON : FIXTURE_TYPES[fixtureType]?.icon ?? null;
}
/** What the badge stands for (its label), by mode. */
export const WALL_BADGE_LABELS: Record<WallMode, string> = { walls: "Draw walls", openings: "Cut an opening", fixtures: "Place a fixture" };

/** How close (in screen pixels) the pointer must be to a wall end to snap to it. */
const ENDPOINT_SNAP_PIXELS = 12;
/**
 * The pull of grid-line crossings (screen pixels): the cursor jumps to a crossing from this far away,
 * further for a crossing of two major lines - but never so far that the snap points next to a crossing
 * can no longer be reached.
 */
const INTERSECTION_PULL = { cell: 8, major: 14 };
const MIN_WALL_LENGTH = 0.001;

/**
 * For a closed loop of points (the last equal to the first) drawn in order: which side of each wall,
 * looking along the drawing direction, is outside the loop. Plan coordinates have x east and z south,
 * so seen from above (north up) a positive shoelace sum over (x, -z) means anticlockwise - and then the
 * outside is on the right.
 */
export function exteriorSideForLoop(points: PlanPoint[]): "left" | "right" {
  let area = 0;
  for (let i = 0; i < points.length - 1; i++) area += points[i].x * -points[i + 1].z - points[i + 1].x * -points[i].z;
  return area > 0 ? "right" : "left";
}

export class WallTool implements Tool {
  /** Start of the wall being drawn; null when no chain is in progress. */
  private start: PlanPoint | null = null;
  /** Points placed in the current chain, so the chain can snap back onto itself. chain[i + 1] is the end of chainWalls[i]. */
  private chain: PlanPoint[] = [];
  /** The walls placed in the current chain, in order - so Undo can step the chain back. */
  private chainWalls: string[] = [];
  /** Walls taken back by Undo, newest last - so Redo can step the chain forward again. */
  private undoneWalls: { id: string; end: PlanPoint }[] = [];
  /** Ctrl is down: no snapping at all, the cursor moves freely. */
  private ctrl = false;
  /** When snapped to an anchor on top of a lower wall: that height, so the dot is drawn on the anchor itself. */
  private dotHeight: number | undefined;
  private pointer: PlanPointer | null = null;
  /** Shift is down right now. */
  private shift = false;
  /**
   * The axis lock was on when typing began, so it stays on until that length is placed or dropped.
   * This lets the user let go of Shift and type normally; Shift itself never changes what is typed.
   */
  private latched = false;
  /** Where the chain was last aimed: the direction a typed length takes if the pointer has left the viewport. */
  private aim: PlanPoint = { x: 1, z: 0 };
  /** Set after a typed wall until the mouse next moves, so several typed lengths in a row keep going the same way. */
  private holdAim = false;
  /** Where the cursor dot was when typing began, so it can come back there if the typing is cleared. */
  private beforeTyping: PlanPoint | null = null;
  /** While set, the cursor dot stays here (the end just placed, or where it was before typing) until the mouse moves. */
  private pinned: PlanPoint | null = null;

  private preview: THREE.Mesh | null = null;
  private previewMaterial = new THREE.MeshBasicMaterial({ color: 0x2563eb, transparent: true, opacity: 0.45, depthTest: false });
  private marker: HTMLDivElement;
  private startMarker: HTMLDivElement;
  private label: HTMLDivElement;
  /** The icon beside the cursor while the pointer is over nothing the tool can work on (shared with the face modes). */
  private badge: CursorBadge;

  private editor: ToolContext["editor"];
  private viewer: ToolContext["viewer"];

  /** Alt is down and nothing else has been pressed since: releasing it steps the mode. */
  private altAlone = false;
  /** Which of the tool's modes is on. */
  mode: WallMode = "walls";
  /** Called whenever the mode, or the fixture type to place, changes. */
  onModeChange: () => void = () => {};
  /** The Openings and Fixtures modes, on the face of the selected wall. */
  readonly face: WallFaceTool;
  /**
   * The face mode to come back to: set when the Selector takes over inside a Wall Elevation (the elevation
   * stays up for selecting the wall's objects), used when the Wall Tool is picked again while it still shows.
   */
  private resumeMode: WallMode | null = null;

  constructor(private ctx: ToolContext, private bar: LengthBar) {
    this.editor = ctx.editor;
    this.viewer = ctx.viewer;
    const make = (cls: string) => { const d = document.createElement("div"); d.className = cls; d.hidden = true; ctx.layer.appendChild(d); return d; };
    this.marker = make("snap-marker");
    this.startMarker = make("snap-marker start");
    this.label = make("length-label");
    this.badge = createCursorBadge(ctx.layer);
    this.face = new WallFaceTool(ctx, this.badge);
    // Alt + another key (a browser or system shortcut) or Alt + Tab away from the window is not "pressing Alt".
    // Neither is Alt held while a mouse button goes down (Alt + right-drag pans like any right-drag).
    window.addEventListener("keydown", (e) => { if (e.key !== "Alt") this.altAlone = false; }, true);
    for (const press of ["pointerdown", "mousedown"]) window.addEventListener(press, () => { this.altAlone = false; }, true);
    window.addEventListener("blur", () => { this.altAlone = false; });
    this.face.onChange = () => this.onModeChange();
  }

  /** A line for the view label saying which mode is on; empty while drawing walls. */
  get modeLabel(): string {
    return wallModeLabel(this.mode, FIXTURE_TYPES[this.face.fixtureType].label);
  }
  /**
   * The icon (inline SVG) the toolbar's Wall Tool button shows for the mode; null = its own. Openings show the
   * scissors and Fixtures the fixture to place - the same icons as the cursor badge, so badge and toolbar match.
   */
  get modeIcon(): string | null {
    return this.mode === "openings" ? SCISSORS_ICON : this.mode === "fixtures" ? FIXTURE_TYPES[this.face.fixtureType].icon : null;
  }
  /** The fixture type a click places in Fixtures mode (a key of FIXTURE_TYPES). */
  get fixtureType(): string { return this.face.fixtureType; }

  private setMode(mode: WallMode) {
    if (mode === this.mode) return;
    this.mode = mode;
    if (mode === "walls") this.face.leave();
    else {
      this.endChain(); // a wall chain does not carry over onto a face
      this.face.enter(mode);
    }
    this.onModeChange();
    this.refresh();
  }

  /**
   * Alt: walls -> openings -> fixtures -> walls. The two face modes work on a wall's face: the one turned
   * toward the camera in 3D View and Framing View; in Floorplan View the camera turns to the face (a Wall
   * Elevation, see syncElevation) and returns to the aerial view, as it was, with the step back to walls.
   */
  /** Step to the next mode, as Alt does (the Selector's Alt on a wall in Floorplan View comes in here). */
  stepMode() { this.cycleMode(); }

  private cycleMode() {
    const next = nextWallMode(this.mode);
    const hadElevation = !!this.editor.elevation;
    this.setMode(next);
    if (next === "walls") {
      this.editor.setElevation(null);
      this.ctx.notify(hadElevation ? "Back to drawing walls, in the aerial Floorplan View." : "Back to drawing walls.");
      return;
    }
    // No wall (or several) selected: the mode is on, without a face to work on until a wall is clicked.
    if (!this.face.host()) { this.ctx.notify(NO_HOST_MESSAGE); return; }
    this.ctx.notify(this.face.hint());
  }

  /**
   * In Floorplan View a face mode is worked in a Wall Elevation of its host wall: turn the camera to the
   * host's face as soon as there is a host (and to a new host's, when another wall becomes the selection).
   */
  private syncElevation() {
    if (this.editor.view !== "floorplan" || this.mode === "walls") return;
    const host = this.face.host();
    if (host && this.editor.elevation?.wallId !== host.id) this.editor.setElevation({ wallId: host.id, face: FIRST_ELEVATION_FACE });
  }

  /**
   * Whether the wall is held to the X or Z axis: Shift down - but not a Shift pressed while typing, which is
   * for characters such as the inch mark - or a lock that was on when typing began.
   */
  private get locked(): boolean { return this.latched || (this.shift && !this.bar.isOpen); }

  activate() {
    // Back from the Selector inside a Wall Elevation: carry on in the face mode that was left.
    const resume = this.editor.elevation ? this.resumeMode : null;
    this.resumeMode = null;
    if (resume) this.setMode(resume);
    this.refresh();
  }

  deactivate() {
    this.altAlone = false;
    // Changing the tool or the view always goes back to drawing walls - and with that a Wall Elevation ends.
    // One exception: the Selector may take over inside an elevation (to select the wall's objects); the
    // elevation then stays, and the face mode is remembered for when the Wall Tool is picked again.
    const toSelector = !!this.editor.elevation && this.editor.tool === "select" && this.mode !== "walls";
    this.resumeMode = toSelector ? this.mode : null;
    this.setMode("walls"); // (first: while a face mode is on, the tool would ask for its elevation again)
    if (!toSelector) this.editor.setElevation(null);
    this.endChain();
    this.pointer = null;
    this.marker.hidden = true;
    this.badge.hide();
  }

  private endChain() {
    this.pinned = null;
    this.start = null;
    this.chain = [];
    this.chainWalls = [];
    this.undoneWalls = [];
    this.bar.close();
    this.latched = false;
    this.refresh();
  }

  pointerMove(p: PlanPointer) {
    if (this.mode !== "walls") { this.pointer = p; this.face.pointerMove(p); return; }
    this.pointer = p;
    this.shift = p.shift;
    this.ctrl = !!p.ctrl;
    if (!p.replay) { this.holdAim = false; this.pinned = null; }
    this.refresh();
  }

  pointerDown(p: PlanPointer) {
    if (this.mode !== "walls") { this.face.pointerDown(p); return; }
    // With a length typed, a left click places that length too (never the point under the cursor).
    if (this.start && this.bar.isOpen) {
      if (this.bar.submit() === "commit") this.commitTyped(); else this.refresh();
      return;
    }
    this.pointer = p;
    this.shift = p.shift;
    this.ctrl = !!p.ctrl;
    this.holdAim = false;
    this.pinned = null;
    const target = this.target();
    if (!target) return;
    if (!this.start) {
      this.start = target.point;
      this.chain = [target.point];
      this.chainWalls = [];
      this.undoneWalls = [];
      this.aim = { x: 1, z: 0 }; // a new chain does not inherit the last one's direction
      this.refresh();
      return;
    }
    this.place(target.point);
  }

  keyDown(e: KeyboardEvent): boolean {
    // Alt steps the mode when it is RELEASED, and only if it was pressed on its own (see keyUp).
    if (e.key === "Alt") { if (!e.repeat) this.altAlone = true; return true; }
    if (this.mode !== "walls") return this.face.keyDown(e);
    if (e.key === "Shift") { this.shift = true; this.refresh(); return false; }
    if (e.key === "Control" || e.key === "Meta") { this.ctrl = true; this.refresh(); return false; }
    if (!this.start) return false;
    if (e.key === "Escape") { this.endChain(); return true; }
    const wasOpen = this.bar.isOpen;
    const dotBefore = wasOpen ? null : this.pinned ?? this.target()?.point ?? null;
    const result = this.bar.key(e);
    if (!wasOpen && this.bar.isOpen) {
      if (this.shift) this.latched = true;
      this.beforeTyping = dotBefore;
    }
    if (wasOpen && !this.bar.isOpen) this.pinned = this.beforeTyping; // typing cleared: the dot comes back where it was
    if (!this.bar.isOpen) this.latched = false;
    if (result === "commit") { this.commitTyped(); return true; }
    if (result === "handled") { this.refresh(); return true; }
    return false;
  }

  private commitTyped() {
    const length = this.bar.meters()!;
    const dir = this.currentDirection();
    this.holdAim = true;
    this.place({ x: this.start!.x + dir.x * length, z: this.start!.z + dir.z * length });
    this.pinned = this.start; // the dot comes back on the end just placed
    this.refresh();
  }

  keyUp(e: KeyboardEvent) {
    if (e.key === "Alt") {
      const alone = this.altAlone;
      this.altAlone = false;
      if (alone) this.cycleMode();
      return;
    }
    if (this.mode !== "walls") { this.face.keyUp(e); return; }
    if (e.key === "Shift") { this.shift = false; this.refresh(); }
    if (e.key === "Control" || e.key === "Meta") { this.ctrl = false; this.refresh(); }
  }

  /** Ctrl + Z with a start point down but no wall of this chain left: take back the start point itself. */
  undoStep(): boolean {
    if (this.mode !== "walls") return this.face.undoStep();
    if (!this.start || this.chainWalls.length) return false;
    this.endChain();
    this.ctx.notify("Took back the start point");
    return true;
  }

  /**
   * Undo / Redo while chaining: the chain steps back to the end of the last wall that still exists
   * (or forward again on Redo), so drawing carries on without clicking the point again.
   */
  restore() {
    if (!this.start) { this.refresh(); return; }
    const exists = (id: string) => this.editor.doc.elements.some((e) => e.id === id);
    while (this.chainWalls.length && !exists(this.chainWalls[this.chainWalls.length - 1])) {
      this.undoneWalls.push({ id: this.chainWalls.pop()!, end: this.chain.pop()! });
    }
    while (this.undoneWalls.length && exists(this.undoneWalls[this.undoneWalls.length - 1].id)) {
      const back = this.undoneWalls.pop()!;
      this.chainWalls.push(back.id);
      this.chain.push(back.end);
    }
    this.start = this.chain[this.chain.length - 1];
    this.pinned = null;
    this.bar.close();
    this.latched = false;
    this.refresh();
  }

  /** The wall ends of the story directly beneath the active one, at the top of those walls: anchors for the story above. */
  private anchorsBelow(): { point: PlanPoint; y: number }[] {
    const ordered = storiesInOrder(this.editor.doc);
    const index = ordered.findIndex((s) => s.id === this.editor.activeStoryId);
    const below = index > 0 ? ordered[index - 1] : undefined;
    if (!below) return [];
    const anchors: { point: PlanPoint; y: number }[] = [];
    for (const el of this.editor.doc.elements) {
      if (el.kind !== "wall" || el.storyId !== below.id) continue;
      for (const p of [el.start, el.end]) anchors.push({ point: p, y: below.baseElevation + el.height });
    }
    return anchors;
  }

  /** Where the pointer currently counts as being, after snapping and the Shift axis lock. */
  private target(): { point: PlanPoint; kind: SnapKind | "anchor"; major?: boolean } | null {
    const raw = this.pointer?.point;
    if (!raw) return null;
    const pointer = this.pointer!;
    let snap: { point: PlanPoint; kind: SnapKind | "anchor"; major?: boolean };
    this.dotHeight = undefined;
    if (this.ctrl) {
      // Ctrl: no snapping of any kind - the point is exactly where the cursor is.
      snap = { point: tidyPoint(raw), kind: "free" };
    } else {
      const story = this.editor.activeStoryId;
      const ends: { point: PlanPoint; y?: number }[] = this.chain.map((point) => ({ point }));
      for (const el of this.editor.doc.elements) if (el.kind === "wall" && el.storyId === story) ends.push({ point: el.start }, { point: el.end });
      ends.push(...this.anchorsBelow());
      // Wall ends are caught by their distance on screen, so it works the same near and far in 3D View.
      const screenDistance = (p: PlanPoint, y?: number) => {
        const s = y === undefined ? this.viewer.planeToScreen(p) : this.viewer.worldToScreen(p.x, y, p.z);
        return Math.hypot(s.x - pointer.screenX, s.y - pointer.screenY);
      };
      // Ends of this story come first in the list and win a tie, so an anchor that already has a wall end on it
      // counts as that wall end.
      let nearest: { point: PlanPoint; y?: number } | null = null, nearestPixels = Infinity;
      for (const end of ends) {
        const pixels = screenDistance(end.point, end.y);
        if (pixels <= ENDPOINT_SNAP_PIXELS && pixels < nearestPixels) { nearest = end; nearestPixels = pixels; }
      }
      if (nearest && nearest.y !== undefined) {
        const p = nearest.point;
        const own = ends.find((e) => e.y === undefined && Math.abs(e.point.x - p.x) < 1e-6 && Math.abs(e.point.z - p.z) < 1e-6);
        if (own) nearest = own;
      }
      if (nearest) {
        snap = { point: { x: nearest.point.x, z: nearest.point.z }, kind: nearest.y === undefined ? "endpoint" : "anchor" };
        this.dotHeight = nearest.y;
      }
      else {
        // A slight pull toward grid-line crossings, stronger for crossings of two major lines.
        const { cell, majorEvery } = this.editor.grid;
        const crossing = nearestIntersection(raw, cell, majorEvery);
        // The pull never reaches the next snap point out, so every point stays reachable.
        const perPixel = this.viewer.metersPerPixelAt(raw);
        const pull = Math.min(crossing.major ? INTERSECTION_PULL.major : INTERSECTION_PULL.cell,
          1.4 * this.editor.grid.snap / perPixel, 0.45 * cell / perPixel);
        snap = screenDistance(crossing.point) <= pull
          ? { point: crossing.point, kind: "intersection", major: crossing.major }
          : snapPoint(raw, this.editor.grid.snap, [], 0);
      }
    }
    if (this.start && this.locked) {
      // Choose the axis from where the pointer really is, then keep the snapped distance along it.
      const onAxis = lockToAxis(this.start, raw);
      const alongX = onAxis.z === this.start.z;
      const point = alongX ? { x: snap.point.x, z: this.start.z } : { x: this.start.x, z: snap.point.z };
      // Only call it an end-point snap if the locked point really is that wall end, not just level with it.
      const onEnd = point.x === snap.point.x && point.z === snap.point.z;
      return { point, kind: this.ctrl ? "free" : onEnd ? snap.kind : "grid", major: snap.major };
    }
    return snap;
  }

  /** The direction a typed length runs in: from the start toward the pointer. */
  private currentDirection(): PlanPoint {
    const target = this.target();
    const towardPointer = this.start && target && !this.holdAim ? direction(this.start, target.point) : null;
    if (towardPointer) { this.aim = towardPointer; return towardPointer; } // the lock is already applied to the pointer
    // No pointer to follow (it left the viewport, or a direction is being held): the lock picks the nearest axis.
    if (this.locked) return Math.abs(this.aim.x) >= Math.abs(this.aim.z) ? { x: Math.sign(this.aim.x) || 1, z: 0 } : { x: 0, z: Math.sign(this.aim.z) };
    return this.aim;
  }

  /** The end point the preview shows: the typed length if there is one, else the pointer. */
  private previewEnd(): PlanPoint | null {
    if (!this.start) return null;
    const typed = this.bar.isOpen ? this.bar.meters() : null;
    if (typed !== null) {
      const dir = this.currentDirection();
      return { x: this.start.x + dir.x * typed, z: this.start.z + dir.z * typed };
    }
    return this.target()?.point ?? null;
  }

  private place(rawEnd: PlanPoint) {
    const start = this.start!;
    const end = tidyPoint(rawEnd);
    if (distance(start, end) < MIN_WALL_LENGTH) return;
    const allowed = canPlaceWall(this.editor.doc, this.editor.activeStoryId, start, end);
    if (!allowed.ok) { this.ctx.notify(allowed.reason, true); return; }
    const wall = addWall(this.editor.doc, { storyId: this.editor.activeStoryId, start, end });
    // A chain that closes back on its first point is a room: put every wall's exterior face on the outside.
    const first = this.chain[0];
    if (this.chain.length >= 3 && Math.abs(end.x - first.x) < 1e-9 && Math.abs(end.z - first.z) < 1e-9) {
      const ids = [...this.chainWalls, wall.id];
      const side = exteriorSideForLoop([...this.chain, end]);
      for (const el of this.editor.doc.elements) if (el.kind === "wall" && ids.includes(el.id)) el.exteriorSide = side;
    }
    // Carry on from the end of this wall.
    this.start = end;
    this.chain.push(end);
    this.chainWalls.push(this.editor.doc.elements[this.editor.doc.elements.length - 1].id);
    this.undoneWalls = [];
    this.bar.close();
    this.latched = false;
    this.editor.documentChanged();
    this.refresh();
  }

  refresh() {
    if (this.mode !== "walls") {
      // The face modes (changing the view or the tool leaves them: see deactivate). Without a single
      // selected wall they stay on, with no grid, until a wall is clicked.
      if (this.editor.view === "free" || this.editor.tool !== "wall") { this.setMode("walls"); return; }
      this.syncElevation();
      this.marker.hidden = this.startMarker.hidden = this.label.hidden = true;
      if (this.preview) { this.viewer.overlay.remove(this.preview); this.preview.geometry.dispose(); this.preview = null; }
      this.face.refresh();
      return;
    }
    const target = this.target();
    if (this.start) this.currentDirection(); // remember where the chain is aimed while the pointer is on the plan
    const show = (el: HTMLElement, p: PlanPoint | null) => {
      el.hidden = !p;
      if (p) { const s = this.viewer.planeToScreen(p); el.style.left = `${s.x}px`; el.style.top = `${s.y}px`; }
    };
    // The cursor dot: hidden while a length is being typed; pinned for a moment after typing ends.
    show(this.marker, this.bar.isOpen ? null : this.pinned ?? target?.point ?? null);
    if (!this.bar.isOpen && !this.pinned && target && this.dotHeight !== undefined && target.kind === "anchor") {
      const s = this.viewer.worldToScreen(target.point.x, this.dotHeight, target.point.z);
      this.marker.style.left = `${s.x}px`; this.marker.style.top = `${s.y}px`;
    }
    // How the cursor looks says what it has caught: a wall end (solid green box), an anchor on a wall below
    // (green corners), a grid-line crossing (the ring grows a little, more for two major lines), or nothing (Ctrl).
    const caught = this.pinned ? null : target;
    for (const kind of ["endpoint", "anchor", "free"]) this.marker.classList.toggle(kind, caught?.kind === kind);
    this.marker.classList.toggle("crossing", caught?.kind === "intersection" && !caught.major);
    this.marker.classList.toggle("crossing-major", caught?.kind === "intersection" && !!caught.major);
    show(this.startMarker, this.start);
    if (this.pointer) this.bar.moveTo(this.pointer.screenX, this.pointer.screenY);
    // Off the drawing plane (e.g. above the horizon in 3D View) there is no dot: the brick-wall badge says what
    // the tool does instead. Not while a length is typed (the length bar is beside the cursor) or the dot is pinned.
    const onTarget = !!target || this.bar.isOpen || !!this.pinned;
    this.badge.update(this.pointer, wallBadgeIcon("walls", onTarget, this.fixtureType), WALL_BADGE_LABELS.walls);

    // Preview wall, built by the same geometry function as the real one.
    if (this.preview) { this.viewer.overlay.remove(this.preview); this.preview.geometry.dispose(); this.preview = null; }
    const end = this.previewEnd();
    const length = this.start && end ? distance(this.start, end) : 0;
    if (this.start && end && length >= MIN_WALL_LENGTH) {
      const story = this.editor.activeStory;
      const assembly = wallTypeDefaults(DEFAULT_WALL_TYPE);
      const ghost: WallElement = {
        id: "preview", kind: "wall", storyId: story.id, start: this.start, end,
        height: WALL_TYPES[DEFAULT_WALL_TYPE].height ?? story.defaultWallHeight, materialId: "", hot: false, wet: false, support: null, ...assembly,
      };
      this.preview = buildWallMesh(ghost, this.previewMaterial);
      this.preview.position.y += story.baseElevation;
      this.preview.renderOrder = 10;
      this.viewer.overlay.add(this.preview);
      show(this.label, { x: (this.start.x + end.x) / 2, z: (this.start.z + end.z) / 2 });
      this.label.textContent = formatLength(length, this.editor.units);
    } else {
      this.label.hidden = true;
    }
  }
}
