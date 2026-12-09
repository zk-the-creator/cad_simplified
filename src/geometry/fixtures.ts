// Fixture geometry: a small, recognizable mesh for every fixture type in FIXTURE_TYPES (document/fixtures.ts) -
// receptacles, switches, a sconce, plumbing outlets - mounted on a face of its wall.
//
// Each type is drawn in FIXTURE-LOCAL coordinates: the origin is the mount point on the wall's face,
// X runs to the right and Y up as you look at the face, and +Z comes out of the wall toward you.
// buildFixture then puts that on the right face of the wall, in WALL-LOCAL coordinates (see geometry/README.md).
// Sizes follow the catalog entry (width x height of the plate or trim, depth = how far it stands out), so the
// data and the mesh agree; the details on top of that use U.S. device sizes.
import * as THREE from "three";
import type { FixtureElement, WallElement } from "../document/types";
import { FIXTURE_TYPES } from "../document/fixtures";
import { faceSign } from "../document/host";
import type { GeometryContext } from "./index";

const IN = 0.0254;

/** The size of a fixture as the catalog gives it. */
export interface FixtureSize { width: number; height: number; depth: number }

/** The handful of appearances fixtures are made of. Made fresh for every fixture: the model builder disposes a mesh's materials when it rebuilds. */
export interface FixturePalette {
  /** White device plastic: cover plates, receptacle faces, toggles. */
  white: THREE.Material;
  /** The device itself, a shade off the plate's white so its outline reads against the plate. */
  device: THREE.Material;
  /** The dark of a slot, a hole or the inside of a box. */
  dark: THREE.Material;
  /** Chrome-plated brass: plumbing trim. */
  chrome: THREE.Material;
  /** Rough brass: a hose bibb's body. */
  brass: THREE.Material;
  /** Galvanized steel: a junction box cover. */
  steel: THREE.Material;
  /** The lit shade of a sconce. */
  shade: THREE.Material;
  red: THREE.Material;
  blue: THREE.Material;
  /** The clear-gray hood of a weatherproof "in-use" cover. */
  cover: THREE.Material;
  /** White PVC / ABS pipe. */
  pipe: THREE.Material;
}

const PALETTE: { [K in keyof FixturePalette]: () => THREE.Material } = {
  white: () => new THREE.MeshStandardMaterial({ name: "Device White", color: "#f4f3ee", roughness: 0.55 }),
  device: () => new THREE.MeshStandardMaterial({ name: "Device Ivory", color: "#e2dfd3", roughness: 0.5 }),
  dark: () => new THREE.MeshStandardMaterial({ name: "Device Dark", color: "#26282b", roughness: 0.8 }),
  chrome: () => new THREE.MeshStandardMaterial({ name: "Chrome", color: "#dfe4e8", roughness: 0.22, metalness: 0.35 }),
  brass: () => new THREE.MeshStandardMaterial({ name: "Brass", color: "#b08a45", roughness: 0.45, metalness: 0.3 }),
  steel: () => new THREE.MeshStandardMaterial({ name: "Galvanized Steel", color: "#a9adb0", roughness: 0.5, metalness: 0.3 }),
  shade: () => new THREE.MeshStandardMaterial({ name: "Sconce Shade", color: "#fff3d6", roughness: 0.6, emissive: "#ffd88a", emissiveIntensity: 0.35, side: THREE.DoubleSide }),
  red: () => new THREE.MeshStandardMaterial({ name: "Hot (Red)", color: "#c8322b", roughness: 0.5 }),
  blue: () => new THREE.MeshStandardMaterial({ name: "Cold (Blue)", color: "#2b62c8", roughness: 0.5 }),
  cover: () => new THREE.MeshStandardMaterial({ name: "In-Use Cover", color: "#c9d1d6", roughness: 0.3, transparent: true, opacity: 0.55 }),
  pipe: () => new THREE.MeshStandardMaterial({ name: "PVC Pipe", color: "#eeeeea", roughness: 0.6 }),
};

/** A palette whose materials are only made when a fixture asks for them. */
function lazyPalette(): FixturePalette {
  const made: Partial<FixturePalette> = {};
  return new Proxy(made, {
    get: (_, key: keyof FixturePalette) => (made[key] ??= PALETTE[key]()),
  }) as FixturePalette;
}

// The metals are only lightly metallic: the viewer has no environment to reflect, and a fully metallic
// surface with nothing to mirror renders black.

// ---------- small mesh helpers (fixture-local: X right, Y up, Z out of the wall) ----------

function named<T extends THREE.Object3D>(object: T, name: string): T {
  object.name = name;
  object.userData.layer = "finish";
  return object;
}

/** A box given by its size and its center. */
function box(name: string, material: THREE.Material, w: number, h: number, d: number, x = 0, y = 0, z = d / 2): THREE.Mesh {
  const mesh = named(new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material), name);
  mesh.position.set(x, y, z);
  return mesh;
}

/** A cylinder whose axis points out of the wall (+Z), its back at z. radiusFront lets it taper. */
function disc(name: string, material: THREE.Material, radius: number, length: number, x = 0, y = 0, z = 0, radiusFront = radius, segments = 24): THREE.Mesh {
  const geometry = new THREE.CylinderGeometry(radiusFront, radius, length, segments);
  geometry.rotateX(Math.PI / 2); // the cylinder's +Y end (radiusTop) now faces +Z
  const mesh = named(new THREE.Mesh(geometry, material), name);
  mesh.position.set(x, y, z + length / 2);
  return mesh;
}

/** A round bar from one point to another. */
function rod(name: string, material: THREE.Material, radius: number, from: [number, number, number], to: [number, number, number], radiusEnd = radius, segments = 16): THREE.Mesh {
  const a = new THREE.Vector3(...from), b = new THREE.Vector3(...to);
  const mesh = named(new THREE.Mesh(new THREE.CylinderGeometry(radiusEnd, radius, a.distanceTo(b), segments), material), name);
  mesh.position.copy(a).add(b).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  return mesh;
}

/** Thickness of a cover plate (it stands this far off the wall). */
const PLATE = 0.22 * IN;
/** How far a mark (a slot, a hole) is drawn in front of the surface it is on, so it does not flicker. */
const SKIN = 0.0006;

/** A cover plate filling the fixture's width x height, with its two mounting screws. */
function coverPlate(size: FixtureSize, m: FixturePalette, screwSpan = size.height * 0.72): THREE.Object3D[] {
  const parts: THREE.Object3D[] = [box("plate", m.white, size.width, size.height, PLATE)];
  if (screwSpan > 0) {
    parts.push(disc("screw-top", m.white, 0.11 * IN, 0.04 * IN, 0, screwSpan / 2, PLATE));
    parts.push(disc("screw-bottom", m.white, 0.11 * IN, 0.04 * IN, 0, -screwSpan / 2, PLATE));
  }
  return parts;
}

/** One 15 A receptacle face: two vertical slots (the neutral one taller) and the ground hole below. */
function receptacleFace(name: string, m: FixturePalette, y: number, z: number, scale = 1): THREE.Object3D[] {
  const s = IN * scale;
  return [
    disc(name, m.device, 0.62 * s, 0.06 * IN, 0, y, z),
    box(name + "-slot-neutral", m.dark, 0.07 * s, 0.36 * s, SKIN, -0.25 * s, y + 0.12 * s, z + 0.06 * IN + SKIN / 2),
    box(name + "-slot-hot", m.dark, 0.07 * s, 0.28 * s, SKIN, 0.25 * s, y + 0.12 * s, z + 0.06 * IN + SKIN / 2),
    disc(name + "-ground", m.dark, 0.09 * s, SKIN, 0, y - 0.28 * s, z + 0.06 * IN, 0.09 * s, 12),
  ];
}

/** A toggle switch: the slotted frame and the lever, tipped up (on) or down. */
function toggle(m: FixturePalette, up: boolean): THREE.Object3D[] {
  const lever = box("toggle", m.device, 0.26 * IN, 0.3 * IN, 0.6 * IN, 0, 0, 0);
  // The lever pivots at the plate: tip it about X, then set it so its back end stays in the frame.
  lever.rotation.x = (up ? -1 : 1) * THREE.MathUtils.degToRad(28);
  lever.position.set(0, (up ? 1 : -1) * 0.1 * IN, PLATE + 0.2 * IN);
  return [box("toggle-frame", m.device, 0.42 * IN, 0.95 * IN, 0.05 * IN, 0, 0, PLATE + 0.025 * IN), lever];
}

/** A round flange against the wall (an escutcheon), chrome. */
const escutcheon = (m: FixturePalette, radius: number, x = 0, y = 0, name = "escutcheon") =>
  disc(name, m.chrome, radius, 0.3 * IN, x, y, 0, radius * 0.82, 32);

/** A quarter-turn valve standing out of the wall at (x, y): stem, body and an oval handle in the given color. */
function smallValve(name: string, m: FixturePalette, handle: THREE.Material, x: number, y: number, z: number, reach: number): THREE.Object3D[] {
  return [
    disc(name + "-body", m.chrome, 0.3 * IN, reach, x, y, z),
    disc(name + "-outlet", m.chrome, 0.26 * IN, 0.35 * IN, x, y, z + reach, 0.22 * IN),
    box(name + "-handle", handle, 0.35 * IN, 1.1 * IN, 0.3 * IN, x, y + 0.75 * IN, z + reach * 0.55),
  ];
}

/** A box let into the wall (washing machine, ice maker): a frame around a dark inside. The wall itself is not cut. */
function recessedBox(size: FixtureSize, m: FixturePalette): THREE.Object3D[] {
  const rim = 0.6 * IN, lip = Math.max(size.depth, 0.25 * IN);
  const w = size.width, h = size.height;
  return [
    box("box-inside", m.dark, w - 2 * rim, h - 2 * rim, SKIN, 0, 0, SKIN / 2),
    box("frame-top", m.white, w, rim, lip, 0, h / 2 - rim / 2),
    box("frame-bottom", m.white, w, rim, lip, 0, -h / 2 + rim / 2),
    box("frame-left", m.white, rim, h - 2 * rim, lip, -w / 2 + rim / 2, 0),
    box("frame-right", m.white, rim, h - 2 * rim, lip, w / 2 - rim / 2, 0),
  ];
}

// ---------- one builder per fixture type ----------

type FixtureBuilder = (size: FixtureSize, m: FixturePalette) => THREE.Object3D[];

const duplexReceptacle: FixtureBuilder = (size, m) => [
  ...coverPlate(size, m, 0),
  ...receptacleFace("receptacle-top", m, 0.75 * IN, PLATE),
  ...receptacleFace("receptacle-bottom", m, -0.75 * IN, PLATE),
  disc("screw-center", m.white, 0.11 * IN, 0.07 * IN, 0, 0, PLATE),
];

const gfciReceptacle: FixtureBuilder = (size, m) => {
  const body = PLATE + 0.08 * IN; // the rectangular device face stands a little proud of the plate
  return [
    ...coverPlate(size, m),
    box("device", m.device, 1.3 * IN, 2.6 * IN, 0.08 * IN, 0, 0, PLATE + 0.04 * IN),
    ...receptacleFace("receptacle-top", m, 0.85 * IN, body - 0.05 * IN, 0.8),
    ...receptacleFace("receptacle-bottom", m, -0.85 * IN, body - 0.05 * IN, 0.8),
    box("button-test", m.dark, 0.42 * IN, 0.2 * IN, 0.05 * IN, 0, 0.16 * IN, body + 0.025 * IN),
    box("button-reset", m.red, 0.42 * IN, 0.2 * IN, 0.05 * IN, 0, -0.16 * IN, body + 0.025 * IN),
    disc("indicator", m.red, 0.04 * IN, 0.02 * IN, 0.5 * IN, 0.02 * IN, body, 0.04 * IN, 8),
  ];
};

/** A 240 V range / dryer receptacle: one large round face with two angled blades, an L-shaped neutral and a round ground (NEMA 14). */
const receptacle240: FixtureBuilder = (size, m) => {
  const r = Math.min(size.width, size.height) * 0.4, z = PLATE + 0.3 * IN;
  const blade = (name: string, x: number, y: number, w: number, h: number) => box(name, m.dark, w, h, SKIN, x, y, z + SKIN / 2);
  return [
    ...coverPlate(size, m, size.height * 0.84),
    disc("receptacle", m.dark, r, 0.3 * IN, 0, 0, PLATE, r * 0.94, 32),
    disc("receptacle-face", m.white, r * 0.8, SKIN, 0, 0, z - SKIN / 2, r * 0.8, 32),
    blade("slot-hot-left", -r * 0.42, 0, 0.09 * IN, r * 0.45),
    blade("slot-hot-right", r * 0.42, 0, 0.09 * IN, r * 0.45),
    blade("slot-neutral", 0, -r * 0.45, r * 0.4, 0.09 * IN),
    blade("slot-neutral-leg", -r * 0.2 + 0.045 * IN, -r * 0.45 + r * 0.1, 0.09 * IN, r * 0.2),
    disc("slot-ground", m.dark, r * 0.13, SKIN, 0, r * 0.48, z, r * 0.13, 12),
  ];
};

const singlePoleSwitch: FixtureBuilder = (size, m) => [...coverPlate(size, m), ...toggle(m, true)];

/** A three-way switch has no ON / OFF position, so it is drawn resting down, with the two traveler marks beside the lever. */
const threeWaySwitch: FixtureBuilder = (size, m) => [
  ...coverPlate(size, m),
  ...toggle(m, false),
  disc("traveler-mark-1", m.dark, 0.05 * IN, SKIN, -0.5 * IN, 0, PLATE, 0.05 * IN, 8),
  disc("traveler-mark-2", m.dark, 0.05 * IN, SKIN, 0.5 * IN, 0, PLATE, 0.05 * IN, 8),
];

/** A dimmer: a wide rocker paddle with the narrow dimming slider beside it. */
const dimmer: FixtureBuilder = (size, m) => {
  const paddle = box("rocker", m.device, 0.95 * IN, 2.5 * IN, 0.14 * IN, -0.14 * IN, 0, PLATE + 0.07 * IN);
  paddle.rotation.x = THREE.MathUtils.degToRad(-3); // resting with its top pressed in
  return [
    ...coverPlate(size, m),
    paddle,
    box("slider-track", m.dark, 0.12 * IN, 2.3 * IN, SKIN, 0.52 * IN, 0, PLATE + SKIN / 2),
    box("slider", m.device, 0.2 * IN, 0.34 * IN, 0.16 * IN, 0.52 * IN, 0.35 * IN, PLATE + 0.08 * IN),
  ];
};

/** A wall sconce: round backplate, an arm reaching out and up, and an open, lit shade around the lamp. */
const wallSconce: FixtureBuilder = (size, m) => {
  const reach = size.depth * 0.55, back = Math.min(size.width, size.height) * 0.32;
  const shadeBottom = size.height * 0.05, shadeTop = size.height / 2, shadeHeight = shadeTop - shadeBottom;
  const shadeGeometry = new THREE.CylinderGeometry(size.width * 0.3, size.width * 0.45, shadeHeight, 24, 1, true);
  const shade = named(new THREE.Mesh(shadeGeometry, m.shade), "shade");
  shade.position.set(0, shadeBottom + shadeHeight / 2, reach);
  const lamp = named(new THREE.Mesh(new THREE.SphereGeometry(size.width * 0.13, 12, 8), m.shade), "lamp");
  lamp.position.set(0, shadeBottom + shadeHeight * 0.45, reach);
  return [
    disc("backplate", m.chrome, back, 0.6 * IN, 0, -size.height * 0.2, 0, back * 0.85, 32),
    rod("arm", m.chrome, 0.3 * IN, [0, -size.height * 0.2, 0.5 * IN], [0, -size.height * 0.2, reach]),
    rod("arm-riser", m.chrome, 0.3 * IN, [0, -size.height * 0.2, reach], [0, shadeBottom, reach]),
    cup(m, size.width * 0.18, shadeBottom, reach),
    shade,
    lamp,
  ];
};

/** The little cup the lamp sits in, under the shade. */
function cup(m: FixturePalette, radius: number, y: number, z: number): THREE.Mesh {
  const mesh = named(new THREE.Mesh(new THREE.CylinderGeometry(radius, radius * 0.6, 0.8 * IN, 16), m.chrome), "socket-cup");
  mesh.position.set(0, y + 0.4 * IN, z);
  return mesh;
}

/** A junction box with a blank cover: a steel square with a screw in each corner. */
const junctionBox: FixtureBuilder = (size, m) => {
  const x = size.width / 2 - 0.45 * IN, y = size.height / 2 - 0.45 * IN;
  return [
    box("cover", m.steel, size.width, size.height, Math.max(size.depth, 0.1 * IN)),
    ...[[-x, y], [x, y], [-x, -y], [x, -y]].map(([sx, sy], i) => disc("screw-" + (i + 1), m.dark, 0.12 * IN, 0.05 * IN, sx, sy, Math.max(size.depth, 0.1 * IN), 0.12 * IN, 8)),
    disc("knockout", m.steel, Math.min(size.width, size.height) * 0.18, 0.03 * IN, 0, 0, Math.max(size.depth, 0.1 * IN)),
  ];
};

const thermostat: FixtureBuilder = (size, m) => [
  box("backplate", m.white, size.width, size.height, 0.2 * IN),
  box("body", m.device, size.width * 0.9, size.height * 0.88, size.depth - 0.2 * IN, 0, 0, 0.2 * IN + (size.depth - 0.2 * IN) / 2),
  box("display", m.dark, size.width * 0.6, size.height * 0.38, SKIN, 0, size.height * 0.14, size.depth + SKIN / 2),
  box("button-up", m.dark, size.width * 0.14, size.height * 0.1, 0.04 * IN, size.width * 0.18, -size.height * 0.24, size.depth + 0.02 * IN),
  box("button-down", m.dark, size.width * 0.14, size.height * 0.1, 0.04 * IN, -size.width * 0.18, -size.height * 0.24, size.depth + 0.02 * IN),
];

/** A data jack: a plate with two square RJ45 ports. */
const dataJack: FixtureBuilder = (size, m) => [
  ...coverPlate(size, m),
  ...[0.5, -0.5].flatMap((y, i) => [
    box("port-" + (i + 1) + "-surround", m.device, 0.75 * IN, 0.75 * IN, 0.12 * IN, 0, y * IN, PLATE + 0.06 * IN),
    box("port-" + (i + 1), m.dark, 0.46 * IN, 0.4 * IN, SKIN, 0, y * IN, PLATE + 0.12 * IN + SKIN / 2),
    box("port-" + (i + 1) + "-latch", m.dark, 0.18 * IN, 0.1 * IN, SKIN, 0, y * IN - 0.24 * IN, PLATE + 0.12 * IN + SKIN / 2),
  ]),
];

/** A coax (cable TV) jack: a plate with one threaded F-connector. */
const coaxJack: FixtureBuilder = (size, m) => [
  ...coverPlate(size, m),
  disc("connector-nut", m.brass, 0.3 * IN, 0.1 * IN, 0, 0, PLATE, 0.3 * IN, 6),
  disc("connector", m.brass, 0.19 * IN, 0.4 * IN, 0, 0, PLATE),
  disc("connector-pin-hole", m.dark, 0.06 * IN, SKIN, 0, 0, PLATE + 0.4 * IN, 0.06 * IN, 8),
];

/** A hose bibb (sillcock): flange, brass body, a spout angled down with hose threads, and the round handle on its stem. */
const hoseBibb: FixtureBuilder = (size, m) => {
  const reach = size.depth * 0.6;
  const wheel = named(new THREE.Mesh(new THREE.TorusGeometry(1.0 * IN, 0.14 * IN, 8, 24), m.red), "handle");
  // The stem leans up and out at 45 degrees; the wheel sits square on its end.
  const stemEnd: [number, number, number] = [0, 1.5 * IN, reach + 1.5 * IN];
  wheel.position.set(...stemEnd);
  wheel.rotation.x = -Math.PI / 4;
  [0, Math.PI / 2].forEach((angle, i) => {
    const spoke = box("handle-spoke-" + (i + 1), m.red, 2.0 * IN, 0.16 * IN, 0.12 * IN, 0, 0, 0);
    spoke.rotation.z = angle;
    wheel.add(spoke);
  });
  return [
    disc("flange", m.brass, Math.min(size.width, size.height) * 0.45, 0.2 * IN, 0, 0, 0),
    disc("body", m.brass, 0.55 * IN, reach, 0, 0, 0.2 * IN),
    rod("spout", m.brass, 0.45 * IN, [0, 0, reach], [0, -1.5 * IN, size.depth]),
    rod("hose-thread", m.brass, 0.53 * IN, [0, -1.5 * IN, size.depth], [0, -1.9 * IN, size.depth + 0.25 * IN]),
    rod("stem", m.brass, 0.2 * IN, [0, 0, reach], stemEnd),
    wheel,
  ];
};

/** A stop valve (angle stop) under a sink or toilet: escutcheon, stub-out, valve body with its oval handle, and the outlet turned up. */
const stopValve: FixtureBuilder = (size, m) => {
  const reach = size.depth * 0.7;
  return [
    escutcheon(m, Math.min(size.width, size.height) / 2),
    disc("stub-out", m.chrome, 0.31 * IN, reach, 0, 0, 0),
    disc("valve-body", m.chrome, 0.45 * IN, 0.9 * IN, 0, 0, reach - 0.45 * IN),
    rod("outlet", m.chrome, 0.25 * IN, [0, 0, reach], [0, 1.1 * IN, reach]),
    rod("compression-nut", m.chrome, 0.34 * IN, [0, 0.75 * IN, reach], [0, 1.1 * IN, reach], 0.34 * IN, 6),
    disc("handle-stem", m.chrome, 0.14 * IN, size.depth - reach - 0.3 * IN, 0, 0, reach + 0.45 * IN),
    box("handle", m.chrome, 1.3 * IN, 0.7 * IN, 0.3 * IN, 0, 0, size.depth - 0.15 * IN),
  ];
};

/** A shower (tub / shower) valve trim: the big round escutcheon with a single lever. */
const showerValve: FixtureBuilder = (size, m) => {
  const r = Math.min(size.width, size.height) / 2;
  return [
    escutcheon(m, r),
    disc("screw-left", m.dark, 0.09 * IN, SKIN, -r * 0.55, 0, 0.3 * IN, 0.09 * IN, 8),
    disc("screw-right", m.dark, 0.09 * IN, SKIN, r * 0.55, 0, 0.3 * IN, 0.09 * IN, 8),
    disc("hub", m.chrome, r * 0.3, size.depth - 0.3 * IN, 0, 0, 0.3 * IN, r * 0.24),
    rod("lever", m.chrome, 0.22 * IN, [0, 0, size.depth - 0.4 * IN], [0, -r * 0.95, size.depth - 0.1 * IN], 0.3 * IN),
  ];
};

/** A shower head: flange, the arm bending down at 45 degrees, the ball joint and the wide head. */
const showerHead: FixtureBuilder = (size, m) => {
  const elbow: [number, number, number] = [0, 0, size.depth * 0.45];
  const joint: [number, number, number] = [0, -size.depth * 0.3, size.depth * 0.75];
  const face: [number, number, number] = [0, -size.depth * 0.55, size.depth];
  const ball = named(new THREE.Mesh(new THREE.SphereGeometry(0.5 * IN, 12, 8), m.chrome), "ball-joint");
  ball.position.set(...joint);
  return [
    escutcheon(m, 1.25 * IN, 0, 0, "flange"),
    rod("arm", m.chrome, 0.3 * IN, [0, 0, 0], elbow),
    rod("arm-drop", m.chrome, 0.3 * IN, elbow, joint),
    ball,
    rod("head", m.chrome, 0.45 * IN, joint, face, Math.min(size.width, size.height) / 2, 24),
    rod("spray-face", m.dark, Math.min(size.width, size.height) / 2 * 0.92, face, [face[0], face[1] - SKIN, face[2] + SKIN], Math.min(size.width, size.height) / 2 * 0.92, 24),
  ];
};

/** A tub spout: a tapered barrel out of the wall with the down-turned mouth and the diverter knob on top. */
const tubSpout: FixtureBuilder = (size, m) => {
  const r = Math.min(size.width, size.height) / 2;
  return [
    disc("spout", m.chrome, r, size.depth, 0, 0, 0, r * 0.8, 24),
    rod("mouth", m.chrome, r * 0.55, [0, -r * 0.3, size.depth - r * 0.9], [0, -r * 1.15, size.depth - r * 0.9]),
    rod("mouth-opening", m.dark, r * 0.42, [0, -r * 1.15, size.depth - r * 0.9], [0, -r * 1.15 - SKIN, size.depth - r * 0.9]),
    rod("diverter-stem", m.chrome, 0.1 * IN, [0, r * 0.6, size.depth - r], [0, r * 1.35, size.depth - r]),
    rod("diverter-knob", m.chrome, 0.3 * IN, [0, r * 1.35, size.depth - r], [0, r * 1.35 + 0.3 * IN, size.depth - r]),
  ];
};

/** A washing-machine outlet box: hot and cold valves and the standpipe drain inside a recessed box. */
const washerBox: FixtureBuilder = (size, m) => [
  ...recessedBox(size, m),
  ...smallValve("valve-hot", m, m.red, -size.width * 0.28, size.height * 0.05, SKIN, 0.9 * IN),
  ...smallValve("valve-cold", m, m.blue, size.width * 0.28, size.height * 0.05, SKIN, 0.9 * IN),
  disc("drain", m.pipe, 1.1 * IN, 0.5 * IN, 0, -size.height * 0.12, SKIN),
  disc("drain-opening", m.dark, 0.9 * IN, SKIN, 0, -size.height * 0.12, 0.5 * IN + SKIN, 0.9 * IN),
];

/** An ice-maker outlet box: one cold valve in a small recessed box. */
const iceMakerBox: FixtureBuilder = (size, m) => [
  ...recessedBox(size, m),
  ...smallValve("valve-cold", m, m.blue, 0, -size.height * 0.08, SKIN, 0.8 * IN),
];

/** A sink drain stub-out: the trap-arm pipe coming out of the wall through its escutcheon, capped until the trap is fitted. */
const drainStubOut: FixtureBuilder = (size, m) => {
  const r = Math.min(size.width, size.height) / 2;
  return [
    escutcheon(m, r),
    disc("pipe", m.pipe, r * 0.5, size.depth - 0.5 * IN, 0, 0, 0),
    disc("cap", m.pipe, r * 0.58, 0.5 * IN, 0, 0, size.depth - 0.5 * IN),
  ];
};

/** A cleanout: the round access cover over a drain line's cleanout plug, held by one center screw. */
const cleanout: FixtureBuilder = (size, m) => {
  const r = Math.min(size.width, size.height) / 2, thick = Math.max(size.depth, 0.2 * IN);
  return [
    disc("cover", m.chrome, r, thick, 0, 0, 0, r * 0.9, 32),
    disc("screw", m.chrome, r * 0.16, 0.08 * IN, 0, 0, thick, r * 0.16, 12),
    box("screw-slot", m.dark, r * 0.26, r * 0.04, SKIN, 0, 0, thick + 0.08 * IN + SKIN / 2),
  ];
};

/**
 * A weatherproof (outdoor) receptacle: a gray gasketed plate with a duplex receptacle under a hinged
 * "in-use" cover that stands out from the wall.
 */
const weatherproofReceptacle: FixtureBuilder = (size, m) => {
  const w = size.width, h = size.height, bubble = Math.max(size.depth - PLATE, 0.5 * IN);
  return [
    box("plate", m.steel, w, h, PLATE),
    ...receptacleFace("receptacle-top", m, 0.75 * IN, PLATE, 0.9),
    ...receptacleFace("receptacle-bottom", m, -0.75 * IN, PLATE, 0.9),
    // the in-use cover: an open-bottomed hood (top, two sides, front), hinged along the top of the plate
    box("cover-hinge", m.steel, w * 0.7, 0.25 * IN, 0.25 * IN, 0, h / 2 - 0.125 * IN, PLATE + 0.125 * IN),
    box("cover-top", m.steel, w * 0.9, 0.08 * IN, bubble, 0, h * 0.42, PLATE + bubble / 2),
    box("cover-side-left", m.steel, 0.08 * IN, h * 0.84, bubble, -w * 0.45, 0, PLATE + bubble / 2),
    box("cover-side-right", m.steel, 0.08 * IN, h * 0.84, bubble, w * 0.45, 0, PLATE + bubble / 2),
    box("cover-front", m.cover, w * 0.9, h * 0.84, 0.06 * IN, 0, 0, PLATE + bubble),
  ];
};

/** An exterior wall light: a backplate, a short arm, and a lantern - a lit glass body under a pitched cap. */
const exteriorLight: FixtureBuilder = (size, m) => {
  const w = size.width, h = size.height, reach = size.depth * 0.55;
  const body = w * 0.62, bodyHeight = h * 0.55, bodyBottom = -h / 2 + h * 0.1;
  const cap = named(new THREE.Mesh(new THREE.ConeGeometry(body * 0.95, h * 0.22, 4), m.dark), "lantern-cap");
  cap.rotation.y = Math.PI / 4; // a four-sided cap, square to the lantern
  cap.position.set(0, bodyBottom + bodyHeight + h * 0.11, reach);
  return [
    box("backplate", m.dark, w * 0.55, h * 0.6, 0.5 * IN, 0, 0),
    rod("arm", m.dark, 0.3 * IN, [0, h * 0.2, 0.5 * IN], [0, h * 0.32, reach]),
    rod("hanger", m.dark, 0.2 * IN, [0, h * 0.32, reach], [0, bodyBottom + bodyHeight + h * 0.2, reach]),
    cap,
    box("lantern-glass", m.shade, body, bodyHeight, body, 0, bodyBottom + bodyHeight / 2, reach),
    box("lantern-base", m.dark, body * 1.08, h * 0.05, body * 1.08, 0, bodyBottom - h * 0.025, reach),
    ...[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sz], i) =>
      box("lantern-post-" + (i + 1), m.dark, 0.15 * IN, bodyHeight, 0.15 * IN, sx * body / 2, bodyBottom + bodyHeight / 2, reach + sz * body / 2)),
  ];
};

/** A type the catalog has but this file does not know yet: a blank plate the size of the fixture. */
const blankPlate: FixtureBuilder = (size, m) => [
  ...coverPlate({ ...size, depth: PLATE }, m),
  ...(size.depth > 2 * PLATE ? [box("body", m.white, size.width * 0.6, size.height * 0.6, size.depth - PLATE, 0, 0, PLATE + (size.depth - PLATE) / 2)] : []),
];

/**
 * The mesh builder for each fixture type, by its key in FIXTURE_TYPES.
 * fixtures.test.ts checks that every key of the catalog has an entry here.
 */
export const FIXTURE_MESHES: Record<string, FixtureBuilder> = {
  "duplex-receptacle": duplexReceptacle,
  "gfci-receptacle": gfciReceptacle,
  "weatherproof-receptacle": weatherproofReceptacle,
  "receptacle-240v": receptacle240,
  "single-pole-switch": singlePoleSwitch,
  "three-way-switch": threeWaySwitch,
  "dimmer-switch": dimmer,
  "wall-sconce": wallSconce,
  "exterior-light": exteriorLight,
  "junction-box": junctionBox,
  "thermostat": thermostat,
  "data-jack": dataJack,
  "coax-jack": coaxJack,
  "hose-bibb": hoseBibb,
  "stop-valve": stopValve,
  "shower-valve": showerValve,
  "shower-head": showerHead,
  "tub-spout": tubSpout,
  "washer-outlet-box": washerBox,
  "ice-maker-box": iceMakerBox,
  "sink-drain-stub": drainStubOut,
  "cleanout": cleanout,
};

/** The parts of one fixture, in fixture-local coordinates (see the top of this file). An unknown type gets a blank plate. */
export function buildFixtureParts(fixtureType: string, size: FixtureSize, palette: FixturePalette = lazyPalette()): THREE.Object3D[] {
  return (FIXTURE_MESHES[fixtureType] ?? blankPlate)(size, palette);
}

/** Size used when a document names a fixture type the catalog does not have (a file from a newer version). */
const UNKNOWN_SIZE: FixtureSize = { width: 2.75 * IN, height: 4.5 * IN, depth: PLATE };

/**
 * Where a fixture sits, in wall-local coordinates: on its face, facing out, turned the way its rotation says.
 * rotationY turns fixture-local +Z onto the face's outward direction (a half turn for the face on the -Z side);
 * rotationZ (radians) is the fixture's own rotation about that outward direction, counterclockwise as seen
 * from in front of the face. Applied as a Y-X-Z Euler... in effect Z first (about the fixture's own axis), then Y.
 */
export function fixturePlacement(fixture: FixtureElement, wall: WallElement): { position: [number, number, number]; rotationY: number; rotationZ: number } {
  const sign = faceSign(wall, fixture.face);
  return {
    position: [fixture.distanceAlongWall, fixture.elevation, sign * wall.thickness / 2],
    rotationY: sign > 0 ? 0 : Math.PI,
    rotationZ: THREE.MathUtils.degToRad(fixture.rotation ?? 0),
  };
}

/** The fixture as a group of named meshes in wall-local coordinates, mounted on its face at (distanceAlongWall, elevation). */
export function buildFixture(fixture: FixtureElement, wall: WallElement, _ctx: GeometryContext): THREE.Object3D {
  const type = FIXTURE_TYPES[fixture.fixtureType];
  const size: FixtureSize = type ? { width: type.width, height: type.height, depth: type.depth } : UNKNOWN_SIZE;
  const group = new THREE.Group();
  group.userData.layer = "finish";
  group.add(...buildFixtureParts(fixture.fixtureType, size));
  const { position, rotationY, rotationZ } = fixturePlacement(fixture, wall);
  group.position.set(...position);
  // The default XYZ order applies Z first, in the fixture's own frame: a turn about its own outward axis, then the turn onto the face.
  group.rotation.set(0, rotationY, rotationZ);
  return group;
}
