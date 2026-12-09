import { describe, it, expect } from "vitest";
import * as THREE from "three";
import { addWall, createDocument } from "../document/document";
import { newOpening, setOpeningType } from "../document/openings";
import { TRIM_APPLICATIONS, TRIM_MATERIALS, TRIM_PROFILES, newTrim, profileOutline } from "../document/trim";
import { faceSign } from "../document/host";
import type { BuildingDocument, TrimApplication, TrimElement, TrimProfile, WallElement, WallFaceRole } from "../document/types";
import {
  BUTT, MITER_IN_PLAN, WAINSCOT_CAP_NOSING, buildTrim, enclosedVolume, extended, faceCornerCut, horizontalEndCut, miterInPlan, miterOnFace, placeOnWall,
  returned, revealGrooves, sweepProfile, symmetricOutline, trimLook,
} from "./trim";
import { buildFinishedWall, WALL_MATERIAL } from "./wall";

const IN = 0.0254;
const SQUARE: [number, number][] = [[0, 0], [0.02, 0], [0.02, 0.1], [0, 0.1]]; // 20 mm out, 100 mm tall

const box = (g: THREE.BufferGeometry) => { g.computeBoundingBox(); return g.boundingBox!; };
const meshes = (o: THREE.Object3D) => { const list: THREE.Mesh[] = []; o.traverse((c) => { if ((c as THREE.Mesh).isMesh) list.push(c as THREE.Mesh); }); return list; };
const bounds = (o: THREE.Object3D) => new THREE.Box3().setFromObject(o);

/** A 4 m wall along +X, 2.4 m high, and a geometry context for it. */
function scene(): { doc: BuildingDocument; wall: WallElement; ctx: { doc: BuildingDocument; materialFor: () => THREE.Material } } {
  const doc = createDocument();
  const wall = addWall(doc, { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: 4, z: 0 } });
  return { doc, wall, ctx: { doc, materialFor: () => new THREE.MeshStandardMaterial() } };
}
function door(doc: BuildingDocument, wall: WallElement, at = 2) {
  const opening = newOpening(doc, wall.id, { distanceAlongWall: at, width: 0.9, height: 2.05, sillHeight: 0 });
  setOpeningType(doc, opening, "door");
  return opening;
}
function windowIn(doc: BuildingDocument, wall: WallElement, at = 2) {
  const opening = newOpening(doc, wall.id, { distanceAlongWall: at, width: 1, height: 1, sillHeight: 1 });
  setOpeningType(doc, opening, "window");
  return opening;
}

describe("sweepProfile", () => {
  it("makes a closed solid of the cross-section's area times the run's length", () => {
    const g = sweepProfile(SQUARE, 2);
    expect(enclosedVolume(g)).toBeCloseTo(0.02 * 0.1 * 2, 9);
    const b = box(g);
    expect([b.min.x, b.max.x, b.min.y, b.max.y, b.min.z, b.max.z].map((v) => +v.toFixed(6))).toEqual([0, 2, 0, 0.1, 0, 0.02]);
    expect(g.getAttribute("uv").count).toBe(g.getAttribute("position").count);
  });

  it("faces outward whichever way the outline is wound", () => {
    expect(enclosedVolume(sweepProfile([...SQUARE].reverse(), 2))).toBeCloseTo(0.004, 9);
  });

  it("cuts a miter across the face: longer or shorter toward the far edge", () => {
    const grow = sweepProfile(SQUARE, 1, miterOnFace(1), miterOnFace(1));
    expect(box(grow).min.x).toBeCloseTo(-0.1, 6);
    expect(box(grow).max.x).toBeCloseTo(1.1, 6);
    expect(enclosedVolume(grow)).toBeCloseTo(0.02 * (0.1 * 1 + 0.1 * 0.1), 9); // a trapezoid 1 m to 1.2 m long
    expect(box(sweepProfile(SQUARE, 1, miterOnFace(-1, 0.1), BUTT)).min.x).toBeCloseTo(-0.1, 6); // starting 0.1 longer
    const shrink = sweepProfile(SQUARE, 1, miterOnFace(-1), miterOnFace(-1));
    expect(enclosedVolume(shrink)).toBeCloseTo(0.02 * (0.1 * 1 - 0.1 * 0.1), 9);
  });

  it("cuts a miter in plan: shorter toward the front", () => {
    const g = sweepProfile(SQUARE, 1, MITER_IN_PLAN, BUTT);
    expect(box(g).min.x).toBeCloseTo(0, 6);
    expect(enclosedVolume(g)).toBeCloseTo(0.1 * (0.02 * 1 - 0.02 * 0.02 / 2), 9);
  });

  it("lengthens a square end by a fixed amount", () => {
    expect(box(sweepProfile(SQUARE, 1, extended(0.05), extended(-0.1))).min.x).toBeCloseTo(-0.05, 6);
    expect(box(sweepProfile(SQUARE, 1, extended(0.05), extended(-0.1))).max.x).toBeCloseTo(0.9, 6);
  });

  it("turns a returned end back to the wall within the run's own length", () => {
    const g = sweepProfile(SQUARE, 1, returned(0.02), returned(0.02));
    const b = box(g);
    expect(b.min.x).toBeCloseTo(0, 6);
    expect(b.max.x).toBeCloseTo(1, 6);
    expect(b.min.z).toBeCloseTo(0, 6);
    // For a square section a return changes nothing about the solid: the returned piece fills the miter.
    expect(enclosedVolume(g)).toBeCloseTo(0.02 * 0.1 * 1, 9);
    // A beveled section shows the difference: its thin top edge ends short of the run's end.
    const beveled = profileOutline("beveled", 0.1, 0.02);
    expect(enclosedVolume(sweepProfile(beveled, 1, returned(0.02), returned(0.02)))).toBeLessThan(enclosedVolume(sweepProfile(beveled, 1)));
  });
});

describe("placeOnWall", () => {
  it("keeps a piece facing outward when it is mirrored onto the other face or turned upside down", () => {
    const origin = new THREE.Vector3(1, 2, -0.05);
    const mirrored = placeOnWall(sweepProfile(SQUARE, 2), origin, new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, -1));
    expect(enclosedVolume(mirrored)).toBeCloseTo(0.004, 7);
    expect(box(mirrored).min.z).toBeCloseTo(-0.07, 6);
    const upsideDown = placeOnWall(sweepProfile(SQUARE, 2), origin, new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 0, 1));
    expect(enclosedVolume(upsideDown)).toBeCloseTo(0.004, 7);
    expect(box(upsideDown).min.y).toBeCloseTo(1.9, 6);
  });
});

describe("symmetricOutline", () => {
  it("is the plain rectangle for a square profile", () => {
    const outline = symmetricOutline({ profile: "square", customProfile: null }, 0.04, 0.02);
    expect(enclosedVolume(sweepProfile(outline, 1))).toBeCloseTo(0.04 * 0.02, 9);
  });

  it("shapes both edges alike for every profile", () => {
    for (const profile of Object.keys(TRIM_PROFILES) as TrimProfile[]) {
      const outline = symmetricOutline({ profile, customProfile: [[0, 0], [1, 0], [0.5, 1], [0, 1]] }, 0.1, 0.02);
      const ys = outline.map((p) => p[1]);
      expect(Math.min(...ys), profile).toBeCloseTo(0, 9);
      expect(Math.max(...ys), profile).toBeCloseTo(0.1, 9);
      // mirror image about the center line: the same set of points
      const key = (p: [number, number]) => p[0].toFixed(6) + "," + p[1].toFixed(6);
      const points = new Set(outline.map(key));
      for (const [out, across] of outline) expect(points.has(key([out, 0.1 - across])), profile).toBe(true);
      expect(enclosedVolume(sweepProfile(outline, 1)), profile).toBeGreaterThan(0);
    }
  });
});

describe("horizontalEndCut", () => {
  it("returns every end, miters only at the wall's ends, and leaves butt and cope square", () => {
    expect(horizontalEndCut("return", false, 0.02).returned).toBe(true);
    expect(horizontalEndCut("miter", true, 0.02, { slope: 1 })).toBe(MITER_IN_PLAN); // a square inside corner
    expect(horizontalEndCut("miter", true, 0.02, { slope: -1 }).offset(0.02, 0)).toBeCloseTo(0.02, 9); // an outside corner: longer toward the front
    expect(horizontalEndCut("miter", true, 0.02)).toBe(BUTT);  // a free end: nothing to miter to
    expect(horizontalEndCut("miter", false, 0.02, { slope: 1 })).toBe(BUTT); // stopped by an opening: it butts the casing
    expect(miterInPlan(0.5).offset(0.02, 0)).toBeCloseTo(-0.01, 9);
    expect(horizontalEndCut("butt", true, 0.02)).toBe(BUTT);
    expect(horizontalEndCut("cope", true, 0.02)).toBe(BUTT);
  });

  it("round an outside corner butt and cope are mitered like miter; in an inside corner they stay square", () => {
    for (const end of ["butt", "cope", "miter"] as const) {
      expect(horizontalEndCut(end, true, 0.02, { slope: -1 }).offset(0.02, 0), end).toBeCloseTo(0.02, 9);
      expect(horizontalEndCut(end, false, 0.02, { slope: -1 }), end).toBe(BUTT); // stopped by an opening
    }
    expect(horizontalEndCut("butt", true, 0.02, { slope: 1 })).toBe(BUTT);
    expect(horizontalEndCut("cope", true, 0.02, { slope: 1 })).toBe(BUTT);
    expect(horizontalEndCut("return", true, 0.02, { slope: -1 }).returned).toBe(true); // a return stays a return
  });
});

describe("trimLook", () => {
  it("takes the millwork material's color and grain, or the color override", () => {
    expect(trimLook({ material: "red-oak", color: null })).toMatchObject({ color: TRIM_MATERIALS["red-oak"].color, pattern: "wood" });
    expect(trimLook({ material: "painted-mdf", color: "#112233" })).toMatchObject({ color: "#112233", pattern: "smooth" });
  });
});

describe("buildTrim", () => {
  const applications = Object.keys(TRIM_APPLICATIONS) as TrimApplication[];
  const profiles = Object.keys(TRIM_PROFILES) as TrimProfile[];

  function make(application: TrimApplication, face: WallFaceRole, edit: (trim: TrimElement) => void = () => {}) {
    const s = scene();
    const opening = application === "casing" ? windowIn(s.doc, s.wall) : null;
    const trim = newTrim(s.doc, s.wall.id, application, face, opening?.id ?? null);
    edit(trim);
    return { ...s, trim, object: buildTrim(trim, s.wall, s.ctx) };
  }

  it("builds named meshes for every application, with every profile, on both faces - outside the wall and on its face", () => {
    for (const application of applications) for (const profile of profiles) for (const face of ["interior", "exterior"] as WallFaceRole[]) {
      // (corner trim that wraps the wall's end reaches the other face too: see its own test)
      const { wall, trim, object } = make(application, face, (t) => { t.profile = profile; t.customProfile = [[0, 0], [1, 0], [1, 0.4], [0.3, 1], [0, 1]]; t.wrapsEnd = false; });
      const label = application + " / " + profile + " / " + face;
      const list = meshes(object);
      expect(list.length, label).toBeGreaterThan(0);
      for (const mesh of list) {
        expect(mesh.name, label).not.toBe("");
        expect(mesh.userData.layer, label).toBe("finish");
        // (a reveal is the inside of a groove: open toward the room, so it encloses nothing)
        if (application !== "reveal") expect(enclosedVolume(mesh.geometry), label + " " + mesh.name).toBeGreaterThan(0);
      }
      const b = bounds(object), sign = faceSign(wall, face), faceZ = sign * wall.thickness / 2;
      if (application === "reveal") continue; // cut INTO the wall: see its own test
      // on the face, reaching outward - never into the wall
      const inner = sign > 0 ? b.min.z : b.max.z, outer = sign > 0 ? b.max.z : b.min.z;
      expect(inner, label).toBeCloseTo(faceZ, 5);
      expect((outer - faceZ) * sign, label).toBeGreaterThan(0);
      expect((outer - faceZ) * sign, label).toBeLessThan(trim.projection + WAINSCOT_CAP_NOSING + trim.height + 1e-6);
      expect(b.min.x, label).toBeGreaterThan(-trim.height - 0.03);
      expect(b.max.x, label).toBeLessThan(4 + trim.height + 0.03);
      expect(b.min.y, label).toBeGreaterThan(-1e-6);
      expect(b.max.y, label).toBeLessThan(wall.height + trim.height + 1e-6);
    }
  });

  it("runs a baseboard along the floor and stops it at a door", () => {
    const s = scene();
    const base = newTrim(s.doc, s.wall.id, "baseboard", "interior");
    const whole = bounds(buildTrim(base, s.wall, s.ctx));
    expect([whole.min.x, whole.max.x, whole.min.y].map((v) => +v.toFixed(4))).toEqual([0, 4, 0]);
    expect(whole.max.y).toBeCloseTo(5.5 * IN, 5);
    door(s.doc, s.wall);
    const pieces = meshes(buildTrim(base, s.wall, s.ctx));
    expect(pieces.map((m) => m.name)).toEqual(["baseboard-1", "baseboard-2"]);
    expect(bounds(pieces[0]).max.x).toBeLessThan(1.56);
    expect(bounds(pieces[1]).min.x).toBeGreaterThan(2.44);
  });

  it("cuts each end of a run its own way: the start's treatment at the wall's start, the end's at its end", () => {
    const s = scene();
    // a wall standing against the interior face at each end: two inside corners, alike
    for (const x of [0, 4]) addWall(s.doc, { storyId: "story-1", start: { x, z: 0 }, end: { x, z: faceSign(s.wall, "interior") * 3 } });
    const base = newTrim(s.doc, s.wall.id, "baseboard", "interior");
    const built = (start: TrimElement["ends"]["start"], end: TrimElement["ends"]["end"]) => {
      base.ends = { start, end };
      return meshes(buildTrim(base, s.wall, s.ctx))[0].geometry;
    };
    /** The vertices as strings, mirrored about the middle of the wall (x = 2) when asked. */
    const points = (g: THREE.BufferGeometry, mirrored = false) => {
      const p = g.getAttribute("position"), set = new Set<string>();
      for (let i = 0; i < p.count; i++) set.add([mirrored ? 4 - p.getX(i) : p.getX(i), p.getY(i), p.getZ(i)].map((v) => (Math.abs(v) < 1e-9 ? 0 : v).toFixed(6)).join(","));
      return set;
    };
    const plain = enclosedVolume(built("butt", "butt"));
    // a miter at the start only takes wood off that end: the piece is the mirror image of one mitered at the end only
    const miterStart = built("miter", "butt");
    expect(enclosedVolume(miterStart)).toBeLessThan(plain);
    expect(points(miterStart)).toEqual(points(built("butt", "miter"), true));
    expect(points(miterStart)).not.toEqual(points(built("miter", "miter")));
    // likewise a return at one end is the mirror image of a return at the other
    expect(points(built("return", "butt"))).toEqual(points(built("butt", "return"), true));
    expect(points(built("return", "butt"))).not.toEqual(points(built("butt", "butt")));
  });

  it("hangs crown from the top of the wall, its deep side up", () => {
    const { wall, trim, object } = make("crown", "interior");
    const b = bounds(object);
    expect(b.max.y).toBeCloseTo(wall.height, 5);
    expect(b.min.y).toBeCloseTo(wall.height - trim.height, 5);
    // the full projection is reached at the ceiling, not at the lower edge
    const p = meshes(object)[0].geometry.getAttribute("position");
    const sign = faceSign(wall, "interior"), faceZ = sign * wall.thickness / 2;
    let reachAtTop = 0, reachAtBottom = 0;
    for (let i = 0; i < p.count; i++) {
      const reach = (p.getZ(i) - faceZ) * sign;
      if (p.getY(i) > wall.height - 1e-6) reachAtTop = Math.max(reachAtTop, reach);
      if (p.getY(i) < wall.height - trim.height + 1e-6) reachAtBottom = Math.max(reachAtBottom, reach);
    }
    expect(reachAtTop).toBeCloseTo(trim.projection, 5);
    expect(reachAtBottom).toBeLessThan(trim.projection * 0.5);
  });

  it("puts a chair rail at its elevation", () => {
    const { trim, object } = make("chair-rail", "interior");
    const b = bounds(object);
    expect(b.min.y).toBeCloseTo(trim.elevation, 5);
    expect(b.max.y).toBeCloseTo(trim.elevation + trim.height, 5);
  });

  it("cases a door on three sides and a window on four, mitered or with the head over the legs", () => {
    const s = scene();
    const d = door(s.doc, s.wall, 1), w = windowIn(s.doc, s.wall, 3);
    const doorCasing = newTrim(s.doc, s.wall.id, "casing", "interior", d.id);
    const windowCasing = newTrim(s.doc, s.wall.id, "casing", "interior", w.id);
    expect(meshes(buildTrim(doorCasing, s.wall, s.ctx)).map((m) => m.name).sort()).toEqual(["casing-head", "casing-leg-end", "casing-leg-start"]);
    expect(meshes(buildTrim(windowCasing, s.wall, s.ctx)).map((m) => m.name).sort()).toEqual(["casing-head", "casing-leg-end", "casing-leg-start", "casing-sill"]);

    const width = doorCasing.height;
    const mitered = bounds(buildTrim(doorCasing, s.wall, s.ctx));
    expect(mitered.min.x).toBeCloseTo(1 - 0.45 - width, 5);
    expect(mitered.max.x).toBeCloseTo(1 + 0.45 + width, 5);
    expect(mitered.max.y).toBeCloseTo(2.05 + width, 5);
    expect(mitered.min.y).toBeCloseTo(0, 5);
    const volume = (t: TrimElement) => meshes(buildTrim(t, s.wall, s.ctx)).reduce((sum, m) => sum + enclosedVolume(m.geometry), 0);
    const miteredVolume = volume(doorCasing);
    doorCasing.ends = { start: "butt", end: "butt" };
    const butted = buildTrim(doorCasing, s.wall, s.ctx);
    expect(bounds(butted).max.x).toBeCloseTo(1 + 0.45 + width, 5);
    const head = meshes(butted).find((m) => m.name === "casing-head")!, leg = meshes(butted).find((m) => m.name === "casing-leg-start")!;
    expect(bounds(head).min.x).toBeCloseTo(1 - 0.45 - width, 5); // the head runs over the legs
    expect(bounds(leg).max.y).toBeCloseTo(2.05, 5);              // which stop under it
    expect(volume(doorCasing)).toBeCloseTo(miteredVolume, 5);    // about the same wood either way
    doorCasing.ends.start = "return"; // casing corners all follow ends.start
    expect(bounds(buildTrim(doorCasing, s.wall, s.ctx)).max.x).toBeGreaterThan(1 + 0.45 + width + 0.01); // the head overhangs
    // the window's casing is a full frame
    const frame = bounds(buildTrim(windowCasing, s.wall, s.ctx));
    expect(frame.min.y).toBeCloseTo(1 - windowCasing.height, 5);
    expect(frame.max.y).toBeCloseTo(2 + windowCasing.height, 5);
  });

  it("builds nothing for a casing without an opening", () => {
    const s = scene();
    expect(meshes(buildTrim(newTrim(s.doc, s.wall.id, "casing", "interior"), s.wall, s.ctx))).toHaveLength(0);
  });

  it("marks a wainscot's cap as its own part, and leaves it out when uncapped", () => {
    const capped = make("wainscot", "interior");
    const parts = meshes(capped.object);
    const cap = parts.filter((m) => m.userData.part === "cap"), panel = parts.filter((m) => m.userData.part === undefined);
    expect(cap.map((m) => m.name)).toEqual(["wainscot-cap-1"]);
    expect(panel.map((m) => m.name)).toEqual(["wainscot-panel-1"]);
    expect(bounds(panel[0]).max.y).toBeCloseTo(capped.trim.elevation, 5);
    expect(bounds(cap[0]).min.y).toBeCloseTo(capped.trim.elevation, 5);
    // the cap stands in front of the paneling
    const reach = (m: THREE.Mesh) => Math.max(Math.abs(bounds(m).min.z), Math.abs(bounds(m).max.z)) - capped.wall.thickness / 2;
    expect(reach(panel[0])).toBeCloseTo(capped.trim.projection, 5);
    expect(reach(cap[0])).toBeCloseTo(capped.trim.projection + WAINSCOT_CAP_NOSING, 5);
    const plain = make("wainscot", "interior", (t) => { t.wainscot.capped = false; });
    expect(meshes(plain.object).some((m) => m.userData.part === "cap")).toBe(false);
  });

  it("repeats battens at their spacing and panel molding as closed frames", () => {
    const battens = make("batten", "interior");
    expect(meshes(battens.object).length).toBe(Math.floor((4 - battens.trim.height) / battens.trim.spacing + 1e-9) + 1);
    const panels = make("panel-molding", "interior");
    const names = meshes(panels.object).map((m) => m.name);
    expect(names.length % 4).toBe(0);
    expect(names.slice(0, 4)).toEqual(["panel-1-bottom", "panel-1-top", "panel-1-left", "panel-1-right"]);
    const first = new THREE.Box3();
    for (const m of meshes(panels.object).slice(0, 4)) first.union(bounds(m));
    expect(first.max.x - first.min.x).toBeCloseTo(panels.trim.panel.width, 5);
    expect(first.max.y - first.min.y).toBeCloseTo(panels.trim.panel.height, 5);
    expect(first.min.y).toBeCloseTo(panels.trim.elevation, 5);
  });

  it("gives a pilaster its shaft, and a base and capital only when asked", () => {
    const full = make("pilaster", "interior");
    expect(meshes(full.object).map((m) => m.name).sort()).toEqual(["base-molding", "base-plinth", "capital-abacus", "capital-bell", "capital-necking", "shaft"]);
    const bare = make("pilaster", "interior", (t) => { t.pilaster = { base: false, capital: false }; });
    expect(meshes(bare.object).map((m) => m.name)).toEqual(["shaft"]);
    expect(bounds(bare.object).max.y).toBeCloseTo(bare.wall.height, 5);
    expect(bounds(bare.object).max.x - bounds(bare.object).min.x).toBeCloseTo(bare.trim.height, 5);
  });

  it("a reveal is a real groove: its inside is drawn into the wall, and the wall's face is cut away over it", () => {
    const { doc, trim, object, wall } = make("reveal", "interior", (t) => { t.elevation = 1; });
    const b = bounds(object), sign = faceSign(wall, "interior"), faceZ = sign * wall.thickness / 2;
    expect(b.max.y - b.min.y).toBeCloseTo(trim.height, 5);
    expect(b.min.y).toBeCloseTo(1, 5);
    // from the face back into the wall by the reveal's depth - nothing in front of the face
    const [near, far] = sign > 0 ? [b.max.z, b.min.z] : [b.min.z, b.max.z];
    expect(near).toBeCloseTo(faceZ, 6);
    expect((faceZ - far) * sign).toBeCloseTo(trim.projection, 6);
    // the groove's back looks out of the wall, toward the room
    const mesh = meshes(object)[0], p = mesh.geometry.getAttribute("position"), n = mesh.geometry.getAttribute("normal");
    let backArea = 0;
    for (let i = 0; i < p.count; i += 3) {
      const [a, c, d] = [0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(p, i + k));
      if (Math.abs(a.z - far) < 1e-6 && Math.abs(c.z - far) < 1e-6 && Math.abs(d.z - far) < 1e-6) {
        expect(n.getZ(i) * sign).toBeGreaterThan(0.99);
        backArea += new THREE.Triangle(a, c, d).getArea();
      }
    }
    expect(backArea).toBeCloseTo(4 * trim.height, 6);
    // the same rectangle is missing from the wall's face
    expect(revealGrooves(doc, wall, "interior")).toEqual([{ trimId: trim.id, x0: 0, x1: 4, y0: 1, y1: 1 + trim.height, depth: trim.projection }]);
    expect(revealGrooves(doc, wall, "exterior")).toEqual([]);
    const wallMesh = buildFinishedWall(wall, doc, new THREE.MeshStandardMaterial());
    const slot = sign > 0 ? WALL_MATERIAL.right : WALL_MATERIAL.left, g = wallMesh.geometry, wp = g.getAttribute("position");
    let faceArea = 0;
    for (const group of g.groups) if (group.materialIndex === slot) for (let i = group.start; i < group.start + group.count; i += 3) {
      const [a, c, d] = [0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(wp, i + k));
      faceArea += new THREE.Triangle(a, c, d).getArea();
    }
    expect(faceArea).toBeCloseTo(4 * wall.height - 4 * trim.height, 6);
    // a reveal deeper than the wall allows stops well inside it
    trim.projection = 1;
    expect(revealGrooves(doc, wall, "interior")[0].depth).toBeLessThan(wall.thickness / 2);
  });

  it("follows the extent between two points and the other face", () => {
    const { object, wall } = make("chair-rail", "exterior", (t) => { t.extent = { mode: "between", from: 1, to: 2.5 }; });
    const b = bounds(object);
    expect(b.min.x).toBeCloseTo(1, 5);
    expect(b.max.x).toBeCloseTo(2.5, 5);
    const sign = faceSign(wall, "exterior");
    expect(Math.sign(b.min.z + b.max.z)).toBe(sign);
  });

  it("uses the trim's color override", () => {
    const { object } = make("baseboard", "interior", (t) => { t.color = "#336699"; });
    const material = meshes(object)[0].material as THREE.MeshStandardMaterial;
    expect("#" + material.color.getHexString()).toBe("#336699");
  });
});

describe("corners: trim looks at the neighboring wall", () => {
  /**
   * A 4 m wall along +X with a neighbor at its START leaving toward +Z or -Z (world), both 2x4 partitions.
   * The wall's interior face is on its right side, which is world +Z.
   */
  function corner(toward: 1 | -1, at: "start" | "end" = "start") {
    const s = scene();
    const x = at === "start" ? 0 : 4;
    const neighbor = addWall(s.doc, { storyId: "story-1", start: { x, z: 0 }, end: { x, z: 3 * toward } });
    return { ...s, neighbor, half: s.wall.thickness / 2 };
  }

  it("finds the corner point and the miter's slope: inside where the neighbor stands against the face, outside where it turns away", () => {
    const s = corner(1);
    expect(faceSign(s.wall, "interior")).toBe(1); // (what the comment above relies on)
    const inside = faceCornerCut(s.doc, s.wall, "interior", "start")!;
    expect(inside.kind).toBe("inside");
    expect(inside.x).toBeCloseTo(s.half, 9);      // at the neighbor's near face
    expect(inside.slope).toBeCloseTo(1, 9);
    expect(inside.along[0]).toBeCloseTo(0, 9); expect(inside.along[1]).toBeCloseTo(1, 9);   // the neighbor's face leaves into the room
    expect(inside.normal[0]).toBeCloseTo(1, 9); expect(inside.normal[1]).toBeCloseTo(0, 9); // and looks back along this wall
    const outside = faceCornerCut(s.doc, s.wall, "exterior", "start")!;
    expect(outside.kind).toBe("outside");
    expect(outside.x).toBeCloseTo(-s.half, 9);    // out at the neighbor's far face, past this wall's end
    expect(outside.slope).toBeCloseTo(-1, 9);
    expect(outside.along[1]).toBeCloseTo(1, 9);   // that face goes back behind this one (the exterior face is at -Z)
    expect(outside.normal[0]).toBeCloseTo(-1, 9);
    // nothing at the free end, and nothing where a wall simply continues in line
    expect(faceCornerCut(s.doc, s.wall, "interior", "end")).toBeNull();
    addWall(s.doc, { storyId: "story-1", start: { x: 4, z: 0 }, end: { x: 7, z: 0 } });
    expect(faceCornerCut(s.doc, s.wall, "interior", "end")).toBeNull();
  });

  it("at the wall's end the same, mirrored; an end landing on another wall's side is an inside corner for both faces", () => {
    const s = corner(-1, "end");
    const outside = faceCornerCut(s.doc, s.wall, "interior", "end")!;
    expect(outside.kind).toBe("outside");
    expect(outside.x).toBeCloseTo(4 + s.half, 9);
    const inside = faceCornerCut(s.doc, s.wall, "exterior", "end")!;
    expect(inside.x).toBeCloseTo(4 - s.half, 9);
    const t = scene();
    addWall(t.doc, { storyId: "story-1", start: { x: 0, z: -2 }, end: { x: 0, z: 2 } }); // the wall's start lands on its side
    for (const face of ["interior", "exterior"] as const) {
      const cut = faceCornerCut(t.doc, t.wall, face, "start")!;
      expect(cut.kind).toBe("inside");
      expect(cut.x).toBeCloseTo(t.wall.thickness / 2, 9);
      expect(cut.slope).toBeCloseTo(1, 9);
    }
  });

  it("a corner that is not square: the miter halves the angle", () => {
    const s = scene();
    addWall(s.doc, { storyId: "story-1", start: { x: 0, z: 0 }, end: { x: -3, z: 3 } }); // turns 45 degrees off this wall's line, toward +Z
    const inside = faceCornerCut(s.doc, s.wall, "interior", "start")!;
    expect(inside.kind).toBe("inside");
    expect(inside.slope).toBeCloseTo(1 / Math.tan(THREE.MathUtils.degToRad(135 / 2)), 6); // the faces meet at 135 degrees
    const outside = faceCornerCut(s.doc, s.wall, "exterior", "start")!;
    expect(outside.slope).toBeCloseTo(1 / Math.tan(THREE.MathUtils.degToRad(225 / 2)), 6);
    // the corner point is on both faces: at equal distances from the two walls' lines
    expect(inside.x).toBeCloseTo((s.wall.thickness / 2) / Math.tan(THREE.MathUtils.degToRad(135 / 2)), 6);
    expect(outside.x).toBeCloseTo(-(s.wall.thickness / 2) / Math.tan(THREE.MathUtils.degToRad(135 / 2)), 6);
  });

  it("a mitered baseboard stops at the neighbor in an inside corner and runs out round an outside one", () => {
    const piece = (toward: 1 | -1, face: WallFaceRole) => {
      const s = corner(toward);
      const base = newTrim(s.doc, s.wall.id, "baseboard", face);
      base.profile = "square";
      base.ends = { start: "miter", end: "miter" };
      const mesh = meshes(buildTrim(base, s.wall, s.ctx))[0];
      return { ...s, base, mesh, b: bounds(mesh), volume: enclosedVolume(mesh.geometry) };
    };
    // inside: the back edge starts at the neighbor's face, the front edge a projection further in
    const inside = piece(1, "interior");
    expect(inside.b.min.x).toBeCloseTo(inside.half, 6);
    expect(inside.b.max.x).toBeCloseTo(4, 6); // the far end is free: square
    const { height, projection } = inside.base;
    expect(inside.volume).toBeCloseTo(height * projection * (4 - inside.half) - height * projection * projection / 2, 7);
    // outside: the back edge runs to the corner point past the wall's end, the front edge a projection further out
    const outside = piece(1, "exterior");
    expect(outside.b.min.x).toBeCloseTo(-outside.half - projection, 6);
    expect(outside.volume).toBeCloseTo(height * projection * (4 + outside.half) + height * projection * projection / 2, 7);
    // the two walls' pieces meet on the line that halves the corner: the neighbor's piece, seen in the
    // world, has its miter on the same diagonal
    for (const [toward, face] of [[1, "interior"], [1, "exterior"]] as const) {
      const s = corner(toward);
      const tip = (wall: WallElement) => {
        const t = newTrim(s.doc, wall.id, "baseboard", wall === s.wall ? face : faceOfNeighbor(s.wall, s.neighbor, face));
        t.profile = "square"; t.ends = { start: "miter", end: "miter" };
        const group = new THREE.Group();
        group.position.set(wall.start.x, 0, wall.start.z);
        group.rotation.y = Math.atan2(-(wall.end.z - wall.start.z), wall.end.x - wall.start.x);
        group.add(buildTrim(t, wall, s.ctx));
        group.updateMatrixWorld(true);
        // the piece's outermost corner at the shared corner: the vertex nearest / farthest from the walls' shared point
        const p = (group.children[0].children[0] as THREE.Mesh).geometry.getAttribute("position");
        const points: THREE.Vector3[] = [];
        for (let i = 0; i < p.count; i++) points.push(new THREE.Vector3().fromBufferAttribute(p, i).applyMatrix4(group.children[0].children[0].matrixWorld));
        return points.filter((q) => q.y < 1e-6).sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z));
      };
      const mine = tip(s.wall), theirs = tip(s.neighbor);
      // both pieces have the corner point itself (back edge) and the front tip in common
      const shared = mine.filter((q) => theirs.some((r) => r.distanceTo(q) < 1e-5));
      expect(shared.length, face).toBeGreaterThanOrEqual(2);
    }
  });

  it("butt and cope (crown's default): mitered out round an outside corner like miter, square at the neighbor's face in an inside one, free ends unchanged", () => {
    const piece = (face: WallFaceRole, end: "butt" | "cope" | "miter" | "return", application: "baseboard" | "crown" = "baseboard") => {
      const s = corner(1);
      const t = newTrim(s.doc, s.wall.id, application, face);
      t.profile = "square";
      t.ends = { start: end, end };
      const mesh = meshes(buildTrim(t, s.wall, s.ctx))[0];
      return { ...s, t, b: bounds(mesh), volume: enclosedVolume(mesh.geometry) };
    };
    const mitered = piece("exterior", "miter");
    for (const end of ["butt", "cope"] as const) {
      // outside: exactly the mitered piece
      const outside = piece("exterior", end);
      const { height, projection } = outside.t;
      expect(outside.b.min.x, end).toBeCloseTo(-outside.half - projection, 6);
      expect(outside.b.min.x, end).toBeCloseTo(mitered.b.min.x, 9);
      expect(outside.volume, end).toBeCloseTo(mitered.volume, 9);
      expect(outside.b.max.x, end).toBeCloseTo(4, 6); // the free end: square at the wall's end
      // inside: a square end at the neighbor's face, nothing buried in the neighbor
      const inside = piece("interior", end);
      expect(inside.b.min.x, end).toBeCloseTo(inside.half, 6);
      expect(inside.volume, end).toBeCloseTo(height * projection * (4 - inside.half), 7);
    }
    // crown as it is made (cope / cope) runs out round the outside corner too
    const s = corner(1);
    const crown = newTrim(s.doc, s.wall.id, "crown", "exterior");
    expect(crown.ends.start).not.toBe("miter");
    expect(bounds(buildTrim(crown, s.wall, s.ctx)).min.x).toBeCloseTo(-s.half - crown.projection, 6);
    // a returned end is not a corner cut: it stays at the wall's end
    expect(piece("exterior", "return").b.min.x).toBeCloseTo(0, 6);
  });

  it("round an outside corner two walls' pieces meet on the same diagonal whatever their end treatments", () => {
    const s = corner(1);
    const world = (wall: WallElement, face: WallFaceRole, end: "butt" | "cope" | "miter") => {
      const t = newTrim(s.doc, wall.id, "baseboard", face);
      t.profile = "square"; t.ends = { start: end, end };
      const group = new THREE.Group();
      group.position.set(wall.start.x, 0, wall.start.z);
      group.rotation.y = Math.atan2(-(wall.end.z - wall.start.z), wall.end.x - wall.start.x);
      group.add(buildTrim(t, wall, s.ctx));
      group.updateMatrixWorld(true);
      const mesh = meshes(group)[0], p = mesh.geometry.getAttribute("position");
      const points: THREE.Vector3[] = [];
      for (let i = 0; i < p.count; i++) points.push(new THREE.Vector3().fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld));
      return points.filter((q) => q.y < 1e-6);
    };
    const mine = world(s.wall, "exterior", "cope"), theirs = world(s.neighbor, faceOfNeighbor(s.wall, s.neighbor, "exterior"), "butt");
    const shared = mine.filter((q) => theirs.some((r) => r.distanceTo(q) < 1e-5));
    const distinct = shared.filter((q, i) => shared.findIndex((r) => r.distanceTo(q) < 1e-5) === i);
    expect(distinct.length).toBe(2); // the corner point on the walls and the front tip
  });

  /** The face of the neighbor that continues a face of the wall round their corner (both are 2x4 partitions with the interior on the right). */
  function faceOfNeighbor(wall: WallElement, neighbor: WallElement, face: WallFaceRole): WallFaceRole {
    // wall runs +X with interior at +Z; the neighbor runs +Z from the shared start, so its right side is -X.
    // The room between them (x > 0, z > 0) is at the neighbor's LEFT: its exterior face.
    expect(faceSign(neighbor, "interior")).toBe(faceSign(wall, "interior"));
    return face === "interior" ? "exterior" : "interior";
  }

  it("corner trim stands at the corner point and, wrapping, turns onto the neighbor's face", () => {
    const s = corner(1);
    const trim = newTrim(s.doc, s.wall.id, "corner-trim", "exterior"); // the outside of the corner
    expect(trim.wrapsEnd).toBe(true);
    const list = meshes(buildTrim(trim, s.wall, s.ctx));
    const names = list.map((m) => m.name);
    expect(names).toContain("corner-trim-1");
    expect(names).toContain("corner-trim-1-wrap");
    const own = bounds(list.find((m) => m.name === "corner-trim-1")!);
    expect(own.min.x).toBeCloseTo(-s.half, 5); // from the corner point, out on the corner fill
    expect(own.max.x).toBeCloseTo(-s.half + trim.height, 5);
    const wrap = list.find((m) => m.name === "corner-trim-1-wrap")!;
    expect(wrap.userData.part).toBe("wrap");
    expect(enclosedVolume(wrap.geometry)).toBeGreaterThan(0);
    const w = bounds(wrap);
    // on the neighbor's outer face (x = -half), standing out from it, running back along the neighbor
    expect(w.max.x).toBeCloseTo(-s.half, 5);
    expect(w.min.x).toBeCloseTo(-s.half - trim.projection, 5);
    expect(w.max.z - w.min.z).toBeCloseTo(trim.height + trim.projection, 5); // it laps over the edge of this wall's board
    expect(w.max.z).toBeCloseTo(-s.half + trim.height, 5);
    // turned off, only the board on its own face is left
    trim.wrapsEnd = false;
    expect(meshes(buildTrim(trim, s.wall, s.ctx)).map((m) => m.name).filter((n) => n.includes("wrap"))).toEqual([]);
  });

  it("at a free end, wrapping corner trim covers the end surface and the other face", () => {
    const s = scene();
    const trim = newTrim(s.doc, s.wall.id, "corner-trim", "interior");
    const list = meshes(buildTrim(trim, s.wall, s.ctx));
    expect(list.map((m) => m.name).sort()).toEqual([
      "corner-trim-1", "corner-trim-1-wrap-end", "corner-trim-1-wrap-face", "corner-trim-2", "corner-trim-2-wrap-end", "corner-trim-2-wrap-face",
    ]);
    const half = s.wall.thickness / 2, sign = faceSign(s.wall, "interior");
    const end = bounds(list.find((m) => m.name === "corner-trim-1-wrap-end")!);
    expect([end.min.x, end.max.x].map((v) => +v.toFixed(6))).toEqual([+(-trim.projection).toFixed(6), 0]);
    expect(end.min.z).toBeCloseTo(-half - trim.projection, 6);
    expect(end.max.z).toBeCloseTo(half + trim.projection, 6);
    const other = bounds(list.find((m) => m.name === "corner-trim-2-wrap-face")!);
    expect([other.min.x, other.max.x].map((v) => +v.toFixed(6))).toEqual([+(4 - trim.height).toFixed(6), 4]);
    // on the OTHER face, standing out from it
    const [near, far] = sign > 0 ? [other.max.z, other.min.z] : [other.min.z, other.max.z];
    expect(near).toBeCloseTo(-sign * half, 6);
    expect(far).toBeCloseTo(-sign * (half + trim.projection), 6);
    for (const mesh of list) expect(enclosedVolume(mesh.geometry), mesh.name).toBeGreaterThan(0);
  });
});
