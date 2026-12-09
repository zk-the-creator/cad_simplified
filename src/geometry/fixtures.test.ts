import { describe, it, expect } from "vitest";
import * as THREE from "three";
import { addWall, createDocument } from "../document/document";
import { FIXTURE_TYPES, newFixture } from "../document/fixtures";
import { faceSign } from "../document/host";
import type { WallFaceRole } from "../document/types";
import { FIXTURE_MESHES, buildFixture, buildFixtureParts, fixturePlacement } from "./fixtures";

const meshes = (o: THREE.Object3D) => { const list: THREE.Mesh[] = []; o.traverse((c) => { if ((c as THREE.Mesh).isMesh) list.push(c as THREE.Mesh); }); return list; };

function scene() {
  const doc = createDocument();
  const wall = addWall(doc, { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: 4, z: 0 } });
  return { doc, wall, ctx: { doc, materialFor: () => new THREE.MeshStandardMaterial() } };
}

describe("fixture meshes", () => {
  it("has a mesh builder for every fixture type in the catalog, and none for types that do not exist", () => {
    expect(Object.keys(FIXTURE_MESHES).sort()).toEqual(Object.keys(FIXTURE_TYPES).sort());
  });

  it("draws every type as named parts that stand on the wall without sinking into it", () => {
    for (const [key, type] of Object.entries(FIXTURE_TYPES)) {
      const group = new THREE.Group();
      group.add(...buildFixtureParts(key, type));
      const parts = meshes(group);
      expect(parts.length, key).toBeGreaterThanOrEqual(3);
      for (const part of parts) {
        expect(part.name, key).not.toBe("");
        expect(part.userData.layer, key).toBe("finish");
      }
      const b = new THREE.Box3().setFromObject(group, true); // precise: from the vertices, not from turned boxes
      expect(b.min.z, key).toBeGreaterThan(-1e-6);
      expect(b.min.z, key).toBeLessThan(0.002); // it touches the wall
      // roughly the catalog's size: within the plate or trim, and standing out about as far as it says
      expect(b.max.x - b.min.x, key).toBeLessThan(type.width * 1.35 + 0.01);
      expect(b.max.x - b.min.x, key).toBeGreaterThan(type.width * 0.45);
      expect(b.max.y - b.min.y, key).toBeLessThan(type.height * 1.5 + 0.03);
      expect(b.max.z, key).toBeLessThan(type.depth * 1.3 + 0.03);
      // centered on its mount point along the wall
      expect(Math.abs(b.min.x + b.max.x) / 2, key).toBeLessThan(type.width * 0.2);
    }
  });

  it("makes every type look different from the others", () => {
    const signatures = Object.entries(FIXTURE_TYPES).map(([key, type]) => {
      const parts = buildFixtureParts(key, type) as THREE.Mesh[];
      return parts.map((p) => p.name).join("|");
    });
    expect(new Set(signatures).size).toBe(signatures.length);
  });

  it("gives an unknown type a blank plate instead of failing", () => {
    const parts = buildFixtureParts("from-a-newer-version", { width: 0.07, height: 0.11, depth: 0.006 });
    expect(parts.map((p) => p.name)).toContain("plate");
  });
});

describe("buildFixture", () => {
  it("mounts the fixture on its face at its distance and elevation, facing out", () => {
    for (const face of ["interior", "exterior"] as WallFaceRole[]) {
      const { doc, wall, ctx } = scene();
      const fixture = newFixture(doc, wall.id, face, "single-pole-switch", 1.5, 1.2);
      const object = buildFixture(fixture, wall, ctx);
      object.updateMatrixWorld(true);
      const sign = faceSign(wall, face), faceZ = sign * wall.thickness / 2;
      const b = new THREE.Box3().setFromObject(object);
      expect((b.min.x + b.max.x) / 2).toBeCloseTo(1.5, 4);
      expect((b.min.y + b.max.y) / 2).toBeCloseTo(1.2, 2);
      const inner = sign > 0 ? b.min.z : b.max.z, outer = sign > 0 ? b.max.z : b.min.z;
      expect(inner).toBeCloseTo(faceZ, 5);
      expect((outer - faceZ) * sign).toBeGreaterThan(0.005);
      expect(fixturePlacement(fixture, wall)).toEqual({ position: [1.5, 1.2, faceZ], rotationY: sign > 0 ? 0 : Math.PI, rotationZ: 0 });
    }
  });

  it("turns the fixture about the face's normal by its rotation, on either face, staying on the wall", () => {
    for (const face of ["interior", "exterior"] as WallFaceRole[]) {
      const { doc, wall, ctx } = scene();
      const fixture = newFixture(doc, wall.id, face, "single-pole-switch", 1.5, 1.2); // a tall plate
      const upright = new THREE.Box3().setFromObject(buildFixture(fixture, wall, ctx), true);
      fixture.rotation = 90;
      const object = buildFixture(fixture, wall, ctx);
      object.updateMatrixWorld(true);
      const turned = new THREE.Box3().setFromObject(object, true);
      // on its side: as wide as it was tall, and still centered on its mount point
      expect(turned.max.x - turned.min.x, face).toBeCloseTo(upright.max.y - upright.min.y, 4);
      expect(turned.max.y - turned.min.y, face).toBeCloseTo(upright.max.x - upright.min.x, 4);
      expect((turned.min.x + turned.max.x) / 2, face).toBeCloseTo(1.5, 4);
      expect((turned.min.y + turned.max.y) / 2, face).toBeCloseTo(1.2, 2);
      const sign = faceSign(wall, face), faceZ = sign * wall.thickness / 2;
      expect(sign > 0 ? turned.min.z : turned.max.z, face).toBeCloseTo(faceZ, 5); // still flat on the face
      expect(fixturePlacement(fixture, wall).rotationZ).toBeCloseTo(Math.PI / 2, 9);
    }
  });

  it("keeps left and right as seen by someone facing the fixture, on either face", () => {
    // The dimmer's slider is to the right of its rocker. Facing the +Z face, right is +X; facing the -Z face, right is -X.
    for (const face of ["interior", "exterior"] as WallFaceRole[]) {
      const { doc, wall, ctx } = scene();
      const object = buildFixture(newFixture(doc, wall.id, face, "dimmer-switch", 2, 1.2), wall, ctx);
      object.updateMatrixWorld(true);
      const slider = new THREE.Vector3();
      object.getObjectByName("slider")!.getWorldPosition(slider);
      expect(Math.sign(slider.x - 2)).toBe(faceSign(wall, face));
    }
  });

  it("builds every catalog type on a wall", () => {
    const { doc, wall, ctx } = scene();
    for (const key of Object.keys(FIXTURE_TYPES)) {
      const object = buildFixture(newFixture(doc, wall.id, "interior", key, 2, 1), wall, ctx);
      expect(meshes(object).length, key).toBeGreaterThan(0);
      expect(object.userData.layer).toBe("finish");
    }
  });
});
