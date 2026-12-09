import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { addWall, createDocument } from "../document/document";
import { DOOR_MATERIALS, HARDWARE_FINISHES, WINDOW_PRESETS, applyWindowPreset, doorLeaves, fitDoorToRough, newOpening, setOpeningType, syncDoorMovement } from "../document/openings";
import { swapOrientation } from "../document/wallTypes";
import type { BuildingDocument, DoorSpec, OpeningElement, WallElement, WindowPreset, WindowSpec } from "../document/types";
import { buildOpening, buildSwingMarks, windowSections } from "./openings";
import { buildElement, movementFlagged } from "./index";

const IN = 0.0254;

function setup(wallType: WallElement["wallType"] = "exterior") {
  const doc = createDocument();
  const wall = addWall(doc, { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: 6, z: 0 }, wallType });
  const ctx = { doc, materialFor: () => new THREE.MeshStandardMaterial() };
  const make = (type: OpeningElement["type"], rect = { distanceAlongWall: 3, width: 0.9, height: 1.2, sillHeight: 0.9 }) => {
    const o = newOpening(doc, wall.id, rect);
    setOpeningType(doc, o, type);
    return o;
  };
  const build = (o: OpeningElement) => buildOpening(o, wall, ctx);
  return { doc, wall, ctx, make, build };
}
const door = (s: ReturnType<typeof setup>, change: (d: DoorSpec, o: OpeningElement) => void = () => {}) => {
  const o = s.make("door", { distanceAlongWall: 3, width: 38 * IN, height: 82.5 * IN, sillHeight: 0 });
  change(o.door!, o);
  syncDoorMovement(o.door!);
  fitDoorToRough(o);
  return o;
};
const names = (object: THREE.Object3D): string[] => { const out: string[] = []; object.traverse((c) => { if (c.name) out.push(c.name); }); return out; };
const find = (object: THREE.Object3D, name: string) => object.getObjectByName(name)!;
/** A number that differs when the shape of the named meshes differs: vertex count plus a sum over the coordinates. */
function signature(object: THREE.Object3D, name: string): string {
  let count = 0, sum = 0;
  object.traverse((c) => {
    if (c.name !== name) return;
    const p = (c as THREE.Mesh).geometry.getAttribute("position");
    count += p.count;
    for (let i = 0; i < p.array.length; i++) sum += Math.abs(p.array[i]) * ((i % 7) + 1);
  });
  return `${count}:${sum.toFixed(4)}`;
}

/** Every vertex is a finite number, and the object stays near its opening (nothing flung off by a bad transform). */
function expectSane(object: THREE.Object3D, o: OpeningElement, reach = 1.5) {
  object.updateMatrixWorld(true);
  const box = new THREE.Box3();
  object.traverse((c) => {
    const mesh = c as THREE.Mesh;
    if (!mesh.isMesh) return;
    const p = mesh.geometry.getAttribute("position");
    expect(p.count).toBeGreaterThan(0);
    let finite = true; // (one check per mesh, not per number: there are many thousands)
    for (let i = 0; i < p.array.length; i++) if (!Number.isFinite(p.array[i])) finite = false;
    expect(finite, mesh.name).toBe(true);
    expect(mesh.userData.layer).toBe("finish");
    expect(mesh.name).not.toBe("");
    box.expandByObject(mesh);
  });
  expect(box.min.x).toBeGreaterThan(o.distanceAlongWall - o.width / 2 - reach);
  expect(box.max.x).toBeLessThan(o.distanceAlongWall + o.width / 2 + reach);
  expect(box.min.y).toBeGreaterThan(o.sillHeight - 0.3);
  expect(box.max.y).toBeLessThan(o.sillHeight + o.height + 0.3);
  expect(Math.max(Math.abs(box.min.z), Math.abs(box.max.z))).toBeLessThan(reach);
  return box;
}

describe("buildOpening: every type", () => {
  it("unlisted: a thin outline frame just proud of both faces", () => {
    const s = setup();
    const o = s.make("unlisted");
    const object = s.build(o);
    expect(names(object)).toContain("outline");
    const box = expectSane(object, o);
    expect(box.max.z).toBeCloseTo(s.wall.thickness / 2 + 0.004, 5);
    expect(box.min.z).toBeCloseTo(-s.wall.thickness / 2 - 0.004, 5);
    expect(box.min.x).toBeCloseTo(3 - 0.45, 5); // it lines the hole: inside it, not around it
  });

  it("cased opening: jambs through the wall and casing on each face that has it", () => {
    const s = setup("interior");
    const o = s.make("cased-opening", { distanceAlongWall: 3, width: 1, height: 2.1, sillHeight: 0 });
    let object = s.build(o);
    expect(names(object)).toEqual(expect.arrayContaining(["jamb", "casing-interior", "casing-exterior"]));
    expectSane(object, o);
    o.cased!.casing.exterior = "none";
    o.cased!.casing.interior = "stepped";
    o.treatment.head = "arched";
    object = s.build(o);
    expect(names(object)).toContain("casing-interior");
    expect(names(object)).not.toContain("casing-exterior");
    expectSane(object, o);
  });

  it("passage: a corner finish on both faces, one shape per option", () => {
    const s = setup("interior");
    const o = s.make("passage", { distanceAlongWall: 3, width: 1, height: 2.1, sillHeight: 0 });
    const counts = new Set<number>();
    for (const finish of ["square-bead", "bullnose", "chamfer"] as const) {
      o.passage!.cornerFinish = finish;
      const object = s.build(o);
      expect(names(object)).toEqual(expect.arrayContaining(["corner-interior", "corner-exterior"]));
      expectSane(object, o);
      counts.add((find(object, "corner-interior") as THREE.Mesh).geometry.getAttribute("position").count);
    }
    expect(counts.size).toBe(3);
  });

  it("niche: back, sides and shelves inside the wall, on its own face", () => {
    const s = setup("interior");
    const o = s.make("niche", { distanceAlongWall: 3, width: 0.4, height: 0.6, sillHeight: 1 });
    o.niche!.shelves = 2;
    for (const face of ["interior", "exterior"] as const) {
      o.niche!.face = face;
      for (const back of ["match-wall", "tile", "wood"] as const) {
        o.niche!.backFinish = back;
        const object = s.build(o);
        expect(names(object)).toEqual(expect.arrayContaining(["niche-back", "niche-sides", "shelf-1", "shelf-2"]));
        const box = expectSane(object, o);
        const sign = (s.wall.exteriorSide === "left") === (face === "interior") ? 1 : -1; // interior is on the right when exterior is left
        const half = s.wall.thickness / 2;
        expect(sign > 0 ? box.max.z : -box.min.z).toBeCloseTo(half, 6);
        expect(sign > 0 ? box.min.z : -box.max.z).toBeCloseTo(half - o.niche!.depth, 6);
        // the back faces out of the recess
        const n = (find(object, "niche-back") as THREE.Mesh).geometry.getAttribute("normal");
        expect(n.getZ(0)).toBeCloseTo(sign, 6);
      }
    }
  });

  it("sill treatments add a stool and apron inside, or a sloped sill outside", () => {
    const s = setup();
    const o = s.make("window");
    o.treatment.sill = "stool-and-apron";
    const interior = s.wall.exteriorSide === "left" ? 1 : -1;
    let object = s.build(o);
    expect(names(object)).toEqual(expect.arrayContaining(["stool", "apron"]));
    object.updateMatrixWorld(true);
    expect(new THREE.Box3().setFromObject(find(object, "apron")).getCenter(new THREE.Vector3()).z * interior).toBeGreaterThan(s.wall.thickness / 2);
    o.treatment.sill = "sloped-exterior";
    object = s.build(o);
    const sillBox = new THREE.Box3().setFromObject(find(object, "sill-exterior"));
    expect(interior > 0 ? -sillBox.min.z : sillBox.max.z).toBeCloseTo(s.wall.thickness / 2 + 1.5 * IN, 5);
    o.treatment.sill = "none"; o.treatment.lining = "bullnose";
    expect(names(s.build(o))).toEqual(expect.arrayContaining(["corner-interior", "corner-exterior"]));
  });
});

describe("windows", () => {
  it("every preset builds: frame, one sash per section with glass, and its hardware", () => {
    for (const preset of Object.keys(WINDOW_PRESETS) as WindowPreset[]) {
      const s = setup();
      const o = s.make("window");
      applyWindowPreset(o, preset);
      const object = s.build(o);
      const all = names(object);
      expect(all).toContain("frame");
      o.window!.layout.sections.forEach((_, i) => expect(all).toEqual(expect.arrayContaining([`sash-${i + 1}`, `sash-${i + 1}-frame`, `glass-${i + 1}`])));
      expect(all.includes("latch")).toBe(preset !== "fixed");
      expect(all.includes("handle")).toBe(preset !== "fixed");
      expectSane(object, o);
    }
  });

  it("keeps the unit inside the rough opening, centered", () => {
    const s = setup();
    const o = s.make("window");
    const object = s.build(o);
    object.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(find(object, "frame"));
    expect(box.min.x).toBeCloseTo(3 - o.window!.unitWidth / 2, 6);
    expect(box.max.x).toBeCloseTo(3 + o.window!.unitWidth / 2, 6);
    expect(box.min.y).toBeCloseTo(0.9 + (1.2 - o.window!.unitHeight) / 2, 6);
    expect(Math.abs(box.min.z)).toBeLessThanOrEqual(s.wall.thickness / 2 + 1e-9);
    expect(Math.abs(box.max.z)).toBeLessThanOrEqual(s.wall.thickness / 2 + 1e-9);
  });

  it("a double-hung window: the bottom sash slides up, the top one down, each about its own origin", () => {
    const s = setup();
    const o = s.make("window");
    applyWindowPreset(o, "double-hung");
    const closed = s.build(o);
    o.window!.movement.openPercent = 50;
    const open = s.build(o);
    const [top, bottom] = windowSections(o);
    expect(top.axis).toBe("slide-down"); expect(bottom.axis).toBe("slide-up");
    expect(find(open, "sash-2").position.y - find(closed, "sash-2").position.y).toBeCloseTo(0.5 * 0.9 * (bottom.y1 - bottom.y0), 6);
    expect(find(open, "sash-1").position.y - find(closed, "sash-1").position.y).toBeCloseTo(-0.5 * 0.9 * (top.y1 - top.y0), 6);
    // single-hung: the top sash is fixed
    applyWindowPreset(o, "single-hung");
    expect(windowSections(o).map((x) => x.axis)).toEqual(["none", "slide-up"]);
  });

  it("a casement swings outward about its hinge edge; an awning about its top", () => {
    for (const flip of [false, true]) {
      const s = setup();
      if (flip) swapOrientation(s.wall);
      const exterior = s.wall.exteriorSide === "right" ? 1 : -1; // wall-local Z of the outside
      const o = s.make("window");
      applyWindowPreset(o, "casement");
      for (const axis of ["hinge-left", "hinge-right"] as const) {
        o.window!.movement = { axis, maxTravel: 90, openPercent: 100 };
        const object = s.build(o);
        object.updateMatrixWorld(true);
        const sash = find(object, "sash-1");
        const [section] = windowSections(o);
        // the pivot is on the hinge edge of the section (UNIT X -> wall-local X flips when the interior is on the left)
        const pivot = sash.getWorldPosition(new THREE.Vector3());
        const hingeUnitX = axis === "hinge-left" ? section.x0 : section.x1;
        expect(pivot.x).toBeCloseTo(3 + hingeUnitX * -exterior, 6);
        // fully open, the sash stands out of the wall on the exterior side
        const box = new THREE.Box3().setFromObject(sash);
        expect(exterior > 0 ? box.max.z : -box.min.z).toBeGreaterThan(section.x1 - section.x0 - 0.05);
        expect(exterior > 0 ? box.min.z : -box.max.z).toBeGreaterThan(-s.wall.thickness / 2);
      }
      applyWindowPreset(o, "awning");
      o.window!.movement.openPercent = 100;
      const object = s.build(o);
      object.updateMatrixWorld(true);
      const sash = find(object, "sash-1");
      const box = new THREE.Box3().setFromObject(sash);
      expect(exterior > 0 ? box.max.z : -box.min.z).toBeGreaterThan(0.3);
      expect(sash.getWorldPosition(new THREE.Vector3()).y).toBeCloseTo(0.9 + windowSections(o)[0].y1, 6);
    }
  });

  it("a slider's moving sash slides across the fixed one; the layout's proportions and mullions are honored", () => {
    const s = setup();
    const o = s.make("window", { distanceAlongWall: 3, width: 1.8, height: 1.2, sillHeight: 0.9 });
    applyWindowPreset(o, "slider");
    o.window!.movement.openPercent = 100;
    const [moving, fixed] = windowSections(o);
    expect(moving.axis).toBe("slide-right"); expect(fixed.axis).toBe("none");
    expect(moving.x1).toBeGreaterThan(fixed.x0); // meeting stiles overlap
    // a wide fixed center with a narrow casement each side
    applyWindowPreset(o, "casement");
    o.window!.layout = { direction: "columns", sections: [{ proportion: 1, operable: true }, { proportion: 2, operable: false }, { proportion: 1, operable: true }] };
    const sections = windowSections(o);
    expect(sections.map((x) => x.operable)).toEqual([true, false, true]);
    expect((sections[1].x1 - sections[1].x0) / (sections[0].x1 - sections[0].x0)).toBeCloseTo(2, 6);
    expect(sections[1].x0).toBeGreaterThan(sections[0].x1); // a mullion between
    const all = names(s.build(o));
    expect(all.filter((n) => /^sash-\d$/.test(n))).toHaveLength(3);
    // rows are listed top to bottom
    o.window!.layout = { direction: "rows", sections: [{ proportion: 1, operable: false }, { proportion: 3, operable: true }] };
    const rows = windowSections(o);
    expect(rows[0].y0).toBeGreaterThan(rows[1].y1);
  });

  it("grilles, glazing looks, latches and handles each make their own meshes", () => {
    const s = setup();
    const o = s.make("window");
    applyWindowPreset(o, "double-hung");
    const vertexCount = signature;
    const grilles = new Set<string>();
    for (const grille of ["none", "colonial", "prairie", "diamond", "top-row"] as const) {
      o.window!.grille = grille;
      const object = s.build(o);
      expect(names(object).includes("grille-1")).toBe(grille !== "none");
      grilles.add(vertexCount(object, "grille-1"));
      expectSane(object, o);
    }
    expect(grilles.size).toBe(5);
    for (const glazing of ["clear", "frosted", "tinted", "patterned"] as const) {
      o.window!.glazing = glazing;
      const material = (find(s.build(o), "glass-1") as THREE.Mesh).material as THREE.MeshStandardMaterial;
      expect(material.transparent).toBe(true);
      expect(material.userData.glazing).toBe(glazing);
    }
    const latches = new Set<string>(), handles = new Set<string>();
    for (const latch of ["none", "single-cam", "double-cam", "casement-lock", "awning-lock"] as WindowSpec["latch"][]) {
      o.window!.latch = latch;
      latches.add(vertexCount(s.build(o), "latch"));
    }
    for (const handle of ["none", "lift-rail", "finger-lifts", "crank", "pull"] as WindowSpec["handle"][]) {
      o.window!.handle = handle;
      handles.add(vertexCount(s.build(o), "handle"));
    }
    expect(latches.size).toBe(5);
    expect(handles.size).toBe(5);
  });

  it("side-by-side casements are mirrored: each hinges on its outer edge", () => {
    const s = setup();
    const o = s.make("window", { distanceAlongWall: 3, width: 1.8, height: 1.2, sillHeight: 0.9 });
    applyWindowPreset(o, "casement");
    const operable = { proportion: 1, operable: true };
    for (const axis of ["hinge-left", "hinge-right"] as const) {
      o.window!.movement.axis = axis;
      o.window!.layout = { direction: "columns", sections: [operable] };
      expect(windowSections(o).map((x) => x.axis)).toEqual([axis]); // a single one keeps its own side
      o.window!.layout = { direction: "columns", sections: [operable, operable] };
      expect(windowSections(o).map((x) => x.axis)).toEqual(["hinge-left", "hinge-right"]);
      o.window!.layout = { direction: "columns", sections: [operable, { proportion: 2, operable: false }, operable] };
      expect(windowSections(o).map((x) => x.axis)).toEqual(["hinge-left", "none", "hinge-right"]);
      o.window!.layout = { direction: "columns", sections: [operable, operable, operable] };
      expect(windowSections(o).map((x) => x.axis)).toEqual(["hinge-left", axis, "hinge-right"]); // the middle one keeps the window's side
    }
    // the pair's pivots are at the unit's two outer edges, and the plan marks follow
    o.window!.layout = { direction: "columns", sections: [operable, operable] };
    o.window!.movement.openPercent = 50;
    const object = s.build(o);
    object.updateMatrixWorld(true);
    const [left, right] = windowSections(o);
    const xs = ["sash-1", "sash-2"].map((name) => find(object, name).getWorldPosition(new THREE.Vector3()).x);
    expect(Math.abs(xs[0] - xs[1])).toBeCloseTo(right.x1 - left.x0, 6);
    const marks = find(buildSwingMarks(o, s.wall)!, "swing-arc") as THREE.LineSegments;
    marks.geometry.computeBoundingBox();
    const reach = marks.geometry.boundingBox!;
    expect(reach.min.x).toBeCloseTo(3 + left.x0, 5); // both arcs stay between the two hinges
    expect(reach.max.x).toBeCloseTo(3 + right.x1, 5);
  });

  it("under a curved head the unit follows the curve: frame, sash and glass are cut to it, with no separate arch-top", () => {
    for (const head of ["arched", "segmental"] as const) {
      const s = setup();
      const o = s.make("window", { distanceAlongWall: 3, width: 1, height: 1.5, sillHeight: 0.6 });
      o.treatment.head = head;
      o.window!.grille = "colonial";
      const object = s.build(o);
      expect(names(object)).not.toContain("arch-frame");
      expect(names(object)).not.toContain("arch-glass");
      object.updateMatrixWorld(true);
      const gap = (1 - o.window!.unitWidth) / 2;
      const frame = new THREE.Box3().setFromObject(find(object, "frame"));
      expect(frame.max.y, head).toBeCloseTo(0.6 + 1.5 - gap, 5); // up to the crown, the same gap all round
      expect(frame.max.x - frame.min.x, head).toBeCloseTo(o.window!.unitWidth, 5);
      // every piece stays under the rough opening's own curve, and is lower at its sides than at its middle
      const rise = head === "arched" ? 0.5 : 1 / 6, spring = 0.6 + 1.5 - rise;
      const curve = (x: number) => head === "arched" ? spring + Math.sqrt(Math.max(0, 0.25 - (x - 3) ** 2))
        : spring + Math.sqrt(Math.max(0, ((0.25 + rise * rise) / (2 * rise)) ** 2 - (x - 3) ** 2)) - ((0.25 + rise * rise) / (2 * rise) - rise);
      for (const name of ["frame", "sash-1-frame", "glass-1", "grille-1"]) {
        const mesh = find(object, name) as THREE.Mesh, p = mesh.geometry.getAttribute("position");
        let topMiddle = -Infinity, topSide = -Infinity, over = 0;
        for (let i = 0; i < p.count; i++) {
          const q = new THREE.Vector3().fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld);
          over = Math.max(over, q.y - curve(q.x));
          if (Math.abs(q.x - 3) < 0.15) topMiddle = Math.max(topMiddle, q.y); else if (Math.abs(q.x - 3) > 0.3) topSide = Math.max(topSide, q.y);
        }
        expect(over, head + " " + name).toBeLessThanOrEqual(1e-6);
        expect(topSide, head + " " + name).toBeLessThan(topMiddle - 0.02);
      }
      expectSane(object, o);
    }
  });
});

describe("doors", () => {
  it("every operation with every leaf arrangement builds its leaves as named pivots", () => {
    for (const operation of ["hinged", "sliding", "pocket", "bifold"] as const) {
      for (const leaves of ["single", "pair-equal", "pair-unequal", "panel-fixed"] as const) {
        for (const percent of [0, 60]) {
          const s = setup("interior");
          const o = door(s, (d) => { d.operation = operation; d.leaves = leaves; d.activeLeaf = "right"; d.movement.openPercent = percent; });
          o.door!.movement.openPercent = percent;
          const object = s.build(o);
          const all = names(object);
          expect(all).toContain("jamb");
          expect(all).toContain("leaf-active");
          if (leaves === "pair-equal" || leaves === "pair-unequal") expect(all).toContain("leaf-inactive");
          if (leaves === "panel-fixed") expect(all).toContain("leaf-fixed");
          expect(all.includes("track")).toBe(operation !== "hinged");
          if (operation === "bifold") expect(all).toContain("leaf-active-fold");
          expectSane(object, o, 2.2);
        }
      }
    }
  });

  it("a hinged leaf pivots on its hinge edge at the face it swings to, and swings to that side", () => {
    for (const flip of [false, true]) for (const swing of ["interior", "exterior"] as const) for (const hingeSide of ["left", "right"] as const) {
      const s = setup("interior");
      if (flip) swapOrientation(s.wall);
      const o = door(s, (d) => { d.swing = swing; d.hingeSide = hingeSide; d.movement.openPercent = 100; });
      o.door!.movement.openPercent = 100;
      const object = s.build(o);
      object.updateMatrixWorld(true);
      const leaf = find(object, "leaf-active");
      const [info] = doorLeaves(s.wall, o);
      const interior = s.wall.exteriorSide === "left" ? 1 : -1;
      const side = swing === "interior" ? interior : -interior;
      const pivot = leaf.getWorldPosition(new THREE.Vector3());
      expect(pivot.x).toBeCloseTo(info.hingeX, 6);
      expect(pivot.z).toBeCloseTo(side * s.wall.thickness / 2, 6);
      // open 90 degrees: the slab stands out from the wall on the swing side, at the hinge
      const box = new THREE.Box3().setFromObject(find(object, "leaf-active-slab"));
      expect(side > 0 ? box.max.z : -box.min.z).toBeCloseTo(s.wall.thickness / 2 + info.width, 4);
      expect(Math.min(Math.abs(box.min.x - info.hingeX), Math.abs(box.max.x - info.hingeX))).toBeLessThan(1e-4);
      expect(box.max.x - box.min.x).toBeCloseTo(o.door!.leafThickness, 4);
    }
  });

  it("a pocket door retracts into the wall; a sliding door travels along its face on a track", () => {
    const s = setup("interior");
    const o = door(s, (d) => { d.operation = "pocket"; d.slideDirection = "right"; });
    o.door!.movement.openPercent = 100;
    let object = s.build(o);
    object.updateMatrixWorld(true);
    const [info] = doorLeaves(s.wall, o);
    let box = new THREE.Box3().setFromObject(find(object, "leaf-active-slab"));
    const away = Math.sign(info.hingeX - info.freeX);
    expect(away > 0 ? box.min.x : -box.max.x).toBeCloseTo(away > 0 ? info.hingeX : -info.hingeX, 4); // fully past its trailing edge
    expect(Math.abs(box.min.z)).toBeLessThan(s.wall.thickness / 2); // inside the wall
    expect(Math.abs(box.max.z)).toBeLessThan(s.wall.thickness / 2);
    o.door!.operation = "sliding"; syncDoorMovement(o.door!);
    o.door!.movement.openPercent = 0;
    object = s.build(o);
    object.updateMatrixWorld(true);
    box = new THREE.Box3().setFromObject(find(object, "leaf-active-slab"));
    expect(Math.min(Math.abs(box.min.z), Math.abs(box.max.z))).toBeGreaterThan(s.wall.thickness / 2); // hung outside the face
    const track = new THREE.Box3().setFromObject(find(object, "track"));
    expect(track.max.x - track.min.x).toBeGreaterThan(1.9 * info.width);
  });

  it("a bi-fold's second panel folds back so its far edge stays on the track line", () => {
    const s = setup("interior");
    const o = door(s, (d) => { d.operation = "bifold"; });
    o.door!.movement.openPercent = 50;
    const object = s.build(o);
    object.updateMatrixWorld(true);
    const [info] = doorLeaves(s.wall, o);
    const fold = find(object, "leaf-active-fold");
    const dir = Math.sign(info.freeX - info.hingeX);
    const interior = s.wall.exteriorSide === "left" ? 1 : -1;
    // the far edge of the second panel, in the fold's own frame, is half a leaf along; it must be back on the pivot's Z
    const unitDir = dir * interior;
    const end = fold.localToWorld(new THREE.Vector3(unitDir * info.width / 2, 0, 0));
    expect(end.z).toBeCloseTo(find(object, "leaf-active").getWorldPosition(new THREE.Vector3()).z, 6);
    const angle = THREE.MathUtils.degToRad(o.door!.movement.maxTravel * 0.5);
    expect(Math.abs(end.x - info.hingeX)).toBeCloseTo(info.width * Math.cos(angle), 6);
  });

  it("leaf designs, panel counts, thresholds, handles and locksets each have their own geometry", () => {
    const s = setup();
    const o = door(s);
    const count = (name: string) => signature(s.build(o), name);
    const distinct = <T,>(values: T[], set: (v: T) => void, name: string) => new Set(values.map((v) => { set(v); return count(name); })).size;
    o.door!.frame.handle = "knob"; o.door!.frame.lockset = "passage";
    expect(distinct(["flush", "paneled", "half-lite", "full-lite"] as const, (v) => { o.door!.leafDesign = v; }, "leaf-active-slab")).toBe(4);
    o.door!.leafDesign = "paneled";
    expect(distinct([2, 4, 6], (v) => { o.door!.panels = v; }, "leaf-active-slab")).toBe(3);
    expect(distinct(["none", "flat", "saddle", "adjustable-sill"] as const, (v) => { o.door!.frame.threshold = v; }, "threshold")).toBe(4);
    expect(distinct(["none", "knob", "lever", "pull", "handleset", "flush-pull"] as const, (v) => { o.door!.frame.handle = v; }, "handle")).toBe(6);
    o.door!.frame.handle = "knob";
    expect(distinct(["dummy", "passage", "privacy", "keyed-entry", "deadbolt"] as const, (v) => { o.door!.frame.lockset = v; }, "lockset")).toBe(5);
    for (const design of ["half-lite", "full-lite"] as const) {
      o.door!.leafDesign = design;
      for (const glazing of ["clear", "frosted", "tinted", "patterned"] as const) {
        o.door!.glazing = glazing;
        expect(((find(s.build(o), "leaf-active-glass") as THREE.Mesh).material as THREE.Material).userData.glazing).toBe(glazing);
      }
    }
    o.door!.leafDesign = "flush";
    expect(names(s.build(o))).not.toContain("leaf-active-glass");
  });

  it("casing per face, sidelights, transom and peephole appear when turned on, and stay inside the rough opening", () => {
    const s = setup();
    const o = s.make("door", { distanceAlongWall: 3, width: 72 * IN, height: 98 * IN, sillHeight: 0 });
    const d = o.door!;
    d.frame.sidelight = "both"; d.frame.transom = "fixed"; d.frame.peephole = true;
    d.frame.casing = { interior: "ranch", exterior: "none", width: 3.5 * IN };
    fitDoorToRough(o);
    const object = s.build(o);
    const all = names(object);
    expect(all).toEqual(expect.arrayContaining(["sidelight-left", "sidelight-left-glass", "sidelight-right", "sidelight-right-glass", "transom", "transom-glass", "peephole", "casing-interior"]));
    expect(all).not.toContain("casing-exterior");
    object.updateMatrixWorld(true);
    const frame = new THREE.Box3().setFromObject(find(object, "jamb"));
    expect(frame.min.x).toBeGreaterThanOrEqual(3 - 36 * IN - 1e-6);
    expect(frame.max.x).toBeLessThanOrEqual(3 + 36 * IN + 1e-6);
    expect(frame.max.y).toBeLessThanOrEqual(98 * IN + 1e-6);
    expect(frame.max.y).toBeGreaterThan(97 * IN);
    // one sidelight: the door moves over, and the frame still fills the opening
    d.frame.sidelight = "left"; fitDoorToRough(o);
    const one = s.build(o);
    one.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(find(one, "jamb"));
    expect(box.max.x - box.min.x).toBeCloseTo(72 * IN - 0.5 * IN, 4);
    expect(names(one)).not.toContain("sidelight-right");
  });
});

describe("doors: looks, handle height and curved heads", () => {
  const colorOf = (object: THREE.Object3D, name: string) => "#" + ((find(object, name) as THREE.Mesh).material as THREE.MeshStandardMaterial).color.getHexString();

  it("the leaf shows its material and color, the frame and casing the frame color, the hardware its finish", () => {
    const s = setup("interior");
    const o = door(s, (d) => { d.frame.casing = { interior: "ranch", exterior: "ranch", width: 2.25 * IN }; });
    let object = s.build(o);
    expect(colorOf(object, "leaf-active-slab")).toBe(DOOR_MATERIALS[o.door!.leafMaterial].color);
    expect(colorOf(object, "handle")).toBe(HARDWARE_FINISHES[o.door!.hardwareFinish].color);
    o.door!.leafMaterial = "stained-walnut"; o.door!.frameColor = "#224466"; o.door!.hardwareFinish = "matte-black";
    object = s.build(o);
    expect(colorOf(object, "leaf-active-slab")).toBe(DOOR_MATERIALS["stained-walnut"].color);
    expect(colorOf(object, "jamb")).toBe("#224466");
    expect(colorOf(object, "casing-interior")).toBe("#224466");
    expect(colorOf(object, "casing-exterior")).toBe("#224466");
    expect(colorOf(object, "handle")).toBe(HARDWARE_FINISHES["matte-black"].color);
    expect(colorOf(object, "lockset")).toBe(HARDWARE_FINISHES["matte-black"].color);
    o.door!.leafColor = "#aa2211";
    expect(colorOf(s.build(o), "leaf-active-slab")).toBe("#aa2211");
    // the leaf's UVs are in meters, so a wood grain runs evenly over the pieces it is made of
    const slab = find(s.build(o), "leaf-active-slab") as THREE.Mesh, uv = slab.geometry.getAttribute("uv");
    let reach = 0;
    for (let i = 0; i < uv.count; i++) reach = Math.max(reach, Math.abs(uv.getY(i)));
    expect(reach).toBeGreaterThan(1.5); // about 2 m of leaf
  });

  it("the handle and lockset sit at the door's handle height above the bottom of the leaf", () => {
    const s = setup("interior");
    const o = door(s);
    const handleY = () => {
      const object = s.build(o);
      object.updateMatrixWorld(true);
      const leafBottom = new THREE.Box3().setFromObject(find(object, "leaf-active-slab")).min.y;
      return new THREE.Box3().setFromObject(find(object, "handle")).getCenter(new THREE.Vector3()).y - leafBottom;
    };
    expect(handleY()).toBeCloseTo(36 * IN, 3);
    o.door!.frame.handleHeight = 44 * IN;
    expect(handleY()).toBeCloseTo(44 * IN, 3);
    o.door!.frame.handleHeight = 30 * IN;
    expect(handleY()).toBeCloseTo(30 * IN, 3);
  });

  it("under a curved head the frame and the leaves follow the curve; with a transom the transom does", () => {
    for (const head of ["arched", "segmental"] as const) for (const leaves of ["single", "pair-equal"] as const) for (const design of ["flush", "paneled", "half-lite", "full-lite"] as const) {
      const s = setup("interior");
      const o = s.make("door", { distanceAlongWall: 3, width: 1.2, height: 2.3, sillHeight: 0 });
      o.treatment.head = head;
      o.door!.leaves = leaves; o.door!.leafDesign = design;
      syncDoorMovement(o.door!); fitDoorToRough(o);
      const label = [head, leaves, design].join(" / ");
      const object = s.build(o);
      expect(names(object), label).not.toContain("arch-frame");
      object.updateMatrixWorld(true);
      const rise = head === "arched" ? 0.6 : 0.2, spring = 2.3 - rise;
      const radius = (0.36 + rise * rise) / (2 * rise);
      const curve = (x: number) => head === "arched" ? spring + Math.sqrt(Math.max(0, 0.36 - (x - 3) ** 2)) : spring - (radius - rise) + Math.sqrt(Math.max(0, radius * radius - (x - 3) ** 2));
      // the frame reaches the crown (less the shim space) and stays under the opening's curve; so do the leaves
      const jamb = new THREE.Box3().setFromObject(find(object, "jamb"));
      expect(jamb.max.y, label).toBeCloseTo(2.3 - 0.25 * IN, 4);
      let leafTop = -Infinity, leafTopAtSide = -Infinity, over = 0;
      object.traverse((c) => {
        const mesh = c as THREE.Mesh;
        if (!mesh.isMesh || !/^(jamb|leaf-.*-slab|leaf-.*-glass)$/.test(mesh.name)) return;
        const p = mesh.geometry.getAttribute("position");
        for (let i = 0; i < p.count; i++) {
          const q = new THREE.Vector3().fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld);
          over = Math.max(over, q.y - curve(q.x));
          if (mesh.name.endsWith("-slab")) { leafTop = Math.max(leafTop, q.y); if (Math.abs(q.x - 3) > 0.45) leafTopAtSide = Math.max(leafTopAtSide, q.y); }
        }
      });
      expect(over, label).toBeLessThanOrEqual(1e-5);
      expect(leafTop, label).toBeCloseTo(2.3 - 0.25 * IN - o.door!.frame.jambThickness, 4); // right up to the head jamb at the crown
      expect(leafTopAtSide, label).toBeLessThan(leafTop - 0.03);
      expectSane(object, o, 2.2);
    }
    // with a transom the leaves stay square below the spring line and the transom lite takes the curve
    const s = setup("interior");
    const o = s.make("door", { distanceAlongWall: 3, width: 1.0, height: 2.4, sillHeight: 0 });
    o.treatment.head = "arched"; o.door!.frame.transom = "fixed"; fitDoorToRough(o);
    const object = s.build(o);
    object.updateMatrixWorld(true);
    expect(new THREE.Box3().setFromObject(find(object, "leaf-active-slab")).max.y).toBeLessThanOrEqual(2.4 - 0.5 + 1e-6);
    const transom = new THREE.Box3().setFromObject(find(object, "transom-glass"));
    expect(transom.max.y).toBeGreaterThan(2.4 - 0.5 + 0.2);
    expect(transom.max.y).toBeLessThan(2.4);
  });
});

describe("plan marks", () => {
  it("marks are red when the rules flag the movement - a door that swings into a wall - and blue otherwise", () => {
    const s = setup("interior");
    const o = door(s, (d) => { d.swing = "interior"; });
    const color = (marks: THREE.Object3D) => ((find(marks, "swing-arc") as THREE.LineSegments).material as THREE.LineBasicMaterial).color.getHex();
    expect(movementFlagged(s.ctx, o.id)).toBe(false);
    const plain = buildSwingMarks(o, s.wall)!;
    expect(plain.userData.flagged).toBe(false);
    const flagged = buildSwingMarks(o, s.wall, true)!;
    expect(flagged.userData.flagged).toBe(true);
    expect(color(flagged)).toBe(0xd32f2f);
    expect(color(plain)).not.toBe(color(flagged));
    // a wall standing in the leaf's way, on the side it swings to
    const interior = s.wall.exteriorSide === "left" ? 1 : -1;
    addWall(s.doc, { storyId: "story-1", start: { x: 2.2, z: interior * 0.4 }, end: { x: 4.2, z: interior * 0.4 } });
    const ctx = { ...s.ctx }; // (the problems are worked out once per context: a new build, a new context)
    expect(movementFlagged(ctx, o.id)).toBe(true);
    const built = buildElement(o, ctx)!;
    expect(find(built, "movement-marks").userData.flagged).toBe(true);
    expect(color(built)).toBe(0xd32f2f);
    // the same door built before the wall was there is not flagged
    expect(find(buildElement(o, s.ctx)!, "movement-marks").userData.flagged).toBe(false);
  });


  it("a hinged door gets a swing arc on the side it opens to; sliding and pocket doors a travel arrow", () => {
    const s = setup("interior");
    const o = door(s, (d) => { d.swing = "exterior"; });
    let marks = buildSwingMarks(o, s.wall)!;
    const arc = find(marks, "swing-arc") as THREE.LineSegments;
    expect(arc.userData).toMatchObject({ layer: "annotation", noExport: true });
    const exterior = s.wall.exteriorSide === "right" ? 1 : -1;
    const p = arc.geometry.getAttribute("position");
    let far = 0;
    for (let i = 0; i < p.count; i++) { expect(p.getY(i)).toBeCloseTo(0.02, 6); far = Math.max(far, p.getZ(i) * exterior); }
    expect(far).toBeCloseTo(s.wall.thickness / 2 + doorLeaves(s.wall, o)[0].width, 4);
    for (const operation of ["sliding", "pocket"] as const) {
      o.door!.operation = operation; syncDoorMovement(o.door!);
      marks = buildSwingMarks(o, s.wall)!;
      expect(names(marks)).toContain("travel-arrow");
      expect(names(marks)).not.toContain("swing-arc");
    }
    o.door!.operation = "bifold"; syncDoorMovement(o.door!);
    expect(names(buildSwingMarks(o, s.wall)!)).toContain("swing-arc");
  });

  it("a casement gets an arc at sill height; fixed things get no marks", () => {
    const s = setup();
    const o = s.make("window");
    expect(buildSwingMarks(o, s.wall)).toBeNull();
    applyWindowPreset(o, "casement");
    const arc = find(buildSwingMarks(o, s.wall)!, "swing-arc") as THREE.LineSegments;
    expect(arc.geometry.getAttribute("position").getY(0)).toBeCloseTo(0.92, 6);
    expect(buildSwingMarks(s.make("passage"), s.wall)).toBeNull();
  });
});

describe("hosted elements in the model", () => {
  it("an opening is wrapped in a group carrying its wall's transform, with its marks", () => {
    const doc: BuildingDocument = createDocument();
    const wall = addWall(doc, { storyId: "story-1", start: { x: 2, z: 1 }, end: { x: 2, z: 6 } });
    const o = newOpening(doc, wall.id, { distanceAlongWall: 2.5, width: 0.9, height: 2.1, sillHeight: 0 });
    setOpeningType(doc, o, "door");
    const object = buildElement(o, { doc, materialFor: () => new THREE.MeshStandardMaterial() })!;
    object.updateMatrixWorld(true);
    const center = new THREE.Box3().setFromObject(find(object, "jamb")).getCenter(new THREE.Vector3());
    expect(center.x).toBeCloseTo(2, 3); expect(center.z).toBeCloseTo(3.5, 3);
    expect(names(object)).toContain("swing-arc");
  });
});
