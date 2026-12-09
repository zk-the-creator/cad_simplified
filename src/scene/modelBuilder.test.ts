import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { addWall, createDocument } from "../document/document";
import { newOpening, setOpeningType } from "../document/openings";
import { newTrim } from "../document/trim";
import { newFixture } from "../document/fixtures";
import { rebuildModel } from "./modelBuilder";
import { footprintEdges, newAccess, newFoundation, setAccessType } from "../document/foundations";

/** Two framed walls meeting at a corner (so there is a corner fill), one with a window, a baseboard and a receptacle; and a concrete wall with a window. */
function house() {
  const doc = createDocument();
  const a = addWall(doc, { storyId: "story-1", start: { x: 4, z: 0 }, end: { x: 0, z: 0 }, wallType: "exterior" });
  const b = addWall(doc, { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: 0, z: 4 }, wallType: "exterior" });
  for (const w of [a, b]) w.exteriorSide = "right"; // the outside of the corner: there is a fill to hide
  const concrete = addWall(doc, { storyId: "story-1", start: { x: 8, z: 0 }, end: { x: 12, z: 0 }, wallType: "foundation" });
  const window = newOpening(doc, a.id, { distanceAlongWall: 2, width: 0.9, height: 1, sillHeight: 0.9 });
  setOpeningType(doc, window, "window");
  const inConcrete = newOpening(doc, concrete.id, { distanceAlongWall: 2, width: 0.9, height: 1, sillHeight: 0.9 });
  setOpeningType(doc, inConcrete, "window");
  const base = newTrim(doc, a.id, "baseboard", "interior");
  const fixture = newFixture(doc, b.id, "interior", "duplex-receptacle", 2, 0.4);
  return { doc, a, b, concrete, window, inConcrete, base, fixture };
}

const opacities = (object: THREE.Object3D): number[] => {
  const found: number[] = [];
  object.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh) for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) found.push(m.transparent ? m.opacity : 1);
  });
  return found;
};
/** Shown = the object and everything above it is visible (what picking, outlines and the .glb export go by). */
const shown = (object: THREE.Object3D): boolean => { for (let o: THREE.Object3D | null = object; o; o = o.parent) if (!o.visible) return false; return true; };

describe("the Framing View (setModelView)", () => {
  it("finish: the finished building, the framing hidden", () => {
    const h = house();
    const built = rebuildModel(new THREE.Group(), h.doc);
    expect(built.modelView).toBe("finish");
    expect([...built.framing.keys()].sort()).toEqual([h.a.id, h.b.id].sort()); // a concrete wall has no framing
    for (const group of built.framing.values()) expect(shown(group)).toBe(false);
    for (const id of [h.a.id, h.b.id, h.concrete.id, h.window.id, h.base.id, h.fixture.id]) expect(shown(built.objects.get(id)!), id).toBe(true);
    expect(built.generated.length).toBeGreaterThan(0);
    for (const fill of built.generated) expect(shown(fill)).toBe(true);
  });

  it("framing: the skin comes off - framing shows, framed walls' finish, trim and corner fills hide, units and fixtures turn to ghosts", () => {
    const h = house();
    const built = rebuildModel(new THREE.Group(), h.doc);
    const solid = Math.max(...opacities(built.objects.get(h.fixture.id)!));
    built.setModelView("framing");
    for (const group of built.framing.values()) expect(shown(group)).toBe(true);
    expect(shown(built.objects.get(h.a.id)!)).toBe(false);
    expect(shown(built.objects.get(h.b.id)!)).toBe(false);
    expect(shown(built.objects.get(h.base.id)!)).toBe(false);
    for (const fill of built.generated) expect(shown(fill)).toBe(false);
    // the units stay, as ghosts
    for (const id of [h.window.id, h.fixture.id]) {
      expect(shown(built.objects.get(id)!), id).toBe(true);
      expect(Math.max(...opacities(built.objects.get(id)!)), id).toBeCloseTo(0.15, 6);
    }
    // a concrete wall has no framing: it stays solid, and so does the window in it
    expect(shown(built.objects.get(h.concrete.id)!)).toBe(true);
    expect(Math.max(...opacities(built.objects.get(h.inConcrete.id)!))).toBe(1);
    // every framing member is a mesh that answers to its wall and names its part
    const group = built.framing.get(h.a.id)!;
    expect(group.userData.elementId).toBe(h.a.id);
    expect(group.name).toBe(`${h.a.id}-framing`);
    const members: THREE.Object3D[] = [];
    group.traverse((o) => { if ((o as THREE.Mesh).isMesh) members.push(o); });
    expect(members.length).toBeGreaterThan(10);
    members.forEach((m, n) => expect(m.userData.part).toBe(`framing:${n}`));
    // and back
    built.setModelView("finish");
    for (const g of built.framing.values()) expect(shown(g)).toBe(false);
    for (const id of [h.a.id, h.b.id, h.base.id, h.window.id]) expect(shown(built.objects.get(id)!), id).toBe(true);
    expect(Math.max(...opacities(built.objects.get(h.fixture.id)!))).toBe(solid);
    for (const fill of built.generated) expect(shown(fill)).toBe(true);
  });

  it("the view survives a rebuild, and fading a story", () => {
    const h = house();
    const model = new THREE.Group();
    rebuildModel(model, h.doc).setModelView("framing");
    h.a.height += 0.1; // any edit
    const built = rebuildModel(model, h.doc);
    expect(built.modelView).toBe("framing");
    expect(shown(built.framing.get(h.a.id)!)).toBe(true);
    expect(shown(built.objects.get(h.a.id)!)).toBe(false);
    expect(Math.max(...opacities(built.objects.get(h.window.id)!))).toBeCloseTo(0.15, 6);
    // a faded story is fainter still - framing and ghosts alike - and comes back as it was
    built.setStoryFaded("story-1", true);
    expect(Math.max(...opacities(built.framing.get(h.a.id)!))).toBeCloseTo(0.1, 6);
    expect(Math.max(...opacities(built.objects.get(h.window.id)!))).toBeLessThanOrEqual(0.1 + 1e-9);
    expect(shown(built.objects.get(h.a.id)!)).toBe(false); // still hidden
    built.setStoryFaded("story-1", false);
    expect(Math.max(...opacities(built.framing.get(h.a.id)!))).toBe(1);
    expect(Math.max(...opacities(built.objects.get(h.window.id)!))).toBeCloseTo(0.15, 6);
    // fading in the finish view is unchanged: everything faint, then back
    built.setModelView("finish");
    built.setStoryFaded("story-1", true);
    expect(Math.max(...opacities(built.objects.get(h.a.id)!))).toBeCloseTo(0.1, 6);
    built.setStoryFaded("story-1", false);
    expect(Math.max(...opacities(built.objects.get(h.a.id)!))).toBe(1);
    rebuildModel(model, createDocument()).setModelView("finish"); // (leave the module's remembered view as other tests expect it)
  });
});

describe("foundations in the model", () => {
  const FT = 0.3048, IN = 0.0254;
  function basement() {
    const doc = createDocument();
    const f = newFoundation(doc, "story-1", "basement", [{ x: 0, z: 0 }, { x: 30 * FT, z: 0 }, { x: 30 * FT, z: 20 * FT }, { x: 0, z: 20 * FT }]);
    const a = newAccess(doc, f.id, { edgeId: footprintEdges(f)[0].id }, { distanceAlongEdge: 10 * FT, width: 36 * IN, height: 24 * IN, sillHeight: 5 * FT });
    setAccessType(doc, a, "basement-window");
    return { doc, f, a };
  }
  it("maps the foundation and its accesses by id, in the foundation's story", () => {
    const { doc, f, a } = basement();
    const built = rebuildModel(new THREE.Group(), doc);
    expect(built.objects.get(f.id)?.userData.kind).toBe("foundation");
    expect(built.objects.get(a.id)?.userData.elementId).toBe(a.id);
    expect(built.objects.get(a.id)?.parent).toBe(built.storyGroups.get("story-1"));
  });
  it("stays solid in the Framing View", () => {
    const { doc, f } = basement();
    const built = rebuildModel(new THREE.Group(), doc);
    built.setModelView("framing");
    expect(shown(built.objects.get(f.id)!)).toBe(true);
    expect(opacities(built.objects.get(f.id)!).filter((o) => o === 1).length).toBeGreaterThan(5); // not ghosted
  });
  it("exports the entire foundation, or only what is above grade", () => {
    const { doc } = basement();
    const built = rebuildModel(new THREE.Group(), doc);
    const below = built.belowGrade();
    expect(below.length).toBeGreaterThan(0);
    const restore = built.prepareExport("visible");
    expect(below.every((o) => !o.visible)).toBe(true);
    restore();
    expect(below.every((o) => o.visible)).toBe(true);
    built.prepareExport("entire")();
    expect(below.every((o) => o.visible)).toBe(true);
  });
});
