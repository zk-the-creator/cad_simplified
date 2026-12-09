import { describe, it, expect, afterEach } from "vitest";
import { addWall, createDocument, setStoryWallHeight } from "./document";
import { applyWindowPreset, fitUnitToRough, newOpening, setOpeningType, syncDoorMovement } from "./openings";
import { HEADER_DEPTHS } from "./wallTypes";
import { newFixture } from "./fixtures";
import { newTrim } from "./trim";
import { moveElement } from "./move";
import { parseDocument, serializeDocument } from "./document";
import { applyAssembly } from "./assemblies";
import { setWallLength } from "./move";
import { openingCandidateProblem, openingCandidateProblems, documentProblems, doorSweep, endClearances, newErrors, polygonsOverlap, problemsFor, rejectionMessage, sashSweep, setLengthFormatter, type Problem } from "./rules";
import { Editor } from "../editor/editor";
import type { BuildingDocument, OpeningType, WallType } from "./types";

const IN = 0.0254;
const setup = (type: WallType = "interior", length = 5) => {
  const doc = createDocument();
  const wall = addWall(doc, { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: length, z: 0 }, wallType: type });
  return { doc, wall };
};
const cut = (doc: BuildingDocument, wallId: string, type: OpeningType, at: number, width: number, height: number, sill: number) => {
  const o = newOpening(doc, wallId, { distanceAlongWall: at, width, height, sillHeight: sill });
  setOpeningType(doc, o, type);
  return o;
};
const errors = (doc: BuildingDocument) => documentProblems(doc).filter((p) => p.severity === "error");
const warnings = (doc: BuildingDocument) => documentProblems(doc).filter((p) => p.severity === "warning");
/** What the file check says about the document, saved and loaded again ("" = it loads). */
const fileErrors = (doc: BuildingDocument) => { const result = parseDocument(serializeDocument(doc)); return result.ok ? "" : result.errors.join("\n"); };
const codes = (problems: Problem[]) => problems.map((p) => `${p.elementId} ${p.code}`);

afterEach(() => setLengthFormatter((m) => `${Number(m.toFixed(3))} m`));

describe("rules: walls", () => {
  it("a sound document has no problems", () => {
    const { doc, wall } = setup();
    cut(doc, wall.id, "door", 1, 0.9, 2.05, 0);
    cut(doc, wall.id, "window", 3, 1, 1, 0.9);
    newFixture(doc, wall.id, "interior", "duplex-receptacle", 4.5, 0.4);
    expect(documentProblems(doc)).toEqual([]);
  });

  it("a wall needs positive length, height and layer thickness", () => {
    const { doc, wall } = setup();
    wall.end = { ...wall.start };
    wall.height = 0;
    expect(codes(errors(doc))).toEqual(["wall-1 wall-length", "wall-1 wall-height"]);
    expect(errors(doc)[0].message).toMatch(/^Wall 1 needs a length of more than 0/);
  });
});

describe("rules: openings fit their wall", () => {
  it("an opening needs wall beside it for its king and jack studs", () => {
    const { doc, wall } = setup(); // 1 king + 1 jack = 3 in each side
    const o = cut(doc, wall.id, "window", 0.5 + 3 * IN, 1, 1, 0.9);
    expect(errors(doc)).toEqual([]); // exactly enough
    o.distanceAlongWall -= 0.01;
    const [problem] = errors(doc);
    expect([problem.elementId, problem.code]).toEqual([o.id, "opening-start"]);
    expect(problem.message).toBe("Window 1 does not fit in Wall 1: it needs 0.076 m of wall beside it for its king and jack studs at the wall's start.");
    o.distanceAlongWall = -0.2;
    expect(errors(doc)[0].message).toMatch(/it would extend past the wall's start/);
    o.distanceAlongWall = 4.6;
    expect(codes(errors(doc))).toEqual([`${o.id} opening-end`]);
  });

  it("messages give lengths in the display units once the interface plugs its formatter in", () => {
    const { doc, wall } = setup();
    cut(doc, wall.id, "window", 0.55, 1, 1, 0.9);
    setLengthFormatter((m) => `${Math.round(m / IN)} in`);
    expect(errors(doc)[0].message).toMatch(/it needs 3 in of wall beside it/);
  });

  it("a concrete wall needs no studs beside an opening", () => {
    const { doc, wall } = setup("foundation");
    cut(doc, wall.id, "window", 0.5, 1, 0.6, 1.2);
    expect(errors(doc)).toEqual([]);
  });

  it("an opening keeps clear of the corner where another wall meets the end", () => {
    const { doc, wall } = setup();
    const o = cut(doc, wall.id, "window", 0.6, 1, 1, 0.9); // left edge at 0.1: fine on a free end (needs 0.076)
    expect(errors(doc)).toEqual([]);
    const other = addWall(doc, { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: 0, z: 3 } });
    expect(endClearances(doc, wall).start).toMatchObject({ clear: other.thickness / 2, by: other });
    const [problem] = errors(doc);
    expect([problem.elementId, problem.code, problem.relatedIds]).toEqual([o.id, "opening-start", [wall.id, other.id]]);
    expect(problem.message).toMatch(/Window 1 does not fit in Wall 1: it would run into the corner with Wall 2 at the wall's start \(keep 0\.133 m clear of that end/);
    // a wall on another story, or one in line with this wall, takes nothing
    other.storyId = "story-9";
    expect(errors(doc)).toEqual([]);
    other.storyId = "story-1"; other.end = { x: -3, z: 0 };
    expect(errors(doc)).toEqual([]);
    // a T: this wall's END runs into the side of another
    addWall(doc, { storyId: "story-1", start: { x: 5, z: -2 }, end: { x: 5, z: 2 } });
    expect(endClearances(doc, wall).end.clear).toBeCloseTo(0.1143 / 2, 6);
  });

  it("an opening cannot reach above the wall's top, or into its top plates", () => {
    const { doc, wall } = setup(); // 2.4 m, one top plate (1 1/2 in)
    const o = cut(doc, wall.id, "window", 2.5, 1, 1, 1.3);
    expect(errors(doc)).toEqual([]);
    o.height = 1.09;
    expect(errors(doc)[0]).toMatchObject({ code: "opening-top", message: "Window 1 does not fit in Wall 1: it would cut into the top plates (keep 0.038 m below the wall's top)." });
    o.height = 1.2;
    expect(errors(doc)[0].message).toBe("Window 1 does not fit in Wall 1: it would extend above the wall's top.");
    o.height = 1; o.sillHeight = -0.1;
    expect(codes(errors(doc))).toEqual([`${o.id} opening-bottom`]);
  });

  it("a header that does not fit under the plates is refused, with the reason", () => {
    const { doc, wall } = setup("exterior"); // doubled 2x10 header (9 1/4 in), two top plates (3 in)
    const door = cut(doc, wall.id, "door", 2.5, 0.9, 2.1, 0);
    expect(errors(doc).map((p) => p.code)).toEqual(["opening-header"]);
    expect(warnings(doc)).toEqual([]);
    expect(errors(doc)[0]).toMatchObject({ elementId: door.id, severity: "error", relatedIds: [wall.id] });
    expect(errors(doc)[0].message).toBe("The 2x10 doubled header over Door 1 does not fit under the top plates of Wall 1: it needs 0.235 m above the opening. Choose a shallower header in Framing, or lower the top of the opening.");
    // it fits exactly when the opening's top leaves the header's depth under the plates
    door.height = 2.4 - 3 * IN - 9.25 * IN;
    fitUnitToRough(door);
    expect(errors(doc)).toEqual([]);
    door.height += 0.001;
    expect(errors(doc).map((p) => p.code)).toEqual(["opening-header"]);
    // a shallower header is the other way out
    wall.framing.opening.header = Object.keys(HEADER_DEPTHS).find((k) => HEADER_DEPTHS[k] > 0 && HEADER_DEPTHS[k] < 6 * IN)!;
    expect(errors(doc)).toEqual([]);
    // a concrete wall has no header at all
    const block = setup("foundation");
    cut(block.doc, block.wall.id, "window", 2.5, 0.8, 0.5, block.wall.height - 0.55);
    expect(errors(block.doc).map((p) => p.code)).toEqual([]);
  });

  it("a door's handle must be 30 to 48 in above the bottom of the leaf", () => {
    const { doc, wall } = setup();
    const door = cut(doc, wall.id, "door", 2.5, 0.9, 2.05, 0);
    for (const inches of [30, 36, 48]) { door.door!.frame.handleHeight = inches * IN; expect(errors(doc)).toEqual([]); }
    door.door!.frame.handleHeight = 50 * IN;
    expect(errors(doc).map((p) => p.code)).toEqual(["door-handle-height"]);
    expect(errors(doc)[0].message).toBe("Door 1: the handle must be 0.762 m to 1.219 m above the bottom of the door (it is set to 1.27 m).");
    door.door!.frame.handleHeight = 29 * IN;
    expect(errors(doc).map((p) => p.code)).toEqual(["door-handle-height"]);
  });

  it("a would-be opening can be checked before it is cut, without touching the document", () => {
    const { doc, wall } = setup("exterior");
    const win = cut(doc, wall.id, "window", 4, 1, 1, 0.9);
    newFixture(doc, wall.id, "interior", "duplex-receptacle", 1.5, 0.4);
    const before = JSON.stringify(doc);
    const ask = (distanceAlongWall: number, width: number, height: number, sillHeight: number) => openingCandidateProblem(doc, wall, { distanceAlongWall, width, height, sillHeight });
    expect(ask(2.5, 0.6, 0.6, 1)).toBeNull();
    expect(ask(2.5, 0.9, 2.1, 0)).toMatch(/^The 2x10 doubled header over Opening 2 does not fit under the top plates of Wall 1/);
    expect(ask(4.2, 0.6, 0.6, 1)).toMatch(/^Opening 2 overlaps Window 1 in Wall 1/);
    expect(ask(0.2, 0.6, 0.6, 1)).toMatch(/^Opening 2 does not fit in Wall 1/);
    expect(ask(2.5, 0.6, 2.5, 0)).toMatch(/above the wall's top/);
    expect(ask(1.5, 0.6, 0.6, 0.2)).toMatch(/^Duplex Receptacle 1 would be in or right beside Opening 2 in Wall 1/);
    expect(openingCandidateProblems(doc, wall, { distanceAlongWall: 4.2, width: 0.6, height: 0.6, sillHeight: 1 })).toMatchObject([{ elementId: "opening-2", severity: "error", code: `opening-overlap:${win.id}` }]);
    expect(JSON.stringify(doc)).toBe(before);
    // it says exactly what the guard says when the opening is really cut
    const cutFor = structuredClone(doc);
    newOpening(cutFor, wall.id, { distanceAlongWall: 2.5, width: 0.9, height: 2.1, sillHeight: 0 });
    expect(rejectionMessage(newErrors(doc, cutFor))).toBe(ask(2.5, 0.9, 2.1, 0));
    // a wall that butts into the spot
    addWall(doc, { storyId: "story-1", start: { x: 2.5, z: 0 }, end: { x: 2.5, z: 3 } });
    expect(ask(2.5, 0.6, 0.6, 1)).toMatch(/Wall 2 ends on Opening 2 in Wall 1: a wall cannot butt into an opening/);
  });

  it("the unit must fit the rough opening that was cut for it", () => {
    const { doc, wall } = setup();
    const win = cut(doc, wall.id, "window", 1.5, 1, 1, 0.9);
    win.window!.unitWidth = 1.1;
    expect(codes(errors(doc))).toEqual([`${win.id} unit-size`]);
    win.window!.unitWidth = 0.98;
    const door = cut(doc, wall.id, "door", 3.5, 0.9, 2.05, 0);
    expect(errors(doc)).toEqual([]);
    door.door!.frame.sidelight = "left"; // without refitting the leaf, the sidelight no longer fits
    expect(codes(errors(doc))).toEqual([`${door.id} unit-size`]);
  });

  it("a niche stops inside the wall", () => {
    const { doc, wall } = setup();
    const niche = cut(doc, wall.id, "niche", 2.5, 0.4, 0.5, 1);
    expect(errors(doc)).toEqual([]);
    niche.niche!.depth = wall.thickness;
    expect(errors(doc)[0]).toMatchObject({ code: "niche-depth" });
    expect(errors(doc)[0].message).toMatch(/Niche 1 is a recess: its depth must be less than the thickness of Wall 1/);
  });
});

describe("rules: a wall cannot butt into an opening", () => {
  const tee = (x: number) => {
    const { doc, wall } = setup();
    const win = cut(doc, wall.id, "window", 2.5, 1, 1, 0.9);
    const other = addWall(doc, { storyId: "story-1", start: { x, z: 0 }, end: { x, z: 3 } });
    return { doc, wall, win, other };
  };

  it("a wall that ends on another wall inside one of its openings is an error on the opening", () => {
    const { doc, wall, win, other } = tee(2.5);
    expect(errors(doc)).toEqual([{
      elementId: win.id, severity: "error", code: `wall-into-opening:${other.id}`, relatedIds: [other.id, wall.id],
      message: "Wall 2 ends on Window 1 in Wall 1: a wall cannot butt into an opening.",
    }]);
    // it does not matter which end, or that the end stops at the host's face instead of its centerline
    [other.start, other.end] = [{ x: 2.9, z: -3 }, { x: 2.9, z: -wall.thickness / 2 }];
    expect(codes(errors(doc))).toEqual([`${win.id} wall-into-opening:${other.id}`]);
    other.end = { x: 2.9, z: -wall.thickness / 2 - 0.05 }; // stops short of the wall: not a junction
    expect(errors(doc)).toEqual([]);
  });

  it("the studs beside the opening count; solid wall right beside them is fine", () => {
    const half = 4.5 * IN / 2, studs = 3 * IN; // Wall 2's body is 4 1/2 in wide; a king and a jack stud stand beside the window
    expect(errors(tee(3 + studs + half + 0.001).doc)).toEqual([]);
    expect(errors(tee(3 + studs + half - 0.01).doc).map((p) => p.code)).toEqual(["wall-into-opening:wall-2"]);
    expect(errors(tee(2 - studs - half - 0.001).doc)).toEqual([]);
    // a wall that crosses the corner region or runs in line is not this rule's business
    const { doc } = tee(4);
    expect(errors(doc)).toEqual([]);
  });

  it("heights count: a low wall under a high window does not touch it; a niche only blocks its own face", () => {
    const { doc, wall, win, other } = tee(2.5);
    win.sillHeight = 1.3; win.height = 0.6; fitUnitToRough(win);
    other.height = 1.2;
    expect(errors(doc)).toEqual([]);
    other.height = 1.4;
    expect(errors(doc).length).toBe(1);
    other.height = 2.4;
    setOpeningType(doc, win, "niche"); // on the interior face
    const onInteriorSide = wall.exteriorSide === "right" ? -3 : 3;
    other.end = { x: 2.5, z: onInteriorSide };
    expect(errors(doc).map((p) => p.message)).toEqual(["Wall 2 ends on Niche 1 in Wall 1: a wall cannot butt into an opening."]);
    other.end = { x: 2.5, z: -onInteriorSide };
    expect(errors(doc)).toEqual([]);
  });

  it("the guard refuses moving or drawing the wall there, and cutting the opening there", () => {
    const editor = new Editor();
    const host = addWall(editor.doc, { storyId: editor.activeStoryId, start: { x: 0, z: 0 }, end: { x: 5, z: 0 } });
    const door = cut(editor.doc, host.id, "door", 1, 0.9, 2.05, 0);
    const other = addWall(editor.doc, { storyId: editor.activeStoryId, start: { x: 3, z: 0 }, end: { x: 3, z: 3 } });
    expect(editor.documentChanged()).toBe(true);
    moveElement(editor.doc.elements.find((e) => e.id === other.id)!, -2, 0);
    expect(editor.documentChanged()).toBe(false);
    expect(editor.lastRejection).toBe("Wall 2 ends on Door 1 in Wall 1: a wall cannot butt into an opening.");
    expect((editor.doc.elements.find((e) => e.id === other.id) as any).start).toEqual({ x: 3, z: 0 });
    addWall(editor.doc, { storyId: editor.activeStoryId, start: { x: 1.2, z: -2 }, end: { x: 1.2, z: 0 } });
    expect(editor.documentChanged()).toBe(false);
    expect(editor.lastRejection).toBe("Wall 3 ends on Door 1 in Wall 1: a wall cannot butt into an opening.");
    newOpening(editor.doc, host.id, { distanceAlongWall: 3.2, width: 0.8, height: 1, sillHeight: 0.9 });
    expect(editor.documentChanged()).toBe(false);
    expect(editor.lastRejection).toBe("Wall 2 ends on Opening 2 in Wall 1: a wall cannot butt into an opening.");
    expect(editor.doc.elements.map((e) => e.id)).toEqual([host.id, door.id, other.id]);
  });
});

describe("rules: trim extents and narrow door leaves", () => {
  it("trim that runs between two distances runs forward, within its wall", () => {
    const { doc, wall } = setup();
    const trim = newTrim(doc, wall.id, "baseboard", "interior");
    expect(documentProblems(doc)).toEqual([]);
    trim.extent = { mode: "between", from: 1, to: 4 };
    expect(documentProblems(doc)).toEqual([]);
    trim.extent = { mode: "between", from: 0, to: 5 };
    expect(documentProblems(doc)).toEqual([]);
    trim.extent = { mode: "between", from: 3, to: 2 };
    expect(errors(doc)).toEqual([{ elementId: trim.id, severity: "error", code: "trim-extent", relatedIds: [wall.id],
      message: "Baseboard 1: its extent must end after it starts (it runs from 3 m to 2 m)." }]);
    expect(fileErrors(doc)).toMatch(/extent\.to must be more than extent\.from/);
    trim.extent = { mode: "between", from: 2, to: 2 };
    expect(errors(doc).length).toBe(1);
    trim.extent = { mode: "between", from: -0.5, to: 2 };
    expect(errors(doc)[0].message).toBe("Baseboard 1: its extent (from -0.5 m to 2 m) must stay within Wall 1, which runs from 0 m to 5 m.");
    expect(fileErrors(doc)).toMatch(/extent\.from must be 0 or more/);
    trim.extent = { mode: "between", from: 1, to: 5.2 };
    expect(errors(doc)[0].message).toBe("Baseboard 1: its extent (from 1 m to 5.2 m) must stay within Wall 1, which runs from 0 m to 5 m.");
    expect(fileErrors(doc)).toMatch(/extent\.to must be no more than the length of its wall \(5\)/);
    trim.extent = { mode: "whole-wall", from: 3, to: 2 }; // the distances only count for "between"
    expect(documentProblems(doc)).toEqual([]);
    expect(fileErrors(doc)).toBe("");
  });

  it("a door leaf narrower than 18 in is flagged, not refused", () => {
    const { doc, wall } = setup();
    setLengthFormatter((m) => `${Math.round(m / IN)} in`);
    const door = cut(doc, wall.id, "door", 2, 38 * IN, 82 * IN, 0);
    expect(documentProblems(doc)).toEqual([]);
    door.door!.frame.sidelight = "both"; fitUnitToRough(door);
    expect(documentProblems(doc)).toEqual([{ elementId: door.id, severity: "warning", code: "door-narrow-leaf", relatedIds: [wall.id],
      message: "Door 1's leaf is only 11 in wide with these sidelights." }]);
    door.door!.frame.sidelight = "left"; fitUnitToRough(door);
    expect(documentProblems(doc)).toEqual([]); // 23 1/4 in
    door.width = 30 * IN; fitUnitToRough(door);
    expect(warnings(doc).map((p) => p.message)).toEqual(["Door 1's leaf is only 15 in wide with this sidelight."]);
    door.door!.frame.sidelight = "none"; door.width = 19 * IN; fitUnitToRough(door);
    expect(warnings(doc).map((p) => p.message)).toEqual(["Door 1's leaf is only 17 in wide."]);
  });
});

describe("rules: openings do not share space", () => {
  it("two rough openings cannot overlap; the message offers a transom or sidelight", () => {
    const { doc, wall } = setup();
    const door = cut(doc, wall.id, "door", 2, 0.9, 2.05, 0);
    const win = cut(doc, wall.id, "window", 2.6, 1, 1, 0.9);
    const found = errors(doc);
    expect(codes(found)).toEqual([`${door.id} opening-overlap:${win.id}`, `${win.id} opening-overlap:${door.id}`]);
    expect(found[0].message).toBe("Door 1 overlaps Window 2 in Wall 1: two rough openings cannot occupy the same space. For a transom or sidelight, turn it on in the door's Frame & Accessories instead.");
    expect(problemsFor(doc, wall.id).length).toBe(2); // the wall is involved in both
  });

  it("the hint fits what overlaps: a door's glass belongs to the door, two windows are one window split under Layout", () => {
    const { doc, wall } = setup();
    cut(doc, wall.id, "window", 2, 1, 1, 0.9);
    const b = cut(doc, wall.id, "window", 2.6, 1, 1, 0.9);
    expect(errors(doc)[0].message).toBe("Window 1 overlaps Window 2 in Wall 1: two rough openings cannot occupy the same space. To combine them, make one window and split it under Layout.");
    b.distanceAlongWall = 3.05;
    expect(errors(doc)[0].message).toMatch(/^Window 1 is too close to Window 2 in Wall 1: .* for their studs\. To combine them, make one window and split it under Layout\.$/);
    setOpeningType(doc, b, "unlisted");
    b.distanceAlongWall = 2.6;
    expect(errors(doc)[0].message).toBe("Window 1 overlaps Opening 2 in Wall 1: two rough openings cannot occupy the same space.");
    // a window that used to be a door is a window: the stored door does not bring the door's hint back
    setOpeningType(doc, b, "door"); setOpeningType(doc, b, "window");
    expect(errors(doc)[0].message).toMatch(/under Layout\.$/);
  });

  it("side by side they need room for their studs between them (shared king studs, own jack studs)", () => {
    const { doc, wall } = setup(); // 2 jacks + 1 king = 4 1/2 in
    cut(doc, wall.id, "window", 1.5, 1, 1, 0.9);
    const b = cut(doc, wall.id, "window", 2.5 + 4.5 * IN, 1, 1, 0.9);
    expect(errors(doc)).toEqual([]);
    b.distanceAlongWall -= 0.02;
    expect(errors(doc)[0].message).toMatch(/Window 1 is too close to Window 2 in Wall 1: two rough openings need 0\.114 m between them for their studs/);
    // one above the other is fine when the lower one's header fits between
    b.distanceAlongWall = 1.5; b.sillHeight = 2.0; b.height = 0.3; fitUnitToRough(b);
    expect(errors(doc)).toEqual([]);
    b.sillHeight = 1.91; // now it sits in the first window's header
    expect(errors(doc).length).toBe(2);
  });

  it("through-openings and recesses affect different depths", () => {
    const { doc, wall } = setup();
    const a = cut(doc, wall.id, "niche", 2, 0.4, 0.4, 1);
    const b = cut(doc, wall.id, "niche", 2.1, 0.4, 0.4, 1.1);
    expect(codes(errors(doc))).toEqual([`${a.id} opening-overlap:${b.id}`, `${b.id} opening-overlap:${a.id}`]); // same face
    b.niche!.face = "exterior";
    a.niche!.depth = b.niche!.depth = 1.5 * IN; // back to back, 3 in of a 4 1/2 in wall: they do not meet
    expect(errors(doc)).toEqual([]);
    b.niche!.depth = 3.25 * IN;
    expect(errors(doc)[0].message).toMatch(/Niche 1 and Niche 2 are back to back in Wall 1 and their depths meet inside it/);
    // a window cuts through the wall: no niche can share its space, whatever its depth
    b.niche!.depth = 1.5 * IN;
    cut(doc, wall.id, "window", 2.2, 0.6, 0.6, 1);
    expect(errors(doc).some((p) => /Niche 1 overlaps Window 3 in Wall 1: two openings cannot occupy the same space\./.test(p.message))).toBe(true);
  });
});

describe("rules: fixtures", () => {
  it("a fixture cannot be in an opening or in the edge band", () => {
    const { doc, wall } = setup();
    const win = cut(doc, wall.id, "window", 2.5, 1, 1, 0.9);
    const a = newFixture(doc, wall.id, "interior", "single-pole-switch", 2.5, 1.2);
    const b = newFixture(doc, wall.id, "interior", "duplex-receptacle", 0.05, 0.4);
    expect(codes(errors(doc))).toEqual([`${a.id} fixture-opening:${win.id}`, `${b.id} fixture-edge`]);
    expect(errors(doc)[0].message).toBe("Single-Pole Switch 1 would be in or right beside Window 1 in Wall 1: a fixture needs solid wall behind it (keep its edge 0.102 m from the opening).");
    expect(errors(doc)[1].message).toMatch(/Duplex Receptacle 2 would be too close to an edge of Wall 1.*keep its edge 0\.102 m away/);
  });

  it("the edge band and the openings are measured to the fixture's edge, turned with it", () => {
    const { doc, wall } = setup();
    const m = 4 * IN, f = newFixture(doc, wall.id, "interior", "duplex-receptacle", m + (2.75 * IN) / 2, 1); // its left edge exactly 4 in from the wall's start
    expect(errors(doc)).toEqual([]);
    f.rotation = 90; // turned, it is 4 1/2 in wide: now too close
    expect(codes(errors(doc))).toEqual([`${f.id} fixture-edge`]);
    f.distanceAlongWall = m + (4.5 * IN) / 2;
    expect(errors(doc)).toEqual([]);
  });

  it("a fixture cannot sit on trim or on a door's casing - whichever of the two comes second is refused", () => {
    const { doc, wall } = setup();
    const outlet = newFixture(doc, wall.id, "interior", "duplex-receptacle", 1, 16 * IN);
    expect(errors(doc)).toEqual([]);
    const base = newTrim(doc, wall.id, "baseboard", "interior"); // 5 1/2 in: the receptacle's plate starts at 13 3/4 in
    expect(errors(doc)).toEqual([]);
    const before = structuredClone(doc);
    base.height = 14 * IN;
    expect(codes(errors(doc))).toEqual([`${outlet.id} fixture-trim:${base.id}`]);
    expect(errors(doc)[0]).toMatchObject({ relatedIds: [base.id, wall.id], message: "Duplex Receptacle 1 would sit on Baseboard 1 in Wall 1: a fixture cannot be mounted on trim." });
    expect(rejectionMessage(newErrors(before, doc))).toMatch(/^Duplex Receptacle 1 would sit on Baseboard 1/);
    base.height = 5.5 * IN;
    newTrim(doc, wall.id, "wainscot", "exterior"); // the other face: no matter
    expect(errors(doc)).toEqual([]);
    const wainscot = newTrim(doc, wall.id, "wainscot", "interior");
    expect(errors(doc)).toEqual([]); // a receptacle may sit on wainscoting's paneling
    outlet.elevation = 36 * IN + 1.5 * IN; // but not on its cap rail
    expect(codes(errors(doc))).toEqual([`${outlet.id} fixture-trim:${wainscot.id}`]);
    wainscot.extent = { mode: "between", from: 2, to: 5 }; // not where the receptacle is
    expect(errors(doc)).toEqual([]);
    outlet.elevation = 16 * IN;
    const door = cut(doc, wall.id, "door", 1.65, 0.9, 2.05, 0); // its rough opening starts at 1.2: more than 4 in from the plate
    wainscot.extent.from = 3;
    expect(errors(doc)).toEqual([]);
    door.door!.frame.casing.width = 8 * IN;
    expect(codes(errors(doc))).toEqual([`${outlet.id} fixture-casing:${door.id}`]);
    expect(errors(doc)[0].message).toBe("Duplex Receptacle 1 would sit on the casing of Door 1 in Wall 1: a fixture cannot be mounted on trim.");
  });
});

describe("rules: movement needs clearance (warnings)", () => {
  it("doorSweep is the sector a hinged leaf sweeps, on the face it swings toward", () => {
    const { doc, wall } = setup(); // runs +X; interior face on the right (+Z)
    const o = cut(doc, wall.id, "door", 2, 1, 2.05, 0);
    o.door!.unitWidth = 0.9;
    const [sweep] = doorSweep(doc, o);
    const half = wall.thickness / 2;
    expect(sweep).toMatchObject({ kind: "swing", radius: 0.9, inWall: false });
    expect(sweep.pivot.x).toBeCloseTo(1.55, 6); expect(sweep.pivot.z).toBeCloseTo(half, 6);   // hinge: left seen from the interior
    expect(sweep.from.x).toBeCloseTo(2.45, 6); expect(sweep.from.z).toBeCloseTo(half, 6);     // closed
    expect(sweep.to.x).toBeCloseTo(1.55, 6); expect(sweep.to.z).toBeCloseTo(half + 0.9, 6);   // open 90 degrees, into the room
    o.door!.swing = "exterior";
    expect(doorSweep(doc, o)[0].to.z).toBeCloseTo(-half - 0.9, 6);
    o.door!.leaves = "pair-equal";
    expect(doorSweep(doc, o).map((s) => +s.radius.toFixed(3))).toEqual([0.45, 0.45]);
    o.door!.leaves = "panel-fixed";
    expect(doorSweep(doc, o)).toHaveLength(1); // the fixed panel sweeps nothing
    o.door!.leaves = "single"; o.door!.operation = "pocket"; syncDoorMovement(o.door!);
    expect(doorSweep(doc, o)[0]).toMatchObject({ kind: "slide", inWall: true });
    expect(doorSweep(doc, o)[0].to.x).toBeCloseTo(3.35, 6);
  });

  it("a door that would swing into another wall is flagged, naming both", () => {
    const { doc, wall } = setup();
    const o = cut(doc, wall.id, "door", 2, 1, 2.05, 0);
    expect(warnings(doc)).toEqual([]);
    const other = addWall(doc, { storyId: "story-1", start: { x: 2, z: 0.5 }, end: { x: 2, z: 3 } }); // stands in the swing
    expect(warnings(doc)).toEqual([{ elementId: o.id, severity: "warning", code: `sweep-wall:${other.id}`, relatedIds: [other.id], message: "Door 1 cannot swing open all the way: it would hit Wall 2." }]);
    o.door!.swing = "exterior"; // the other way is clear
    expect(warnings(doc)).toEqual([]);
    expect(errors(doc)).toEqual([]); // flags never block
  });

  it("a door that opens flat against a wall at the corner is fine", () => {
    const { doc, wall } = setup();
    addWall(doc, { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: 0, z: 3 } });
    const o = cut(doc, wall.id, "door", 0.75, 0.9, 2.05, 0); // hinge 0.3 m from the corner
    expect(documentProblems(doc)).toEqual([]);
    o.door!.movement.maxTravel = 170; // folded right back it would go through that wall
    expect(warnings(doc).map((p) => p.code)).toEqual(["sweep-wall:wall-2"]);
  });

  it("two doors whose swings cross are flagged on both", () => {
    const { doc, wall } = setup();
    const a = cut(doc, wall.id, "door", 1.2, 0.9, 2.05, 0);
    const b = cut(doc, wall.id, "door", 2.6, 0.9, 2.05, 0);
    expect(warnings(doc)).toEqual([]); // both hinged on the left: the arcs miss each other
    a.door!.hingeSide = "right"; syncDoorMovement(a.door!);
    b.door!.movement.maxTravel = 180;
    expect(codes(warnings(doc))).toEqual([`${a.id} sweep-door:${b.id}`, `${b.id} sweep-door:${a.id}`]);
  });

  it("a casement sash swings outward; an awning projects outward", () => {
    const { doc, wall } = setup("exterior"); // exterior on the left (-Z)
    const o = cut(doc, wall.id, "window", 2.5, 1, 1, 0.9);
    expect(sashSweep(doc, o)).toEqual([]); // fixed
    o.window!.preset = "casement";
    o.window!.layout.sections[0].operable = true;
    o.window!.movement = { axis: "hinge-left", maxTravel: 90, openPercent: 0 };
    const [sweep] = sashSweep(doc, o);
    expect(sweep.to.z).toBeLessThan(-wall.thickness / 2 - 0.9); // out past the exterior face
    const blocker = addWall(doc, { storyId: "story-1", start: { x: 2.2, z: -0.4 }, end: { x: 2.2, z: -3 } });
    expect(warnings(doc).map((p) => p.code)).toContain(`sweep-wall:${blocker.id}`);
    o.window!.movement = { axis: "hinge-top", maxTravel: 45, openPercent: 0 };
    expect(sashSweep(doc, o)[0].polygon).toHaveLength(4);
  });

  it("a pocket door's cavity is reserved: a fixture or opening there, or a wall too short for it, is flagged", () => {
    const { doc, wall } = setup();
    const o = cut(doc, wall.id, "door", 2, 1, 2.05, 0);
    o.door!.operation = "pocket"; o.door!.slideDirection = "right"; syncDoorMovement(o.door!);
    expect(warnings(doc)).toEqual([]);
    const outlet = newFixture(doc, wall.id, "exterior", "duplex-receptacle", 3, 0.4); // either face: the pocket is inside the wall
    expect(warnings(doc)).toEqual([{
      elementId: o.id, severity: "warning", code: `pocket-fixture:${outlet.id}`, relatedIds: [outlet.id, wall.id],
      message: "Duplex Receptacle 1 is mounted where Door 1 slides into its pocket: its box and its wiring or piping would block the door.",
    }]);
    outlet.distanceAlongWall = 4;
    const win = cut(doc, wall.id, "window", 3.3, 0.5, 0.5, 1.2);
    expect(warnings(doc).map((p) => p.code)).toEqual([`pocket-opening:${win.id}`]);
    win.distanceAlongWall = 4.5;
    o.door!.slideDirection = "left"; o.distanceAlongWall = 1;
    expect(warnings(doc).map((p) => p.code)).toEqual(["pocket-past-end"]);
  });

  it("polygonsOverlap", () => {
    const square = (x: number, z: number, s: number) => [{ x, z }, { x: x + s, z }, { x: x + s, z: z + s }, { x, z: z + s }];
    expect(polygonsOverlap(square(0, 0, 1), square(0.5, 0.5, 1))).toBe(true);
    expect(polygonsOverlap(square(0, 0, 1), square(2, 0, 1))).toBe(false);
    expect(polygonsOverlap(square(0, 0, 3), square(1, 1, 1))).toBe(true); // one inside the other
  });
});

describe("the guard: an edit that introduces an error is refused", () => {
  it("newErrors only blames a change for the errors it introduced", () => {
    const { doc, wall } = setup();
    const o = cut(doc, wall.id, "window", 0.2, 1, 1, 0.9); // already wrong
    const before = structuredClone(doc);
    wall.hot = true;
    expect(newErrors(before, doc)).toEqual([]);
    o.distanceAlongWall = 0.3; // still wrong, but no worse: fixing step by step is allowed
    expect(newErrors(before, doc)).toEqual([]);
    o.height = 3;
    expect(newErrors(before, doc).map((p) => p.code)).toEqual(["opening-top"]);
    expect(rejectionMessage(newErrors(before, doc))).toMatch(/^Window 1 does not fit in Wall 1/);
  });

  const editorWith = () => {
    const editor = new Editor();
    const wall = addWall(editor.doc, { storyId: editor.activeStoryId, start: { x: 0, z: 0 }, end: { x: 5, z: 0 } });
    const win = cut(editor.doc, wall.id, "window", 4, 1, 1, 0.9);
    expect(editor.documentChanged()).toBe(true);
    const events: string[] = [];
    for (const event of ["rejected", "restore", "document"] as const) editor.on(event, () => events.push(event));
    return { editor, wallId: wall.id, winId: win.id, events, wall: () => editor.doc.elements.find((e) => e.id === wall.id) as any };
  };

  it("shortening a wall so that an opening no longer fits is refused, naming the opening, and the document is put back", () => {
    const { editor, wall, events } = editorWith();
    setWallLength(wall(), 4.4);
    expect(editor.documentChanged()).toBe(false);
    expect(editor.lastRejection).toBe("Window 1 does not fit in Wall 1: it would extend past the wall's end.");
    expect(events).toEqual(["restore", "document", "rejected"]);
    expect(wall().end).toEqual({ x: 5, z: 0 }); // as it was
    expect(editor.undo()).toBe(true); // the refused edit left no step behind: this undoes adding the wall
    expect(editor.doc.elements).toEqual([]);
  });

  it("covers every edit path: story height, a new opening, a moved one, an assembly that thickens a neighbor", () => {
    const { editor, wall, wallId, winId } = editorWith();
    setStoryWallHeight(editor.doc, editor.activeStoryId, 1.8);
    expect(editor.documentChanged()).toBe(false);
    expect(editor.lastRejection).toMatch(/Window 1 does not fit in Wall 1: it would extend above the wall's top/);
    expect(wall().height).toBe(2.4);

    newOpening(editor.doc, wallId, { distanceAlongWall: 4.2, width: 0.6, height: 0.6, sillHeight: 1 });
    expect(editor.documentChanged()).toBe(false);
    expect(editor.lastRejection).toMatch(/^Opening 2 overlaps Window 1 in Wall 1: two rough openings cannot occupy the same space\.$/);
    expect(editor.doc.elements).toHaveLength(2);

    (editor.doc.elements.find((e) => e.id === winId) as any).distanceAlongWall = 2;
    expect(editor.documentChanged()).toBe(true); // a fine edit goes through

    // a wall drawn to this wall's end, thick enough to swallow the window's studs, is refused too
    (editor.doc.elements.find((e) => e.id === winId) as any).distanceAlongWall = 4.36;
    expect(editor.documentChanged()).toBe(true);
    const other = addWall(editor.doc, { storyId: editor.activeStoryId, start: { x: 5, z: 0 }, end: { x: 5, z: 3 }, wallType: "exterior" });
    expect(editor.documentChanged()).toBe(false);
    expect(editor.lastRejection).toMatch(/Window 1 does not fit in Wall 1: it would run into the corner with Wall 2/);
    expect(editor.doc.elements.some((e) => e.id === other.id)).toBe(false);
  });

  it("thickness is derived before every check and every step", () => {
    const { editor, wall } = editorWith();
    wall().thickness = 3;
    applyAssembly(wall(), "int-2x6-plumbing");
    wall().thickness = 3; // whatever was typed
    expect(editor.documentChanged()).toBe(true);
    expect(wall().thickness).toBeCloseTo(6.5 * IN, 9);
  });
});

describe("rules: casements side by side swing away from each other", () => {
  it("sashSweep hinges each casement of a multi-section window on its outer edge", () => {
    const { doc, wall } = setup("exterior"); // runs +X; exterior on the left (-Z); seen from the interior, left is toward the wall's end
    const o = cut(doc, wall.id, "window", 2.5, 1.2, 1, 0.6);
    applyWindowPreset(o, "casement");
    o.window!.unitWidth = 1.2;
    o.window!.layout.sections = [{ proportion: 1, operable: true }, { proportion: 1, operable: false }, { proportion: 1, operable: true }];
    const sweeps = sashSweep(doc, o);
    expect(sweeps).toHaveLength(2);
    const xs = sweeps.map((s) => Number(s.pivot.x.toFixed(6))).sort();
    expect(xs).toEqual([1.9, 3.1]); // the two outer edges of the unit
    for (const s of sweeps) expect(s.radius).toBeCloseTo(0.4, 6);
    // a single casement keeps the side it was given
    o.window!.layout.sections = [{ proportion: 1, operable: true }];
    o.window!.movement.axis = "hinge-right";
    const [one] = sashSweep(doc, o);
    o.window!.movement.axis = "hinge-left";
    const [other] = sashSweep(doc, o);
    expect(Math.abs(one.pivot.x - other.pivot.x)).toBeCloseTo(1.2, 6);
  });
});
