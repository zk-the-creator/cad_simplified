import { describe, expect, it } from "vitest";
import { createDocument } from "../document/document";
import { foundationLevels, FOUNDATION_TYPES, newAccess, newFoundation, setAccessType } from "../document/foundations";
import type { FoundationElement, FoundationType } from "../document/types";
import type { Field, FieldContext } from "./fields";
import {
  ACCESS_TYPE_FIELD, accessPanes, assemblyOptions, BASEMENT_FIELDS, ELEVATION_FIELDS, FOOTING_FIELDS, GENERAL_FIELDS, hasFeature, PIER_FIELDS, SLAB_FIELDS,
  THICKENED_EDGE_FIELDS, WALL_FIELDS,
} from "./foundationFields";

const FT = 0.3048, IN = 0.0254;
const rect = (w: number, d: number) => [{ x: 0, z: 0 }, { x: w, z: 0 }, { x: w, z: d }, { x: 0, z: d }];
function make(type: FoundationType) {
  const doc = createDocument();
  const f = newFoundation(doc, doc.stories[0].id, type, rect(30 * FT, 24 * FT));
  return { doc, f, ctx: { doc } as FieldContext };
}
const byKey = <T,>(fields: Field<T>[], key: string) => fields.find((x) => x.key === key)!;
const read = <T,>(field: Field<T>, target: T, ctx: FieldContext) => (field as { get: (t: T, c: FieldContext) => unknown }).get(target, ctx);
const write = <T,>(field: Field<T>, target: T, value: unknown, ctx: FieldContext) => (field as unknown as { set: (t: T, v: unknown, c: FieldContext) => void }).set(target, value, ctx);
const shown = <T,>(fields: Field<T>[], target: T, ctx: FieldContext) => fields.filter((x) => !x.when || x.when(target, ctx)).map((x) => x.key);

describe("a foundation's fields", () => {
  it("say the type with its number, as the Foundation Tool counts them", () => {
    const { f, ctx } = make("crawlspace");
    expect(read(byKey(GENERAL_FIELDS, "type"), f, ctx)).toBe("3 - Crawlspace");
  });
  it("offer every assembly preset, in the order of the types, each with its type's number; choosing one changes the type", () => {
    const options = assemblyOptions();
    const numbers = options.map((o) => Number(o.label.split(" - ")[0]));
    expect(numbers).toEqual([...numbers].sort((a, b) => a - b));
    expect(new Set(numbers)).toEqual(new Set([1, 2, 3, 4, 5, 6]));
    const { f, ctx } = make("slab-thickened-edge");
    const basement = options.find((o) => o.label.startsWith("4 - "))!;
    write(byKey(GENERAL_FIELDS, "assembly"), f, basement.value, ctx);
    expect(f.foundationType).toBe("basement");
  });
  it("show the top that the type has: a slab's top, a foundation wall's top", () => {
    expect(shown(ELEVATION_FIELDS, make("slab-thickened-edge").f, make("slab-thickened-edge").ctx)).toContain("top-slab");
    const basement = make("basement");
    const keys = shown(ELEVATION_FIELDS, basement.f, basement.ctx);
    expect(keys).toContain("top-wall");
    expect(keys).not.toContain("top-slab");
  });
  it("show elevations from the datum and write them back relative to the story; grade stays absolute", () => {
    const { doc, f, ctx } = make("crawlspace");
    doc.stories[0].baseElevation = 2;
    const top = byKey(ELEVATION_FIELDS, "top-wall");
    expect(read(top, f, ctx)).toBeCloseTo(2 + f.elevation.verticalOffset);
    write(top, f, 2.1, ctx);
    expect(foundationLevels(doc, f).wallTop).toBeCloseTo(2.1);
    write(byKey(ELEVATION_FIELDS, "grade"), f, 1.5, ctx);
    expect(f.elevation.grade).toBeCloseTo(1.5);
    expect(foundationLevels(doc, f).grade).toBeCloseTo(1.5);
  });
  it("keep the slab's top where it is when its thickness changes (the underside moves)", () => {
    const { doc, f, ctx } = make("slab-thickened-edge");
    const before = foundationLevels(doc, f);
    write(byKey(SLAB_FIELDS, "slab.thickness"), f, 6 * IN, ctx);
    const after = foundationLevels(doc, f);
    expect(after.slabTop).toBeCloseTo(before.slabTop!);
    expect(after.slabBottom).toBeCloseTo(before.slabTop! - 6 * IN);
  });
  it("read the sizes of concrete members in inches, elevations in feet and inches", () => {
    const small = (x: Field<FoundationElement>) => x.kind === "length" && x.small === true;
    for (const [fields, key] of [[SLAB_FIELDS, "slab.thickness"], [WALL_FIELDS, "wall.thickness"], [FOOTING_FIELDS, "footing.width"], [FOOTING_FIELDS, "footing.thickness"],
      [THICKENED_EDGE_FIELDS, "edge.width"], [THICKENED_EDGE_FIELDS, "edge.depth"], [PIER_FIELDS, "piers.size"]] as const) expect(small(byKey(fields, key)), key).toBe(true);
    for (const [fields, key] of [[SLAB_FIELDS, "slab.top"], [WALL_FIELDS, "wall.top"], [WALL_FIELDS, "wall.height"], [BASEMENT_FIELDS, "basement.floor"], [ELEVATION_FIELDS, "grade"]] as const) expect(small(byKey(fields, key)), key).toBe(false);
  });
  it("know which parts a type has", () => {
    expect(hasFeature(make("pavement").f, "wall")).toBe(false);
    expect(hasFeature(make("basement").f, "wall")).toBe(true);
    for (const type of Object.keys(FOUNDATION_TYPES) as FoundationType[]) expect(hasFeature(make(type).f, "slab")).toBe(FOUNDATION_TYPES[type].has.slab);
  });
});

describe("an access's fields", () => {
  it("offer the walls' edges and the slab where the foundation has them", () => {
    const basement = make("basement");
    const a = newAccess(basement.doc, basement.f.id, { edgeId: basement.f.footprint[0].edgeId }, { distanceAlongEdge: 2, width: 0.8, height: 0.5, sillHeight: 1.5 });
    const host = accessPanes(a)[0].fields.find((x) => x.key === "host")!;
    if (host.kind !== "choice") throw new Error("the host is a choice");
    const options = host.options(basement.ctx, a).map((o) => o.value);
    expect(options).toContain(basement.f.footprint[0].edgeId);
    expect(options).toContain("slab");
    const slab = make("slab-thickened-edge");
    const b = newAccess(slab.doc, slab.f.id, { slab: true }, { point: { x: 2, z: 2 }, width: 0.1 });
    const slabHost = accessPanes(b)[0].fields.find((x) => x.key === "host")!;
    if (slabHost.kind !== "choice") throw new Error("the host is a choice");
    expect(slabHost.options(slab.ctx, b).map((o) => o.value)).toEqual(["slab"]);
  });
  it("turn down a basement window through the slab, with the reason", () => {
    const { doc, f, ctx } = make("basement");
    const a = newAccess(doc, f.id, { slab: true }, { point: { x: 2, z: 2 }, width: 0.1 });
    if (ACCESS_TYPE_FIELD.kind !== "choice") throw new Error("a choice");
    expect(ACCESS_TYPE_FIELD.check!(a, "basement-window", ctx)).toMatch(/foundation wall/);
    expect(ACCESS_TYPE_FIELD.check!(a, "utility-sleeve", ctx)).toBeNull();
  });
  it("always show Position & Dimensions first, then the type's own pane", () => {
    const { doc, f } = make("crawlspace");
    const a = newAccess(doc, f.id, { edgeId: f.footprint[1].edgeId }, { distanceAlongEdge: 2, width: 24 * IN, height: 16 * IN, sillHeight: 0.3 });
    expect(accessPanes(a).map((p) => p.key)).toEqual(["position"]);
    setAccessType(doc, a, "crawlspace-access");
    expect(accessPanes(a).map((p) => p.title)).toEqual(["Position & Dimensions", "Crawlspace Access"]);
  });
  it("keep a sleeve round: a new width is its diameter", () => {
    const { doc, f, ctx } = make("basement");
    const a = newAccess(doc, f.id, { edgeId: f.footprint[0].edgeId }, { distanceAlongEdge: 2, width: 4 * IN, height: 4 * IN, sillHeight: 1 });
    setAccessType(doc, a, "utility-sleeve");
    const width = accessPanes(a)[0].fields.find((x) => x.key === "width")!;
    write(width, a, 6 * IN, ctx);
    expect(a.utilitySleeve!.diameter).toBeCloseTo(6 * IN);
    expect(a.height).toBeCloseTo(6 * IN);
  });
});
