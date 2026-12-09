import { describe, expect, it } from "vitest";
import { addWall, createDocument } from "../document/document";
import { faceSign } from "../document/host";
import { wallAxis } from "../document/assemblies";
import { elevationFacePoint, elevationLabel, openingAtFacePoint, otherFace, wallElevationTarget } from "./elevation";
import type { OpeningElement } from "../document/types";

function setup() {
  const doc = createDocument();
  const wall = addWall(doc, { storyId: "story-1", start: { x: 1, z: 2 }, end: { x: 5, z: 2 } }); // runs east, 4 m long
  return { doc, wall };
}

describe("what a Wall Elevation looks at", () => {
  it("is the middle of the face, with the face's size", () => {
    const { doc, wall } = setup();
    const axis = wallAxis(wall);
    const target = wallElevationTarget(doc, wall, "interior")!;
    expect(target.width).toBeCloseTo(4);
    expect(target.height).toBeCloseTo(wall.height);
    expect(target.center.x).toBeCloseTo((axis.start.x + axis.end.x) / 2);
    expect(target.center.y).toBeCloseTo(doc.stories[0].baseElevation + wall.baseOffset + wall.height / 2);
    // on the face: half the wall's thickness off the body's centerline
    expect(Math.abs(target.center.z - axis.start.z)).toBeCloseTo(wall.thickness / 2);
  });

  it("looks from outside the face: the normal is level, a unit long, square to the wall and points away from its body", () => {
    const { doc, wall } = setup();
    const axis = wallAxis(wall);
    for (const face of ["interior", "exterior"] as const) {
      const t = wallElevationTarget(doc, wall, face)!;
      expect(Math.hypot(t.normal.x, t.normal.z)).toBeCloseTo(1);
      expect(t.normal.x * (axis.end.x - axis.start.x) + t.normal.z * (axis.end.z - axis.start.z)).toBeCloseTo(0);
      // the face's middle lies on the normal's side of the centerline
      expect((t.center.z - axis.start.z) * t.normal.z).toBeGreaterThan(0);
    }
  });

  it("the two faces are seen from opposite sides", () => {
    const { doc, wall } = setup();
    const a = wallElevationTarget(doc, wall, "interior")!, b = wallElevationTarget(doc, wall, "exterior")!;
    expect(a.normal.x).toBeCloseTo(-b.normal.x);
    expect(a.normal.z).toBeCloseTo(-b.normal.z);
    // wall-local +Z is the wall's right side: going east (+x) that is south (+z)
    expect(a.normal.z).toBeCloseTo(faceSign(wall, "interior"));
  });

  it("follows a wall in any direction, and the story's height", () => {
    const doc = createDocument();
    doc.stories[0].baseElevation = 3;
    const wall = addWall(doc, { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: 0, z: 6 } }); // runs south
    const t = wallElevationTarget(doc, wall, "exterior")!;
    expect(Math.abs(t.normal.x)).toBeCloseTo(1);
    expect(t.normal.z).toBeCloseTo(0);
    expect(t.center.z).toBeCloseTo(3);
    expect(t.center.y).toBeCloseTo(3 + wall.baseOffset + wall.height / 2);
    expect(t.center.x * t.normal.x).toBeGreaterThan(0);
  });

  it("is null for a wall whose story is gone", () => {
    const { doc, wall } = setup();
    expect(wallElevationTarget(doc, { ...wall, storyId: "nope" }, "interior")).toBeNull();
  });
});

describe("the elevation's label and faces", () => {
  it("names the face", () => {
    expect(elevationLabel("interior")).toBe("Wall Elevation (Interior face)");
    expect(elevationLabel("exterior")).toBe("Wall Elevation (Exterior face)");
  });
  it("flips between the two faces", () => {
    expect(otherFace("interior")).toBe("exterior");
    expect(otherFace("exterior")).toBe("interior");
  });
});

describe("a pointer ray on the elevation's face", () => {
  /** The ray of an elevation camera: from in front of the face, straight at it, through a point of the wall. */
  function rayAt(doc: ReturnType<typeof setup>["doc"], wall: ReturnType<typeof setup>["wall"], face: "interior" | "exterior", x: number, y: number) {
    const t = wallElevationTarget(doc, wall, face)!;
    const axis = wallAxis(wall), len = Math.hypot(axis.end.x - axis.start.x, axis.end.z - axis.start.z);
    const dir = { x: (axis.end.x - axis.start.x) / len, z: (axis.end.z - axis.start.z) / len };
    const bottom = t.center.y - wall.height / 2;
    // a point on the body's centerline, pushed 10 m out along the face's normal
    return {
      origin: { x: axis.start.x + dir.x * x + t.normal.x * 10, y: bottom + y, z: axis.start.z + dir.z * x + t.normal.z * 10 },
      direction: { x: -t.normal.x, y: 0, z: -t.normal.z },
    };
  }

  it("lands at the distance along the wall and the height above its bottom, from either face", () => {
    const { doc, wall } = setup();
    for (const face of ["interior", "exterior"] as const) {
      const at = elevationFacePoint(doc, wall, face, rayAt(doc, wall, face, 1.25, 0.9))!;
      expect(at.x).toBeCloseTo(1.25);
      expect(at.y).toBeCloseTo(0.9);
      expect(at.distance).toBeCloseTo(10 - wall.thickness / 2);
    }
  });

  it("works for a wall in any direction on a raised story", () => {
    const doc = createDocument();
    doc.stories[0].baseElevation = 3;
    const wall = addWall(doc, { storyId: "story-1", start: { x: 2, z: 1 }, end: { x: -1, z: 5 } });
    const at = elevationFacePoint(doc, wall, "exterior", rayAt(doc, wall, "exterior", 4, 2))!;
    expect(at.x).toBeCloseTo(4);
    expect(at.y).toBeCloseTo(2);
  });

  it("is null for a ray along the face or pointing away from it", () => {
    const { doc, wall } = setup();
    const ray = rayAt(doc, wall, "interior", 1, 1);
    expect(elevationFacePoint(doc, wall, "interior", { origin: ray.origin, direction: { x: 1, y: 0, z: 0 } })).toBeNull();
    expect(elevationFacePoint(doc, wall, "interior", { origin: ray.origin, direction: { x: -ray.direction.x, y: 0, z: -ray.direction.z } })).toBeNull();
  });
});

describe("the opening under a point of the face", () => {
  const opening = (id: string, wallId: string, distanceAlongWall: number): OpeningElement =>
    ({ id, kind: "opening", wallId, distanceAlongWall, width: 1, height: 1.2, sillHeight: 0.9 } as OpeningElement);

  it("is the one whose rough opening holds the point - only on that wall", () => {
    const { doc, wall } = setup();
    doc.elements.push(opening("opening-a", wall.id, 1), opening("opening-b", wall.id, 3), opening("opening-c", "wall-other", 2));
    expect(openingAtFacePoint(doc, wall.id, 1.2, 1.5)?.id).toBe("opening-a");
    expect(openingAtFacePoint(doc, wall.id, 3.49, 2.09)?.id).toBe("opening-b");
    expect(openingAtFacePoint(doc, wall.id, 2, 1.5)).toBeNull(); // between the two (the other wall's opening does not count)
    expect(openingAtFacePoint(doc, wall.id, 1, 0.5)).toBeNull(); // below the sill
    expect(openingAtFacePoint(doc, wall.id, 1, 2.2)).toBeNull(); // above the head
  });
});
