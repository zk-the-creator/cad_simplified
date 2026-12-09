// The Foundation Tool's second mode (Alt): Access & Penetrations - cutting crawlspace accesses, basement windows and
// doors and utility sleeves into a foundation, like the Wall Tool's Openings mode cuts openings into a wall.
// It works on the single selected foundation (a click on a foundation picks it): on the face of one of its
// perimeter walls - a grid on the face, two clicks = the cut's opposite corners - or, for a utility sleeve, on its
// slab seen from above - two clicks = the opposite corners of a square sleeve. The cut starts Unlisted (just the
// hole) and gets its type in the Properties pane (crawlspace access, basement window, basement door, utility
// sleeve - whatever the document allows there). What the document's rules would refuse shows in RED before the
// click. In Floorplan View the camera turns to a foundation wall's face (a Wall Elevation of the foundation's edge:
// editor.elevation with the edge's id); Up / Down arrows step to the next edge - and to the slab, seen from above -
// Left / Right flip to the wall's other face.
import * as THREE from "three";
import type { AccessElement, FoundationElement, PlanPoint, WallFaceRole } from "../document/types";
import { getElement } from "../document/document";
import { FOUNDATION_TYPES, accessRect, footprintEdges, foundationLevels, newAccess } from "../document/foundations";
import { accessCandidateProblem } from "../document/rules";
import { formatSmallLength } from "../units";
import type { ElevationTarget } from "../scene/viewer";
import { pickElement, type PlanPointer, type ToolContext } from "./tool";
import { snapPoint, tidy, tidyPoint } from "./snap";
import { createCursorBadge, type CursorBadge } from "./cursorBadge";
import { SCISSORS_ICON } from "./toolIcons";
import {
  FACE_GRIDS, areaWithoutHoles, faceGridLines, openingFromCorners, snapOnFace,
  type FacePoint, type FaceRect, type FaceSegment, type FaceSnap,
} from "./wallFaceGrid";

type Edge = ReturnType<typeof footprintEdges>[number];

/** The face grid and previews float this far off the surface. */
const LIFT = 0.004;
/** The pointer may be this many screen pixels off a face and still count as on its edge. */
const EDGE_SLACK_PIXELS = 28;
/** A cut smaller than this is a slip of the hand. */
const MIN_CUT = 0.001;

const ACCENT = 0x2563eb, BLOCKED = 0xc62828;
const tintMaterial = new THREE.MeshBasicMaterial({ color: ACCENT, transparent: true, opacity: 0.14, depthTest: false, side: THREE.DoubleSide });
const minorMaterial = new THREE.LineBasicMaterial({ color: 0x1741a6, transparent: true, opacity: 0.32, depthTest: false });
const majorMaterial = new THREE.LineBasicMaterial({ color: 0x1741a6, transparent: true, opacity: 0.85, depthTest: false });
const outlineMaterial = new THREE.LineBasicMaterial({ color: 0x1741a6, depthTest: false });
const previewMaterial = new THREE.MeshBasicMaterial({ color: ACCENT, transparent: true, opacity: 0.4, depthTest: false, side: THREE.DoubleSide });
const previewLine = new THREE.LineBasicMaterial({ color: 0x1741a6, depthTest: false });
const blockedMaterial = new THREE.MeshBasicMaterial({ color: BLOCKED, transparent: true, opacity: 0.4, depthTest: false, side: THREE.DoubleSide });
const blockedLine = new THREE.LineBasicMaterial({ color: BLOCKED, depthTest: false });

/** What the tool says while it has no foundation to work on. */
export const NO_FOUNDATION_MESSAGE = "Click the foundation to work on.";

/** What to do in Access & Penetrations, for a foundation of this type. */
export function accessHint(foundation: FoundationElement | null, inElevation: boolean): string {
  if (!foundation) return `Access & Penetrations: ${NO_FOUNDATION_MESSAGE}`;
  const has = FOUNDATION_TYPES[foundation.foundationType].has;
  const where = has.wall && has.slab ? "on a foundation wall's face, or on the slab for a utility sleeve"
    : has.wall ? "on a foundation wall's face" : has.slab ? "on the slab (a utility sleeve)" : null;
  if (!where) return "Access & Penetrations: a pier and beam foundation has no wall or slab to cut. Alt goes back to footprints.";
  const keys = inElevation ? " Up / Down arrows step to the next edge (and the slab), Left / Right show the wall's other face." : "";
  return `Access & Penetrations: click two opposite corners ${where}. Alt goes back to footprints.${keys}`;
}

/** The edge a part name points at ("wall:<edgeId>", "footing:<edgeId>", "edge:<edgeId>", "vent:<edgeId>:<n>"), if any. */
export function edgeOfPart(part: string | null | undefined): string | null {
  const m = /^(?:wall|footing|edge|vent):([^:]+)/.exec(part ?? "");
  return m ? m[1] : null;
}

/** Whether a part of a foundation is its slab seen from above (where a sleeve can go). */
export const isSlabPart = (part: string | null | undefined): boolean => !!part && (part === "slab" || part === "thickened-edge" || part.startsWith("section:"));

/**
 * The square a sleeve spans from its first corner `a` to the pointer `b` on the slab: its side is the larger of
 * the two distances, toward the pointer, and its center is where the sleeve goes.
 */
export function sleeveFromCorners(a: PlanPoint, b: PlanPoint): { point: PlanPoint; width: number } {
  const side = Math.max(Math.abs(b.x - a.x), Math.abs(b.z - a.z));
  return { point: tidyPoint({ x: a.x + (Math.sign(b.x - a.x) || 1) * side / 2, z: a.z + (Math.sign(b.z - a.z) || 1) * side / 2 }), width: tidy(side) };
}

/**
 * Where a foundation wall's face along an edge is, for a Wall Elevation of it: the middle of the face, the
 * direction out of it (toward the viewer) and its size. The exterior face is the edge itself (the footprint is
 * the outside outline); the interior face is the wall's thickness inside it. Null if the foundation has no wall.
 */
export function foundationElevationTarget(doc: Parameters<typeof foundationLevels>[0], foundation: FoundationElement, edgeId: string, face: WallFaceRole): ElevationTarget | null {
  const edge = footprintEdges(foundation).find((e) => e.id === edgeId);
  const levels = foundationLevels(doc, foundation);
  if (!edge || levels.wallTop == null || levels.wallBottom == null) return null;
  const inset = face === "interior" ? foundation.wall.thickness : 0;
  const sign = face === "exterior" ? 1 : -1;
  return {
    center: {
      x: (edge.start.x + edge.end.x) / 2 - edge.outward.x * inset,
      y: (levels.wallTop + levels.wallBottom) / 2,
      z: (edge.start.z + edge.end.z) / 2 - edge.outward.z * inset,
    },
    normal: { x: sign * edge.outward.x, z: sign * edge.outward.z },
    width: edge.length,
    height: levels.wallTop - levels.wallBottom,
  };
}

/** One face of a foundation wall, along one edge. Local X = along the edge from its start, Y = up from the wall's bottom, Z = out. */
interface EdgeFace {
  kind: "edge";
  foundation: FoundationElement;
  edge: Edge;
  role: WallFaceRole;
  matrix: THREE.Matrix4;
  inverse: THREE.Matrix4;
  size: { length: number; height: number };
  /** Local z of the face: 0 outside (the edge), -thickness inside. */
  z: number;
}
/** The slab's top, seen from above. */
interface SlabTop { kind: "slab"; foundation: FoundationElement; y: number }
type Surface = EdgeFace | SlabTop;

interface Target { surface: Surface; point: FacePoint | PlanPoint; kind: FaceSnap["kind"]; refused: string | null }

export class FoundationAccessTool {
  active = false;
  /** Called when what the mode shows changes (the edge worked on). */
  onChange: () => void = () => {};

  private pointer: PlanPointer | null = null;
  private ctrl = false;
  /** The first corner of the cut being drawn, on `surface`. */
  private corner: FacePoint | PlanPoint | null = null;
  /** The surface worked on: under the pointer, or the one the first corner is on. */
  private surface: Surface | null = null;
  /** In Floorplan View: the edge whose wall face the elevation shows, or "slab" for the aerial view onto the slab. */
  private floorTarget: string | null = null;

  private root = new THREE.Group();
  private grid = new THREE.Group();
  private gridKey = "";
  private preview: THREE.Mesh;
  private previewEdge: THREE.LineLoop;
  private marker: HTMLDivElement;
  private cornerMarker: HTMLDivElement;
  private label: HTMLDivElement;
  private badge: CursorBadge;

  constructor(private ctx: ToolContext) {
    this.root.name = "FoundationAccessGrid";
    this.root.matrixAutoUpdate = false;
    this.root.visible = false;
    this.preview = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), previewMaterial);
    this.previewEdge = new THREE.LineLoop(
      new THREE.BufferGeometry().setFromPoints([[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]].map(([x, y]) => new THREE.Vector3(x, y, 0))), previewLine);
    this.preview.renderOrder = this.previewEdge.renderOrder = 23;
    this.preview.visible = this.previewEdge.visible = false;
    this.root.add(this.grid, this.preview, this.previewEdge);
    ctx.viewer.overlay.add(this.root);
    const make = (cls: string) => { const d = document.createElement("div"); d.className = cls; d.hidden = true; ctx.layer.appendChild(d); return d; };
    this.marker = make("face-marker opening");
    this.cornerMarker = make("face-marker opening corner");
    this.label = make("length-label");
    this.badge = createCursorBadge(ctx.layer);
  }

  /** The foundation cuts go into: the single selected foundation (an access of it may have the focus). */
  host(): FoundationElement | null {
    const selected = this.ctx.editor.selected;
    return selected?.kind === "foundation" ? selected : null;
  }

  enter() {
    this.active = true;
    this.corner = null;
    this.surface = null;
    this.floorTarget = null;
    this.refresh();
  }

  leave() {
    this.active = false;
    this.corner = null;
    this.surface = null;
    this.pointer = null;
    this.floorTarget = null;
    this.root.visible = false;
    this.marker.hidden = this.cornerMarker.hidden = this.label.hidden = true;
    this.badge.hide();
  }

  hint(): string { return accessHint(this.host(), !!this.ctx.editor.elevation); }

  restore() { this.corner = null; this.surface = null; this.gridKey = ""; }

  // ---------- surfaces ----------

  private edgeFace(foundation: FoundationElement, edgeId: string, role?: WallFaceRole): EdgeFace | null {
    if (!FOUNDATION_TYPES[foundation.foundationType].has.wall) return null;
    const edge = footprintEdges(foundation).find((e) => e.id === edgeId);
    const levels = foundationLevels(this.ctx.editor.doc, foundation);
    if (!edge || levels.wallTop == null || levels.wallBottom == null || levels.wallTop - levels.wallBottom <= 0) return null;
    const matrix = new THREE.Matrix4().makeBasis(
      new THREE.Vector3(edge.dir.x, 0, edge.dir.z), new THREE.Vector3(0, 1, 0), new THREE.Vector3(edge.outward.x, 0, edge.outward.z),
    ).setPosition(edge.start.x, levels.wallBottom, edge.start.z);
    const inverse = matrix.clone().invert();
    const thickness = foundation.wall.thickness;
    if (!role) {
      // In its elevation: the face shown; otherwise the one turned toward the camera.
      const elevation = this.ctx.editor.elevation;
      if (elevation?.wallId === foundation.id && elevation.edgeId === edgeId) role = elevation.face;
      else role = this.ctx.viewer.camera.getWorldPosition(new THREE.Vector3()).applyMatrix4(inverse).z >= -thickness / 2 ? "exterior" : "interior";
    }
    return {
      kind: "edge", foundation, edge, role, matrix, inverse,
      size: { length: edge.length, height: levels.wallTop - levels.wallBottom },
      z: role === "exterior" ? 0 : -thickness,
    };
  }

  private slabTop(foundation: FoundationElement): SlabTop | null {
    if (!FOUNDATION_TYPES[foundation.foundationType].has.slab) return null;
    const levels = foundationLevels(this.ctx.editor.doc, foundation);
    return levels.slabTop == null ? null : { kind: "slab", foundation, y: levels.slabTop };
  }

  /** The surface under the pointer: of the host, from what is hit - or the elevation's face. */
  private surfaceAt(foundation: FoundationElement, p: PlanPointer): Surface | null {
    const elevation = this.ctx.editor.elevation;
    if (elevation?.wallId === foundation.id && elevation.edgeId && this.ctx.viewer.inElevation) return this.edgeFace(foundation, elevation.edgeId);
    const picked = pickElement(this.ctx, p);
    if (picked && picked.hostId === foundation.id) {
      let part = picked.part;
      if (picked.id !== foundation.id) {
        // On an access: the surface that access is cut into.
        const access = getElement(this.ctx.editor.doc, picked.id) as AccessElement | undefined;
        part = access && "edgeId" in access.host ? `wall:${access.host.edgeId}` : "slab";
      }
      // A foundation wall, its footing, a vent in it or the edge's strip: that edge's wall face (or, without walls, the slab).
      const edgeId = edgeOfPart(part);
      if (edgeId) return this.edgeFace(foundation, edgeId) ?? this.slabTop(foundation);
      if (isSlabPart(part) || part === "ground") return this.slabTop(foundation);
    }
    // Not on the host: still on the surface last worked on, if the pointer is on it (over an existing cut, say).
    const last = this.surface?.foundation.id === foundation.id ? this.surface : null;
    if (last && this.onSurface(last, p, false)) return last.kind === "edge" ? this.edgeFace(foundation, last.edge.id) : this.slabTop(foundation);
    return null;
  }

  /** Where the pointer's ray meets the surface's plane (face: x along, y up; slab: plan point); null if it does not, or is off it. */
  private onSurface(surface: Surface, p: PlanPointer, anywhere: boolean): { point: FacePoint | PlanPoint; perPixel: number } | null {
    const ray = this.ctx.viewer.pointerRay(p.clientX, p.clientY);
    if (surface.kind === "slab") {
      if (Math.abs(ray.direction.y) < 1e-9) return null;
      const t = (surface.y - ray.origin.y) / ray.direction.y;
      if (t <= 0) return null;
      const point = { x: ray.origin.x + ray.direction.x * t, z: ray.origin.z + ray.direction.z * t };
      const perPixel = this.ctx.viewer.metersPerPixelAtWorld(point.x, surface.y, point.z);
      if (!anywhere) {
        const slack = EDGE_SLACK_PIXELS * perPixel;
        const xs = surface.foundation.footprint.map((c) => c.x), zs = surface.foundation.footprint.map((c) => c.z);
        if (point.x < Math.min(...xs) - slack || point.x > Math.max(...xs) + slack || point.z < Math.min(...zs) - slack || point.z > Math.max(...zs) + slack) return null;
      }
      return { point, perPixel };
    }
    const local = ray.applyMatrix4(surface.inverse);
    if (Math.abs(local.direction.z) < 1e-9) return null;
    const t = (surface.z - local.origin.z) / local.direction.z;
    if (t <= 0) return null;
    const point = { x: local.origin.x + local.direction.x * t, y: local.origin.y + local.direction.y * t };
    const { length, height } = surface.size;
    const world = new THREE.Vector3(Math.min(Math.max(point.x, 0), length), Math.min(Math.max(point.y, 0), height), surface.z).applyMatrix4(surface.matrix);
    const perPixel = this.ctx.viewer.metersPerPixelAtWorld(world.x, world.y, world.z);
    const slack = EDGE_SLACK_PIXELS * perPixel;
    if (!anywhere && (point.x < -slack || point.x > length + slack || point.y < -slack || point.y > height + slack)) return null;
    return { point, perPixel };
  }

  /** Where a click would go now, after snapping, with what the rules would say about the cut it would finish. */
  private target(): Target | null {
    const foundation = this.host();
    const p = this.pointer;
    if (!foundation || !p?.inside || !this.active) return null;
    const surface = this.corner ? this.surface : this.surfaceAt(foundation, p);
    if (!surface) return null;
    this.surface = surface;
    const on = this.onSurface(surface, p, !!this.corner);
    if (!on) return null;
    const { editor } = this.ctx;
    if (surface.kind === "edge") {
      const snap = snapOnFace(on.point as FacePoint, FACE_GRIDS[editor.units], surface.size, on.perPixel, this.ctrl);
      let refused: string | null = null;
      if (this.corner) {
        const rect = this.edgeRect(this.corner as FacePoint, snap.point);
        if (rect.width >= MIN_CUT && rect.height >= MIN_CUT) refused = accessCandidateProblem(editor.doc, foundation, { edgeId: surface.edge.id }, rect);
      }
      return { surface, point: snap.point, kind: snap.kind, refused };
    }
    const raw = on.point as PlanPoint;
    const point = this.ctrl ? tidyPoint(raw) : snapPoint(raw, editor.grid.fine * 2, [], 0).point;
    let refused: string | null = null;
    if (this.corner) {
      const sleeve = sleeveFromCorners(this.corner as PlanPoint, point);
      if (sleeve.width >= MIN_CUT) refused = accessCandidateProblem(editor.doc, foundation, { slab: true }, sleeve);
    }
    return { surface, point, kind: this.ctrl ? "free" : "grid", refused };
  }

  private edgeRect(a: FacePoint, b: FacePoint) {
    const r = openingFromCorners(a, b);
    return { distanceAlongEdge: r.distanceAlongWall, width: r.width, height: r.height, sillHeight: r.sillHeight };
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
    const foundation = this.host();
    const picked = pickElement(this.ctx, p);
    const pickedFoundation = picked ? getElement(editor.doc, picked.hostId) : undefined;
    if (!foundation || (!this.corner && pickedFoundation?.kind === "foundation" && pickedFoundation.id !== foundation.id && !this.target())) {
      // No foundation yet (or a click on another one): the foundation clicked becomes the one worked on.
      if (pickedFoundation?.kind === "foundation") { editor.select(pickedFoundation.id); this.ctx.notify(this.hint()); }
      else this.ctx.notify(NO_FOUNDATION_MESSAGE);
      return;
    }
    const target = this.target();
    if (!target) {
      if (!FOUNDATION_TYPES[foundation.foundationType].has.wall && !FOUNDATION_TYPES[foundation.foundationType].has.slab) this.ctx.notify(this.hint());
      return;
    }
    if (!this.corner) { this.corner = target.point; this.surface = target.surface; this.refresh(); return; }
    this.finish(target);
  }

  private finish(target: Target) {
    const { editor } = this.ctx;
    const foundation = target.surface.foundation;
    let access: AccessElement;
    if (target.surface.kind === "edge") {
      const rect = this.edgeRect(this.corner as FacePoint, target.point as FacePoint);
      if (rect.width < MIN_CUT || rect.height < MIN_CUT) { this.ctx.notify("A cut needs a width and a height: click its opposite corner."); return; }
      if (target.refused) { this.ctx.notify(target.refused, true); return; }
      access = newAccess(editor.doc, foundation.id, { edgeId: target.surface.edge.id }, rect);
    } else {
      const sleeve = sleeveFromCorners(this.corner as PlanPoint, target.point as PlanPoint);
      if (sleeve.width < MIN_CUT) { this.ctx.notify("A sleeve needs a size: click the opposite corner of its square."); return; }
      if (target.refused) { this.ctx.notify(target.refused, true); return; }
      access = newAccess(editor.doc, foundation.id, { slab: true }, sleeve);
    }
    if (!editor.documentChanged()) { this.refresh(); return; }
    this.corner = null;
    editor.select(access.id); // its foundation stays selected; the Properties pane focuses the new cut (Unlisted: choose its type there)
    this.refresh();
  }

  keyDown(e: KeyboardEvent): boolean {
    if (e.key === "Control" || e.key === "Meta") { this.ctrl = true; this.refresh(); return false; }
    if (e.key === "Escape" && this.corner) { this.corner = null; this.refresh(); return true; }
    // In a foundation's elevation (or looking onto its slab from above, in Floorplan View): Up / Down step through the edges and the slab.
    if ((e.code === "ArrowUp" || e.code === "ArrowDown") && !e.ctrlKey && !e.metaKey && this.ctx.editor.view === "floorplan") {
      if (this.stepFloorTarget(e.code === "ArrowDown" ? 1 : -1)) return true;
    }
    return false;
  }

  keyUp(e: KeyboardEvent) {
    if (e.key === "Control" || e.key === "Meta") { this.ctrl = false; this.refresh(); }
  }

  undoStep(): boolean {
    if (!this.corner) return false;
    this.corner = null;
    this.ctx.notify("Took back the first corner");
    this.refresh();
    return true;
  }

  // ---------- Floorplan View: the elevation of an edge, or the slab from above ----------

  /** What Floorplan View can look at for a foundation: each edge's wall face (types with walls), then the slab from above (types with a slab). */
  private floorTargets(foundation: FoundationElement): string[] {
    const has = FOUNDATION_TYPES[foundation.foundationType].has;
    return [...(has.wall ? footprintEdges(foundation).map((e) => e.id) : []), ...(has.slab ? ["slab"] : [])];
  }

  private stepFloorTarget(step: 1 | -1): boolean {
    const foundation = this.host();
    if (!foundation) return false;
    const targets = this.floorTargets(foundation);
    if (targets.length < 2) return false;
    const index = Math.max(0, targets.indexOf(this.floorTarget ?? targets[0]));
    this.floorTarget = targets[(index + step + targets.length) % targets.length];
    this.corner = null;
    this.syncElevation();
    const edge = footprintEdges(foundation).find((x) => x.id === this.floorTarget);
    this.ctx.notify(edge ? `${edge.name}` : "The slab, from above (utility sleeves).");
    this.onChange();
    this.refresh();
    return true;
  }

  /** Floorplan View: keep the camera on the chosen edge's face (or, for the slab, the aerial view). */
  private syncElevation() {
    const { editor } = this.ctx;
    if (editor.view !== "floorplan" || !this.active) return;
    const foundation = this.host();
    if (!foundation) return;
    const targets = this.floorTargets(foundation);
    if (!this.floorTarget || !targets.includes(this.floorTarget)) {
      // The edge picked before (a focused wall / edge / footing part, or the elevation already showing), else the first.
      const fromPart = edgeOfPart(editor.selectedComponent ? null : editor.selectedPart);
      const shown = editor.elevation?.wallId === foundation.id ? editor.elevation.edgeId : undefined;
      this.floorTarget = [fromPart, shown].find((id) => id && targets.includes(id)) ?? targets[0] ?? null;
    }
    if (!this.floorTarget || this.floorTarget === "slab") { if (editor.elevation) editor.setElevation(null); return; }
    const elevation = editor.elevation;
    if (elevation?.wallId !== foundation.id || elevation.edgeId !== this.floorTarget) {
      editor.setElevation({ wallId: foundation.id, face: "exterior", edgeId: this.floorTarget });
    }
  }

  // ---------- drawing ----------

  private clearGrid() {
    for (const child of [...this.grid.children]) { this.grid.remove(child); (child as THREE.Mesh).geometry.dispose(); }
    this.gridKey = "";
  }

  /** The cuts already in this face (no grid there). */
  private holes(face: EdgeFace): FaceRect[] {
    const rects: FaceRect[] = [];
    for (const el of this.ctx.editor.doc.elements) {
      if (el.kind !== "access" || el.foundationId !== face.foundation.id || !("edgeId" in el.host) || el.host.edgeId !== face.edge.id) continue;
      const r = accessRect(this.ctx.editor.doc, el);
      if (r) rects.push(r);
    }
    return rects;
  }

  private rebuildGrid(surface: Surface) {
    const units = this.ctx.editor.units;
    if (surface.kind === "edge") {
      const area: FaceRect = { left: 0, right: surface.size.length, bottom: 0, top: surface.size.height };
      const holes = this.holes(surface);
      const key = JSON.stringify(["edge", units, surface.foundation.id, surface.edge.id, surface.role, surface.z, area, holes]);
      if (key === this.gridKey) return;
      this.clearGrid();
      this.gridKey = key;
      const z = surface.z + (surface.role === "exterior" ? LIFT : -LIFT);
      const corners: number[] = [];
      for (const c of areaWithoutHoles(area, holes)) corners.push(c.left, c.bottom, z, c.right, c.bottom, z, c.right, c.top, z, c.left, c.bottom, z, c.right, c.top, z, c.left, c.top, z);
      const tintGeometry = new THREE.BufferGeometry();
      tintGeometry.setAttribute("position", new THREE.Float32BufferAttribute(corners, 3));
      const lines = faceGridLines(area, FACE_GRIDS[units], holes);
      const segments = (list: FaceSegment[], material: THREE.Material) => {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.Float32BufferAttribute(list.flatMap(([x1, y1, x2, y2]) => [x1, y1, z, x2, y2, z]), 3));
        return new THREE.LineSegments(geometry, material);
      };
      const parts: THREE.Object3D[] = [new THREE.Mesh(tintGeometry, tintMaterial), segments(lines.minor, minorMaterial), segments(lines.major, majorMaterial)];
      parts.forEach((part, i) => { part.renderOrder = 21 + i * 0.1; part.frustumCulled = false; });
      this.grid.add(...parts);
      return;
    }
    // The slab: its outline and a tint over it, where a sleeve can go.
    const key = JSON.stringify(["slab", surface.foundation.id, surface.y, surface.foundation.footprint]);
    if (key === this.gridKey) return;
    this.clearGrid();
    this.gridKey = key;
    const y = surface.y + LIFT;
    const outline = surface.foundation.footprint;
    const shape = new THREE.Shape(outline.map((c) => new THREE.Vector2(c.x, -c.z)));
    const tint = new THREE.Mesh(new THREE.ShapeGeometry(shape), tintMaterial);
    tint.rotation.x = -Math.PI / 2;
    tint.position.y = y;
    const line = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(outline.map((c) => new THREE.Vector3(c.x, y, c.z))), outlineMaterial);
    for (const part of [tint, line]) { part.renderOrder = 21; part.frustumCulled = false; }
    this.grid.add(tint, line);
  }

  private toWorld(surface: Surface, p: FacePoint | PlanPoint, lift = LIFT * 1.5): THREE.Vector3 {
    if (surface.kind === "slab") { const q = p as PlanPoint; return new THREE.Vector3(q.x, surface.y + lift, q.z); }
    const q = p as FacePoint;
    return new THREE.Vector3(q.x, q.y, surface.z + (surface.role === "exterior" ? lift : -lift)).applyMatrix4(surface.matrix);
  }

  private showPreview(surface: Surface, a: FacePoint | PlanPoint | null, b: FacePoint | PlanPoint | null, blocked: boolean) {
    const on = !!a && !!b;
    this.preview.visible = this.previewEdge.visible = on;
    if (!on) return;
    // Both parts are unit squares placed in the root's frame (the face's local frame, or the world for the slab).
    for (const part of [this.preview, this.previewEdge]) {
      part.rotation.set(0, 0, 0);
      if (surface.kind === "edge") {
        const p = a as FacePoint, q = b as FacePoint;
        const z = surface.z + (surface.role === "exterior" ? LIFT * 1.5 : -LIFT * 1.5);
        part.position.set((p.x + q.x) / 2, (p.y + q.y) / 2, z);
        part.scale.set(Math.max(Math.abs(q.x - p.x), 1e-6), Math.max(Math.abs(q.y - p.y), 1e-6), 1);
      } else {
        const sleeve = sleeveFromCorners(a as PlanPoint, b as PlanPoint);
        part.position.set(sleeve.point.x, surface.y + LIFT * 1.5, sleeve.point.z);
        part.rotation.x = -Math.PI / 2;
        part.scale.set(Math.max(sleeve.width, 1e-6), Math.max(sleeve.width, 1e-6), 1);
      }
    }
    this.preview.material = blocked ? blockedMaterial : previewMaterial;
    this.previewEdge.material = blocked ? blockedLine : previewLine;
  }

  /**
   * The surface whose grid shows while the pointer is not on one: the elevation's face, or the one last worked on
   * (made again from the document, so it follows an edit). Null when the foundation worked on has changed.
   */
  private shownSurface(): Surface | null {
    const foundation = this.host();
    if (!foundation) return null;
    const elevation = this.ctx.editor.elevation;
    if (elevation?.wallId === foundation.id && elevation.edgeId && this.ctx.viewer.inElevation) return this.edgeFace(foundation, elevation.edgeId);
    const last = this.surface;
    if (!last || last.foundation.id !== foundation.id) return null;
    return last.kind === "edge" ? this.edgeFace(foundation, last.edge.id, last.role) : this.slabTop(foundation);
  }

  refresh() {
    if (!this.active) return;
    this.syncElevation();
    const target = this.target();
    const surface = target?.surface ?? this.shownSurface();
    this.root.visible = !!surface;
    this.badge.update(this.pointer, target ? null : SCISSORS_ICON, "Cut an access or penetration");
    if (!surface) { this.marker.hidden = this.cornerMarker.hidden = this.label.hidden = true; this.clearGrid(); return; }
    if (surface.kind === "edge") this.root.matrix.copy(surface.matrix); else this.root.matrix.identity();
    this.root.matrixWorldNeedsUpdate = true;
    this.rebuildGrid(surface);
    const place = (el: HTMLElement, p: FacePoint | PlanPoint | null) => {
      el.hidden = !p;
      if (!p) return;
      const w = this.toWorld(surface, p, 0);
      const s = this.ctx.viewer.worldToScreen(w.x, w.y, w.z);
      el.style.left = `${s.x}px`; el.style.top = `${s.y}px`;
    };
    place(this.marker, target?.point ?? null);
    for (const kind of ["crossing", "major", "free"]) this.marker.classList.toggle(kind, target?.kind === kind);
    this.marker.classList.toggle("blocked", !!target?.refused);
    place(this.cornerMarker, this.corner);
    this.label.hidden = true;
    this.label.classList.remove("refused");
    if (this.corner && target) {
      this.showPreview(surface, this.corner, target.point, !!target.refused);
      const units = this.ctx.editor.units;
      if (surface.kind === "edge") {
        const a = this.corner as FacePoint, b = target.point as FacePoint;
        place(this.label, { x: (a.x + b.x) / 2, y: Math.max(a.y, b.y) });
        // Access sizes read in inches, as the pane shows them ("36 in x 24 in"), not in feet and inches.
        this.label.textContent = `${formatSmallLength(Math.abs(b.x - a.x), units)} x ${formatSmallLength(Math.abs(b.y - a.y), units)}`;
      } else {
        const sleeve = sleeveFromCorners(this.corner as PlanPoint, target.point as PlanPoint);
        place(this.label, sleeve.point);
        this.label.textContent = `Sleeve ${formatSmallLength(sleeve.width, units)}`;
      }
      this.label.classList.toggle("refused", !!target.refused);
    } else this.showPreview(surface, null, null, false);
  }

  /** For the automated checks: where a point of the face worked on is on screen (edge: x along, y up; slab: plan x / z). */
  surfaceToScreen(a: number, b: number): { x: number; y: number; kind: "edge" | "slab"; edgeId?: string; face?: WallFaceRole } | null {
    const surface = this.surface;
    if (!surface) return null;
    const w = this.toWorld(surface, surface.kind === "edge" ? { x: a, y: b } : { x: a, z: b }, 0);
    const s = this.ctx.viewer.worldToScreen(w.x, w.y, w.z);
    return { ...s, kind: surface.kind, ...(surface.kind === "edge" ? { edgeId: surface.edge.id, face: surface.role } : {}) };
  }
}
