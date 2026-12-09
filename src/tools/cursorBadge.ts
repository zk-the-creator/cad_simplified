// The cursor badge: a small icon floating just above and to the right of the mouse cursor, saying what the
// active tool does. Every tool keeps the ordinary arrow cursor (the Selector's); a tool has two states:
// - the pointer is NOT over anything the tool can act on (an object, a joint, the drawing plane, a face grid):
//   the badge shows the tool's icon (toolIcons.ts) beside the cursor;
// - the pointer IS over something it can act on: the badge hides and the tool's own markers take over
//   (the Wall Tool's blue dot and green boxes, the square of an opening's corner, a joint handle...).
// One badge per tool, made on the tool's overlay layer (ToolContext.layer, the #overlay element over the
// viewport, which also holds the snap markers). Typical use, in a tool's refresh:
//     this.badge.update(pointer, overTarget ? null : WALL_ICON, "Draw walls");
// and badge.hide() in deactivate. Styles: .cursor-badge in tool-overlays.css.

/** Where the badge sits relative to the pointer's tip (pixels): its bottom-left corner is this far right of and above it. */
export const BADGE_OFFSET = { x: 13, y: 4 };
/** The badge's outer size (pixels), as styled in tool-overlays.css (.cursor-badge). */
export const BADGE_SIZE = 24;

/** A pointer as the tools get it (PlanPointer has these): viewport pixels, and whether it is over the viewport at all. */
export interface BadgePointer {
  screenX: number;
  screenY: number;
  inside: boolean;
}

/**
 * The badge's top-left corner for a pointer at (x, y) in a layer of the given size: above and to the right of
 * the cursor - flipped to the left of the pointer near the right edge and below it near the top edge, so
 * the badge never leaves the viewport.
 */
export function badgePlacement(x: number, y: number, width = Infinity, height = Infinity, size = BADGE_SIZE): { left: number; top: number } {
  let left = x + BADGE_OFFSET.x;
  let top = y - BADGE_OFFSET.y - size;
  if (left + size > width) left = x - BADGE_OFFSET.x - size;
  // below the pointer it has to clear the arrow cursor itself (about 20 px tall)
  if (top < 0) top = Math.min(y + 22, height - size);
  return { left, top };
}

export interface CursorBadge {
  /** The badge element (for tests and automated checks: its dataset.label says what it shows). */
  readonly element: HTMLDivElement;
  /** Show this icon (an inline SVG string). The label is its accessible name / tooltip text, e.g. "Draw walls". */
  show(svg: string, label?: string): void;
  hide(): void;
  /** Put the badge beside a pointer at these viewport pixels (the pointer's tip, not the badge's corner). */
  moveTo(screenX: number, screenY: number): void;
  /**
   * The one call most tools need: show `svg` beside the pointer, or hide the badge when there is no icon
   * (the pointer is over something the tool acts on), no pointer, or the pointer is outside the viewport.
   */
  update(pointer: BadgePointer | null | undefined, svg: string | null, label?: string): void;
  readonly visible: boolean;
  /** Take the element off the layer for good. */
  remove(): void;
}

/** Make a (hidden) cursor badge on the given overlay layer. */
export function createCursorBadge(layer: HTMLElement): CursorBadge {
  const element = document.createElement("div");
  element.className = "cursor-badge";
  element.hidden = true;
  element.setAttribute("aria-hidden", "true");
  layer.appendChild(element);
  let shown = ""; // the svg last put in, so the same icon is not re-parsed on every mouse move

  const badge: CursorBadge = {
    element,
    show(svg, label = "") {
      if (svg !== shown) { element.innerHTML = svg; shown = svg; }
      if (element.dataset.label !== label) element.dataset.label = label;
      element.hidden = false;
    },
    hide() { element.hidden = true; },
    moveTo(screenX, screenY) {
      const { left, top } = badgePlacement(screenX, screenY, layer.clientWidth || Infinity, layer.clientHeight || Infinity);
      element.style.left = `${left}px`;
      element.style.top = `${top}px`;
    },
    update(pointer, svg, label) {
      if (!pointer || !pointer.inside || !svg) { badge.hide(); return; }
      badge.moveTo(pointer.screenX, pointer.screenY);
      badge.show(svg, label);
    },
    get visible() { return !element.hidden; },
    remove() { element.remove(); },
  };
  return badge;
}
