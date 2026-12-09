// Surface appearances: what a wall face looks like. Each pattern is drawn once into a small canvas
// (a tile, white on gray, tinted by the material color) and repeated across the face at real size,
// so siding boards, bricks and form-tie holes have believable dimensions.
import * as THREE from "three";
import type { BuildingDocument, GlazingLook, PavementTexture, SlabFinish, SurfacePattern, WallElement, WallFace } from "../document/types";
import { CLADDINGS } from "../document/wallTypes";

/** How much of the face (in meters) one tile of the pattern covers at texture scale 1. */
const TILE_SIZE: Record<SurfacePattern, number> = {
  "smooth": 1, "concrete": 1.2, "block": 0.8, "wood": 0.6, "lap-siding": 0.6, "board-and-batten": 0.6, "brick": 0.6, "stucco": 1,
  "tile": 24 * 0.0254,      // sixteen 6 in tiles
  "beadboard": 16 * 0.0254, // eight 2 in beads
};

const PX = 256; // tile resolution

/** Draw one tile of a pattern as light lines and spots on white; the color comes from the material. */
function drawTile(pattern: SurfacePattern): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = PX;
  const g = canvas.getContext("2d")!;
  g.fillStyle = "#fff";
  g.fillRect(0, 0, PX, PX);
  const noise = (amount: number, size = 2) => {
    for (let i = 0; i < PX * PX / (size * size) / 3; i++) {
      const v = 255 - Math.random() * amount;
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.fillRect(Math.random() * PX, Math.random() * PX, size, size);
    }
  };
  const line = (x1: number, y1: number, x2: number, y2: number, width: number, shade: number) => {
    g.strokeStyle = `rgb(${shade},${shade},${shade})`;
    g.lineWidth = width;
    g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
  };
  switch (pattern) {
    case "smooth": noise(6, 2); break;
    case "stucco": noise(28, 2); noise(18, 4); break;
    case "concrete": {
      noise(22, 3);
      // form-tie holes on a 0.6 m grid (two per 1.2 m tile), and the faint seams between form panels
      for (const x of [0.25, 0.75]) for (const y of [0.25, 0.75]) {
        g.fillStyle = "rgb(150,150,150)";
        g.beginPath(); g.arc(x * PX, y * PX, 3.5, 0, Math.PI * 2); g.fill();
      }
      line(0, PX / 2, PX, PX / 2, 1.5, 215);
      line(PX - 1, 0, PX - 1, PX, 1.5, 215);
      break;
    }
    case "block": { // 0.4 x 0.2 m blocks, running bond
      noise(16, 3);
      for (let row = 0; row < 4; row++) {
        const y = (row * PX) / 4;
        line(0, y, PX, y, 3, 170);
        const offset = row % 2 ? PX / 4 : 0;
        for (let x = offset; x <= PX; x += PX / 2) line(x, y, x, y + PX / 4, 3, 170);
      }
      break;
    }
    case "brick": { // 0.2 x 0.067 m bricks with light mortar joints, running bond
      g.fillStyle = "rgb(205,205,205)"; g.fillRect(0, 0, PX, PX); // the bricks: darker than the mortar
      noise(40, 3);
      const rows = 9, brick = PX / 3;
      for (let row = 0; row < rows; row++) {
        const y = (row * PX) / rows;
        line(0, y, PX, y, 3.5, 255);
        for (let x = row % 2 ? brick / 2 : 0; x <= PX; x += brick) line(x, y, x, y + PX / rows, 3.5, 255);
      }
      break;
    }
    case "lap-siding": { // four 0.15 m boards per tile, each with a shadow line at its lower edge
      noise(8, 2);
      for (let i = 1; i <= 4; i++) {
        const y = (i * PX) / 4;
        line(0, y - 2, PX, y - 2, 4, 150);
        line(0, y - 5, PX, y - 5, 2, 215);
      }
      break;
    }
    // Boards are drawn running across the tile ("horizontal"); "vertical" turns them, so the direction
    // setting always names the way the boards run.
    case "board-and-batten": { // battens every 0.3 m
      noise(8, 2);
      for (let i = 0; i < 2; i++) {
        const y = (i * PX) / 2 + PX / 4;
        g.fillStyle = "rgb(232,232,232)"; g.fillRect(0, y - 6, PX, 12);
        line(0, y + 7, PX, y + 7, 2, 160);
      }
      break;
    }
    case "tile": { // 6 in square tiles (four by four per tile of the pattern) with grout lines
      noise(5, 2);
      for (let i = 0; i <= 4; i++) {
        const at = (i * PX) / 4;
        line(0, at, PX, at, 3, 178);
        line(at, 0, at, PX, 3, 178);
      }
      break;
    }
    case "beadboard": { // narrow boards with a bead (a groove and a highlight) every 2 in
      noise(6, 2);
      for (let i = 0; i < 8; i++) {
        const y = (i * PX) / 8;
        line(0, y, PX, y, 2.5, 165);
        line(0, y + 3, PX, y + 3, 1.5, 222);
      }
      break;
    }
    case "wood": { // boards 0.15 m wide with a little grain
      noise(14, 2);
      for (let i = 0; i < 4; i++) {
        const y = (i * PX) / 4;
        line(0, y, PX, y, 2, 150);
        for (let k = 0; k < 5; k++) { const gy = y + 8 + Math.random() * (PX / 4 - 16); line(0, gy, PX, gy + Math.random() * 6 - 3, 1, 225); }
      }
      break;
    }
  }
  return canvas;
}

const tiles = new Map<SurfacePattern, HTMLCanvasElement>();
const canDraw = typeof document !== "undefined";

/** Where the pattern runs on a face: degrees clockwise as you look at it, 0 = up, 90 = to the right, 180 = down. */
export type TextureAngle = number | "horizontal" | "vertical";

const angleInDegrees = (angle: TextureAngle): number => (angle === "horizontal" ? 90 : angle === "vertical" ? 0 : angle);

/**
 * A material for one surface: the pattern repeated at real size and tinted with the color.
 *
 * `width` and `height` are the size in meters of the surface that the mesh's UVs 0..1 cover. A mesh whose
 * UVs are already in meters (the wall's own faces) passes 1 and 1.
 * `angle` is the way the pattern runs (boards, courses): 90 = across the surface, 0 = up it. The tiles are
 * drawn with their boards running across, so the pattern is turned by (90 - angle) degrees.
 */
export function surfaceMaterial(pattern: SurfacePattern, color: string, width: number, height: number,
  scale = 1, angle: TextureAngle = 90, name = ""): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ color, name, roughness: pattern === "smooth" ? 0.9 : pattern === "tile" ? 0.35 : 0.95 });
  if (!canDraw || pattern === "smooth") return material;
  let tile = tiles.get(pattern);
  if (!tile) { tile = drawTile(pattern); tiles.set(pattern, tile); }
  const texture = new THREE.CanvasTexture(tile);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  const size = TILE_SIZE[pattern] * (scale > 0 ? scale : 1);
  const turn = THREE.MathUtils.degToRad(90 - angleInDegrees(angle));
  const c = Math.cos(turn), s = Math.sin(turn);
  const quarter = Math.abs(s) > 0.5; // nearer a quarter turn than none: the pattern's axes swap
  // What three.js (and the .glb export) can express: a turn, then a stretch. That is exact when the surface
  // is square in UV terms or the turn is a multiple of 90 degrees ...
  texture.rotation = turn;
  texture.repeat.set((quarter ? height : width) / size, (quarter ? width : height) / size);
  const exact = Math.abs(width - height) < 1e-9 || Math.abs(c * s) < 1e-9;
  if (!exact) {
    // ... otherwise the matrix is set by hand: surface point (u * width, v * height), turned, in tiles.
    texture.matrixAutoUpdate = false;
    texture.matrix.set(
      (c * width) / size, (s * height) / size, 0,
      (-s * width) / size, (c * height) / size, 0,
      0, 0, 1);
  }
  material.map = texture;
  return material;
}

/** How each glazing appearance looks: see-through, frosted, tinted or patterned glass. */
const GLASS: Record<GlazingLook, { name: string; color: string; opacity: number; roughness: number }> = {
  clear: { name: "Clear Glass", color: "#cfe6f2", opacity: 0.28, roughness: 0.05 },
  frosted: { name: "Frosted Glass", color: "#eef3f4", opacity: 0.82, roughness: 0.85 },
  tinted: { name: "Tinted Glass", color: "#4f636c", opacity: 0.55, roughness: 0.08 },
  patterned: { name: "Patterned Glass", color: "#dbe9ee", opacity: 0.7, roughness: 0.4 },
};

let glassPattern: HTMLCanvasElement | null = null;
/** Reeded glass: narrow vertical flutes, drawn as soft light and dark stripes. */
function drawGlassPattern(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const g = canvas.getContext("2d")!;
  for (let x = 0; x < 64; x++) {
    const v = Math.round(205 + 50 * Math.sin((x / 16) * Math.PI * 2));
    g.fillStyle = `rgb(${v},${v},${v})`;
    g.fillRect(x, 0, 1, 64);
  }
  return canvas;
}

/**
 * The material for a pane of glass. `width` and `height` (meters) are the size of the pane its UVs 0..1
 * cover; they only matter to patterned glass, whose flutes are 1/2 in wide.
 */
export function glassMaterial(look: GlazingLook, width = 1, height = 1): THREE.MeshStandardMaterial {
  const def = GLASS[look] ?? GLASS.clear;
  const material = new THREE.MeshStandardMaterial({
    name: def.name, color: def.color, roughness: def.roughness, metalness: 0,
    transparent: true, opacity: def.opacity, side: THREE.DoubleSide, depthWrite: false,
  });
  material.userData.glazing = look;
  if (look === "patterned" && canDraw) {
    glassPattern ??= drawGlassPattern();
    const texture = new THREE.CanvasTexture(glassPattern);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.repeat.set(width / (2 * 0.0254), height / (2 * 0.0254)); // four flutes per 2 in tile
    material.map = texture;
  }
  return material;
}

/** What a face shows: its cladding (exterior faces), or else its material's own pattern; and its color. */
export function faceLook(doc: BuildingDocument, face: WallFace): { pattern: SurfacePattern; color: string; name: string } {
  const material = doc.materials.find((m) => m.id === face.materialId);
  const cladding = face.cladding && face.cladding !== "none" ? CLADDINGS[face.cladding] : null;
  if (cladding) return { pattern: cladding.pattern ?? "smooth", color: face.color ?? cladding.color, name: cladding.label };
  return { pattern: material?.pattern ?? "smooth", color: face.color ?? material?.color ?? "#cccccc", name: material?.name ?? "Material" };
}

/** The face of a wall on its left or right side (looking from start to end, seen from above). */
export function faceOnSide(wall: WallElement, side: "left" | "right"): { role: "interior" | "exterior"; face: WallFace } {
  const role = wall.exteriorSide === side ? "exterior" : "interior";
  return { role, face: wall.faces[role] };
}

/** The pattern and color a document material shows, with an optional color override (finish regions, niche backs). */
export function materialLook(doc: BuildingDocument, materialId: string, color: string | null = null): { pattern: SurfacePattern; color: string; name: string } {
  const material = doc.materials.find((m) => m.id === materialId);
  return { pattern: material?.pattern ?? "smooth", color: color ?? material?.color ?? "#cccccc", name: material?.name ?? "Material" };
}


// ---------- concrete finishes: slabs and pavement ----------
// A slab's top finish and a pavement's texture are drawn the same way as the wall patterns (a tile at real size,
// white on gray, tinted by the color), keyed by the finish's name. Sides and undersides stay plain concrete.

/** The finishes and textures a concrete top can have (SlabFinish and PavementTexture). */
export type ConcreteFinish = SlabFinish | PavementTexture;

/** Per finish: the tile's size in meters, how rough the surface is (polished and sealed concrete shine a little). */
const FINISH_TILES: Record<ConcreteFinish, { size: number; roughness: number }> = {
  "steel-troweled": { size: 1.2, roughness: 0.6 },
  "smooth": { size: 1.2, roughness: 0.7 },
  "broom": { size: 0.6, roughness: 0.95 },
  "polished": { size: 1.2, roughness: 0.25 },
  "stained": { size: 2.4, roughness: 0.55 },
  "sealed": { size: 1.2, roughness: 0.45 },
  "exposed-aggregate": { size: 0.4, roughness: 0.95 },
  "stamped-cobble": { size: 0.9, roughness: 0.85 },   // 6 x 6 irregular cobbles, about 6 in across
  "stamped-slate": { size: 1.2, roughness: 0.85 },
  "pavers": { size: 0.8, roughness: 0.9 },            // 4 x 8 in pavers, running bond
};

/** A deterministic random sequence, so a finish's tile is the same every time it is drawn. */
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

/**
 * Stamped cobblestone: irregular rounded stones, as a cobble stamp leaves them. The stones are the cells of a
 * jittered grid's Voronoi diagram (wrapping round the tile, so it repeats without a seam); each is shaded as a
 * low dome - lighter in the middle, darker toward its rim - in its own tone, with a dark joint between stones.
 */
function cobbles(g: CanvasRenderingContext2D, rnd: () => number, n = 6) {
  const cell = PX / n, seeds: { x: number; y: number; tone: number; squash: number; turn: number; radius: number }[] = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++)
    seeds.push({
      x: (i + 0.2 + rnd() * 0.6) * cell, y: (j + 0.2 + rnd() * 0.6) * cell, tone: 185 + rnd() * 60,
      squash: 0.8 + rnd() * 0.4, turn: rnd() * Math.PI, radius: cell * (0.48 + rnd() * 0.12),
    });
  const image = g.createImageData(PX, PX), data = image.data;
  const joint = cell * 0.06, round = cell * 0.22;
  for (let y = 0; y < PX; y++) for (let x = 0; x < PX; x++) {
    // nearest and second-nearest stone (the seeds repeated round the tile)
    let d1 = Infinity, d2 = Infinity, near = seeds[0];
    const ci = Math.floor(x / cell), cj = Math.floor(y / cell);
    for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) {
      const i = ci + di, j = cj + dj, wi = ((i % n) + n) % n, wj = ((j % n) + n) % n;
      const s = seeds[wj * n + wi], sx = s.x + (i - wi) * cell, sy = s.y + (j - wj) * cell;
      // a stone is a little oval, turned its own way: stretch the distance along its own axes
      const dx = x - sx, dy = y - sy, c = Math.cos(s.turn), si = Math.sin(s.turn);
      const d = Math.hypot(dx * c + dy * si, (-dx * si + dy * c) * s.squash);
      if (d < d1) { d2 = d1; d1 = d; near = s; } else if (d < d2) d2 = d;
    }
    // how far inside its stone the pixel is: from the joint with the next stone, and from the stone's own
    // rounded outline (which rounds off the cell's corners, so the stones come out as cobbles, not flagstones)
    const inside = Math.min((d2 - d1) / 2 - joint, near.radius - d1);
    let v: number;
    if (inside < 0) v = 112 + rnd() * 16; // the joint
    else v = near.tone * (0.68 + 0.32 * Math.sqrt(Math.min(1, inside / round))) + (rnd() - 0.5) * 16;
    const k = (y * PX + x) * 4;
    data[k] = data[k + 1] = data[k + 2] = Math.max(0, Math.min(255, Math.round(v)));
    data[k + 3] = 255;
  }
  g.putImageData(image, 0, 0);
}

function drawFinishTile(finish: ConcreteFinish): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = PX;
  const g = canvas.getContext("2d")!;
  const rnd = seeded(finish.length * 7919 + finish.charCodeAt(0));
  g.fillStyle = "#fff";
  g.fillRect(0, 0, PX, PX);
  const speckle = (count: number, amount: number, size: number) => {
    for (let i = 0; i < count; i++) {
      const v = Math.round(255 - rnd() * amount);
      g.fillStyle = "rgb(" + v + "," + v + "," + v + ")";
      g.fillRect(rnd() * PX, rnd() * PX, size, size);
    }
  };
  const shade = (v: number) => "rgb(" + v + "," + v + "," + v + ")";
  switch (finish) {
    case "steel-troweled": case "smooth": case "sealed": speckle(2500, 10, 2); break;
    case "polished": speckle(1800, 25, 1.5); break;
    case "stained": { // soft mottled blotches, as acid stain leaves them
      for (let i = 0; i < 40; i++) {
        const x = rnd() * PX, y = rnd() * PX, r = 20 + rnd() * 50, v = Math.round(200 + rnd() * 45);
        const grad = g.createRadialGradient(x, y, 0, x, y, r);
        grad.addColorStop(0, "rgba(" + v + "," + v + "," + v + ",0.6)");
        grad.addColorStop(1, "rgba(255,255,255,0)");
        g.fillStyle = grad;
        g.fillRect(x - r, y - r, 2 * r, 2 * r);
      }
      speckle(1500, 12, 2);
      break;
    }
    case "broom": { // fine striations across the tile, from the broom's bristles
      speckle(1500, 12, 2);
      for (let y = 0; y < PX; y += 2 + rnd() * 3) {
        g.strokeStyle = shade(Math.round(200 + rnd() * 40));
        g.lineWidth = 0.6 + rnd();
        g.beginPath(); g.moveTo(0, y); g.lineTo(PX, y + rnd() * 2 - 1); g.stroke();
      }
      break;
    }
    case "exposed-aggregate": { // close-packed pebbles
      g.fillStyle = shade(215); g.fillRect(0, 0, PX, PX);
      for (let i = 0; i < 900; i++) {
        const x = rnd() * PX, y = rnd() * PX, r = 2 + rnd() * 4, v = Math.round(150 + rnd() * 105);
        g.fillStyle = shade(v);
        g.beginPath(); g.ellipse(x, y, r, r * (0.6 + rnd() * 0.4), rnd() * Math.PI, 0, Math.PI * 2); g.fill();
      }
      break;
    }
    case "stamped-cobble": cobbles(g, rnd); break;
    case "stamped-slate": { // irregular flagstones: a jittered grid of four-sided stones
      g.fillStyle = shade(160); g.fillRect(0, 0, PX, PX);
      const n = 3, cell = PX / n, jit: number[][] = [];
      for (let i = 0; i <= n; i++) { jit.push([]); for (let j = 0; j <= n; j++) jit[i].push(i % n === 0 || j % n === 0 ? 0 : (rnd() - 0.5) * cell * 0.4); }
      const corner = (i: number, j: number): [number, number] => [i * cell + jit[i][j], j * cell + jit[j][i]];
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        const pts = [corner(i, j), corner(i + 1, j), corner(i + 1, j + 1), corner(i, j + 1)];
        const cx = pts.reduce((s, p) => s + p[0], 0) / 4, cy = pts.reduce((s, p) => s + p[1], 0) / 4;
        g.fillStyle = shade(Math.round(205 + rnd() * 45));
        g.beginPath();
        pts.forEach(([x, y], k) => { const px = cx + (x - cx) * 0.95, py = cy + (y - cy) * 0.95; if (k) g.lineTo(px, py); else g.moveTo(px, py); });
        g.closePath(); g.fill();
      }
      speckle(1500, 25, 2);
      break;
    }
    case "pavers": { // 4 x 8 in pavers in running bond, sand joints
      g.fillStyle = shade(175); g.fillRect(0, 0, PX, PX);
      const rows = 8, w = PX / 4, h = PX / rows;
      for (let r = 0; r < rows; r++) for (let k = -1; k <= 4; k++) {
        const x = k * w + (r % 2 ? w / 2 : 0);
        g.fillStyle = shade(Math.round(210 + rnd() * 40));
        g.fillRect(x + 1.5, r * h + 1.5, w - 3, h - 3);
      }
      break;
    }
  }
  return canvas;
}

const finishTiles = new Map<ConcreteFinish, HTMLCanvasElement>();

/**
 * The material for the top of a slab or a pavement: its finish or texture at real size, tinted by the color.
 * The mesh's UVs must be in meters (the foundation meshes' are). \`angle\` turns the pattern in degrees (broom
 * lines run across the direction the concrete was broomed).
 */
export function concreteFinishMaterial(finish: ConcreteFinish, color: string, angle = 0, name = ""): THREE.MeshStandardMaterial {
  const def = FINISH_TILES[finish] ?? FINISH_TILES.smooth;
  const material = new THREE.MeshStandardMaterial({ color, name, roughness: def.roughness });
  material.userData.finish = finish;
  if (!canDraw) return material;
  let tile = finishTiles.get(finish);
  if (!tile) { tile = drawFinishTile(finish); finishTiles.set(finish, tile); }
  const texture = new THREE.CanvasTexture(tile);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.rotation = THREE.MathUtils.degToRad(angle);
  texture.repeat.set(1 / def.size, 1 / def.size);
  material.map = texture;
  return material;
}
