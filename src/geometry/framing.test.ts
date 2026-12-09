import { describe, expect, it } from "vitest";
import type * as THREE from "three";
import { addWall, createDocument } from "../document/document";
import { newOpening, setOpeningType, headerDepth } from "../document/openings";
import { applyBearing } from "../document/wallTypes";
import type { OpeningElement, WallElement } from "../document/types";
import { buildWallFraming, coreOffset, framingLayout, framingPart, type FramingMember, type FramingRole } from "./framing";

const IN = 0.0254;
const W = 1.5 * IN; // the width of a piece of 2x lumber

function setup(length = 8 * 12 * IN, wallType: WallElement["wallType"] = "interior") {
  const doc = createDocument();
  const wall = addWall(doc, { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: length, z: 0 }, wallType });
  wall.height = 96 * IN;
  wall.framing.spacing = 16 * IN;
  const opening = (x: number, width: number, height: number, sill: number, type: OpeningElement["type"]) => {
    const o = newOpening(doc, wall.id, { distanceAlongWall: x, width, height, sillHeight: sill });
    setOpeningType(doc, o, type);
    return o;
  };
  return { doc, wall, opening };
}
const of = (members: FramingMember[], role: FramingRole) => members.filter((m) => m.role === role);
const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;

describe("framing layout", () => {
  it("a plain wall: plates, a stud at each end and one every 16 in on center", () => {
    const { wall } = setup();
    wall.framing.bottomPlates = 1; wall.framing.topPlates = 2; wall.framing.blocking = "none";
    const m = framingLayout(wall, []);
    expect(of(m, "bottom-plate")).toEqual([{ role: "bottom-plate", x: 0, y: 0, length: 96 * IN, vertical: false, width: W, depth: 3.5 * IN }]);
    expect(of(m, "top-plate").map((p) => p.y)).toEqual([expect.closeTo(96 * IN - W, 9), expect.closeTo(96 * IN - 2 * W, 9)]);
    const studs = of(m, "stud");
    // 0, then centers at 16, 32, 48, 64, 80 in, then the end stud
    expect(studs).toHaveLength(7);
    expect(studs[1].x).toBeCloseTo(16 * IN - W / 2, 9);
    expect(studs[6].x).toBeCloseTo(96 * IN - W, 9);
    for (const s of studs) { expect(s.y).toBeCloseTo(W, 9); expect(s.length).toBeCloseTo(96 * IN - 3 * W, 9); expect(s.vertical).toBe(true); }
    expect(m.every((x) => x.role !== "header" && x.role !== "cripple")).toBe(true);
  });

  it("follows stud size and spacing", () => {
    const { wall } = setup();
    wall.framing.studSize = "2x6"; wall.framing.spacing = 24 * IN;
    const studs = of(framingLayout(wall, []), "stud");
    expect(studs).toHaveLength(5); // 0, 24, 48, 72, end
    expect(studs[0].depth).toBeCloseTo(5.5 * IN, 9);
  });

  it("concrete and block walls have no framing", () => {
    const { wall } = setup(3, "foundation");
    expect(framingLayout(wall, [])).toEqual([]);
    expect(buildWallFraming(wall, []).children).toHaveLength(0);
  });

  it("a window: studs give way to kings and jacks, a header on the jacks, a rough sill and cripples", () => {
    const { wall, opening } = setup(12 * 12 * IN);
    applyBearing(wall, true); // 2 jacks, 1 king, doubled 2x10 header, double sill
    wall.framing.spacing = 16 * IN;
    const win = opening(72 * IN, 36 * IN, 48 * IN, 36 * IN, "window");
    const m = framingLayout(wall, [win]);
    const left = 54 * IN, right = 90 * IN, top = 84 * IN;
    // no full-height stud stands inside the opening or its framing
    for (const s of of(m, "stud")) expect(s.x + W <= left - 3 * W + 1e-9 || s.x >= right + 3 * W - 1e-9).toBe(true);
    const jacks = of(m, "jack-stud"), kings = of(m, "king-stud");
    expect(jacks).toHaveLength(4);
    expect(kings).toHaveLength(2);
    expect(jacks.map((j) => j.x).sort((a, b) => a - b)).toEqual([left - 2 * W, left - W, right, right + W].map((x) => expect.closeTo(x, 9)));
    for (const j of jacks) expect(j.y + j.length).toBeCloseTo(top, 9); // jacks stop under the header
    expect(kings.map((k) => k.x).sort((a, b) => a - b)).toEqual([expect.closeTo(left - 3 * W, 9), expect.closeTo(right + 2 * W, 9)]);
    const plateTop = wall.height - wall.framing.topPlates * W;
    for (const k of kings) expect(k.y + k.length).toBeCloseTo(plateTop, 9);
    const [header] = of(m, "header");
    expect(header.x).toBeCloseTo(left - 2 * W, 9);
    expect(header.length).toBeCloseTo(36 * IN + 4 * W, 9);
    expect(header.y).toBeCloseTo(top, 9);
    expect(header.width).toBeCloseTo(Math.min(headerDepth(wall), plateTop - top), 9);
    const sills = of(m, "rough-sill");
    expect(sills).toHaveLength(2);
    expect(Math.max(...sills.map((s) => s.y + s.width))).toBeCloseTo(36 * IN, 9);
    for (const s of sills) { expect(s.x).toBeCloseTo(left, 9); expect(s.length).toBeCloseTo(36 * IN, 9); }
    const below = of(m, "cripple").filter((c) => c.y < 36 * IN);
    expect(below.length).toBeGreaterThanOrEqual(3);
    for (const c of below) { expect(c.x >= left - 1e-9 && c.x + W <= right + 1e-9).toBe(true); expect(c.y + c.length).toBeCloseTo(36 * IN - 2 * W, 9); }
  });

  it("a door cuts the bottom plate and has no sill; a short header leaves room for cripples above", () => {
    const { wall, opening } = setup(10 * 12 * IN);
    wall.framing.opening = { header: "flat 2x4", kingStuds: 1, jackStuds: 1, roughSill: "single" };
    const door = opening(60 * IN, 32 * IN, 82 * IN, 0, "door");
    const m = framingLayout(wall, [door]);
    const plates = of(m, "bottom-plate");
    expect(plates).toHaveLength(2);
    expect(plates[0].x + plates[0].length).toBeCloseTo(44 * IN, 9);
    expect(plates[1].x).toBeCloseTo(76 * IN, 9);
    expect(of(m, "rough-sill")).toHaveLength(0);
    const cripples = of(m, "cripple");
    expect(cripples.length).toBeGreaterThan(0);
    for (const c of cripples) expect(c.y).toBeCloseTo(82 * IN + W, 9); // they stand on the header
    expect(of(m, "top-plate").every((p) => near(p.length, 120 * IN))).toBe(true);
  });

  it("blocking runs between full-height studs but not across an opening; fire blocking adds rows in a tall wall", () => {
    const { wall, opening } = setup(10 * 12 * IN);
    wall.framing.blocking = "mid-height";
    const door = opening(60 * IN, 32 * IN, 82 * IN, 0, "door");
    const blocks = of(framingLayout(wall, [door]), "blocking");
    expect(blocks.length).toBeGreaterThan(3);
    for (const b of blocks) expect(b.x + b.length <= 44 * IN - W + 1e-9 || b.x >= 76 * IN + W - 1e-9).toBe(true);
    const ys = new Set(blocks.map((b) => b.y.toFixed(6)));
    expect(ys.size).toBe(1);
    wall.framing.blocking = "fire";
    wall.height = 22 * 12 * IN; // three cavities of at most 10 ft need two rows
    expect(new Set(of(framingLayout(wall, []), "blocking").map((b) => b.y.toFixed(6))).size).toBe(2);
    wall.framing.blocking = "none";
    expect(of(framingLayout(wall, []), "blocking")).toHaveLength(0);
  });

  it("a niche is framed with a flat header, and an opening against the wall's end keeps its framing inside the wall", () => {
    const { wall, opening } = setup();
    const niche = opening(48 * IN, 14 * IN, 24 * IN, 48 * IN, "niche");
    const [header] = of(framingLayout(wall, [niche]), "header");
    expect(header.width).toBeCloseTo(W, 9);
    const atEnd = opening(94 * IN, 3 * IN, 24 * IN, 40 * IN, "window");
    for (const m of framingLayout(wall, [atEnd])) { expect(m.x).toBeGreaterThanOrEqual(-1e-9); expect(m.x + (m.vertical ? m.width : m.length)).toBeLessThanOrEqual(96 * IN + 1e-9); }
  });
});

describe("framing meshes", () => {
  it("one mesh per member, on the framing layer, hidden, named for the wall; each member is a part of the wall", () => {
    const { wall, opening } = setup();
    const win = opening(48 * IN, 24 * IN, 36 * IN, 36 * IN, "window");
    const group = buildWallFraming(wall, [win]);
    expect(group.name).toBe(`${wall.id}-framing`);
    expect(group.visible).toBe(false);
    expect(group.userData.layer).toBe("framing");
    const layout = framingLayout(wall, [win]);
    expect(group.children).toHaveLength(layout.length);
    const names = group.children.map((c) => c.name);
    for (const role of ["bottom-plate", "top-plate", "stud", "king-stud", "jack-stud", "header", "rough-sill", "cripple"]) expect(names).toContain(`${role}-1`);
    expect(new Set(names).size).toBe(names.length);
    // member n of the layout is the mesh with part "framing:n", and it is that member's box in wall-local coordinates
    group.children.forEach((child, n) => {
      const m = layout[n], mesh = child as THREE.Mesh;
      expect(mesh.userData.part).toBe(`framing:${n}`);
      expect(mesh.userData.part).toBe(framingPart(n));
      expect(mesh.userData.role).toBe(m.role);
      expect(mesh.userData.layer).toBe("framing");
      mesh.geometry.computeBoundingBox();
      const b = mesh.geometry.boundingBox!;
      expect(b.min.x).toBeCloseTo(m.x, 6); expect(b.min.y).toBeCloseTo(m.y, 6);
      expect(b.max.x - b.min.x).toBeCloseTo(m.vertical ? m.width : m.length, 6);
      expect(b.max.y - b.min.y).toBeCloseTo(m.vertical ? m.length : m.width, 6);
      expect(b.max.z - b.min.z).toBeCloseTo(m.depth, 6);
    });
  });

  it("the studs sit in the core layer, which is off center in an exterior wall", () => {
    const { wall } = setup(3, "exterior");
    expect(coreOffset(setup().wall)).toBeCloseTo(0, 9);
    // siding 3/4 + sheathing 1/2 outside, 1/2 gypsum inside: the core is 3/8 in toward the interior
    const sign = wall.exteriorSide === "left" ? 1 : -1; // interior side in wall-local Z
    expect(coreOffset(wall)).toBeCloseTo(sign * 0.375 * IN, 9);
  });
});
