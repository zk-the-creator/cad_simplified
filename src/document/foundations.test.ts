import { describe, expect, it } from "vitest";
import { addStoryAtBottom, addWall, createDocument, getElement, parseDocument, removeElement, serializeDocument, setStoryWallHeight } from "./document";
import {
  ACCESS_TYPES, DEFAULT_FOUNDATION_ASSEMBLY, FOUNDATION_ASSEMBLIES, FOUNDATION_TYPE_ORDER, FOUNDATION_TYPES, MIN_FOUNDATION_AREA,
  accessPlan, accessRect, accessTypesFor, ventPositions, addInteriorFooting, addPier, applyFoundationAssembly, closedWallLoop, coreFaces, edgeName, footprintArea, footprintBounds,
  footprintEdges, footprintPerimeter, footprintProblem, foundationFromWalls, foundationLevels, foundationTypeByNumber, foundationTypeText,
  insertCorner, isCounterClockwise, moveFootprintCorner, newAccess, newFoundation, partLabel, pavementTopAt, placeWallsAlongPerimeter,
  relayoutPiers, removeCorner, removeSupport, setAccessType, setEdgeName, setFoundationTop, setSlabThickness, setVerticalOffset, supportOffsets,
  addBeam, beamEdge, CRAWLSPACE_JOIST_SPAN, minTopAboveGrade, padPier, pierLevels, setCrawlGround, setFoundationType, setSlabTop,
} from "./foundations";
import { jointsOf, moveElement, moveElements, moveJoint } from "./move";
import { accessCandidateProblem, documentProblems, newErrors, rejectionMessage, setLengthFormatter } from "./rules";
import { wallAxis } from "./assemblies";
import { newOpening } from "./openings";
import type { BuildingDocument, FoundationType, PlanPoint, WallElement } from "./types";

const IN = 0.0254, FT = 0.3048;
const ft = (x: number, z: number): PlanPoint => ({ x: x * FT, z: z * FT });
/** A 40 x 30 ft rectangle drawn clockwise seen from above (east, then south...), as a user might. */
const RECT = [ft(0, 0), ft(40, 0), ft(40, 30), ft(0, 30)];
/** An L-shaped house: 40 x 30 ft with a 16 x 12 ft notch out of its north-east corner - one concave corner. */
const L_SHAPE = [ft(0, 0), ft(24, 0), ft(24, 12), ft(40, 12), ft(40, 30), ft(0, 30)];
const errors = (doc: BuildingDocument) => documentProblems(doc).filter((p) => p.severity === "error");
const near = (a: number, b: number) => expect(a).toBeCloseTo(b, 6);
const tidy = (v: number) => Number(v.toFixed(6)) + 0;

function setup(type: FoundationType = "slab-thickened-edge", points = RECT) {
  const doc = createDocument();
  const f = newFoundation(doc, "story-1", type, points);
  return { doc, f };
}

describe("foundation types and presets", () => {
  it("six types numbered 1 to 6, cycling; each has presets and a default", () => {
    expect(FOUNDATION_TYPE_ORDER.map((t) => FOUNDATION_TYPES[t].number)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(foundationTypeText("slab-thickened-edge")).toBe("1 - Slab-on-grade | Thickened Edge");
    expect(foundationTypeByNumber(7)).toBe("slab-thickened-edge");
    expect(foundationTypeByNumber(0)).toBe("pier-and-beam");
    for (const type of FOUNDATION_TYPE_ORDER) {
      expect(FOUNDATION_ASSEMBLIES[DEFAULT_FOUNDATION_ASSEMBLY[type]].type).toBe(type);
      expect(Object.values(FOUNDATION_ASSEMBLIES).filter((a) => a.type === type).length).toBeGreaterThanOrEqual(3);
    }
  });

  it("every preset builds without an error on a 40 x 30 ft footprint (the presets meet the rules)", () => {
    for (const [id, def] of Object.entries(FOUNDATION_ASSEMBLIES)) {
      const { doc, f } = setup(def.type);
      applyFoundationAssembly(f, id);
      expect({ id, errors: errors(doc).map((p) => p.message) }).toEqual({ id, errors: [] });
      expect({ id, warnings: documentProblems(doc).map((p) => p.code) }).toEqual({ id, warnings: [] });
    }
  });

  it("choosing a preset changes the type and every size, and keeps the top and the grade", () => {
    const { f } = setup();
    const grade = f.elevation.grade;
    applyFoundationAssembly(f, "bs-9ft-10-24x12");
    expect(f.foundationType).toBe("basement");
    expect(f.wall).toEqual({ thickness: 10 * IN, material: "poured-concrete", topElevation: 0, bottomElevation: expect.any(Number) });
    near(f.wall.bottomElevation, -9 * FT);
    expect(f.footing).toEqual({ width: 24 * IN, thickness: 12 * IN });
    near(f.basement.floorElevation, -9 * FT + 4 * IN); // the slab rests on the footings
    near(f.slab.topElevation, f.basement.floorElevation);
    expect(f.elevation).toEqual({ verticalOffset: 0, grade });
  });
});

describe("footprints", () => {
  it("a rectangle: stored counter-clockwise, stable edge ids, names by facing, area, perimeter, bounds", () => {
    const { f } = setup();
    expect(isCounterClockwise(f.footprint)).toBe(true);
    expect(f.footprint.map((c) => c.edgeId)).toEqual(["edge-1", "edge-2", "edge-3", "edge-4"]);
    expect(footprintEdges(f).map((e) => e.name)).toEqual(["West slab edge", "South slab edge", "East slab edge", "North slab edge"]);
    near(footprintArea(f), 1200 * FT * FT);
    near(footprintPerimeter(f), 140 * FT);
    expect(footprintBounds(f)).toMatchObject({ width: 40 * FT, depth: 30 * FT });
    for (const e of footprintEdges(f)) { // outward normals point away from the middle
      const c = footprintBounds(f).center;
      expect((e.mid.x - c.x) * e.outward.x + (e.mid.z - c.z) * e.outward.z).toBeGreaterThan(0);
    }
    expect(f.name).toBe("Foundation 1");
    setEdgeName(f, "edge-3", "Garage side");
    expect(edgeName(f, "edge-3")).toBe("Garage side");
    setEdgeName(f, "edge-3", "");
    expect(edgeName(f, "edge-3")).toBe("East slab edge");
  });

  it("an L-shape with a concave corner; edges facing the same way are numbered", () => {
    const { f } = setup("basement", L_SHAPE);
    expect(f.footprint).toHaveLength(6);
    near(footprintArea(f), (40 * 30 - 16 * 12) * FT * FT);
    const names = footprintEdges(f).map((e) => e.name);
    expect(names.filter((n) => n.startsWith("North"))).toEqual(["North foundation wall 1", "North foundation wall 2"]);
    expect(names.filter((n) => n.startsWith("East"))).toEqual(["East foundation wall 1", "East foundation wall 2"]);
  });

  it("footprintProblem: closed, no repeated corner, edges of 1 ft or more, not crossing or touching itself, the least area", () => {
    expect(footprintProblem([ft(0, 0), ft(10, 0)], "basement")).toMatch(/at least 3 corners/);
    expect(footprintProblem([...RECT, ft(0, 0)], "basement")).toBeNull(); // the closing click on the first corner
    expect(footprintProblem([ft(0, 0), ft(40, 0), ft(40, 0), ft(0, 30)], "basement")).toMatch(/same point/);
    setLengthFormatter((m) => `${Math.round(m / IN)} in`);
    expect(footprintProblem([ft(0, 0), ft(20, 0), ft(20, 0.5), ft(20.5, 0.5), ft(20.5, 20), ft(0, 20)], "basement")).toBe("Edge 2 of the footprint is only 6 in long: every edge must be at least 12 in.");
    expect(footprintProblem([ft(0, 0), ft(20, 20), ft(20, 0), ft(0, 20)], "basement")).toMatch(/crosses itself \(edges 1 and 3\)/); // a bow tie
    expect(footprintProblem([ft(0, 0), ft(20, 0), ft(20, 20), ft(10, 0.0), ft(0, 20)], "basement")).toMatch(/crosses itself/); // a corner touching an edge
    expect(footprintProblem([ft(0, 0), ft(20, 0), ft(10, 0), ft(10, 10)], "pavement")).toMatch(/crosses itself/); // folding back on itself
    expect(footprintProblem([ft(0, 0), ft(8, 0), ft(8, 8), ft(0, 8)], "basement")).toBe("A Basement footprint needs at least 100 sq ft; this one is 64 sq ft.");
    expect(footprintProblem([ft(0, 0), ft(8, 0), ft(8, 8), ft(0, 8)], "pavement")).toBeNull(); // 16 sq ft is enough for pavement
    expect(footprintProblem([ft(0, 0), ft(3, 0), ft(3, 3), ft(0, 3)], "pier-and-beam")).toMatch(/needs at least 16 sq ft/);
    setLengthFormatter((m) => `${Number(m.toFixed(3))} m`);
    expect(MIN_FOUNDATION_AREA.crawlspace).toBeCloseTo(100 * FT * FT, 9);
    expect(() => newFoundation(createDocument(), "story-1", "basement", [ft(0, 0), ft(8, 0), ft(8, 8)])).toThrow(/needs at least/);
  });

  it("the editor's guard refuses a corner move that makes the footprint cross itself or turn inside out", () => {
    const { doc, f } = setup("slab-thickened-edge", [ft(0, 0), ft(30, 0), ft(15, -20)]);
    const before = structuredClone(doc);
    moveFootprintCorner(doc, f, 2, ft(15, 20)); // across the opposite edge: clockwise now
    expect(rejectionMessage(newErrors(before, doc))).toMatch(/inside out/);
  });

  it("a new foundation takes the grade of the foundations already on its story; grade stays when stories move", () => {
    const { doc, f } = setup();
    near(f.elevation.grade, -6 * IN);
    f.elevation.grade = -0.5;
    const garage = newFoundation(doc, "story-1", "pavement", [ft(50, 0), ft(70, 0), ft(70, 20), ft(50, 20)]);
    expect(garage.elevation.grade).toBe(-0.5);
    expect(garage.elevation.verticalOffset).toBe(-0.5); // pavement lies at grade
    expect(garage.name).toBe("Foundation 2");
    addStoryAtBottom(doc); // Story 0 under Story 1
    setStoryWallHeight(doc, "story-1", 3);
    expect(f.elevation.grade).toBe(-0.5); // the ground belongs to the site, not to a story
  });
});

describe("elevations", () => {
  it("foundationLevels: absolute elevations per type, from the story's base", () => {
    const { doc, f } = setup();
    doc.stories[0].baseElevation = 1; // as if the story stood 1 m up
    let L = foundationLevels(doc, f);
    expect(L).toMatchObject({ storyBase: 1, top: 1, slabTop: 1, wallTop: null, crawlGround: null, beamTop: null });
    near(L.slabBottom!, 1 - 4 * IN);
    near(L.edgeBottom!, 1 - 18 * IN);
    near(L.bottom, 1 - 18 * IN);
    applyFoundationAssembly(f, "cs-8cmu-24");
    L = foundationLevels(doc, f);
    expect(L.slabTop).toBeNull();
    near(L.wallTop!, 1); near(L.wallBottom!, 1 - 32 * IN); near(L.footingBottom!, 1 - 40 * IN); near(L.crawlGround!, 1 - 24 * IN);
    applyFoundationAssembly(f, "pb-12round-8ft");
    L = foundationLevels(doc, f);
    near(L.beamBottom!, 1 - 9.25 * IN); near(L.pierBottom!, 1 - 9.25 * IN - 24 * IN); near(L.padBottom!, 1 - 9.25 * IN - 34 * IN);
  });

  it("a slab's thickness changes its underside; its top (door thresholds, the floor) stays", () => {
    const { doc, f } = setup();
    const top = foundationLevels(doc, f).slabTop;
    setSlabThickness(f, 6 * IN);
    expect(foundationLevels(doc, f).slabTop).toBe(top);
    near(foundationLevels(doc, f).slabBottom!, top! - 6 * IN);
    expect(f.thickenedEdge.depth).toBe(18 * IN); // total depth from the top: unchanged
  });

  it("the top and the vertical offset: walls get taller, or the whole foundation moves", () => {
    const { f } = setup("crawlspace");
    const bottom = f.wall.bottomElevation, ground = f.crawlspace.groundElevation;
    setFoundationTop(f, 0.1);
    expect([f.elevation.verticalOffset, f.wall.topElevation, f.wall.bottomElevation, f.crawlspace.groundElevation]).toEqual([0.1, 0.1, bottom, ground]);
    setVerticalOffset(f, 0);
    expect(f.wall.topElevation).toBe(0);
    near(f.wall.bottomElevation, bottom - 0.1);
    near(f.crawlspace.groundElevation, ground - 0.1);
    const slab = setup("slab-thickened-edge").f;
    setFoundationTop(slab, -0.05);
    expect(slab.slab.topElevation).toBe(-0.05);
  });

  it("pavement falls away from its first edge by its slope", () => {
    const { doc, f } = setup("pavement", [ft(0, 0), ft(0, 20), ft(12, 20), ft(12, 0)]); // edge 1 runs down the west side
    const high = pavementTopAt(doc, f, ft(0, 10));
    near(pavementTopAt(doc, f, ft(12, 10)), high - 0.02 * 12 * FT);
    near(foundationLevels(doc, f).slabTop!, high);
  });
});

describe("walls on a foundation", () => {
  it("Place walls along perimeter: exterior walls with their outer core faces on the edges; a siding change keeps it", () => {
    const { doc, f } = setup("basement", L_SHAPE);
    const walls = placeWallsAlongPerimeter(doc, f);
    expect(walls).toHaveLength(6);
    expect(placeWallsAlongPerimeter(doc, f)).toEqual([]); // every edge carries a wall now
    const edges = footprintEdges(f);
    walls.forEach((w, i) => {
      expect(w).toMatchObject({ wallType: "exterior", alignment: "core-exterior", exteriorSide: "right", support: { foundationId: f.id, edgeId: edges[i].id } });
      expect(w.start).toEqual(edges[i].start);
    });
    for (const s of supportOffsets(doc)) expect(Math.abs(s.offset)).toBeLessThan(1e-9);
    expect(documentProblems(doc).filter((p) => p.code.startsWith("support"))).toEqual([]);
    walls[0].faces.exterior.cladding = "brick-veneer"; // a finish change: the core stays on the edge
    expect(supportOffsets(doc).find((s) => s.wallId === walls[0].id)!.offset).toBeCloseTo(0, 9);
    walls[0].alignment = "centerline"; // now the wall's body straddles the edge
    const s = supportOffsets(doc).find((o) => o.wallId === walls[0].id)!;
    expect(s.overhang).toBe(true);
    expect(s.offset).toBeGreaterThan(2 * IN);
    expect(documentProblems(doc).find((p) => p.code === "support-overhang")).toMatchObject({ elementId: walls[0].id, severity: "warning", relatedIds: [f.id] });
    expect(s.message).toMatch(/^Wall 1 extends .* beyond its support \(West foundation wall of Foundation 1\)\.$/);
  });

  it("an exterior wall over no foundation has no support; one right over an edge is measured against it", () => {
    const { doc } = setup();
    const far = addWall(doc, { storyId: "story-1", start: ft(60, 0), end: ft(80, 0), wallType: "exterior" });
    const over = addWall(doc, { storyId: "story-1", start: ft(0, 30), end: ft(40, 30), wallType: "exterior" }); // centerline on the south edge
    const offsets = supportOffsets(doc);
    expect(offsets.find((s) => s.wallId === far.id)).toMatchObject({ foundationId: null, message: "Wall 1 has no foundation under it." });
    expect(offsets.find((s) => s.wallId === over.id)).toMatchObject({ foundationId: "foundation-1", edgeId: "edge-2", supported: false, overhang: true });
  });

  it("moving a corner or the whole foundation carries the walls on it; several selected move once", () => {
    const { doc, f } = setup("slab-stem-wall");
    const walls = placeWallsAlongPerimeter(doc, f);
    const corner = f.footprint[2]; // the south-east corner (40, 30) ft
    moveJoint(f, "2", 2 * FT, 0, undefined, doc);
    expect({ x: corner.x, z: corner.z }).toEqual({ x: 42 * FT, z: 30 * FT });
    expect(walls[1].end).toEqual({ x: 42 * FT, z: 30 * FT }); // the south wall's end
    expect(walls[2].start).toEqual({ x: 42 * FT, z: 30 * FT }); // the east wall's start
    expect(walls[0].start).toEqual({ x: 0, z: 0 }); // the others stay
    moveElement(f, 1, 0, doc);
    expect(walls[0].start).toEqual({ x: 1, z: 0 });
    moveElements(doc, [f, walls[0]], 1, 0);
    expect(walls[0].start).toEqual({ x: 2, z: 0 });
    expect(walls[1].start).toEqual({ x: 2, z: 30 * FT });
    expect(jointsOf(f).map((j) => j.label)).toEqual(["Corner 1", "Corner 2", "Corner 3", "Corner 4"]);
  });

  it("Create foundation from walls: the footprint is the loop's outer core faces (angled corners too); the walls do not move", () => {
    const doc = createDocument();
    // A house with a 45-degree corner, drawn clockwise as centerlines, and a partition inside (a room loop).
    const pts = [ft(0, 0), ft(30, 0), ft(40, 10), ft(40, 30), ft(0, 30)];
    const walls = pts.map((p, i) => addWall(doc, { storyId: "story-1", start: p, end: pts[(i + 1) % pts.length], wallType: "exterior" }));
    addWall(doc, { storyId: "story-1", start: ft(0, 0), end: ft(40, 30) }); // a diagonal partition joining two corners: two room loops inside
    addWall(doc, { storyId: "story-1", start: ft(10, 10), end: ft(10, 20) }); // a free-standing one
    const window = newOpening(doc, walls[3].id, { distanceAlongWall: 20 * FT, width: 1, height: 1.2, sillHeight: 0.9 });
    const axes = walls.map((w) => wallAxis(w));
    const windowAt = () => { const a = wallAxis(walls[3]); const d = { x: a.end.x - a.start.x, z: a.end.z - a.start.z }, l = Math.hypot(d.x, d.z); return { x: a.start.x + (d.x / l) * window.distanceAlongWall, z: a.start.z + (d.z / l) * window.distanceAlongWall }; };
    const windowBefore = windowAt();
    const loop = closedWallLoop(doc, "story-1", ft(20, 15))!;
    expect(new Set(loop.map((w) => w.id))).toEqual(new Set(walls.map((w) => w.id)));
    expect(closedWallLoop(doc, "story-1", ft(100, 100))).toBeNull();
    const made = foundationFromWalls(doc, loop, "crawlspace");
    if (!made.ok) throw new Error(made.reason);
    const f = made.foundation;
    expect(f.footprint).toHaveLength(5);
    const face = coreFaces(walls[0]).exterior; // the north wall's outer core face is the north edge
    const north = footprintEdges(f).find((e) => e.name === "North foundation wall")!;
    near(north.start.z, face.start.z);
    near(north.end.z, face.start.z);
    walls.forEach((w, i) => {
      expect(w.support?.foundationId).toBe(f.id);
      const a = wallAxis(w), b = axes[i];
      const d = { x: b.end.x - b.start.x, z: b.end.z - b.start.z }, l = Math.hypot(d.x, d.z);
      expect(Math.abs(((a.start.x - b.start.x) * -d.z + (a.start.z - b.start.z) * d.x) / l)).toBeLessThan(1e-6); // the body's line did not move
    });
    const windowAfter = windowAt();
    near(windowAfter.x, windowBefore.x); near(windowAfter.z, windowBefore.z); // the window kept its place
    for (const s of supportOffsets(doc)) expect(Math.abs(s.offset)).toBeLessThan(1e-6);
    // the angled corner: the footprint has an edge parallel to the 45-degree wall
    expect(footprintEdges(f).some((e) => Math.abs(Math.abs(e.dir.x) - Math.SQRT1_2) < 1e-6)).toBe(true);
  });

  it("a loop too small for its type is refused with the reason", () => {
    const doc = createDocument();
    const pts = [ft(0, 0), ft(6, 0), ft(6, 6), ft(0, 6)];
    pts.forEach((p, i) => addWall(doc, { storyId: "story-1", start: p, end: pts[(i + 1) % 4], wallType: "exterior" }));
    const result = foundationFromWalls(doc, closedWallLoop(doc, "story-1")!, "basement");
    expect(result).toMatchObject({ ok: false, reason: expect.stringMatching(/needs at least/) });
  });

  it("removing a foundation takes its accesses along and leaves its walls standing, unsupported", () => {
    const { doc, f } = setup("basement");
    const walls = placeWallsAlongPerimeter(doc, f);
    const a = newAccess(doc, f.id, { edgeId: "edge-2" }, { distanceAlongEdge: 3, width: 0.9, height: 0.5, sillHeight: 1.6 });
    expect(removeElement(doc, f.id).sort()).toEqual([a.id, f.id].sort());
    expect(walls.every((w) => getElement(doc, w.id) && w.support === null)).toBe(true);
  });
});

describe("access and penetrations", () => {
  it("a cut starts unlisted; its type gives it its options; a door or window cannot go through the slab", () => {
    const { doc, f } = setup("basement");
    const a = newAccess(doc, f.id, { edgeId: "edge-2" }, { distanceAlongEdge: 3, width: 0.9, height: 0.5, sillHeight: 1.6 });
    expect(a).toMatchObject({ name: "Access 1", type: "unlisted", point: null });
    expect(accessRect(doc, a)).toEqual({ left: 2.55, right: 3.45, bottom: 1.6, top: 2.1 });
    expect(setAccessType(doc, a, "basement-window")).toBeNull();
    expect(a.name).toBe("Basement Window 1");
    expect(a.basementWindow).toMatchObject({ preset: "hopper", frame: "vinyl", well: "galvanized-steel" }); // its bottom is below grade
    const plan = accessPlan(doc, a)!;
    expect(plan.edgeId).toBe("edge-2");
    near(plan.center.z, 30 * FT); near(plan.center.x, 3);
    const sleeve = newAccess(doc, f.id, { slab: true }, { point: ft(20, 15), width: 4 * IN });
    expect(setAccessType(doc, sleeve, "basement-door")).toMatch(/only be cut into a foundation wall/);
    expect(sleeve.type).toBe("unlisted");
    expect(setAccessType(doc, sleeve, "utility-sleeve")).toBeNull();
    expect(sleeve.utilitySleeve).toEqual({ purpose: "water", material: "pvc", diameter: 4 * IN });
    const door = newAccess(doc, f.id, { edgeId: "edge-3" }, { distanceAlongEdge: 3, width: 0.95, height: 1.9, sillHeight: 0.5 });
    setAccessType(doc, door, "basement-door");
    near(door.sillHeight, 4 * IN); // on the basement floor (the slab rests on the footings)
    near(door.sillHeight + door.height, 2.4); // its top stayed
    expect(door.basementDoor).toEqual({ style: "areaway-stair", material: "steel" });
    expect(errors(doc)).toEqual([]);
    expect(Object.keys(ACCESS_TYPES)).toHaveLength(5);
  });

  it("the types an access can take depend on its host and its foundation; a type left behind by a type change is flagged", () => {
    const { doc, f } = setup("basement");
    expect(accessTypesFor(f, { edgeId: "edge-1" })).toEqual(["unlisted", "basement-window", "basement-door", "utility-sleeve"]);
    expect(accessTypesFor(f, { slab: true })).toEqual(["unlisted", "utility-sleeve"]);
    const win = newAccess(doc, f.id, { edgeId: "edge-2" }, { distanceAlongEdge: 3, width: 0.9, height: 0.4, sillHeight: 0.2 });
    setAccessType(doc, win, "basement-window");
    const before = structuredClone(doc);
    applyFoundationAssembly(f, "cs-8-24"); // (had the window not fit the shorter walls, the change would be refused) // now a crawlspace: the window is flagged, the change is not refused
    expect(newErrors(before, doc)).toEqual([]);
    expect(documentProblems(doc).find((p) => p.elementId === win.id)).toMatchObject({ severity: "warning", code: "access-kind" });
    expect(setAccessType(doc, win, "basement-door")).toMatch(/has no basement/);
  });

  it("crawlspace vents: evenly spaced along every edge, not where an access is", () => {
    const { doc, f } = setup("crawlspace");
    const vents = ventPositions(doc, f);
    const south = vents.filter((v) => v.edgeId === "edge-2");
    expect(south).toHaveLength(7); // 40 ft at no more than 6 ft apart
    expect(south[0].distance).toBeLessThanOrEqual(3 * FT + 1e-9);
    const a = newAccess(doc, f.id, { edgeId: "edge-2" }, { distanceAlongEdge: south[3].distance, width: 2 * FT, height: 18 * IN, sillHeight: 8 * IN });
    setAccessType(doc, a, "crawlspace-access");
    expect(ventPositions(doc, f).filter((v) => v.edgeId === "edge-2").map((v) => v.n)).toEqual([0, 1, 2, 4, 5, 6]);
    f.crawlspace.vents.enabled = false;
    expect(ventPositions(doc, f)).toEqual([]);
  });

  it("a slab-only foundation takes only sleeves through its slab", () => {
    const { doc, f } = setup("slab-thickened-edge");
    expect(accessCandidateProblem(doc, f, { edgeId: "edge-1" }, { distanceAlongEdge: 2, width: 0.5, height: 0.3, sillHeight: 0 })).toMatch(/no foundation walls/);
    expect(accessCandidateProblem(doc, f, { slab: true }, { point: ft(20, 15), width: 4 * IN })).toBeNull();
    expect(accessCandidateProblem(doc, f, { slab: true }, { point: ft(50, 15), width: 4 * IN })).toMatch(/must go through the slab/);
  });

  it("an access must fit its edge (clear of the corners) and its wall, and not overlap another", () => {
    const { doc, f } = setup("basement");
    const rect = (d: number, sill = 4 * FT) => ({ distanceAlongEdge: d, width: 3 * FT, height: 2 * FT, sillHeight: sill });
    expect(accessCandidateProblem(doc, f, { edgeId: "edge-2" }, rect(1 * FT))).toMatch(/keep .* clear of the corner at the edge's start/);
    expect(accessCandidateProblem(doc, f, { edgeId: "edge-2" }, rect(39 * FT))).toMatch(/corner at the edge's end/);
    expect(accessCandidateProblem(doc, f, { edgeId: "edge-2" }, rect(10 * FT, 7 * FT))).toMatch(/above the top of the wall/);
    newAccess(doc, f.id, { edgeId: "edge-2" }, rect(10 * FT));
    expect(accessCandidateProblem(doc, f, { edgeId: "edge-2" }, rect(12 * FT))).toMatch(/Access 2 and Access 1 overlap in South foundation wall/);
    expect(accessCandidateProblem(doc, f, { edgeId: "edge-2" }, rect(14 * FT))).toBeNull();
  });

  it("an edge made too short for its window is refused, naming the window (so the editor highlights it)", () => {
    const { doc, f } = setup("basement");
    const win = newAccess(doc, f.id, { edgeId: "edge-2" }, { distanceAlongEdge: 30 * FT, width: 3 * FT, height: 2 * FT, sillHeight: 5 * FT });
    setAccessType(doc, win, "basement-window");
    const before = structuredClone(doc);
    moveFootprintCorner(doc, f, 2, ft(25, 30)); // the south edge shrinks from 40 ft to 25 ft
    const refused = newErrors(before, doc);
    expect(refused[0]).toMatchObject({ elementId: win.id, code: "access-end", severity: "error" });
    expect(rejectionMessage(refused)).toMatch(/^Basement Window 1 does not fit in South foundation wall/);
  });

  it("splitting and merging edges keeps accesses on the right edge at the right place", () => {
    const { doc, f } = setup("basement");
    const a = newAccess(doc, f.id, { edgeId: "edge-2" }, { distanceAlongEdge: 30 * FT, width: 3 * FT, height: 2 * FT, sillHeight: 5 * FT });
    const index = insertCorner(doc, f, "edge-2", ft(20, 30));
    expect(index).toBe(2);
    expect(f.footprint.map((c) => c.edgeId)).toEqual(["edge-1", "edge-2", "edge-5", "edge-3", "edge-4"]);
    expect(a.host).toEqual({ edgeId: "edge-5" });
    near(a.distanceAlongEdge, 10 * FT);
    expect(removeCorner(doc, f, 2)).toBe(true);
    expect(f.footprint.map((c) => c.edgeId)).toEqual(["edge-1", "edge-2", "edge-3", "edge-4"]);
    expect(a.host).toEqual({ edgeId: "edge-2" });
    near(a.distanceAlongEdge, 30 * FT);
    expect(removeCorner(doc, f, 0) && removeCorner(doc, f, 0)).toBe(false); // a footprint keeps 3 corners
  });
});

describe("supports, piers and beams", () => {
  it("pier and beam: piers at the corners and no more than 8 ft apart along the beams; overrides survive a relayout", () => {
    const { doc, f } = setup("pier-and-beam");
    const piers = f.piers.positions;
    expect(piers.length).toBeGreaterThan(8);
    const inset = f.piers.beamWidth / 2; // the corner pier is centered under the perimeter beams, whose outer faces are on the edges
    expect(piers.some((p) => Math.abs(p.point.x - inset) < 1e-6 && Math.abs(p.point.z - inset) < 1e-6)).toBe(true);
    for (const b of f.piers.beams) {
      const along = piers.filter((p) => distanceOnSegment(p.point, b.from, b.to) < 1e-6).map((p) => Math.hypot(p.point.x - b.from.x, p.point.z - b.from.z)).sort((x, y) => x - y);
      for (let i = 1; i < along.length; i++) expect(along[i] - along[i - 1]).toBeLessThanOrEqual(8 * FT + 1e-6);
    }
    piers[0].height = 30 * IN;
    const id = piers[0].id;
    relayoutPiers(f);
    expect(f.piers.positions.find((p) => p.id === id)?.height).toBe(30 * IN);
    expect(errors(doc)).toEqual([]);
    const extra = addPier(f, ft(60, 60));
    expect(documentProblems(doc).find((p) => p.code === `foundation-support-outside:${extra.id}`)?.message).toBe(`Pier ${/\d+$/.exec(extra.id)![0]} of Foundation 1 is outside the footprint.`);
    expect(removeSupport(f, extra.id)).toBe(true);
  });

  it("interior footings must meet the footing minimums", () => {
    const { doc, f } = setup("crawlspace");
    const path = addInteriorFooting(f, ft(20, 2), ft(20, 28));
    expect(path).toMatchObject({ id: "path-1", width: 16 * IN, thickness: 8 * IN });
    path.thickness = 4 * IN;
    expect(errors(doc).map((p) => p.code)).toEqual(["foundation-support-size:path-1"]);
  });

  it("the code minimums are errors; advice is a warning", () => {
    const { doc, f } = setup("crawlspace");
    f.footing.width = 10 * IN;
    f.crawlspace.groundElevation = -12 * IN;
    expect(errors(doc).map((p) => p.code).sort()).toEqual(["foundation-crawl-clearance", "foundation-footing-width"]);
    const { doc: d2, f: b } = setup("basement");
    b.elevation.grade = b.basement.floorElevation - 1;
    expect(documentProblems(d2).map((p) => p.code)).toContain("foundation-basement-grade");
  });
});

describe("a shared grade: every type's default fits the ground it is drawn on", () => {
  const beside = (points: PlanPoint[]) => points.map((p) => ({ x: p.x + 60 * FT, z: p.z }));
  const ownProblems = (doc: BuildingDocument, id: string) => documentProblems(doc).filter((p) => p.elementId === id || p.relatedIds?.includes(id)).map((p) => p.message);

  it("drawn after any other type, a foundation takes that grade and is valid as drawn (no error, no warning)", () => {
    for (const first of FOUNDATION_TYPE_ORDER) for (const second of FOUNDATION_TYPE_ORDER) {
      const { doc, f: a } = setup(first);
      const b = newFoundation(doc, "story-1", second, beside(RECT));
      expect({ first, second, problems: ownProblems(doc, b.id) }).toEqual({ first, second, problems: [] });
      expect(b.elevation.verticalOffset).toBe(second === "pavement" ? tidy(b.elevation.grade) : 0); // the floor stays where the story is
      const need = minTopAboveGrade(b);
      // the grade is shared - lowered only where the type cannot stand on it at all
      if (need === null || a.elevation.grade <= -need + 1e-9) near(b.elevation.grade, a.elevation.grade);
      else near(b.elevation.grade, -need);
    }
  });

  it("pier and beam after a slab: beams 12 in above the ground, the top at the floor, the pads below the frost depth", () => {
    const { doc, f: slab } = setup("slab-thickened-edge");
    near(slab.elevation.grade, -6 * IN);
    const pb = newFoundation(doc, "story-1", "pier-and-beam", beside(RECT));
    const lv = foundationLevels(doc, pb);
    near(lv.top, 0);
    near(lv.beamBottom! - lv.grade, 12 * IN);
    expect(lv.grade - lv.padBottom!).toBeGreaterThanOrEqual(12 * IN - 1e-9);
  });

  it("a stem wall after a pier and beam: its footing as deep below that grade as the preset means", () => {
    const { doc, f: pb } = setup("pier-and-beam");
    near(pb.elevation.grade, -24 * IN);
    const sw = newFoundation(doc, "story-1", "slab-stem-wall", beside(RECT));
    const lv = foundationLevels(doc, sw);
    near(lv.grade, -24 * IN);
    near(lv.grade - lv.footingBottom!, 20 * IN); // the preset: 24 in wall + 8 in footing, 12 in of it above grade
    near(lv.slabTop!, 0);
    near(lv.wallTop!, 0);
  });

  it("changing the type or the preset fits the new sizes to the grade too", () => {
    for (const from of FOUNDATION_TYPE_ORDER) for (const to of FOUNDATION_TYPE_ORDER) {
      const { doc, f } = setup(from);
      setFoundationType(f, to, doc);
      expect({ from, to, problems: ownProblems(doc, f.id) }).toEqual({ from, to, problems: [] });
    }
    for (const from of FOUNDATION_TYPE_ORDER) for (const [id] of Object.entries(FOUNDATION_ASSEMBLIES)) {
      const { doc, f } = setup(from);
      applyFoundationAssembly(f, id, doc);
      expect({ from, id, problems: ownProblems(doc, f.id) }).toEqual({ from, id, problems: [] });
    }
  });
});

describe("a stem wall's slab is the floor", () => {
  it("moving the slab top moves the foundation's top: the stem wall and the walls on it follow", () => {
    const { doc, f } = setup("slab-stem-wall");
    const walls = placeWallsAlongPerimeter(doc, f);
    const bottom = f.wall.bottomElevation;
    setSlabTop(f, 4 * IN, doc);
    expect(f.elevation.verticalOffset).toBeCloseTo(4 * IN, 9);
    expect(f.wall.topElevation).toBeCloseTo(4 * IN, 9);
    expect(f.slab.topElevation).toBeCloseTo(4 * IN, 9);
    expect(f.wall.bottomElevation).toBe(bottom); // the footing stays in the ground
    for (const w of walls) expect(w.baseOffset).toBeCloseTo(4 * IN, 9);
    const lv = foundationLevels(doc, f);
    expect(lv.slabTop).toBe(lv.wallTop);
    // the slab can never stand above (or below) its stem wall
    f.slab.topElevation = 1;
    setFoundationTop(f, 0, doc);
    expect(f.slab.topElevation).toBe(0);
    for (const w of walls) expect(w.baseOffset).toBeCloseTo(0, 9);
  });
});

describe("pier and beam: the perimeter beams carry the walls", () => {
  it("their outer faces are on the footprint edges, so walls along the perimeter sit on them (no offset)", () => {
    const { doc, f } = setup("pier-and-beam", L_SHAPE);
    const perimeter = f.piers.beams.filter((b) => beamEdge(f, b));
    expect(perimeter.length).toBe(f.footprint.length);
    for (const b of perimeter) {
      const e = beamEdge(f, b)!;
      const inside = (p: PlanPoint) => -((p.x - e.start.x) * e.outward.x + (p.z - e.start.z) * e.outward.z);
      near(inside(b.from), f.piers.beamWidth / 2);
      near(inside(b.to), f.piers.beamWidth / 2);
    }
    placeWallsAlongPerimeter(doc, f);
    for (const s of supportOffsets(doc)) {
      expect(s.supportAt).toBeCloseTo(0, 9);
      expect(s.offset).toBeCloseTo(0, 9);
      expect(s.message).toBeNull();
    }
    expect(documentProblems(doc).filter((p) => p.code.startsWith("support"))).toEqual([]);
  });

  it("supportOffsets measures against the beam that is really there", () => {
    const { doc, f } = setup("pier-and-beam");
    const walls = placeWallsAlongPerimeter(doc, f);
    f.piers.beamWidth = 5.5 * IN; // wider beams on the same centerlines: their outer faces now 1 in outside the edges
    const s = supportOffsets(doc).find((o) => o.wallId === walls[0].id)!;
    near(s.supportAt, 1 * IN);
    near(s.offset, -1 * IN);
    expect(s.overhang).toBe(false);
    // no beam along an edge: the wall on it has nothing under it
    const edgeId = walls[0].support!.edgeId;
    f.piers.beams = f.piers.beams.filter((b) => beamEdge(f, b)?.id !== edgeId);
    const none = supportOffsets(doc).find((o) => o.wallId === walls[0].id)!;
    expect(none.overhang).toBe(true);
    expect(none.message).toMatch(/has no beam under it/);
  });
});

describe("crawlspace interior supports", () => {
  it("a new crawlspace wider than a joist span gets a girder line along its long axis on piers; the girder bears on the walls", () => {
    const { doc, f } = setup("crawlspace"); // 40 x 30 ft
    expect(FOUNDATION_TYPES.crawlspace.has.piers).toBe(true);
    expect(f.piers.beams.length).toBe(1); // 30 ft across: one line, 15 ft spans
    const g = f.piers.beams[0];
    near(g.from.z, 15 * FT); near(g.to.z, 15 * FT);
    near(Math.min(g.from.x, g.to.x), f.wall.thickness); // from the inside face of one wall...
    near(Math.max(g.from.x, g.to.x), 40 * FT - f.wall.thickness); // ...to the other
    const xs = f.piers.positions.map((p) => p.point.x).sort((a, b) => a - b);
    expect(xs.length).toBe(4); // 38 2/3 ft: 5 spans under 8 ft, no piers at the ends
    for (const p of f.piers.positions) near(p.point.z, 15 * FT);
    const lv = foundationLevels(doc, f);
    near(lv.beamTop!, lv.wallTop!);
    const p = pierLevels(doc, f, f.piers.positions[0]);
    near(p.bottom, lv.crawlGround!); // the pad is buried just under the crawlspace floor
    expect(p.padWidth).toBeCloseTo(24 * IN, 9);
    expect(documentProblems(doc)).toEqual([]);
    // its piers follow the ground
    setCrawlGround(f, f.crawlspace.groundElevation - 6 * IN);
    near(pierLevels(doc, f, f.piers.positions[0]).bottom, foundationLevels(doc, f).crawlGround!);
    // the girder within 12 in of the ground: advice (treated wood)
    setCrawlGround(f, -18 * IN);
    expect(documentProblems(doc).map((q) => q.code)).toContain("foundation-beam-clearance");
  });

  it("no girder where the joists span it; piers and beams can be added; wide ones get more lines", () => {
    const { f } = setup("crawlspace", [ft(0, 0), ft(40, 0), ft(40, 12), ft(0, 12)]);
    expect(f.piers.beams).toEqual([]);
    expect(f.piers.positions).toEqual([]);
    addPier(f, ft(20, 6));
    addBeam(f, ft(1, 6), ft(39, 6));
    expect(f.piers.positions.length).toBe(1);
    expect(f.piers.beams.length).toBe(1);
    const { f: wide } = setup("crawlspace", [ft(0, 0), ft(40, 0), ft(40, 30), ft(0, 30)].map((p) => ({ x: p.x * 1.2, z: p.z * 1.2 })));
    expect(wide.piers.beams.length).toBe(2); // 36 ft across: two lines, 12 ft spans (16 ft at most)
    expect(CRAWLSPACE_JOIST_SPAN).toBeCloseTo(16 * FT, 9);
    const { f: narrow } = setup("crawlspace", [ft(0, 0), ft(40, 0), ft(40, 13), ft(0, 13)]);
    expect(narrow.piers.beams.length).toBe(1); // just wider than 12 ft: one line
  });
});

describe("parts", () => {
  it("part labels name the edge or the support", () => {
    const { f } = setup("crawlspace");
    expect(partLabel(f, "footing:edge-3")).toBe("Perimeter Footing - East foundation wall");
    expect(partLabel(f, "wall:edge-1")).toBe("Foundation Wall - West foundation wall");
    expect(partLabel(f, "pier:pier-4")).toBe("Pier 4");
    expect(partLabel(f, "section:1")).toBe("Pavement Section 2");
    expect(partLabel(f, "vent:edge-2:0")).toBe("Foundation Vent 1 - South foundation wall");
    expect(partLabel(f, "ground")).toBe("Crawlspace Floor");
    // the pad under a pier is its own part, named after the pier; an isolated pad is numbered
    const pier = f.piers.positions[0];
    expect(padPier(f, pier.id)).toBe(pier);
    expect(partLabel(f, "pad:" + pier.id)).toBe(`Footing Pad - Pier ${/\d+$/.exec(pier.id)![0]}`);
    expect(partLabel(f, "pad:pad-2")).toBe("Footing Pad 2");
    expect(padPier(f, "pad-2")).toBeUndefined();
  });
});

describe("saving and loading", () => {
  it("a document with foundations, accesses and supported walls saves and loads unchanged", () => {
    const { doc, f } = setup("basement", L_SHAPE);
    placeWallsAlongPerimeter(doc, f);
    const a = newAccess(doc, f.id, { edgeId: "edge-2" }, { distanceAlongEdge: 2, width: 0.9, height: 0.5, sillHeight: 1.6 });
    setAccessType(doc, a, "basement-window");
    const loaded = parseDocument(serializeDocument(doc));
    expect(loaded).toEqual({ ok: true, doc });
  });

  it("bad foundations and accesses are refused with reasons", () => {
    const { doc, f } = setup("basement");
    newAccess(doc, f.id, { edgeId: "edge-9" }, { distanceAlongEdge: 2, width: 0.9, height: 0.5, sillHeight: 1.6 });
    const raw = JSON.parse(serializeDocument(doc));
    raw.elements[0].footprint[1].edgeId = "edge-1";
    raw.elements[0].slab.finish = "glitter";
    const result = parseDocument(JSON.stringify(raw));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors).toEqual([
      'foundation "foundation-1": slab.finish must be one of steel-troweled, broom, polished, stained, exposed-aggregate, sealed',
      'foundation "foundation-1": footprint: edge id "edge-1" is used more than once',
      'access / penetration "access-1": host.edgeId names an edge its foundation does not have ("edge-9")',
    ]);
  });

  it("a version 4 file: its plain foundation slab becomes a thickened-edge foundation; walls get no support", () => {
    const doc = createDocument();
    const wall = addWall(doc, { storyId: "story-1", start: ft(0, 0), end: ft(10, 0) });
    const raw = JSON.parse(serializeDocument(doc));
    raw.version = 4;
    delete raw.elements[0].support;
    raw.elements.push({ id: "foundation-1", kind: "foundation", name: "Garage slab", storyId: "story-1", footprint: RECT, thickness: 0.15, materialId: "material-1" });
    const loaded = parseDocument(JSON.stringify(raw));
    if (!loaded.ok) throw new Error(loaded.errors.join("; "));
    const f = loaded.doc.elements.find((e) => e.id === "foundation-1")!;
    expect(f).toMatchObject({ kind: "foundation", name: "Garage slab", foundationType: "slab-thickened-edge", assemblyId: "te-4-12x18", slab: { thickness: 0.15, materialId: "material-1" } });
    if (f.kind === "foundation") expect(isCounterClockwise(f.footprint)).toBe(true);
    expect((loaded.doc.elements.find((e) => e.id === wall.id) as WallElement).support).toBeNull();
  });
});

function distanceOnSegment(p: PlanPoint, a: PlanPoint, b: PlanPoint): number {
  const dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / l2));
  return Math.hypot(p.x - a.x - t * dx, p.z - a.z - t * dz);
}
