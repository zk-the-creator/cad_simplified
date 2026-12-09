// Dark outlines around every drawn object, so walls read clearly from above in Floorplan View.
// They live in the viewer's overlay group and are drawn only in Floorplan View; never saved or exported.
import * as THREE from "three";

const line = new THREE.LineBasicMaterial({ color: 0x3a4450 });
/** What lies below grade (footings, buried foundation walls) is drawn dashed and lighter, as a drawing shows hidden work. */
const hidden = new THREE.LineDashedMaterial({ color: 0x7d8792, dashSize: 0.15, gapSize: 0.1 });

export class PlanOutlines {
  private group = new THREE.Group();

  constructor(overlay: THREE.Group) {
    this.group.name = "PlanOutlines";
    overlay.add(this.group);
  }

  /** Redraw the outlines for the given objects, skipping any that are hidden. */
  update(objects: Iterable<THREE.Object3D>) {
    for (const child of [...this.group.children]) {
      this.group.remove(child);
      (child as THREE.LineSegments).geometry.dispose();
    }
    for (const object of objects) {
      let visible = true;
      for (let o: THREE.Object3D | null = object; o; o = o.parent) if (!o.visible) visible = false;
      if (!visible) continue;
      // Trim hugs its wall: outlining it would only thicken the wall's own line.
      if (object.userData.kind === "trim") continue;
      object.updateWorldMatrix(true, true);
      object.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        // Hidden parts inside a shown object (a wall's framing) are not outlined either.
        for (let up: THREE.Object3D | null = o; up && up !== object; up = up.parent) if (!up.visible) return;
        // Marks are their own drawing (a foundation's grade band, the strip along a footprint edge): no outline.
        if (mesh.userData.layer === "annotation" || mesh.userData.noExport) return;
        const below = !!mesh.userData.belowGrade;
        const edges = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry), below ? hidden : line);
        edges.matrixAutoUpdate = false;
        edges.matrix.copy(mesh.matrixWorld);
        if (below) edges.computeLineDistances();
        this.group.add(edges);
      });
    }
  }
}
