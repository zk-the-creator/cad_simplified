// Reads an exported .glb back in and lists every mesh with its size and position.
// Usage: node scripts/check-glb.mjs path/to/file.glb
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

/**
 * The same .glb with its textures taken out: three's loader needs a browser to decode images, and only
 * the geometry and materials are checked here. (Texture names are kept in material.userData.textures.)
 */
function withoutTextures(buf) {
  const jsonLength = buf.readUInt32LE(12);
  const json = JSON.parse(buf.subarray(20, 20 + jsonLength).toString("utf8"));
  const rest = buf.subarray(20 + jsonLength);
  const textureCount = (json.textures ?? []).length;
  for (const m of json.materials ?? []) {
    const pbr = m.pbrMetallicRoughness ?? {};
    if (pbr.baseColorTexture) { (m.extras ??= {}).hadTexture = true; delete pbr.baseColorTexture; }
    for (const k of ["normalTexture", "occlusionTexture", "emissiveTexture"]) delete m[k];
  }
  delete json.textures; delete json.images; delete json.samplers;
  if (json.extensionsUsed) json.extensionsUsed = json.extensionsUsed.filter((e) => e !== "KHR_texture_transform");
  let text = Buffer.from(JSON.stringify(json), "utf8");
  const pad = (4 - (text.length % 4)) % 4;
  text = Buffer.concat([text, Buffer.alloc(pad, 0x20)]);
  const header = Buffer.alloc(20);
  header.writeUInt32LE(0x46546c67, 0); header.writeUInt32LE(2, 4);
  header.writeUInt32LE(20 + text.length + rest.length, 8);
  header.writeUInt32LE(text.length, 12); header.writeUInt32LE(0x4e4f534a, 16);
  const out = Buffer.concat([header, text, rest]);
  out.textureCount = textureCount;
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
}

/** @returns {Promise<{name: string, node: string, parent: string, min: number[], max: number[], size: number[], material: string, color: string}[]>} */
export async function readGlb(file) {
  const buf = readFileSync(file);
  if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error("not a GLB file (bad magic number)");
  const ab = withoutTextures(buf);
  const gltf = await new GLTFLoader().parseAsync(ab, "");
  gltf.scene.updateMatrixWorld(true);
  const meshes = [];
  const r = (v) => v.toArray().map((n) => +n.toFixed(4));
  gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    const box = new THREE.Box3().setFromObject(o);
    // Model > story > object: an object drawn with several materials comes back as a group of meshes.
    const path = [];
    for (let p = o; p && p !== gltf.scene; p = p.parent) path.unshift(p.name);
    meshes.push({
      name: o.name, node: path[2] ?? o.name, parent: path[1] ?? "", min: r(box.min), max: r(box.max), size: r(box.getSize(new THREE.Vector3())),
      material: o.material.name, color: "#" + o.material.color.getHexString(), opacity: o.material.opacity, textured: !!o.material.userData?.hadTexture,
    });
  });
  return meshes;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const meshes = await readGlb(process.argv[2]);
  console.log(`${meshes.length} mesh(es). Units are meters; Y is up.`);
  for (const m of meshes)
    console.log(`${m.parent} / ${m.node}${m.name !== m.node ? " / " + m.name : ""}: from (${m.min.join(", ")}) to (${m.max.join(", ")}), size ${m.size.join(" x ")}, material "${m.material}" ${m.color}`);
}
