// The Wall Tool's two face modes: drawing openings and placing fixtures on the face of the selected wall.
// (The Wall Tool itself - wallTool.ts - cycles the modes with Alt and hands the pointer and keys over.)
// Both work on the face of the host wall that is turned toward the camera: a grid is drawn on it, the
// cursor snaps to it, and what is placed is hosted on the wall (see document/openings.ts, document/fixtures.ts).
// In Floorplan View the face is seen in a Wall Elevation (the camera looks straight at it): the face is then
// the elevation's, and the host stays that wall. What the document's rules would refuse is shown in RED
// before the click: an opening that breaks a rule, a fixture where none may go. Off the face grid the cursor
// badge (the Wall Tool's, see cursorBadge.ts) shows the mode's icon: scissors, or the fixture to place.
import * as THREE from "three";
import type { WallElement, WallFaceRole } from "../document/types";
import { getStory } from "../document/document";
import { wallAxis } from "../document/assemblies";
import { faceSign, openingsOn } from "../document/host";
import { newOpening, roughRect } from "../document/openings";
import { FIXTURE_TYPES, fixtureExtent, fixtureNoGoRects, fixtureSpotProblem, newFixture } from "../document/fixtures";
import { openingCandidateProblem } from "../document/rules";
import { wallFrame } from "../geometry/wall";
import { formatLength, type UnitSystem } from "../units";
import type { Picked, PlanPointer, ToolContext } from "./tool";
import { pickElement } from "./tool";
import type { CursorBadge } from "./cursorBadge";
import { SCISSORS_ICON } from "./toolIcons";
import {
  FACE_GRIDS, areaWithoutHoles, faceGridLines, guideSegments, openingFromCorners, pullToGuide, snapOnFace,
  type FacePoint, type FaceRect, type FaceSegment, type FaceSnap,
} from "./wallFaceGrid";

export type FaceMode = "openings" | "fixtures";

/** The grid, tint and preview float this far off the face, so finishes on the face do not cover them. */
const LIFT = 0.004;
/** The pointer may be this many screen pixels off the face and still count as on its edge. */
const EDGE_SLACK_PIXELS = 28;
/** An opening smaller than this in either direction is a slip of the hand, not an opening. */
const MIN_OPENING = 0.001;

const ACCENT = 0x2563eb, BLOCKED = 0xc62828;
const tintMaterial = new THREE.MeshBasicMaterial({ color: ACCENT, transparent: true, opacity: 0.14, depthTest: false, side: THREE.DoubleSide });
const minorMaterial = new THREE.LineBasicMaterial({ color: 0x1741a6, transparent: true, opacity: 0.32, depthTest: false });
const majorMaterial = new THREE.LineBasicMaterial({ color: 0x1741a6, transparent: true, opacity: 0.85, depthTest: false });
const previewMaterial = new THREE.MeshBasicMaterial({ color: ACCENT, transparent: true, opacity: 0.4, depthTest: false, side: THREE.DoubleSide });
const previewLine = new THREE.LineBasicMaterial({ color: 0x1741a6, depthTest: false });
const blockedMaterial = new THREE.MeshBasicMaterial({ color: BLOCKED, transparent: true, opacity: 0.4, depthTest: false, side: THREE.DoubleSide });
const blockedLine = new THREE.LineBasicMaterial({ color: BLOCKED, depthTest: false });
/** The usual mounting height of the fixture being placed: a line across the grid that the cursor is pulled to. */
const guideMaterial = new THREE.MeshBasicMaterial({ color: 0x0b8f6a, transparent: true, opacity: 0.9, depthTest: false, side: THREE.DoubleSide });
/** The guide is drawn as a band this tall (meters), so it stands out from the grid's hairlines. */
const GUIDE_BAND = 0.012;

/** The face of the host wall that the tool is working on right now. */
interface FaceFrame {
  wall: WallElement;
  /** Wall-local coordinates -> world (origin at the wall's start, on the body's centerline, at its bottom). */
  matrix: THREE.Matrix4;
  inverse: THREE.Matrix4;
  /** +1: the face at wall-local +Z (the right side), -1: the other one - whichever is turned toward the camera. */
  side: 1 | -1;
  role: WallFaceRole;
  size: { length: number; height: number };
  /** Wall-local z of the face. */
  z: number;
}

interface Target {
  snap: FaceSnap;
  frame: FaceFrame;
  /** Why the document's rules would refuse what a click here would place (a fixture at this spot, or the opening from the first corner to here); null = fine. */
  refused: string | null;
  /** The cursor sits on the fixture's standard-height guide. */
  onGuide: boolean;
}

/** The text beside the standard-height guide, e.g. `Standard height 1' 4"`. */
export function guideLabel(fixtureType: string, units: UnitSystem): string {
  return `Standard height ${formatLength(FIXTURE_TYPES[fixtureType].defaultElevation, units)}`;
}

/** What the tool says while it has no host wall. */
export const NO_HOST_MESSAGE = "Click the wall to work on.";

/** What to do in a face mode, said when it starts on a wall. */
export function faceModeHint(mode: FaceMode, fixtureType: string): string {
  return mode === "openings" ? "Openings: click two opposite corners on the wall's face. Alt for fixtures."
    : `Fixtures: click the wall's face to place a ${FIXTURE_TYPES[fixtureType].label}. Up / Down arrows change the fixture, Alt goes back to walls.`;
}
/** Added to the hint in a Wall Elevation. */
export const ELEVATION_HINT = "Left / Right arrows show the wall's other face.";

export class WallFaceTool {
  mode: FaceMode | null = null;
  /** The fixture that a click places: a key of FIXTURE_TYPES. Up / Down arrows step through them. */
  fixtureType: string = Object.keys(FIXTURE_TYPES)[0];
  /** Called when the fixture type changes (the toolbar icon and the view label show it). */
  onChange: () => void = () => {};

  /** The first corner of the opening being drawn. */
  private corner: FacePoint | null = null;
  private pointer: PlanPointer | null = null;
  private ctrl = false;

  /** Everything drawn on the face, placed by the wall's own transform. */
  private root = new THREE.Group();
  private grid = new THREE.Group();
  /** What the grid was last built for, so it is only rebuilt when that changes. */
  private gridKey = "";
  private preview: THREE.Mesh;
  private previewEdge: THREE.LineLoop;
  private marker: HTMLDivElement;
  private cornerMarker: HTMLDivElement;
  private label: HTMLDivElement;
  private guideTag: HTMLDivElement;
  /** Where a fixture's center may not be, for the face and fixture type in `noGoKey` (asked of the document once per change, not per mouse move). */
  private noGo: FaceRect[] = [];
  private noGoKey = "";

  /**
   * @param badge the Wall Tool's cursor badge: in a face mode it shows scissors (openings) or the fixture to
   *   place while the pointer is not over the host's face grid - there, the square or fixture marker shows instead
   */
  constructor(private ctx: ToolContext, private badge?: CursorBadge) {
    this.root.name = "WallFaceGrid";
    this.root.matrixAutoUpdate = false;
    this.root.visible = false;
    this.root.renderOrder = 21;
    // A unit square with its center at the origin, scaled to the rectangle being previewed.
    this.preview = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), previewMaterial);
    this.previewEdge = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints([[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]].map(([x, y]) => new THREE.Vector3(x, y, 0))), previewLine);
    this.preview.renderOrder = this.previewEdge.renderOrder = 23;
    this.preview.visible = this.previewEdge.visible = false;
    this.root.add(this.grid, this.preview, this.previewEdge);
    ctx.viewer.overlay.add(this.root);
    const make = (cls: string) => { const d = document.createElement("div"); d.className = cls; d.hidden = true; ctx.layer.appendChild(d); return d; };
    this.marker = make("face-marker");
    this.cornerMarker = make("face-marker opening corner");
    this.label = make("length-label");
    this.guideTag = make("face-guide-label");
  }

  /** The wall that openings and fixtures go on: the single selected wall. Null until one is picked (a click on a wall does that). */
  host(): WallElement | null {
    const selected = this.ctx.editor.selected;
    return selected?.kind === "wall" ? selected : null;
  }

  enter(mode: FaceMode) {
    this.mode = mode;
    this.corner = null;
    this.refresh();
  }

  leave() {
    this.mode = null;
    this.corner = null;
    this.pointer = null;
    this.root.visible = false;
    this.marker.hidden = this.cornerMarker.hidden = this.label.hidden = this.guideTag.hidden = true;
  }

  /** What to do in the current mode, with the elevation's own keys when one is showing. */
  hint(): string {
    const hint = faceModeHint(this.mode ?? "openings", this.fixtureType);
    return this.ctx.editor.elevation ? `${hint} ${ELEVATION_HINT}` : hint;
  }

  /** Step to the next (+1) or previous (-1) fixture type. */
  cycleFixture(step: 1 | -1) {
    const keys = Object.keys(FIXTURE_TYPES);
    this.fixtureType = keys[(keys.indexOf(this.fixtureType) + step + keys.length) % keys.length];
    this.ctx.notify(`Fixture: ${FIXTURE_TYPES[this.fixtureType].label}`);
    this.onChange();
    this.refresh();
  }

  // ---------- the face ----------

  private frame(): FaceFrame | null {
    const wall = this.host();
    const story = wall ? getStory(this.ctx.editor.doc, wall.storyId) : undefined;
    if (!wall || !story) return null;
    const axis = wallAxis(wall);
    const f = wallFrame(axis);
    const matrix = new THREE.Matrix4().makeRotationY(f.angleY).setPosition(axis.start.x, story.baseElevation + wall.baseOffset, axis.start.z);
    const inverse = matrix.clone().invert();
    // In a Wall Elevation the face is the one the elevation shows; otherwise the one turned toward the camera.
    const elevation = this.ctx.editor.elevation?.wallId === wall.id ? this.ctx.editor.elevation : null;
    const camera = this.ctx.viewer.camera.getWorldPosition(new THREE.Vector3()).applyMatrix4(inverse);
    const side = elevation ? faceSign(wall, elevation.face) : camera.z >= 0 ? 1 : -1;
    const role: WallFaceRole = faceSign(wall, "interior") === side ? "interior" : "exterior";
    return { wall, matrix, inverse, side, role, size: { length: f.length, height: wall.height }, z: side * wall.thickness / 2 };
  }

  /** The rough openings that leave no wall on this face (a niche only counts on the face it is cut into). */
  private holes(frame: FaceFrame): FaceRect[] {
    return openingsOn(this.ctx.editor.doc, frame.wall.id)
      .filter((o) => o.type !== "niche" || !o.niche || o.niche.face === frame.role)
      .map(roughRect);
  }

  /**
   * Where the center of the fixture being placed may not be on this face: the band along the wall's edges
   * and around every opening (the edge margin is measured to the fixture's own edge, so the band is the
   * margin plus half the fixture's size) and whatever trim is on the face. The document works it out.
   */
  private fixtureNoGo(frame: FaceFrame): FaceRect[] {
    const key = `${this.ctx.editor.revision}|${frame.wall.id}|${frame.role}|${this.fixtureType}`;
    if (key !== this.noGoKey) {
      this.noGoKey = key;
      this.noGo = fixtureNoGoRects(this.ctx.editor.doc, frame.wall, frame.role, this.fixtureType)
        .map(({ left, right, bottom, top }) => ({ left, right, bottom, top }));
    }
    return this.noGo;
  }

  /** The usual mounting height of the fixture being placed, above the wall's bottom - or null where the wall does not reach it. */
  private guideHeight(frame: FaceFrame): number | null {
    const y = FIXTURE_TYPES[this.fixtureType].defaultElevation;
    return y > 0 && y < frame.size.height ? y : null;
  }

  private toWorld(frame: FaceFrame, p: FacePoint): THREE.Vector3 {
    return new THREE.Vector3(p.x, p.y, frame.z).applyMatrix4(frame.matrix);
  }
  private toScreen(frame: FaceFrame, p: FacePoint) {
    const w = this.toWorld(frame, p);
    return this.ctx.viewer.worldToScreen(w.x, w.y, w.z);
  }

  /** Where the pointer's ray meets the plane of the face: the point on the face, and how far along the ray it is. */
  private rayOnFace(frame: FaceFrame, p: PlanPointer): { point: FacePoint; distance: number } | null {
    const ray = this.ctx.viewer.pointerRay(p.clientX, p.clientY).applyMatrix4(frame.inverse);
    if (Math.abs(ray.direction.z) < 1e-9) return null;
    const t = (frame.z - ray.origin.z) / ray.direction.z;
    if (t <= 0) return null;
    return { point: { x: ray.origin.x + ray.direction.x * t, y: ray.origin.y + ray.direction.y * t }, distance: t };
  }

  /** Another wall than the host is under the pointer (whichever part of it, or whatever is hosted on it): that hit. */
  private otherWallAt(frame: FaceFrame, p: PlanPointer): Picked | null {
    // A Wall Elevation is about its one wall: the slices of the walls that join it are not clickable hosts.
    if (this.ctx.editor.elevation) return null;
    const picked = pickElement(this.ctx, p);
    return picked && picked.hostId !== frame.wall.id && this.ctx.editor.doc.elements.some((e) => e.id === picked.hostId && e.kind === "wall") ? picked : null;
  }

  /**
   * Where the pointer counts as being on the face, after snapping; null when it is not over the face.
   * @param anywhere the pointer may be any distance off the face: its ray is still taken to the face's plane
   *   and held onto the face (the second corner of an opening, aimed at a wall that joins the host)
   */
  private target(anywhere = false): Target | null {
    const frame = this.frame();
    const p = this.pointer;
    if (!frame || !p || !p.inside || !this.mode) return null;
    const on = this.rayOnFace(frame, p);
    if (!on) return null;
    // (held onto the face first, so the snap's pull is measured where the point will end up)
    const { length, height } = frame.size;
    const world = this.toWorld(frame, { x: Math.min(Math.max(on.point.x, 0), length), y: Math.min(Math.max(on.point.y, 0), height) });
    const perPixel = this.ctx.viewer.metersPerPixelAtWorld(world.x, world.y, world.z);
    const slack = EDGE_SLACK_PIXELS * perPixel;
    const off = on.point.x < -slack || on.point.x > length + slack || on.point.y < -slack || on.point.y > height + slack;
    // With a first corner down, a pointer on another wall still aims the second corner (see pointerDown).
    if (off && !anywhere && !(this.mode === "openings" && this.corner && this.otherWallAt(frame, p))) return null;
    const { editor } = this.ctx;
    const grid = FACE_GRIDS[editor.units];
    const onGrid = snapOnFace(on.point, grid, frame.size, perPixel, this.ctrl);
    if (this.mode === "fixtures") {
      // The fixture's standard height pulls harder than the grid (Ctrl: no pull at all).
      const snap = pullToGuide(onGrid, on.point.y, this.guideHeight(frame), grid, height, perPixel);
      const refused = fixtureSpotProblem(editor.doc, frame.wall, frame.role, this.fixtureType, snap.point.x, snap.point.y);
      return { snap, frame, refused, onGuide: snap.onGuide };
    }
    // With the first corner down, the rules are asked about the opening a click here would make.
    const rect = this.corner ? openingFromCorners(this.corner, onGrid.point) : null;
    const refused = rect && rect.width >= MIN_OPENING && rect.height >= MIN_OPENING ? openingCandidateProblem(editor.doc, frame.wall, rect) : null;
    return { snap: onGrid, frame, refused, onGuide: false };
  }

  // ---------- pointer and keys ----------

  pointerMove(p: PlanPointer) {
    this.pointer = p;
    this.ctrl = !!p.ctrl;
    this.refresh();
  }

  pointerDown(p: PlanPointer) {
    this.pointer = p;
    this.ctrl = !!p.ctrl;
    const { editor } = this.ctx;
    const frame = this.frame();
    if (!frame) {
      // No host yet (no wall, or several, were selected when the mode was entered): the wall that is clicked becomes it.
      const picked = pickElement(this.ctx, p);
      if (picked && editor.doc.elements.some((e) => e.id === picked.hostId && e.kind === "wall")) {
        editor.select(picked.hostId);
        this.ctx.notify(this.hint());
      }
      else this.ctx.notify(NO_HOST_MESSAGE);
      return;
    }
    const other = this.otherWallAt(frame, p);
    // With the first corner of an opening down, the host stays: a click that lands on another wall is the
    // second corner, held onto the host's face - so an opening can end right at a corner where a wall joins.
    if (this.mode === "openings" && this.corner) {
      const target = this.target(!!other);
      if (target) this.clickOpening(target);
      return;
    }
    // Otherwise a click on a different wall makes that wall the host; nothing is placed by that click.
    // (Only when that wall is what the user sees there: it is nearer than the host's face, or the pointer is off the face.)
    const target = this.target();
    if (other && (!target || other.hit.distance < (this.rayOnFace(frame, p)?.distance ?? Infinity))) {
      editor.select(other.hostId);
      return;
    }
    if (!target) return;
    if (this.mode === "openings") this.clickOpening(target); else this.clickFixture(target);
  }

  private clickOpening(target: Target) {
    const { editor } = this.ctx;
    if (!this.corner) { this.corner = target.snap.point; this.refresh(); return; }
    const rect = openingFromCorners(this.corner, target.snap.point);
    if (rect.width < MIN_OPENING || rect.height < MIN_OPENING) {
      this.ctx.notify("An opening needs a width and a height: click its opposite corner.");
      return;
    }
    // The rules refuse it (it does not fit, its header has no room, it overlaps another opening): the preview
    // is already red, and the click says why. The first corner stays, so another second corner can be tried.
    if (target.refused) { this.ctx.notify(target.refused, true); return; }
    const opening = newOpening(editor.doc, target.frame.wall.id, rect);
    // (The editor checks every change against all the rules; should it still refuse, it puts the document back and says why.)
    if (!editor.documentChanged()) { this.refresh(); return; }
    this.corner = null;
    editor.select(opening.id); // its wall stays selected; the inspector focuses the new opening
    this.refresh();
  }

  private clickFixture(target: Target) {
    const { editor } = this.ctx;
    const { frame, snap } = target;
    // The document decides where a fixture may go (edge margin, openings, niches, trim): the marker is already red.
    if (target.refused) { this.ctx.notify(target.refused, true); return; }
    const fixture = newFixture(editor.doc, frame.wall.id, frame.role, this.fixtureType, snap.point.x, snap.point.y);
    if (!editor.documentChanged()) { this.refresh(); return; }
    editor.select(fixture.id);
    this.refresh();
  }

  /** Return true if the key was used. */
  keyDown(e: KeyboardEvent): boolean {
    if (e.key === "Control" || e.key === "Meta") { this.ctrl = true; this.refresh(); return false; }
    if (e.key === "Escape" && this.corner) { this.corner = null; this.refresh(); return true; }
    if (this.mode === "fixtures" && (e.code === "ArrowUp" || e.code === "ArrowDown") && !e.ctrlKey && !e.metaKey) {
      this.cycleFixture(e.code === "ArrowDown" ? 1 : -1);
      return true;
    }
    return false;
  }

  keyUp(e: KeyboardEvent) {
    if (e.key === "Control" || e.key === "Meta") { this.ctrl = false; this.refresh(); }
  }

  /** Ctrl + Z with a first corner down: take back that corner (it is not in the document). */
  undoStep(): boolean {
    if (!this.corner) return false;
    this.corner = null;
    this.ctx.notify("Took back the first corner");
    this.refresh();
    return true;
  }

  // ---------- drawing ----------

  private rebuildGrid(frame: FaceFrame) {
    const units = this.ctx.editor.units;
    const fixtures = this.mode === "fixtures";
    const area: FaceRect = { left: 0, right: frame.size.length, bottom: 0, top: frame.size.height };
    // Openings: no grid where there is no wall. Fixtures: none where the fixture's center may not be.
    const holes = fixtures ? this.fixtureNoGo(frame) : this.holes(frame);
    const guide = fixtures ? this.guideHeight(frame) : null;
    const key = JSON.stringify([this.mode, units, frame.side, frame.wall.thickness, area, holes, guide]);
    if (key === this.gridKey) return;
    this.gridKey = key;
    for (const child of [...this.grid.children]) { this.grid.remove(child); (child as THREE.Mesh).geometry.dispose(); }

    const z = frame.side * (frame.wall.thickness / 2 + LIFT);
    // The tint covers exactly where something can be placed: the face, less the openings (and, for
    // fixtures, less the band along the wall's edges and around each opening).
    const corners: number[] = [];
    for (const c of areaWithoutHoles(area, holes)) {
      corners.push(c.left, c.bottom, z, c.right, c.bottom, z, c.right, c.top, z, c.left, c.bottom, z, c.right, c.top, z, c.left, c.top, z);
    }
    const tintGeometry = new THREE.BufferGeometry();
    tintGeometry.setAttribute("position", new THREE.Float32BufferAttribute(corners, 3));
    const tint = new THREE.Mesh(tintGeometry, tintMaterial);
    tint.name = "face-tint";

    const lines = faceGridLines(area, FACE_GRIDS[units], holes);
    const segments = (list: FaceSegment[], material: THREE.Material, name: string) => {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.Float32BufferAttribute(list.flatMap(([x1, y1, x2, y2]) => [x1, y1, z, x2, y2, z]), 3));
      const object = new THREE.LineSegments(geometry, material);
      object.name = name;
      return object;
    };
    const parts: THREE.Object3D[] = [tint, segments(lines.minor, minorMaterial, "face-grid-minor"), segments(lines.major, majorMaterial, "face-grid-major")];
    if (guide !== null) {
      const half = GUIDE_BAND / 2, band: number[] = [];
      for (const [x1, y, x2] of guideSegments(area, guide, holes)) {
        band.push(x1, y - half, z, x2, y - half, z, x2, y + half, z, x1, y - half, z, x2, y + half, z, x1, y + half, z);
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.Float32BufferAttribute(band, 3));
      const line = new THREE.Mesh(geometry, guideMaterial);
      line.name = "face-guide";
      parts.push(line);
    }
    parts.forEach((part, i) => { part.renderOrder = 21 + i * 0.1; part.frustumCulled = false; });
    this.grid.add(...parts);
  }

  /** Show a rectangle on the face (or hide it with null). */
  private showPreview(frame: FaceFrame, rect: FaceRect | null, blocked = false) {
    this.preview.visible = this.previewEdge.visible = !!rect;
    if (!rect) return;
    const z = frame.side * (frame.wall.thickness / 2 + LIFT * 1.5);
    for (const part of [this.preview, this.previewEdge]) {
      part.position.set((rect.left + rect.right) / 2, (rect.bottom + rect.top) / 2, z);
      part.scale.set(Math.max(rect.right - rect.left, 1e-6), Math.max(rect.top - rect.bottom, 1e-6), 1);
    }
    this.preview.material = blocked ? blockedMaterial : previewMaterial;
    this.previewEdge.material = blocked ? blockedLine : previewLine;
  }

  /** The camera moved, or the document, selection or display units changed: redraw what is on screen. */
  refresh() {
    const frame = this.mode ? this.frame() : null;
    this.root.visible = !!frame;
    if (!frame) {
      this.marker.hidden = this.cornerMarker.hidden = this.label.hidden = this.guideTag.hidden = true;
      this.syncBadge(false); // no host wall yet: the mode's icon says what a click on a wall will start
      return;
    }
    this.root.matrix.copy(frame.matrix);
    this.root.matrixWorldNeedsUpdate = true;
    this.rebuildGrid(frame);

    const target = this.target();
    const place = (el: HTMLElement, p: FacePoint | null) => {
      el.hidden = !p;
      if (p) { const s = this.toScreen(frame, p); el.style.left = `${s.x}px`; el.style.top = `${s.y}px`; }
    };
    place(this.marker, target?.snap.point ?? null);
    this.syncBadge(!!target);
    const openings = this.mode === "openings";
    this.marker.classList.toggle("opening", openings);
    this.marker.classList.toggle("fixture", !openings);
    for (const kind of ["crossing", "major", "free"]) this.marker.classList.toggle(kind, target?.snap.kind === kind);
    this.marker.classList.toggle("blocked", !!target?.refused);
    this.marker.classList.toggle("standard", !!target?.onGuide);
    // The guide's tag sits at the start of the line, on the side of the face that is on the left of the screen.
    const guide = openings ? null : this.guideHeight(frame);
    if (guide !== null) {
      const a = this.toScreen(frame, { x: 0, y: guide }), b = this.toScreen(frame, { x: frame.size.length, y: guide });
      place(this.guideTag, a.x <= b.x ? { x: 0, y: guide } : { x: frame.size.length, y: guide });
      this.guideTag.textContent = guideLabel(this.fixtureType, this.ctx.editor.units);
      this.guideTag.classList.toggle("on", !!target?.onGuide);
    } else this.guideTag.hidden = true;
    // The fixture marker carries the icon of the fixture that a click would place.
    const icon = openings ? "" : this.fixtureType;
    if (this.marker.dataset.icon !== icon) {
      this.marker.dataset.icon = icon;
      this.marker.innerHTML = icon ? FIXTURE_TYPES[icon].icon : "";
    }

    place(this.cornerMarker, openings ? this.corner : null);
    this.label.hidden = true;
    if (openings && this.corner && target) {
      const a = this.corner, b = target.snap.point;
      const rect: FaceRect = { left: Math.min(a.x, b.x), right: Math.max(a.x, b.x), bottom: Math.min(a.y, b.y), top: Math.max(a.y, b.y) };
      this.showPreview(frame, rect, !!target.refused); // red: the rules would refuse this opening
      const units = this.ctx.editor.units;
      place(this.label, { x: (rect.left + rect.right) / 2, y: rect.top });
      this.label.textContent = `${formatLength(rect.right - rect.left, units)} x ${formatLength(rect.top - rect.bottom, units)}`;
      this.label.classList.toggle("refused", !!target.refused);
    } else if (!openings && target) {
      // The fixture's own outline at the spot, so its size against the wall can be judged before the click.
      const size = fixtureExtent(this.fixtureType), p = target.snap.point;
      this.showPreview(frame, { left: p.x - size.width / 2, right: p.x + size.width / 2, bottom: p.y - size.height / 2, top: p.y + size.height / 2 }, !!target.refused);
    } else {
      this.showPreview(frame, null);
    }
  }

  /**
   * The cursor badge: the mode's icon (scissors, or the fixture a click places) while the pointer is not on
   * the face grid; hidden while the marker shows. Only in a face mode - in "walls" the Wall Tool runs it.
   */
  private syncBadge(onFace: boolean) {
    if (!this.badge || !this.mode) return;
    const icon = onFace ? null : this.mode === "openings" ? SCISSORS_ICON : FIXTURE_TYPES[this.fixtureType]?.icon ?? null;
    this.badge.update(this.pointer, icon, this.mode === "openings" ? "Cut an opening" : FIXTURE_TYPES[this.fixtureType]?.label);
  }

  /** For the automated checks: where a point of the host wall's camera-side face is on screen (viewport pixels). */
  faceToScreen(x: number, y: number): { x: number; y: number; face: WallFaceRole } | null {
    const frame = this.frame();
    return frame ? { ...this.toScreen(frame, { x, y }), face: frame.role } : null;
  }
}
