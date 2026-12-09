// Where a foundation's own problems (documentProblems with elementId = the foundation: its footprint, the U.S.
// minimums, frost depth, height above grade, headroom, beams near the ground ...) are shown in its pane: always as
// notes at the top, and also in the section they concern - next to the field when one field is clearly the one to
// change (the footing width for "footings need at least 12 in"), at the top of the section otherwise - with a "!"
// flag on that section's head so it shows while folded. Pure (no page), so the mapping can be tested.
import type { FoundationElement } from "../document/types";
import type { Problem } from "../document/rules";
import { FOUNDATION_TYPES } from "../document/foundations";

/** Where a problem belongs in the foundation's pane. */
export interface ProblemPlace {
  /** The folding section ("fd-footings", ...): one of FOUNDATION_SECTIONS. */
  section: string;
  /** The field (its key in foundationFields.ts) the note goes next to, when one is clearly the one to change. */
  field?: string;
  /** The interior support (pier, pad, interior footing) it is about: its row is flagged. */
  support?: string;
}

/** By the problem's code (foundationRules.ts); the codes of one support end in ":<its id>". */
const PLACES: Record<string, (f: FoundationElement) => ProblemPlace> = {
  "foundation-footprint": () => ({ section: "fd-footprint" }),
  "foundation-inside-out": () => ({ section: "fd-footprint" }),
  "foundation-slab": () => ({ section: "fd-slab", field: "slab.thickness" }),
  "foundation-edge-width": () => ({ section: "fd-thickened", field: "edge.width" }),
  "foundation-edge-depth": () => ({ section: "fd-thickened", field: "edge.depth" }),
  // (the frost rule is about the thickened edge on a monolithic slab, the footings otherwise)
  "foundation-frost": (f) => (has(f, "thickenedEdge") ? { section: "fd-thickened", field: "edge.bottom" } : { section: "fd-footings", field: "footing.bottom" }),
  "foundation-wall-thickness": () => ({ section: "fd-wall", field: "wall.thickness" }),
  "foundation-wall-height": () => ({ section: "fd-wall", field: "wall.height" }),
  "foundation-footing-width": () => ({ section: "fd-footings", field: "footing.width" }),
  "foundation-footing-projection": () => ({ section: "fd-footings", field: "footing.width" }),
  // (on a pier-and-beam foundation the footing IS the piers' pads)
  "foundation-footing-thickness": (f) => (f.foundationType === "pier-and-beam" ? { section: "fd-piers", field: "piers.padThickness" } : { section: "fd-footings", field: "footing.thickness" }),
  "foundation-above-grade": () => ({ section: "fd-elevation", field: "grade" }),
  "foundation-crawl-clearance": () => ({ section: "fd-crawlspace", field: "crawl.clearance" }),
  "foundation-crawl-ground": () => ({ section: "fd-crawlspace", field: "crawl.ground" }),
  "foundation-vents": () => ({ section: "fd-crawlspace", field: "vents" }),
  "foundation-basement-grade": () => ({ section: "fd-basement", field: "basement.floor" }),
  "foundation-basement-headroom": () => ({ section: "fd-basement", field: "basement.height" }),
  "foundation-basement-slab": () => ({ section: "fd-basement", field: "basement.floor" }),
  "foundation-pavement-slope": () => ({ section: "fd-pavement", field: "pavement.slope" }),
  "foundation-pavement-joints": () => ({ section: "fd-pavement", field: "pavement.sections" }),
  "foundation-pier-size": () => ({ section: "fd-piers", field: "piers.size" }),
  "foundation-pier-pad": (f) => ({ section: "fd-piers", field: f.foundationType === "crawlspace" ? "piers.crawlPadWidth" : "piers.padWidth" }),
  "foundation-beam-clearance": (f) => ({ section: "fd-piers", field: f.foundationType === "crawlspace" ? "piers.crawlHeight" : "piers.height" }),
};

const has = (f: FoundationElement, feature: keyof (typeof FOUNDATION_TYPES)["basement"]["has"]) => !!FOUNDATION_TYPES[f.foundationType]?.has[feature];

/** Where one of the foundation's problems goes; unknown codes go to the Foundation section (still at the top too). */
export function problemPlace(f: FoundationElement, p: Problem): ProblemPlace {
  const [code, support] = p.code.split(":");
  if (support) {
    // one pier, pad or interior footing: its list (a pier's own size under Piers & Beams, the others under Footings & Supports)
    const onPier = f.piers.positions.some((x) => x.id === support);
    return { section: onPier ? "fd-piers" : "fd-footings", support };
  }
  return PLACES[code]?.(f) ?? { section: "fd-foundation" };
}

/** The foundation's own problems: errors first, then warnings. */
export function ownProblems(problems: Problem[], f: FoundationElement): Problem[] {
  const mine = problems.filter((p) => p.elementId === f.id);
  return [...mine.filter((p) => p.severity === "error"), ...mine.filter((p) => p.severity !== "error")];
}

/** Worst first: "problem" (an error) over "warning". */
export const worst = (list: Problem[]): "problem" | "warning" | undefined =>
  list.some((p) => p.severity === "error") ? "problem" : list.length ? "warning" : undefined;

/** The foundation's problems sorted into its pane: per section, per field (within the section) and per support. */
export interface PlacedProblems {
  all: Problem[];
  /** Where one of them goes. */
  place(p: Problem): ProblemPlace;
  section(name: string): Problem[];
  /** Those of a section that belong to no field of it (shown at the top of the section). */
  sectionOnly(name: string): Problem[];
  field(key: string): Problem[];
  support(id: string): Problem[];
}

export function placeProblems(problems: Problem[], f: FoundationElement): PlacedProblems {
  const all = ownProblems(problems, f);
  const placed = all.map((p) => ({ p, at: problemPlace(f, p) }));
  return {
    all,
    place: (p) => placed.find((x) => x.p === p)?.at ?? problemPlace(f, p),
    section: (name) => placed.filter((x) => x.at.section === name).map((x) => x.p),
    sectionOnly: (name) => placed.filter((x) => x.at.section === name && !x.at.field && !x.at.support).map((x) => x.p),
    field: (key) => placed.filter((x) => x.at.field === key).map((x) => x.p),
    support: (id) => placed.filter((x) => x.at.support === id).map((x) => x.p),
  };
}
