// Small helpers for building meshes by hand: a geometry collector that merges many simple solids into one
// BufferGeometry (so a window frame or a door leaf is one mesh, not twenty), and a sweep that pushes a
// cross-section along a path on a wall face (casing, corner beads, outline frames).
import * as THREE from "three";

export type Vec2 = [number, number];

/** For each axis a box face is square to, the two other axes in right-handed order. */
const BOX_AXES: [number, number, number][] = [[0, 1, 2], [1, 2, 0], [2, 0, 1]];

/** Collects triangles (with normals and UVs) from several simple solids and turns them into one geometry. */
export class Solid {
  private positions: number[] = [];
  private normals: number[] = [];
  private uvs: number[] = [];

  get empty(): boolean { return this.positions.length === 0; }

  /** Add any three.js geometry, optionally moved by a matrix. The geometry is consumed (disposed). */
  add(geometry: THREE.BufferGeometry, matrix?: THREE.Matrix4): this {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    if (matrix) g.applyMatrix4(matrix);
    if (!g.getAttribute("normal")) g.computeVertexNormals();
    const p = g.getAttribute("position"), n = g.getAttribute("normal"), uv = g.getAttribute("uv");
    // Read straight from the arrays: handles and locksets are made of rods and balls, many vertices each, on every rebuild.
    const plain = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined, size: number) =>
      a && !(a as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute && a.itemSize === size && !a.normalized ? a.array : null;
    const pa = plain(p, 3), na = plain(n, 3), ua = plain(uv, 2);
    if (pa && na) {
      for (let i = 0, end = p.count * 3; i < end; i++) { this.positions.push(pa[i]); this.normals.push(na[i]); }
      for (let i = 0, end = p.count * 2; i < end; i++) this.uvs.push(ua ? ua[i] : 0);
    } else {
      for (let i = 0; i < p.count; i++) {
        this.positions.push(p.getX(i), p.getY(i), p.getZ(i));
        this.normals.push(n.getX(i), n.getY(i), n.getZ(i));
        this.uvs.push(uv ? uv.getX(i) : 0, uv ? uv.getY(i) : 0);
      }
    }
    if (g !== geometry) g.dispose();
    geometry.dispose();
    return this;
  }

  /** An axis-aligned box given by two opposite corners (in any order). Boxes with no volume are skipped. */
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, matrix?: THREE.Matrix4): this {
    const sx = Math.abs(x1 - x0), sy = Math.abs(y1 - y0), sz = Math.abs(z1 - z0);
    if (sx < 1e-6 || sy < 1e-6 || sz < 1e-6) return this;
    if (matrix) {
      const m = new THREE.Matrix4().makeTranslation((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
      return this.add(new THREE.BoxGeometry(sx, sy, sz), matrix.clone().multiply(m));
    }
    // Written out directly: boxes are most of what windows and doors are made of, and the model is rebuilt on every edit.
    const lo = [Math.min(x0, x1), Math.min(y0, y1), Math.min(z0, z1)], hi = [Math.max(x0, x1), Math.max(y0, y1), Math.max(z0, z1)];
    for (const [axis, u, v] of BOX_AXES) {
      for (const sign of [1, -1]) {
        const corner = (a: number, b: number): [number, number, number] => {
          const p: [number, number, number] = [0, 0, 0];
          p[axis] = sign > 0 ? hi[axis] : lo[axis];
          p[u] = a ? hi[u] : lo[u];
          p[v] = b ? hi[v] : lo[v];
          return p;
        };
        // (u, v, axis) is right-handed, so counterclockwise in (u, v) faces +axis; the other side is wound the other way.
        const quad = sign > 0 ? [[0, 0], [1, 0], [1, 1], [0, 1]] : [[0, 0], [0, 1], [1, 1], [1, 0]];
        for (const k of [0, 1, 2, 0, 2, 3]) {
          const [a, b] = quad[k];
          this.positions.push(...corner(a, b));
          this.normals.push(axis === 0 ? sign : 0, axis === 1 ? sign : 0, axis === 2 ? sign : 0);
          this.uvs.push(sign > 0 ? a : 1 - a, b);
        }
      }
    }
    return this;
  }

  /**
   * A slab whose front is the region between two heights over x0..x1 - `low(x)` below and `high(x)` above -
   * pushed from z0 to z1: a box with a shaped top and / or bottom edge. It is how anything built under an
   * arched head follows the curve: a sash or a leaf cut to it, the curved rail above it.
   * `bends` are the X positions where either edge bends (those outside x0..x1 are ignored); between them
   * the edges are straight. Where `high` is not above `low` there is nothing. The solid is closed.
   */
  between(x0: number, x1: number, low: (x: number) => number, high: (x: number) => number, bends: number[], z0: number, z1: number): this {
    const xa = Math.min(x0, x1), xb = Math.max(x0, x1), za = Math.min(z0, z1), zb = Math.max(z0, z1);
    if (xb - xa < 1e-6 || zb - za < 1e-6) return this;
    const xs = [xa, ...bends.filter((x) => x > xa + 1e-6 && x < xb - 1e-6).sort((p, q) => p - q), xb];
    const lows = xs.map(low), highs = xs.map((x, i) => Math.max(lows[i], high(x)));
    const quad = (points: [number, number, number][], normal: [number, number, number]) => {
      for (const k of [0, 1, 2, 0, 2, 3]) {
        this.positions.push(...points[k]);
        this.normals.push(...normal);
        this.uvs.push(k === 1 || k === 2 ? 1 : 0, k >= 2 ? 1 : 0);
      }
    };
    for (let i = 0; i + 1 < xs.length; i++) {
      const a = xs[i], b = xs[i + 1], la = lows[i], lb = lows[i + 1], ha = highs[i], hb = highs[i + 1];
      if (ha - la < 1e-7 && hb - lb < 1e-7) continue;
      quad([[a, la, zb], [b, lb, zb], [b, hb, zb], [a, ha, zb]], [0, 0, 1]);
      quad([[b, lb, za], [a, la, za], [a, ha, za], [b, hb, za]], [0, 0, -1]);
      const top = Math.hypot(b - a, hb - ha), bottom = Math.hypot(b - a, lb - la);
      quad([[a, ha, zb], [b, hb, zb], [b, hb, za], [a, ha, za]], [-(hb - ha) / top, (b - a) / top, 0]);
      quad([[a, la, za], [b, lb, za], [b, lb, zb], [a, la, zb]], [(lb - la) / bottom, -(b - a) / bottom, 0]);
    }
    const last = xs.length - 1;
    if (highs[0] - lows[0] > 1e-7) quad([[xa, lows[0], za], [xa, lows[0], zb], [xa, highs[0], zb], [xa, highs[0], za]], [-1, 0, 0]);
    if (highs[last] - lows[last] > 1e-7) quad([[xb, lows[last], zb], [xb, lows[last], za], [xb, highs[last], za], [xb, highs[last], zb]], [1, 0, 0]);
    return this;
  }

  /**
   * A bar of rectangular section from one point to another (a grille bar on the diagonal, a lever).
   * `width` is measured in the X/Y plane across the bar, `depth` along Z.
   */
  bar(from: Vec2, to: Vec2, width: number, z0: number, z1: number): this {
    const dx = to[0] - from[0], dy = to[1] - from[1], length = Math.hypot(dx, dy);
    if (length < 1e-6) return this;
    const m = new THREE.Matrix4().makeRotationZ(Math.atan2(dy, dx));
    m.setPosition((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (z0 + z1) / 2);
    return this.add(new THREE.BoxGeometry(length, width, Math.abs(z1 - z0)), m);
  }

  /** A cylinder from one point to another. */
  rod(from: THREE.Vector3, to: THREE.Vector3, radius: number, segments = 12): this {
    const axis = new THREE.Vector3().subVectors(to, from), length = axis.length();
    if (length < 1e-6) return this;
    const m = new THREE.Matrix4().makeRotationFromQuaternion(
      new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis.normalize()));
    m.setPosition(new THREE.Vector3().addVectors(from, to).multiplyScalar(0.5));
    return this.add(new THREE.CylinderGeometry(radius, radius, length, segments), m);
  }

  /** A ball (a door knob). */
  ball(center: THREE.Vector3, radius: number, squash = 1): this {
    const m = new THREE.Matrix4().makeScale(1, 1, squash);
    m.setPosition(center);
    return this.add(new THREE.SphereGeometry(radius, 14, 10), m);
  }

  /** Move everything collected so far. */
  transform(matrix: THREE.Matrix4): this {
    const g = this.build();
    g.applyMatrix4(matrix);
    this.positions = Array.from(g.getAttribute("position").array);
    this.normals = Array.from(g.getAttribute("normal").array);
    g.dispose();
    return this;
  }

  /** Everything from another collector. */
  merge(other: Solid): this {
    this.positions.push(...other.positions);
    this.normals.push(...other.normals);
    this.uvs.push(...other.uvs);
    return this;
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.positions, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.normals, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uvs, 2));
    return g;
  }
}

/**
 * Give a geometry UVs in METERS, laid flat on whichever way each triangle faces (front and back: x / y;
 * sides: z / y; top and bottom: x / z) - so a pattern drawn at real size (wood grain on a door leaf) runs
 * evenly over a mesh made of many boxes. Needs normals.
 */
export function planarUVs(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const p = geometry.getAttribute("position"), n = geometry.getAttribute("normal");
  if (!p || !n) return geometry;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    if (az >= ax && az >= ay) { uv[2 * i] = p.getX(i); uv[2 * i + 1] = p.getY(i); }
    else if (ax >= ay) { uv[2 * i] = p.getZ(i); uv[2 * i + 1] = p.getY(i); }
    else { uv[2 * i] = p.getX(i); uv[2 * i + 1] = p.getZ(i); }
  }
  geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  return geometry;
}

/** A named mesh on the finish layer. */
export function part(name: string, geometry: THREE.BufferGeometry | Solid, material: THREE.Material): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry instanceof Solid ? geometry.build() : geometry, material);
  mesh.name = name;
  mesh.userData.layer = "finish";
  return mesh;
}

/** Signed volume of a triangle soup: positive when the triangles face outward. */
function signedVolume(p: number[]): number {
  let v = 0;
  for (let i = 0; i < p.length; i += 9) {
    v += p[i] * (p[i + 4] * p[i + 8] - p[i + 5] * p[i + 7])
      - p[i + 1] * (p[i + 3] * p[i + 8] - p[i + 5] * p[i + 6])
      + p[i + 2] * (p[i + 3] * p[i + 7] - p[i + 4] * p[i + 6]);
  }
  return v / 6;
}

/**
 * Push a cross-section along a path that lies on a flat face, with mitered corners where the path turns.
 *  - `path`: points on the face (x, y).
 *  - `profile`: the cross-section as a closed polygon of (out, across) points: "out" is the distance out of
 *    the face, "across" the distance to the LEFT of the path's direction, in the plane of the face.
 *  - `place(x, y, out)`: turns a face point and a distance out of the face into a 3D point.
 * An open path gets flat end caps (or, with `miterEnds`, 45-degree cut ends that turn toward the left);
 * a closed one joins up. The triangles always face outward, whichever way `place` is handed.
 */
export function sweepOnFace(path: Vec2[], profile: Vec2[], place: (x: number, y: number, out: number) => THREE.Vector3,
  closed = false): THREE.BufferGeometry {
  const n = path.length;
  const positions: number[] = [];
  const uvs: number[] = [];
  if (n < 2 || profile.length < 3) return new THREE.BufferGeometry();
  const leftOf = (a: Vec2, b: Vec2): Vec2 => {
    const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
    return [-dy / l, dx / l];
  };
  // At each path point, the direction in which "across" is measured: the segment's left normal, or at a
  // corner the miter direction (longer, so the section keeps its width on both sides of the turn).
  const across: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const prev = closed ? path[(i - 1 + n) % n] : path[i - 1];
    const next = closed ? path[(i + 1) % n] : path[i + 1];
    const a = prev ? leftOf(prev, path[i]) : null, b = next ? leftOf(path[i], next) : null;
    if (a && b) {
      const k = 1 + a[0] * b[0] + a[1] * b[1];
      across.push(k < 0.05 ? b : [(a[0] + b[0]) / k, (a[1] + b[1]) / k]); // a hairpin: no miter
    } else across.push((a ?? b)!);
  }
  const ring = (i: number): THREE.Vector3[] =>
    profile.map(([out, side]) => place(path[i][0] + across[i][0] * side, path[i][1] + across[i][1] * side, out));
  const rings = path.map((_, i) => ring(i));
  const tri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, ua: Vec2, ub: Vec2, uc: Vec2) => {
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    uvs.push(...ua, ...ub, ...uc);
  };
  // UVs: u runs along the path in meters, v around the section in meters (for wood grain along the piece).
  const girth = [0];
  for (let j = 0; j < profile.length; j++) {
    const q = profile[(j + 1) % profile.length];
    girth.push(girth[j] + Math.hypot(q[0] - profile[j][0], q[1] - profile[j][1]));
  }
  let along = 0;
  const segments = closed ? n : n - 1;
  for (let i = 0; i < segments; i++) {
    const i2 = (i + 1) % n;
    const step = Math.hypot(path[i2][0] - path[i][0], path[i2][1] - path[i][1]);
    for (let j = 0; j < profile.length; j++) {
      const j2 = (j + 1) % profile.length;
      const a = rings[i][j], b = rings[i2][j], c = rings[i2][j2], d = rings[i][j2];
      const ua: Vec2 = [along, girth[j]], ub: Vec2 = [along + step, girth[j]], uc: Vec2 = [along + step, girth[j + 1]], ud: Vec2 = [along, girth[j + 1]];
      tri(a, b, c, ua, ub, uc);
      tri(a, c, d, ua, uc, ud);
    }
    along += step;
  }
  if (!closed) {
    const faces = THREE.ShapeUtils.triangulateShape(profile.map(([x, y]) => new THREE.Vector2(x, y)), []);
    for (const [a, b, c] of faces) {
      tri(rings[0][a], rings[0][c], rings[0][b], profile[a], profile[c], profile[b]);
      tri(rings[n - 1][a], rings[n - 1][b], rings[n - 1][c], profile[a], profile[b], profile[c]);
    }
  }
  if (signedVolume(positions) < 0) {
    for (let i = 0; i < positions.length; i += 9) for (let k = 0; k < 3; k++) {
      const t = positions[i + 3 + k]; positions[i + 3 + k] = positions[i + 6 + k]; positions[i + 6 + k] = t;
    }
    for (let i = 0; i < uvs.length; i += 6) for (let k = 0; k < 2; k++) {
      const t = uvs[i + 2 + k]; uvs[i + 2 + k] = uvs[i + 4 + k]; uvs[i + 4 + k] = t;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  g.computeVertexNormals();
  return g;
}

/** A rectangular cross-section for sweepOnFace: `width` across (from the path toward the left), `thickness` out of the face. */
export const rectProfile = (width: number, thickness: number, offset = 0, sink = 0): Vec2[] =>
  [[-sink, offset], [thickness, offset], [thickness, offset + width], [-sink, offset + width]];
