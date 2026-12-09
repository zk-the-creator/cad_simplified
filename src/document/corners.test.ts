import { describe, it, expect } from "vitest";
import { addWall, createDocument, addStory } from "./document";
import { faceCorner, faceCornerAt, wallEndMeeting } from "./corners";
import { swapOrientation } from "./wallTypes";
import { faceSign } from "./host";
import type { PlanPoint, WallFaceRole } from "./types";

const p = (x: number, z: number): PlanPoint => ({ x, z });
const make = () => {
  const doc = createDocument();
  const wall = (start: PlanPoint, end: PlanPoint, storyId = "story-1") => addWall(doc, { storyId, start, end });
  return { doc, wall };
};
/** The role of the face on a wall's +Z side (its right, looking from start to end) or -Z side. */
const faceOn = (wall: Parameters<typeof faceSign>[0], sign: 1 | -1): WallFaceRole => (faceSign(wall, "interior") === sign ? "interior" : "exterior");

describe("what a wall's end meets", () => {
  it("nothing, a corner (a shared end point) or a T-junction (its end on another wall's side)", () => {
    const { doc, wall } = make();
    const a = wall(p(0, 0), p(4, 0));
    expect(wallEndMeeting(doc, a, "start")).toEqual({ kind: "free" });
    const b = wall(p(4, 0), p(4, 3));
    expect(wallEndMeeting(doc, a, "end")).toEqual({ kind: "corner", walls: [b] });
    expect(wallEndMeeting(doc, b, "start")).toEqual({ kind: "corner", walls: [a] });
    const c = wall(p(2, 0), p(2, -3)); // starts on a's side
    expect(wallEndMeeting(doc, c, "start")).toEqual({ kind: "t-junction", wall: a });
    expect(wallEndMeeting(doc, c, "end")).toEqual({ kind: "free" });
    expect(wallEndMeeting(doc, a, "start")).toEqual({ kind: "free" }); // c lands mid-wall, not at a's end
  });

  it("only looks at walls of the same story", () => {
    const { doc, wall } = make();
    addStory(doc, 2);
    const a = wall(p(0, 0), p(4, 0));
    wall(p(4, 0), p(4, 3), doc.stories[1].id);
    expect(wallEndMeeting(doc, a, "end")).toEqual({ kind: "free" });
  });
});

describe("the corner a face has at an end of its wall", () => {
  it("a free end has none, on either face", () => {
    const { doc, wall } = make();
    const a = wall(p(0, 0), p(4, 0));
    for (const face of ["interior", "exterior"] as const) for (const end of ["start", "end"] as const) expect(faceCornerAt(doc, a, face, end)).toBe("none");
  });

  it("the face the neighbor turns toward has an inside corner, the other face an outside corner", () => {
    const { doc, wall } = make();
    const a = wall(p(0, 0), p(4, 0)); // runs +X: its +Z side is its right
    const b = wall(p(4, 0), p(4, 3)); // leaves a's end toward +Z
    expect(faceCornerAt(doc, a, faceOn(a, 1), "end")).toBe("inside");
    expect(faceCornerAt(doc, a, faceOn(a, -1), "end")).toBe("outside");
    expect(faceCorner(doc, a, faceOn(a, 1), "end")).toEqual({ kind: "inside", wall: b, angle: 90 });
    // and seen from b: a leaves b's start toward -X, which is b's +Z side (b runs +Z; its right is -X)
    expect(faceCornerAt(doc, b, faceOn(b, 1), "start")).toBe("inside");
    expect(faceCornerAt(doc, b, faceOn(b, -1), "start")).toBe("outside");
    // the far ends are free
    expect(faceCornerAt(doc, a, "interior", "start")).toBe("none");
    expect(faceCornerAt(doc, b, "exterior", "end")).toBe("none");
  });

  it("follows the faces when the wall's orientation is swapped, and does not depend on how the neighbor was drawn", () => {
    const { doc, wall } = make();
    const a = wall(p(0, 0), p(4, 0));
    wall(p(4, -3), p(4, 0)); // drawn TOWARD the corner, standing on a's -Z side
    const was = faceCornerAt(doc, a, "interior", "end");
    expect(faceCornerAt(doc, a, faceOn(a, -1), "end")).toBe("inside");
    expect(faceCornerAt(doc, a, faceOn(a, 1), "end")).toBe("outside");
    swapOrientation(a);
    expect(faceCornerAt(doc, a, "interior", "end")).toBe(was === "inside" ? "outside" : "inside");
  });

  it("at the wall's start the same rule holds", () => {
    const { doc, wall } = make();
    const a = wall(p(0, 0), p(4, 0));
    wall(p(0, 0), p(0, 3)); // at a's start, toward +Z
    expect(faceCornerAt(doc, a, faceOn(a, 1), "start")).toBe("inside");
    expect(faceCornerAt(doc, a, faceOn(a, -1), "start")).toBe("outside");
  });

  it("a T-junction gives both faces an inside corner", () => {
    const { doc, wall } = make();
    const a = wall(p(0, 0), p(4, 0));
    const c = wall(p(2, -3), p(2, 0)); // ends on a's side
    expect(faceCornerAt(doc, c, "interior", "end")).toBe("inside");
    expect(faceCornerAt(doc, c, "exterior", "end")).toBe("inside");
    expect(faceCorner(doc, c, "interior", "end")).toEqual({ kind: "inside", wall: a, angle: 90 });
  });

  it("a wall that continues in line makes no corner; with a third wall, only the face it stands on gets one", () => {
    const { doc, wall } = make();
    const a = wall(p(0, 0), p(4, 0));
    wall(p(4, 0), p(8, 0)); // straight on
    expect(faceCornerAt(doc, a, "interior", "end")).toBe("none");
    expect(faceCornerAt(doc, a, "exterior", "end")).toBe("none");
    wall(p(4, 0), p(4, 3)); // a third wall at the same point, toward +Z
    expect(faceCornerAt(doc, a, faceOn(a, 1), "end")).toBe("inside");
    expect(faceCornerAt(doc, a, faceOn(a, -1), "end")).toBe("none"); // that face runs straight on into the next wall
  });

  it("gives the angle the neighbor turns off the wall's direction", () => {
    const { doc, wall } = make();
    const a = wall(p(0, 0), p(4, 0));
    wall(p(4, 0), p(6, 2)); // 45 degrees off straight on, toward +Z
    const corner = faceCorner(doc, a, faceOn(a, 1), "end");
    expect(corner.kind).toBe("inside");
    expect(corner.angle).toBeCloseTo(45, 3);
    expect(faceCorner(doc, a, faceOn(a, -1), "end")).toMatchObject({ kind: "outside", angle: 45 });
  });
});
