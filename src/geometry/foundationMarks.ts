// Support alignment, made inspectable in plan: where a wall's outer core face overhangs the foundation edge
// that carries it (document/foundationWalls.ts supportOffsets flags more than 1/4 in), a red mark on the plan
// shows the overhang - the band between the edge and the face, outlined, with the offset written beside it -
// in Floorplan View and in 3D. Marks are annotations: never picked, never exported.
import * as THREE from "three";
import type { WallElement } from "../document/types";
import { footprintEdge, supportOffsets, type SupportOffset } from "../document/foundations";
import { len } from "../document/messages";
import { formatSmallLength } from "../units";
import { FOUNDATION_COLORS } from "./foundation";
import type { GeometryContext } from "./index";

const IN = 0.0254;

const canDraw = typeof document !== "undefined";

/** A small text label that always faces the camera (the offset, e.g. "2 in overhang"). */
function textLabel(text: string, height: number): THREE.Object3D | null {
  if (!canDraw) return null;
  const canvas = document.createElement("canvas");
  const g = canvas.getContext("2d");
  if (!g) return null;
  const font = "600 44px system-ui, sans-serif";
  g.font = font;
  const w = Math.ceil(g.measureText(text).width) + 28;
  canvas.width = w; canvas.height = 64;
  g.font = font;
  g.fillStyle = "rgba(255,255,255,0.92)";
  g.strokeStyle = FOUNDATION_COLORS.offset;
  g.lineWidth = 4;
  g.beginPath(); g.roundRect(2, 2, w - 4, 60, 12); g.fill(); g.stroke();
  g.fillStyle = FOUNDATION_COLORS.offset;
  g.textBaseline = "middle";
  g.fillText(text, 14, 34);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false, transparent: true }));
  sprite.scale.set((height * w) / 64, height, 1);
  sprite.renderOrder = 10;
  sprite.name = "Support offset label";
  return sprite;
}

/**
 * An offset as a small size ("2 in", "51 mm") in the display units - which the messages' formatter tells
 * (the interface plugs its units in there: main.ts setLengthFormatter).
 */
export function offsetText(meters: number): string {
  const imperial = /['"]|\bin\b|\bft\b/.test(len(0.3048));
  return formatSmallLength(meters, imperial ? "imperial" : "metric");
}

/** The mark for one overhanging wall, in its story's coordinates. */
export function supportMark(s: SupportOffset, wall: WallElement, ctx: GeometryContext): THREE.Object3D | null {
  if (!s.overhang || !s.edge || !s.foundationId || !s.edgeId) return null;
  const f = ctx.doc.elements.find((e) => e.id === s.foundationId);
  if (!f || f.kind !== "foundation") return null;
  const edge = footprintEdge(f, s.edgeId);
  if (!edge) return null;
  const onEdge = (p: { x: number; z: number }) => {
    const t = (p.x - edge.start.x) * edge.dir.x + (p.z - edge.start.z) * edge.dir.z;
    return { x: edge.start.x + edge.dir.x * t, z: edge.start.z + edge.dir.z * t };
  };
  const out = (p: { x: number; z: number }, d: number) => ({ x: p.x + edge.outward.x * d, z: p.z + edge.outward.z * d });
  // The band between the carrying face and the wall's face, end by end (an end that does not overhang closes the
  // band on the carrying face). The carrying face is the edge itself, or (pier and beam) the outermost beam's
  // outer face: supportAt, measured outward from the edge.
  const at = s.supportAt ?? 0;
  const a = out(onEdge(s.face.start), at), b = out(onEdge(s.face.end), at);
  const a2 = out(a, Math.max(0, s.startOffset)), b2 = out(b, Math.max(0, s.endOffset));
  const bottom = (wall.baseOffset ?? 0) + 0.25 * IN, top = (wall.baseOffset ?? 0) + wall.height + 0.5 * IN;
  const group = new THREE.Group();
  group.name = "Support offset - " + (wall.name ?? wall.id);
  const red = FOUNDATION_COLORS.offset;
  // The band, on top of the wall (so it shows in plan) and at its foot.
  for (const y of [top, bottom]) {
    const band = new THREE.BufferGeometry().setFromPoints([a, b, b2, a, b2, a2].map((p) => new THREE.Vector3(p.x, y, p.z)));
    const mesh = new THREE.Mesh(band, new THREE.MeshBasicMaterial({ color: red, transparent: true, opacity: 0.45, side: THREE.DoubleSide, depthWrite: false }));
    mesh.renderOrder = 5;
    group.add(mesh);
  }
  // Its outline: the edge line and the face line at both heights, and the verticals at the ends of the face.
  const seg: number[] = [];
  const push = (p: { x: number; z: number }, y: number, q: { x: number; z: number }, y2: number) => seg.push(p.x, y, p.z, q.x, y2, q.z);
  for (const y of [top, bottom]) { push(a, y, b, y); push(a2, y, b2, y); push(a, y, a2, y); push(b, y, b2, y); }
  push(a2, bottom, a2, top); push(b2, bottom, b2, top);
  const lines = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(seg, 3)),
    new THREE.LineBasicMaterial({ color: red, depthTest: false, transparent: true }));
  lines.renderOrder = 6;
  group.add(lines);
  const label = textLabel(offsetText(s.offset) + " overhang", 0.3);
  if (label) {
    const mid = out({ x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 }, Math.max(0, s.offset) + 0.35);
    label.position.set(mid.x, top + 0.15, mid.z);
    group.add(label);
  }
  group.traverse((o) => { o.userData.layer = "annotation"; o.userData.noExport = true; });
  group.userData.generated = "supportOffset";
  group.userData.wallIds = [wall.id];
  return group;
}

/** Every support-offset mark in the document, with the story each belongs to (its wall's). */
export function buildSupportMarks(ctx: GeometryContext): { object: THREE.Object3D; storyId: string }[] {
  const out: { object: THREE.Object3D; storyId: string }[] = [];
  for (const s of supportOffsets(ctx.doc)) {
    if (!s.overhang) continue;
    const wall = ctx.doc.elements.find((e): e is WallElement => e.kind === "wall" && e.id === s.wallId);
    const object = wall && supportMark(s, wall, ctx);
    if (object) out.push({ object, storyId: wall.storyId });
  }
  return out;
}
