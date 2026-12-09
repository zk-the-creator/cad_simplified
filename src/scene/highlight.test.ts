import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { Highlight } from "./highlight";

function setup() {
  const overlay = new THREE.Group();
  const highlight = new Highlight(overlay);
  const group = (name: string) => overlay.children.find((c) => c.name === name)!;
  const box = () => new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
  const count = (g: THREE.Object3D) => ({
    fills: g.children.filter((c) => (c as THREE.Mesh).isMesh).length,
    edges: g.children.filter((c) => (c as THREE.LineSegments).isLineSegments).length,
  });
  return { highlight, group, box, count };
}

describe("the selection highlight's context", () => {
  it("usually has a fill and edges for each piece, like the selection itself", () => {
    const { highlight, group, box, count } = setup();
    highlight.show([box()], [box(), box()]);
    expect(count(group("SelectionHighlight"))).toEqual({ fills: 1, edges: 1 });
    expect(count(group("SelectionContext"))).toEqual({ fills: 2, edges: 2 });
  });

  it("as a faint context (a wall's framing around a focused member) is a fainter fill with no edges; the focus keeps both", () => {
    const { highlight, group, box, count } = setup();
    highlight.show([box()], [box()]);
    const usual = (group("SelectionContext").children[0] as THREE.Mesh).material as THREE.Material;
    highlight.show([box()], [box(), box(), box()], true);
    expect(count(group("SelectionHighlight"))).toEqual({ fills: 1, edges: 1 });
    expect(count(group("SelectionContext"))).toEqual({ fills: 3, edges: 0 });
    const faint = (group("SelectionContext").children[0] as THREE.Mesh).material as THREE.Material;
    const full = (group("SelectionHighlight").children[0] as THREE.Mesh).material as THREE.Material;
    expect(faint.opacity).toBeLessThan(usual.opacity);
    expect(faint.opacity).toBeLessThan(full.opacity / 3);
  });
});

describe("an object others stand on (a foundation under its walls)", () => {
  it("is tinted depth-tested, so the walls on it stay in view; its edges and everything else stay x-ray", () => {
    const { highlight, group, box } = setup();
    const foundation = box(), wall = box();
    highlight.supportsOthers = (o) => o === foundation;
    highlight.show([foundation, wall]);
    const [fFill, fEdges, wFill] = group("SelectionHighlight").children as THREE.Mesh[];
    const fm = fFill.material as THREE.Material, wm = wFill.material as THREE.Material;
    expect(fm.depthTest).toBe(true);
    expect(fm.depthWrite).toBe(false);
    expect(fm.polygonOffset).toBe(true);
    expect((fEdges.material as THREE.Material).depthTest).toBe(false);
    expect(wm.depthTest).toBe(false);
    highlight.showHover(foundation);
    expect(((group("HoverHighlight").children[0] as THREE.Mesh).material as THREE.Material).depthTest).toBe(true);
  });
});
