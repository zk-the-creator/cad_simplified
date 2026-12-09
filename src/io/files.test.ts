import { describe, expect, it, beforeAll } from "vitest";
import * as THREE from "three";
import { toGlb, excludedFromExport } from "./files";

// Node has Blob but not FileReader, which three's exporter uses to assemble the binary file.
beforeAll(() => {
  if (typeof (globalThis as any).FileReader === "undefined") {
    (globalThis as any).FileReader = class {
      result: unknown = null;
      onloadend: (() => void) | null = null;
      readAsArrayBuffer(blob: Blob) { blob.arrayBuffer().then((b) => { this.result = b; this.onloadend?.(); }); }
      readAsDataURL(blob: Blob) {
        blob.arrayBuffer().then((b) => { this.result = "data:" + (blob.type || "application/octet-stream") + ";base64," + btoa(Array.from(new Uint8Array(b), (c) => String.fromCharCode(c)).join("")); this.onloadend?.(); });
      }
    };
  }
});

/** The JSON chunk of a .glb. */
function glbJson(glb: ArrayBuffer): any {
  const view = new DataView(glb);
  const length = view.getUint32(12, true);
  return JSON.parse(new TextDecoder().decode(new Uint8Array(glb, 20, length)));
}

function scene() {
  const root = new THREE.Group();
  root.name = "Model";
  // A slab drawn with two materials (top and sides): one mesh of two primitives in the file.
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  geometry.clearGroups();
  geometry.addGroup(0, 12, 0);
  geometry.addGroup(12, 24, 1);
  const slab = new THREE.Mesh(geometry, [new THREE.MeshStandardMaterial({ name: "Top" }), new THREE.MeshStandardMaterial({ name: "Sides" })]);
  slab.name = "Slab (below grade)";
  slab.userData.belowGrade = true;
  const section = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ name: "Concrete" }));
  section.name = "Pavement Section 1";
  root.add(slab, section);
  return root;
}

describe("toGlb", () => {
  it("names every mesh entry after its object, multi-material meshes included", async () => {
    const json = glbJson(await toGlb(scene(), "entire"));
    const names = json.meshes.map((m: any) => m.name).sort();
    expect(names).toEqual(["Pavement Section 1", "Slab (below grade)"]);
    const slab = json.meshes.find((m: any) => m.name === "Slab (below grade)");
    expect(slab.primitives).toHaveLength(2);
    // The nodes keep their names too.
    expect(json.nodes.map((n: any) => n.name)).toContain("Slab (below grade)");
  });

  it("leaves below-grade pieces out of a 'visible' export, still named", async () => {
    const root = scene();
    const json = glbJson(await toGlb(root, "visible"));
    expect(json.meshes.map((m: any) => m.name)).toEqual(["Pavement Section 1"]);
    // ...and puts them back in the scene afterwards.
    root.traverse((o) => expect(o.visible).toBe(true));
    expect(excludedFromExport(root.children[0], "visible")).toBe(true);
  });
});
