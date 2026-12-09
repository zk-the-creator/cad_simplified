import { describe, expect, it } from "vitest";
import { createDocument } from "../document/document";
import { applyFoundationAssembly, FOUNDATION_ASSEMBLIES, newAccess, newFoundation, footprintEdges } from "../document/foundations";
import type { FoundationType } from "../document/types";
import { changedSections, pavementReport, unlistedNote } from "./foundationSection";
import { PIER_FIELDS, topNote } from "./foundationFields";

const FT = 0.3048, IN = 0.0254;
const rect = (w: number, d: number) => [{ x: 0, z: 0 }, { x: w, z: 0 }, { x: w, z: d }, { x: 0, z: d }];
function make(type: FoundationType) {
  const doc = createDocument();
  const f = newFoundation(doc, doc.stories[0].id, type, rect(30 * FT, 24 * FT));
  return { doc, f };
}
const presetOf = (type: FoundationType, not?: string) => Object.entries(FOUNDATION_ASSEMBLIES).find(([id, a]) => a.type === type && id !== not)![0];

describe("choosing another assembly preset", () => {
  it("opens the sections whose values it changed, and only those the foundation shows", () => {
    const { doc, f } = make("slab-stem-wall");
    const before = structuredClone(f);
    applyFoundationAssembly(f, presetOf("crawlspace"), doc);
    const open = changedSections(before, f);
    // a new type: its walls, footings, its own section and its piers - not a slab it no longer has
    expect(open).toEqual(expect.arrayContaining(["fd-wall", "fd-footings", "fd-crawlspace", "fd-piers"]));
    expect(open).not.toContain("fd-slab");
    expect(open).not.toContain("fd-basement");
  });
  it("opens nothing when nothing changed", () => {
    const { doc, f } = make("basement");
    applyFoundationAssembly(f, f.assemblyId, doc);
    const before = structuredClone(f);
    applyFoundationAssembly(f, f.assemblyId, doc);
    expect(changedSections(before, f)).toEqual([]);
  });
  it("within a type, opens just what differs", () => {
    const { doc, f } = make("slab-thickened-edge");
    const before = structuredClone(f);
    f.thickenedEdge.depth += 2 * IN;
    expect(changedSections(before, f)).toEqual(["fd-thickened"]);
    void doc;
  });
});

describe("an unlisted cut's note", () => {
  it("offers through the slab only what fits there (a utility sleeve)", () => {
    const { doc, f } = make("slab-thickened-edge");
    const a = newAccess(doc, f.id, { slab: true }, { point: { x: 8 * FT, z: 8 * FT }, width: 6 * IN });
    const note = unlistedNote(f, a);
    expect(note).toContain("through the slab");
    expect(note).toContain("Utility Sleeve");
    expect(note).not.toMatch(/window|door|crawlspace/i);
  });
  it("lists what fits in a foundation wall", () => {
    const { doc, f } = make("basement");
    const e = footprintEdges(f)[0];
    const a = newAccess(doc, f.id, { edgeId: e.id }, { distanceAlongEdge: 8 * FT, width: 3 * FT, height: 2 * FT, sillHeight: 4 * FT });
    const note = unlistedNote(f, a);
    expect(note).toContain("in the foundation wall");
    expect(note).toMatch(/basement window/);
  });
});

describe("a pavement's report", () => {
  it("writes its thickness, slope and fall", () => {
    const { f } = make("pavement");
    f.pavement.slope = 0.02;
    const kit = { len: (m: number) => `${(m / IN).toFixed(1)} in`, small: (m: number) => `${Math.round(m / IN)} in` };
    const rows = Object.fromEntries(pavementReport(kit, f).map(([k, v]) => [k, v]));
    expect(rows.Thickness).toBe(kit.small(f.slab.thickness));
    expect(rows.Slope).toBe("2 %");
    expect(Number.parseFloat(rows.Fall)).toBeGreaterThan(0);
  });
});

describe("the elevation notes", () => {
  it("say a top is above the datum, where the story's floor is, and how it relates to Vertical offset", () => {
    const { doc, f } = make("slab-thickened-edge");
    doc.stories[0].baseElevation = 1;
    const note = topNote(f, doc);
    expect(note).toMatch(/zero level \(the datum\)/);
    expect(note).toContain(doc.stories[0].name);
    expect(note).toMatch(/Vertical offset/);
  });
});

describe("a crawlspace's piers", () => {
  it("show their height and pads as following from the crawlspace (read-only), girders instead of beams", () => {
    const { doc, f } = make("crawlspace");
    const ctx = { doc };
    const shown = PIER_FIELDS.filter((x) => !x.when || x.when(f, ctx));
    const keys = shown.map((x) => x.key);
    expect(keys).toEqual(expect.arrayContaining(["piers.crawlHeight", "piers.crawlPadWidth", "piers.girderWidth"]));
    expect(keys).not.toContain("piers.height");
    expect(keys).not.toContain("piers.padWidth");
    for (const x of shown.filter((x) => /crawl/.test(x.key))) expect("set" in x && x.set).toBeFalsy();
    const pb = make("pier-and-beam");
    expect(PIER_FIELDS.filter((x) => !x.when || x.when(pb.f, { doc: pb.doc })).map((x) => x.key)).toEqual(expect.arrayContaining(["piers.height", "piers.padWidth", "piers.beamDepth"]));
  });
});
