import { describe, it, expect } from "vitest";
import { addWall, createDocument } from "./document";
import {
  ALIGNMENT_LABELS, ASSEMBLIES, DEFAULT_ASSEMBLY, alignmentOffset, applyAssembly, assembliesFor, layersThickness, syncWallThickness, wallAxis, wallLayers,
} from "./assemblies";
import { applyBearing, applyWallType, swapOrientation, WALL_TYPES } from "./wallTypes";
import { faceSign, sideSign } from "./host";
import type { WallAlignment, WallType } from "./types";

const IN = 0.0254;
const wall = (type: WallType = "interior") =>
  addWall(createDocument(), { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: 4, z: 0 }, wallType: type });

describe("assembly presets", () => {
  it("every preset is sound: positive layers, exactly one core, a known type", () => {
    for (const [id, def] of Object.entries(ASSEMBLIES)) {
      expect(def.layers.length, id).toBeGreaterThan(0);
      expect(def.layers.every((l) => l.thickness > 0 && l.name.length > 0), id).toBe(true);
      expect(def.layers.filter((l) => l.role === "core"), id).toHaveLength(1);
      expect(Object.keys(WALL_TYPES), id).toContain(def.wallType);
      expect(def.label, id).not.toMatch(/mm|center|color|drywall/i);
    }
  });

  it("each wall type has several presets, its default first, and the defaults keep the thickness walls always had", () => {
    const expected: Record<WallType, number> = { interior: 4.5, exterior: 7.25, foundation: 8, short: 4.5 };
    for (const type of Object.keys(expected) as WallType[]) {
      const list = assembliesFor(type);
      expect(list.length, type).toBeGreaterThanOrEqual(2);
      expect(list[0].id).toBe(DEFAULT_ASSEMBLY[type]);
      expect(list.every((a) => a.def.wallType === type)).toBe(true);
      expect(layersThickness(list[0].def.layers)).toBeCloseTo(expected[type] * IN, 9);
      expect(wall(type).thickness).toBeCloseTo(expected[type] * IN, 9);
    }
  });

  it("layers run from the exterior face to the interior face", () => {
    const layers = wallLayers(wall("exterior"));
    expect(layers.map((l) => l.role)).toEqual(["finish", "sheathing", "core", "finish"]);
    expect(layers[0].name).toMatch(/lap siding/);
    expect(layers[layers.length - 1].name).toMatch(/gypsum board/);
  });

  it("choosing a preset sets the core, the studs, the cladding and the derived thickness", () => {
    const w = wall("exterior");
    applyAssembly(w, "ext-2x6-brick");
    expect(w.assemblyId).toBe("ext-2x6-brick");
    expect(w.faces.exterior.cladding).toBe("brick-veneer");
    expect(w.thickness).toBeCloseTo((3.625 + 1 + 0.5 + 5.5 + 0.5) * IN, 9);
    expect(wallLayers(w).some((l) => l.role === "air-gap" && Math.abs(l.thickness - IN) < 1e-12)).toBe(true);
    applyAssembly(w, "ext-2x4-lap");
    expect([w.framing.studSize, w.faces.exterior.cladding]).toEqual(["2x4", "lap-siding"]);
    expect(w.thickness).toBeCloseTo(5.25 * IN, 9);
    applyAssembly(w, "ext-2x6-board-batten");
    expect(w.faces.exterior.textureAngle).toBe(0); // boards run up
    applyAssembly(w, "no-such-assembly");
    expect(w.assemblyId).toBe("ext-2x6-board-batten");
    const f = wall("foundation");
    applyAssembly(f, "fdn-8-cmu");
    expect(f.framing.core).toBe("concrete-block");
    expect(f.thickness).toBeCloseTo(7.625 * IN, 9);
  });

  it("thickness is derived: the core follows the wall's stud size, and a typed thickness does not stick", () => {
    const w = wall();
    w.framing.studSize = "2x6";
    syncWallThickness(w);
    expect(w.thickness).toBeCloseTo(6.5 * IN, 9);
    expect(wallLayers(w)[1].name).toBe("2x6 wood studs");
    w.thickness = 1;
    syncWallThickness(w);
    expect(w.thickness).toBeCloseTo(6.5 * IN, 9);
    // bearing / non-bearing keeps the studs the assembly is built with
    const plumbing = wall();
    applyAssembly(plumbing, "int-2x6-plumbing");
    applyBearing(plumbing, false);
    expect(plumbing.framing.studSize).toBe("2x6");
    expect(plumbing.thickness).toBeCloseTo(6.5 * IN, 9);
  });

  it("changing the wall type takes that type's default assembly", () => {
    const w = wall();
    applyWallType(w, "foundation", 2.4);
    expect([w.assemblyId, w.boundaries.exterior.adjoins, w.connections.meetsFloor]).toEqual(["fdn-8-poured", ["soil"], "footing"]);
    expect(w.thickness).toBeCloseTo(8 * IN, 9);
  });
});

describe("alignment", () => {
  it("has a label for every option", () => {
    expect(Object.keys(ALIGNMENT_LABELS).sort()).toEqual(["centerline", "core-exterior", "core-interior", "finish-exterior", "finish-interior"]);
  });

  it("says where the body's centerline is from the drawn line (toward the wall's right side)", () => {
    const w = wall("exterior"); // exterior on the left: siding 3/4, sheathing 1/2, studs 5 1/2, gypsum 1/2
    const T = 7.25 * IN;
    const at = (alignment: WallAlignment) => { w.alignment = alignment; return alignmentOffset(w); };
    expect(faceSign(w, "exterior")).toBe(-1);
    expect(at("centerline")).toBe(0);
    expect(at("finish-exterior")).toBeCloseTo(T / 2, 6);   // the line is the siding's face: the body lies to the right of it
    expect(at("finish-interior")).toBeCloseTo(-T / 2, 6);
    expect(at("core-exterior")).toBeCloseTo(T / 2 - 1.25 * IN, 6);
    expect(at("core-interior")).toBeCloseTo(T / 2 - 6.75 * IN, 6);
    swapOrientation(w);
    expect(at("finish-exterior")).toBeCloseTo(-T / 2, 6);  // the faces changed sides, so the body does too
  });

  it("wallAxis shifts the drawn line sideways; the wall's right side is (-dir.z, dir.x)", () => {
    const w = wall("exterior");
    expect(wallAxis(w)).toEqual({ start: { x: 0, z: 0 }, end: { x: 4, z: 0 } });
    w.alignment = "finish-exterior";
    const axis = wallAxis(w);
    // The wall runs along +X, so its right side is +Z (south on the plan).
    expect(axis.start.x).toBeCloseTo(0, 9);
    expect(axis.start.z).toBeCloseTo((7.25 * IN) / 2, 6);
    expect(axis.end.z).toBeCloseTo((7.25 * IN) / 2, 6);
    expect(w.start).toEqual({ x: 0, z: 0 }); // the drawn line itself is untouched
  });
});

describe("sides", () => {
  it("faceSign: +1 when the face is on the wall's right side", () => {
    const w = wall("exterior");
    expect([faceSign(w, "exterior"), faceSign(w, "interior")]).toEqual([-1, 1]);
    swapOrientation(w);
    expect([faceSign(w, "exterior"), faceSign(w, "interior")]).toEqual([1, -1]);
  });

  it("sideSign: left and right are as seen from the interior face", () => {
    const w = wall("exterior"); // interior on the right (+Z): looking at it, the wall's start is on your left
    expect([sideSign(w, "left"), sideSign(w, "right")]).toEqual([-1, 1]);
    swapOrientation(w);
    expect([sideSign(w, "left"), sideSign(w, "right")]).toEqual([1, -1]);
  });
});
