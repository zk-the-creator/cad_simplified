import { describe, expect, it } from "vitest";
import { addWall } from "../document/document";
import { newOpening } from "../document/openings";
import { newFixture } from "../document/fixtures";
import { Editor } from "./editor";

function setup() {
  const editor = new Editor();
  const wall = addWall(editor.doc, { storyId: editor.activeStoryId, start: { x: 0, z: 0 }, end: { x: 5, z: 0 } });
  editor.documentChanged();
  return { editor, wall };
}

describe("the editor's defaults", () => {
  it("shows U.S. customary units, and the grid follows", () => {
    const editor = new Editor();
    expect(editor.units).toBe("imperial");
    expect(editor.grid.cell).toBeCloseTo(0.3048);
  });
});

describe("focusing a part of a wall", () => {
  it("needs exactly one selected wall", () => {
    const { editor, wall } = setup();
    editor.focusPart("face:interior");
    expect(editor.selectedPart).toBeNull();
    editor.select(wall.id);
    editor.focusPart("face:interior");
    expect(editor.selectedPart).toBe("face:interior");
    expect(editor.selectedComponent).toBeNull();
    expect(editor.selectedId).toBe(wall.id);
  });

  it("emits selection, once per change", () => {
    const { editor, wall } = setup();
    editor.select(wall.id);
    let count = 0;
    editor.on("selection", () => count++);
    editor.focusPart("layer:1");
    editor.focusPart("layer:1");
    expect(count).toBe(1);
    editor.focusPart(null);
    expect(count).toBe(2);
    expect(editor.selectedPart).toBeNull();
  });

  it("takes the focus from a component, and a component takes it back", () => {
    const { editor, wall } = setup();
    const opening = newOpening(editor.doc, wall.id, { distanceAlongWall: 2, width: 0.6, height: 0.6, sillHeight: 1 });
    expect(editor.documentChanged()).toBe(true);
    editor.select(opening.id);
    expect(editor.selectedComponent).toBe(opening.id);
    editor.focusPart("framing:3");
    expect(editor.selectedComponent).toBeNull();
    expect(editor.selectedPart).toBe("framing:3");
    editor.focusComponent(opening.id);
    expect(editor.selectedComponent).toBe(opening.id);
    expect(editor.selectedPart).toBeNull();
  });

  it("is dropped like the component focus: selecting the wall again, another selection, Esc's step back", () => {
    const { editor, wall } = setup();
    editor.select(wall.id);
    editor.focusPart("face:exterior");
    editor.select(wall.id); // a click on the wall itself
    expect(editor.selectedPart).toBeNull();
    editor.focusPart("face:exterior");
    editor.focusComponent(null); // Esc
    expect(editor.selectedPart).toBeNull();
    expect(editor.selectedId).toBe(wall.id);
    editor.focusPart("face:exterior");
    editor.setSelection([]);
    expect(editor.selectedPart).toBeNull();
    editor.select(wall.id);
    editor.focusPart("face:exterior");
    editor.toggleSelected(wall.id);
    expect(editor.selectedPart).toBeNull();
  });

  it("goes when its wall goes", () => {
    const { editor, wall } = setup();
    editor.select(wall.id);
    editor.focusPart("layer:0");
    editor.undo(); // the wall is gone
    expect(editor.selectedIds).toEqual([]);
    expect(editor.selectedPart).toBeNull();
  });
});

describe("a Wall Elevation", () => {
  it("exists only in Floorplan View and ends with it", () => {
    const { editor, wall } = setup();
    let count = 0;
    editor.on("elevation", () => count++);
    editor.setElevation({ wallId: wall.id, face: "interior" }); // 3D View: no
    expect(editor.elevation).toBeNull();
    editor.setView("floorplan");
    editor.setElevation({ wallId: wall.id, face: "interior" });
    expect(editor.elevation).toEqual({ wallId: wall.id, face: "interior" });
    editor.setElevation({ wallId: wall.id, face: "interior" }); // no change, no event
    editor.setElevation({ wallId: wall.id, face: "exterior" }); // the flip
    expect(count).toBe(2);
    editor.setView("3d");
    expect(editor.elevation).toBeNull();
    expect(count).toBe(3);
  });
});

describe("a refused change", () => {
  it("names the element it was about when that element still exists", () => {
    const { editor, wall } = setup();
    const opening = newOpening(editor.doc, wall.id, { distanceAlongWall: 2, width: 0.6, height: 0.6, sillHeight: 1 });
    expect(editor.documentChanged()).toBe(true);
    let rejected = 0;
    editor.on("rejected", () => rejected++);
    opening.distanceAlongWall = 40; // far off the wall
    expect(editor.documentChanged()).toBe(false);
    expect(rejected).toBe(1);
    expect(editor.lastRejection).toBeTruthy();
    expect(editor.lastRejectionId).toBe(opening.id);
    expect(editor.doc.elements.find((e) => e.id === opening.id)).toMatchObject({ distanceAlongWall: 2 });
  });

  it("names what was in the way when the refused element was new (it is gone again)", () => {
    const { editor, wall } = setup();
    const first = newOpening(editor.doc, wall.id, { distanceAlongWall: 2, width: 0.6, height: 0.6, sillHeight: 1 });
    expect(editor.documentChanged()).toBe(true);
    newOpening(editor.doc, wall.id, { distanceAlongWall: 2.1, width: 0.6, height: 0.6, sillHeight: 1 }); // overlaps the first
    expect(editor.documentChanged()).toBe(false);
    expect(editor.lastRejectionId).toBe(first.id);
  });
});

describe("derived values", () => {
  it("a wall is hot / wet exactly while it hosts an electrical / a plumbing fixture", () => {
    const { editor, wall } = setup();
    const current = () => editor.doc.elements.find((e) => e.id === wall.id) as typeof wall;
    expect(current().hot).toBe(false);
    newFixture(editor.doc, wall.id, "interior", "duplex-receptacle", 2, 0.4);
    expect(editor.documentChanged()).toBe(true);
    expect(current().hot).toBe(true);
    expect(current().wet).toBe(false);
    editor.undo();
    expect(current().hot).toBe(false);
  });

  it("revision counts every change of the document", () => {
    const { editor } = setup();
    const before = editor.revision;
    editor.documentChanged();
    editor.undo();
    expect(editor.revision).toBe(before + 2);
  });
});

describe("a foundation's parts and accesses", () => {
  async function foundationSetup() {
    const { newFoundation, newAccess, footprintEdges } = await import("../document/foundations");
    const editor = new Editor();
    const f = newFoundation(editor.doc, editor.activeStoryId, "crawlspace", [{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 10, z: -8 }, { x: 0, z: -8 }]);
    const edge = footprintEdges(f)[0];
    const a = newAccess(editor.doc, f.id, { edgeId: edge.id }, { distanceAlongEdge: edge.length / 2, width: 0.6, height: 0.4, sillHeight: 0.05 });
    editor.documentChanged();
    return { editor, f, a, edge };
  }
  it("an access selects its foundation and has the focus, like an opening of a wall", async () => {
    const { editor, f, a } = await foundationSetup();
    editor.select(a.id);
    expect(editor.selectedIds).toEqual([f.id]);
    expect(editor.selectedComponent).toBe(a.id);
    expect(editor.component?.id).toBe(a.id);
    editor.focusComponent(null);
    expect(editor.selectedComponent).toBeNull();
    expect(editor.selectedId).toBe(f.id);
  });
  it("a part of the single selected foundation can have the focus, and keeps it through a change", async () => {
    const { editor, f, edge } = await foundationSetup();
    editor.focusPart(`footing:${edge.id}`);
    expect(editor.selectedPart).toBeNull(); // (nothing selected yet)
    editor.select(f.id);
    editor.focusPart(`footing:${edge.id}`);
    expect(editor.selectedPart).toBe(`footing:${edge.id}`);
    f.crawlspace.vents.enabled = !f.crawlspace.vents.enabled;
    editor.documentChanged();
    expect(editor.selectedPart).toBe(`footing:${edge.id}`);
    editor.toggleSelected(f.id);
    expect(editor.selectedPart).toBeNull();
  });
  it("Shift + click on an access toggles its foundation", async () => {
    const { editor, f, a } = await foundationSetup();
    editor.toggleSelected(a.id);
    expect(editor.selectedIds).toEqual([f.id]);
  });
  it("a foundation's elevation names its edge; flipping the face keeps it", async () => {
    const { editor, f, edge } = await foundationSetup();
    editor.setView("floorplan");
    editor.select(f.id);
    let count = 0;
    editor.on("elevation", () => count++);
    editor.setElevation({ wallId: f.id, face: "exterior", edgeId: edge.id });
    editor.setElevation({ ...editor.elevation!, face: "interior" });
    expect(editor.elevation).toEqual({ wallId: f.id, face: "interior", edgeId: edge.id });
    editor.setElevation({ wallId: f.id, face: "interior", edgeId: "other" });
    expect(count).toBe(3);
  });
});
