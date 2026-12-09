// The small icons the tools show: beside the cursor (the cursor badge, see cursorBadge.ts) while the pointer is
// not over anything the tool can act on, and on the toolbar's buttons. Every icon is a 24 x 24 inline SVG drawn
// in currentColor, so the badge or button decides its color; shapes sit on whole and half units so they stay
// crisp at 16 px (2/3 scale). The Wall Tool's fixture icons are not here: each fixture type carries its own
// (FIXTURE_TYPES[type].icon in document/fixtures.ts), and the badge shows that one.

/** Wrap the body of an icon in its 24 x 24 svg element (filled shapes; strokes say so themselves). */
const icon = (body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">${body}</svg>`;

/**
 * Move Tool: an omni-directional arrow - four arrowheads on a cross, the usual sign for "moves any way".
 * One filled outline, so it reads as a single shape even at 16 px.
 */
export const MOVE_ICON = icon(
  '<path d="M12 1.5l4 4.5h-2.5v4.5H18V8l4.5 4-4.5 4v-2.5h-4.5V18H16l-4 4.5L8 18h2.5v-4.5H6V16l-4.5-4L6 8v2.5h4.5V6H8z" fill="currentColor"/>',
);

/**
 * One course of bricks: solid bricks from x = 2 to 22 with 1.5-unit mortar joints, cut to fit at the ends.
 * @param joints where each head joint (the gap between two bricks of the course) starts
 */
function course(top: number, height: number, joints: number[]): string {
  const edges = [2, ...joints.flatMap((x) => [x, x + 1.5]), 22];
  let rects = "";
  for (let i = 0; i < edges.length; i += 2) {
    rects += `<rect x="${edges[i]}" y="${top}" width="${edges[i + 1] - edges[i]}" height="${height}" rx=".5"/>`;
  }
  return rects;
}

/** Wall Tool, drawing walls (mode 1): a brick wall - three running-bond courses, each joint over the middle of the brick below. */
export const WALL_ICON = icon(
  `<g fill="currentColor">${course(4, 4.5, [9, 17])}${course(10, 4.5, [5, 13])}${course(16, 4.5, [9, 17])}</g>`,
);

/**
 * Cutting something out (the Wall Tool's openings, mode 2, and the Foundation Tool's Access & Penetrations):
 * a pair of scissors, blades up and open, finger rings at the bottom.
 */
export const SCISSORS_ICON = icon(
  '<g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">' +
    '<circle cx="6.5" cy="18" r="3"/><circle cx="17.5" cy="18" r="3"/>' +
    '<path d="M8.3 15.6L18.5 2.5M15.7 15.6L5.5 2.5"/></g>' +
    '<circle cx="12" cy="10.2" r="1.1" fill="currentColor"/>',
);

/**
 * The digits 1 to 6 as strokes in a 5 x 8 box (top-left at 0, 0) - drawn as paths rather than text, so
 * they look the same whatever fonts the browser has.
 */
const DIGITS: Record<number, string> = {
  1: "M1 1.8L3 0v8",
  2: "M.2 1.6C.7.5 1.5 0 2.6 0 3.9 0 4.8.9 4.8 2.1 4.8 3.4 3.8 4.5.2 8h4.8",
  3: "M.4 0h4.2L2.4 3.1c1.6-.1 2.6 1 2.6 2.4C5 7.1 3.9 8 2.5 8 1.5 8 .7 7.6.2 6.9",
  4: "M3.8 8V0L0 5.6h5",
  5: "M4.6 0H1L.6 3.5c.5-.4 1.1-.6 1.8-.6C3.9 2.9 5 3.9 5 5.4 5 7 3.9 8 2.4 8 1.5 8 .7 7.6.2 6.9",
  6: "M4.5.5C4.1.2 3.5 0 2.9 0 1.2 0 .2 1.7.2 4.5v1C.2 7 1.1 8 2.5 8S4.9 7 4.9 5.5 3.9 3 2.5 3 .2 4 .2 5.5",
};

/** The type numbers a foundation can have (1 - 6, see document/foundations.ts FOUNDATION_TYPES). */
export const FOUNDATION_NUMBERS = [1, 2, 3, 4, 5, 6];

/**
 * A concrete slab seen from above and in front (its top, its front edge and its right side), with the
 * top-left corner of its top left out: the notch where the Foundation Tool's type number goes. The slab
 * wraps around the number, so the number reads as part of the slab - "built into its corner".
 */
const NOTCHED_SLAB =
  '<path d="M10.5 9.5H23L18 14.5H1L2.5 13H10.5z" fill="currentColor" opacity=".45"/>' + // top (lighter), corner cut away
  '<path d="M1 14.5H18V20H1z" fill="currentColor"/>' + // front edge: the slab's thickness
  '<path d="M18 14.5L23 9.5V15L18 20z" fill="currentColor" opacity=".7"/>'; // right side

/** The whole slab, centered and with no notch: the Foundation Tool's own toolbar icon. */
const SLAB =
  '<path d="M7 6H23L17 12H1z" fill="currentColor" opacity=".45"/>' +
  '<path d="M1 12H17V18H1z" fill="currentColor"/>' +
  '<path d="M17 12L23 6V12L17 18z" fill="currentColor" opacity=".7"/>';

/** Clamp anything to a foundation type number 1 - 6 (a number outside the range shows the nearest). */
export const foundationNumber = (n: number): number => Math.min(6, Math.max(1, Math.round(Number.isFinite(n) ? n : 1)));

/**
 * Foundation Tool, drawing footprints (mode 1): a slab with the foundation type's number (1 - 6) built into
 * its top-left corner. Up / Down arrows step the type, and with it the number the cursor badge shows.
 */
export function FOUNDATION_ICON(n: number): string {
  const digit = foundationNumber(n);
  return icon(
    NOTCHED_SLAB +
      `<path d="${DIGITS[digit]}" transform="translate(1.8 1.2) scale(1.4)" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" data-digit="${digit}"/>`,
  );
}

/** The Foundation Tool's toolbar button: the slab on its own. */
export const FOUNDATION_TOOL_ICON = icon(SLAB);
