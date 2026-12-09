import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { addWall, createDocument } from "../document/document";
import { newOpening, setOpeningType } from "../document/openings";
import { addFinishRegion } from "../document/wallTypes";
import { alignmentOffset } from "../document/assemblies";
import type { BuildingDocument, WallElement } from "../document/types";
import {
  buildFinishedWall, wallOutline, wallOutlineSegments, clipToBand, faceBands, facePieces, layerSlabs, openingOutline, openingShape, wallLocalGroup,
  wallPartAt, wallPartGeometry, LAYER_TINTS, WALL_MATERIAL,
} from "./wall";
import { wallLayers } from "../document/assemblies";
import { faceSign } from "../document/host";
import { wallJoints } from "./joints";
import { rectProfile, sweepOnFace } from "./meshKit";
import { buildGenerated } from "./index";

const core = new THREE.MeshStandardMaterial({ name: "core" });

function setup(length = 4, wallType: WallElement["wallType"] = "interior"): { doc: BuildingDocument; wall: WallElement } {
  const doc = createDocument();
  const wall = addWall(doc, { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: length, z: 0 }, wallType });
  return { doc, wall };
}

/** Area of the triangles of a material slot, and whether all of them face along +z / -z etc. */
function slotArea(mesh: THREE.Mesh, slot: number): number {
  const g = mesh.geometry, p = g.getAttribute("position");
  let area = 0;
  for (const group of g.groups) {
    if (group.materialIndex !== slot) continue;
    for (let i = group.start; i < group.start + group.count; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(p, i + k));
      area += new THREE.Triangle(a, b, c).getArea();
    }
  }
  return area;
}

/** Signed volume of the whole mesh: equals the solid's volume only if it is closed and every triangle faces outward. */
function signedVolume(g: THREE.BufferGeometry): number {
  const p = g.getAttribute("position");
  let v = 0;
  for (let i = 0; i < p.count; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(p, i + k));
    v += a.dot(b.cross(c)) / 6;
  }
  return v;
}

describe("cutting a wall face", () => {
  const area = (pieces: [number, number][][]) => pieces.reduce((sum, p) => {
    let a = 0;
    for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1]; }
    return sum + a / 2;
  }, 0);
  const rect = (left: number, right: number, bottom: number, top: number) => ({ left, right, bottom, top, springY: top, topAt: () => top, headXs: [left, right] });

  it("an uncut face is one piece", () => {
    expect(facePieces(4, 2.4, [])).toEqual([[[0, 0], [4, 0], [4, 2.4], [0, 2.4]]]);
  });
  it("leaves out a window and a door, and nothing else", () => {
    const pieces = facePieces(4, 2.4, [rect(0.5, 1.5, 0.9, 2.1), rect(2.5, 3.3, 0, 2.0)]);
    expect(area(pieces)).toBeCloseTo(4 * 2.4 - 1 * 1.2 - 0.8 * 2.0, 9);
    // no piece reaches into a hole
    for (const piece of pieces) {
      const cx = piece.reduce((s, p) => s + p[0], 0) / piece.length, cy = piece.reduce((s, p) => s + p[1], 0) / piece.length;
      expect(cx > 0.5 && cx < 1.5 && cy > 0.9 && cy < 2.1).toBe(false);
      expect(cx > 2.5 && cx < 3.3 && cy < 2.0).toBe(false);
    }
  });
  it("handles one opening above another and openings past the wall's edges", () => {
    expect(area(facePieces(4, 2.4, [rect(1, 2, 0, 1), rect(1, 2, 1.5, 2)]))).toBeCloseTo(9.6 - 1 - 0.5, 9);
    expect(area(facePieces(4, 2.4, [rect(-1, 1, 2, 3)]))).toBeCloseTo(9.6 - 0.4, 9);
  });
  it("splits pieces into bands", () => {
    expect(clipToBand([[0, 0], [1, 0], [1, 2], [0, 2]], 0.5, 1.5)).toEqual([[1, 0.5], [1, 1.5], [0, 1.5], [0, 0.5]]);
    expect(clipToBand([[0, 0], [1, 0], [1, 2], [0, 2]], 3, 4)).toHaveLength(0);
  });
  it("finish regions own bands of the face; a later region covers an earlier one", () => {
    expect(faceBands(2.4, [])).toEqual([{ from: 0, to: 2.4, region: -1 }]);
    expect(faceBands(2.4, [{ from: 0, to: 1.2 }])).toEqual([{ from: 0, to: 1.2, region: 0 }, { from: 1.2, to: 2.4, region: -1 }]);
    expect(faceBands(2.4, [{ from: 0, to: 1.2 }, { from: 0.9, to: 1.5 }])).toEqual([
      { from: 0, to: 0.9, region: 0 }, { from: 0.9, to: 1.5, region: 1 }, { from: 1.5, to: 2.4, region: -1 }]);
    expect(faceBands(2.4, [{ from: -1, to: 5 }])).toEqual([{ from: 0, to: 2.4, region: 0 }]);
  });
});

describe("opening shapes", () => {
  it("a square head is the rough rectangle", () => {
    const { doc, wall } = setup();
    const o = newOpening(doc, wall.id, { distanceAlongWall: 2, width: 1, height: 1.2, sillHeight: 0.9 });
    expect(openingOutline(o)).toEqual([[1.5, 0.9], [2.5, 0.9], [2.5, 2.1], [1.5, 2.1]]);
  });
  it("arched and segmental heads stay inside the rough rectangle and crown at its top", () => {
    const { doc, wall } = setup();
    const o = newOpening(doc, wall.id, { distanceAlongWall: 2, width: 1, height: 2, sillHeight: 0 });
    o.treatment.head = "arched";
    const arched = openingShape(o);
    expect(arched.springY).toBeCloseTo(1.5, 9); // a half circle of radius 0.5
    expect(arched.topAt(2)).toBeCloseTo(2, 9);
    expect(arched.topAt(1.5)).toBeCloseTo(1.5, 9);
    expect(arched.topAt(2 + 0.3)).toBeCloseTo(1.5 + 0.4, 9);
    for (const [x, y] of openingOutline(o)) { expect(x).toBeGreaterThanOrEqual(1.5 - 1e-9); expect(x).toBeLessThanOrEqual(2.5 + 1e-9); expect(y).toBeLessThanOrEqual(2 + 1e-9); }
    o.treatment.head = "segmental";
    const seg = openingShape(o);
    expect(seg.top - seg.springY).toBeCloseTo(1 / 6, 9);
    expect(seg.topAt(2)).toBeCloseTo(2, 9);
    expect(seg.topAt(1.5)).toBeCloseTo(seg.springY, 9);
  });
});

describe("the finished wall mesh", () => {
  it("a plain wall is a closed box of the right size, faces on slots 4 and 5", () => {
    const { doc, wall } = setup();
    const mesh = buildFinishedWall(wall, doc, core);
    mesh.geometry.computeBoundingBox();
    const size = mesh.geometry.boundingBox!.getSize(new THREE.Vector3());
    expect(size.x).toBeCloseTo(4, 6); expect(size.y).toBeCloseTo(wall.height, 6); expect(size.z).toBeCloseTo(wall.thickness, 6);
    expect(signedVolume(mesh.geometry)).toBeCloseTo(4 * wall.height * wall.thickness, 6);
    expect(slotArea(mesh, WALL_MATERIAL.right)).toBeCloseTo(4 * wall.height, 6);
    expect(slotArea(mesh, WALL_MATERIAL.left)).toBeCloseTo(4 * wall.height, 6);
    const materials = mesh.material as THREE.Material[];
    expect(materials[WALL_MATERIAL.left].userData.face).toBe("exterior"); // exteriorSide is "left" by default
    expect(materials[WALL_MATERIAL.right].userData.face).toBe("interior");
    expect(mesh.position.x).toBeCloseTo(2); expect(mesh.position.y).toBeCloseTo(wall.height / 2);
    expect(mesh.userData.dimensionLabels).toEqual({ x: "Length", y: "Height", z: "Thickness" });
  });

  it("a window cuts both faces and shows the jamb, head and sill surfaces; the solid stays closed", () => {
    const { doc, wall } = setup();
    const o = newOpening(doc, wall.id, { distanceAlongWall: 2, width: 1, height: 1.2, sillHeight: 0.9 });
    setOpeningType(doc, o, "window");
    const mesh = buildFinishedWall(wall, doc, core);
    expect(slotArea(mesh, WALL_MATERIAL.right)).toBeCloseTo(4 * wall.height - 1.2, 6);
    expect(slotArea(mesh, WALL_MATERIAL.left)).toBeCloseTo(4 * wall.height - 1.2, 6);
    const materials = mesh.material as THREE.Material[];
    const lining = materials.findIndex((m) => m.userData.lining);
    expect(lining).toBeGreaterThanOrEqual(WALL_MATERIAL.FIRST_EXTRA);
    expect(slotArea(mesh, lining)).toBeCloseTo(2 * (1 + 1.2) * wall.thickness, 6);
    expect(signedVolume(mesh.geometry)).toBeCloseTo((4 * wall.height - 1.2) * wall.thickness, 6);
  });

  it("a door opens the bottom of the wall too: no sill surface, no floor under it", () => {
    const { doc, wall } = setup();
    const o = newOpening(doc, wall.id, { distanceAlongWall: 2, width: 0.9, height: 2.1, sillHeight: 0 });
    setOpeningType(doc, o, "door");
    const mesh = buildFinishedWall(wall, doc, core);
    expect(slotArea(mesh, WALL_MATERIAL.bottom)).toBeCloseTo((4 - 0.9) * wall.thickness, 6);
    const lining = (mesh.material as THREE.Material[]).findIndex((m) => m.userData.lining);
    expect(slotArea(mesh, lining)).toBeCloseTo((2 * 2.1 + 0.9) * wall.thickness, 6);
    expect(signedVolume(mesh.geometry)).toBeCloseTo((4 * wall.height - 0.9 * 2.1) * wall.thickness, 6);
  });

  it("a niche cuts only its own face, and not through", () => {
    const { doc, wall } = setup();
    const o = newOpening(doc, wall.id, { distanceAlongWall: 2, width: 0.4, height: 0.6, sillHeight: 1 });
    setOpeningType(doc, o, "niche");
    const mesh = buildFinishedWall(wall, doc, core);
    const interiorSlot = wall.exteriorSide === "left" ? WALL_MATERIAL.right : WALL_MATERIAL.left;
    const exteriorSlot = wall.exteriorSide === "left" ? WALL_MATERIAL.left : WALL_MATERIAL.right;
    expect(slotArea(mesh, interiorSlot)).toBeCloseTo(4 * wall.height - 0.24, 6);
    expect(slotArea(mesh, exteriorSlot)).toBeCloseTo(4 * wall.height, 6);
    expect((mesh.material as THREE.Material[]).some((m) => m.userData.lining)).toBe(false);
  });

  it("an arched opening cuts less than its rectangle", () => {
    const { doc, wall } = setup();
    const o = newOpening(doc, wall.id, { distanceAlongWall: 2, width: 1, height: 2, sillHeight: 0 });
    setOpeningType(doc, o, "passage");
    o.treatment.head = "arched";
    const mesh = buildFinishedWall(wall, doc, core);
    const hole = 4 * wall.height - slotArea(mesh, WALL_MATERIAL.right);
    const exact = 1 * 1.5 + Math.PI * 0.25 / 2;
    expect(hole).toBeLessThan(exact);
    expect(hole).toBeGreaterThan(exact * 0.995); // 24 straight pieces
    expect(signedVolume(mesh.geometry)).toBeCloseTo((4 * wall.height - hole) * wall.thickness, 6);
  });

  it("a finish region takes its band of the face, cut by openings, in its own material slot", () => {
    const { doc, wall } = setup();
    const region = addFinishRegion(wall, "interior", { name: "Tile", from: 0, to: 1.2 });
    const o = newOpening(doc, wall.id, { distanceAlongWall: 2, width: 1, height: 1.2, sillHeight: 0.9 });
    setOpeningType(doc, o, "window");
    const mesh = buildFinishedWall(wall, doc, core);
    const materials = mesh.material as THREE.Material[];
    const slot = materials.findIndex((m) => m.userData.regionId === region.id);
    expect(slot).toBeGreaterThanOrEqual(WALL_MATERIAL.FIRST_EXTRA);
    expect(materials[slot].userData.face).toBe("interior");
    expect(slotArea(mesh, slot)).toBeCloseTo(4 * 1.2 - 1 * 0.3, 6);
    expect(slotArea(mesh, WALL_MATERIAL.right) + slotArea(mesh, slot)).toBeCloseTo(4 * wall.height - 1.2, 6);
    mesh.geometry.computeBoundingBox(); // the region is part of the face, not a layer on top
    expect(mesh.geometry.boundingBox!.getSize(new THREE.Vector3()).z).toBeCloseTo(wall.thickness, 6);
  });

  it("face UVs are in meters from the corner on the viewer's left", () => {
    const { doc, wall } = setup();
    const mesh = buildFinishedWall(wall, doc, core);
    const g = mesh.geometry, p = g.getAttribute("position"), uv = g.getAttribute("uv");
    for (const group of g.groups) {
      if (group.materialIndex !== WALL_MATERIAL.right && group.materialIndex !== WALL_MATERIAL.left) continue;
      const right = group.materialIndex === WALL_MATERIAL.right;
      for (let i = group.start; i < group.start + group.count; i++) {
        const x = p.getX(i) + 2, y = p.getY(i) + wall.height / 2;
        expect(uv.getX(i)).toBeCloseTo(right ? x : 4 - x, 6);
        expect(uv.getY(i)).toBeCloseTo(y, 6);
      }
    }
  });

  it("is placed by its alignment and base offset", () => {
    const { doc, wall } = setup(4, "exterior");
    wall.alignment = "finish-exterior";
    wall.baseOffset = 0.5;
    const mesh = buildFinishedWall(wall, doc, core);
    // exterior is on the left (-Z side of a wall running +X), so the body lies on the +Z side of the line
    expect(alignmentOffset(wall)).toBeCloseTo(wall.thickness / 2, 6);
    expect(mesh.position.z).toBeCloseTo(wall.thickness / 2, 6);
    expect(mesh.position.y).toBeCloseTo(0.5 + wall.height / 2, 6);
    const group = wallLocalGroup(wall);
    expect(group.position.toArray()).toEqual([0, 0.5, expect.closeTo(wall.thickness / 2, 6)]);
  });

  it("wall-local +Z is the wall's right side, whichever way the wall runs", () => {
    const doc = createDocument();
    const wall = addWall(doc, { storyId: "story-1", start: { x: 1, z: 1 }, end: { x: 1, z: 5 } }); // runs toward +Z: its right is -X
    const group = wallLocalGroup(wall);
    group.updateMatrixWorld(true);
    const p = new THREE.Vector3(1, 0, 0.5).applyMatrix4(group.matrixWorld);
    expect(p.x).toBeCloseTo(0.5, 6); expect(p.z).toBeCloseTo(2, 6);
  });
});

describe("corner fills with alignment", () => {
  const corner = (alignment: WallElement["alignment"]) => {
    const doc = createDocument();
    // An outside corner at the origin; the reflex (outer) side is toward -X / -Z, which is both walls' exterior.
    const a = addWall(doc, { storyId: "story-1", start: { x: 4, z: 0 }, end: { x: 0, z: 0 }, wallType: "exterior" });
    const b = addWall(doc, { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: 0, z: 4 }, wallType: "exterior" });
    for (const w of [a, b]) { w.alignment = alignment; w.exteriorSide = "right"; }
    return { doc, a, b };
  };
  it("centerline walls get the usual square", () => {
    const { doc, a } = corner("centerline");
    const joints = wallJoints(doc);
    expect(joints).toHaveLength(1);
    const reach = Math.max(...joints[0].outline.map((p) => Math.hypot(p.x, p.z)));
    expect(reach).toBeCloseTo((a.thickness / 2) * Math.SQRT2, 6);
    expect(joints[0].baseOffset).toBe(0);
  });
  it("walls drawn on their exterior face already close the corner: no fill", () => {
    expect(wallJoints(corner("finish-exterior").doc)).toEqual([]);
  });
  it("walls drawn on their interior face get a fill a full thickness wide", () => {
    const { doc, a } = corner("finish-interior");
    const joints = wallJoints(doc);
    expect(joints).toHaveLength(1);
    const reach = Math.max(...joints[0].outline.map((p) => Math.hypot(p.x, p.z)));
    expect(reach).toBeCloseTo(a.thickness * Math.SQRT2, 6);
  });
  it("a raised wall shortens the fill", () => {
    const { doc, a, b } = corner("centerline");
    b.baseOffset = 1;
    const joint = wallJoints(doc)[0];
    expect(joint.baseOffset).toBe(1);
    expect(joint.height).toBeCloseTo(a.height - 1, 6);
  });
});

describe("generated meshes", () => {
  it("a framed wall gets a hidden framing group in wall-local coordinates; a concrete wall gets none", () => {
    const doc = createDocument();
    const framed = addWall(doc, { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: 4, z: 0 } });
    addWall(doc, { storyId: "story-1", start: { x: 0, z: 3 }, end: { x: 4, z: 3 }, wallType: "foundation" });
    const generated = buildGenerated({ doc, materialFor: () => core });
    const framing = generated.filter((g) => g.object.userData.generated === "wallFraming");
    expect(framing).toHaveLength(1);
    expect(framing[0].object.name).toBe(`${framed.id}-framing`);
    expect(framing[0].object.visible).toBe(false);
    expect(framing[0].object.userData.layer).toBe("framing");
    // a click on a member finds the wall through the group, and the member through its part
    expect(framing[0].object.userData.elementId).toBe(framed.id);
    const parts: string[] = [];
    framing[0].object.traverse((o) => { if ((o as THREE.Mesh).isMesh) parts.push(o.userData.part); });
    expect(parts.length).toBeGreaterThan(8);
    expect(parts).toEqual(parts.map((_, n) => `framing:${n}`));
  });
});

describe("sweepOnFace", () => {
  it("makes a closed solid of the right volume, whichever way the face is handed", () => {
    const path: [number, number][] = [[0, 0], [0, 2], [1, 2], [1, 0]]; // up, over, down: 3 sides of a door
    for (const sign of [1, -1]) {
      const g = sweepOnFace(path, rectProfile(0.1, 0.02), (x, y, out) => new THREE.Vector3(x, y, sign * (0.05 + out)));
      // mitered corners: the outer edge is longer than the path by the width at each corner
      expect(signedVolume(g)).toBeCloseTo((2 + 1 + 2 + 2 * 0.1) * 0.1 * 0.02, 7);
    }
    const ring = sweepOnFace([[0, 0], [0, 1], [1, 1], [1, 0]], rectProfile(0.1, 0.02), (x, y, out) => new THREE.Vector3(x, y, out), true);
    expect(signedVolume(ring)).toBeCloseTo((4 + 4 * 0.1) * 0.1 * 0.02, 7);
  });
});

describe("the wall's outline (what the selection highlight draws)", () => {
  const len = (s: number[]) => Math.hypot(s[3] - s[0], s[4] - s[1], s[5] - s[2]);
  const total = (segments: number[][]) => segments.reduce((sum, s) => sum + len(s), 0);
  const square = (left: number, right: number, bottom: number, top: number) => ({
    outline: [[left, bottom], [right, bottom], [right, top], [left, top]] as [number, number][],
    shape: { left, right, bottom, top, springY: top },
  });

  it("a plain wall has just the 12 edges of its body", () => {
    const segments = wallOutlineSegments(4, 2.5, 0.1, []);
    expect(segments).toHaveLength(12);
    expect(total(segments)).toBeCloseTo(4 * 4 + 4 * 2.5 + 4 * 0.1, 9);
  });

  it("a window adds its outline on both faces and four depth edges - and no seams", () => {
    const segments = wallOutlineSegments(4, 2.5, 0.1, [{ ...square(1.5, 2.5, 0.9, 2.1), side: 0 }]);
    expect(segments).toHaveLength(12 + 8 + 4);
    expect(total(segments)).toBeCloseTo(4 * 4 + 4 * 2.5 + 4 * 0.1 + 2 * (2 * 1 + 2 * 1.2) + 4 * 0.1, 9);
  });

  it("under a door the body's bottom edges are open, and the door has no bottom line", () => {
    const segments = wallOutlineSegments(4, 2.5, 0.1, [{ ...square(1, 2, 0, 2), side: 0 }]);
    const onFloor = segments.filter((s) => s[1] === 0 && s[4] === 0 && s[2] === s[5]);
    expect(total(onFloor)).toBeCloseTo(2 * (4 - 1), 9);
    expect(onFloor.some((s) => Math.min(s[0], s[3]) < 1.5 && Math.max(s[0], s[3]) > 1.5)).toBe(false);
  });

  it("a niche is outlined on its own face only, with no depth edges", () => {
    const segments = wallOutlineSegments(4, 2.5, 0.1, [{ ...square(1, 2, 1, 1.5), side: -1 }]);
    expect(segments).toHaveLength(12 + 4);
    expect(segments.slice(12).every((s) => s[2] === -0.05 && s[5] === -0.05)).toBe(true);
  });

  it("the finished wall mesh carries its outline beside it, not in userData", () => {
    const { doc, wall } = setup();
    const o = newOpening(doc, wall.id, { distanceAlongWall: 2, width: 1, height: 1.2, sillHeight: 0.9 });
    setOpeningType(doc, o, "window");
    const mesh = buildFinishedWall(wall, doc, core);
    const outline = wallOutline(mesh)!;
    expect(outline.getAttribute("position").count).toBe(2 * (12 + 8 + 4));
    // in the mesh's own (centered) coordinates: it fits the mesh exactly
    outline.computeBoundingBox(); mesh.geometry.computeBoundingBox();
    expect(outline.boundingBox!.min.distanceTo(mesh.geometry.boundingBox!.min)).toBeLessThan(1e-6);
    expect(outline.boundingBox!.max.distanceTo(mesh.geometry.boundingBox!.max)).toBeLessThan(1e-6);
    expect(JSON.stringify(mesh.userData)).not.toContain("outline");
    expect(wallOutline(new THREE.Mesh())).toBeUndefined();
  });
});

describe("the parts of a wall: faces and assembly layers", () => {
  const areaOf = (g: THREE.BufferGeometry) => {
    const p = g.getAttribute("position");
    let area = 0;
    for (let i = 0; i < p.count; i += 3) area += new THREE.Triangle(...([0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(p, i + k)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3])).getArea();
    return area;
  };
  /** Pick the wall mesh along a ray, the way the viewer does. */
  const pick = (mesh: THREE.Mesh, from: [number, number, number], toward: [number, number, number]) => {
    mesh.updateMatrixWorld(true);
    const hits = new THREE.Raycaster(new THREE.Vector3(...from), new THREE.Vector3(...toward).normalize()).intersectObject(mesh, true);
    return hits.length ? wallPartAt(mesh, hits[0]) : undefined;
  };

  it("the layers lie across the wall from the exterior face inward and fill its thickness", () => {
    const { wall } = setup(4, "exterior");
    const slabs = layerSlabs(wall), layers = wallLayers(wall), exterior = faceSign(wall, "exterior");
    expect(slabs.map((s) => s.role)).toEqual(layers.map((l) => l.role));
    expect(slabs.map((s) => s.index)).toEqual(layers.map((_, i) => i));
    slabs.forEach((s, i) => expect(s.z1 - s.z0).toBeCloseTo(layers[i].thickness, 9));
    // the first layer touches the exterior face, the last the interior face, and each starts where the one before ends
    expect(exterior > 0 ? slabs[0].z1 : slabs[0].z0).toBeCloseTo(exterior * wall.thickness / 2, 9);
    const last = slabs[slabs.length - 1];
    expect(exterior > 0 ? last.z0 : last.z1).toBeCloseTo(-exterior * wall.thickness / 2, 9);
    for (let i = 0; i + 1 < slabs.length; i++) expect(exterior > 0 ? slabs[i].z0 - slabs[i + 1].z1 : slabs[i + 1].z0 - slabs[i].z1).toBeCloseTo(0, 9);
  });

  it("the top and the ends are drawn as one strip per layer, tinted by the layer's role; the core shows the core material", () => {
    const { doc, wall } = setup(4, "exterior");
    const mesh = buildFinishedWall(wall, doc, core);
    const materials = mesh.material as THREE.Material[];
    const layers = wallLayers(wall);
    layers.forEach((layer, n) => {
      const geometry = wallPartGeometry(mesh, `layer:${n}`)!;
      // two ends and the top, each as wide as the layer is thick
      expect(areaOf(geometry), layer.name).toBeCloseTo(layer.thickness * (2 * wall.height + 4), 6);
      expect(wallPartGeometry(mesh, `layer:${n}`)).toBe(geometry); // made once
    });
    expect(wallPartGeometry(mesh, `layer:${layers.length}`)).toBeNull();
    expect(wallPartGeometry(mesh, "framing:0")).toBeNull(); // a framing member is its own mesh
    // the strips' materials: the shared core material for the core, a role tint for the others
    const used = new Set(mesh.geometry.groups.map((g) => materials[g.materialIndex!]));
    expect(used.has(core)).toBe(true);
    const tints = [...used].filter((m) => m.name.startsWith("Layer (")).map((m) => "#" + (m as THREE.MeshStandardMaterial).color.getHexString());
    expect(tints.sort()).toEqual([...new Set(layers.filter((l) => l.role !== "core").map((l) => LAYER_TINTS[l.role as keyof typeof LAYER_TINTS]))].sort());
    // nothing is drawn in the old whole-top and whole-end slots
    for (const slot of [WALL_MATERIAL.endPlus, WALL_MATERIAL.endMinus, WALL_MATERIAL.top]) expect(slotArea(mesh, slot)).toBe(0);
    // and the mesh is still a closed solid
    expect(signedVolume(mesh.geometry)).toBeCloseTo(4 * wall.height * wall.thickness, 6);
  });

  it("a pick on a side is that face, on the top or an end the layer there, and on an opening's cut surfaces nothing", () => {
    const { doc, wall } = setup(4, "exterior");
    const o = newOpening(doc, wall.id, { distanceAlongWall: 2, width: 1, height: 1.2, sillHeight: 0.9 });
    setOpeningType(doc, o, "window");
    const region = addFinishRegion(wall, "interior", { from: 0, to: 0.6 });
    const mesh = buildFinishedWall(wall, doc, core);
    const interior = faceSign(wall, "interior"), h = wall.height;
    // the wall runs along +X from the origin; wall-local +Z is world +Z
    expect(pick(mesh, [0.5, 1.5, 3 * interior], [0, 0, -interior])).toBe("face:interior");
    expect(pick(mesh, [0.5, 0.3, 3 * interior], [0, 0, -interior])).toBe("face:interior"); // a finish region is part of its face
    expect(pick(mesh, [0.5, 1.5, -3 * interior], [0, 0, interior])).toBe("face:exterior");
    expect(region.id).toBeTruthy();
    // straight down onto the top: each layer in turn, from the exterior face inward
    const slabs = layerSlabs(wall);
    for (const slab of slabs) {
      const z = (slab.z0 + slab.z1) / 2;
      expect(pick(mesh, [0.5, h + 1, z], [0, -1, 0]), slab.name).toBe(`layer:${slab.index}`);
      expect(pick(mesh, [-1, 1, z], [1, 0, 0]), slab.name).toBe(`layer:${slab.index}`);   // the end at the wall's start
      expect(pick(mesh, [5, 1, z], [-1, 0, 0]), slab.name).toBe(`layer:${slab.index}`);   // and at its end
    }
    // through the window: the first thing hit inside the hole is its sill (a cut surface), which is no part
    expect(pick(mesh, [2, 1.5, 0], [0, -1, 0])).toBeNull();
    // from underneath: the bottom is no part either
    expect(pick(mesh, [0.5, -1, 0], [0, 1, 0])).toBeNull();
    // a mesh that is not a finished wall has no parts
    const other = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
    expect(wallPartGeometry(other, "face:interior")).toBeNull();
    // the face's geometry is the whole face with its finish region, less the window
    expect(areaOf(wallPartGeometry(mesh, "face:interior")!)).toBeCloseTo(4 * h - 1.2, 6);
    expect(areaOf(wallPartGeometry(mesh, "face:exterior")!)).toBeCloseTo(4 * h - 1.2, 6);
    // the cap board of a short wall is not a part of the assembly
    const short = setup(2, "short");
    const shortMesh = buildFinishedWall(short.wall, short.doc, core);
    expect(pick(shortMesh, [1, short.wall.height + 1, 0], [0, -1, 0])).toBeNull();
  });

  it("the top strips stop at an opening that cuts through the top", () => {
    const { doc, wall } = setup(4);
    newOpening(doc, wall.id, { distanceAlongWall: 2, width: 1, height: wall.height, sillHeight: 0 });
    const mesh = buildFinishedWall(wall, doc, core);
    const total = wallLayers(wall).reduce((sum, _l, n) => sum + areaOf(wallPartGeometry(mesh, `layer:${n}`)!), 0);
    expect(total).toBeCloseTo(wall.thickness * (2 * wall.height + 3), 6);
  });
});
