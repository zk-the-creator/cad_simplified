// The section preview of a foundation's Property pane: the geometry's 2D cut across one footprint edge
// (src/geometry/foundationSection.ts) drawn as an SVG, pure (a string, so it can be tested without a page).
// Left = outside, right = inside; up = elevation. The ground is shaded, the concrete drawn in its pattern, the wall
// above in its layers; grade, the story's floor and the foundation's top are lines across; each part and each line
// is named in a column on the right with a leader to it (so no name sits on the drawing); a dimension's value goes
// beside its line where it is clear of every shape, leader and other text (else it is left to the rows under the
// drawing); the support offset (a wall hanging over its support) is marked in red.
import type { FoundationSection, SectionKind } from "../geometry/foundationSection";

export interface PreviewFormat {
  /** A length in the display units (elevations, depths). */
  len: (meters: number) => string;
  /** A small size (an offset of an inch or two). */
  small: (meters: number) => string;
  /** A dimension's value on the drawing, where room is short (default: len). */
  short?: (meters: number) => string;
}

/** What the section data does not carry: a pavement's thickness, slope and fall, written under its name. */
export interface PreviewExtras {
  pavement?: { thickness: number; slope: number; fall: number };
}

/** The fill of each kind of material; some carry a pattern (defined once per drawing). */
const FILLS: Record<SectionKind, { fill: string; pattern?: string; stroke?: string }> = {
  earth: { fill: "#e8dcc4", pattern: "earth" },
  gravel: { fill: "#dedad2", pattern: "gravel" },
  concrete: { fill: "#c9cdd2", pattern: "concrete" },
  cmu: { fill: "#bfc4ca", pattern: "cmu" },
  membrane: { fill: "#263238", stroke: "#263238" },
  wood: { fill: "#dcb985" },
  "wall-core": { fill: "#ecd9b0" },
  "wall-layer": { fill: "#f5f3ef" },
};

const W = 240;          // drawing width in the viewBox (the pane shows it at about this many pixels)
const LABELS = 82;      // the column of names on the right
const PAD = { left: 4, top: 8, right: 14, bottom: 8 }; // (right: room for the leaders' bends between the drawing and the column)
const FONT = 8.5;
const DIM_FONT = 7.5;
const LINE_GAP = 10.5;  // the least distance between two names in the column
const WRAP_GAP = 10;    // the second line of a name that does not fit the column
/** Rough text widths (no page to measure in): per character, in em - generous, so an estimate never overlaps. */
const CHAR_EM = 0.58;
const textWidth = (text: string, size: number, bold = false) => text.length * (bold ? CHAR_EM + 0.16 : CHAR_EM) * size;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const n = (v: number) => String(Math.round(v * 10) / 10);

/** The area and center of a polygon (the center of its bounding box when it has no area). */
function centroid(points: [number, number][]): { x: number; y: number; area: number } {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < points.length; i++) {
    const [x0, y0] = points[i], [x1, y1] = points[(i + 1) % points.length];
    const cross = x0 * y1 - x1 * y0;
    a += cross; cx += (x0 + x1) * cross; cy += (y0 + y1) * cross;
  }
  if (Math.abs(a) < 1e-12) {
    const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
    return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2, area: 0 };
  }
  return { x: cx / (3 * a), y: cy / (3 * a), area: Math.abs(a / 2) };
}

/**
 * Spread labels wanted at these heights so that none is closer than `gap` to the next, staying within [lo, hi].
 * `extra`: room a label needs below it besides the gap (its second line).
 */
export function spreadLabels(wanted: number[], gap: number, lo: number, hi: number, extra: number[] = []): number[] {
  const order = wanted.map((y, i) => ({ y, i })).sort((a, b) => a.y - b.y || a.i - b.i);
  const ys = order.map((o) => o.y);
  const after = (k: number) => gap + (extra[order[k].i] ?? 0);
  for (let k = 0; k < ys.length; k++) ys[k] = Math.max(ys[k], k ? ys[k - 1] + after(k - 1) : lo);
  // pushed past the bottom: shift back up from the end
  for (let k = ys.length - 1; k >= 0; k--) ys[k] = Math.min(ys[k], k < ys.length - 1 ? ys[k + 1] - after(k) : hi - (extra[order[k].i] ?? 0));
  const out: number[] = [];
  order.forEach((o, k) => { out[o.i] = ys[k]; });
  return out;
}

function patterns(id: string): string {
  return `<defs>
<pattern id="${id}-earth" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="#e8dcc4"/><path d="M0 0v6" stroke="#c4ab82" stroke-width="0.8"/></pattern>
<pattern id="${id}-gravel" width="5" height="5" patternUnits="userSpaceOnUse"><rect width="5" height="5" fill="#dedad2"/><circle cx="1.5" cy="1.5" r="0.8" fill="#a39d90"/><circle cx="4" cy="3.8" r="0.6" fill="#a39d90"/></pattern>
<pattern id="${id}-concrete" width="7" height="7" patternUnits="userSpaceOnUse"><rect width="7" height="7" fill="#c9cdd2"/><circle cx="2" cy="2" r="0.45" fill="#8b939c"/><circle cx="5" cy="4.5" r="0.35" fill="#8b939c"/><path d="M4.6 1.2l0.9 0.6-0.9 0.5z" fill="#9aa2ab"/></pattern>
<pattern id="${id}-cmu" width="8" height="8" patternUnits="userSpaceOnUse"><rect width="8" height="8" fill="#bfc4ca"/><path d="M0 4h8M0 8h8M4 0v4M0 4v4M8 4v4" stroke="#8d949c" stroke-width="0.6" fill="none"/></pattern>
</defs>`;
}

// ---------- layout: boxes, and what a box may not touch ----------

/** A box on the drawing (viewBox units). */
export interface Box { x0: number; y0: number; x1: number; y1: number }

const boxesOverlap = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

/** Does the segment a-b cross (or run inside) the box? */
function segmentHitsBox(ax: number, ay: number, bx: number, by: number, r: Box): boolean {
  // Liang-Barsky clipping: the part of the segment inside the box is empty or not
  let t0 = 0, t1 = 1;
  const dx = bx - ax, dy = by - ay;
  for (const [p, q] of [[-dx, ax - r.x0], [dx, r.x1 - ax], [-dy, ay - r.y0], [dy, r.y1 - ay]] as [number, number][]) {
    if (Math.abs(p) < 1e-12) { if (q < 0) return false; continue; }
    const t = q / p;
    if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return t0 < t1 || (t0 === t1 && dx === 0 && dy === 0);
}

const inside = (x: number, y: number, poly: [number, number][]) => {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
};

/** Does the box touch the polygon (in drawing coordinates)? */
function polygonHitsBox(poly: [number, number][], r: Box): boolean {
  for (let i = 0; i < poly.length; i++) {
    const [ax, ay] = poly[i], [bx, by] = poly[(i + 1) % poly.length];
    if (segmentHitsBox(ax, ay, bx, by, r)) return true;
  }
  return inside((r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2, poly);
}

/** What a written value must keep clear of: shapes, lines (leaders, dimension lines, level lines) and other text. */
class Obstacles {
  shapes: [number, number][][] = [];
  segments: [number, number, number, number][] = [];
  /** Level lines (grade, floor): a value may sit over one as a last resort, on a light ground. */
  levels: [number, number, number, number][] = [];
  texts: Box[] = [];
  constructor(private bounds: Box) {}
  clear(r: Box, withLevels = true): boolean {
    if (r.x0 < this.bounds.x0 || r.x1 > this.bounds.x1 || r.y0 < this.bounds.y0 || r.y1 > this.bounds.y1) return false;
    if (this.texts.some((t) => boxesOverlap(t, r))) return false;
    if (this.segments.some(([ax, ay, bx, by]) => segmentHitsBox(ax, ay, bx, by, r))) return false;
    if (withLevels && this.levels.some(([ax, ay, bx, by]) => segmentHitsBox(ax, ay, bx, by, r))) return false;
    return !this.shapes.some((p) => polygonHitsBox(p, r));
  }
}

/** A value's box: anchored at its start (left) or end (right), centered on y. */
const textBox = (x: number, y: number, width: number, size: number, anchor: "start" | "end"): Box =>
  ({ x0: anchor === "start" ? x - 0.5 : x - width - 0.5, x1: anchor === "start" ? x + width + 0.5 : x + 0.5, y0: y - size * 0.62, y1: y + size * 0.62 });

/** A spot for a value: level, anchored at x; or turned to run up along a dimension line (centered on y, its baseline at x). */
interface Spot { x: number; y: number; anchor: "start" | "end"; upright?: boolean }

/** The box of a value turned to run upward, its baseline at x (the letters to its left), centered on y. */
const uprightBox = (x: number, y: number, width: number, size: number): Box => ({ x0: x - size * 0.8, x1: x + size * 0.3, y0: y - width / 2 - 0.5, y1: y + width / 2 + 0.5 });

/** The first of the candidate spots that is clear (first without touching a level line, then on a light ground over one). */
function placeText(obstacles: Obstacles, candidates: Spot[], width: number, size: number): (Spot & { ground: boolean }) | null {
  for (const withLevels of [true, false]) {
    for (const c of candidates) {
      const box = c.upright ? uprightBox(c.x, c.y, width, size) : textBox(c.x, c.y, width, size, c.anchor);
      if (obstacles.clear(box, withLevels)) { obstacles.texts.push(box); return { ...c, ground: !withLevels }; }
    }
  }
  return null;
}

/** Heights to try for a value, nearest to where it belongs first: its middle, then up and down in steps. */
const around = (mid: number, reach: number, step = 2.5): number[] => {
  const out = [mid];
  for (let d = step; d <= reach + 1e-9; d += step) out.push(mid - d, mid + d);
  return out;
};

/** Where a horizontal line at y leaves the polygon going right from x (the polygon's right edge there), or null. */
function exitRight(poly: [number, number][], x: number, y: number): number | null {
  let best: number | null = null;
  for (let i = 0; i < poly.length; i++) {
    const [ax, ay] = poly[i], [bx, by] = poly[(i + 1) % poly.length];
    if ((ay > y) === (by > y)) continue;
    const cx = ax + ((y - ay) * (bx - ax)) / (by - ay);
    if (cx >= x - 1e-9 && (best === null || cx > best)) best = cx;
  }
  return best;
}

/** Split a name that does not fit the column in two at a space (the longest first line that fits). */
export function wrapName(label: string, width: number, size = FONT): [string] | [string, string] {
  if (textWidth(label, size) * 0.88 <= width) return [label];
  const words = label.split(" ");
  for (let k = words.length - 1; k > 0; k--) {
    const first = words.slice(0, k).join(" ");
    if (textWidth(first, size) * 0.88 <= width) return [first, words.slice(k).join(" ")];
  }
  return [label];
}

/**
 * The section as an SVG string (width 100% of its box). Every part and level line is named in a column on the right,
 * each with a leader: level from the part's right side, bending up or down between the drawing and the column. The
 * vertical dimensions the section lists are drawn with their value where it is clear of everything else.
 */
export function sectionSvg(section: FoundationSection, format: PreviewFormat, id = "fsec", extras: PreviewExtras = {}): string {
  const short = format.short ?? format.len;
  const spanX = Math.max(section.xMax - section.xMin, 0.1), spanY = Math.max(section.yMax - section.yMin, 0.1);
  const drawW = W - LABELS - PAD.left - PAD.right;
  const s = Math.min(drawW / spanX, 190 / spanY);
  const named = namedShapes(section);
  const levels = section.lines.filter((line) => line.y >= section.yMin - 1e-6 && line.y <= section.yMax + 1e-6);
  const col = W - LABELS + 3, colWidth = W - col - 2;
  // the names of the column: the parts, then the level lines (each at its own height), wrapped when too long
  type Entry = { lines: string[]; wanted: number; color: string; weight: string; part: string | null; from: [number, number] | null };
  const drawH = spanY * s;
  const entriesAt = (top: number): Entry[] => {
    const X = (x: number) => PAD.left + (x - section.xMin) * s, Y = (y: number) => top + (section.yMax - y) * s;
    const right = X(section.xMax);
    return [
      ...named.map((p): Entry => {
        const poly = p.points.map(([x, y]) => [X(x), Y(y)] as [number, number]);
        const ay = Y(p.y), exit = Math.min(exitRight(poly, X(p.x), ay) ?? X(p.x), right);
        const lines: string[] = wrapName(p.label, colWidth);
        // (a pavement: its thickness and slope under its name; the fall is in the rows under the drawing)
        const pave = extras.pavement;
        if (pave && p.part?.startsWith("section:")) lines.push(`${format.small(pave.thickness)} thick`, `${Number((pave.slope * 100).toFixed(2))} % slope`);
        return { lines, wanted: ay, color: "#1f2933", weight: "400", part: p.part, from: [exit, ay] };
      }),
      ...levels.map((line): Entry => ({
        lines: wrapName(line.label, colWidth), wanted: Y(line.y), part: null, from: null, weight: "600",
        color: line.kind === "grade" ? "#6b3f16" : line.kind === "floor" ? "#1d4fc4" : "#3e4c59",
      })),
    ];
  };
  const count = entriesAt(0).reduce((sum, e) => sum + LINE_GAP + (e.lines.length - 1) * WRAP_GAP, 0);
  const H = Math.max(PAD.top + drawH + PAD.bottom, PAD.top + count + PAD.bottom, 90);
  const top = PAD.top + Math.max(0, (H - PAD.top - PAD.bottom - drawH) / 2);
  const X = (x: number) => PAD.left + (x - section.xMin) * s;
  const Y = (y: number) => top + (section.yMax - y) * s;
  const left = X(section.xMin), right = X(section.xMax);
  const entries = entriesAt(top);
  const out: string[] = [];
  out.push(`<svg class="section-svg" viewBox="0 0 ${W} ${n(H)}" width="100%" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${esc(`Section across ${section.edgeName}`)}" font-family="system-ui, sans-serif" font-size="${FONT}">`);
  out.push(patterns(id));
  // (a part that reaches past the break line - a pad beyond the cut - is cut off there)
  out.push(`<clipPath id="${id}-clip"><rect x="0" y="0" width="${n(X(section.xMax))}" height="${n(H)}"/></clipPath>`);
  out.push(`<rect x="0" y="0" width="${W}" height="${n(H)}" fill="#fbfcfd"/>`);
  const obstacles = new Obstacles({ x0: 0.5, y0: 1, x1: right + 1, y1: H - 1 });
  // the shapes, back to front (earth first, then the concrete, then the wall above)
  for (const shape of section.shapes) {
    const look = FILLS[shape.kind] ?? { fill: "#ddd" };
    const fill = look.pattern ? `url(#${id}-${look.pattern})` : look.fill;
    const poly = shape.points.map(([x, y]) => [X(x), Y(y)] as [number, number]);
    const pts = poly.map(([x, y]) => `${n(x)},${n(y)}`).join(" ");
    const stroke = shape.kind === "earth" ? "none" : look.stroke ?? "#4b5563";
    // (a part beyond the cut - the next row of piers - is drawn paler)
    const beyond = / \(beyond\)$/.test(shape.label) ? ' opacity="0.5"' : "";
    out.push(`<polygon clip-path="url(#${id}-clip)" points="${pts}" fill="${fill}" stroke="${stroke}" stroke-width="0.7" stroke-linejoin="round"${beyond}${shape.part ? ` data-part="${esc(shape.part)}"` : ""}><title>${esc(shape.label)}</title></polygon>`);
    if (shape.kind !== "earth") obstacles.shapes.push(poly);
  }
  // grade, the story's floor, the foundation's top: lines across, named in the column
  for (const line of levels) {
    const y = Y(line.y);
    const style = line.kind === "grade" ? 'stroke="#8a5a2b" stroke-width="1.3"' : line.kind === "floor" ? 'stroke="#2563eb" stroke-width="0.9" stroke-dasharray="4 2"' : 'stroke="#52606d" stroke-width="0.7" stroke-dasharray="2 2"';
    out.push(`<line x1="${n(left)}" y1="${n(y)}" x2="${n(right)}" y2="${n(y)}" ${style} data-line="${line.kind}"/>`);
    obstacles.levels.push([left, y, right, y]);
  }
  // a break line where the footprint goes on beyond the drawing
  if (section.broken) {
    // (across the foundation only: from the top of its highest part down)
    const foundationTop = Math.max(...section.shapes.filter((sh) => sh.kind !== "wall-core" && sh.kind !== "wall-layer" && sh.kind !== "earth").flatMap((sh) => sh.points.map((p) => p[1])), section.yMin);
    const y0 = Y(Math.min(section.yMax, foundationTop + 0.05)), y1 = Y(section.yMin), mid = (y0 + y1) / 2;
    out.push(`<path d="M${n(right)} ${n(y0)}V${n(mid - 6)}l-3 3 6 3-3 3V${n(y1)}" fill="none" stroke="#66727f" stroke-width="0.8"/>`);
  }
  // the names in the column, each with its leader: level from its part (or its line), then a bend to the name
  const spread = spreadLabels(entries.map((e) => e.wanted), LINE_GAP, PAD.top, H - PAD.bottom, entries.map((e) => (e.lines.length - 1) * WRAP_GAP));
  entries.forEach((e, i) => {
    const ly = spread[i];
    const bend = right + 2;
    if (e.from) {
      const [ax, ay] = e.from;
      out.push(`<path d="M${n(ax)} ${n(ay)}H${n(bend)}L${n(col - 2)} ${n(ly)}" fill="none" stroke="#52606d" stroke-width="0.5"/><circle cx="${n(ax)}" cy="${n(ay)}" r="1.2" fill="#1f2933"/>`);
      obstacles.segments.push([ax, ay, bend, ay]);
    } else {
      out.push(`<path d="M${n(right)} ${n(e.wanted)}H${n(bend)}L${n(col - 2)} ${n(ly)}" fill="none" stroke="${e.color}" stroke-width="0.5"/>`);
    }
    const data = e.part ? ` data-part="${esc(e.part)}"` : "";
    e.lines.forEach((text, k) => out.push(`<text x="${n(col)}" y="${n(ly + 3 + k * WRAP_GAP)}" fill="${k && e.part?.startsWith("section:") ? "#52606d" : e.color}"${e.weight !== "400" ? ` font-weight="${e.weight}"` : ""}${data}>${esc(text)}</text>`));
  });
  // dimensions: a vertical line with ticks; those outside the footprint are moved out past the foundation, so their line clears it
  const dims = section.dims.map((dim) => {
    const ya = Y(Math.max(dim.y0, dim.y1)), yb = Y(Math.min(dim.y0, dim.y1));
    let x = X(dim.x);
    const outside = dim.x < 0;
    if (outside) {
      const shapesHere = section.shapes.filter((sh) => sh.kind !== "earth")
        .map((sh) => sh.points.map(([px, py]) => [X(px), Y(py)] as [number, number]))
        .filter((poly) => Math.min(...poly.map((p) => p[1])) < yb - 0.5 && Math.max(...poly.map((p) => p[1])) > ya + 0.5);
      // (close along the foundation's outside face: room for the value to its left)
      x = Math.min(X(0), ...shapesHere.map((poly) => Math.min(...poly.map((p) => p[0])))) - 3;
    }
    return { dim, x, ya, yb, outside };
  });
  // (outside dimensions whose spans overlap go side by side, outward)
  const lanes: { x: number; spans: [number, number][] }[] = [];
  for (const d of dims.filter((d) => d.outside).sort((a, b) => b.x - a.x)) {
    let lane = lanes.find((l) => l.spans.every(([a, b]) => d.yb <= a + 0.5 || d.ya >= b - 0.5));
    if (!lane) { lane = { x: Math.min(d.x, lanes.length ? lanes[lanes.length - 1].x - 5 : d.x), spans: [] }; lanes.push(lane); }
    lane.spans.push([d.ya, d.yb]);
    d.x = Math.min(lane.x, d.x);
    lane.x = d.x;
  }
  for (const d of dims) {
    out.push(`<g class="dim" stroke="#37474f" stroke-width="0.6"><title>${esc(`${d.dim.label}: ${format.len(Math.abs(d.dim.value))}`)}</title><line x1="${n(d.x)}" y1="${n(d.ya)}" x2="${n(d.x)}" y2="${n(d.yb)}"/><line x1="${n(d.x - 2)}" y1="${n(d.ya)}" x2="${n(d.x + 2)}" y2="${n(d.ya)}"/><line x1="${n(d.x - 2)}" y1="${n(d.yb)}" x2="${n(d.x + 2)}" y2="${n(d.yb)}"/></g>`);
    obstacles.segments.push([d.x, d.ya, d.x, d.yb], [d.x - 2, d.ya, d.x + 2, d.ya], [d.x - 2, d.yb, d.x + 2, d.yb]);
  }
  // the support offset: the wall above hangs over its support (or sits in from it) - marked in red at the wall's bottom
  const wall = section.wallAbove;
  let offsetText: (() => void) | null = null;
  if (wall && Math.abs(wall.offset) > 0.0254 / 4) {
    const at = wall.supportAt ?? 0;
    const y = Y(wall.bottom) - 3, x0 = X(-at), x1 = X(-at - wall.offset);
    const color = wall.overhang ? "#c62828" : "#c77700";
    out.push(`<g class="offset" stroke="${color}" stroke-width="1"><line x1="${n(x0)}" y1="${n(y)}" x2="${n(x1)}" y2="${n(y)}"/><line x1="${n(x0)}" y1="${n(y - 3)}" x2="${n(x0)}" y2="${n(y + 3)}"/><line x1="${n(x1)}" y1="${n(y - 3)}" x2="${n(x1)}" y2="${n(y + 3)}"/></g>`);
    obstacles.segments.push([x0, y, x1, y]);
    const text = format.small(Math.abs(wall.offset));
    // its value to the left of the wall above (past its outermost layer), at or above the mark
    const outer = Math.min(x0, x1, ...wall.layers.map((l) => X(l.x0)));
    offsetText = () => {
      const spot = placeText(obstacles, [...around(y - 1, 12), ...around(y + 8, 6)].flatMap((ty) => [{ x: outer - 2, y: ty, anchor: "end" as const }, { x: Math.min(x0, x1) - 2, y: ty, anchor: "end" as const }]), textWidth(text, FONT, true), FONT);
      if (spot) out.push(`<text x="${n(spot.x)}" y="${n(spot.y + 3)}" fill="${color}" font-weight="700" text-anchor="end" class="offset-value">${esc(text)}</text>`);
    };
  }
  offsetText?.();
  // the dimensions' values: beside their line (outside: to its left; inside: to its right), where clear of everything
  for (const d of dims) {
    const text = short(Math.abs(d.dim.value)), width = textWidth(text, DIM_FONT), mid = (d.ya + d.yb) / 2;
    const sides: ("start" | "end")[] = d.outside ? ["end", "start"] : ["start", "end"];
    // (from its middle up to just past either end of its line: a short line's value may sit over or under it)
    const reach = (d.yb - d.ya) / 2 + DIM_FONT + 1;
    const level = (ys: number[]): Spot[] => ys.flatMap((y) => sides.map((anchor) => ({ x: anchor === "start" ? d.x + 2.5 : d.x - 2.5, y, anchor })));
    const half = (d.yb - d.ya) / 2, within = around(mid, Math.max(0, half - 1));
    // beside the line first; then along it, turned upright (a long line), outer side first; then just past its ends
    const candidates: Spot[] = level(within);
    if (d.yb - d.ya >= width + 4) for (const anchor of sides) candidates.push({ x: anchor === "end" ? d.x - 3 : d.x + 3 + DIM_FONT * 0.8, y: mid, anchor, upright: true });
    candidates.push(...level(around(mid, reach).filter((y) => Math.abs(y - mid) > half - 1)));
    const spot = placeText(obstacles, candidates, width, DIM_FONT);
    if (!spot) continue; // no room: the value is in the rows under the drawing (and on the line's tooltip)
    const ground = spot.ground ? ' paint-order="stroke" stroke="#fbfcfd" stroke-width="2.2"' : "";
    if (spot.upright) {
      out.push(`<text x="${n(spot.x)}" y="${n(spot.y)}" transform="rotate(-90 ${n(spot.x)} ${n(spot.y)})" fill="#263238" font-size="${DIM_FONT}" text-anchor="middle"${ground} class="dim-value"><title>${esc(d.dim.label)}</title>${esc(text)}</text>`);
      continue;
    }
    out.push(`<text x="${n(spot.x)}" y="${n(spot.y + DIM_FONT * 0.35)}" fill="#263238" font-size="${DIM_FONT}" text-anchor="${spot.anchor}"${ground} class="dim-value"><title>${esc(d.dim.label)}</title>${esc(text)}</text>`);
  }
  out.push("</svg>");
  return out.join("");
}

/**
 * The parts worth a name in the column: one per name, earth left out. The wall above is named once, by its core; a
 * part's edge ("Perimeter Footing - East foundation wall") is left to the Across drop-down. Of several shapes with
 * one name (the piers of a row, the one in the cut and those beyond it) the one nearest the column is named, so its
 * leader crosses none of the others.
 */
function namedShapes(section: FoundationSection): { label: string; part: string | null; x: number; y: number; points: [number, number][] }[] {
  const best = new Map<string, { label: string; part: string | null; x: number; y: number; points: [number, number][]; reach: number; area: number }>();
  const wallName = section.wallAbove?.label ?? "Wall above";
  for (const shape of section.shapes) {
    if (shape.kind === "earth" || !shape.label || shape.points.length < 2) continue;
    if (shape.kind === "wall-layer") continue;
    const label = shape.kind === "wall-core" ? wallName : shortLabel(shape.label);
    const c = centroid(shape.points);
    const reach = Math.min(section.xMax, Math.max(...shape.points.map((p) => p[0])));
    const was = best.get(label);
    if (!was || reach > was.reach + 0.01 || (Math.abs(reach - was.reach) <= 0.01 && c.area > was.area)) {
      best.set(label, { label, part: shape.part, x: c.x, y: c.y, points: shape.points, reach, area: c.area });
    }
  }
  return [...best.values()].map(({ label, part, x, y, points }) => ({ label, part, x, y, points }));
}

/** "Perimeter Footing - East foundation wall" -> "Perimeter Footing" (the edge is the one the section is across). */
export const shortLabel = (label: string): string => label.split(" - ")[0].replace(/ \(beyond\)$/, "").replace(/ \d+\b/g, "");
