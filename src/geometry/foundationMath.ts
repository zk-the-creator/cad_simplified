// Plan and solid math for foundations: offsets of a footprint with mitered corners, clipping, and the
// triangle builder every foundation mesh is made with. No document types here - just numbers - so each piece
// can be tested on its own (foundation.test.ts).
//
// Plan points are [x, z] pairs (the ground plane, as in the document). "Inward" offsets are measured from the
// footprint's outline toward its inside; a negative offset lies outside. Corners are MITERED: the offset of a
// corner is where the two offset edges meet, so bands (a footing, a wall) meet on the line that halves the
// corner - at a convex corner and at a concave one (an L-shaped house) alike - with no gap and no overlap.
import * as THREE from "three";
import type { Vec2 } from "./meshKit";

export type { Vec2 };

/** Twice the signed area of a plan polygon in x / z (positive = counterclockwise in the x-z math plane). */
export function signedArea2(points: Vec2[]): number {
  let a = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i], q = points[(i + 1) % points.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a;
}

export const polygonArea = (points: Vec2[]): number => Math.abs(signedArea2(points)) / 2;

/** Unit normal of edge i (from point i to point i + 1) pointing INTO the polygon, whichever way it runs. */
export function inwardNormal(points: Vec2[], i: number): Vec2 {
  const p = points[i], q = points[(i + 1) % points.length];
  const dx = q[0] - p[0], dz = q[1] - p[1], l = Math.hypot(dx, dz) || 1;
  // The left normal of the edge in the x-z plane is (-dz, dx): inside for a counterclockwise polygon.
  const s = signedArea2(points) >= 0 ? 1 : -1;
  return [(-dz / l) * s, (dx / l) * s];
}

/** A miter longer than this many offsets is cut short (only reached by very sharp corners, which the rules refuse). */
const MITER_LIMIT = 6;

/**
 * Corner i of the outline moved inward by d (negative = outward): where the two neighboring edges, each
 * moved by d, meet. It lies on the line halving the corner, for convex and concave corners alike.
 */
export function offsetCorner(points: Vec2[], i: number, d: number): Vec2 {
  const n = points.length;
  const a = inwardNormal(points, (i - 1 + n) % n), b = inwardNormal(points, i);
  const k = 1 + a[0] * b[0] + a[1] * b[1];
  let mx = a[0] + b[0], mz = a[1] + b[1];
  if (k < 2 / (MITER_LIMIT * MITER_LIMIT)) { // a hairpin: fall back to the longest allowed miter
    const l = Math.hypot(mx, mz) || 1;
    mx = (mx / l) * MITER_LIMIT; mz = (mz / l) * MITER_LIMIT;
  } else { mx /= k; mz /= k; }
  return [points[i][0] + mx * d, points[i][1] + mz * d];
}

/** The whole outline moved inward by d (negative = outward), corners mitered. */
export const offsetPolygon = (points: Vec2[], d: number): Vec2[] => points.map((_, i) => offsetCorner(points, i, d));

/** The part of a polygon where f(p) >= 0, for a linear f (a half-plane). Sutherland-Hodgman. */
export function clipHalfPlane(points: Vec2[], f: (p: Vec2) => number): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i], q = points[(i + 1) % points.length];
    const fp = f(p), fq = f(q);
    if (fp >= 0) out.push(p);
    if ((fp >= 0) !== (fq >= 0)) {
      const t = fp / (fp - fq);
      out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
  }
  return dedupe(out);
}

/**
 * A polygon that a clip left degenerate, made clean: Sutherland-Hodgman (clipHalfPlane) on a concave outline
 * (an L) can leave edges that run along the cut line and back again - a zero-width spike, or a zero-width
 * bridge joining two separate pieces. Drawn as a solid, those become zero-area "fins" of side faces that
 * fight with the neighbor's faces. Here every edge is broken at the corners lying on it, edges that run both
 * ways over the same stretch cancel out, and what is left is traced back into loops (one per separate
 * piece), without collinear corners. Keeps the input's winding.
 */
export function cleanPolygon(points: Vec2[], eps = 1e-7): Vec2[][] {
  const pts = dedupe(points, eps);
  if (pts.length < 3) return [];
  const ccw = signedArea2(pts) >= 0;
  const key = (p: Vec2) => Math.round(p[0] / eps) + "," + Math.round(p[1] / eps);
  const byKey = new Map<string, Vec2>();
  for (const p of pts) if (!byKey.has(key(p))) byKey.set(key(p), p);
  const corners = [...byKey.values()];
  // Every edge, broken at the corners that lie on it; opposite runs over the same stretch cancel.
  const net = new Map<string, number>(); // "a>b" -> times it is run (net)
  const run = (a: Vec2, b: Vec2) => {
    const ka = key(a), kb = key(b);
    if (ka === kb) return;
    const back = kb + ">" + ka, fwd = ka + ">" + kb;
    if ((net.get(back) ?? 0) > 0) net.set(back, net.get(back)! - 1);
    else net.set(fwd, (net.get(fwd) ?? 0) + 1);
  };
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz;
    if (l2 < eps * eps) continue;
    const on: { t: number; p: Vec2 }[] = [];
    for (const p of corners) {
      const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / l2;
      if (t <= 1e-9 || t >= 1 - 1e-9) continue;
      const off = Math.abs((p[0] - a[0]) * dz - (p[1] - a[1]) * dx) / Math.sqrt(l2);
      if (off < eps * 10) on.push({ t, p });
    }
    on.sort((p, q) => p.t - q.t);
    let from = a;
    for (const { p } of on) { run(from, p); from = p; }
    run(from, b);
  }
  // What is left, traced into loops. Where two loops touch at a corner, take the turn that keeps the inside
  // on the same hand (leftmost for a counterclockwise polygon), so each piece comes out on its own.
  const out = new Map<string, string[]>();
  for (const [k, n] of net) {
    if (n <= 0) continue;
    const [ka, kb] = k.split(">");
    for (let i = 0; i < n; i++) { if (!out.has(ka)) out.set(ka, []); out.get(ka)!.push(kb); }
  }
  const point = (k: string) => byKey.get(k)!;
  const loops: Vec2[][] = [];
  for (;;) {
    const start = [...out.entries()].find(([, to]) => to.length)?.[0];
    if (start == null) break;
    const loop: string[] = [start];
    let prev = start, at = out.get(start)!.shift()!;
    for (let guard = 0; at !== start && guard < 100000; guard++) {
      loop.push(at);
      const options = out.get(at) ?? [];
      if (!options.length) break;
      let pick = 0;
      if (options.length > 1) {
        const pa = point(prev), pb = point(at), inx = pb[0] - pa[0], inz = pb[1] - pa[1];
        let best = -Infinity;
        options.forEach((k, i) => {
          const q = point(k), ox = q[0] - pb[0], oz = q[1] - pb[1];
          const turn = Math.atan2(inx * oz - inz * ox, inx * ox + inz * oz) * (ccw ? 1 : -1);
          if (turn > best) { best = turn; pick = i; }
        });
      }
      prev = at;
      at = options.splice(pick, 1)[0];
    }
    const ring = removeCollinear(loop.map(point), eps);
    if (ring.length >= 3 && polygonArea(ring) > eps * eps) loops.push(ring);
  }
  return loops;
}

/** Drop corners that lie on the line through their neighbors (straight runs and zero-width spikes). */
export function removeCollinear(points: Vec2[], eps = 1e-7): Vec2[] {
  let ring = dedupe(points, eps);
  for (let changed = true; changed && ring.length >= 3;) {
    changed = false;
    for (let i = 0; i < ring.length && ring.length >= 3; i++) {
      const a = ring[(i - 1 + ring.length) % ring.length], b = ring[i], c = ring[(i + 1) % ring.length];
      const ux = b[0] - a[0], uz = b[1] - a[1], vx = c[0] - b[0], vz = c[1] - b[1];
      const lu = Math.hypot(ux, uz), lv = Math.hypot(vx, vz);
      if (lu < eps || lv < eps || Math.abs(ux * vz - uz * vx) / (lu * lv) < 1e-9 || Math.abs(ux * vz - uz * vx) < eps * Math.max(lu, lv)) {
        ring.splice(i, 1); changed = true; i--;
      }
    }
    ring = dedupe(ring, eps);
  }
  return ring.length >= 3 ? ring : [];
}

/** The part of a polygon where f(p) >= 0 (a linear f), as clean separate pieces (see cleanPolygon). */
export function clipHalfPlaneParts(points: Vec2[], f: (p: Vec2) => number): Vec2[][] {
  return cleanPolygon(clipHalfPlane(points, f));
}

/** The part of a polygon between two levels of a linear function: lo <= g(p) <= hi, as clean pieces. */
export function clipSlab(points: Vec2[], g: (p: Vec2) => number, lo: number, hi: number): Vec2[][] {
  return clipHalfPlaneParts(points, (p) => g(p) - lo).flatMap((piece) => clipHalfPlaneParts(piece, (p) => hi - g(p)));
}

/** Drop repeated points (and a closing point equal to the first). */
export function dedupe(points: Vec2[], eps = 1e-9): Vec2[] {
  const out: Vec2[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (!last || Math.abs(last[0] - p[0]) > eps || Math.abs(last[1] - p[1]) > eps) out.push(p);
  }
  while (out.length > 1 && Math.abs(out[0][0] - out[out.length - 1][0]) <= eps && Math.abs(out[0][1] - out[out.length - 1][1]) <= eps) out.pop();
  return out;
}

/** Is a point inside a simple polygon (even-odd)? */
export function insidePolygon(points: Vec2[], p: Vec2): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i], b = points[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

/** A circle as a polygon (a round pier, a sleeve's hole). */
export const circlePolygon = (center: Vec2, radius: number, segments = 20): Vec2[] =>
  Array.from({ length: segments }, (_, k) => {
    const t = (k / segments) * Math.PI * 2;
    return [center[0] + Math.cos(t) * radius, center[1] + Math.sin(t) * radius] as Vec2;
  });

/** A square (or rectangle) centered on a point, its sides along x and z. */
export const rectPolygon = (center: Vec2, width: number, depth = width): Vec2[] => [
  [center[0] - width / 2, center[1] - depth / 2], [center[0] + width / 2, center[1] - depth / 2],
  [center[0] + width / 2, center[1] + depth / 2], [center[0] - width / 2, center[1] + depth / 2],
];

/** A bar of width w from a to b in plan (a beam, an interior footing), as a rectangle. Empty for a zero-length path. */
export function barPolygon(a: Vec2, b: Vec2, w: number): Vec2[] {
  const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz);
  if (l < 1e-9) return [];
  const nx = (-dz / l) * (w / 2), nz = (dx / l) * (w / 2);
  return [[a[0] + nx, a[1] + nz], [b[0] + nx, b[1] + nz], [b[0] - nx, b[1] - nz], [a[0] - nx, a[1] - nz]];
}

/**
 * A bar of width w along a path from a to b whose ends are cut square - or, at an end that meets another bar
 * (`startJoin` / `endJoin`: the direction the other bar runs away from the shared point), mitered on the line
 * halving the corner, so two bars meeting at a corner (perimeter beams, girders) close it: no notch at the
 * outside, no overlap inside. Returns the plan outline (4 points), empty for a zero-length path.
 */
export function miteredBar(a: Vec2, b: Vec2, w: number, startJoin: Vec2 | null = null, endJoin: Vec2 | null = null): Vec2[] {
  const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz);
  if (l < 1e-9) return [];
  const d: Vec2 = [dx / l, dz / l], n: Vec2 = [-d[1] * (w / 2), d[0] * (w / 2)];
  /** The cut line at an end point p: the bisector of this bar (running `away` from p) and the other bar. */
  const cut = (p: Vec2, away: Vec2, join: Vec2 | null): Vec2 => {
    const perpendicular: Vec2 = [-away[1], away[0]];
    if (!join) return perpendicular;
    const jl = Math.hypot(join[0], join[1]);
    if (jl < 1e-9) return perpendicular;
    const m: Vec2 = [away[0] + join[0] / jl, away[1] + join[1] / jl];
    const ml = Math.hypot(m[0], m[1]);
    // straight on (the bars continue each other) or a hairpin: cut square
    if (ml < 1e-6 || Math.abs(away[0] * m[1] - away[1] * m[0]) / ml < 0.2) return perpendicular;
    return [m[0] / ml, m[1] / ml];
  };
  /** Where the side line (through s, along d) meets the cut line through p. */
  const meet = (s: Vec2, p: Vec2, m: Vec2): Vec2 => {
    const den = d[0] * m[1] - d[1] * m[0];
    const t = ((p[0] - s[0]) * m[1] - (p[1] - s[1]) * m[0]) / den;
    return [s[0] + d[0] * t, s[1] + d[1] * t];
  };
  const mA = cut(a, d, startJoin), mB = cut(b, [-d[0], -d[1]], endJoin);
  const left = (p: Vec2): Vec2 => [p[0] + n[0], p[1] + n[1]], right = (p: Vec2): Vec2 => [p[0] - n[0], p[1] - n[1]];
  return [meet(left(a), a, mA), meet(left(b), b, mB), meet(right(b), b, mB), meet(right(a), a, mA)];
}

// ---------- the triangle builder ----------

type V3 = [number, number, number];

/**
 * Collects triangles for one mesh. Every triangle is wound to face the way it is told (a "hint" direction),
 * so the solids face outward without any bookkeeping; normals are flat, and UVs are in METERS laid on the
 * triangle's own plane (top and bottom: x / z; sides: along the face / y) so a pattern drawn at real size
 * (concrete form ties, block courses, a broom finish) runs evenly over it.
 */
export class Tris {
  readonly positions: number[] = [];

  get count(): number { return this.positions.length / 9; }

  /** One triangle, wound so that its normal points along \`hint\` (if given). */
  tri(a: V3, b: V3, c: V3, hint?: V3): this {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    if (nx * nx + ny * ny + nz * nz < 1e-20) return this; // no area
    if (hint && nx * hint[0] + ny * hint[1] + nz * hint[2] < 0) [b, c] = [c, b];
    this.positions.push(...a, ...b, ...c);
    return this;
  }

  /** A flat polygon (convex or not, given in order), triangulated in its own plane and facing \`hint\`. */
  polygon(points: V3[], hint: V3, holes: V3[][] = []): this {
    if (points.length < 3) return this;
    // Project onto the plane most square to the hint, triangulate there.
    const ax = Math.abs(hint[0]), ay = Math.abs(hint[1]), az = Math.abs(hint[2]);
    const [i, j] = ay >= ax && ay >= az ? [0, 2] : ax >= az ? [2, 1] : [0, 1];
    const flat = (p: V3) => new THREE.Vector2(p[i], p[j]);
    const all = [...points, ...holes.flat()];
    if (points.length === 3 && !holes.length) return this.tri(points[0], points[1], points[2], hint);
    const faces = THREE.ShapeUtils.triangulateShape(points.map(flat), holes.map((h) => h.map(flat)));
    for (const [a, b, c] of faces) this.tri(all[a], all[b], all[c], hint);
    return this;
  }

  /** A quad (four points in order round it), split in two. */
  quad(a: V3, b: V3, c: V3, d: V3, hint: V3): this {
    return this.tri(a, b, c, hint).tri(a, c, d, hint);
  }

  merge(other: Tris): this {
    for (const v of other.positions) this.positions.push(v);
    return this;
  }

  /**
   * The geometry with two material groups: 0 = the triangles facing up (a slab's top, which shows its finish),
   * 1 = the rest (sides and underside).
   */
  buildTopSplit(): THREE.BufferGeometry {
    const p = this.positions, top: number[] = [], rest: number[] = [];
    for (let t = 0; t < p.length; t += 9) {
      const ux = p[t + 3] - p[t], uy = p[t + 4] - p[t + 1], uz = p[t + 5] - p[t + 2];
      const vx = p[t + 6] - p[t], vy = p[t + 7] - p[t + 1], vz = p[t + 8] - p[t + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      (ny > 0.7 * Math.hypot(nx, ny, nz) ? top : rest).push(...p.slice(t, t + 9));
    }
    const g = Tris.geometry([...top, ...rest]);
    g.addGroup(0, top.length / 3, 0);
    g.addGroup(top.length / 3, rest.length / 3, 1);
    return g;
  }

  /** The geometry: flat normals, UVs in meters on each triangle's plane. */
  build(): THREE.BufferGeometry { return Tris.geometry(this.positions); }

  /** One geometry from several piles: material group i is pile i (a pavement section: its top, its sides, its joints). */
  static grouped(piles: Tris[]): THREE.BufferGeometry {
    const g = Tris.geometry(piles.flatMap((t) => t.positions));
    let start = 0;
    piles.forEach((t, i) => { g.addGroup(start, t.count * 3, i); start += t.count * 3; });
    return g;
  }

  /** Each triangle (its 9 numbers) with its unit normal: to sort a solid's faces into piles. */
  forEach(fn: (tri: number[], normal: V3) => void): void {
    const p = this.positions;
    for (let t = 0; t < p.length; t += 9) {
      const ux = p[t + 3] - p[t], uy = p[t + 4] - p[t + 1], uz = p[t + 5] - p[t + 2];
      const vx = p[t + 6] - p[t], vy = p[t + 7] - p[t + 1], vz = p[t + 8] - p[t + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz) || 1;
      fn(p.slice(t, t + 9), [nx / l, ny / l, nz / l]);
    }
  }

  /** Add a triangle given as its 9 numbers (as forEach hands them out). */
  push(tri: number[]): this { for (const v of tri) this.positions.push(v); return this; }

  private static geometry(p: number[]): THREE.BufferGeometry {
    const count = p.length / 3;
    const normals = new Float32Array(p.length), uvs = new Float32Array(count * 2);
    for (let t = 0; t < p.length; t += 9) {
      const ux = p[t + 3] - p[t], uy = p[t + 4] - p[t + 1], uz = p[t + 5] - p[t + 2];
      const vx = p[t + 6] - p[t], vy = p[t + 7] - p[t + 1], vz = p[t + 8] - p[t + 2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l; ny /= l; nz /= l;
      const level = Math.abs(ny) > 0.7; // a top or a bottom (or a gentle slope)
      const h = Math.hypot(nx, nz) || 1, tx = -nz / h, tz = nx / h; // along a side face, horizontally
      for (let k = 0; k < 3; k++) {
        const v = t / 3 + k;
        normals[v * 3] = nx; normals[v * 3 + 1] = ny; normals[v * 3 + 2] = nz;
        const x = p[v * 3], y = p[v * 3 + 1], z = p[v * 3 + 2];
        uvs[v * 2] = level ? x : x * tx + z * tz;
        uvs[v * 2 + 1] = level ? -z : y;
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
    g.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    return g;
  }
}

/** A height over the plan: a constant, or a plane (a sloped pavement). */
export type Level = number | ((p: Vec2) => number);
const at = (level: Level, p: Vec2): number => (typeof level === "number" ? level : level(p));

/**
 * A prism: a plan polygon (with holes) between a bottom and a top level. Sides are vertical. The levels
 * may be planes (linear in x and z), so a sloped pavement section is still a closed solid with flat faces.
 */
export function prism(out: Tris, outline: Vec2[], bottom: Level, top: Level, holes: Vec2[][] = []): Tris {
  outline = dedupe(outline);
  if (outline.length < 3 || polygonArea(outline) < 1e-10) return out;
  const up: V3 = [0, 1, 0], down: V3 = [0, -1, 0];
  const lift = (p: Vec2, level: Level): V3 => [p[0], at(level, p), p[1]];
  out.polygon(outline.map((p) => lift(p, top)), up, holes.map((h) => h.map((p) => lift(p, top))));
  out.polygon(outline.map((p) => lift(p, bottom)), down, holes.map((h) => h.map((p) => lift(p, bottom))));
  const sides = (ring: Vec2[], outward: boolean) => {
    const ccw = signedArea2(ring) >= 0;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      const dx = b[0] - a[0], dz = b[1] - a[1];
      // the right normal (dz, -dx) points out of a counterclockwise ring
      let hint: V3 = ccw ? [dz, 0, -dx] : [-dz, 0, dx];
      if (!outward) hint = [-hint[0], 0, -hint[2]];
      out.quad(lift(a, bottom), lift(b, bottom), lift(b, top), lift(a, top), hint);
    }
  };
  sides(outline, true);
  for (const h of holes) sides(dedupe(h), false);
  return out;
}

/**
 * A cross-section swept along ONE edge of a closed outline, between the mitered corners at its two ends:
 * one edge's share of a band that runs all round (a footing, a thickened edge). \`profile\` is a closed
 * polygon of (d, y) points: d = the distance inward from the outline (negative = outside), y = height.
 * The piece is closed: its two ends are the miter planes, so the pieces of neighboring edges meet
 * face to face on the line halving each corner.
 */
export function sweepEdge(out: Tris, outline: Vec2[], edge: number, profile: Vec2[]): Tris {
  profile = dedupe(profile);
  if (profile.length < 3 || polygonArea(profile) < 1e-12) return out;
  const n = outline.length, i0 = edge, i1 = (edge + 1) % n;
  const ring = (corner: number): V3[] => profile.map(([d, y]) => { const p = offsetCorner(outline, corner, d); return [p[0], y, p[1]]; });
  const a = ring(i0), b = ring(i1);
  const dir: V3 = [outline[i1][0] - outline[i0][0], 0, outline[i1][1] - outline[i0][1]];
  const inward = inwardNormal(outline, edge);
  // Which way each side of the profile faces: the profile's own outward normal, turned into 3D.
  const ccw = signedArea2(profile) >= 0;
  for (let j = 0; j < profile.length; j++) {
    const k = (j + 1) % profile.length;
    const dd = profile[k][0] - profile[j][0], dy = profile[k][1] - profile[j][1];
    const [od, oy] = ccw ? [dy, -dd] : [-dy, dd]; // out of the profile, in (d, y)
    out.quad(a[j], b[j], b[k], a[k], [inward[0] * od, oy, inward[1] * od]);
  }
  out.polygon(a, [-dir[0], 0, -dir[2]]);
  out.polygon(b, dir);
  return out;
}

/** A whole band round the outline: sweepEdge for every edge. */
export function sweepRing(out: Tris, outline: Vec2[], profile: Vec2[]): Tris {
  for (let i = 0; i < outline.length; i++) sweepEdge(out, outline, i, profile);
  return out;
}

/** The part of a profile (d, y) below (keep = "below") or above a height. */
export function clipProfile(profile: Vec2[], y: number, keep: "below" | "above"): Vec2[] {
  return clipHalfPlane(profile, keep === "below" ? (p) => y - p[1] : (p) => p[1] - y);
}

/** A rectangle profile from d0 to d1 (inward), y0 to y1. */
export const rectProfile = (d0: number, d1: number, y0: number, y1: number): Vec2[] => [[d0, y0], [d1, y0], [d1, y1], [d0, y1]];

/** The height ranges a piece from y0 to y1 falls into around grade: below grade, above grade (either may be missing). */
export function splitAtGrade(y0: number, y1: number, grade: number): { y0: number; y1: number; belowGrade: boolean }[] {
  const out: { y0: number; y1: number; belowGrade: boolean }[] = [];
  const lo = Math.min(y0, y1), hi = Math.max(y0, y1);
  if (hi - lo < 1e-9) return out;
  if (lo < grade - 1e-9) out.push({ y0: lo, y1: Math.min(hi, grade), belowGrade: true });
  if (hi > grade + 1e-9) out.push({ y0: Math.max(lo, grade), y1: hi, belowGrade: false });
  return out;
}

/**
 * A round column (a round pier) from y0 to y1, with SMOOTH side normals so it reads round, not faceted. A
 * column split at grade is two of these: the split leaves each piece open there (capBottom / capTop false),
 * so the two pieces meet side to side with the same normals and no faces between them - no seam ring.
 * UVs in meters: round the side (arc length) / up; x / z on the caps.
 */
export function cylinder(center: Vec2, radius: number, y0: number, y1: number, segments = 24, capBottom = true, capTop = true): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], uv: number[] = [];
  const ring = Array.from({ length: segments + 1 }, (_, k) => {
    const t = (k / segments) * Math.PI * 2;
    return { c: Math.cos(t), s: Math.sin(t), u: (k / segments) * Math.PI * 2 * radius };
  });
  const vert = (x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number) => { pos.push(x, y, z); nor.push(nx, ny, nz); uv.push(u, v); };
  for (let k = 0; k < segments; k++) {
    const a = ring[k], b = ring[k + 1];
    const A = (r: typeof a, y: number) => vert(center[0] + r.c * radius, y, center[1] + r.s * radius, r.c, 0, r.s, r.u, y);
    // outward: (a, y0) -> (b, y1) -> (b, y0) winds counterclockwise seen from outside (angle grows from +x toward +z)
    A(a, y0); A(b, y1); A(b, y0);
    A(a, y0); A(a, y1); A(b, y1);
    const cap = (y: number, up: boolean) => {
      const C = (r: typeof a | null) => vert(center[0] + (r ? r.c * radius : 0), y, center[1] + (r ? r.s * radius : 0), 0, up ? 1 : -1, 0, center[0] + (r ? r.c * radius : 0), -(center[1] + (r ? r.s * radius : 0)));
      if (up) { C(null); C(b); C(a); } else { C(null); C(a); C(b); }
    };
    if (capTop) cap(y1, true);
    if (capBottom) cap(y0, false);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

// ---------- a foundation wall along one edge, with holes ----------

/** A rectangular cut through a foundation wall: u along the edge from its start corner (outside face), y up. */
export interface WallHole { u0: number; u1: number; y0: number; y1: number }

/**
 * One edge's foundation wall between heights y0 and y1: the band from d0 (its outer face, usually 0 = the
 * outline) to d1 (its inner face) along the edge, mitered at both corners, with rectangular holes cut right
 * through it (an access, a window, a vent) - the faces are cut round each hole and the hole's sides (jambs,
 * sill, head) are lined, like a framed wall's opening. A hole that runs past y0 or y1 (a piece of wall split
 * at grade) opens the bottom or top of the piece there. Holes are expected clear of the corners (the rules
 * keep an access a wall's thickness away from them).
 */
export function wallPiece(out: Tris, outline: Vec2[], edge: number, d0: number, d1: number, y0: number, y1: number, holes: WallHole[] = []): Tris {
  if (y1 - y0 < 1e-9 || d1 - d0 < 1e-9) return out;
  const n = outline.length, c0 = outline[edge], c1 = outline[(edge + 1) % n];
  const len = Math.hypot(c1[0] - c0[0], c1[1] - c0[1]) || 1;
  const dir: Vec2 = [(c1[0] - c0[0]) / len, (c1[1] - c0[1]) / len], inward = inwardNormal(outline, edge);
  const P = (u: number, d: number, y: number): V3 => [c0[0] + dir[0] * u + inward[0] * d, y, c0[1] + dir[1] * u + inward[1] * d];
  const along = (p: Vec2) => (p[0] - c0[0]) * dir[0] + (p[1] - c0[1]) * dir[1];
  // Where each face starts and ends along the edge (the miters): the outer face is longer at a convex corner.
  const uA0 = along(offsetCorner(outline, edge, d0)), uB0 = along(offsetCorner(outline, (edge + 1) % n, d0));
  const uA1 = along(offsetCorner(outline, edge, d1)), uB1 = along(offsetCorner(outline, (edge + 1) % n, d1));
  const cut = holes.map((h) => ({ u0: Math.min(h.u0, h.u1), u1: Math.max(h.u0, h.u1), y0: Math.min(h.y0, h.y1), y1: Math.max(h.y0, h.y1) }))
    .filter((h) => h.u1 - h.u0 > 1e-9 && h.y1 > y0 + 1e-9 && h.y0 < y1 - 1e-9);
  const hintIn: V3 = [inward[0], 0, inward[1]], hintOut: V3 = [-inward[0], 0, -inward[1]];
  const dir3: V3 = [dir[0], 0, dir[1]], back3: V3 = [-dir[0], 0, -dir[1]];

  // The two faces: each cut into rectangles round the holes (vertical strips between the holes' sides).
  const face = (ua: number, ub: number, d: number, hint: V3) => {
    const xs = [ua, ub];
    for (const h of cut) for (const x of [h.u0, h.u1]) if (x > ua && x < ub) xs.push(x);
    xs.sort((p, q) => p - q);
    for (let i = 0; i + 1 < xs.length; i++) {
      const xa = xs[i], xb = xs[i + 1];
      if (xb - xa < 1e-9) continue;
      const mid = (xa + xb) / 2;
      let y = y0;
      for (const h of cut.filter((h) => h.u0 < mid && mid < h.u1).sort((p, q) => p.y0 - q.y0)) {
        const bottom = Math.max(y0, h.y0);
        if (bottom - y > 1e-9) out.quad(P(xa, d, y), P(xb, d, y), P(xb, d, bottom), P(xa, d, bottom), hint);
        y = Math.max(y, Math.min(y1, h.y1));
      }
      if (y1 - y > 1e-9) out.quad(P(xa, d, y), P(xb, d, y), P(xb, d, y1), P(xa, d, y1), hint);
    }
  };
  face(uA0, uB0, d0, hintOut);
  face(uA1, uB1, d1, hintIn);

  // The lining of each hole: its two sides, and its sill and head where they fall inside this piece.
  for (const h of cut) {
    const b = Math.max(y0, h.y0), t = Math.min(y1, h.y1);
    out.quad(P(h.u0, d0, b), P(h.u0, d1, b), P(h.u0, d1, t), P(h.u0, d0, t), dir3);
    out.quad(P(h.u1, d0, b), P(h.u1, d1, b), P(h.u1, d1, t), P(h.u1, d0, t), back3);
    if (h.y0 >= y0 - 1e-9 && h.y0 > y0 + 1e-9) out.quad(P(h.u0, d0, h.y0), P(h.u1, d0, h.y0), P(h.u1, d1, h.y0), P(h.u0, d1, h.y0), [0, 1, 0]);
    if (h.y1 <= y1 + 1e-9 && h.y1 < y1 - 1e-9) out.quad(P(h.u0, d0, h.y1), P(h.u1, d0, h.y1), P(h.u1, d1, h.y1), P(h.u0, d1, h.y1), [0, -1, 0]);
  }

  // Top and bottom: the mitered plan outline of the piece, minus the holes that run out through it.
  const cap = (y: number, open: (h: WallHole) => boolean, hint: V3) => {
    const quad: Vec2[] = [[uA0, d0], [uB0, d0], [uB1, d1], [uA1, d1]];
    const gaps = cut.filter(open).sort((p, q) => p.u0 - q.u0);
    let from = -Infinity;
    for (const g of [...gaps, { u0: Infinity, u1: Infinity }]) {
      let piece = quad;
      if (from > -Infinity) piece = clipHalfPlane(piece, (p) => p[0] - from);
      if (g.u0 < Infinity) piece = clipHalfPlane(piece, (p) => g.u0 - p[0]);
      if (piece.length >= 3 && polygonArea(piece) > 1e-12) out.polygon(piece.map(([u, d]) => P(u, d, y)), hint);
      from = g.u1;
    }
  };
  cap(y1, (h) => h.y0 < y1 - 1e-9 && h.y1 >= y1 - 1e-9, [0, 1, 0]);
  cap(y0, (h) => h.y1 > y0 + 1e-9 && h.y0 <= y0 + 1e-9, [0, -1, 0]);

  // The ends: the miter planes.
  out.quad(P(uA0, d0, y0), P(uA1, d1, y0), P(uA1, d1, y1), P(uA0, d0, y1), back3);
  out.quad(P(uB0, d0, y0), P(uB1, d1, y0), P(uB1, d1, y1), P(uB0, d0, y1), dir3);
  return out;
}

// ---------- checks (used by the tests, and handy when debugging a solid) ----------

/** Signed volume of a triangle soup (positive when the triangles face outward). */
export function solidVolume(g: THREE.BufferGeometry): number {
  const p = g.getAttribute("position");
  let v = 0;
  for (let i = 0; i + 2 < p.count; i += 3) {
    const ax = p.getX(i), ay = p.getY(i), az = p.getZ(i), bx = p.getX(i + 1), by = p.getY(i + 1), bz = p.getZ(i + 1), cx = p.getX(i + 2), cy = p.getY(i + 2), cz = p.getZ(i + 2);
    v += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
  }
  return v;
}

/** The length of the sum of the area-weighted normals: zero for a closed surface (T-junctions or not). */
export function openness(g: THREE.BufferGeometry): number {
  const p = g.getAttribute("position");
  let sx = 0, sy = 0, sz = 0;
  for (let i = 0; i + 2 < p.count; i += 3) {
    const ux = p.getX(i + 1) - p.getX(i), uy = p.getY(i + 1) - p.getY(i), uz = p.getZ(i + 1) - p.getZ(i);
    const vx = p.getX(i + 2) - p.getX(i), vy = p.getY(i + 2) - p.getY(i), vz = p.getZ(i + 2) - p.getZ(i);
    sx += (uy * vz - uz * vy) / 2; sy += (uz * vx - ux * vz) / 2; sz += (ux * vy - uy * vx) / 2;
  }
  return Math.hypot(sx, sy, sz);
}
