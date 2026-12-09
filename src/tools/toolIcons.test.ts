import { describe, expect, it } from "vitest";
import { FOUNDATION_ICON, FOUNDATION_NUMBERS, FOUNDATION_TOOL_ICON, MOVE_ICON, SCISSORS_ICON, WALL_ICON, foundationNumber } from "./toolIcons";

const ALL = { MOVE_ICON, WALL_ICON, SCISSORS_ICON, FOUNDATION_TOOL_ICON, ...Object.fromEntries(FOUNDATION_NUMBERS.map((n) => [`FOUNDATION_ICON(${n})`, FOUNDATION_ICON(n)])) };

describe("the tool icons", () => {
  it.each(Object.entries(ALL))("%s is a 24 x 24 svg drawn in currentColor", (_, svg) => {
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg.endsWith("</svg>")).toBe(true);
    expect(svg).toContain('viewBox="0 0 24 24"');
    expect(svg).toContain("currentColor");
    // no fixed colors: the badge and the toolbar color them
    expect(svg).not.toMatch(/#[0-9a-f]{3,6}/i);
  });
  it("are all different", () => {
    expect(new Set(Object.values(ALL)).size).toBe(Object.keys(ALL).length);
  });
  it("the foundation icon carries its type number 1 - 6 in its corner", () => {
    for (const n of FOUNDATION_NUMBERS) expect(FOUNDATION_ICON(n)).toContain(`data-digit="${n}"`);
    expect(FOUNDATION_NUMBERS).toEqual([1, 2, 3, 4, 5, 6]);
  });
  it("a number outside 1 - 6 shows the nearest type", () => {
    expect(foundationNumber(0)).toBe(1);
    expect(foundationNumber(9)).toBe(6);
    expect(foundationNumber(Number.NaN)).toBe(1);
    expect(FOUNDATION_ICON(7)).toBe(FOUNDATION_ICON(6));
  });
});
