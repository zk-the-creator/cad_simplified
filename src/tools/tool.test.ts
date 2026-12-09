import { describe, expect, it } from "vitest";
import { clickTargetFor } from "./tool";
import { altOpensElevation } from "./selectTool";

const nothing = { selectedId: null, selectedComponent: null, selectedPart: null };
const wallSelected = { selectedId: "wall-1", selectedComponent: null, selectedPart: null };
const onWall = (part: string | null) => ({ id: "wall-1", hostId: "wall-1", part });
const onWindow = { id: "opening-2", hostId: "wall-1", part: null };

describe("what a plain click in the Selector acts on", () => {
  it("nothing under the pointer: nothing", () => {
    expect(clickTargetFor(wallSelected, null)).toBeNull();
  });

  it("the first click on a wall takes the whole wall, whatever part of it or whatever on it was hit", () => {
    for (const picked of [onWall("face:interior"), onWall("layer:2"), onWall("framing:7"), onWall(null), onWindow]) {
      expect(clickTargetFor(nothing, picked)).toEqual({ id: "wall-1", component: false, part: null });
      expect(clickTargetFor({ ...nothing, selectedId: "wall-9" }, picked)).toEqual({ id: "wall-1", component: false, part: null });
    }
  });

  it("on the selected wall, a hosted element is taken on its own - with the part of it that was hit", () => {
    expect(clickTargetFor(wallSelected, onWindow)).toEqual({ id: "opening-2", component: true, part: null });
    expect(clickTargetFor(wallSelected, { id: "trim-3", hostId: "wall-1", part: "cap" })).toEqual({ id: "trim-3", component: true, part: "cap" });
  });

  it("on the selected wall, a face, a layer or a framing member is taken as that part", () => {
    for (const part of ["face:interior", "face:exterior", "layer:0", "framing:12"]) {
      expect(clickTargetFor(wallSelected, onWall(part))).toEqual({ id: "wall-1", component: false, part });
    }
  });

  it("a click on the part that already has the focus goes back to the whole wall", () => {
    const focused = { ...wallSelected, selectedPart: "layer:1" };
    expect(clickTargetFor(focused, onWall("layer:1"))).toEqual({ id: "wall-1", component: false, part: null });
    expect(clickTargetFor(focused, onWall("layer:2"))).toEqual({ id: "wall-1", component: false, part: "layer:2" });
  });

  it("a surface that is no part (the cut sides of an opening) takes the whole wall", () => {
    expect(clickTargetFor({ ...wallSelected, selectedPart: "face:interior" }, onWall(null))).toEqual({ id: "wall-1", component: false, part: null });
  });

  it("from a focused component, a click on the wall's face takes the face (a component's own part name is not a wall part)", () => {
    const onCap = { selectedId: "wall-1", selectedComponent: "trim-3", selectedPart: "cap" };
    expect(clickTargetFor(onCap, onWall("face:interior"))).toEqual({ id: "wall-1", component: false, part: "face:interior" });
    expect(clickTargetFor(onCap, onWindow)).toEqual({ id: "opening-2", component: true, part: null });
  });
});

describe("what a plain click acts on, on a foundation", () => {
  const foundationSelected = { selectedId: "foundation-1", selectedComponent: null, selectedPart: null };
  const onFoundation = (part: string | null) => ({ id: "foundation-1", hostId: "foundation-1", part });
  const onAccess = { id: "access-4", hostId: "foundation-1", part: null };
  it("the first click takes the whole foundation", () => {
    for (const picked of [onFoundation("footing:edge-2"), onFoundation("wall:edge-1"), onAccess]) {
      expect(clickTargetFor(nothing, picked)).toEqual({ id: "foundation-1", component: false, part: null });
    }
  });
  it("then an access is taken on its own, and a part as that part", () => {
    expect(clickTargetFor(foundationSelected, onAccess)).toEqual({ id: "access-4", component: true, part: null });
    expect(clickTargetFor(foundationSelected, onFoundation("footing:edge-2"))).toEqual({ id: "foundation-1", component: false, part: "footing:edge-2" });
  });
  it("the same part again goes back to the foundation", () => {
    expect(clickTargetFor({ ...foundationSelected, selectedPart: "slab" }, onFoundation("slab"))).toEqual({ id: "foundation-1", component: false, part: null });
  });
});

describe("Alt in the Selector", () => {
  it("opens a wall's elevation only in Floorplan View with exactly one wall selected", () => {
    expect(altOpensElevation("floorplan", "wall")).toBe(true);
    expect(altOpensElevation("floorplan", undefined)).toBe(false); // nothing, or several, selected
    expect(altOpensElevation("floorplan", "opening")).toBe(false);
    expect(altOpensElevation("floorplan", "foundation")).toBe(true); // (the Foundation Tool's Access & Penetrations)
    expect(altOpensElevation("3d", "foundation")).toBe(false);
    expect(altOpensElevation("3d", "wall")).toBe(false);
    expect(altOpensElevation("framing", "wall")).toBe(false);
  });
});
