import { afterEach, describe, expect, it } from "vitest";
import { BADGE_OFFSET, BADGE_SIZE, badgePlacement, createCursorBadge } from "./cursorBadge";

describe("where the cursor badge sits", () => {
  it("floats above and to the right of the pointer", () => {
    const { left, top } = badgePlacement(100, 200, 800, 600);
    expect(left).toBe(100 + BADGE_OFFSET.x);
    expect(top + BADGE_SIZE).toBe(200 - BADGE_OFFSET.y); // its bottom edge is just above the pointer's tip
  });
  it("flips to the left of the pointer at the right edge of the viewport", () => {
    const { left } = badgePlacement(790, 200, 800, 600);
    expect(left + BADGE_SIZE).toBeLessThan(790);
  });
  it("drops below the arrow cursor at the top edge, and stays inside", () => {
    const { top } = badgePlacement(100, 5, 800, 600);
    expect(top).toBeGreaterThan(5 + 15);
    expect(top + BADGE_SIZE).toBeLessThanOrEqual(600);
  });
});

/** Just enough of a DOM element for the badge (the tests run without a browser). */
function fakeElement(width = 800, height = 600) {
  const children: unknown[] = [];
  return {
    className: "", hidden: false, innerHTML: "", dataset: {} as Record<string, string>, style: {} as Record<string, string>,
    clientWidth: width, clientHeight: height, children,
    setAttribute() {}, appendChild(c: unknown) { children.push(c); }, remove() {},
  };
}

describe("the cursor badge", () => {
  const saved = (globalThis as { document?: unknown }).document;
  afterEach(() => { (globalThis as { document?: unknown }).document = saved; });

  it("starts hidden on the tool layer, shows an icon beside the pointer and hides over a target", () => {
    (globalThis as { document?: unknown }).document = { createElement: () => fakeElement() };
    const layer = fakeElement();
    const badge = createCursorBadge(layer as unknown as HTMLElement);
    expect(layer.children).toContain(badge.element);
    expect(badge.element.className).toBe("cursor-badge");
    expect(badge.visible).toBe(false);

    badge.update({ screenX: 100, screenY: 200, inside: true }, "<svg>wall</svg>", "Draw walls");
    expect(badge.visible).toBe(true);
    expect(badge.element.innerHTML).toBe("<svg>wall</svg>");
    expect(badge.element.dataset.label).toBe("Draw walls");
    expect(badge.element.style.left).toBe(`${100 + BADGE_OFFSET.x}px`);

    // over something the tool acts on: no icon, the tool's own marker shows
    badge.update({ screenX: 110, screenY: 200, inside: true }, null);
    expect(badge.visible).toBe(false);
    // the pointer left the viewport, or there is no pointer at all
    badge.update({ screenX: 110, screenY: 200, inside: false }, "<svg>wall</svg>");
    expect(badge.visible).toBe(false);
    badge.update(null, "<svg>wall</svg>");
    expect(badge.visible).toBe(false);
  });
});
