import { describe, expect, it } from "vitest";
import { createDocument } from "../document/document";
import { newFoundation, relayoutPiers } from "../document/foundations";
import type { Problem } from "../document/rules";
import type { FoundationType } from "../document/types";
import { ownProblems, placeProblems, problemPlace, worst } from "./foundationProblems";
import { FOUNDATION_SECTIONS } from "./foundationSection";

const FT = 0.3048;
const rect = (w: number, d: number) => [{ x: 0, z: 0 }, { x: w, z: 0 }, { x: w, z: d }, { x: 0, z: d }];
function make(type: FoundationType) {
  const doc = createDocument();
  const f = newFoundation(doc, doc.stories[0].id, type, rect(30 * FT, 24 * FT));
  return { doc, f };
}
const problem = (elementId: string, code: string, severity: Problem["severity"] = "warning"): Problem => ({ elementId, code, severity, message: code });

describe("where a foundation's own problems go in its pane", () => {
  it("puts each code in its section, next to the field to change where one is clearly it", () => {
    const { f } = make("slab-stem-wall");
    expect(problemPlace(f, problem(f.id, "foundation-footing-width"))).toEqual({ section: "fd-footings", field: "footing.width" });
    expect(problemPlace(f, problem(f.id, "foundation-slab"))).toEqual({ section: "fd-slab", field: "slab.thickness" });
    expect(problemPlace(f, problem(f.id, "foundation-above-grade"))).toEqual({ section: "fd-elevation", field: "grade" });
    expect(problemPlace(f, problem(f.id, "foundation-footprint"))).toEqual({ section: "fd-footprint" });
    // something new the rules say: at least in the Foundation section (and at the top of the pane)
    expect(problemPlace(f, problem(f.id, "foundation-something-new")).section).toBe("fd-foundation");
    for (const code of ["foundation-frost", "foundation-wall-height", "foundation-crawl-clearance", "foundation-vents", "foundation-basement-headroom", "foundation-pavement-slope", "foundation-beam-clearance"]) {
      expect(FOUNDATION_SECTIONS).toContain(problemPlace(f, problem(f.id, code)).section);
    }
  });
  it("sends frost depth to the thickened edge on a monolithic slab, to the footings otherwise", () => {
    const slab = make("slab-thickened-edge").f, stem = make("slab-stem-wall").f;
    expect(problemPlace(slab, problem(slab.id, "foundation-frost")).section).toBe("fd-thickened");
    expect(problemPlace(stem, problem(stem.id, "foundation-frost"))).toEqual({ section: "fd-footings", field: "footing.bottom" });
  });
  it("puts a pier's problem with the piers and flags that pier; a pad's with the footings", () => {
    const { f } = make("pier-and-beam");
    relayoutPiers(f);
    const pier = f.piers.positions[0].id;
    expect(problemPlace(f, problem(f.id, `foundation-support-outside:${pier}`))).toEqual({ section: "fd-piers", support: pier });
    expect(problemPlace(f, problem(f.id, "foundation-support-size:pad-9"))).toEqual({ section: "fd-footings", support: "pad-9" });
    // on pier and beam the footing is the pads
    expect(problemPlace(f, problem(f.id, "foundation-footing-thickness"))).toEqual({ section: "fd-piers", field: "piers.padThickness" });
  });
  it("sorts them: only the foundation's own, errors first; per section, field and support", () => {
    const { f } = make("slab-stem-wall");
    const list = [
      problem(f.id, "foundation-above-grade"), problem("wall-1", "support-overhang"),
      problem(f.id, "foundation-footing-width", "error"), problem(f.id, "foundation-frost"),
    ];
    expect(ownProblems(list, f).map((p) => p.code)).toEqual(["foundation-footing-width", "foundation-above-grade", "foundation-frost"]);
    const placed = placeProblems(list, f);
    expect(placed.section("fd-footings").map((p) => p.code)).toEqual(["foundation-footing-width", "foundation-frost"]);
    expect(placed.field("footing.width").map((p) => p.code)).toEqual(["foundation-footing-width"]);
    expect(placed.sectionOnly("fd-footings")).toEqual([]);
    expect(worst(placed.section("fd-footings"))).toBe("problem");
    expect(worst(placed.section("fd-elevation"))).toBe("warning");
    expect(worst(placed.section("fd-slab"))).toBeUndefined();
  });
});
