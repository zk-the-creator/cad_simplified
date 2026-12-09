import { describe, expect, it } from "vitest";
import { createDocument, addWall } from "../document/document";
import { newOpening, setOpeningType } from "../document/openings";
import { newTrim } from "../document/trim";
import { parseProportions, sashSpan } from "./openingFields";
import { profilePointIn, profilePointOut } from "./trimFields";

function windowOnWall() {
  const doc = createDocument();
  const wall = addWall(doc, { storyId: doc.stories[0].id, start: { x: 0, z: 0 }, end: { x: 6, z: 0 } });
  const opening = newOpening(doc, wall.id, { distanceAlongWall: 3, width: 1.2, height: 1.0, sillHeight: 0.9 });
  setOpeningType(doc, opening, "window");
  return { doc, wall, opening };
}

describe("window layout proportions", () => {
  it("reads two to eight positive numbers separated by commas or spaces", () => {
    expect(parseProportions("1, 2, 1")).toEqual([1, 2, 1]);
    expect(parseProportions("1 1")).toEqual([1, 1]);
    expect(parseProportions("1")).toBeNull();
    expect(parseProportions("1, 0")).toBeNull();
    expect(parseProportions("1, x")).toBeNull();
    expect(parseProportions("1, 1, 1, 1, 1, 1, 1, 1, 1")).toBeNull();
  });
});

describe("a sliding sash's span", () => {
  it("is the whole unit when it is not split along the slide", () => {
    const { opening } = windowOnWall();
    const w = opening.window!;
    w.movement.axis = "slide-left";
    w.layout = { direction: "rows", sections: [{ proportion: 1, operable: true }, { proportion: 1, operable: false }] };
    expect(sashSpan(opening)).toBeCloseTo(w.unitWidth, 6);
  });
  it("is the operable section's share when the unit is split along the slide", () => {
    const { opening } = windowOnWall();
    const w = opening.window!;
    w.movement.axis = "slide-left";
    w.layout = { direction: "columns", sections: [{ proportion: 1, operable: false }, { proportion: 3, operable: true }] };
    expect(sashSpan(opening)).toBeCloseTo(w.unitWidth * 0.75, 6);
    w.movement.axis = "slide-up";
    w.layout = { direction: "rows", sections: [{ proportion: 1, operable: true }, { proportion: 1, operable: true }] };
    expect(sashSpan(opening)).toBeCloseTo(w.unitHeight / 2, 6);
  });
});

describe("a custom profile's points", () => {
  it("are shown in meters (x up the face, y out from it) and kept as shares of the height and projection", () => {
    const doc = createDocument();
    const wall = addWall(doc, { storyId: doc.stories[0].id, start: { x: 0, z: 0 }, end: { x: 4, z: 0 } });
    const trim = newTrim(doc, wall.id, "baseboard", "interior");
    trim.height = 0.2;
    trim.projection = 0.05;
    expect(profilePointOut(trim, [1, 0.5])).toEqual({ x: 0.1, y: 0.05 });
    expect(profilePointIn(trim, { x: 0.1, y: 0.025 })).toEqual([0.5, 0.5]);
    const back = profilePointIn(trim, profilePointOut(trim, [0.25, 0.75]));
    expect(back[0]).toBeCloseTo(0.25, 9);
    expect(back[1]).toBeCloseTo(0.75, 9);
  });
});
