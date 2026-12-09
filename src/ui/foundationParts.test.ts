import { describe, expect, it } from "vitest";
import { FOUNDATION_PART_KINDS, foundationPartName, parseFoundationPart } from "./foundationParts";

describe("foundation part names", () => {
  it("read every kind of part and write it back the same", () => {
    for (const name of ["slab", "thickened-edge", "ground", "wall:e-3", "footing:e-1", "edge:e-2", "interior-footing:path-1", "pad:pad-2", "pier:pier-4", "beam:beam-1", "well:access-7", "section:0", "section:11", "vent:e-2:3"]) {
      const part = parseFoundationPart(name);
      expect(part, name).not.toBeNull();
      expect(foundationPartName(part!)).toBe(name);
    }
  });
  it("keep what each part is about: its edge, its id, its number", () => {
    expect(parseFoundationPart("footing:e-1")).toEqual({ kind: "footing", edgeId: "e-1" });
    expect(parseFoundationPart("pier:pier-4")).toEqual({ kind: "pier", id: "pier-4" });
    expect(parseFoundationPart("vent:e-2:3")).toEqual({ kind: "vent", edgeId: "e-2", index: 3 });
    expect(parseFoundationPart("section:2")).toEqual({ kind: "section", index: 2 });
  });
  it("turn down names that are not foundation parts (a wall's parts, broken names)", () => {
    for (const name of [null, "", "face:interior", "layer:2", "framing:5", "wall", "footing:", "slab:1", "section:x", "vent:e-2", "vent:e-2:a", "pier:"]) {
      expect(parseFoundationPart(name), String(name)).toBeNull();
    }
  });
  it("name the parts as the person asked: the strip at the bottom is the Perimeter Footing, the concrete above it the Foundation Wall", () => {
    expect(FOUNDATION_PART_KINDS.footing.label).toBe("Perimeter Footing");
    expect(FOUNDATION_PART_KINDS.wall.label).toBe("Foundation Wall");
    expect(FOUNDATION_PART_KINDS.ground.label).toBe("Crawlspace Floor");
    expect(FOUNDATION_PART_KINDS.edge.label).toBe("Footprint Edge");
  });
});
