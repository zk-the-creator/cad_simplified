import { describe, expect, it } from "vitest";
import { addWall, createDocument } from "../document/document";
import { newOpening, setOpeningType } from "../document/openings";
import { newTrim } from "../document/trim";
import { wallLayers } from "../document/assemblies";
import { applyWallType } from "../document/wallTypes";
import { framingMembers, layerShortName, layerSpan, memberGroups, memberOrdinal, nominalSize, parsePart, partName, partTitle } from "./parts";
import { openingPanes } from "./openingFields";
import { TRIM_FIELDS } from "./trimFields";
import { DIMENSION_FIELDS, PLACEMENT_FIELDS } from "./wallFields";
import type { Field } from "./fields";

const IN = 0.0254;

function framedWall() {
  const doc = createDocument();
  const wall = addWall(doc, { storyId: doc.stories[0].id, start: { x: 0, z: 0 }, end: { x: 4, z: 0 } });
  applyWallType(wall, "exterior", 2.4);
  return { doc, wall };
}

describe("the name of a wall's part", () => {
  it("is read for faces, layers and framing members, and written back the same", () => {
    expect(parsePart("face:interior")).toEqual({ kind: "face", role: "interior" });
    expect(parsePart("layer:0")).toEqual({ kind: "layer", index: 0 });
    expect(parsePart("framing:12")).toEqual({ kind: "framing", index: 12 });
    for (const name of ["face:exterior", "layer:3", "framing:0"]) expect(partName(parsePart(name)!)).toBe(name);
  });
  it("is nothing for anything else (a wainscot's cap is a part of a trim run, not of the wall)", () => {
    for (const name of [null, undefined, "", "cap", "face:top", "layer:-1", "layer:x", "framing:1.5", "stud:2"]) expect(parsePart(name)).toBeNull();
  });
});

describe("a part's heading", () => {
  it("names the face, the layer with its place in the assembly, or the member's role", () => {
    const { doc, wall } = framedWall();
    expect(partTitle(doc, wall, { kind: "face", role: "interior" })).toBe("Interior Face");
    const layers = wallLayers(wall);
    expect(partTitle(doc, wall, { kind: "layer", index: 1 })).toBe(`Layer 2 - ${layerShortName(layers[1])}`);
    const members = framingMembers(doc, wall);
    const stud = members.findIndex((m) => m.role === "stud");
    expect(partTitle(doc, wall, { kind: "framing", index: stud })).toBe("Stud");
  });
  it("is null for a layer or member the wall does not have", () => {
    const { doc, wall } = framedWall();
    expect(partTitle(doc, wall, { kind: "layer", index: 99 })).toBeNull();
    expect(partTitle(doc, wall, { kind: "framing", index: 9999 })).toBeNull();
  });
  it("drops the size at the front of a layer's name", () => {
    expect(layerShortName({ name: "1/2 in OSB sheathing and house wrap", thickness: 0.0127, role: "sheathing" })).toBe("OSB sheathing and house wrap");
    expect(layerShortName({ name: "2x4 wood studs", thickness: 0.0889, role: "core" })).toBe("2x4 wood studs");
  });
});

describe("a layer's place across the wall", () => {
  it("is measured from the exterior face", () => {
    const { wall } = framedWall();
    const layers = wallLayers(wall);
    expect(layerSpan(layers, 0)).toEqual({ from: 0, to: layers[0].thickness });
    const last = layerSpan(layers, layers.length - 1);
    expect(last.to).toBeCloseTo(wall.thickness, 9);
    expect(last.to - last.from).toBeCloseTo(layers[layers.length - 1].thickness, 9);
  });
});

describe("the framing members of a wall", () => {
  it("are counted by role, each role pointing at its first member", () => {
    const { doc, wall } = framedWall();
    const opening = newOpening(doc, wall.id, { distanceAlongWall: 2, width: 0.9, height: 1.0, sillHeight: 0.9 });
    setOpeningType(doc, opening, "window");
    const members = framingMembers(doc, wall);
    const groups = memberGroups(members);
    expect(groups.reduce((sum, g) => sum + g.count, 0)).toBe(members.length);
    for (const g of groups) {
      const first = parsePart(g.part)!;
      expect(first.kind).toBe("framing");
      if (first.kind !== "framing") continue;
      expect(members[first.index].role).toBe(g.role);
      expect(members.slice(0, first.index).some((m) => m.role === g.role)).toBe(false);
      expect(memberOrdinal(members, first.index)).toEqual({ nth: 1, of: g.count });
    }
    expect(groups.map((g) => g.role)).toEqual(expect.arrayContaining(["stud", "king-stud", "jack-stud", "header", "rough-sill", "top-plate", "bottom-plate"]));
  });
  it("have the wall's stud size as their nominal size; a header has its own", () => {
    const { doc, wall } = framedWall();
    wall.framing.opening.header = "2x10 doubled";
    const opening = newOpening(doc, wall.id, { distanceAlongWall: 2, width: 0.9, height: 1.0, sillHeight: 0.6 });
    setOpeningType(doc, opening, "window");
    const members = framingMembers(doc, wall);
    expect(nominalSize(wall, members.find((m) => m.role === "stud")!)).toBe(wall.framing.studSize);
    expect(nominalSize(wall, members.find((m) => m.role === "header")!)).toBe("2x10 doubled");
    // a header with less room than its setting asks for says so
    expect(nominalSize(wall, { ...members.find((m) => m.role === "header")!, width: 4 * IN })).toBe("2x10 doubled (cut to fit)");
  });
});

describe("the fields of the Property Inspector", () => {
  const byKey = <T,>(fields: Field<T>[], key: string) => fields.find((f) => f.key === key)!;
  it("state a wall's story instead of offering a choice of stories", () => {
    const { doc, wall } = framedWall();
    const story = byKey(PLACEMENT_FIELDS, "story");
    expect(story.kind).toBe("text");
    if (story.kind !== "text") return;
    expect(story.set).toBeUndefined();
    expect(story.get(wall, { doc })).toBe(doc.stories[0].name);
  });
  it("show small sizes in inches: trim sizes, frame and leaf sizes, the wall's thickness, rough opening and unit sizes - but not positions", () => {
    const small = (f: Field<never> | undefined) => !!f && f.kind === "length" && f.small === true;
    for (const key of ["height", "projection", "capHeight", "panelThickness", "spacing", "panel.width", "panel.height"]) expect(small(byKey(TRIM_FIELDS, key) as never), key).toBe(true);
    for (const key of ["from", "to", "elevation", "topElevation"]) expect(small(byKey(TRIM_FIELDS, key) as never), key).toBe(false);
    expect(small(byKey(DIMENSION_FIELDS, "thickness") as never)).toBe(true);
    expect(small(byKey(DIMENSION_FIELDS, "length") as never)).toBe(false);
    const { doc, wall } = framedWall();
    const opening = newOpening(doc, wall.id, { distanceAlongWall: 2, width: 0.97, height: 2.05, sillHeight: 0 });
    setOpeningType(doc, opening, "door");
    const doorFields = openingPanes(opening).flatMap((p) => p.fields);
    for (const key of ["leafThickness", "jambThickness", "casing.width", "handleHeight", "sidelightWidth", "transomHeight", "roughWidth", "roughHeight", "unitWidth", "unitHeight"]) expect(small(byKey(doorFields, key) as never), key).toBe(true);
    for (const key of ["along", "sill-floor"]) expect(small(byKey(doorFields, key) as never), key).toBe(false);
    setOpeningType(doc, opening, "window");
    const windowFields = openingPanes(opening).flatMap((p) => p.fields);
    for (const key of ["frame.faceWidth", "frame.depth", "sash.faceWidth", "sash.thickness", "unitWidth", "unitHeight"]) expect(small(byKey(windowFields, key) as never), key).toBe(true);
    for (const key of ["sill", "unitSill"]) expect(small(byKey(windowFields, key) as never), key).toBe(false);
  });
  it("give a door its handle height right under Handle / lockset, and its materials and colors", () => {
    const { doc, wall } = framedWall();
    const opening = newOpening(doc, wall.id, { distanceAlongWall: 2, width: 0.97, height: 2.05, sillHeight: 0 });
    setOpeningType(doc, opening, "door");
    const frame = openingPanes(opening).find((p) => p.key === "frame")!.fields;
    const at = frame.findIndex((f) => f.key === "hardware");
    expect(frame[at + 1].key).toBe("handleHeight");
    const handle = frame[at + 1];
    if (handle.kind !== "length") throw new Error("Handle height must be a length");
    handle.set!(opening, 40 * IN, { doc, wall });
    expect(opening.door!.frame.handleHeight).toBeCloseTo(40 * IN, 9);
    expect(handle.min).toBeCloseTo(30 * IN, 9);
    expect(handle.max).toBeCloseTo(48 * IN, 9);
    const all = openingPanes(opening).flatMap((p) => p.fields);
    for (const key of ["leafMaterial", "leafColor", "frameColor", "hardwareFinish"]) expect(byKey(all, key), key).toBeDefined();
    // choosing a material goes back to that material's own color
    opening.door!.leafColor = "#ff0000";
    const material = byKey(all, "leafMaterial");
    if (material.kind !== "choice") throw new Error("Leaf material must be a choice");
    material.set!(opening, "stained-oak", { doc, wall });
    expect(opening.door!.leafMaterial).toBe("stained-oak");
    expect(opening.door!.leafColor).toBeNull();
  });
  it("offer 'Wraps the end' for corner trim only", () => {
    const { doc, wall } = framedWall();
    const ctx = { doc, wall };
    const wraps = byKey(TRIM_FIELDS, "wrapsEnd");
    expect(wraps.when!(newTrim(doc, wall.id, "corner-trim", "interior"), ctx)).toBe(true);
    expect(wraps.when!(newTrim(doc, wall.id, "baseboard", "interior"), ctx)).toBe(false);
  });
});
