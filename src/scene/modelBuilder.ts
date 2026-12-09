// Rebuilds the three.js model from the Building Document.
// The scene is always a pure result of the document: Model > one group per story > meshes.
// Each story group sits at the story's base elevation and everything in it is placed relative
// to that, so when a story moves up or down, all of its objects move with it.
import * as THREE from "three";
import type { BuildingDocument } from "../document/types";
import { storiesInOrder, storyOf, systemOf } from "../document/document";
import { buildElement, buildGenerated, disposeWallParts } from "../geometry";

/**
 * Each mesh's own material(s), kept outside userData: three.js writes userData into exported .glb files,
 * and a copy of every material there would bloat the file.
 */
const baseMaterials = new WeakMap<THREE.Object3D, THREE.Material | THREE.Material[]>();

/** What carries a material: meshes, and the lines of plan marks (a door's swing arc). */
type Drawn = THREE.Mesh | THREE.Line;
const isDrawn = (o: THREE.Object3D): o is Drawn => (o as THREE.Mesh).isMesh === true || (o as THREE.Line).isLine === true;

/** How see-through a faded story is. */
const FADED_OPACITY = 0.1;
/** How see-through window and door units and fixtures are in the Framing View: enough to say what the rough opening is for. */
const GHOST_OPACITY = 0.15;

/**
 * What of the model is shown:
 *  "finish"  - the finished building (the framing is hidden);
 *  "framing" - an x-ray: the finish skin is taken off and every wall's framing shows (see setModelView).
 */
export type ModelView = "finish" | "framing";

/**
 * What each kind of thing does in the Framing View. Walls are decided one by one: only a wall that has framing loses its skin.
 * Kinds not listed stay as they are: foundations (concrete and block have no framing) and their accesses stay solid.
 */
const FRAMING_VIEW: Record<string, "hidden" | "ghost"> = {
  trim: "hidden",        // trim is part of the finish skin
  wallJoint: "hidden",   // so are the corner fills between walls
  opening: "ghost",      // units stay, see-through, so the rough openings read
  fixture: "ghost",
};

/**
 * What an export takes (Options > Export Model):
 *  "entire"  - the entire foundation and everything else drawn;
 *  "visible" - the visible building geometry: what is above grade (the pieces of a foundation below grade,
 *              userData.belowGrade, are left out).
 */
export type ExportOption = "entire" | "visible";

export class BuiltModel {
  /** Document element id -> the object drawn for it. */
  readonly objects = new Map<string, THREE.Object3D>();
  /** Story id -> the group holding that story's meshes. */
  readonly storyGroups = new Map<string, THREE.Group>();
  private materials = new Map<string, THREE.MeshStandardMaterial>();
  /** A see-through copy of each material in use, made the first time a story is faded. */
  private fadedMaterials = new Map<THREE.Material, THREE.Material>();
  /** The same for the Framing View's ghosted units. */
  private ghostMaterials = new Map<THREE.Material, THREE.Material>();
  /** Wall id -> the group holding that wall's framing members (walls with a concrete or block core have none). */
  readonly framing = new Map<string, THREE.Object3D>();
  /** Generated meshes that stand for no element: the corner fills between walls. */
  readonly generated: THREE.Object3D[] = [];
  private view: ModelView = "finish";

  constructor(private doc: BuildingDocument) {}

  /** One shared appearance per document material. */
  materialFor = (id: string): THREE.MeshStandardMaterial => {
    let m = this.materials.get(id);
    if (!m) {
      const def = this.doc.materials.find((x) => x.id === id);
      m = new THREE.MeshStandardMaterial({ color: def?.color ?? "#cccccc", name: def?.name ?? id });
      m.userData.materialId = id;
      this.materials.set(id, m);
    }
    return m;
  };

  /** A see-through copy of a material, kept so each is made once. */
  private seeThrough(material: THREE.Material, copies: Map<THREE.Material, THREE.Material>, opacity: number): THREE.Material {
    let m = copies.get(material);
    if (!m) {
      m = material.clone();
      // Glass is see-through to begin with: faded or ghosted, it is fainter still by the same factor.
      m.opacity = (material.transparent ? material.opacity : 1) * opacity;
      m.transparent = true;
      m.depthWrite = false;
      copies.set(material, m);
    }
    return m;
  }

  /**
   * Give everything drawn in an object the material its state asks for: its own, the ghost of it (a unit
   * in the Framing View), or the faded one (a faded story - which is fainter still, so it wins).
   */
  private applyMaterials(object: THREE.Object3D, faded: boolean, ghost: boolean) {
    const copies = faded ? this.fadedMaterials : this.ghostMaterials, opacity = faded ? FADED_OPACITY : GHOST_OPACITY;
    object.traverse((o) => {
      if (!isDrawn(o)) return;
      const base = baseMaterials.get(o);
      if (!base) return;
      o.material = !faded && !ghost ? base : Array.isArray(base) ? base.map((m) => this.seeThrough(m, copies, opacity)) : this.seeThrough(base, copies, opacity);
    });
  }

  /** Whether an element's object is ghosted in the current view: a unit or fixture on a wall whose skin is off. */
  private isGhost(object: THREE.Object3D): boolean {
    return this.view === "framing" && FRAMING_VIEW[object.userData.kind as string] === "ghost" && this.skinOff(object.userData.wallId as string | undefined);
  }

  /** In the Framing View a wall loses its finish skin when it has framing to show instead; a concrete or block wall stays solid. */
  private skinOff(wallId: string | undefined): boolean {
    return this.view === "framing" && !!wallId && this.framing.has(wallId);
  }

  /** Show a story in full, or very faded. Faded stories cannot be clicked. */
  setStoryFaded(storyId: string, faded: boolean) {
    const group = this.storyGroups.get(storyId);
    if (!group || group.userData.faded === faded) return;
    group.userData.faded = faded;
    for (const child of group.children) this.applyMaterials(child, faded, this.isGhost(child));
  }

  /**
   * Choose what of the model is shown.
   * "framing" is an x-ray of the structure: every wall's framing shows, and the finish skin is gone - the
   * finish mesh of each framed wall, all trim and the corner fills are hidden (hidden things are not
   * picked, outlined or exported). A wall with a concrete or block core has no framing and stays solid.
   * Window and door units and fixtures stay, but on a wall whose skin is off they are ghosts (about 15 %
   * opaque), so the rough openings read and it still shows what each is for.
   * "finish" shows the finished building, the framing hidden.
   * The choice is kept: a model rebuilt from the document comes back in the view the last one had.
   */
  setModelView(view: ModelView) {
    if (view === this.view) return;
    this.view = view;
    this.applyView();
  }

  get modelView(): ModelView { return this.view; }

  /** Put every object into the state the current view asks for (visibility, and ghost materials). */
  private applyView() {
    const framingView = this.view === "framing";
    for (const group of this.framing.values()) group.visible = framingView;
    for (const object of this.generated) object.visible = !framingView;
    for (const [id, object] of this.objects) {
      const kind = object.userData.kind as string;
      if (kind === "wall") object.visible = !this.skinOff(id);
      else if (FRAMING_VIEW[kind] === "hidden") object.visible = !framingView;
      else if (FRAMING_VIEW[kind] === "ghost") this.applyMaterials(object, this.isFaded(object), this.isGhost(object));
    }
  }

  /** Used by rebuildModel: start in a view without the check for "no change". */
  adopt(view: ModelView) {
    this.view = view;
    if (view !== "finish") this.applyView();
  }

  /** The pieces that lie below grade (foundation walls and footings under the ground, window wells...). */
  belowGrade(): THREE.Object3D[] {
    const found: THREE.Object3D[] = [];
    for (const group of this.storyGroups.values()) group.traverse((o) => { if (o.userData.belowGrade) found.push(o); });
    return found;
  }

  /**
   * Get the model ready for an export (or its preview): with "visible" the below-grade pieces are hidden until
   * the returned function is called, which puts them back. The exporter writes only what is visible and never
   * the annotations (files.ts toGlb), so: `const restore = built.prepareExport(option); try { await toGlb(model) } finally { restore() }`.
   */
  prepareExport(option: ExportOption): () => void {
    if (option === "entire") return () => {};
    const hidden = this.belowGrade().filter((o) => o.visible);
    for (const o of hidden) o.visible = false;
    return () => { for (const o of hidden) o.visible = true; };
  }

  isFaded(object: THREE.Object3D): boolean {
    for (let o: THREE.Object3D | null = object; o; o = o.parent) if (o.userData.faded) return true;
    return false;
  }

  dispose() {
    for (const m of [...this.materials.values(), ...this.fadedMaterials.values(), ...this.ghostMaterials.values()]) m.dispose();
  }

  /** Remember each mesh's (and line's) own material(s), so fading can be undone. */
  static tag(object: THREE.Object3D) {
    object.traverse((o) => { if (isDrawn(o)) baseMaterials.set(o, o.material); });
  }
}

let current: BuiltModel | null = null;

export function rebuildModel(model: THREE.Group, doc: BuildingDocument): BuiltModel {
  for (const child of [...model.children]) {
    model.remove(child);
    child.traverse((o) => {
      (o as THREE.Mesh).geometry?.dispose();
      disposeWallParts(o); // (the geometries made for a wall's highlighted parts)
      const materials = baseMaterials.get(o);
      for (const m of (Array.isArray(materials) ? materials : materials ? [materials] : []) as THREE.MeshStandardMaterial[]) { m.map?.dispose(); m.dispose(); }
      // A text label (a support offset's) is a sprite: its own material and texture.
      const sprite = o as THREE.Sprite;
      if (sprite.isSprite) { sprite.material.map?.dispose(); sprite.material.dispose(); }
    });
  }
  current?.dispose();
  const view = current?.modelView ?? "finish"; // the new model comes back in the view the old one had
  const built = (current = new BuiltModel(doc));

  for (const story of storiesInOrder(doc)) {
    const group = new THREE.Group();
    group.name = story.name;
    group.position.y = story.baseElevation;
    group.userData = { storyId: story.id, level: story.level, faded: false };
    built.storyGroups.set(story.id, group);
    model.add(group);
  }
  // Elements that belong to no story (a roof, a run between floors).
  let site: THREE.Group | null = null;

  const ctx = { doc, materialFor: built.materialFor };
  for (const element of doc.elements) {
    const object = buildElement(element, ctx);
    if (!object) continue;
    object.name = element.id;
    // elementId is what picking reads (for an element hosted on a wall - an opening, trim, a fixture - it is on the
    // group that carries everything drawn for it); kind and system are not read yet (they are there for isolating
    // by system, and go into the .glb).
    Object.assign(object.userData, { elementId: element.id, kind: element.kind, system: systemOf(element) ?? null });
    // The wall a hosted element is on: the Framing View treats it by what its wall does.
    if ("wallId" in element) object.userData.wallId = element.wallId;
    BuiltModel.tag(object);
    const story = storyOf(doc, element);
    if (story) built.storyGroups.get(story.id)!.add(object);
    else {
      if (!site) { site = new THREE.Group(); site.name = "Site"; model.add(site); }
      site.add(object);
    }
    built.objects.set(element.id, object);
  }
  for (const { object, storyId } of buildGenerated(ctx)) {
    BuiltModel.tag(object);
    built.storyGroups.get(storyId)?.add(object);
    // A wall's framing answers to its wall's id (a click on a stud finds the wall); corner fills answer to nothing.
    if (object.userData.generated === "wallFraming") built.framing.set(object.userData.elementId as string, object);
    else built.generated.push(object);
  }
  built.adopt(view);
  model.updateMatrixWorld(true);
  return built;
}
