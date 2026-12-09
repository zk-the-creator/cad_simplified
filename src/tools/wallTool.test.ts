import { describe, it, expect } from "vitest";
import { WALL_BADGE_LABELS, exteriorSideForLoop, nextWallMode, wallBadgeIcon, wallModeLabel } from "./wallTool";
import { SCISSORS_ICON, WALL_ICON } from "./toolIcons";
import { FIXTURE_TYPES } from "../document/fixtures";

describe("the Wall Tool's modes", () => {
  it("Alt steps walls -> openings -> fixtures -> walls", () => {
    expect(nextWallMode("walls")).toBe("openings");
    expect(nextWallMode("openings")).toBe("fixtures");
    expect(nextWallMode("fixtures")).toBe("walls");
  });
});

describe("the mode's line in the view label", () => {
  it("is empty while drawing walls and short in the face modes", () => {
    expect(wallModeLabel("walls", "Duplex Receptacle")).toBe("");
    expect(wallModeLabel("openings", "Duplex Receptacle")).toBe("Openings (Alt)");
    expect(wallModeLabel("fixtures", "Duplex Receptacle")).toBe("Fixtures - Duplex Receptacle (Alt)");
  });
});

describe("closing a room", () => {
  // plan coordinates: x east, z south; seen from above with north up
  const clockwise = [{ x: 0, z: 0 }, { x: 4, z: 0 }, { x: 4, z: 3 }, { x: 0, z: 3 }, { x: 0, z: 0 }];
  it("a room drawn clockwise has its outside on the left of each wall", () => {
    expect(exteriorSideForLoop(clockwise)).toBe("left");
  });
  it("a room drawn anticlockwise has its outside on the right", () => {
    expect(exteriorSideForLoop([...clockwise].reverse())).toBe("right");
  });
});

describe("the cursor badge of each mode", () => {
  it("shows the mode's icon only while the pointer is over nothing the mode works on", () => {
    expect(wallBadgeIcon("walls", false, "duplex-receptacle")).toBe(WALL_ICON);
    expect(wallBadgeIcon("openings", false, "duplex-receptacle")).toBe(SCISSORS_ICON);
    expect(wallBadgeIcon("fixtures", false, "duplex-receptacle")).toBe(FIXTURE_TYPES["duplex-receptacle"].icon);
    for (const mode of ["walls", "openings", "fixtures"] as const) expect(wallBadgeIcon(mode, true, "duplex-receptacle")).toBeNull();
  });
  it("every mode says what it does", () => {
    expect(Object.keys(WALL_BADGE_LABELS).sort()).toEqual(["fixtures", "openings", "walls"]);
  });
});
