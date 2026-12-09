import { describe, it, expect } from "vitest";
import {
  addElement, addMaterial, addStory, addStoryAtBottom, addStoryOnTop, addWall, childrenOf, createDocument, displayName, elementsInStory, elementsInSystem,
  locationOf, nextId, parseDocument, removeElement, removeStory, serializeDocument, setStoryWallHeight, storyOf,
} from "./document";
import { canMove, jointsOf, moveElement, moveJoint, moveJointTo, resizeAtJoint, setWallLength, setWallRotation, wallCenter, wallRotation } from "./move";
import { prismGeometry, wallJoints } from "../geometry/joints";
import { addFinishRegion, applyBearing, applyWallType, swapOrientation } from "./wallTypes";
import { faceOnSide } from "../geometry/appearance";
import { childKindsOf } from "./schema";
import { DOCUMENT_VERSION, type BuildingDocument, type OpeningElement, type RunElement, type TrimApplication } from "./types";
import { wallFrame } from "../geometry/wall";
import { doorFitsRough, newOpening, setOpeningType } from "./openings";
import { newTrim, TRIM_APPLICATIONS } from "./trim";
import { FIXTURE_TYPES, newFixture, syncHotWet } from "./fixtures";
import { hostWall, hostedOn } from "./host";
import { documentProblems, wallLocalToPlan } from "./rules";

/** A door-sized hole at the floor, 0.9 m x 2 m, centered `at` meters along the wall. */
const cutDoor = (doc: BuildingDocument, wallId: string, at = 1): OpeningElement => {
  const opening = newOpening(doc, wallId, { distanceAlongWall: at, width: 0.9, height: 2, sillHeight: 0 });
  setOpeningType(doc, opening, "door");
  return opening;
};
const cutWindow = (doc: BuildingDocument, wallId: string, at = 2): OpeningElement => {
  const opening = newOpening(doc, wallId, { distanceAlongWall: at, width: 1, height: 1, sillHeight: 0.9 });
  setOpeningType(doc, opening, "window");
  return opening;
};

describe("Building Document", () => {
  it("starts with Story 1 (ground floor) and a material", () => {
    const doc = createDocument();
    expect(doc.stories).toHaveLength(1);
    expect(doc.stories[0]).toMatchObject({ id: "story-1", level: 1, name: "Story 1", baseElevation: 0 });
    expect(doc.materials[0]).toMatchObject({ id: "material-1" });
    expect(doc.materials.map((m) => m.id)).toContain("lib-drywall"); // the built-in library
    expect(doc.units).toBe("m");
  });

  it("adds walls with the story's defaults and fresh ids", () => {
    const doc = createDocument();
    const a = addWall(doc, { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: 4, z: 0 } });
    const b = addWall(doc, { storyId: "story-1", start: { x: 4, z: 0 }, end: { x: 4, z: 3 } });
    expect([a.id, b.id]).toEqual(["wall-1", "wall-2"]);
    expect(a).toMatchObject({ kind: "wall", height: 2.4, thickness: 0.1143, hot: false, wet: false, materialId: "material-1", wallType: "interior", exteriorSide: "left" });
    expect(a).toMatchObject({ baseOffset: 0, alignment: "centerline", assemblyId: "int-2x4" });
    expect(a.boundaries.interior).toEqual({ adjoins: ["conditioned-room"], moistureExposure: 0, wetArea: null });
    removeElement(doc, "wall-1");
    expect(nextId(doc, "wall")).toBe("wall-3");
    expect(() => addWall(doc, { storyId: "nope", start: { x: 0, z: 0 }, end: { x: 1, z: 0 } })).toThrow();
  });

  it("stacks a new story on top of the one below", () => {
    const doc = createDocument();
    const second = addStory(doc, 2);
    expect(second).toMatchObject({ id: "story-2", name: "Story 2", baseElevation: 2.4 });
    const basement = addStory(doc, 0);
    expect(basement).toMatchObject({ name: "Story 0", baseElevation: -2.4 }); // hangs under Story 1
    expect(addStory(doc, -1, { defaultWallHeight: 3 }).baseElevation).toBe(-5.4);
    expect(() => addStory(doc, 2)).toThrow();
    expect(() => addStory(doc, 1.5)).toThrow();
  });

  it("groups by story and by system independently", () => {
    const doc = createDocument();
    addStory(doc, 2);
    const wall = addWall(doc, { storyId: "story-2", start: { x: 0, z: 0 }, end: { x: 4, z: 0 } });
    const door = cutDoor(doc, wall.id);
    const outlet = newFixture(doc, wall.id, "interior", "duplex-receptacle", 3, 0.4);
    const bibb = newFixture(doc, wall.id, "exterior", "hose-bibb", 3.5, 0.45);
    const pipe = addElement<RunElement>(doc, { kind: "run", system: "plumbing", storyId: "story-2", size: 0.05, points: [{ x: 0, y: 3, z: 0 }, { x: 2, y: 3, z: 0 }] });
    const wire = addElement<RunElement>(doc, { kind: "run", system: "electrical", size: 0.02, points: [{ x: 0, y: 0, z: 0 }, { x: 0, y: 5, z: 0 }] });
    // the pipe is in Story 2 and in Plumbing at the same time
    expect(elementsInStory(doc, "story-2").map((e) => e.id)).toEqual([wall.id, door.id, outlet.id, bibb.id, pipe.id]);
    // a fixture joins the system of its type the moment it is placed
    expect(elementsInSystem(doc, "plumbing").map((e) => e.id)).toEqual([bibb.id, pipe.id]);
    expect(elementsInSystem(doc, "electrical").map((e) => e.id)).toEqual([outlet.id, wire.id]);
    expect(storyOf(doc, door)?.id).toBe("story-2"); // through its parent wall
    expect(storyOf(doc, wire)).toBeUndefined();
  });

  it("knows what attaches to a wall, from the schema", () => {
    expect(childKindsOf("wall").map((k) => k.kind)).toEqual(["opening", "trim", "fixture", "framing"]);
    const doc = createDocument();
    const wall = addWall(doc, { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: 4, z: 0 } });
    expect(childrenOf(doc, wall.id)).toEqual([]);
    const win = cutWindow(doc, wall.id);
    expect(childrenOf(doc, wall.id)).toEqual([win]);
    expect(hostedOn(doc, wall.id)).toEqual([win]);
    expect(hostWall(doc, win)).toBe(wall);
    expect(removeElement(doc, wall.id).sort()).toEqual([wall.id, win.id].sort());
    expect(doc.elements).toEqual([]);
  });

  it("removing an opening takes its casing along, and nothing else", () => {
    const doc = createDocument();
    const wall = addWall(doc, { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: 4, z: 0 } });
    const win = cutWindow(doc, wall.id);
    const casing = newTrim(doc, wall.id, "casing", "interior", win.id);
    const base = newTrim(doc, wall.id, "baseboard", "interior");
    expect(removeElement(doc, win.id).sort()).toEqual([casing.id, win.id].sort());
    expect(doc.elements.map((e) => e.id)).toEqual([wall.id, base.id]);
  });

  it("addMaterial adds a material with a fresh id", () => {
    const doc = createDocument();
    const m = addMaterial(doc, "Sage green", "#9caf88");
    expect(m).toEqual({ id: "material-2", name: "Sage green", color: "#9caf88" });
    expect(doc.materials).toContain(m);
  });

  it("what is hosted on a wall follows it when it moves or rotates", () => {
    const doc = createDocument();
    const wall = addWall(doc, { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: 4, z: 0 } });
    const door = cutDoor(doc, wall.id);
    const at = () => wallLocalToPlan(wall, door.distanceAlongWall, 0); // its place is worked out from the wall every time
    expect(at()).toEqual({ x: 1, z: 0 });
    // move the wall
    wall.start = { x: 10, z: 5 }; wall.end = { x: 14, z: 5 };
    expect(at()).toEqual({ x: 11, z: 5 });
    // rotate it to run along +Z
    wall.end = { x: 10, z: 9 };
    expect(at().x).toBeCloseTo(10);
    expect(at().z).toBeCloseTo(6);
  });

  it("wall frame", () => {
    const f = wallFrame({ start: { x: 1, z: 1 }, end: { x: 4, z: 5 } });
    expect(f.length).toBeCloseTo(5);
    expect(f.dir.x).toBeCloseTo(0.6);
    expect(f.dir.z).toBeCloseTo(0.8);
    expect(f.dir.x * f.normal.x + f.dir.z * f.normal.z).toBeCloseTo(0);
  });
});

describe("stories stack", () => {
  it("a story's height moves every story above it, and sets its walls", () => {
    const doc = createDocument();
    const s2 = addStoryOnTop(doc), s3 = addStoryOnTop(doc);
    const w1 = addWall(doc, { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: 4, z: 0 } });
    const w2 = addWall(doc, { storyId: s2.id, start: { x: 0, z: 0 }, end: { x: 4, z: 0 } });
    expect([s2.level, s2.baseElevation, s3.level, s3.baseElevation]).toEqual([2, 2.4, 3, 4.8]);
    setStoryWallHeight(doc, "story-1", 3);
    expect(w1.height).toBe(3);
    expect(w2.height).toBe(2.4); // other stories keep their own height
    expect([doc.stories[0].baseElevation, s2.baseElevation, s3.baseElevation]).toEqual([0, 3, 5.4]);
    expect(() => setStoryWallHeight(doc, "story-1", 0)).toThrow();
  });

  it("a story added at the bottom goes under the lowest one, below ground", () => {
    const doc = createDocument();
    const basement = addStoryAtBottom(doc);
    expect(basement).toMatchObject({ level: 0, name: "Story 0", baseElevation: -2.4 });
    expect(addStoryAtBottom(doc)).toMatchObject({ level: -1, name: "Story -1", baseElevation: -4.8 });
  });

  it("a new story on top takes the height of the one beneath", () => {
    const doc = createDocument();
    setStoryWallHeight(doc, "story-1", 2.7);
    expect(addStoryOnTop(doc)).toMatchObject({ level: 2, name: "Story 2", baseElevation: 2.7, defaultWallHeight: 2.7 });
  });

  it("deleting a story takes its contents and closes the gap", () => {
    const doc = createDocument();
    const s2 = addStoryOnTop(doc), s3 = addStoryOnTop(doc);
    s3.name = "Attic";
    const wall = addWall(doc, { storyId: s2.id, start: { x: 0, z: 0 }, end: { x: 4, z: 0 } });
    const door = cutDoor(doc, wall.id);
    const keep = addWall(doc, { storyId: s3.id, start: { x: 0, z: 0 }, end: { x: 4, z: 0 } });
    expect(removeStory(doc, s2.id).sort()).toEqual([door.id, wall.id].sort());
    expect(doc.elements).toEqual([keep]);
    expect(doc.stories.map((s) => [s.id, s.level, s.name, s.baseElevation])).toEqual([["story-1", 1, "Story 1", 0], [s3.id, 2, "Attic", 2.4]]);
    removeStory(doc, "story-1");
    expect(doc.stories.map((s) => [s.level, s.baseElevation])).toEqual([[1, 0]]);
    expect(() => removeStory(doc, s3.id)).toThrow(); // the last one stays
  });

  it("loading restacks elevations, whatever the file says", () => {
    const doc = createDocument();
    addStoryOnTop(doc);
    const raw = JSON.parse(serializeDocument(doc));
    raw.stories[1].baseElevation = 17;
    const loaded = parseDocument(JSON.stringify(raw));
    expect(loaded.ok && loaded.doc.stories[1].baseElevation).toBe(2.4);
  });
});

describe("names and location", () => {
  it("new elements get a name; the id stays fixed when the name changes", () => {
    const doc = createDocument();
    const wall = addWall(doc, { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: 4, z: 0 } });
    expect([wall.id, wall.name, displayName(wall)]).toEqual(["wall-1", "Wall 1", "Wall 1"]);
    wall.name = "North wall";
    expect([wall.id, displayName(wall)]).toEqual(["wall-1", "North wall"]);
    wall.name = "  ";
    expect(displayName(wall)).toBe("Wall 1");
    expect(displayName({ ...wall, name: undefined })).toBe("Wall 1"); // files from before names existed
  });

  it("location is the chain of parents, then the story", () => {
    const doc = createDocument();
    const wall = addWall(doc, { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: 4, z: 0 } });
    const win = cutWindow(doc, wall.id);
    expect(locationOf(doc, win)).toEqual({ parents: [wall], story: doc.stories[0] });
    expect(locationOf(doc, wall)).toEqual({ parents: [], story: doc.stories[0] });
    expect(win.name).toBe("Window 1");
  });

  it("hosted elements are named after what they are, numbered by their id", () => {
    const doc = createDocument();
    const wall = addWall(doc, { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: 6, z: 0 } });
    const hole = newOpening(doc, wall.id, { distanceAlongWall: 1, width: 0.9, height: 2, sillHeight: 0 });
    expect([hole.id, hole.name]).toEqual(["opening-1", "Opening 1"]);
    setOpeningType(doc, hole, "door");
    expect(displayName(hole)).toBe("Door 1");
    hole.name = "Front door";
    setOpeningType(doc, hole, "cased-opening");
    expect(displayName(hole)).toBe("Front door"); // a typed name is kept
    expect(displayName(cutWindow(doc, wall.id, 3))).toBe("Window 2");
    expect(displayName(newTrim(doc, wall.id, "baseboard", "interior"))).toBe("Baseboard 1");
    expect(displayName(newTrim(doc, wall.id, "chair-rail", "interior"))).toBe("Chair Rail 2");
    expect(displayName(newFixture(doc, wall.id, "interior", "duplex-receptacle", 5, 0.4))).toBe("Duplex Receptacle 1");
    expect(displayName({ ...hole, name: "" })).toBe("Cased Opening 1");
  });
});

describe("moving", () => {
  const wallAlongX = () => {
    const doc = createDocument();
    return addWall(doc, { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: 4, z: 0 } });
  };
  const ends = (w: { start: any; end: any }) => [w.start.x, w.start.z, w.end.x, w.end.z];

  it("moves a whole wall without changing its size", () => {
    const wall = wallAlongX();
    moveElement(wall, 0.1, -0.3);
    expect(ends(wall)).toEqual([0.1, -0.3, 4.1, -0.3]);
  });

  const length = (w: { start: any; end: any }) => Math.hypot(w.end.x - w.start.x, w.end.z - w.start.z);

  it("a joint moved sideways swings the wall about its other end, keeping its length", () => {
    const wall = wallAlongX();
    expect(moveJoint(wall, "end", 0, -0.1)).toBe("joint");
    expect(wall.end.z).toBe(-0.1);                 // exactly one step in the pressed direction
    expect(wall.start).toEqual({ x: 0, z: 0 });     // the other end stays put
    expect(length(wall)).toBeCloseTo(4, 5);         // and the wall keeps its length
  });

  it("a joint pushed along the wall, either way, moves the whole wall instead of resizing it", () => {
    const wall = wallAlongX();
    expect(moveJoint(wall, "end", 0.1, 0)).toBe("element");
    expect(ends(wall)).toEqual([0.1, 0, 4.1, 0]);
    expect(moveJoint(wall, "end", -0.1, 0)).toBe("element");
    expect(ends(wall)).toEqual([0, 0, 4, 0]);
    expect(moveJoint(wall, "start", -0.1, 0)).toBe("element");
    expect(length(wall)).toBeCloseTo(4, 9);
  });

  it("the rule depends only on the angle, so opposite presses undo each other", () => {
    const doc = createDocument();
    const diagonal = addWall(doc, { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: 3, z: 1.2 } }); // about 22 degrees
    const before = ends(diagonal);
    for (const [dx, dz, what] of [[0, 0.1, "joint"], [0.1, 0, "element"], [0, -0.1, "joint"], [-0.1, 0, "element"]] as const) {
      expect(moveJoint(diagonal, "end", dx, dz)).toBe(what);
      expect(moveJoint(diagonal, "end", -dx, -dz)).toBe(what);
      ends(diagonal).forEach((v, i) => expect(v).toBeCloseTo(before[i], 5));
    }
    const wall = wallAlongX();
    let presses = 0;
    while (moveJoint(wall, "end", 0, -0.1) === "joint") presses++;
    // it swings until the wall lies within 45 degrees of the arrow, then the whole wall moves
    expect(Math.abs(Math.atan2(-wall.end.z + wall.start.z, wall.end.x - wall.start.x) * 180 / Math.PI)).toBeGreaterThan(44);
    expect(presses).toBeGreaterThan(20);
  });

  it("judged by the wall's direction when the joint was picked, a long press keeps pivoting and opposite presses undo it", () => {
    const wall = wallAlongX();
    const picked = { x: 1, z: 0 };
    for (let i = 0; i < 30; i++) expect(moveJoint(wall, "end", 0, -0.1, picked)).toBe("joint");
    expect(wall.end.z).toBeCloseTo(-3, 6); // past 45 degrees, still pivoting
    for (let i = 0; i < 30; i++) expect(moveJoint(wall, "end", 0, 0.1, picked)).toBe("joint");
    ends(wall).forEach((v, i) => expect(v).toBeCloseTo([0, 0, 4, 0][i], 5));
  });

  it("on a diagonal wall a joint can swing, and every swing keeps the length", () => {
    const doc = createDocument();
    const wall = addWall(doc, { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: 3, z: 3 } });
    for (const [dx, dz] of [[-0.1, 0], [0, 0.1], [0.1, 0], [0, -0.1]]) {
      moveJoint(wall, "end", dx, dz);
      expect(length(wall)).toBeCloseTo(Math.hypot(3, 3), 5);
    }
  });

  it("Ctrl: a joint slides along the wall to lengthen or shorten it, keeping its direction", () => {
    const wall = wallAlongX();
    expect(resizeAtJoint(wall, "end", 0.1, 0)).toBe("longer");
    expect(ends(wall)).toEqual([0, 0, 4.1, 0]);
    expect(resizeAtJoint(wall, "end", -0.1, 0)).toBe("shorter");
    expect(resizeAtJoint(wall, "start", 0.1, 0)).toBe("shorter");
    expect(ends(wall)).toEqual([0.1, 0, 4, 0]);
    expect(resizeAtJoint(wall, "end", 0, 0.1)).toBe("across"); // across the wall: neither longer nor shorter
    const diagonal = addWall(createDocument(), { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: 3, z: 4 } });
    expect(resizeAtJoint(diagonal, "end", 0.1, 0)).toBe("longer"); // east is partly away from the start
    expect(length(diagonal)).toBeCloseTo(5.1, 6);
    expect(diagonal.end.x / diagonal.end.z).toBeCloseTo(0.75, 6);
    const short = addWall(createDocument(), { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: 0.05, z: 0 } });
    expect(resizeAtJoint(short, "end", -0.1, 0)).toBe("too short"); // would go through zero
  });

  it("openings, trim and fixtures have no joints of their own: they ride on the wall", () => {
    const doc = createDocument();
    const wall = addWall(doc, { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: 4, z: 0 } });
    const door = cutDoor(doc, wall.id);
    const hosted = [door, newTrim(doc, wall.id, "baseboard", "interior"), newFixture(doc, wall.id, "interior", "single-pole-switch", 2, 1.2)];
    for (const el of hosted) { expect(canMove(el)).toBe(false); expect(jointsOf(el)).toEqual([]); }
    moveElement(wall, 1, 1);
    expect(wallLocalToPlan(wall, door.distanceAlongWall, 0)).toEqual({ x: 2, z: 1 });
  });
});

describe("typed values (Position & Dimensions)", () => {
  const wallAlongX = () => addWall(createDocument(), { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: 4, z: 0 } });
  const length = (w: { start: any; end: any }) => Math.hypot(w.end.x - w.start.x, w.end.z - w.start.z);

  it("a typed joint coordinate across the wall pivots it about the other end, keeping its length", () => {
    const wall = wallAlongX();
    expect(moveJointTo(wall, "end", "z", -1)).toBe("joint");
    expect(wall.end.z).toBe(-1);
    expect(wall.start).toEqual({ x: 0, z: 0 });
    expect(length(wall)).toBeCloseTo(4, 5);
  });

  it("a typed joint coordinate along the wall, or one too far to reach, moves the whole wall", () => {
    const wall = wallAlongX();
    expect(moveJointTo(wall, "end", "x", 10)).toBe("element");
    expect([wall.start.x, wall.end.x]).toEqual([6, 10]);
    expect(moveJointTo(wall, "end", "z", 50)).toBe("element"); // a ridiculous value: the wall keeps its size
    expect(length(wall)).toBeCloseTo(4, 5);
    expect(wall.end.z).toBe(50);
    expect(moveJointTo(wall, "end", "z", 50)).toBe("nothing");
  });

  it("rotation turns the wall about its center; the angle reads back the same", () => {
    const wall = wallAlongX();
    expect(wallRotation(wall)).toBe(0);
    setWallRotation(wall, 90); // 90 runs north (-Z)
    expect(wallCenter(wall)).toEqual({ x: 2, z: 0 });
    expect(wall.start).toEqual({ x: 2, z: 2 });
    expect(wall.end).toEqual({ x: 2, z: -2 });
    expect(wallRotation(wall)).toBeCloseTo(90, 9);
    setWallRotation(wall, -135);
    expect(wallRotation(wall)).toBeCloseTo(-135, 9);
    expect(length(wall)).toBeCloseTo(4, 5);
    setWallRotation(wall, 1e308); // huge values are brought into a turn first, never NaN
    expect([wall.start.x, wall.start.z, wall.end.x, wall.end.z].every(Number.isFinite)).toBe(true);
    expect(length(wall)).toBeCloseTo(4, 5);
    setWallRotation(wall, 720 + 90);
    expect(wallRotation(wall)).toBeCloseTo(90, 9);
  });

  it("a typed length keeps the start and the direction; too short is ignored", () => {
    const wall = wallAlongX();
    setWallRotation(wall, 90);
    setWallLength(wall, 2.5);
    expect(wall.start).toEqual({ x: 2, z: 2 });
    expect(wall.end).toEqual({ x: 2, z: -0.5 });
    setWallLength(wall, 0);
    expect(length(wall)).toBeCloseTo(2.5, 9);
  });
});

describe("corner joints", () => {
  /** Two Interior Partitions (4 1/2 in thick) meeting at the origin. */
  const HALF = 0.1143 / 2;
  const corner = (second: { x: number; z: number }) => {
    const doc = createDocument();
    addWall(doc, { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: 4, z: 0 } });
    addWall(doc, { storyId: "story-1", start: { x: 0, z: 0 }, end: second });
    return wallJoints(doc);
  };
  const rounded = (points: { x: number; z: number }[]) => points.map((p) => [+p.x.toFixed(4), +p.z.toFixed(4)]);

  it("a right angle is filled with a square, flush with both outer faces", () => {
    const joints = corner({ x: 0, z: 3 });
    expect(joints).toHaveLength(1);
    expect(joints[0].wallIds.sort()).toEqual(["wall-1", "wall-2"]);
    const h = +HALF.toFixed(4);
    expect(rounded(joints[0].outline).sort()).toEqual([[0, 0], [0, -h], [-h, -h], [-h, 0]].sort());
    expect(joints[0].height).toBe(2.4);
  });

  it("the fill widens and narrows with the angle", () => {
    const reach = (joint: { outline: { x: number; z: number }[] }) => Math.max(...joint.outline.map((p) => Math.hypot(p.x, p.z)));
    const wide = corner({ x: -3, z: 3 })[0];   // 135 degrees between the walls: a small sliver
    const sharp = corner({ x: 3, z: 3 })[0];   // 45 degrees: a long point
    expect(reach(wide)).toBeCloseTo(HALF / Math.cos(Math.PI / 8), 4);
    expect(reach(sharp)).toBeCloseTo(HALF / Math.sin(Math.PI / 8), 4);
    expect(reach(sharp)).toBeGreaterThan(reach(corner({ x: 0, z: 3 })[0]));
  });

  it("a very sharp corner is cut off instead of growing a spike", () => {
    const joint = corner({ x: 4, z: 0.3 })[0];
    expect(joint.outline).toHaveLength(3);
  });

  it("walls in line, or that merely cross, get no fill", () => {
    expect(corner({ x: -3, z: 0 })).toEqual([]);
    const doc = createDocument();
    addWall(doc, { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: 4, z: 0 } });
    addWall(doc, { storyId: "story-1", start: { x: 2, z: -1 }, end: { x: 2, z: 1 } });
    expect(wallJoints(doc)).toEqual([]);
  });

  it("walls on different stories do not join", () => {
    const doc = createDocument();
    const s2 = addStoryOnTop(doc);
    addWall(doc, { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: 4, z: 0 } });
    addWall(doc, { storyId: s2.id, start: { x: 0, z: 0 }, end: { x: 0, z: 3 } });
    expect(wallJoints(doc)).toEqual([]);
  });

  it("where three walls meet, only the open side is filled", () => {
    const doc = createDocument();
    addWall(doc, { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: 4, z: 0 } });
    addWall(doc, { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: 0, z: 3 } });
    addWall(doc, { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: -4, z: 0 } });
    expect(wallJoints(doc)).toEqual([]); // a T: no side is wider than a half turn
    addWall(doc, { storyId: "story-1", start: { x: 9, z: 9 }, end: { x: 12, z: 9 } });
    addWall(doc, { storyId: "story-1", start: { x: 9, z: 9 }, end: { x: 9, z: 12 } });
    addWall(doc, { storyId: "story-1", start: { x: 9, z: 9 }, end: { x: 11, z: 11 } });
    const joints = wallJoints(doc);
    expect(joints).toHaveLength(1);
    expect(joints[0].wallIds.sort()).toEqual(["wall-4", "wall-5"]);
  });

  it("the fill is a closed solid of the right volume", () => {
    const geometry = prismGeometry([{ x: 0, z: 0 }, { x: 0, z: -0.1 }, { x: -0.1, z: -0.1 }, { x: -0.1, z: 0 }], 2.4);
    const p = geometry.getAttribute("position");
    let volume = 0; // signed volume: positive only if every face points outward
    for (let i = 0; i < p.count; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => [p.getX(i + k), p.getY(i + k), p.getZ(i + k)]);
      volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    }
    expect(volume).toBeCloseTo(0.1 * 0.1 * 2.4, 6);
  });
});

describe("saving and loading", () => {
  it("round-trips exactly", () => {
    const doc = createDocument();
    addStory(doc, 2);
    const wall = addWall(doc, { storyId: "story-1", start: { x: 0.1, z: -2.4384 }, end: { x: 4, z: 0 }, hot: true });
    const door = cutDoor(doc, wall.id);
    // one of everything that can be hosted, and every type of opening
    const types = ["window", "cased-opening", "passage", "niche"] as const;
    types.forEach((type, i) => setOpeningType(doc, newOpening(doc, wall.id, { distanceAlongWall: 2 + i * 0.5, width: 0.3, height: 0.4, sillHeight: 1 }), type));
    newTrim(doc, wall.id, "casing", "interior", door.id);
    for (const application of Object.keys(TRIM_APPLICATIONS) as TrimApplication[]) newTrim(doc, wall.id, application, "exterior");
    for (const type of Object.keys(FIXTURE_TYPES)) newFixture(doc, wall.id, "interior", type, 3, 1);
    addFinishRegion(wall, "interior");
    syncHotWet(doc); // as the editor does after every change: hot / wet follow from the fixtures
    expect([wall.hot, wall.wet]).toEqual([true, true]);
    const text = serializeDocument(doc);
    const back = parseDocument(text);
    if (!back.ok) expect(back.errors).toEqual([]);
    expect(back.ok).toBe(true);
    if (back.ok) {
      expect(back.doc).toEqual(doc);
      expect(serializeDocument(back.doc)).toBe(text);
    }
  });

  it("rejects files that are not Building Documents", () => {
    expect(parseDocument("not json").ok).toBe(false);
    expect(parseDocument("{}").ok).toBe(false);
    expect(parseDocument(JSON.stringify({ ...createDocument(), version: 99 })).ok).toBe(false);
    for (const version of [undefined, "1", 0, 1.5]) {
      const result = parseDocument(JSON.stringify({ ...createDocument(), version }));
      expect(result).toEqual({ ok: false, errors: ["The file does not say which version of the format it uses."] });
    }
  });

  it("rejects odd files without crashing", () => {
    const base = JSON.parse(serializeDocument(createDocument()));
    for (const kind of ["constructor", "toString", "__proto__", 7, null]) {
      const result = parseDocument(JSON.stringify({ ...base, elements: [{ id: "x-1", kind }] }));
      expect(result.ok).toBe(false);
    }
    const noMaterials = parseDocument(JSON.stringify({ ...base, materials: [] }));
    expect(noMaterials.ok).toBe(true); // the built-in materials are filled in
    expect(parseDocument(JSON.stringify({ ...base, stories: [] })).ok).toBe(false);
    expect(parseDocument("").ok).toBe(false);
    expect(parseDocument("[]").ok).toBe(false);
    expect(parseDocument("null").ok).toBe(false);
  });

  it("rejects impossible sizes", () => {
    const doc = createDocument();
    addWall(doc, { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: 4, z: 0 } });
    const bad = (change: (wall: any, d: any) => void) => {
      const copy = JSON.parse(serializeDocument(doc));
      change(copy.elements[0], copy);
      return parseDocument(JSON.stringify(copy)).ok;
    };
    expect(bad(() => {})).toBe(true);
    expect(bad((w) => (w.height = -2))).toBe(false);
    expect(bad((w) => (w.thickness = 0))).toBe(true); // thickness is derived from the assembly: whatever the file says is recomputed
    expect(bad((w) => (w.baseOffset = "high"))).toBe(false);
    expect(bad((w) => (w.end = { x: 0, z: 0 }))).toBe(false);
    expect(bad((w) => (w.end.x = 1e300))).toBe(false);
    expect(bad((_, d) => (d.stories[0].defaultWallHeight = -3))).toBe(false);
    expect(bad((_, d) => (d.stories[0].baseElevation = -3))).toBe(true); // below ground is fine
    expect(bad((_, d) => d.elements.push({ id: "door-1", kind: "door", wallId: "wall-1", distanceAlongWall: 1, width: -1, height: 2, sillHeight: 0 }))).toBe(false);
    expect(bad((_, d) => d.elements.push({ id: "opening-1", kind: "opening", type: "unlisted", treatment: { head: "square", lining: "none", sill: "none" }, wallId: "wall-1", distanceAlongWall: 1, width: 1, height: 0, sillHeight: 0 }))).toBe(false);
  });

  it("rejects broken documents with a reason", () => {
    const doc = createDocument();
    addWall(doc, { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: 4, z: 0 } });
    const broken = JSON.parse(serializeDocument(doc));
    broken.elements[0].storyId = "story-9";
    broken.elements[0].height = "tall";
    broken.elements.push({ id: "opening-1", kind: "opening", type: "unlisted", treatment: { head: "square", lining: "none", sill: "none" }, wallId: "wall-7", distanceAlongWall: 1, width: 1, height: 2, sillHeight: 0 });
    broken.elements.push({ id: "x-1", kind: "spaceship" });
    const result = parseDocument(JSON.stringify(broken));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toHaveLength(4);
      expect(result.errors.join("\n")).toMatch(/story that does not exist/);
      expect(result.errors.join("\n")).toMatch(/height must be a number/);
      expect(result.errors.join("\n")).toMatch(/parent that does not exist/);
      expect(result.errors.join("\n")).toMatch(/unknown kind "spaceship"/);
    }
  });
});

describe("wall assembly", () => {
  const wall = (type?: "interior" | "exterior" | "foundation" | "short") => {
    const doc = createDocument();
    return { doc, w: addWall(doc, { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: 4, z: 0 }, wallType: type }) };
  };

  it("each wall type has its own build and faces", () => {
    const ext = wall("exterior").w;
    expect(ext.wallType).toBe("exterior");
    expect(ext.thickness).toBeCloseTo(7.25 * 0.0254, 9);
    expect(ext.boundaries.exterior).toEqual({ adjoins: ["outdoors"], moistureExposure: 50, wetArea: null });
    expect(ext.framing).toMatchObject({ bearing: true, studSize: "2x6", topPlates: 2 });
    expect(ext.faces.exterior.cladding).toBe("lap-siding");
    expect(ext.faces.interior.materialId).toBe("lib-drywall");
    const fdn = wall("foundation").w;
    expect(fdn.framing.core).toBe("poured-concrete");
    expect(fdn.faces.interior.materialId).toBe("lib-concrete");
    expect(fdn.thickness).toBeCloseTo(8 * 0.0254, 9);
    expect(fdn.boundaries.exterior).toEqual({ adjoins: ["soil"], moistureExposure: 80, wetArea: null });
    const pony = wall("short").w;
    expect(pony.height).toBeCloseTo(42 * 0.0254, 9);
    expect(pony.thickness).toBeCloseTo(4.5 * 0.0254, 9);
  });

  it("changing the type applies its preset; leaving Short Wall gives the story's height back", () => {
    const { w } = wall("short");
    applyWallType(w, "exterior", 2.4);
    expect([w.wallType, w.height, w.framing.bearing, w.faces.exterior.cladding]).toEqual(["exterior", 2.4, true, "lap-siding"]);
    applyWallType(w, "short", 2.4);
    expect(w.height).toBeCloseTo(1.0668, 6);
  });

  it("bearing / non-bearing applies a framing preset and keeps the core", () => {
    const { w } = wall("foundation");
    applyBearing(w, false);
    expect(w.framing).toMatchObject({ bearing: false, core: "poured-concrete", studSize: "2x4", topPlates: 1 });
  });

  it("Swap Orientation moves the faces to the other sides", () => {
    const { w } = wall("exterior");
    expect(faceOnSide(w, "left").role).toBe("exterior");
    swapOrientation(w);
    expect([w.exteriorSide, faceOnSide(w, "left").role, faceOnSide(w, "right").role]).toEqual(["right", "interior", "exterior"]);
  });

  it("a story's New Wall Height leaves short walls alone", () => {
    const { doc } = wall("short");
    const tall = addWall(doc, { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: 0, z: 3 } });
    setStoryWallHeight(doc, "story-1", 3);
    expect(tall.height).toBe(3);
    expect((doc.elements[0] as any).height).toBeCloseTo(1.0668, 6);
  });

  it("walls saved before assemblies existed load as Interior Partitions; their thickness now follows from the assembly", () => {
    const old = JSON.parse(serializeDocument(createDocument()));
    old.materials = [old.materials[0]];
    old.elements = [{ id: "wall-1", kind: "wall", storyId: "story-1", start: { x: 0, z: 0 }, end: { x: 4, z: 0 }, height: 2.4, thickness: 0.15, materialId: "material-1", hot: false, wet: false }];
    const loaded = parseDocument(JSON.stringify(old));
    expect(loaded.ok).toBe(true);
    if (loaded.ok) {
      const w = loaded.doc.elements[0] as any;
      expect([w.wallType, w.thickness, w.exteriorSide, w.faces.interior.materialId]).toEqual(["interior", 0.1143, "left", "lib-drywall"]);
      expect([w.assemblyId, w.alignment, w.baseOffset, w.height]).toEqual(["int-2x4", "centerline", 0, 2.4]);
      expect(loaded.doc.version).toBe(DOCUMENT_VERSION);
      expect(loaded.doc.materials.some((m) => m.id === "lib-concrete")).toBe(true);
    }
  });

  it("a broken assembly is refused with a reason", () => {
    const { doc } = wall("exterior");
    const raw = JSON.parse(serializeDocument(doc));
    raw.elements[0].wallType = "igloo";
    raw.elements[0].faces.exterior.color = "blue";
    raw.elements[0].framing.studSize = "2x100";
    const result = parseDocument(JSON.stringify(raw));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.join("\n")).toMatch(/wallType[\s\S]*studSize[\s\S]*color/);
  });

  it("round-trips a wall assembly exactly", () => {
    const { doc, w } = wall("exterior");
    w.faces.exterior.color = "#123456";
    w.faces.interior.textureScale = 2;
    swapOrientation(w);
    const text = serializeDocument(doc);
    const back = parseDocument(text);
    expect(back.ok && serializeDocument(back.doc)).toBe(text);
  });
});

describe("version 1 files", () => {
  /** A file as version 1 wrote it: doors and windows as kinds of their own, faces with a texture direction, regions without ids. */
  const v1 = () => {
    const doc = createDocument();
    const wall = addWall(doc, { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: 5, z: 0 }, wallType: "exterior" });
    const raw = JSON.parse(serializeDocument(doc));
    raw.version = 1;
    const w = raw.elements[0];
    for (const key of ["baseOffset", "alignment", "boundaries", "connections"]) delete w[key];
    w.assemblyId = null;
    w.thickness = 0.3;
    w.framing.spacing = 0.4; // a metric spacing the list no longer offers
    for (const role of ["interior", "exterior"]) { delete w.faces[role].textureAngle; w.faces[role].textureDirection = role === "interior" ? "vertical" : "horizontal"; }
    w.faces.interior.regions = [{ name: "Tile", from: 0, to: 1.2, materialId: "lib-drywall", color: null }];
    raw.elements.push({ id: "door-1", kind: "door", name: "Door 1", wallId: wall.id, distanceAlongWall: 1.2, width: 0.9, height: 2.05, sillHeight: 0 });
    raw.elements.push({ id: "window-1", kind: "window", name: "Kitchen window", wallId: wall.id, distanceAlongWall: 3.5, width: 1.2, height: 1, sillHeight: 0.9 });
    return raw;
  };

  it("are upgraded on load: doors and windows become openings with their options, walls are completed", () => {
    const loaded = parseDocument(JSON.stringify(v1()));
    if (!loaded.ok) expect(loaded.errors).toEqual([]);
    if (!loaded.ok) return;
    const [wall, door, win] = loaded.doc.elements as any[];
    expect(loaded.doc.version).toBe(DOCUMENT_VERSION);
    expect(door).toMatchObject({ id: "door-1", kind: "opening", type: "door", name: "Door 1", width: 0.9, height: 2.05, sillHeight: 0 });
    expect(door.door).toMatchObject({ operation: "hinged", leaves: "single" });
    expect(win).toMatchObject({ id: "window-1", kind: "opening", type: "window", name: "Kitchen window", sillHeight: 0.9 });
    expect(win.window.unitWidth).toBeCloseTo(1.2 - 0.0127, 6); // the unit is a little smaller than the rough opening
    expect(wall).toMatchObject({ assemblyId: "ext-2x6-lap", alignment: "centerline", baseOffset: 0 });
    expect(wall.thickness).toBeCloseTo(7.25 * 0.0254, 6); // derived, whatever the file said
    expect(wall.framing.spacing).toBeCloseTo(16 * 0.0254, 9); // 400 mm -> 16 in o.c.
    expect([wall.faces.interior.textureAngle, wall.faces.exterior.textureAngle]).toEqual([0, 90]);
    expect(wall.faces.interior.textureDirection).toBeUndefined();
    expect(wall.faces.interior.regions[0].id).toBe("region-1");
    // and once upgraded, it saves and loads as version 2 without changing again
    const text = serializeDocument(loaded.doc);
    const again = parseDocument(text);
    expect(again.ok && serializeDocument(again.doc)).toBe(text);
  });

  it("a broken version 1 door is still refused with a reason", () => {
    const raw = v1();
    raw.elements[1].width = -1;
    const result = parseDocument(JSON.stringify(raw));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.join("\n")).toMatch(/opening "door-1": width must be more than 0/);
  });
});

describe("hosted elements in files", () => {
  const base = () => {
    const doc = createDocument();
    const wall = addWall(doc, { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: 5, z: 0 } });
    const win = cutWindow(doc, wall.id);
    cutDoor(doc, wall.id, 4);
    newTrim(doc, wall.id, "casing", "interior", win.id);
    newFixture(doc, wall.id, "interior", "gfci-receptacle", 0.5, 1.1);
    return doc;
  };
  const errorsAfter = (change: (els: any[], raw: any) => void): string => {
    const raw = JSON.parse(serializeDocument(base()));
    change(raw.elements, raw);
    const result = parseDocument(JSON.stringify(raw));
    return result.ok ? "" : result.errors.join("\n");
  };

  it("a sound file loads", () => expect(errorsAfter(() => {})).toBe(""));

  it("every option is checked, with a reason", () => {
    expect(errorsAfter((e) => (e[1].type = "porthole"))).toMatch(/opening "opening-1": type must be one of/);
    expect(errorsAfter((e) => delete e[1].window)).toMatch(/window is missing/);
    expect(errorsAfter((e) => (e[1].window.preset = "sash"))).toMatch(/window\.preset must be one of/);
    expect(errorsAfter((e) => (e[1].window.frame.faceWidth = 0))).toMatch(/window\.frame\.faceWidth must be a number more than 0/);
    expect(errorsAfter((e) => (e[1].window.layout.sections = []))).toMatch(/window\.layout\.sections/);
    expect(errorsAfter((e) => (e[1].window.movement.openPercent = 140))).toMatch(/openPercent must be a number from 0 to 100/);
    expect(errorsAfter((e) => (e[1].treatment.head = "gothic"))).toMatch(/treatment\.head/);
    expect(errorsAfter((e) => (e[2].door.frame.lockset = "padlock"))).toMatch(/door\.frame\.lockset/);
    expect(errorsAfter((e) => (e[2].door.panels = 5))).toMatch(/door\.panels must be one of 2, 4, 6/);
    expect(errorsAfter((e) => (e[2].door.activeShare = 0.95))).toMatch(/door\.activeShare/);
    expect(errorsAfter((e) => (e[3].profile = "wavy"))).toMatch(/trim "trim-1": profile must be one of/);
    expect(errorsAfter((e) => (e[3].openingId = "opening-9"))).toMatch(/openingId names an opening that does not exist/);
    expect(errorsAfter((e) => (e[3].wainscot.materialId = "nope"))).toMatch(/wainscot\.materialId names a material that does not exist/);
    expect(errorsAfter((e) => (e[3].customProfile = [[0, 0], [2, 1]]))).toMatch(/customProfile/);
    expect(errorsAfter((e) => (e[4].fixtureType = "toaster"))).toMatch(/fixture "fixture-1": fixtureType must be one of/);
    expect(errorsAfter((e) => (e[4].system = "plumbing"))).toMatch(/system must be "electrical" for a GFCI Receptacle/);
    expect(errorsAfter((e) => (e[4].wallId = "opening-1"))).toMatch(/must be attached to a wall/);
    expect(errorsAfter((e) => (e[0].boundaries.exterior.adjoins = ["the moon"]))).toMatch(/boundaries\.exterior\.adjoins/);
    expect(errorsAfter((e) => (e[0].boundaries.interior.moistureExposure = 120))).toMatch(/moistureExposure must be a percentage/);
    expect(errorsAfter((e) => (e[0].connections.freeEnd = "ragged"))).toMatch(/connections\.freeEnd/);
    expect(errorsAfter((e) => (e[0].alignment = "left"))).toMatch(/alignment must be one of/);
    expect(errorsAfter((e) => (e[0].assemblyId = "igloo"))).toMatch(/assemblyId is not a known assembly/);
    expect(errorsAfter((e) => (e[0].faces.interior.textureAngle = "up"))).toMatch(/textureAngle/);
  });

  it("checks what version 3 added: wet areas, trim ends and caps region, casing styles, jambs, transoms, fixture rotation", () => {
    expect(errorsAfter((e) => (e[0].boundaries.interior.wetArea = { along: { from: 0, to: 2 } }))).toMatch(/boundaries\.interior\.wetArea must be null or/);
    expect(errorsAfter((e) => (e[0].boundaries.interior.wetArea = { along: { from: 3, to: 2 }, height: { from: 0, to: 1 } }))).toMatch(/wetArea/);
    expect(errorsAfter((e) => (e[0].boundaries.interior.wetArea = { along: { from: 0, to: 2 }, height: { from: 0, to: 1.2 } }))).toBe("");
    expect(errorsAfter((e) => (e[3].ends = { start: "miter", end: "frayed" }))).toMatch(/trim "trim-1": ends\.end must be one of miter, butt, cope, return/);
    expect(errorsAfter((e) => delete e[3].ends)).toMatch(/ends is missing/);
    expect(errorsAfter((e) => (e[3].capsRegionId = 7))).toMatch(/capsRegionId must be the id of a finish region, or null/);
    expect(errorsAfter((e) => (e[2].door.frame.casing.interior = "gilded"))).toMatch(/door\.frame\.casing\.interior must be one of none, colonial, ranch, craftsman, stepped, flat/);
    expect(errorsAfter((e) => (e[2].door.frame.jamb = "round"))).toMatch(/door\.frame\.jamb must be one of flat, split, rabbeted/);
    expect(errorsAfter((e) => (e[2].door.frame.transom = "maybe"))).toMatch(/door\.frame\.transom must be one of none, fixed, operable/);
    expect(errorsAfter((e) => (e[4].rotation = "up"))).toMatch(/fixture "fixture-1": rotation must be a number from -360 to 360/);
    expect(errorsAfter((e) => (e[4].rotation = 90))).toBe("");
  });

  it("checks what version 4 added: a door's material, colors, hardware finish and handle height; a trim's wrapsEnd", () => {
    expect(errorsAfter((e) => (e[2].door.leafMaterial = "cardboard"))).toMatch(/door\.leafMaterial must be one of painted-wood, primed-mdf, stained-oak/);
    expect(errorsAfter((e) => (e[2].door.leafColor = "red"))).toMatch(/door\.leafColor must be #rrggbb or null/);
    expect(errorsAfter((e) => (e[2].door.frameColor = 7))).toMatch(/door\.frameColor must be #rrggbb or null/);
    expect(errorsAfter((e) => (e[2].door.hardwareFinish = "rusty"))).toMatch(/door\.hardwareFinish must be one of satin-nickel, polished-chrome, matte-black, oil-rubbed-bronze, polished-brass/);
    expect(errorsAfter((e) => (e[2].door.frame.handleHeight = 1.5))).toMatch(/door\.frame\.handleHeight must be a number from 0\.762 to 1\.2192/);
    expect(errorsAfter((e) => (e[2].door.frame.handleHeight = "high"))).toMatch(/door\.frame\.handleHeight/);
    expect(errorsAfter((e) => (e[3].wrapsEnd = "yes"))).toMatch(/trim "trim-1": wrapsEnd must be true or false/);
    expect(errorsAfter((e) => Object.assign(e[2].door, { leafMaterial: "steel", leafColor: "#aa3322", frameColor: "#ffffff", hardwareFinish: "polished-brass" }))).toBe("");
    expect(errorsAfter((e) => { e[2].door.frame.handleHeight = 48 * 0.0254; e[3].wrapsEnd = true; })).toBe("");
  });
});

describe("version 2 doors with a transom", () => {
  /** A file as version 2 wrote it: transom as true / false, and the leaf sized without taking the transom off the height. */
  const v2 = (transom: boolean, sidelight = "none") => {
    const doc = createDocument();
    const wall = addWall(doc, { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: 5, z: 0 } });
    const door = cutDoor(doc, wall.id, 2.5);
    door.width = 0.9652; door.height = 2.0574;
    const raw = JSON.parse(serializeDocument(doc));
    raw.version = 2;
    const d = raw.elements[1];
    Object.assign(d.door, { unitWidth: 0.9144, unitHeight: 2.0193 });
    Object.assign(d.door.frame, { transom, transomHeight: 0.3556, sidelight, sidelightWidth: 0.3048 });
    return raw;
  };
  const load = (raw: unknown) => {
    const loaded = parseDocument(JSON.stringify(raw));
    if (!loaded.ok) throw new Error(loaded.errors.join("; "));
    return loaded.doc;
  };
  const errors = (doc: BuildingDocument) => documentProblems(doc).filter((p) => p.severity === "error");

  it("loads with the leaf fitted under the transom: no rule errors", () => {
    const doc = load(v2(true));
    const door = doc.elements[1] as OpeningElement;
    expect(door.door!.frame.transom).toBe("fixed");
    expect(errors(doc)).toEqual([]);
    expect(doorFitsRough(door, door.door!)).toBe(true);
    expect(door.door!.unitHeight).toBeLessThan(2.0193 - 0.3556);
    expect(door.door!.unitWidth).toBeCloseTo(0.9144, 3); // the width already fitted
    expect(errors(load(v2(true, "both")))).toEqual([]); // with sidelights as well (a wider frame than the hole had room for)
    // and once upgraded it saves and loads without changing again
    const text = serializeDocument(doc);
    expect(serializeDocument(load(JSON.parse(text)))).toBe(text);
  });

  it("leaves a door without a transom, and a current file's door, as the file says", () => {
    const plain = load(v2(false)).elements[1] as OpeningElement;
    expect(plain.door!.frame.transom).toBe("none");
    expect([plain.door!.unitWidth, plain.door!.unitHeight]).toEqual([0.9144, 2.0193]);
    const raw = v2(true);
    raw.version = DOCUMENT_VERSION;
    raw.elements[1].door.frame.transom = "fixed";
    const current = load(raw);
    expect((current.elements[1] as OpeningElement).door!.unitHeight).toBe(2.0193); // not ours to change:
    expect(errors(current).map((p) => p.code)).toContain("unit-size");              // the rules say so instead
  });
});

describe("version 3 files", () => {
  /** A file as version 3 wrote it: doors without material, colors, hardware finish or handle height; trim without wrapsEnd; hot / wet as typed. */
  const v3 = () => {
    const doc = createDocument();
    const wall = addWall(doc, { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: 5, z: 0 } });
    const door = cutDoor(doc, wall.id, 4);
    setOpeningType(doc, door, "cased-opening"); // a door it used to be is upgraded as well
    newTrim(doc, wall.id, "corner-trim", "interior");
    newTrim(doc, wall.id, "baseboard", "interior");
    newFixture(doc, wall.id, "interior", "stop-valve", 1, 0.5);
    const raw = JSON.parse(serializeDocument(doc));
    raw.version = 3;
    const [w, d, corner, baseboard] = raw.elements;
    w.hot = true; w.wet = false;
    for (const key of ["leafMaterial", "leafColor", "frameColor", "hardwareFinish"]) delete d.door[key];
    delete d.door.frame.handleHeight;
    delete corner.wrapsEnd;
    delete baseboard.wrapsEnd;
    return raw;
  };

  it("are upgraded on load: door material, colors, hardware finish and handle height; wrapsEnd; hot / wet from the fixtures", () => {
    expect(DOCUMENT_VERSION).toBe(5);
    const loaded = parseDocument(JSON.stringify(v3()));
    if (!loaded.ok) expect(loaded.errors).toEqual([]);
    if (!loaded.ok) return;
    const [wall, door, corner, baseboard] = loaded.doc.elements as any[];
    expect(loaded.doc.version).toBe(5);
    expect(door.door).toMatchObject({ leafMaterial: "painted-wood", leafColor: null, frameColor: null, hardwareFinish: "satin-nickel" });
    expect(door.door.frame.handleHeight).toBeCloseTo(36 * 0.0254, 10);
    expect([corner.wrapsEnd, baseboard.wrapsEnd]).toEqual([true, false]);
    expect([wall.hot, wall.wet]).toEqual([false, true]); // it hosts a stop valve, and nothing electrical
    const text = serializeDocument(loaded.doc);
    const again = parseDocument(text);
    expect(again.ok && serializeDocument(again.doc)).toBe(text);
  });

  it("keeps what a version 4 file says", () => {
    const raw = v3();
    raw.version = 4;
    Object.assign(raw.elements[1].door, { leafMaterial: "stained-oak", leafColor: "#123456", frameColor: "#654321", hardwareFinish: "matte-black" });
    raw.elements[1].door.frame.handleHeight = 1;
    raw.elements[2].wrapsEnd = false;
    const loaded = parseDocument(JSON.stringify(raw));
    if (!loaded.ok) expect(loaded.errors).toEqual([]);
    if (!loaded.ok) return;
    const [, door, corner] = loaded.doc.elements as any[];
    expect(door.door).toMatchObject({ leafMaterial: "stained-oak", leafColor: "#123456", frameColor: "#654321", hardwareFinish: "matte-black" });
    expect(door.door.frame.handleHeight).toBe(1);
    expect(corner.wrapsEnd).toBe(false);
  });

  it("a file from a newer version is refused", () => {
    const raw = v3();
    raw.version = 6;
    expect(parseDocument(JSON.stringify(raw))).toEqual({ ok: false, errors: ["The file was made by a newer version of CAD Simplified (format version 6)."] });
  });
});

describe("version 2 files", () => {
  /** A file as version 2 wrote it: one end treatment per trim, casing on or off per face, a transom flag, no jamb kind, no rotation, no wet area. */
  const v2 = () => {
    const doc = createDocument();
    const wall = addWall(doc, { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: 5, z: 0 } });
    addFinishRegion(wall, "interior");
    const win = cutWindow(doc, wall.id);
    const door = cutDoor(doc, wall.id, 4);
    setOpeningType(doc, door, "cased-opening");
    setOpeningType(doc, door, "door");
    newTrim(doc, wall.id, "chair-rail", "interior");
    newTrim(doc, wall.id, "casing", "interior", win.id);
    newFixture(doc, wall.id, "interior", "gfci-receptacle", 0.5, 1.1);
    const raw = JSON.parse(serializeDocument(doc));
    raw.version = 2;
    const [w, , d, t, c, f] = raw.elements;
    for (const role of ["interior", "exterior"]) delete w.boundaries[role].wetArea;
    delete d.door.frame.jamb;
    d.door.frame.casing = { interior: true, exterior: false, width: 0.06 };
    d.door.frame.transom = true;
    delete d.cased.jamb;
    d.cased.casing = { interior: true, exterior: true, width: 0.06, profile: "stepped" };
    for (const trim of [t, c]) { delete trim.ends; delete trim.capsRegionId; }
    t.endTreatment = "return";
    c.endTreatment = "butt";
    t.capsRegionId = "region-9"; // a region that does not exist
    delete f.rotation;
    return raw;
  };

  it("are upgraded on load: both ends, casing styles, a flat jamb, a fixed transom, upright fixtures, no wet areas", () => {
    const loaded = parseDocument(JSON.stringify(v2()));
    if (!loaded.ok) expect(loaded.errors).toEqual([]);
    if (!loaded.ok) return;
    const [wall, , door, rail, casing, fixture] = loaded.doc.elements as any[];
    expect(loaded.doc.version).toBe(DOCUMENT_VERSION);
    expect(wall.boundaries.interior.wetArea).toBeNull();
    expect(door.door.frame).toMatchObject({ jamb: "flat", casing: { interior: "colonial", exterior: "none", width: 0.06 }, transom: "fixed" });
    expect(door.cased).toMatchObject({ jamb: "flat", casing: { interior: "stepped", exterior: "stepped", width: 0.06 } });
    expect(door.cased.casing.profile).toBeUndefined();
    expect(rail).toMatchObject({ ends: { start: "return", end: "return" }, capsRegionId: null });
    expect(rail.endTreatment).toBeUndefined();
    expect(casing.ends).toEqual({ start: "butt", end: "butt" });
    expect(fixture.rotation).toBe(0);
    // and once upgraded, it saves and loads again without changing
    const text = serializeDocument(loaded.doc);
    const again = parseDocument(text);
    expect(again.ok && serializeDocument(again.doc)).toBe(text);
  });

  it("keeps a caps region that exists, and a wet area as written", () => {
    const raw = v2();
    raw.elements[3].capsRegionId = "region-1";
    raw.elements[0].boundaries.interior.wetArea = { along: { from: 1, to: 2 }, height: { from: 0, to: 1.5 } };
    const loaded = parseDocument(JSON.stringify(raw));
    expect(loaded.ok && (loaded.doc.elements[3] as any).capsRegionId).toBe("region-1");
    expect(loaded.ok && loaded.doc.elements[0].kind === "wall" && loaded.doc.elements[0].boundaries.interior.wetArea).toEqual({ along: { from: 1, to: 2 }, height: { from: 0, to: 1.5 } });
  });
});
