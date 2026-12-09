// The selection highlight: an orange tint and outline drawn over the selected object - and a fainter
// tint of the same color over the object the pointer is on, to say it can be clicked.
// When one component of a wall has the focus (a window, a baseboard, a receptacle), the component gets
// the full highlight and its wall the faint one.
// The same goes for a part of a wall that has the focus on its own (a face, an assembly layer, a framing
// member): the part in full, the wall faint. A change the document's rules refused flashes its object in red.
// It lives in the viewer's overlay group, so it is never saved or exported.
import * as THREE from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { wallOutline } from "../geometry/wall";

const fill = new THREE.MeshBasicMaterial({ color: 0xff9800, transparent: true, opacity: 0.45, depthTest: false });
const line = new THREE.LineBasicMaterial({ color: 0xe65100, depthTest: false });
const hoverFill = new THREE.MeshBasicMaterial({ color: 0xff9800, transparent: true, opacity: 0.16, depthTest: false });
const hoverLine = new THREE.LineBasicMaterial({ color: 0xe65100, transparent: true, opacity: 0.4, depthTest: false });
// Framing View, with something of the wall in focus: the wall's context is every one of its framing members, drawn
// x-ray style on top of each other. With the usual tint and edges they would look as selected as the member in
// focus, so there the context is a faint fill alone, with no edges - only the focus carries an outline.
const faintContextFill = new THREE.MeshBasicMaterial({ color: 0xff9800, transparent: true, opacity: 0.12, depthTest: false });
// Over an object that already carries the full highlight (a component of the selected wall), the faint
// tint would not show: the pointer's tint there is a strong outline instead.
const hoverOnSelectedFill = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.3, depthTest: false });
const hoverOnSelectedLine = new THREE.LineBasicMaterial({ color: 0xbf360c, depthTest: false });
// Refused: the attempted change was taken back, and what it was about shows in red for a moment.
const refusedFill = new THREE.MeshBasicMaterial({ color: 0xd32f2f, transparent: true, opacity: 0.55, depthTest: false });
const refusedLine = new THREE.LineBasicMaterial({ color: 0xb71c1c, depthTest: false });
/**
 * The same tint, depth-tested: for an object other things stand on (a foundation under its walls). Drawn x-ray style
 * its tint would cover the walls on it - in Floorplan View they vanished under the orange. Depth-tested, whatever
 * stands in front of it stays visible; the polygon offset keeps the tint in front of the object's own faces, and it
 * writes no depth, so it never hides anything itself. (Its outline stays x-ray: the whole shape still reads.)
 */
const depthTestedCopies = new Map<THREE.Material, THREE.Material>();
export function depthTested(material: THREE.Material): THREE.Material {
  let copy = depthTestedCopies.get(material);
  if (!copy) {
    copy = material.clone();
    copy.depthTest = true;
    copy.depthWrite = false;
    copy.polygonOffset = true;
    copy.polygonOffsetFactor = -1;
    copy.polygonOffsetUnits = -4;
    depthTestedCopies.set(material, copy);
  }
  return copy;
}

/** How long the red flash of a refused change stays (milliseconds). */
export const REFUSED_FLASH_MS = 1100;

/**
 * A stand-in for a part of a mesh that is not an object of its own (one face of a wall, the strips of one
 * layer): the part's geometry, placed where the mesh is. It is never added to the scene; handing it to
 * Highlight.show / showHover draws the part.
 * @param ownsGeometry the geometry was made for this highlight alone: the highlight disposes of it when it
 *   is cleared. (A wall's part geometries belong to the wall's mesh - wallPartGeometry - and are left alone.)
 */
/**
 * The real edges of a geometry. Pieces that lie in one plane (a wall face is built from several) are welded
 * first, so the seams between them are not drawn as edges.
 */
function edgesOf(geometry: THREE.BufferGeometry): THREE.EdgesGeometry {
  const bare = new THREE.BufferGeometry();
  bare.setAttribute("position", geometry.getAttribute("position"));
  if (geometry.index) bare.setIndex(geometry.index);
  const welded = mergeVertices(bare, 1e-4);
  const edges = new THREE.EdgesGeometry(welded);
  welded.dispose();
  return edges;
}

export function partProxy(mesh: THREE.Object3D, geometry: THREE.BufferGeometry, ownsGeometry = false): THREE.Mesh {
  mesh.updateWorldMatrix(true, false);
  const proxy = new THREE.Mesh(geometry);
  // It has no parent: its own position is its place in the world.
  mesh.matrixWorld.decompose(proxy.position, proxy.quaternion, proxy.scale);
  proxy.updateMatrix();
  proxy.matrixWorld.copy(proxy.matrix);
  proxy.userData.ownsGeometry = ownsGeometry;
  // A face or a layer is flat and built from several pieces: its seams would be drawn as edges, so it is
  // shown by its fill alone.
  proxy.userData.noEdges = true;
  return proxy;
}

export class Highlight {
  private group = new THREE.Group();
  private contextGroup = new THREE.Group();
  private hoverGroup = new THREE.Group();
  private refusedGroup = new THREE.Group();
  private refusedTimer: ReturnType<typeof setTimeout> | undefined;

  /**
   * Whether an object is one others stand on (main.ts: a whole foundation): its fill is depth-tested (see
   * depthTested) so the walls on it stay in view. A part of it picked on its own (a footing under the slab) is still
   * drawn x-ray style: it is usually out of sight.
   */
  supportsOthers: (object: THREE.Object3D) => boolean = () => false;

  constructor(overlay: THREE.Group) {
    this.group.name = "SelectionHighlight";
    this.contextGroup.name = "SelectionContext";
    this.hoverGroup.name = "HoverHighlight";
    this.refusedGroup.name = "RefusedHighlight";
    overlay.add(this.contextGroup, this.group, this.hoverGroup, this.refusedGroup);
  }

  private clear(group: THREE.Group) {
    for (const child of [...group.children]) {
      group.remove(child);
      // The fill shares the object's geometry - unless it was made for the highlight alone (see partProxy).
      if (child instanceof THREE.LineSegments || child.userData.ownsGeometry) (child as THREE.Mesh).geometry.dispose();
    }
  }

  /**
   * Show objects in red for a moment: what a refused change was about. (The change is already taken back,
   * so this is the object as it still is - the red says "this is what could not be done".)
   */
  flashRefused(objects: THREE.Object3D[], ms = REFUSED_FLASH_MS) {
    clearTimeout(this.refusedTimer);
    this.clear(this.refusedGroup);
    for (const object of objects) this.add(object, this.refusedGroup, refusedFill, refusedLine, 24);
    if (objects.length) this.refusedTimer = setTimeout(() => this.clear(this.refusedGroup), ms);
  }
  /** Drop the red flash now (the model was rebuilt: the objects it was drawn from are gone). */
  clearRefused() { clearTimeout(this.refusedTimer); this.clear(this.refusedGroup); }

  /**
   * The selected objects, in full.
   * @param context objects shown with the faint tint instead: the wall of a focused component
   * @param faintContext the context is a crowd of pieces (a wall's framing members): a fainter fill and no edges,
   *   so the focus - full fill and edges - stands out among them
   */
  show(objects: THREE.Object3D[], context: THREE.Object3D[] = [], faintContext = false) {
    this.clear(this.group);
    this.clear(this.contextGroup);
    for (const object of objects) this.add(object, this.group, fill, line);
    for (const object of context) this.add(object, this.contextGroup, faintContext ? faintContextFill : hoverFill, faintContext ? null : hoverLine);
  }

  /**
   * The object under the pointer (or none).
   * @param onSelected it lies on an object that is fully highlighted, so it needs the stronger look to show
   */
  showHover(object: THREE.Object3D | null, onSelected = false) {
    this.clear(this.hoverGroup);
    if (object) this.add(object, this.hoverGroup, onSelected ? hoverOnSelectedFill : hoverFill, onSelected ? hoverOnSelectedLine : hoverLine);
  }

  private add(object: THREE.Object3D, group: THREE.Group, fill: THREE.Material, line: THREE.Material | null, renderOrder = 20) {
    object.updateWorldMatrix(true, true);
    if (this.supportsOthers(object)) fill = depthTested(fill);
    const visit = (o: THREE.Object3D) => {
      // Hidden parts (framing, until there is a Framing View) and drawing marks (swing arcs) are not tinted.
      if (!o.visible || o.userData.layer === "annotation") return;
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) {
        const tint = new THREE.Mesh(mesh.geometry, fill);
        tint.userData.ownsGeometry = mesh.userData.ownsGeometry === true;
        // A wall's faces are made of many flat pieces, and their seams are not edges of the wall: a wall
        // brings its own clean outline. (A copy, so clearing the highlight never disposes the wall's own.)
        const edges = line && !mesh.userData.noEdges ? new THREE.LineSegments(wallOutline(mesh)?.clone() ?? edgesOf(mesh.geometry), line) : null;
        for (const part of edges ? [tint, edges] : [tint]) {
          part.matrixAutoUpdate = false;
          part.matrix.copy(mesh.matrixWorld);
          part.renderOrder = renderOrder;
          group.add(part);
        }
      }
      o.children.forEach(visit);
    };
    visit(object);
  }
}
