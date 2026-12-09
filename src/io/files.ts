// Saving and opening files through the browser.
import * as THREE from "three";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";

/**
 * A piece of a foundation below grade (the outdoor ground surface): the geometry splits the parts that cross grade
 * and marks the lower piece with userData.belowGrade. "Visible building geometry" exports leave these out.
 */
export const isBelowGrade = (object: THREE.Object3D): boolean => object.userData.belowGrade === true;

/** What Export Model writes: everything, or only what shows above grade (see isBelowGrade). */
export type ExportChoice = "entire" | "visible";

/** Whether an object is left out of an export with this choice (drawing marks always are: userData.noExport). */
export function excludedFromExport(object: THREE.Object3D, choice: ExportChoice = "entire"): boolean {
  return object.userData.noExport === true || (choice === "visible" && isBelowGrade(object));
}

/**
 * A GLTFExporter plugin that writes each mesh's name into the .glb's mesh entry too (three's exporter names only the
 * node). An object drawn with several materials becomes one node holding a mesh of several primitives, and readers
 * (three's loader, Blender) load that as a group of parts named after the MESH entry - without this, "Slab" or
 * "Pavement Section 1" came back as "mesh_12" / "mesh_12_1". The scene itself is left untouched.
 */
export const nameMeshesPlugin = () => ({
  writeMesh(mesh: THREE.Object3D, meshDef: { name?: string }) {
    if (mesh.name !== "" && meshDef.name === undefined) meshDef.name = mesh.name;
  },
});

/**
 * Serialise an object (and its children) to a binary glTF (.glb). Units: meters, +Y up.
 * Objects marked userData.noExport (drawing marks such as a door's swing arc, the grade band) are left out, and so
 * is anything hidden (the exporter only writes what is visible) - and with the "visible" choice, every piece of a
 * foundation below grade.
 */
export async function toGlb(object: THREE.Object3D, choice: ExportChoice = "entire"): Promise<ArrayBuffer> {
  const skipped: THREE.Object3D[] = [];
  object.traverse((o) => { if (o.visible && excludedFromExport(o, choice)) skipped.push(o); });
  for (const o of skipped) o.visible = false;
  try {
    const result = await new GLTFExporter().register(nameMeshesPlugin as any).parseAsync(object, { binary: true, onlyVisible: true });
    return result as ArrayBuffer;
  } finally {
    for (const o of skipped) o.visible = true;
  }
}

export interface FileKind { description: string; mime: string; extension: string }
export const GLB_FILE: FileKind = { description: "glTF binary model", mime: "model/gltf-binary", extension: ".glb" };
export const JSON_FILE: FileKind = { description: "Building Document", mime: "application/json", extension: ".json" };

export type SaveResult = { saved: true; name: string; bytes: number } | { saved: false };

/** Ask where to save (the browser's save dialog when it has one), else fall back to a normal download. */
export async function saveFile(data: BlobPart, suggestedName: string, kind: FileKind): Promise<SaveResult> {
  const blob = new Blob([data], { type: kind.mime });
  const picker = (window as any).showSaveFilePicker;
  if (typeof picker === "function") {
    try {
      const handle = await picker({ suggestedName, types: [{ description: kind.description, accept: { [kind.mime]: [kind.extension] } }] });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return { saved: true, name: handle.name, bytes: blob.size };
    } catch (e: any) {
      if (e?.name === "AbortError") return { saved: false }; // the user closed the dialog
      // Any other failure: fall through to a plain download.
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = suggestedName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return { saved: true, name: suggestedName, bytes: blob.size };
}

/** Open the file explorer and read the chosen file as text. Resolves to null if nothing was chosen. */
export function openTextFile(input: HTMLInputElement): Promise<{ name: string; text: string } | null> {
  return new Promise((resolve) => {
    input.value = "";
    input.onchange = async () => {
      const file = input.files?.[0];
      resolve(file ? { name: file.name, text: await file.text() } : null);
    };
    input.addEventListener("cancel", () => resolve(null), { once: true });
    input.click();
  });
}
