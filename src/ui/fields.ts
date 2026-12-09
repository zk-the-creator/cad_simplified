// Field descriptors: the editable settings of the Property Inspector as data. A field says how to read a
// value from its target (a wall, an opening, a trim run, a fixture ...) and how to change it; the inspector
// draws the matching control (Inspectors.fieldRows) and, with several targets, applies a change to all.
import type { BuildingDocument, FoundationElement, WallElement } from "../document/types";

export interface Option { value: string; label: string }

/** The two faces of a wall, as a drop-down offers them. */
export const FACE_OPTIONS: Option[] = [{ value: "interior", label: "Interior" }, { value: "exterior", label: "Exterior" }];

/** What a field may look at besides its target. */
export interface FieldContext {
  doc: BuildingDocument;
  /** The host wall, for the fields of something hosted on a wall. */
  wall?: WallElement;
  /** The foundation, for the fields of an access or penetration cut into it. */
  foundation?: FoundationElement;
}

interface Common<T> {
  key: string;
  label: string;
  /** Shown only when this is true for every target. */
  when?: (target: T, ctx: FieldContext) => boolean;
  /** A line of explanation under the field (drawn as a note: italic, one size smaller). */
  note?: string | ((target: T, ctx: FieldContext) => string | undefined);
}

/** One of a list: a drop-down. With several targets, only the options they all offer are listed. */
export interface ChoiceField<T> extends Common<T> {
  kind: "choice";
  options: (ctx: FieldContext, target: T) => Option[];
  get: (target: T, ctx: FieldContext) => string;
  set?: (target: T, value: string, ctx: FieldContext) => void;
  /** Turn a choice down with the reason, e.g. "choose Unlisted first." */
  check?: (target: T, value: string, ctx: FieldContext) => string | null;
  /** Choosing the value already shown applies it again (a preset). */
  reapply?: boolean;
}

/** Yes or no: drawn as a two-option drop-down, like the other choices. */
export interface ToggleField<T> extends Common<T> {
  kind: "toggle";
  get: (target: T, ctx: FieldContext) => boolean;
  set: (target: T, value: boolean, ctx: FieldContext) => void;
  check?: (target: T, value: boolean, ctx: FieldContext) => string | null;
  /** Words for true and false (default "Yes" / "No"). */
  words?: [yes: string, no: string];
}

/** A length in meters, typed and shown in the display units. Without `set` it is read-only. */
export interface LengthField<T> extends Common<T> {
  kind: "length";
  get: (target: T, ctx: FieldContext) => number;
  set?: (target: T, meters: number, ctx: FieldContext) => void;
  min?: number;
  max?: number;
  /** Turn a value down with the reason, e.g. "the unit cannot be wider than the rough opening." */
  check?: (target: T, meters: number, ctx: FieldContext) => string | null;
  /** Read-only fields: why, shown on hover. */
  why?: string;
  /**
   * A small size (a trim's height, a frame's width, a layer's thickness): shown and read in inches
   * (metric: millimeters) rather than feet and inches (meters), so 5 1/2" is not 0' 5 1/2" and a bare
   * typed 5 is not 5 ft.
   */
  small?: boolean;
}

/** A plain number; `unit` is shown inside the field after the value ("90°", "35%"). */
export interface NumberField<T> extends Common<T> {
  kind: "number";
  get: (target: T, ctx: FieldContext) => number;
  set?: (target: T, value: number, ctx: FieldContext) => void;
  min: number;
  max: number | ((target: T) => number);
  /** The value must be above `min`, not equal to it. */
  aboveMin?: boolean;
  integer?: boolean;
  unit?: string | ((target: T) => string);
  /** Added to the message when the typed value is refused, e.g. "(1 = natural size)". */
  hint?: string;
  why?: string;
}

/** A color of its own, or "" for the one that follows from the material. */
export interface ColorField<T> extends Common<T> {
  kind: "color";
  get: (target: T, ctx: FieldContext) => string;
  /** The color on show when it has none of its own. */
  shown: (target: T, ctx: FieldContext) => string;
  set: (target: T, value: string, ctx: FieldContext) => void;
}

/** Text: a field when it has `set`, otherwise just shown. */
export interface TextField<T> extends Common<T> {
  kind: "text";
  get: (target: T, ctx: FieldContext) => string;
  set?: (target: T, value: string, ctx: FieldContext) => void;
  /** Turn what was typed down with the reason. */
  check?: (target: T, value: string, ctx: FieldContext) => string | null;
}

export type Field<T> = ChoiceField<T> | ToggleField<T> | LengthField<T> | NumberField<T> | ColorField<T> | TextField<T>;

/** Drop-down options from a catalog: a record of labels, or of entries that have a label. */
export const opts = (record: Record<string, string | { label: string }>): Option[] =>
  Object.entries(record).map(([value, entry]) => ({ value, label: typeof entry === "string" ? entry : entry.label }));

/** The label of a catalog entry, or the key itself if the catalog does not know it. */
export const labelOf = (record: Record<string, string | { label: string }>, key: string): string => {
  const entry = Object.hasOwn(record, key) ? record[key] : undefined;
  return entry === undefined ? key : typeof entry === "string" ? entry : entry.label;
};

/** A foldable pane of fields inside an item (an opening, a trim run ...). */
export interface FieldPane<T> {
  key: string;
  title: string;
  fields: Field<T>[];
  when?: (target: T, ctx: FieldContext) => boolean;
  /** A note at the bottom of the pane. */
  note?: string | ((target: T, ctx: FieldContext) => string | undefined);
}
