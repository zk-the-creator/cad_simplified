import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { PlanPoint } from "../document/types";

// World conventions: X/Z is the ground plane, +Y is up, 1 unit = 1 meter.
// (These match glTF's own conventions, so exported files need no conversion.)

/**
 * The camera views:
 *   free      - Free View: orbit / pan / zoom only, no tools
 *   3d        - 3D View: the same perspective camera, with the tools; the pointer is mapped onto the active story's plane
 *   framing   - Framing View: the camera and tools of 3D View; the model is shown without its finish skin (main.ts asks the model for that)
 *   floorplan - Floorplan View: straight down, like a drawing - or, as a "Wall Elevation", straight at one wall's face (showElevation)
 */
export type ViewMode = "free" | "3d" | "framing" | "floorplan";

/** What a Wall Elevation looks at: one face of a wall, in world coordinates. */
export interface ElevationTarget {
  /** The middle of the face. */
  center: { x: number; y: number; z: number };
  /** Horizontal unit vector pointing out of the face, toward the viewer. */
  normal: { x: number; z: number };
  /** The face's size: the wall's length and height. */
  width: number;
  height: number;
}

/** Points on the drawing plane further than this from the camera are ignored (a ray near the horizon lands absurdly far away). */
const MAX_POINTER_DISTANCE = 120;

/** Height of the plan camera above the drawing plane. Orthographic, so it only has to clear the building. */
const PLAN_CAMERA_HEIGHT = 500;
/** How many meters of ground the plan view shows top-to-bottom after a reset. */
const PLAN_VIEW_HEIGHT = 16;
/** How far the elevation camera stands back from the face. Orthographic, so the distance only has to clear the building. */
const ELEVATION_CAMERA_DISTANCE = 300;
/**
 * A Wall Elevation shows the wall's face and what is within this distance in front of it (trim, fixtures, an
 * open sash); anything nearer the viewer - the opposite wall of the room, say - is cut away so the face can be seen.
 */
const ELEVATION_CLEARANCE = 0.5;
/** How much of the free viewport the wall fills when an elevation opens. */
const ELEVATION_FIT = 0.8;

export class Viewer {
  readonly scene = new THREE.Scene();
  /** Everything that is exported goes in here; grid, helpers and overlays stay outside. */
  readonly model = new THREE.Group();
  /** Tool previews and selection highlights. Hidden in Free View, never exported. */
  readonly overlay = new THREE.Group();
  readonly dom: HTMLCanvasElement;

  private renderer: THREE.WebGLRenderer;
  private freeCamera = new THREE.PerspectiveCamera(50, 1, 0.05, 2000);
  private planCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 2 * PLAN_CAMERA_HEIGHT);
  private freeControls: OrbitControls;
  private planControls: OrbitControls;
  /** The Wall Elevation's own camera and controls, so the aerial Floorplan camera is untouched and comes back as it was. */
  private elevationCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, ELEVATION_CAMERA_DISTANCE + 1000);
  private elevationControls: OrbitControls;
  private elevationTarget: ElevationTarget | null = null;
  private gridGroup = new THREE.Group();
  private raycaster = new THREE.Raycaster();
  private planeElevation = 0;
  private _mode: ViewMode = "free";
  /** Called whenever the camera of the current view moves. */
  onCameraChange: () => void = () => {};

  constructor(private container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(window.devicePixelRatio);
    this.dom = this.renderer.domElement;
    container.appendChild(this.dom);

    this.scene.background = new THREE.Color(0xf2f3f5);
    this.model.name = "Model";
    this.overlay.name = "Overlay";
    this.scene.add(this.gridGroup, this.model, this.overlay);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8d8d8d, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.8);
    sun.position.set(4, 8, 5);
    this.scene.add(sun);

    // Free View and 3D View share the perspective camera: three.js orbit / pan / zoom.
    // Which mouse button does what is set per view in setMode.
    this.freeControls = new OrbitControls(this.freeCamera, this.dom);
    this.freeControls.enableDamping = true;
    this.freeControls.screenSpacePanning = true;
    this.freeControls.minDistance = 0.5; // zooming stops before the camera gets stuck on its pivot
    this.freeControls.maxDistance = 90;

    // Floorplan View: straight down, +X to the right and -Z (north) up the screen. No rotation;
    // the left button belongs to the tools, so panning is on the right or middle button.
    this.planCamera.up.set(0, 0, -1);
    this.planControls = new OrbitControls(this.planCamera, this.dom);
    this.planControls.enableRotate = false;
    this.planControls.screenSpacePanning = true;
    this.planControls.zoomToCursor = true;
    this.planControls.mouseButtons = { LEFT: null, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN } as any;
    this.planControls.touches = { ONE: null, TWO: THREE.TOUCH.DOLLY_PAN } as any;
    this.planControls.minZoom = 0.05;
    this.planControls.maxZoom = 40;

    // Wall Elevation: level, straight at the face; pan and zoom exactly as in Floorplan View, no turning.
    this.elevationControls = new OrbitControls(this.elevationCamera, this.dom);
    this.elevationControls.enableRotate = false;
    this.elevationControls.screenSpacePanning = true;
    this.elevationControls.zoomToCursor = true;
    this.elevationControls.mouseButtons = this.planControls.mouseButtons;
    this.elevationControls.touches = this.planControls.touches;
    this.elevationControls.minZoom = this.planControls.minZoom;
    this.elevationControls.maxZoom = 80; // a receptacle is small: closer than the plan ever needs
    this.elevationControls.enabled = false;

    this.freeControls.addEventListener("change", () => this._mode !== "floorplan" && this.onCameraChange());
    this.planControls.addEventListener("change", () => this._mode === "floorplan" && !this.elevationTarget && this.onCameraChange());
    this.elevationControls.addEventListener("change", () => this.inElevation && this.onCameraChange());

    this.resetFree();
    this.resetPlan();
    this.setGrid(1, 5);
    this.setMode("free");

    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
    this.renderer.setAnimationLoop(() => {
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
    });
  }

  /** True while Floorplan View looks at a wall's face instead of down from above. */
  get inElevation(): boolean { return this._mode === "floorplan" && !!this.elevationTarget; }
  get camera(): THREE.Camera { return this.inElevation ? this.elevationCamera : this._mode === "floorplan" ? this.planCamera : this.freeCamera; }
  private get controls(): OrbitControls { return this.inElevation ? this.elevationControls : this._mode === "floorplan" ? this.planControls : this.freeControls; }
  /** The orthographic camera in use, if the current one is (Floorplan View and its elevations). */
  private get flatCamera(): THREE.OrthographicCamera | null { return this._mode === "floorplan" ? (this.elevationTarget ? this.elevationCamera : this.planCamera) : null; }

  private enableControls() {
    this.freeControls.enabled = this._mode !== "floorplan";
    this.planControls.enabled = this._mode === "floorplan" && !this.elevationTarget;
    this.elevationControls.enabled = this.inElevation;
  }

  setMode(mode: ViewMode) {
    this._mode = mode;
    if (mode !== "floorplan") this.elevationTarget = null; // an elevation belongs to Floorplan View
    this.enableControls();
    // The middle button is the only one that orbits, in every view that can orbit; the right button pans
    // and the wheel zooms. The left button belongs to the tools (and does nothing to the camera in Free View).
    this.freeControls.mouseButtons = { LEFT: null, MIDDLE: THREE.MOUSE.ROTATE, RIGHT: THREE.MOUSE.PAN } as any;
    // With the tools on, the camera stays above the drawing plane; looking up from underneath would mirror the plan.
    this.freeControls.maxPolarAngle = mode === "free" ? Math.PI : Math.PI / 2 - 0.03;
    this.overlay.visible = mode !== "free";
    this.onCameraChange();
  }

  /** The direction the viewer is facing, in degrees clockwise from north (-Z), not snapped. */
  heading(): number {
    const camera = this.camera;
    camera.updateMatrixWorld();
    let v = camera.getWorldDirection(new THREE.Vector3());
    if (Math.hypot(v.x, v.z) < 0.2) v = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
    return ((Math.atan2(v.x, -v.z) * 180) / Math.PI + 360) % 360;
  }

  /**
   * The direction on the ground the viewer is facing, snapped to north, east, south or west.
   * When looking (nearly) straight down, "facing" is the direction that is up on the screen.
   */
  facing(): PlanPoint {
    const camera = this.camera;
    camera.updateMatrixWorld();
    let v = camera.getWorldDirection(new THREE.Vector3());
    if (Math.hypot(v.x, v.z) < 0.2) v = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
    return Math.abs(v.x) >= Math.abs(v.z) ? { x: Math.sign(v.x) || 1, z: 0 } : { x: 0, z: Math.sign(v.z) || -1 };
  }

  /**
   * Wall Elevation: in Floorplan View, look straight at a face of a wall - orthographic and level, the face
   * centered in the part of the viewport that is not covered (the inspector covers its right side) and fitted
   * to it. The aerial camera is left as it is; clearElevation goes back to it.
   * @param coveredRight how many pixels of the viewport's right side are covered
   * @param keepView the wall changed under an elevation that is already showing (it moved, or got longer):
   *   follow it in depth, but leave the user's pan and zoom alone
   */
  showElevation(target: ElevationTarget, coveredRight = 0, keepView = false) {
    if (this._mode !== "floorplan") return;
    const camera = this.elevationCamera, controls = this.elevationControls;
    const normal = new THREE.Vector3(target.normal.x, 0, target.normal.z).normalize();
    const center = new THREE.Vector3(target.center.x, target.center.y, target.center.z);
    const right = new THREE.Vector3(0, 1, 0).cross(normal); // the viewer's right when facing the wall
    const before = this.elevationTarget;
    const sameFace = keepView && !!before && Math.abs(before.normal.x - target.normal.x) < 1e-9 && Math.abs(before.normal.z - target.normal.z) < 1e-9;
    this.elevationTarget = target;
    this.enableControls();
    const aim = center.clone();
    if (sameFace) {
      // Where the user had panned to, measured across the face: kept. Only the depth follows the wall.
      const offset = controls.target.clone().sub(center);
      aim.addScaledVector(right, offset.dot(right)).y += offset.y;
    } else {
      const w = Math.max(this.dom.clientWidth, 1);
      const free = Math.min(Math.max(1 - coveredRight / w, 0.2), 1); // the share of the width that can be seen
      const viewWidth = camera.right - camera.left, viewHeight = camera.top - camera.bottom;
      camera.zoom = THREE.MathUtils.clamp(
        ELEVATION_FIT * Math.min((free * viewWidth) / Math.max(target.width, 0.01), viewHeight / Math.max(target.height, 0.01)),
        controls.minZoom, controls.maxZoom);
      // The free part's middle is left of the viewport's: aim a little to the right of the wall's middle to put the wall there.
      aim.addScaledVector(right, ((1 - free) / 2) * (viewWidth / camera.zoom));
    }
    controls.target.copy(aim);
    camera.up.set(0, 1, 0);
    camera.position.copy(aim).addScaledVector(normal, ELEVATION_CAMERA_DISTANCE);
    // Everything nearer than a little in front of the face is cut away (see ELEVATION_CLEARANCE).
    camera.near = ELEVATION_CAMERA_DISTANCE - ELEVATION_CLEARANCE;
    camera.updateProjectionMatrix();
    controls.update();
    this.onCameraChange();
  }

  /** Back from a Wall Elevation to the aerial Floorplan camera, exactly as it was left. */
  clearElevation() {
    if (!this.elevationTarget) return;
    this.elevationTarget = null;
    this.enableControls();
    this.onCameraChange();
  }

  /** Put the camera of the current view back where it started (a Wall Elevation: fitted to its wall again). */
  resetCamera(coveredRight = 0) {
    if (this.inElevation) { this.showElevation(this.elevationTarget!, coveredRight); return; }
    if (this._mode === "floorplan") this.resetPlan(); else this.resetFree();
    this.onCameraChange();
  }

  private resetFree() {
    // Flush any leftover glide from the last drag first, or it would nudge the camera after the reset.
    this.freeControls.enableDamping = false;
    this.freeControls.update();
    this.freeControls.enableDamping = true;
    this.freeCamera.position.set(7, this.planeElevation + 6, 10);
    this.freeControls.target.set(0, this.planeElevation + 1, 0);
    this.freeControls.update();
  }

  private resetPlan() {
    this.planCamera.zoom = 1;
    this.planCamera.position.set(0, this.planeElevation + PLAN_CAMERA_HEIGHT, 0);
    this.planControls.target.set(0, this.planeElevation, 0);
    this.planCamera.updateProjectionMatrix();
    this.planControls.update();
  }

  /** The drawing plane: the grid sits on it and, in the 3D and Floorplan views, the pointer is mapped onto it. */
  setPlaneElevation(y: number) {
    const shift = y - this.planeElevation;
    this.planeElevation = y;
    this.gridGroup.position.y = y;
    this.planCamera.position.y += shift;
    this.planControls.target.y += shift;
    this.planControls.update();
    this.freeCamera.position.y += shift; // the 3D camera rides up and down with the active story
    this.freeControls.target.y += shift;
    this.freeControls.update();
    this.onCameraChange();
  }

  /** Redraw the grid with the given cell size, and a heavier line every `majorEvery` cells. */
  setGrid(cell: number, majorEvery: number) {
    for (const child of [...this.gridGroup.children]) {
      this.gridGroup.remove(child);
      (child as THREE.GridHelper).dispose?.();
    }
    const majors = Math.round(40 / (cell * majorEvery) / 2) * 2; // about 40 m across, an even number of major cells
    const size = majors * majorEvery * cell;
    const fine = new THREE.GridHelper(size, majors * majorEvery, 0xc4c8ce, 0xd6d9de);
    const coarse = new THREE.GridHelper(size, majors, 0x9aa0a8, 0x9aa0a8);
    coarse.position.y = 0.0005;
    // Axes at the origin: X red, Y (up) green, Z blue.
    const axes = new THREE.AxesHelper(1.5);
    axes.setColors(new THREE.Color(0xe53935), new THREE.Color(0x2e9d3a), new THREE.Color(0x1e63d6));
    axes.position.y = 0.001;
    // The grid is drawn first and leaves the depth alone, so whatever the model has at the drawing plane's height -
    // a slab at floor level, the floor of a basement pit seen from above - is drawn over it instead of under it.
    for (const helper of [fine, coarse, axes]) {
      helper.renderOrder = -1;
      for (const material of ([] as THREE.Material[]).concat(helper.material)) material.depthWrite = false;
    }
    this.gridGroup.add(fine, coarse, axes);
  }

  private resize() {
    const w = this.container.clientWidth, h = Math.max(this.container.clientHeight, 1);
    this.renderer.setSize(w, h);
    this.freeCamera.aspect = w / h;
    this.freeCamera.updateProjectionMatrix();
    const halfH = PLAN_VIEW_HEIGHT / 2, halfW = halfH * (w / h);
    for (const camera of [this.planCamera, this.elevationCamera]) {
      camera.left = -halfW; camera.right = halfW;
      camera.top = halfH; camera.bottom = -halfH;
      camera.updateProjectionMatrix();
    }
    this.onCameraChange();
  }

  private setRay(clientX: number, clientY: number) {
    const r = this.dom.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.camera.updateMatrixWorld();
    this.raycaster.setFromCamera(ndc, this.camera);
    // An orthographic ray starts at the camera, far in front of what is drawn: in an elevation it must not
    // catch what the near plane cuts away (the wall across the room), only what can be seen.
    this.raycaster.near = this.inElevation ? this.elevationCamera.near : 0;
  }

  /** Map a pointer position onto the drawing plane. Works with any camera; null if the ray misses the plane. */
  pointerToPlane(clientX: number, clientY: number): PlanPoint | null {
    this.setRay(clientX, clientY);
    const hit = this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -this.planeElevation), new THREE.Vector3());
    if (!hit) return null;
    if (this._mode !== "floorplan" && hit.distanceTo(this.freeCamera.position) > MAX_POINTER_DISTANCE) return null;
    return { x: hit.x, z: hit.z };
  }

  /** The ray from the camera through a pointer position, in world coordinates (a copy). Works with any camera. */
  pointerRay(clientX: number, clientY: number): THREE.Ray {
    this.setRay(clientX, clientY);
    return this.raycaster.ray.clone();
  }

  /** Roughly how many meters one screen pixel covers at a point in the world. */
  metersPerPixelAtWorld(x: number, y: number, z: number): number {
    const height = Math.max(this.dom.clientHeight, 1);
    const flat = this.flatCamera;
    if (flat) return (flat.top - flat.bottom) / flat.zoom / height;
    const distance = this.freeCamera.position.distanceTo(new THREE.Vector3(x, y, z));
    return (2 * distance * Math.tan(THREE.MathUtils.degToRad(this.freeCamera.fov / 2))) / height;
  }

  /** A point in the world, in pixels relative to the viewport's top-left corner. */
  worldToScreen(x: number, y: number, z: number): { x: number; y: number } {
    this.camera.updateMatrixWorld();
    const v = new THREE.Vector3(x, y, z).project(this.camera);
    return { x: ((v.x + 1) / 2) * this.dom.clientWidth, y: ((1 - v.y) / 2) * this.dom.clientHeight };
  }

  /** A point on the drawing plane, in pixels relative to the viewport's top-left corner. */
  planeToScreen(p: PlanPoint): { x: number; y: number } {
    return this.worldToScreen(p.x, this.planeElevation, p.z);
  }

  /** Roughly how many meters one screen pixel covers at a point on the drawing plane. */
  metersPerPixelAt(p: PlanPoint): number {
    const height = Math.max(this.dom.clientHeight, 1);
    const flat = this.flatCamera;
    if (flat) return (flat.top - flat.bottom) / flat.zoom / height;
    const distance = this.freeCamera.position.distanceTo(new THREE.Vector3(p.x, this.planeElevation, p.z));
    return (2 * distance * Math.tan(THREE.MathUtils.degToRad(this.freeCamera.fov / 2))) / height;
  }

  get elevation(): number { return this.planeElevation; }

  /**
   * A picture of the model on its own (no grid, no overlays), as a PNG data URL - the export pane's previews.
   * The camera looks at what is shown from a raised three-quarter view, fitted to it; objects for which `hide` is
   * true (and everything under them) are left out of the picture. The viewport is drawn again right after, so
   * nothing of this shows on screen.
   */
  snapshot(width: number, height: number, hide: (object: THREE.Object3D) => boolean = () => false): string {
    const hidden: THREE.Object3D[] = [];
    this.model.traverse((o) => { if (o.visible && hide(o)) hidden.push(o); });
    for (const o of hidden) o.visible = false;
    const overlay = this.overlay.visible, grid = this.gridGroup.visible;
    this.overlay.visible = this.gridGroup.visible = false;
    try {
      // Fit the camera to what is left to see (only meshes that are visible all the way up count).
      const box = new THREE.Box3();
      this.model.updateMatrixWorld(true);
      this.model.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        for (let p: THREE.Object3D | null = mesh; p; p = p.parent) if (!p.visible) return;
        box.expandByObject(mesh);
      });
      if (box.isEmpty()) box.set(new THREE.Vector3(-1, 0, -1), new THREE.Vector3(1, 1, 1));
      const sphere = box.getBoundingSphere(new THREE.Sphere());
      const camera = new THREE.PerspectiveCamera(35, width / height, 0.05, 5000);
      const direction = new THREE.Vector3(0.75, 0.55, 1).normalize(); // from the south-east, a little above
      const fov = THREE.MathUtils.degToRad(camera.fov);
      const fit = Math.max(sphere.radius, 0.5) / Math.sin(Math.min(fov, 2 * Math.atan(Math.tan(fov / 2) * camera.aspect)) / 2);
      camera.position.copy(sphere.center).addScaledVector(direction, fit * 1.02);
      camera.lookAt(sphere.center);
      camera.updateMatrixWorld();
      const ratio = this.renderer.getPixelRatio();
      this.renderer.setPixelRatio(1);
      this.renderer.setSize(width, height, false);
      this.renderer.render(this.scene, camera);
      const url = this.dom.toDataURL("image/png");
      this.renderer.setPixelRatio(ratio);
      return url;
    } finally {
      for (const o of hidden) o.visible = true;
      this.overlay.visible = overlay;
      this.gridGroup.visible = grid;
      this.resize(); // (back to the viewport's own size; the next frame draws it as before)
      this.renderer.render(this.scene, this.camera);
    }
  }

  /**
   * The nearest model object under the pointer that `accept` allows, if any. If nothing is exactly
   * under it, the closest object within `tolerance` pixels counts, so thin walls can be hit when zoomed out.
   */
  pick(clientX: number, clientY: number, accept: (object: THREE.Object3D) => boolean = () => true, tolerance = 6): THREE.Intersection | null {
    const under = (x: number, y: number) => {
      this.setRay(x, y);
      for (const hit of this.raycaster.intersectObject(this.model, true)) {
        let visible = true;
        for (let o: THREE.Object3D | null = hit.object; o; o = o.parent) if (!o.visible) visible = false;
        // Only surfaces count: lines (a door's swing arc) are drawing marks, and three.js catches them from far off.
        if (visible && (hit.object as THREE.Mesh).isMesh && accept(hit.object)) return hit;
      }
      return null;
    };
    const direct = under(clientX, clientY);
    if (direct) return direct;
    for (let radius = 2; radius <= tolerance; radius += 2) {
      for (let i = 0; i < 8; i++) {
        const angle = (i * Math.PI) / 4;
        const hit = under(clientX + Math.cos(angle) * radius, clientY + Math.sin(angle) * radius);
        if (hit) return hit;
      }
    }
    return null;
  }
}
