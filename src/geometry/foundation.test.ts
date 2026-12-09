import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { createDocument } from "../document/document";
import { FOUNDATION_TYPE_ORDER, footprintEdges, foundationLevels, newAccess, newFoundation, setAccessType, addPier, addBeam, placeWallsAlongPerimeter } from "../document/foundations";
import { setLengthFormatter } from "../document/messages";
import type { BuildingDocument, FoundationElement, FoundationType, PlanPoint } from "../document/types";
import { CONTROL_JOINT, beamOutline, buildFoundation, pavementJoints, pavementSectionPieces, ventLayout } from "./foundation";
import { buildAccess } from "./foundationAccess";
import { foundationSection } from "./foundationSection";
import { buildSupportMarks, offsetText } from "./foundationMarks";
import { insidePolygon, openness, polygonArea, solidVolume, type Vec2 } from "./foundationMath";
import { beamEdge, pierLevels } from "../document/foundations";
import type { GeometryContext } from "./index";

const FT = 0.3048, IN = 0.0254;
// An L-shaped house (40 x 30 ft with a 16 x 12 ft notch): five convex corners and a concave one.
const L: PlanPoint[] = [[0, 0], [40, 0], [40, 18], [24, 18], [24, 30], [0, 30]].map(([x, z]) => ({ x: x * FT, z: z * FT }));

const ctxOf = (doc: BuildingDocument): GeometryContext => ({ doc, materialFor: () => new THREE.MeshStandardMaterial() });

function make(type: FoundationType, points = L): { doc: BuildingDocument; f: FoundationElement } {
  const doc = createDocument();
  const f = newFoundation(doc, "story-1", type, points);
  return { doc, f };
}

const meshes = (o: THREE.Object3D): THREE.Mesh[] => { const out: THREE.Mesh[] = []; o.traverse((m) => { if ((m as THREE.Mesh).isMesh) out.push(m as THREE.Mesh); }); return out; };
const parts = (o: THREE.Object3D) => new Set(meshes(o).map((m) => m.userData.part).filter(Boolean));
const yRange = (m: THREE.Mesh) => { m.geometry.computeBoundingBox(); return [m.geometry.boundingBox!.min.y, m.geometry.boundingBox!.max.y]; };

describe("buildFoundation", () => {
  it("builds every type with named parts", () => {
    for (const type of FOUNDATION_TYPE_ORDER) {
      const { doc, f } = make(type);
      if (type === "pier-and-beam") { addPier(f, { x: 10 * FT, z: 10 * FT }); addBeam(f, { x: 2 * FT, z: 10 * FT }, { x: 38 * FT, z: 10 * FT }); }
      const o = buildFoundation(f, ctxOf(doc))!;
      expect(o, type).toBeTruthy();
      const names = parts(o);
      const edges = footprintEdges(f);
      for (const e of edges) expect(names.has("edge:" + e.id), type).toBe(true);
      for (const m of meshes(o)) if (m.userData.layer !== "annotation") {
        expect(m.userData.part, type + " " + m.name).toBeTruthy();
        expect(m.name, type).not.toBe("");
      }
      if (type === "slab-thickened-edge") { expect(names.has("slab")).toBe(true); expect(names.has("thickened-edge")).toBe(true); }
      if (type === "slab-stem-wall" || type === "crawlspace" || type === "basement")
        for (const e of edges) { expect(names.has("wall:" + e.id), type).toBe(true); expect(names.has("footing:" + e.id), type).toBe(true); }
      if (type === "crawlspace") expect(names.has("ground")).toBe(true);
      if (type === "basement") expect(names.has("slab")).toBe(true);
      if (type === "pavement") expect(names.has("section:0")).toBe(true);
      if (type === "pier-and-beam") { expect(names.has("pier:" + f.piers.positions[0].id)).toBe(true); expect([...names].some((p) => p.startsWith("beam:"))).toBe(true); }
    }
  });

  it("names meshes for what they are: Perimeter Footing, Foundation Wall...", () => {
    const { doc, f } = make("basement");
    const o = buildFoundation(f, ctxOf(doc))!;
    const e = footprintEdges(f)[0];
    const footing = meshes(o).find((m) => m.userData.part === "footing:" + e.id)!;
    expect(footing.name).toMatch(/^Perimeter Footing/);
    const wall = meshes(o).find((m) => m.userData.part === "wall:" + e.id)!;
    expect(wall.name).toMatch(/^Foundation Wall/);
  });

  it("every part is a closed solid (walls, footings, slab), and the concave corner neither gaps nor overlaps", () => {
    const { doc, f } = make("basement");
    const o = buildFoundation(f, ctxOf(doc))!;
    let footingVolume = 0;
    for (const m of meshes(o)) {
      if (m.userData.layer === "annotation") continue;
      expect(openness(m.geometry), m.name).toBeLessThan(1e-5);
      expect(solidVolume(m.geometry), m.name).toBeGreaterThan(0);
      if (String(m.userData.part).startsWith("footing:")) footingVolume += solidVolume(m.geometry);
    }
    // The footing's volume is exactly a band of its width round the perimeter (mitered corners: no gaps, no overlaps).
    const perimeter = 2 * (40 + 30) * FT, w = f.footing.width, t = f.footing.thickness;
    // band area = w * centerline length; the centerline runs (wall thickness / 2) inside the outline: 4 convex corners each shorten it by 2 x offset, 1 concave lengthens... (L: 5 convex, 1 concave)
    const c = f.wall.thickness / 2;
    const centerline = perimeter - (5 - 1) * 2 * c;
    expect(footingVolume).toBeCloseTo(w * t * centerline, 4);
  });

  it("splits parts that cross grade, and marks the buried piece", () => {
    const { doc, f } = make("basement");
    const o = buildFoundation(f, ctxOf(doc))!;
    const lv = foundationLevels(doc, f);
    const e = footprintEdges(f)[0];
    const wallPieces = meshes(o).filter((m) => m.userData.part === "wall:" + e.id);
    expect(wallPieces.length).toBe(2);
    const below = wallPieces.find((m) => m.userData.belowGrade)!, above = wallPieces.find((m) => !m.userData.belowGrade)!;
    expect(yRange(below)[1]).toBeCloseTo(lv.grade - lv.storyBase, 6);
    expect(yRange(above)[0]).toBeCloseTo(lv.grade - lv.storyBase, 6);
    // Footings are wholly below grade: one piece, buried.
    const footing = meshes(o).filter((m) => m.userData.part === "footing:" + e.id);
    expect(footing.length).toBe(1);
    expect(footing[0].userData.belowGrade).toBe(true);
    // The grade band is an annotation, never exported.
    const band = meshes(o).find((m) => m.name === "Grade")!;
    expect(band.userData.layer).toBe("annotation");
    expect(band.userData.noExport).toBe(true);
  });

  it("cuts accesses into their wall, and draws each access as its own object", () => {
    const { doc, f } = make("basement");
    const e = footprintEdges(f)[0];
    const wallVolume = () => meshes(buildFoundation(f, ctxOf(doc))!).filter((m) => m.userData.part === "wall:" + e.id).reduce((s, m) => s + solidVolume(m.geometry), 0);
    const before = wallVolume();
    const a = newAccess(doc, f.id, { edgeId: e.id }, { distanceAlongEdge: 10 * FT, width: 36 * IN, height: 24 * IN, sillHeight: 5 * FT });
    const after = wallVolume();
    expect(before - after).toBeCloseTo(36 * IN * 24 * IN * f.wall.thickness, 5);
    for (const type of ["unlisted", "crawlspace-access", "basement-window", "basement-door", "utility-sleeve"] as const) {
      if (type === "basement-door") { a.sillHeight = 0; a.height = 80 * IN; }
      setAccessType(doc, a, type);
      const o = buildAccess(a, ctxOf(doc));
      expect(o, type).toBeTruthy();
      expect(meshes(o!).length, type).toBeGreaterThan(0);
    }
  });

  it("puts a window well (split at grade) at a basement window", () => {
    const { doc, f } = make("basement");
    const e = footprintEdges(f)[0];
    const lv = foundationLevels(doc, f);
    const a = newAccess(doc, f.id, { edgeId: e.id }, { distanceAlongEdge: 10 * FT, width: 36 * IN, height: 24 * IN, sillHeight: (lv.grade - lv.wallBottom!) - 20 * IN });
    setAccessType(doc, a, "basement-window");
    a.basementWindow!.well = "galvanized-steel";
    f.basement.windowWells = true;
    const o = buildAccess(a, ctxOf(doc))!;
    const well = meshes(o).filter((m) => m.userData.part === "well:" + a.id);
    expect(well.some((m) => m.userData.belowGrade)).toBe(true);
    expect(well.some((m) => !m.userData.belowGrade)).toBe(true);
  });

  it("puts crawlspace vents in the walls, clear of the corners", () => {
    const { doc, f } = make("crawlspace");
    f.crawlspace.vents.enabled = true;
    const e = footprintEdges(f)[0];
    const vents = ventLayout(doc, f, e.id);
    expect(vents.length).toBeGreaterThan(1);
    expect(vents[0].u0).toBeGreaterThan(f.wall.thickness);
    expect(vents[0].u0).toBeLessThan(3 * FT); // IRC R408.1: one within 3 ft of each corner
    const o = buildFoundation(f, ctxOf(doc))!;
    expect(parts(o).has("vent:" + e.id + ":0")).toBe(true);
  });

  it("cuts a pavement into its sections, sloped", () => {
    const { doc, f } = make("pavement", [[0, 0], [12, 0], [12, 40], [0, 40]].map(([x, z]) => ({ x: x * FT, z: z * FT })));
    f.pavement.sections = 4;
    const { joints } = pavementJoints(f);
    expect(joints.length).toBe(3);
    const o = buildFoundation(f, ctxOf(doc))!;
    for (let k = 0; k < 4; k++) expect(parts(o).has("section:" + k)).toBe(true);
    // it falls away from edge 0: the top of every section is sloped, by slope x run
    const section = meshes(o).find((m) => m.userData.part === "section:0")!;
    const p = section.geometry.getAttribute("position"), n = section.geometry.getAttribute("normal");
    const ys: number[] = [];
    for (let i = 0; i < p.count; i++) if (n.getY(i) > 0.7) ys.push(p.getY(i));
    // (the lowest face up is the bottom of the control joint's groove, a quarter of the slab deep)
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(f.pavement.slope * 12 * FT + f.slab.thickness / 4, 3);
    // pavement is the ground's surface: nothing of it counts as below grade
    expect(meshes(o).some((m) => m.userData.belowGrade)).toBe(false);
  });
});

describe("foundationSection", () => {
  it("cuts across an edge: earth, footing, wall, slab, grade and floor lines", () => {
    for (const type of FOUNDATION_TYPE_ORDER) {
      const { doc, f } = make(type);
      const s = foundationSection(doc, f)!;
      expect(s, type).toBeTruthy();
      expect(s.lines.find((l) => l.kind === "grade")!.y).toBeCloseTo(f.elevation.grade, 9);
      expect(s.xMin).toBeLessThan(0);
      expect(s.xMax).toBeGreaterThan(0);
      expect(s.shapes[0].kind).toBe("earth");
      if (type === "basement") {
        expect(s.shapes.some((p) => p.part?.startsWith("footing:") && p.label.startsWith("Perimeter Footing"))).toBe(true);
        expect(s.shapes.some((p) => p.part?.startsWith("wall:"))).toBe(true);
        expect(s.dims.some((d) => d.label === "Basement floor below grade")).toBe(true);
      }
      if (type === "crawlspace") expect(s.dims.some((d) => d.label === "Crawlspace clearance")).toBe(true);
    }
  });
});

/** A crawlspace with walls placed along its perimeter, the first pushed 2 in out past its edge. */
function overhanging() {
  const { doc, f } = make("crawlspace");
  const walls = placeWallsAlongPerimeter(doc, f);
  const w = walls[0], edge = footprintEdges(f).find((e) => e.id === w.support!.edgeId)!;
  w.start = { x: w.start.x + edge.outward.x * 2 * IN, z: w.start.z + edge.outward.z * 2 * IN };
  w.end = { x: w.end.x + edge.outward.x * 2 * IN, z: w.end.z + edge.outward.z * 2 * IN };
  return { doc, f, wall: w, edge };
}

describe("support alignment", () => {
  it("marks nothing when the walls sit on their edges", () => {
    const { doc, f } = make("slab-thickened-edge");
    placeWallsAlongPerimeter(doc, f);
    expect(buildSupportMarks(ctxOf(doc))).toEqual([]);
  });
  it("marks an overhanging wall on the plan (an annotation, never exported), and the section writes the offset", () => {
    const { doc, f, wall, edge } = overhanging();
    const marks = buildSupportMarks(ctxOf(doc));
    expect(marks.length).toBe(1);
    expect(marks[0].storyId).toBe(wall.storyId);
    marks[0].object.traverse((o) => { expect(o.userData.layer).toBe("annotation"); expect(o.userData.noExport).toBe(true); });
    const s = foundationSection(doc, f, edge.id)!;
    expect(s.wallAbove!.wallId).toBe(wall.id);
    expect(s.offset!).toBeCloseTo(2 * IN, 6);
    expect(s.wallAbove!.overhang).toBe(true);
    // the core's outer face is 2 in outside the edge (x negative = outside)
    expect(s.wallAbove!.coreOuter).toBeCloseTo(-2 * IN, 6);
    // a wall that sits right is at x = 0
    const other = foundationSection(doc, f, footprintEdges(f)[2].id)!;
    expect(other.wallAbove!.coreOuter).toBeCloseTo(0, 6);
    expect(other.wallAbove!.overhang).toBe(false);
  });
  it("writes the offset as a small size in the display units", () => {
    setLengthFormatter((m) => `${Math.round(m / IN)}"`);
    expect(offsetText(2 * IN)).toBe("2 in");
    setLengthFormatter((m) => `${m.toFixed(3)} m`);
    expect(offsetText(2 * IN)).toBe("51 mm");
    setLengthFormatter((m) => `${Number(m.toFixed(3))} m`);
  });
});

/** Directed edges that are not matched by an opposite one (vertices welded at 0.1 mm): 0 for a watertight mesh. */
function openEdges(g: THREE.BufferGeometry): number {
  const p = g.getAttribute("position"), edges = new Map<string, number>();
  const key = (i: number) => [p.getX(i), p.getY(i), p.getZ(i)].map((a) => Math.round(a * 1e4)).join(",");
  for (let i = 0; i < p.count; i += 3) {
    const ks = [key(i), key(i + 1), key(i + 2)];
    for (let j = 0; j < 3; j++) {
      const a = ks[j], b = ks[(j + 1) % 3];
      if (a === b) continue;
      const k = a < b ? a + "|" + b : b + "|" + a;
      edges.set(k, (edges.get(k) ?? 0) + (a < b ? 1 : -1));
    }
  }
  return [...edges.values()].filter((c) => c !== 0).length;
}

describe("pavement on an L (round 11)", () => {
  const Lm = [[-4, -3], [4, -3], [4, 3], [0, 3], [0, 0], [-4, 0]].map(([x, z]) => ({ x, z }));
  const onOrIn = (poly: Vec2[], q: Vec2) => insidePolygon(poly, q) || poly.some((a, i) => {
    const b = poly[(i + 1) % poly.length], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz);
    const t = ((q[0] - a[0]) * dx + (q[1] - a[1]) * dz) / (l * l);
    return t > -1e-9 && t < 1 + 1e-9 && Math.abs((q[0] - a[0]) * dz - (q[1] - a[1]) * dx) / l < 1e-6;
  });
  for (const sections of [2, 3, 4, 5]) it(`cuts it into ${sections} closed sections, all within the footprint, with no zero-width fins`, () => {
    const { doc, f } = make("pavement", Lm);
    f.pavement.sections = sections;
    const outline: Vec2[] = f.footprint.map((c) => [c.x, c.z]);
    const o = buildFoundation(f, ctxOf(doc))!;
    let planArea = 0;
    for (let k = 0; k < sections; k++) {
      const m = meshes(o).find((x) => x.userData.part === "section:" + k)!;
      expect(m, "section " + k).toBeTruthy();
      expect(openness(m.geometry), "section " + k).toBeLessThan(1e-6);
      // (with 3 sections a diagonal of the top's triangulation runs exactly through the L's inner corner: a
      // T-junction - closed, but its edges do not pair up one to one)
      if (sections !== 3) expect(openEdges(m.geometry), "section " + k).toBe(0);
      expect(solidVolume(m.geometry), "section " + k).toBeGreaterThan(0);
      const p = m.geometry.getAttribute("position");
      for (let i = 0; i < p.count; i++) expect(onOrIn(outline, [p.getX(i), p.getZ(i)]), "section " + k).toBe(true);
      // the pieces are clean: no corner on the straight line through its neighbors (a spike is one)
      for (const piece of pavementSectionPieces(f, k)) {
        if (piece.kind === "base") planArea += polygonArea(piece.outline);
        piece.outline.forEach((b, i) => {
          const a = piece.outline[(i - 1 + piece.outline.length) % piece.outline.length], c = piece.outline[(i + 1) % piece.outline.length];
          expect(Math.abs((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]))).toBeGreaterThan(1e-9);
        });
      }
    }
    // the sections' bases cover the footprint exactly: no gap, no overlap
    expect(planArea).toBeCloseTo(polygonArea(outline), 6);
  });

  it("makes control joints real grooves: 3/8 in wide, a quarter of the slab deep, in the joint's own dark material", () => {
    const { doc, f } = make("pavement", Lm);
    f.pavement.sections = 2;
    f.pavement.slope = 0;
    const o = buildFoundation(f, ctxOf(doc))!;
    const m = meshes(o).find((x) => x.userData.part === "section:0")!;
    const materials = m.material as THREE.Material[];
    expect(materials.length).toBe(3);
    expect(materials[2].name).toBe("Control Joint");
    const joint = m.geometry.groups.find((g) => g.materialIndex === 2)!;
    expect(joint.count).toBeGreaterThan(0);
    // the groove's faces reach down a quarter of the slab below its top
    const p = m.geometry.getAttribute("position");
    let top = -Infinity, low = Infinity;
    for (let i = 0; i < p.count; i++) top = Math.max(top, p.getY(i));
    for (let i = joint.start; i < joint.start + joint.count; i++) low = Math.min(low, p.getY(i));
    expect(top - low).toBeCloseTo(f.slab.thickness * CONTROL_JOINT.depthRatio, 6);
    // the two sections stand 3/8 in apart across the joint (at their tops, inside the tooled edges)
    const { joints, axis } = pavementJoints(f);
    const along = (q: Vec2) => q[0] * axis[0] + q[1] * axis[1];
    const edge0 = pavementSectionPieces(f, 0).filter((q) => q.kind === "edge" || q.kind === "body").flatMap((q) => q.outline.map(along));
    const edge1 = pavementSectionPieces(f, 1).filter((q) => q.kind === "edge" || q.kind === "body").flatMap((q) => q.outline.map(along));
    const gap = Math.abs(Math.min(...edge1.map((a) => Math.abs(a - joints[0]))) + Math.min(...edge0.map((a) => Math.abs(a - joints[0]))));
    expect(gap).toBeCloseTo(CONTROL_JOINT.width, 9);
  });
});

describe("piers, pads and beams (round 11)", () => {
  const rect = [[0, 0], [32, 0], [32, 24], [0, 24]].map(([x, z]) => ({ x: x * FT, z: z * FT }));
  it("closes the outside corners of the perimeter beams (mitered: no notch, no overlap)", () => {
    const { f } = make("pier-and-beam", rect);
    const perimeter = f.piers.beams.filter((b) => beamEdge(f, b));
    expect(perimeter.length).toBe(4);
    const w = f.piers.beamWidth;
    // each outside corner of the footprint, just inside it, is under a beam
    for (const c of f.footprint) {
      // (off the miter line, which runs through the corner at 45 degrees)
      const cx = c.x < 16 * FT ? c.x + 1e-3 : c.x - 1e-3, cz = c.z < 12 * FT ? c.z + 2e-3 : c.z - 2e-3;
      expect(perimeter.some((b) => insidePolygon(beamOutline(f, b), [cx, cz])), JSON.stringify(c)).toBe(true);
    }
    // and the beams' plan areas add up to the band of the beam width round the inside of the edge: no overlap
    const centerline = 2 * (32 + 24) * FT - 4 * w;
    expect(perimeter.reduce((s, b) => s + polygonArea(beamOutline(f, b)), 0)).toBeCloseTo(centerline * w, 6);
  });

  it("gives each pier's pad its own part, pad:<pier id>, named Footing Pad", () => {
    const { doc, f } = make("pier-and-beam", rect);
    const o = buildFoundation(f, ctxOf(doc))!;
    const pier = f.piers.positions[0];
    const pad = meshes(o).filter((m) => m.userData.part === "pad:" + pier.id);
    expect(pad.length).toBeGreaterThan(0);
    expect(pad[0].name).toMatch(/^Footing Pad/);
    expect(meshes(o).filter((m) => m.userData.part === "pier:" + pier.id).every((m) => /^Pier/.test(m.name))).toBe(true);
  });

  it("builds a crawlspace's interior supports: piers on pads, and girders", () => {
    const { doc, f } = make("crawlspace", rect);
    expect(f.piers.positions.length).toBeGreaterThan(0);
    expect(f.piers.beams.length).toBeGreaterThan(0);
    const o = buildFoundation(f, ctxOf(doc))!;
    const names = parts(o);
    for (const pier of f.piers.positions) {
      expect(names.has("pier:" + pier.id)).toBe(true);
      expect(names.has("pad:" + pier.id)).toBe(true);
      const l = pierLevels(doc, f, pier), lv = foundationLevels(doc, f);
      expect(l.top).toBeCloseTo(lv.beamBottom!, 9); // the pier carries the girder
    }
    for (const beam of f.piers.beams) expect(names.has("beam:" + beam.id)).toBe(true);
  });

  it("splits a round pier at grade with no faces at the split and smooth sides (no seam ring)", () => {
    const { doc, f } = make("pier-and-beam", rect);
    f.piers.shape = "round";
    const o = buildFoundation(f, ctxOf(doc))!;
    const grade = foundationLevels(doc, f).grade;
    const pier = f.piers.positions[0];
    const pieces = meshes(o).filter((m) => m.userData.part === "pier:" + pier.id);
    expect(pieces.length).toBe(2);
    for (const m of pieces) {
      const p = m.geometry.getAttribute("position"), n = m.geometry.getAttribute("normal");
      for (let i = 0; i < p.count; i += 3) {
        const flatAtGrade = [0, 1, 2].every((k) => Math.abs(p.getY(i + k) - grade) < 1e-6);
        expect(flatAtGrade).toBe(false);
      }
      for (let i = 0; i < p.count; i++) if (Math.abs(n.getY(i)) < 1e-6) {
        const rx = p.getX(i) - pier.point.x, rz = p.getZ(i) - pier.point.z, r = Math.hypot(rx, rz);
        expect(n.getX(i) * rx / r + n.getZ(i) * rz / r).toBeCloseTo(1, 6);
      }
    }
  });
});

describe("the grade (round 11)", () => {
  it("is one flat translucent sheet outside the walls: no vertical faces, no depth writes, fading out", () => {
    const { doc, f } = make("basement");
    const o = buildFoundation(f, ctxOf(doc))!;
    const band = meshes(o).find((m) => m.name === "Grade")!;
    const material = band.material as THREE.MeshStandardMaterial;
    expect(material.depthWrite).toBe(false);
    expect(material.transparent).toBe(true);
    expect(material.vertexColors).toBe(true);
    const n = band.geometry.getAttribute("normal"), p = band.geometry.getAttribute("position"), c = band.geometry.getAttribute("color");
    expect(c.itemSize).toBe(4);
    const outline: Vec2[] = f.footprint.map((q) => [q.x, q.z]);
    for (let i = 0; i < n.count; i++) {
      expect(Math.abs(n.getY(i))).toBeCloseTo(1, 9);
      // nothing inside the footprint (it is the ground outside the walls' outer face)
      expect(insidePolygon(outline, [p.getX(i) + 0, p.getZ(i)]) && c.getW(i) === 0).toBe(false);
    }
    const alphas = new Set(Array.from({ length: c.count }, (_, i) => c.getW(i)));
    expect([...alphas].sort()).toEqual([0, 1]);
  });
});
