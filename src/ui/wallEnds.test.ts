import { describe, expect, it } from "vitest";
import { addWall, createDocument } from "../document/document";
import { endMeeting, junctionsAlong } from "./wallEnds";

describe("what a wall's ends meet", () => {
  const doc = createDocument();
  const story = doc.stories[0].id;
  const a = addWall(doc, { storyId: story, start: { x: 0, z: 0 }, end: { x: 4, z: 0 } });
  const b = addWall(doc, { storyId: story, start: { x: 4, z: 0 }, end: { x: 4, z: 3 } });   // corner with a's end
  const c = addWall(doc, { storyId: story, start: { x: 2, z: 0 }, end: { x: 2, z: -3 } });  // T into a, 2 m along

  it("finds a corner where two ends share a point", () => {
    const m = endMeeting(doc, a, "end");
    expect(m.kind).toBe("corner");
    expect(m.kind === "corner" && m.walls.map((w) => w.id)).toEqual([b.id]);
  });
  it("finds a T-junction where an end lands on another wall's side", () => {
    const m = endMeeting(doc, c, "start");
    expect(m.kind === "t-junction" && m.wall.id).toBe(a.id);
  });
  it("calls an end that meets nothing free", () => {
    expect(endMeeting(doc, a, "start").kind).toBe("free");
    expect(endMeeting(doc, c, "end").kind).toBe("free");
  });
  it("lists the walls that run into a wall along its length", () => {
    expect(junctionsAlong(doc, a).map((j) => [j.wall.id, j.at])).toEqual([[c.id, 2]]);
    expect(junctionsAlong(doc, b)).toEqual([]);
  });
  it("ignores walls on another story", () => {
    const other = structuredClone(doc);
    other.stories.push({ ...other.stories[0], id: "story-2", level: 2 });
    const bb = other.elements.find((e) => e.id === b.id)!;
    (bb as typeof b).storyId = "story-2";
    expect(endMeeting(other, other.elements.find((e) => e.id === a.id) as typeof a, "end").kind).toBe("free");
  });
});
