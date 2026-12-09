// What the sections of the Property Inspector are built from. The `Inspectors` class (inspectors.ts) is the
// kit: it owns the fold state and the redraw. The section files (wallSections.ts, openingSection.ts,
// trimSection.ts, fixtureSection.ts) only describe their contents with these building blocks, so every
// section looks and behaves the same.
import type { Editor } from "../editor/editor";
import type { BuildingElement, Id, Story } from "../document/types";
import type { Problem } from "../document/rules";
import type { Field, FieldContext, FieldPane, Option } from "./fields";

export const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};

export const ICONS = {
  pencil: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20l1-4.5L16.5 4l3.5 3.5L8.5 19z M14 6.5l3.5 3.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>',
  // a see-through floor, an arrow, and a solid new floor above it (top) or below it (bottom)
  addTop: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 17.5L12 14.5L21 17.5L12 20.5Z" fill="white" opacity="0.45"/><path d="M3 17.5L12 20.5V22.1L3 19.1Z" fill="white" opacity="0.3375"/><path d="M12 20.5L21 17.5V19.1L12 22.1Z" fill="white" opacity="0.24750000000000003"/><path d="M12 17.5V9.8M9.4 12.2L12 9.4l2.6 2.8" fill="none" stroke="white" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><path d="M3 5L12 2L21 5L12 8Z" fill="white" opacity="1"/><path d="M3 5L12 8V9.6L3 6.6Z" fill="white" opacity="0.75"/><path d="M12 8L21 5V6.6L12 9.6Z" fill="white" opacity="0.55"/></svg>',
  addBottom: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5L12 2L21 5L12 8Z" fill="white" opacity="0.45"/><path d="M3 5L12 8V9.6L3 6.6Z" fill="white" opacity="0.3375"/><path d="M12 8L21 5V6.6L12 9.6Z" fill="white" opacity="0.24750000000000003"/><path d="M12 5v8.6M9.4 11.3L12 14l2.6-2.7" fill="none" stroke="white" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><path d="M3 17.5L12 14.5L21 17.5L12 20.5Z" fill="white" opacity="1"/><path d="M3 17.5L12 20.5V22.1L3 19.1Z" fill="white" opacity="0.75"/><path d="M12 20.5L21 17.5V19.1L12 22.1Z" fill="white" opacity="0.55"/></svg>',
  // inside (a house, in the interior color) | the wall | outside (a tree, in the exterior color), and an arrow both ways over the wall
  swapSides: '<svg viewBox="0 0 32 24" aria-hidden="true"><path d="M9 5h14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M20 2.2L23.2 5 20 7.8M12 2.2L8.8 5 12 7.8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><rect x="15" y="9" width="2.2" height="14" rx=".6" fill="currentColor"/><path d="M2.5 16.5L7.5 12l5 4.5" fill="none" stroke="#d9a441" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M4 15.5V22h7v-6.5" fill="#d9a441" opacity=".9"/><circle cx="25" cy="14.5" r="3.6" fill="#3f7fbf"/><rect x="24.2" y="17.5" width="1.6" height="4.5" fill="#3f7fbf"/></svg>',
  // a pipette: the bulb up right, the glass tube down to the tip at the bottom left
  eyedropper: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 6.5l3 3M16 4.5a2.1 2.1 0 0 1 3 0l.5.5a2.1 2.1 0 0 1 0 3L17.5 10 14 6.5z" fill="currentColor" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M15 8.5l-8.5 8.5-1 2.5 2.5-1 8.5-8.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  // a circular arrow: back to how it was
  reset: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12a7 7 0 1 0 2.1-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M6.5 3v4.5H11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  // a plus: add one
  plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>',
  // a cross: take this one away
  cross: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>',
  // (its viewBox is cut close around the can, so the icon fills its button)
  trash: '<svg viewBox="2.5 3 19 18.5" aria-hidden="true"><path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13M10 11v6M14 11v6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  // fold everything: two chevrons closing on a line
  collapseAll: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h16M8 4.5l4 4 4-4M8 19.5l4-4 4 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

/** A "!" mark on a title: something there is wrong (problem, red) or worth a look (warning, amber). */
export type Flag = "problem" | "warning";

/** A row of a "Label: [value]" list; the label may be a node of its own (e.g. a link). */
export type RowItem = [label: string | Node, control: Node, className?: string];

export interface Kit {
  readonly editor: Editor;
  notify(message: string, isError?: boolean): void;
  /** A length in the display units. */
  len(meters: number): string;
  /** A small size in the display units: inches (metric: millimeters). */
  small(meters: number): string;
  /**
   * Call after changing the document in place: records the change (one step of Undo). False when the
   * document's rules refused it - the editor has then put the document back and says why.
   */
  commit(): boolean;
  /** Redraw after a setting of the pane itself changed (nothing in the document did). */
  redraw(): void;
  /** What the document's rules found (errors and warnings), worked out once per redraw. */
  problems(): Problem[];

  /** A section whose title folds it away (open unless the user folded it). `extra` sits at the right end of the title row. */
  collapsible(name: string, title: string, parts: Node[], extra?: HTMLElement, options?: { flag?: Flag; flagTitle?: string }): HTMLElement;
  /** Open these sections (e.g. the ones a preset just changed); the user's other fold choices stay. */
  unfold(names: string[]): void;
  /** A sub-section: a small title with a line to the edge, over a white group box. */
  subsection(name: string, title: string, content: Node[], options?: { note?: string; fold?: string; extraClass?: string; part?: string; flag?: Flag; flagTitle?: string }): HTMLElement;
  /** A link that shows a part of the selected wall (a face, a layer, a framing member - parts.ts) or foundation (a footing, an edge, a pier - foundationParts.ts) on its own. */
  partLink(text: string, part: string, title?: string): HTMLButtonElement;
  /** "Label: [value]" rows; with `pairs`, two of them share each line. */
  rows(items: RowItem[], pairs?: boolean): HTMLElement;
  /** A control for each field, showing the value the targets share ("Mixed" if they differ); `notes` adds notes under a field by its key (e.g. what the rules found about it). */
  fieldRows<T>(targets: T[], fields: Field<T>[], ctx?: FieldContext, notes?: (key: string) => Node[]): HTMLElement;
  /** The control of one field on its own (for a row that is not a "Label: [value]" row). */
  fieldControl<T>(targets: T[], field: Field<T>, ctx?: FieldContext): HTMLElement;
  /** "Label: value" rows that only report: words as text; with a third entry (why it cannot be typed, on hover) a grayed box. */
  reportRows(items: [label: string, value: string, why?: string][]): HTMLElement;
  /** A link (a blue pill) to another object: shows it in the Property Inspector, or does `go` instead. */
  elementLink(element: BuildingElement, go?: () => void): HTMLButtonElement;
  /** A story's tag (a green pill, as in Location): makes that story the active one. */
  storyLink(story: Story): HTMLButtonElement;
  /** A note: italic, one size smaller. `kind` "problem" and "warning" color it. */
  note(text: string, kind?: "problem" | "warning"): HTMLElement;

  /**
   * A foldable entry for one hosted element (an opening, a trim run, a fixture): a chevron that folds its
   * settings out right here, its name as a link to its own pane (the isolated view), an optional extra
   * control and kind tag, and a small delete button at the right. Closed until opened.
   */
  item(id: Id, title: string, content: () => Node[], options?: { flag?: "problem" | "warning"; tag?: string; extra?: Node }): HTMLElement;
  /** Show a hosted element on its own (the isolated view), e.g. one just added. */
  reveal(id: Id): void;
  /** A foldable pane inside an item (open until folded). */
  pane(ownerId: Id, name: string, title: string, content: () => Node[]): HTMLElement;
  /** The panes of a target, each a list of fields; `extra` adds hand-made content to the pane of that key. */
  fieldPanes<T>(ownerId: Id, target: T, panes: FieldPane<T>[], ctx: FieldContext, extra?: Record<string, () => Node[]>): HTMLElement[];

  // Typed fields record their change themselves (apply, then commit); a choice or a color does not: its `apply` calls commit().
  textField(label: string, value: string, apply: (text: string) => void): HTMLInputElement;
  /** @param small a small size: shown and read in inches (metric: millimeters) */
  lengthField(label: string, value: number | null, apply: (meters: number) => void, check?: (meters: number) => string | null, small?: boolean): HTMLInputElement;
  numberField(label: string, value: number | null, apply: (value: number) => void, range: { min: number; max: number; aboveMin?: boolean; integer?: boolean; unit?: string; hint?: string }): HTMLInputElement;
  fixedField(text: string, label: string, why: string): HTMLInputElement;
  choice(label: string, options: Option[], value: string, apply: (value: string) => void, placeholder?: string): HTMLElement;
  colorPicker(label: string, own: string | null, shown: string, apply: (value: string) => void): HTMLElement;
  /** A small square button with an icon (see ICONS). */
  iconButton(icon: string, label: string, onClick: () => void, className?: string): HTMLButtonElement;
}
