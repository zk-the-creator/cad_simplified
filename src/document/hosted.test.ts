// Openings, trim and fixtures: their catalogs and the functions that make and place them.
import { describe, it, expect } from "vitest";
import { addWall, createDocument, parseDocument, serializeDocument } from "./document";
import { documentProblems } from "./rules";
import {
  CASING_PROFILES, CASING_STYLE_LABELS, DOOR_HANDLE_LABELS, DOOR_LEAF_DESIGN_LABELS, DOOR_LEAVES_LABELS, DOOR_OPERATION_LABELS, FRAME_MATERIALS,
  GLAZING_LABELS, HARDWARE_OPTIONS, JAMB_LABELS, LOCKSET_LABELS, OPENING_TYPES, ROUGH_ALLOWANCE, SIDELIGHT_LABELS, THRESHOLD_LABELS, TRANSOM_LABELS,
  WINDOW_PRESETS,
  DOOR_FRAME_COLOR, DOOR_HANDLE_HEIGHT, DOOR_MATERIALS, HARDWARE_FINISHES, doorFrameColor, doorLeafColor, doorLeafPattern, handleHeightOf, hardwareColor, sashHingeAxis,
  applyHardware, applyWindowPreset, casedOf, casingProfile, doorLeaves, doorOf, hardwareOf, nicheOf, fitDoorToRough, framingAllowance, headerDepth,
  newOpening, pocketCavity, roughRect, setOpeningType, syncDoorMovement,
} from "./openings";
import { END_TREATMENT_LABELS, TRIM_APPLICATIONS, TRIM_MATERIALS, TRIM_PROFILES, cutSpan, newTrim, profileOutline, setTrimApplication, trimFootprints, trimRuns, wainscotCapRuns } from "./trim";
import { FIXTURE_EDGE_MARGIN, FIXTURE_TYPES, fixtureExtent, fixtureNoGoRects, fixtureSpot, fixtureSpotProblem, newFixture, normalizeRotation, setFixtureType, syncHotWet } from "./fixtures";
import { removeElement } from "./document";
import { addFinishRegion, swapOrientation, wetAreaDefault } from "./wallTypes";
import type { OpeningType, TrimApplication, TrimProfile, WallType } from "./types";

const IN = 0.0254;
const setup = (type: WallType = "interior", length = 5) => {
  const doc = createDocument();
  const wall = addWall(doc, { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: length, z: 0 }, wallType: type });
  return { doc, wall };
};
const cut = (doc: any, wallId: string, type: OpeningType, at: number, width: number, height: number, sill: number) => {
  const o = newOpening(doc, wallId, { distanceAlongWall: at, width, height, sillHeight: sill });
  setOpeningType(doc, o, type);
  return o;
};

describe("openings", () => {
  it("a new opening is unlisted: only the rough opening", () => {
    const { doc, wall } = setup();
    const o = newOpening(doc, wall.id, { distanceAlongWall: 2, width: 1, height: 1.2, sillHeight: 0.9 });
    expect(o).toMatchObject({ id: "opening-1", kind: "opening", type: "unlisted", name: "Opening 1", wallId: wall.id });
    expect(o.window ?? o.door ?? o.cased ?? o.passage ?? o.niche).toBeUndefined();
    expect(roughRect(o)).toEqual({ left: 1.5, right: 2.5, bottom: 0.9, top: 2.1 });
    expect(doc.elements).toContain(o);
  });

  it("has the six types the inspector lists, with section headings", () => {
    expect(Object.keys(OPENING_TYPES)).toEqual(["unlisted", "window", "door", "cased-opening", "passage", "niche"]);
    expect(Object.values(OPENING_TYPES).map((t) => t.plural)).toEqual(["Unlisted", "Windows", "Doors", "Cased Openings", "Untrimmed Passages", "Niches"]);
  });

  it("choosing Window gives a unit smaller than the rough opening, and leaves the hole where it was cut", () => {
    const { doc, wall } = setup();
    const o = cut(doc, wall.id, "window", 2, 1, 1.2, 0.9);
    expect(o).toMatchObject({ type: "window", name: "Window 1", sillHeight: 0.9, height: 1.2 });
    expect(o.window!.unitWidth).toBeCloseTo(1 - ROUGH_ALLOWANCE, 6);
    expect(o.window!.unitHeight).toBeCloseTo(1.2 - ROUGH_ALLOWANCE, 6);
    expect(o.window).toMatchObject({ preset: "fixed", glazing: "clear", grille: "none", movement: { axis: "none" } });
    expect(FRAME_MATERIALS[o.window!.frame.material]).toBeDefined();
  });

  it("a door, cased opening or passage starts at the floor: the hole is extended down, keeping its top", () => {
    for (const type of ["door", "cased-opening", "passage"] as const) {
      const { doc, wall } = setup();
      const o = cut(doc, wall.id, type, 2, 0.9, 1.2, 0.9);
      expect([o.sillHeight, o.height], type).toEqual([0, 2.1]);
    }
    const { doc, wall } = setup();
    expect(cut(doc, wall.id, "niche", 2, 0.4, 0.6, 1).sillHeight).toBe(1);
  });

  it("changing the type swaps the options in use; the ones it leaves stay stored", () => {
    const { doc, wall } = setup();
    const o = cut(doc, wall.id, "door", 2, 0.9, 2.05, 0);
    expect(o.door).toBeDefined();
    setOpeningType(doc, o, "cased-opening");
    expect([doorOf(o), o.type, o.name]).toEqual([undefined, "cased-opening", "Cased Opening 1"]);
    expect(o.door).toBeDefined(); // kept for when it is a door again
    expect(o.cased).toMatchObject({ jamb: "flat", casing: { interior: "colonial", exterior: "colonial" } });
    expect(TRIM_MATERIALS[o.cased!.jambMaterial]).toBeDefined();
    setOpeningType(doc, o, "passage");
    expect([casedOf(o), o.passage?.cornerFinish]).toEqual([undefined, "square-bead"]);
    setOpeningType(doc, o, "niche");
    expect(o.niche!.depth).toBeLessThan(wall.thickness);
    setOpeningType(doc, o, "unlisted");
    expect([nicheOf(o), o.name]).toEqual([undefined, "Opening 1"]);
    expect(doorLeaves(wall, o)).toEqual([]); // a stored door is not a door
  });

  it("window -> door -> window brings the same window back, in the hole it had", () => {
    const { doc, wall } = setup();
    const o = cut(doc, wall.id, "window", 2, 1, 1.2, 0.9);
    applyWindowPreset(o, "casement");
    o.window!.unitWidth = 0.8; o.window!.grille = "colonial"; o.treatment.sill = "drywall";
    const asWindow = structuredClone({ window: o.window, treatment: o.treatment });
    setOpeningType(doc, o, "door");
    expect([o.sillHeight, o.height]).toEqual([0, 2.1]);
    o.door!.operation = "pocket"; syncDoorMovement(o.door!);
    const asDoor = structuredClone(o.door);
    setOpeningType(doc, o, "window");
    expect([o.sillHeight, o.height, o.width]).toEqual([0.9, 1.2, 1]);
    expect({ window: o.window, treatment: o.treatment }).toEqual(asWindow);
    const loaded = parseDocument(serializeDocument(doc));
    expect(loaded.ok && loaded.doc.elements.find((e) => e.id === o.id)).toEqual(o); // a file may carry them all
    setOpeningType(doc, o, "door");
    expect([o.sillHeight, o.height]).toEqual([0, 2.1]);
    expect(o.door).toEqual(asDoor);
    // a hole that was resized meanwhile is kept as it is now, and the unit is fitted to it again - its other settings stay
    o.width = 0.8; fitDoorToRough(o);
    setOpeningType(doc, o, "window");
    expect([o.sillHeight, o.height, o.width]).toEqual([0, 2.1, 0.8]);
    expect(o.window).toMatchObject({ preset: "casement", grille: "colonial" });
    expect(o.window!.unitWidth).toBeCloseTo(0.8 - 0.5 * IN, 9);
    expect(o.window!.unitHeight).toBeCloseTo(2.1 - 0.5 * IN, 9);
    expect(documentProblems(doc)).toEqual([]);
  });

  it("window presets say how the sashes are arranged and move; hardware is a separate choice", () => {
    expect(Object.keys(WINDOW_PRESETS)).toEqual(["fixed", "single-hung", "double-hung", "slider", "casement", "awning"]);
    const { doc, wall } = setup();
    const o = cut(doc, wall.id, "window", 2, 1, 1.2, 0.9);
    applyWindowPreset(o, "double-hung");
    expect(o.window).toMatchObject({ preset: "double-hung", layout: { direction: "rows" }, movement: { axis: "slide-up" } });
    expect(o.window!.layout.sections.map((s) => s.operable)).toEqual([true, true]);
    o.window!.latch = "double-cam"; // "double latch" is hardware...
    expect(o.window!.preset).toBe("double-hung"); // ...and has nothing to do with how the sashes move
    applyWindowPreset(o, "single-hung");
    expect(o.window!.layout.sections.map((s) => s.operable)).toEqual([false, true]); // top fixed, bottom slides
    applyWindowPreset(o, "casement");
    expect(o.window).toMatchObject({ movement: { axis: "hinge-left", maxTravel: 90 }, handle: "crank", latch: "casement-lock" });
    o.window!.movement.axis = "hinge-right";
    applyWindowPreset(o, "casement");
    expect(o.window!.movement.axis).toBe("hinge-right"); // the hinge side chosen is kept
    applyWindowPreset(o, "awning");
    expect(o.window!.movement.axis).toBe("hinge-top");
    applyWindowPreset(o, "slider");
    expect(o.window).toMatchObject({ layout: { direction: "columns" }, movement: { axis: "slide-right" } });
    applyWindowPreset(o, "fixed");
    expect(o.window).toMatchObject({ movement: { axis: "none", openPercent: 0 }, latch: "none" });
    // the layout can then be edited into one assembly: a wide fixed center with a narrow casement each side
    o.window!.layout = { direction: "columns", sections: [{ proportion: 1, operable: true }, { proportion: 3, operable: false }, { proportion: 1, operable: true }] };
    expect(o.window!.layout.sections).toHaveLength(3);
  });

  it("door catalogs cover what the request lists", () => {
    expect(Object.keys(DOOR_OPERATION_LABELS)).toEqual(["hinged", "sliding", "pocket", "bifold"]);
    expect(Object.keys(DOOR_LEAVES_LABELS)).toEqual(["single", "pair-equal", "pair-unequal", "panel-fixed"]);
    expect(Object.keys(DOOR_LEAF_DESIGN_LABELS)).toEqual(["flush", "paneled", "half-lite", "full-lite"]);
    expect(Object.keys(GLAZING_LABELS)).toEqual(["clear", "frosted", "tinted", "patterned"]);
    for (const record of [THRESHOLD_LABELS, DOOR_HANDLE_LABELS, LOCKSET_LABELS, SIDELIGHT_LABELS]) expect(Object.keys(record).length).toBeGreaterThanOrEqual(4);
    expect(Object.keys(JAMB_LABELS)).toEqual(["flat", "split", "rabbeted"]);
    expect(Object.keys(TRANSOM_LABELS)).toEqual(["none", "fixed", "operable"]);
    expect(Object.keys(CASING_STYLE_LABELS)).toEqual(["none", "colonial", "ranch", "craftsman", "stepped", "flat"]);
    // every casing style but "none" is drawn with a real trim profile
    for (const [style, profile] of Object.entries(CASING_PROFILES)) {
      if (style === "none") expect(profile).toBeNull();
      else expect(Object.keys(TRIM_PROFILES)).toContain(profile);
    }
    expect(casingProfile("colonial")).toBe("decorative");
    expect(casingProfile("none")).toBeNull();
  });

  it("a new door and cased opening get a flat jamb, Colonial casing on both faces and no transom", () => {
    const { doc, wall } = setup();
    const door = cut(doc, wall.id, "door", 2, 0.9, 2.05, 0);
    expect(door.door!.frame).toMatchObject({ jamb: "flat", casing: { interior: "colonial", exterior: "colonial" }, transom: "none" });
    const cased = cut(doc, wall.id, "cased-opening", 4, 0.9, 2.05, 0);
    expect(cased.cased).toMatchObject({ jamb: "flat", casing: { interior: "colonial", exterior: "colonial" } });
    expect((cased.cased!.casing as any).profile).toBeUndefined();
  });

  it("hardware is offered as handle + lockset combinations; a door's own pair maps to the nearest one", () => {
    expect(HARDWARE_OPTIONS.map((o) => o.value)).toEqual([
      "lever-passage", "lever-privacy", "lever-keyed", "knob-passage", "knob-privacy", "knob-keyed", "handleset-keyed", "pull-dummy", "flush-pull", "none",
    ]);
    for (const o of HARDWARE_OPTIONS) {
      expect(DOOR_HANDLE_LABELS[o.handle]).toBeDefined();
      expect(LOCKSET_LABELS[o.lockset]).toBeDefined();
    }
    const { doc, wall } = setup();
    const door = cut(doc, wall.id, "door", 2, 0.9, 2.05, 0).door!;
    expect(hardwareOf(door)).toBe("knob-passage"); // an interior door's default
    applyHardware(door, "handleset-keyed");
    expect([door.frame.handle, door.frame.lockset]).toEqual(["handleset", "deadbolt"]);
    expect(hardwareOf(door)).toBe("handleset-keyed");
    applyHardware(door, "no-such-combination");
    expect(hardwareOf(door)).toBe("handleset-keyed"); // unknown values change nothing
    door.frame.handle = "lever"; door.frame.lockset = "deadbolt"; // not a listed pair: the nearest by handle
    expect(hardwareOf(door)).toBe("lever-passage");
    door.frame.handle = "none"; door.frame.lockset = "privacy";
    expect(hardwareOf(door)).toBe("none");
    applyHardware(door, "flush-pull");
    expect([door.frame.handle, door.frame.lockset]).toEqual(["flush-pull", "dummy"]);
    const entry = cut(setup("exterior").doc, wall.id, "door", 2, 0.9, 2.05, 0);
    expect(entry.door ? hardwareOf(entry.door) : "").toBe("handleset-keyed"); // handleset + keyed entry: nearest is the handleset combination
  });

  it("a door is sized from its rough opening; an entry door gets entry hardware", () => {
    const { doc, wall } = setup("exterior");
    const o = cut(doc, wall.id, "door", 2, 38 * IN, 82.5 * IN, 0);
    expect(o.door!.unitWidth).toBeCloseTo(36 * IN, 6);  // a 3-0 door in a 38 in rough opening
    expect(o.door!.unitHeight).toBeCloseTo(81 * IN, 6);
    expect(o.door!.frame).toMatchObject({ threshold: "adjustable-sill", lockset: "keyed-entry", handle: "handleset" });
    o.door!.frame.sidelight = "both";
    o.door!.frame.transom = "fixed";
    fitDoorToRough(o);
    expect(o.door!.unitWidth).toBeCloseTo((36 - 2 * 12.75) * IN, 6);
    expect(o.door!.unitHeight).toBeCloseTo((81 - 14.75) * IN, 6);
    const inside = setup();
    expect(cut(inside.doc, inside.wall.id, "door", 2, 0.9, 2.05, 0).door!.frame).toMatchObject({ threshold: "none", lockset: "passage" });
  });

  it("movement follows the operation", () => {
    const { doc, wall } = setup();
    const door = cut(doc, wall.id, "door", 2, 0.9, 2.05, 0).door!;
    expect(door.movement).toEqual({ axis: "hinge-left", maxTravel: 90, openPercent: 0 });
    door.hingeSide = "right"; door.movement.openPercent = 40; syncDoorMovement(door);
    expect(door.movement).toEqual({ axis: "hinge-right", maxTravel: 90, openPercent: 40 });
    door.operation = "pocket"; door.slideDirection = "left"; syncDoorMovement(door);
    expect(door.movement).toEqual({ axis: "slide-left", maxTravel: 1, openPercent: 40 });
    door.operation = "bifold"; syncDoorMovement(door);
    expect(door.movement.axis).toBe("fold");
    expect(door.movement.maxTravel).toBe(85);
  });

  it("changing the operation resets the maximum travel, unless the user's own value suits the new one", () => {
    const { doc, wall } = setup();
    const door = cut(doc, wall.id, "door", 2, 0.9, 2.05, 0).door!;
    const to = (operation: typeof door.operation) => { door.operation = operation; syncDoorMovement(door); return door.movement.maxTravel; };
    expect(to("bifold")).toBe(85);  // 90 was only the hinged door's usual swing
    expect(to("hinged")).toBe(90);  // and 85 the bi-fold's
    door.movement.maxTravel = 120;
    door.hingeSide = "right"; syncDoorMovement(door);
    expect(door.movement.maxTravel).toBe(120); // still hinged: kept
    expect(to("bifold")).toBe(85);  // a bi-fold cannot fold 120 degrees
    door.movement.maxTravel = 60;
    expect(to("hinged")).toBe(60);  // the user's own angle, possible for a hinge
    expect(to("sliding")).toBe(1);  // degrees mean nothing to a slide
    door.movement.maxTravel = 0.5;
    expect(to("pocket")).toBe(0.5); // still a slide
    expect(to("hinged")).toBe(90);
    door.movement.maxTravel = 400;
    syncDoorMovement(door);
    expect(door.movement.maxTravel).toBe(90); // never an impossible value
  });

  it("leaves: left and right are as seen from the interior face", () => {
    const { doc, wall } = setup(); // interior face on the right (+Z): its viewer has the wall's start on their left
    const o = cut(doc, wall.id, "door", 2, 1, 2.05, 0);
    const door = o.door!;
    door.unitWidth = 0.9;
    const leaves = () => doorLeaves(wall, o).map((l) => [l.hingeX, l.freeX, l.active, l.moving]);
    expect(leaves()).toEqual([[1.55, 2.45, true, true]]);             // hinged on the left = toward the start
    door.hingeSide = "right";
    expect(leaves()).toEqual([[2.45, 1.55, true, true]]);
    swapOrientation(wall);                                             // seen from the other side, right is toward the start
    expect(leaves()).toEqual([[1.55, 2.45, true, true]]);
    swapOrientation(wall);
    door.leaves = "pair-equal"; door.activeLeaf = "right";
    expect(leaves()).toEqual([[1.55, 2, false, true], [2.45, 2, true, true]]); // each leaf hinged on its own outer edge
    door.leaves = "pair-unequal"; door.activeShare = 0.7;
    expect(doorLeaves(wall, o).map((l) => +l.width.toFixed(3))).toEqual([0.27, 0.63]);
    door.leaves = "panel-fixed";
    expect(doorLeaves(wall, o).map((l) => l.moving)).toEqual([false, true]);
  });

  it("a pocket door's cavity is the stretch of wall its leaf slides into", () => {
    const { doc, wall } = setup();
    const o = cut(doc, wall.id, "door", 2, 1, 2.05, 0);
    o.door!.unitWidth = 0.9;
    expect(pocketCavity(wall, o)).toEqual([]);
    o.door!.operation = "pocket"; o.door!.slideDirection = "right"; syncDoorMovement(o.door!);
    expect(pocketCavity(wall, o)).toEqual([{ from: 2.45, to: 3.35 }]);
    o.door!.slideDirection = "left";
    expect(pocketCavity(wall, o)).toEqual([{ from: 0.65, to: 1.55 }]);
    o.door!.leaves = "pair-equal";
    expect(pocketCavity(wall, o)).toEqual([{ from: 1.1, to: 1.55 }, { from: 2.45, to: 2.9 }]);
  });

  it("framing allowance and header depth come from the wall's framing", () => {
    const { wall } = setup(); // non-bearing: 1 king + 1 jack, flat 2x4 header
    expect(framingAllowance(wall)).toBeCloseTo(3 * IN, 9);
    expect(headerDepth(wall)).toBeCloseTo(1.5 * IN, 9);
    const ext = setup("exterior").wall; // bearing: 1 king + 2 jacks, doubled 2x10
    expect(framingAllowance(ext)).toBeCloseTo(4.5 * IN, 9);
    expect(headerDepth(ext)).toBeCloseTo(9.25 * IN, 9);
    const fdn = setup("foundation").wall;
    expect([framingAllowance(fdn), headerDepth(fdn)]).toEqual([0, 0]); // no studs in concrete
  });
});

describe("trim", () => {
  it("every application, profile and end treatment has a label; sizes are U.S. millwork sizes", () => {
    const applications: TrimApplication[] = ["baseboard", "crown", "casing", "chair-rail", "wainscot", "panel-molding", "batten", "pilaster", "corner-trim", "reveal", "finish-transition"];
    expect(Object.keys(TRIM_APPLICATIONS).sort()).toEqual([...applications].sort());
    expect(Object.keys(TRIM_PROFILES)).toEqual(["square", "eased", "beveled", "stepped", "decorative", "custom"]);
    expect(Object.keys(END_TREATMENT_LABELS)).toEqual(["miter", "butt", "cope", "return"]);
    expect(TRIM_APPLICATIONS.baseboard.defaults).toMatchObject({ height: 5.5 * IN, projection: 0.75 * IN });
    expect(TRIM_APPLICATIONS["chair-rail"].defaults.elevation).toBeCloseTo(36 * IN, 9);
    for (const key of ["painted-wood", "stained-wood", "painted-mdf"]) expect(TRIM_MATERIALS[key]).toBeDefined();
    expect(Object.keys(TRIM_MATERIALS).length).toBeGreaterThanOrEqual(20);
    for (const def of Object.values(TRIM_APPLICATIONS)) expect(TRIM_MATERIALS[def.defaults.material]).toBeDefined();
  });

  it("profile outlines are closed, counter-clockwise polygons inside height x projection", () => {
    const area = (p: [number, number][]) => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + (a[0] * b[1] - b[0] * a[1]) / 2; }, 0);
    for (const profile of Object.keys(TRIM_PROFILES) as TrimProfile[]) {
      const outline = profileOutline(profile, 0.14, 0.019, [[0, 0], [1, 0], [0.5, 0.5], [0, 1]]);
      expect(outline.length, profile).toBeGreaterThanOrEqual(3);
      expect(area(outline), profile).toBeGreaterThan(0);
      expect(area(outline), profile).toBeLessThanOrEqual(0.14 * 0.019 + 1e-9);
      for (const [x, y] of outline) { expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThanOrEqual(0.019 + 1e-9); expect(y).toBeGreaterThanOrEqual(0); expect(y).toBeLessThanOrEqual(0.14 + 1e-9); }
      expect(outline[0]).not.toEqual(outline[outline.length - 1]);
    }
    expect(profileOutline("square", 2, 1)).toEqual([[0, 0], [1, 0], [1, 2], [0, 2]]);
    expect(profileOutline("custom", 2, 1, [[0, 0], [1, 0], [0, 1]])).toEqual([[0, 0], [1, 0], [0, 2]]);
    expect(profileOutline("custom", 2, 1, [[0, 0], [0, 1], [1, 0]])).toEqual([[1, 0], [0, 2], [0, 0]]); // drawn clockwise: turned around
    expect(profileOutline("custom", 2, 1, null)).toEqual(profileOutline("square", 2, 1)); // nothing drawn yet
  });

  it("cutSpan removes blocks from a span", () => {
    expect(cutSpan([0, 5], [[1, 2], [3, 4]])).toEqual([[0, 1], [2, 3], [4, 5]]);
    expect(cutSpan([0, 5], [[-1, 1], [4.5, 9]])).toEqual([[1, 4.5]]);
    expect(cutSpan([0, 5], [[0, 5]])).toEqual([]);
    expect(cutSpan([0, 5], [[2, 2.001]])).toEqual([[0, 2], [2.001, 5]]);
  });

  it("a baseboard runs the whole wall and stops at a door (at its casing), but passes under a window", () => {
    const { doc, wall } = setup();
    const base = newTrim(doc, wall.id, "baseboard", "interior");
    expect(base).toMatchObject({ name: "Baseboard 1", profile: "eased", ends: { start: "miter", end: "miter" }, capsRegionId: null, extent: { mode: "whole-wall" } });
    expect(trimRuns(doc, base)).toEqual([{ from: [0, 0], to: [5, 0] }]);
    cut(doc, wall.id, "window", 4, 0.8, 1, 0.9);
    expect(trimRuns(doc, base)).toEqual([{ from: [0, 0], to: [5, 0] }]);
    const door = cut(doc, wall.id, "door", 2, 1, 2.05, 0);
    const c = door.door!.frame.casing.width;
    expect(trimRuns(doc, base)).toEqual([{ from: [0, 0], to: [+(1.5 - c).toFixed(6), 0] }, { from: [+(2.5 + c).toFixed(6), 0], to: [5, 0] }]);
    door.door!.frame.casing.interior = "none"; // no casing on this face: the baseboard runs up to the hole
    expect(trimRuns(doc, base)).toEqual([{ from: [0, 0], to: [1.5, 0] }, { from: [2.5, 0], to: [5, 0] }]);
    base.extent = { mode: "between", from: 3, to: 4.5 };
    expect(trimRuns(doc, base)).toEqual([{ from: [3, 0], to: [4.5, 0] }]);
  });

  it("a trim has an end treatment per end, set from its application; changing the application resets both and clears the caps region", () => {
    const { doc, wall } = setup();
    const rail = newTrim(doc, wall.id, "chair-rail", "interior");
    expect(rail.ends).toEqual({ start: "return", end: "return" });
    expect(rail.capsRegionId).toBeNull();
    const region = addFinishRegion(wall, "interior");
    rail.capsRegionId = region.id;
    rail.ends.end = "butt";
    setTrimApplication(rail, "crown");
    expect(rail.ends).toEqual({ start: "cope", end: "cope" });
    expect(rail.capsRegionId).toBeNull();
    expect(Object.keys(END_TREATMENT_LABELS)).toEqual(["miter", "butt", "cope", "return"]);
  });

  it("a chair rail stops at a window; crown sits at the top of the wall", () => {
    const { doc, wall } = setup();
    cut(doc, wall.id, "window", 2.5, 1, 1, 0.8);
    const rail = newTrim(doc, wall.id, "chair-rail", "interior");
    const y = +(36 * IN).toFixed(6);
    expect(trimRuns(doc, rail)).toEqual([{ from: [0, y], to: [2, y] }, { from: [3, y], to: [5, y] }]);
    rail.elevation = 2; // above the window: uninterrupted
    expect(trimRuns(doc, rail)).toEqual([{ from: [0, 2], to: [5, 2] }]);
    const crown = newTrim(doc, wall.id, "crown", "interior");
    const top = +(wall.height - crown.height).toFixed(6);
    expect(trimRuns(doc, crown)).toEqual([{ from: [0, top], to: [5, top] }]);
  });

  it("casing runs around its opening: three sides for a door, four for a window", () => {
    const { doc, wall } = setup();
    const door = cut(doc, wall.id, "door", 1, 0.9, 2.05, 0);
    const win = cut(doc, wall.id, "window", 3.5, 1, 1, 0.9);
    const doorCasing = newTrim(doc, wall.id, "casing", "interior", door.id);
    expect(doorCasing).toMatchObject({ openingId: door.id, extent: { mode: "around-opening" } });
    expect(trimRuns(doc, doorCasing)).toEqual([{ from: [0.55, 0], to: [0.55, 2.05] }, { from: [0.55, 2.05], to: [1.45, 2.05] }, { from: [1.45, 2.05], to: [1.45, 0] }]);
    const winCasing = newTrim(doc, wall.id, "casing", "exterior", win.id);
    expect(trimRuns(doc, winCasing)).toHaveLength(4);
    expect(trimRuns(doc, winCasing)[3]).toEqual({ from: [4, 0.9], to: [3, 0.9] });
    expect(trimRuns(doc, newTrim(doc, wall.id, "casing", "interior"))).toEqual([]); // not yet tied to an opening
  });

  it("battens repeat at their spacing and are split around a window; a pilaster stands alone", () => {
    const { doc, wall } = setup("interior", 2);
    const batten = newTrim(doc, wall.id, "batten", "interior");
    const runs = trimRuns(doc, batten);
    expect(runs).toHaveLength(5); // 2 m at 16 in o.c.
    expect(runs[0]).toEqual({ from: [+(0.75 * IN).toFixed(6), 0], to: [+(0.75 * IN).toFixed(6), 2.4] });
    expect(runs[1].from[0] - runs[0].from[0]).toBeCloseTo(16 * IN, 6);
    cut(doc, wall.id, "window", 1, 0.5, 1, 0.9);
    const split = trimRuns(doc, batten).filter((r) => Math.abs(r.from[0] - runs[2].from[0]) < 1e-6);
    expect(split).toEqual([{ from: [runs[2].from[0], 0], to: [runs[2].from[0], 0.9] }, { from: [runs[2].from[0], 1.9], to: [runs[2].from[0], 2.4] }]);
    const lone = setup();
    const pilaster = newTrim(lone.doc, lone.wall.id, "pilaster", "interior");
    expect(pilaster.pilaster).toEqual({ base: true, capital: true });
    expect(trimRuns(lone.doc, pilaster)).toEqual([{ from: [2.5, 0], to: [2.5, 2.4] }]);
    const corner = newTrim(lone.doc, lone.wall.id, "corner-trim", "interior");
    expect(trimRuns(lone.doc, corner).map((r) => r.from[0])).toEqual([+(corner.height / 2).toFixed(6), +(5 - corner.height / 2).toFixed(6)]);
  });

  it("panel molding is closed rectangles, centered, leaving out any that would cross an opening", () => {
    const { doc, wall } = setup();
    const panels = newTrim(doc, wall.id, "panel-molding", "interior");
    const runs = trimRuns(doc, panels);
    expect(runs).toHaveLength(6); // 24 in panels every 30 in along 5 m
    const [w, h, y] = [24 * IN, 30 * IN, 8 * IN];
    for (const r of runs) { expect(r.to[0] - r.from[0]).toBeCloseTo(w, 6); expect(r.to[1] - r.from[1]).toBeCloseTo(h, 6); expect(r.from[1]).toBeCloseTo(y, 6); }
    expect(runs[0].from[0]).toBeCloseTo(5 - runs[5].to[0], 6); // equal margins at both ends
    cut(doc, wall.id, "door", 2.5, 0.9, 2.05, 0);
    expect(trimRuns(doc, panels).length).toBeLessThan(6);
    panels.spacing = 0;
    panels.extent = { mode: "between", from: 0, to: 1.5 };
    expect(trimRuns(doc, panels)).toHaveLength(1);
  });

  it("wainscoting is a region up to its top elevation, going around openings and under window sills; its cap is a run of its own", () => {
    const { doc, wall } = setup();
    const wainscot = newTrim(doc, wall.id, "wainscot", "interior");
    const top = +(36 * IN).toFixed(6);
    expect(wainscot.wainscot).toEqual({ materialId: "lib-beadboard", capped: true });
    expect(trimRuns(doc, wainscot)).toEqual([{ from: [0, 0], to: [5, top] }]);
    expect(wainscotCapRuns(doc, wainscot)).toEqual([{ from: [0, top], to: [5, top] }]);
    cut(doc, wall.id, "window", 2.5, 1, 1, 0.6); // its sill is inside the wainscoting
    expect(trimRuns(doc, wainscot)).toEqual([{ from: [0, 0], to: [2, top] }, { from: [2, 0], to: [3, 0.6] }, { from: [3, 0], to: [5, top] }]);
    expect(wainscotCapRuns(doc, wainscot)).toEqual([{ from: [0, top], to: [2, top] }, { from: [3, top], to: [5, top] }]);
    wainscot.wainscot.capped = false;
    expect(wainscotCapRuns(doc, wainscot)).toEqual([]);
  });

  it("a reveal is a horizontal recess; a finish transition starts on the boundary between finish regions", () => {
    const { doc, wall } = setup();
    const reveal = newTrim(doc, wall.id, "reveal", "interior");
    expect(trimRuns(doc, reveal)).toEqual([{ from: [0, 0], to: [5, 0] }]);
    addFinishRegion(wall, "interior", { to: 1.5 });
    const transition = newTrim(doc, wall.id, "finish-transition", "interior");
    expect(transition.elevation).toBe(1.5);
    expect(trimRuns(doc, transition)).toEqual([{ from: [0, 1.5], to: [5, 1.5] }]);
    expect(newTrim(doc, wall.id, "finish-transition", "exterior").elevation).toBeCloseTo(48 * IN, 6); // no regions on that face
  });

  it("trim on one face ignores a niche on the other", () => {
    const { doc, wall } = setup();
    const niche = cut(doc, wall.id, "niche", 2.5, 0.5, 0.5, 0.8);
    const rail = newTrim(doc, wall.id, "chair-rail", "exterior");
    expect(trimRuns(doc, rail)).toHaveLength(1);
    niche.niche!.face = "exterior";
    expect(trimRuns(doc, rail)).toHaveLength(2);
  });
});

describe("fixtures", () => {
  it("every type has a label, a system, a size, a mounting height and an icon", () => {
    expect(Object.keys(FIXTURE_TYPES).length).toBeGreaterThanOrEqual(20);
    for (const [key, def] of Object.entries(FIXTURE_TYPES)) {
      expect(def.label.length, key).toBeGreaterThan(0);
      expect(["electrical", "plumbing"], key).toContain(def.system);
      expect(def.width > 0 && def.height > 0 && def.depth > 0 && def.defaultElevation > 0, key).toBe(true);
      expect(def.icon, key).toMatch(/^<svg [^>]*viewBox="0 0 24 24"[^>]*stroke="currentColor"[\s\S]*<\/svg>$/);
    }
    for (const key of ["duplex-receptacle", "gfci-receptacle", "single-pole-switch", "wall-sconce", "hose-bibb", "shower-valve"]) expect(FIXTURE_TYPES[key]).toBeDefined();
    expect(FIXTURE_TYPES["single-pole-switch"].defaultElevation).toBeCloseTo(48 * IN, 9);
    expect(new Set(Object.values(FIXTURE_TYPES).map((d) => d.icon)).size).toBe(Object.keys(FIXTURE_TYPES).length); // each looks different
  });

  it("a new fixture stands upright; rotations are kept from 0 up to 360 degrees", () => {
    const { doc, wall } = setup();
    expect(newFixture(doc, wall.id, "interior", "duplex-receptacle", 1, 0.4).rotation).toBe(0);
    expect([normalizeRotation(90), normalizeRotation(-90), normalizeRotation(360), normalizeRotation(450), normalizeRotation(NaN)]).toEqual([90, 270, 0, 90, 0]);
  });

  it("a placed fixture joins its type's system", () => {
    const { doc, wall } = setup();
    const outlet = newFixture(doc, wall.id, "interior", "duplex-receptacle", 1, 0.4);
    expect(outlet).toMatchObject({ id: "fixture-1", kind: "fixture", system: "electrical", face: "interior", name: "Duplex Receptacle 1", distanceAlongWall: 1, elevation: 0.4 });
    expect(newFixture(doc, wall.id, "exterior", "hose-bibb", 2, 0.45).system).toBe("plumbing");
    setFixtureType(outlet, "stop-valve");
    expect([outlet.system, outlet.name]).toEqual(["plumbing", "Stop Valve 1"]);
    expect(() => newFixture(doc, wall.id, "interior", "toaster", 1, 1)).toThrow();
  });

  it("a fixture takes up its type's plate on the face, turned with it", () => {
    expect(fixtureExtent("duplex-receptacle")).toEqual({ width: 2.75 * IN, height: 4.5 * IN });
    const turned = fixtureExtent("duplex-receptacle", 90);
    expect([turned.width, turned.height]).toEqual([4.5 * IN, 2.75 * IN].map((v) => Number(v.toFixed(6))));
    expect(fixtureExtent("duplex-receptacle", 45).width).toBeCloseTo((2.75 + 4.5) * IN * Math.SQRT1_2, 6);
    expect(fixtureExtent("toaster")).toEqual({ width: 0, height: 0 });
  });

  it("a fixture's EDGE keeps 4 in clear of the wall's edges and of openings", () => {
    const { doc, wall } = setup();
    expect(FIXTURE_EDGE_MARGIN).toBeCloseTo(4 * IN, 10);
    const type = "duplex-receptacle"; // a 2 3/4 x 4 1/2 in plate
    const mx = FIXTURE_EDGE_MARGIN + (2.75 * IN) / 2, my = FIXTURE_EDGE_MARGIN + (4.5 * IN) / 2;
    const spot = (x: number, y: number, face: "interior" | "exterior" = "interior") => fixtureSpot(doc, wall, face, type, x, y);
    expect(spot(1, 1)).toEqual({ ok: true });
    expect(spot(mx, my)).toEqual({ ok: true }); // its edges exactly 4 in from the end and the bottom
    for (const [x, y] of [[mx - 0.005, 1], [5 - mx + 0.005, 1], [1, my - 0.005], [1, 2.4 - my + 0.005], [0, 0], [FIXTURE_EDGE_MARGIN, 1], [1, FIXTURE_EDGE_MARGIN]])
      expect(spot(x, y)).toEqual({ ok: false, reason: "edge" });
    // a larger fixture needs more room; a turned one swaps its sides
    expect(fixtureSpot(doc, wall, "interior", "washer-outlet-box", mx, 1)).toEqual({ ok: false, reason: "edge" });
    expect(fixtureSpot(doc, wall, "interior", type, mx, 1, 90)).toEqual({ ok: false, reason: "edge" });
    expect(fixtureSpot(doc, wall, "interior", type, 1, my, 90)).toEqual({ ok: true });
    const win = cut(doc, wall.id, "window", 2.5, 1, 1, 0.9);
    expect(spot(2.5, 1.4)).toEqual({ ok: false, reason: "opening", openingId: win.id });
    expect(spot(2 - mx + 0.005, 1.4)).toMatchObject({ ok: false, reason: "opening" }); // its edge closer than 4 in
    expect(spot(2 - mx, 1.4)).toEqual({ ok: true });
    expect(spot(2.5, 0.9 - my)).toEqual({ ok: true }); // under the sill
    expect(spot(2.5, 0.9 - my + 0.005)).toMatchObject({ ok: false, reason: "opening" });
    const niche = cut(doc, wall.id, "niche", 4, 0.4, 0.4, 1);
    expect(spot(4, 1.2)).toEqual({ ok: false, reason: "niche", openingId: niche.id });
    expect(spot(4, 1.2, "exterior")).toEqual({ ok: true }); // the niche is on the other face
    expect(fixtureSpotProblem(doc, wall, "interior", type, 2.5, 1.4)).toMatch(/Window 1.*at least 4 in from the opening/);
    expect(fixtureSpotProblem(doc, wall, "interior", type, 0, 0)).toMatch(/corner or flush.*its edge at least 4 in/);
    expect(fixtureSpotProblem(doc, wall, "interior", type, 1, 1)).toBeNull();
  });

  it("a fixture cannot sit on trim of its face: baseboard, rails, battens, a wainscoting's cap, casing (but it may sit on the paneling)", () => {
    const { doc, wall } = setup();
    const type = "duplex-receptacle", hh = (4.5 * IN) / 2, hw = (2.75 * IN) / 2;
    const spot = (x: number, y: number, face: "interior" | "exterior" = "interior") => fixtureSpot(doc, wall, face, type, x, y);
    const base = newTrim(doc, wall.id, "baseboard", "interior");
    base.height = 8 * IN; // taller than the 4 in edge band
    expect(spot(1, 8 * IN + hh - 0.005)).toEqual({ ok: false, reason: "trim", trimId: base.id });
    expect(spot(1, 8 * IN + hh)).toEqual({ ok: true }); // touching it is fine: no margin to trim
    expect(spot(1, 8 * IN + hh - 0.005, "exterior")).toEqual({ ok: true }); // the other face has no baseboard
    expect(fixtureSpotProblem(doc, wall, "interior", type, 1, 0.25)).toBe("A fixture cannot sit on trim: Baseboard 1 is in the way.");
    const rail = newTrim(doc, wall.id, "chair-rail", "interior"); // 2 1/2 in tall at 36 in
    expect(spot(1, 37 * IN)).toMatchObject({ reason: "trim", trimId: rail.id });
    expect(spot(1, 36 * IN - hh)).toEqual({ ok: true });
    const batten = newTrim(doc, wall.id, "batten", "exterior"); // 1 1/2 in wide, every 16 in from the wall's start
    expect(spot(16 * IN + 0.75 * IN, 1.5, "exterior")).toMatchObject({ reason: "trim", trimId: batten.id });
    expect(spot(8 * IN + 0.75 * IN, 1.5, "exterior")).toEqual({ ok: true }); // between two battens
    removeElement(doc, rail.id);
    const wainscot = newTrim(doc, wall.id, "wainscot", "interior"); // paneling up to 36 in, capped
    expect(spot(2, 16 * IN)).toEqual({ ok: true }); // the paneling itself does not block: fixtures are allowed on wainscoting
    expect(spot(2, 36 * IN + 1.5 * IN + hh - 0.005)).toMatchObject({ reason: "trim", trimId: wainscot.id }); // and its cap
    expect(spot(2, 36 * IN + 1.5 * IN + hh)).toEqual({ ok: true });
    // panel molding: the moldings count, the plain field they frame does not
    const other = setup();
    const panels = newTrim(other.doc, other.wall.id, "panel-molding", "interior");
    const [panel] = trimRuns(other.doc, panels);
    const inPanel = (x: number, y: number) => fixtureSpot(other.doc, other.wall, "interior", type, x, y);
    expect(inPanel((panel.from[0] + panel.to[0]) / 2, (panel.from[1] + panel.to[1]) / 2)).toEqual({ ok: true });
    expect(inPanel(panel.from[0] + 0.01, (panel.from[1] + panel.to[1]) / 2)).toMatchObject({ reason: "trim", trimId: panels.id });
    expect(inPanel((panel.from[0] + panel.to[0]) / 2, panel.to[1] - 0.01)).toMatchObject({ reason: "trim" });
    void hw;
  });

  it("casing counts as trim: a casing trim around a window, and a door's own casing", () => {
    const { doc, wall } = setup();
    const type = "single-pole-switch", hw = (2.75 * IN) / 2;
    const win = cut(doc, wall.id, "window", 2.5, 1, 1, 0.9);
    const casing = newTrim(doc, wall.id, "casing", "interior", win.id);
    casing.height = 6 * IN; // wider than the 4 in kept from the opening
    const at = (x: number, face: "interior" | "exterior" = "interior") => fixtureSpot(doc, wall, face, type, x, 1.4);
    expect(at(2 - 6 * IN - hw + 0.005)).toEqual({ ok: false, reason: "trim", trimId: casing.id });
    expect(at(2 - 6 * IN - hw)).toEqual({ ok: true });
    expect(at(2 - 6 * IN - hw + 0.005, "exterior")).toEqual({ ok: true }); // no casing on that face
    expect(trimFootprints(doc, wall, "interior")).toEqual([
      { trimId: casing.id, left: 2 - 6 * IN, right: 2, bottom: 0.9 - 6 * IN, top: 1.9 + 6 * IN }, // left leg, with its corners
      { trimId: casing.id, left: 2 - 6 * IN, right: 3 + 6 * IN, bottom: 1.9, top: 1.9 + 6 * IN }, // head
      { trimId: casing.id, left: 3, right: 3 + 6 * IN, bottom: 0.9 - 6 * IN, top: 1.9 + 6 * IN }, // right leg
      { trimId: casing.id, left: 2 - 6 * IN, right: 3 + 6 * IN, bottom: 0.9 - 6 * IN, top: 0.9 }, // sill
    ].map((r) => ({ ...r, left: Number(r.left.toFixed(6)), right: Number(r.right.toFixed(6)), bottom: Number(r.bottom.toFixed(6)), top: Number(r.top.toFixed(6)) })));
    const door = cut(doc, wall.id, "door", 4, 0.9, 2.05, 0);
    door.door!.frame.casing.width = 6 * IN;
    const byDoor = (x: number) => fixtureSpot(doc, wall, "interior", type, x, 1.2);
    expect(byDoor(3.55 - 6 * IN - hw + 0.005)).toEqual({ ok: false, reason: "casing", openingId: door.id });
    expect(byDoor(3.55 - 6 * IN - hw)).toEqual({ ok: true });
    expect(fixtureSpotProblem(doc, wall, "interior", type, 3.55 - 6 * IN, 1.2)).toBe("A fixture cannot sit on the casing of Door 2.");
    door.door!.frame.casing.interior = "none";
    expect(byDoor(3.55 - 6 * IN - hw + 0.005)).toEqual({ ok: true });
  });

  it("lists where a fixture's center may not be, for the Wall Tool to draw", () => {
    const { doc, wall } = setup();
    const win = cut(doc, wall.id, "window", 2.5, 1, 1, 0.9);
    const base = newTrim(doc, wall.id, "baseboard", "interior");
    const m = FIXTURE_EDGE_MARGIN, hw = (2.75 * IN) / 2, hh = (4.5 * IN) / 2;
    const rects = fixtureNoGoRects(doc, wall, "interior", "duplex-receptacle");
    expect(rects.map((r) => r.reason)).toEqual(["edge", "edge", "edge", "edge", "opening", "trim"]);
    expect(rects[0]).toMatchObject({ left: 0, right: m + hw, bottom: 0, top: 2.4 });
    expect(rects[3]).toMatchObject({ left: 0, right: 5, bottom: 2.4 - m - hh, top: 2.4 });
    expect(rects[4]).toMatchObject({ openingId: win.id, left: 2 - m - hw, right: 3 + m + hw, bottom: 0.9 - m - hh, top: 1.9 + m + hh });
    expect(rects[5]).toMatchObject({ trimId: base.id, left: 0 - hw, right: 5 + hw, bottom: -hh, top: 5.5 * IN + hh });
    expect(fixtureNoGoRects(doc, wall, "exterior", "duplex-receptacle").map((r) => r.reason)).toEqual(["edge", "edge", "edge", "edge", "opening"]);
  });

  it("a wall is hot while it hosts an electrical fixture and wet while it hosts a plumbing one", () => {
    const { doc, wall } = setup();
    const other = addWall(doc, { storyId: "story-1", start: { x: 0, z: 3 }, end: { x: 5, z: 3 }, hot: true, wet: true });
    syncHotWet(doc);
    expect([wall.hot, wall.wet, other.hot, other.wet]).toEqual([false, false, false, false]); // derived: nothing hosted, nothing marked
    const outlet = newFixture(doc, wall.id, "interior", "duplex-receptacle", 1, 0.4);
    syncHotWet(doc);
    expect([wall.hot, wall.wet, other.hot]).toEqual([true, false, false]);
    const valve = newFixture(doc, wall.id, "interior", "stop-valve", 2, 0.5);
    syncHotWet(doc);
    expect([wall.hot, wall.wet]).toEqual([true, true]);
    setFixtureType(outlet, "hose-bibb"); // now plumbing too
    syncHotWet(doc);
    expect([wall.hot, wall.wet]).toEqual([false, true]);
    removeElement(doc, outlet.id);
    removeElement(doc, valve.id);
    syncHotWet(doc);
    expect([wall.hot, wall.wet]).toEqual([false, false]);
    // a loaded file is brought in line too
    newFixture(doc, other.id, "interior", "shower-valve", 2, 1.2);
    const loaded = parseDocument(serializeDocument(doc));
    expect(loaded.ok && loaded.doc.elements.filter((e) => e.kind === "wall").map((w: any) => [w.hot, w.wet])).toEqual([[false, false], [false, true]]);
  });
});

describe("doors: materials, colors, hardware finish and handle height", () => {
  it("a new door is painted wood with a white frame and satin-nickel hardware, its handle at 36 in", () => {
    const { doc, wall } = setup();
    const door = cut(doc, wall.id, "door", 2, 0.9, 2.05, 0).door!;
    expect(door).toMatchObject({ leafMaterial: "painted-wood", leafColor: null, frameColor: null, hardwareFinish: "satin-nickel" });
    expect(door.frame.handleHeight).toBeCloseTo(36 * IN, 10);
    expect([DOOR_HANDLE_HEIGHT.usual / IN, DOOR_HANDLE_HEIGHT.min / IN, DOOR_HANDLE_HEIGHT.max / IN].map((v) => Number(v.toFixed(6)))).toEqual([36, 30, 48]);
    expect([doorLeafColor(door), doorFrameColor(door), hardwareColor(door), doorLeafPattern(door)]).toEqual(["#f3f1ea", DOOR_FRAME_COLOR, "#b4b8bc", "smooth"]);
  });

  it("the catalogs: leaf materials and hardware finishes, each with a label and a color", () => {
    expect(Object.keys(DOOR_MATERIALS)).toEqual(["painted-wood", "primed-mdf", "stained-oak", "stained-walnut", "stained-mahogany", "fiberglass", "steel", "black-steel-glass"]);
    expect(Object.keys(HARDWARE_FINISHES)).toEqual(["satin-nickel", "polished-chrome", "matte-black", "oil-rubbed-bronze", "polished-brass"]);
    for (const def of [...Object.values(DOOR_MATERIALS), ...Object.values(HARDWARE_FINISHES)]) {
      expect(def.label).toBeTruthy();
      expect(def.color).toMatch(/^#[0-9a-f]{6}$/);
    }
    expect(DOOR_MATERIALS["black-steel-glass"].label).toBe("Black Steel & Glass");
  });

  it("colors: an override wins, else the material's / the finish's own; a stained leaf shows wood", () => {
    const { doc, wall } = setup();
    const door = cut(doc, wall.id, "door", 2, 0.9, 2.05, 0).door!;
    door.leafMaterial = "stained-walnut";
    expect([doorLeafColor(door), doorLeafPattern(door)]).toEqual([DOOR_MATERIALS["stained-walnut"].color, "wood"]);
    door.leafColor = "#224466";
    door.frameColor = "#111111";
    door.hardwareFinish = "matte-black";
    expect([doorLeafColor(door), doorFrameColor(door), hardwareColor(door)]).toEqual(["#224466", "#111111", HARDWARE_FINISHES["matte-black"].color]);
    // a door from before these existed still draws
    expect([doorLeafColor({}), doorFrameColor({}), hardwareColor({})]).toEqual(["#f3f1ea", "#f3f1ea", "#b4b8bc"]);
  });

  it("the handle is drawn at its height, kept on the leaf", () => {
    expect(handleHeightOf({ unitHeight: 2, frame: { handleHeight: 1 } })).toBe(1);
    expect(handleHeightOf({ unitHeight: 2, frame: {} })).toBeCloseTo(36 * IN, 10);
    expect(handleHeightOf({ unitHeight: 0.6, frame: { handleHeight: 36 * IN } })).toBeCloseTo(0.3, 10); // a short leaf: mid-height
  });
});

describe("casements side by side are mirrored", () => {
  const win = (count: number, axis: any, direction: "columns" | "rows" = "columns") =>
    ({ movement: { axis, maxTravel: 90, openPercent: 0 }, layout: { direction, sections: Array.from({ length: count }, () => ({ proportion: 1, operable: true })) } });
  const axes = (w: ReturnType<typeof win>) => w.layout.sections.map((_, i) => sashHingeAxis(w, i));
  it("each hinges on its outer edge; the middle one, a single one, rows and other movements keep the window's axis", () => {
    expect(axes(win(1, "hinge-right"))).toEqual(["hinge-right"]);
    expect(axes(win(2, "hinge-right"))).toEqual(["hinge-left", "hinge-right"]);
    expect(axes(win(3, "hinge-right"))).toEqual(["hinge-left", "hinge-right", "hinge-right"]);
    expect(axes(win(3, "hinge-left"))).toEqual(["hinge-left", "hinge-left", "hinge-right"]);
    expect(axes(win(4, "hinge-left"))).toEqual(["hinge-left", "hinge-left", "hinge-right", "hinge-right"]);
    expect(axes(win(2, "hinge-left", "rows"))).toEqual(["hinge-left", "hinge-left"]);
    expect(axes(win(2, "hinge-top"))).toEqual(["hinge-top", "hinge-top"]);
    expect(axes(win(2, "slide-right"))).toEqual(["slide-right", "slide-right"]);
  });
});

describe("corner trim wraps the wall's end", () => {
  it("wrapsEnd is on for new corner trim, off for everything else, and follows a change of application", () => {
    const { doc, wall } = setup();
    for (const application of Object.keys(TRIM_APPLICATIONS) as TrimApplication[])
      expect(newTrim(doc, wall.id, application, "interior").wrapsEnd).toBe(application === "corner-trim");
    const trim = newTrim(doc, wall.id, "baseboard", "interior");
    setTrimApplication(trim, "corner-trim");
    expect(trim.wrapsEnd).toBe(true);
    trim.wrapsEnd = false; // the user's choice is kept while it stays corner trim
    expect(trim.wrapsEnd).toBe(false);
    trim.wrapsEnd = true;
    setTrimApplication(trim, "batten");
    expect(trim.wrapsEnd).toBe(false);
  });
});

describe("wet areas", () => {
  it("a face has none to start with; the default band is the whole wall up to 1.2 m, or the wall's height if lower", () => {
    const { wall } = setup("interior", 4);
    expect(wall.boundaries.interior.wetArea).toBeNull();
    expect(wetAreaDefault(wall)).toEqual({ along: { from: 0, to: 4 }, height: { from: 0, to: 1.2 } });
    expect(wetAreaDefault({ ...wall, height: 0.9 }).height).toEqual({ from: 0, to: 0.9 });
  });
});
