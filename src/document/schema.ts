// A description of every element kind and its fields.
// The file validation is driven by this table, so a new kind of element is checked without any
// code written for it there; labels and plurals are used in messages. (The inspector's
// schema-driven rows, propertyRows / attachedRows, also read it but are not shown for now.)
import type { ElementKind } from "./types";

export type FieldType =
  | "text"          // free text
  | "length"        // a number in meters
  | "number"        // a plain number
  | "boolean"
  | "choice"        // one of a fixed list of words
  | "planPoint"     // { x, z }
  | "planPolygon"   // [{ x, z }, ...]
  | "points3"       // [{ x, y, z }, ...]
  | "size2"         // { width, depth }
  | "story"         // id of a story
  | "material"      // id of a material
  | "parent"        // id of the element this one is attached to
  | "system";       // "electrical" | "plumbing"

export interface FieldDef {
  key: string;
  label: string;
  type: FieldType;
  optional?: boolean;
  /** For "length" and "number": "positive" = must be more than 0, "zero" = 0 or more. Default: any number. */
  min?: "positive" | "zero";
  /** For "parent": which kinds may be the parent. */
  parentKinds?: ElementKind[];
  /** For "choice": the allowed words. */
  options?: string[];
  /** For "boolean": words shown instead of true / false. */
  trueLabel?: string;
  falseLabel?: string;
}

export interface KindDef {
  kind: ElementKind;
  label: string;
  plural: string;
  fields: FieldDef[];
}

/** Every element can carry a name the user chose. */
const nameField: FieldDef = { key: "name", label: "Name", type: "text", optional: true };

const slabFields: FieldDef[] = [
  nameField,
  { key: "storyId", label: "Story", type: "story" },
  { key: "footprint", label: "Footprint", type: "planPolygon" },
  { key: "thickness", label: "Thickness", type: "length", min: "positive" },
  { key: "materialId", label: "Material", type: "material" },
];
const hostWallField: FieldDef = { key: "wallId", label: "Host wall", type: "parent", parentKinds: ["wall"] };

export const ELEMENT_KINDS: Record<ElementKind, KindDef> = {
  // A foundation's parts (slab, walls, footings, supports ...) and an access's options are checked in validate.ts.
  foundation: {
    kind: "foundation", label: "Foundation", plural: "Foundations",
    fields: [
      nameField,
      { key: "storyId", label: "Reference story", type: "story" },
      { key: "foundationType", label: "Foundation type", type: "choice", options: ["slab-thickened-edge", "slab-stem-wall", "crawlspace", "basement", "pavement", "pier-and-beam"] },
      { key: "assemblyId", label: "Assembly preset", type: "text" },
      { key: "footprint", label: "Footprint", type: "planPolygon" },
    ],
  },
  access: {
    kind: "access", label: "Access / Penetration", plural: "Access & Penetrations",
    fields: [
      nameField,
      { key: "foundationId", label: "Foundation", type: "parent", parentKinds: ["foundation"] },
      { key: "type", label: "Type", type: "choice", options: ["unlisted", "crawlspace-access", "basement-window", "basement-door", "utility-sleeve"] },
      { key: "distanceAlongEdge", label: "Position along edge", type: "length" },
      { key: "width", label: "Width", type: "length", min: "positive" },
      { key: "height", label: "Height", type: "length", min: "zero" },
      { key: "sillHeight", label: "Sill height", type: "length", min: "zero" },
    ],
  },
  floor: { kind: "floor", label: "Floor", plural: "Floors", fields: slabFields },
  wall: {
    kind: "wall", label: "Wall", plural: "Walls",
    fields: [
      nameField,
      { key: "storyId", label: "Story", type: "story" },
      { key: "start", label: "Start", type: "planPoint" },
      { key: "end", label: "End", type: "planPoint" },
      { key: "height", label: "Height", type: "length", min: "positive" },
      { key: "thickness", label: "Thickness", type: "length", min: "positive" },
      { key: "baseOffset", label: "Base offset", type: "length" },
      { key: "materialId", label: "Material", type: "material" },
      { key: "hot", label: "Hot / cold", type: "boolean", trueLabel: "Hot", falseLabel: "Cold" },
      { key: "wet", label: "Wet / dry", type: "boolean", trueLabel: "Wet", falseLabel: "Dry" },
    ],
  },
  // The three kinds hosted on a wall. Their simple fields are listed here; the options that depend on
  // their type (a window's sashes, a trim's profile...) are checked in validate.ts.
  opening: {
    kind: "opening", label: "Opening", plural: "Openings",
    fields: [
      nameField,
      hostWallField,
      { key: "distanceAlongWall", label: "Position along wall", type: "length", min: "zero" },
      { key: "width", label: "Rough opening width", type: "length", min: "positive" },
      { key: "height", label: "Rough opening height", type: "length", min: "positive" },
      { key: "sillHeight", label: "Sill height", type: "length", min: "zero" },
    ],
  },
  trim: { kind: "trim", label: "Trim", plural: "Trim", fields: [nameField, hostWallField] },
  fixture: {
    kind: "fixture", label: "Fixture", plural: "Fixtures",
    fields: [nameField, hostWallField, { key: "system", label: "System", type: "system" }],
  },
  framing: {
    kind: "framing", label: "Framing", plural: "Framing",
    fields: [
      nameField,
      { key: "wallId", label: "Parent wall", type: "parent", parentKinds: ["wall"] },
      { key: "studSize", label: "Stud size", type: "size2" },
      { key: "spacing", label: "Spacing", type: "length", min: "positive" },
    ],
  },
  roof: {
    kind: "roof", label: "Roof", plural: "Roofs",
    fields: [
      nameField,
      { key: "footprint", label: "Footprint", type: "planPolygon" },
      { key: "eaveElevation", label: "Eave elevation", type: "length" },
      { key: "ridgeDirection", label: "Ridge direction", type: "choice", options: ["x", "z"] },
      { key: "pitch", label: "Pitch (rise / run)", type: "number", min: "zero" },
      { key: "overhang", label: "Overhang", type: "length", min: "zero" },
    ],
  },
  run: {
    kind: "run", label: "Electrical / plumbing run", plural: "Electrical / plumbing runs",
    fields: [
      nameField,
      { key: "system", label: "System", type: "system" },
      { key: "storyId", label: "Story", type: "story", optional: true },
      { key: "points", label: "Points", type: "points3" },
      { key: "size", label: "Diameter / width", type: "length", min: "positive" },
    ],
  },
};

export const SYSTEM_LABELS: Record<string, string> = { electrical: "Electrical", plumbing: "Plumbing" };

/** The kinds that attach to a given kind (openings, trim, fixtures and framing attach to walls). */
export function childKindsOf(kind: ElementKind): KindDef[] {
  return Object.values(ELEMENT_KINDS).filter((def) =>
    def.fields.some((f) => f.type === "parent" && f.parentKinds?.includes(kind)));
}

/** The field that names an element's parent, if its kind has one. */
export function parentFieldOf(kind: ElementKind): FieldDef | undefined {
  return ELEMENT_KINDS[kind].fields.find((f) => f.type === "parent");
}
