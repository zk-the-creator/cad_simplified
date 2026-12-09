// The geometry functions: one per element kind, each turning a document element into meshes.
// Kinds without an entry here are stored in the document but not drawn yet.
//
// One element can produce several meshes, and they are sorted into layers (userData.layer on every mesh):
//   "finish"     - the finished surfaces, what the House View shows (a wall's body, corner fills, windows,
//                  doors, trim, fixtures)
//   "framing"    - what is inside (studs, plates, headers): shown by the Framing View, hidden otherwise
//   "annotation" - plan marks (a door's swing arc); shown on screen, never exported
//
// Elements hosted on a wall (openings, trim, fixtures) are built in WALL-LOCAL coordinates (see wall.ts) and
// wrapped in a group carrying their wall's transform, so they follow the wall by construction.
import * as THREE from "three";
import type { BuildingDocument, BuildingElement, ElementKind, HostedElement, WallElement } from "../document/types";
import { hostWall, openingsOn } from "../document/host";
import { buildFinishedWall, wallLocalGroup } from "./wall";
import { faceLook, faceOnSide } from "./appearance";
import { buildWallJointMesh, wallJoints } from "./joints";
import { buildOpening, buildSwingMarks } from "./openings";
import { buildWallFraming } from "./framing";
import { documentProblems, type Problem } from "../document/rules";
// ---- hosted builders written by the geo-trim helper ----
import { buildTrim } from "./trim";
import { buildFixture } from "./fixtures";
// --------------------------------------------------------
import { buildFoundation } from "./foundation";
import { buildAccess } from "./foundationAccess";
import { buildSupportMarks } from "./foundationMarks";

export { disposeWallParts, wallLocalGroup, wallPartAt, wallPartGeometry } from "./wall";
export { buildFoundation, perimeterBands, interiorPieces, ventLayout, pavementJoints, GRADE_BAND_WIDTH } from "./foundation";
export { buildAccess } from "./foundationAccess";
export { foundationSection, SECTION_REACH, type FoundationSection, type SectionShape, type SectionKind, type SectionLine, type SectionDim, type SectionWallAbove } from "./foundationSection";

export type ModelLayer = "finish" | "framing" | "annotation";

/** What the top and the ends of a wall show: concrete or block for a masonry core, else the wall's own core material. */
function coreMaterialId(wall: WallElement): string {
  if (wall.framing.core === "poured-concrete") return "lib-concrete";
  if (wall.framing.core === "concrete-block") return "lib-block";
  return wall.materialId;
}

export interface GeometryContext {
  doc: BuildingDocument;
  /** The shared three.js material for a document material id. */
  materialFor(materialId: string): THREE.Material;
}

// The document's problems, worked out once per build (one context is made per rebuild) - a door's swing
// arc is drawn red when the rules flag its sweep.
const problemsOf = new WeakMap<GeometryContext, Problem[]>();

/** What the rules say is wrong with the document this context builds. */
export function contextProblems(ctx: GeometryContext): Problem[] {
  let problems = problemsOf.get(ctx);
  if (!problems) problemsOf.set(ctx, (problems = documentProblems(ctx.doc)));
  return problems;
}

/** True when the rules flag how an opening moves: its leaf or sash sweeps into something, or its pocket is in the way. */
export const movementFlagged = (ctx: GeometryContext, openingId: string): boolean =>
  contextProblems(ctx).some((p) => /^(sweep|pocket)-/.test(p.code) &&
    // (two doors that swing into each other are one problem, filed under the first: both arcs are red)
    (p.elementId === openingId || (p.code.startsWith("sweep-door:") && p.relatedIds?.[0] === openingId)));

export type GeometryBuilder<K extends ElementKind = ElementKind> =
  (element: Extract<BuildingElement, { kind: K }>, ctx: GeometryContext) => THREE.Object3D | null;

const onLayer = <T extends THREE.Object3D>(object: T, layer: ModelLayer): T => {
  object.userData.layer = layer;
  return object;
};

/**
 * Build a hosted element with its own builder (which works in wall-local coordinates) and put the result
 * on its wall. Null when the wall is gone.
 */
function hosted<E extends HostedElement>(element: E, ctx: GeometryContext,
  build: (element: E, wall: WallElement, ctx: GeometryContext) => THREE.Object3D | null, extra?: (element: E, wall: WallElement) => THREE.Object3D | null): THREE.Object3D | null {
  const wall = hostWall(ctx.doc, element);
  if (!wall) return null;
  const object = build(element, wall, ctx);
  if (!object) return null;
  const group = wallLocalGroup(wall);
  group.add(object);
  const more = extra?.(element, wall);
  if (more) group.add(more);
  return onLayer(group, "finish");
}

export const GEOMETRY: { [K in ElementKind]?: GeometryBuilder<K> } = {
  // The wall is built with its openings: its faces have their holes and its cut surfaces show.
  wall: (wall, ctx) => onLayer(buildFinishedWall(wall, ctx.doc, ctx.materialFor(coreMaterialId(wall))), "finish"),
  // An opening also carries its plan marks (swing arc or travel arrow).
  opening: (opening, ctx) => hosted(opening, ctx, buildOpening, (o, wall) => buildSwingMarks(o, wall, movementFlagged(ctx, o.id))),
  trim: (trim, ctx) => hosted(trim, ctx, buildTrim),
  fixture: (fixture, ctx) => hosted(fixture, ctx, buildFixture),
  // A foundation: one named mesh per part (foundation.ts), in its reference story's coordinates.
  foundation: (foundation, ctx) => { const o = buildFoundation(foundation, ctx); return o && onLayer(o, "finish"); },
  // An access or penetration: what fills its cut (the cut itself is made by its foundation's geometry).
  access: (access, ctx) => { const o = buildAccess(access, ctx); return o && onLayer(o, "finish"); },
  // floor, framing (the old stand-alone kind), roof, run: to come.
};

export function buildElement(element: BuildingElement, ctx: GeometryContext): THREE.Object3D | null {
  const builder = GEOMETRY[element.kind] as GeometryBuilder | undefined;
  return builder ? builder(element, ctx) : null;
}

/**
 * Meshes that do not stand for one element of their own: the corner fills between walls (they come from
 * how walls meet), the red support-offset marks where a wall overhangs its foundation edge, and each framed wall's framing (hidden until the Framing View shows it). A framing
 * group carries userData.elementId = its wall's id, so a click on a member finds the wall, and each member
 * its userData.part ("framing:<n>").
 */
export function buildGenerated(ctx: GeometryContext): { object: THREE.Object3D; storyId: string }[] {
  const generated: { object: THREE.Object3D; storyId: string }[] = wallJoints(ctx.doc).map((joint) => {
    // The fill continues the outer faces of the corner, so it takes the look of the first wall's face on that side.
    const wall = ctx.doc.elements.find((e) => e.id === joint.wallIds[0]);
    const look = wall?.kind === "wall" ? faceLook(ctx.doc, faceOnSide(wall, joint.outerSide).face) : null;
    const material = look ? new THREE.MeshStandardMaterial({ color: look.color, name: look.name }) : ctx.materialFor(joint.materialId);
    const mesh = onLayer(buildWallJointMesh(joint, material), "finish");
    mesh.userData.generated = "wallJoint";
    mesh.userData.wallIds = joint.wallIds;
    return { object: mesh, storyId: joint.storyId };
  });
  for (const wall of ctx.doc.elements) {
    if (wall.kind !== "wall") continue;
    const framing = buildWallFraming(wall, openingsOn(ctx.doc, wall.id));
    if (!framing.children.length) continue;
    const group = wallLocalGroup(wall);
    group.name = framing.name;
    group.visible = false; // shown by the Framing View (BuiltModel.setModelView)
    group.userData.generated = "wallFraming";
    group.userData.wallIds = [wall.id];
    group.userData.elementId = wall.id;
    group.add(framing);
    framing.visible = true; // the wrapper carries the visibility, so one switch shows a wall's framing
    generated.push({ object: onLayer(group, "framing"), storyId: wall.storyId });
  }
  // Support alignment: a red mark where a wall overhangs the foundation edge under it (annotations).
  for (const mark of buildSupportMarks(ctx)) generated.push({ object: onLayer(mark.object, "annotation"), storyId: mark.storyId });
  return generated;
}
