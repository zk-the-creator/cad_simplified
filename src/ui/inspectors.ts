// The right-hand pane.
//   Property Inspector - everything about the selected object: its name, where it sits in the structure,
//                        its position and size, and - for walls - every section of the wall: type and
//                        assembly, framing, faces, boundaries, openings, trim, connections and fixtures.
//                        Changes made here apply to every selected wall at once.
//   Active Story       - which floor is being edited and where new objects will start: the story
//                        drop-down, add / delete, the story's details, and which stories are shown.
// A hosted element of a wall (an opening, a trim run, a fixture) that has the focus - clicked in the view, just
// made by a tool, or its name clicked in the wall's lists - is shown on its own: its heading and location, and
// one section, Details, with everything its item in the wall's list would hold (drawIsolated).
// Both are rebuilt from the document each time it changes. This class is also the "kit" (kit.ts) the
// section files build with: it owns the building blocks (sections, sub-sections, rows, fields, foldable
// items and panes), the fold state, and the redraw. What is IN each section is data: the field lists in
// wallFields.ts, openingFields.ts, trimFields.ts and fixtureFields.ts.
// A foundation gets its own sections (foundationSection.ts); an access cut into it is shown on its own like an
// opening, and a part of it (a footing, the wall along one edge, a pier ...) like a part of a wall.
// The schema-driven rows (propertyRows, attachedRows) are kept but not shown.
import * as THREE from "three";
import { VISIBILITY_LABELS, type Editor, type StoryVisibility } from "../editor/editor";
import type { AccessElement, BuildingElement, FoundationElement, HostedElement, Id, Story, WallElement } from "../document/types";
import { hostWall, isHosted } from "../document/host";
import { CORE_TYPES, STUD_SIZES, swapOrientation } from "../document/wallTypes";
import { assemblyOf, LAYER_ROLE_LABELS, wallLayers } from "../document/assemblies";
import { documentProblems, type Problem } from "../document/rules";
import { DIMENSION_FIELDS, FRAMING_FIELDS, OPENING_FIELDS, PLACEMENT_FIELDS, TEXTURE_ANGLE_NOTE, TYPE_FIELDS, faceFields, inchText } from "./wallFields";
import {
  FRAMING_ROLE_LABELS, PART_KINDS, framingMembers, layerSpan, memberGroups, memberOrdinal, nominalSize, parsePart, partName, partTitle, type WallPart,
} from "./parts";
import type { Field, FieldContext, FieldPane, Option } from "./fields";
import { boundariesSection, boundaryContent, connectionsSection, layersBlock, regionsBlock } from "./wallSections";
import { openingContent, openingTag, openingsSection } from "./openingSection";
import { trimContent, trimSection } from "./trimSection";
import { fixtureContent, fixturesSection } from "./fixtureSection";
import { accessContent, foundationPartContent, FOUNDATION_SECTIONS, foundationSections, wallSupportRows } from "./foundationSection";
import { FOUNDATION_PART_KINDS, parseFoundationPart, type FoundationPart } from "./foundationParts";
import { footprintEdges, padPier } from "../document/foundations";
import {
  addStoryAtBottom, addStoryOnTop, childrenOf, displayName, elementsInStory, getElement, getMaterial, getStory, locationOf, removeElement, removeStory,
  setStoryWallHeight, storiesInOrder, systemOf,
} from "../document/document";
import { canMove, jointsOf, moveElement, moveJointTo, setWallRotation, wallCenter, wallRotation } from "../document/move";
import { ELEMENT_KINDS, SYSTEM_LABELS, childKindsOf } from "../document/schema";
import type { BuiltModel } from "../scene/modelBuilder";
import { formatLength, formatSmallLength, parseLength, parseSmallLength } from "../units";
import { CHEVRON, dropdown } from "./dropdown";
import { confirmPane } from "./modal";
import { el, ICONS, type Flag, type Kit, type RowItem } from "./kit";

type Row = [label: string | Node, value: string | Node];

/** An element shown on its own in its owner's place: hosted on a wall, or an access cut into a foundation. */
type Component = HostedElement | AccessElement;
/** The folding sections of the Property Inspector, by the kind of element each one lists. */
const SECTION_OF: Record<string, string> = { opening: "openings", trim: "trim", fixture: "fixtures", access: "fd-access" };
/** An access's kind tag: short, as its name already says the type ("Basement Window 2" - Window). */
const ACCESS_TAGS: Record<AccessElement["type"], string> = {
  "unlisted": "Access", "crawlspace-access": "Access", "basement-window": "Window", "basement-door": "Door", "utility-sleeve": "Sleeve",
};
/** The kind tag in a component's heading: a window is a "Window", not just an "Opening"; a utility sleeve a "Sleeve". */
const kindTag = (element: Component): string =>
  element.kind === "opening" ? openingTag(element)
    : element.kind === "access" ? ACCESS_TAGS[element.type] ?? ELEMENT_KINDS.access.label
    : ELEMENT_KINDS[element.kind].label;
/** Every folding section (and folding sub-section) of the Property Inspector: what "Collapse all" folds there. */
const ALL_SECTIONS = ["placement", "assembly", "framing", "framing-opening", "faces", "boundaries", "openings", "trim", "connections", "fixtures", ...FOUNDATION_SECTIONS];
/** The sections open at first: a wall's Position & Dimensions, a foundation's Foundation section. */
const OPEN_AT_FIRST = ["placement", "fd-foundation"];
/** The folding sub-sections of the Active Story pane (open until folded): what "Collapse all" folds there. */
const STORY_SECTIONS = ["story-details", "story-visibility"];
/** Where the link back from a part's own pane lands in the wall's pane: the block that lists that part. */
const PART_HOME: Record<WallPart["kind"], (part: WallPart) => string> = {
  face: (part) => `[data-group="faces"] [data-face="${part.kind === "face" ? part.role : ""}"]`,
  layer: () => '[data-group="assembly"] [data-group="layers"]',
  framing: () => '[data-group="framing"] [data-group="members"]',
};
/** "2x4" -> "2 × 4", as the drop-downs write lumber sizes. */
const timesSign = (size: string) => size.replace(/(\d)x(\d)/g, "$1 \u00d7 $2");

/** How far from the origin (in meters) a typed coordinate may go. */
const SITE_LIMIT = 10000;

const trim = (n: number, decimals: number) => String(Number(n.toFixed(decimals)) || 0);

export class Inspectors implements Kit {
  private propertiesBody: HTMLElement;
  private storyBody: HTMLElement;
  /** Goes up whenever the document is swapped for another one; a field made before that must not write into the old one. */
  private generation = 0;

  constructor(
    private root: HTMLElement,
    readonly editor: Editor,
    private built: () => BuiltModel,
    readonly notify: (message: string, isError?: boolean) => void,
  ) {
    this.propertiesBody = root.querySelector("#pane-properties .pane-body")!;
    this.storyBody = root.querySelector("#pane-story .pane-body")!;

    // Layout: "split" shows both panes, half each; "tabs" shows one at a time.
    root.querySelector("#inspector-swap")!.addEventListener("click", () =>
      this.setLayout(root.classList.contains("layout-split") ? "tabs" : "split"));
    root.querySelectorAll<HTMLButtonElement>(".tab").forEach((tab) =>
      tab.addEventListener("click", () => this.showTab(tab.dataset.tab!)));
    // "Collapse all": made here and set to the right of the layout button, which it matches.
    const collapse = el("button", "icon-button small");
    collapse.type = "button";
    collapse.id = "inspector-collapse";
    collapse.title = "Collapse all sections";
    collapse.setAttribute("aria-label", "Collapse all sections");
    collapse.innerHTML = ICONS.collapseAll;
    collapse.addEventListener("click", () => { this.collapseAll(); collapse.blur(); });
    root.querySelector("#inspector-swap")!.after(collapse);
    this.setLayout("tabs");
    this.showTab("properties");
    // The spacer that keeps the view still after a section is folded (see renderProperties) gives way as the
    // user scrolls back up: it is only ever as tall as the scroll position needs.
    this.propertiesBody.addEventListener("scroll", () => {
      const body = this.propertiesBody, spacer = body.querySelector<HTMLElement>(".scroll-keeper");
      if (!spacer) return;
      // (how far the pane could scroll without the spacer; negative when the contents are shorter than the pane)
      const natural = this.contentHeight(body) - body.clientHeight;
      const need = body.scrollTop <= 0 ? 0 : Math.max(0, body.scrollTop - natural);
      if (need <= 0) spacer.remove(); else if (need < spacer.offsetHeight) spacer.style.height = `${need}px`;
    });
  }

  setLayout(layout: "split" | "tabs") {
    this.root.classList.toggle("layout-split", layout === "split");
    this.root.classList.toggle("layout-tabs", layout === "tabs");
    this.root.dataset.layout = layout;
  }

  private showTab(name: string) {
    this.root.dataset.tab = name;
    this.root.querySelectorAll<HTMLButtonElement>(".tab").forEach((tab) => {
      const on = tab.dataset.tab === name;
      tab.classList.toggle("active", on);
      tab.setAttribute("aria-selected", String(on));
    });
  }

  len(meters: number): string { return formatLength(meters, this.editor.units); }
  small(meters: number): string { return formatSmallLength(meters, this.editor.units); }

  /**
   * "Collapse all": fold everything that folds in what is showing - the tab in front, or both panes of the split
   * layout. In the wall's pane that is every section and every item; in the pane of an element or part shown on
   * its own, the panes inside Details (Details itself is that view, so it stays); in Active Story, its sub-sections.
   */
  private collapseAll() {
    const split = this.root.classList.contains("layout-split"), tab = this.root.dataset.tab;
    if (split || tab === "properties") {
      if (this.isolated() || this.isolatedPart() || this.isolatedFoundationPart()) for (const key of this.drawnPanes) this.collapsed.add(key);
      else {
        for (const name of ALL_SECTIONS) this.collapsed.add(name);
        this.opened.clear();
      }
    }
    if (split || tab === "story") for (const name of STORY_SECTIONS) this.collapsed.add(name);
    // Unlike folding one section (where the view is kept still), everything is now a short list of titles: show it from the top.
    this.renderProperties();
    this.propertiesBody.querySelector(".scroll-keeper")?.remove();
    this.propertiesBody.scrollTop = 0;
    this.renderStory();
  }

  /** Something was folded or opened: redraw both panes, keeping the Property Inspector's view where it is. */
  private refold() {
    this.renderProperties(true);
    this.renderStory();
  }

  /** The document was replaced (undo, redo, load): drop any half-typed field and show the new state. */
  cancelEdits() {
    this.generation++;
    const active = document.activeElement;
    if (active instanceof HTMLElement && this.root.contains(active)) active.blur();
    this.renderProperties();
    this.renderStory();
  }

  render() {
    // Leave a field alone while the user is typing in it.
    if (!this.propertiesBody.contains(document.activeElement) || !(document.activeElement instanceof HTMLInputElement)) this.renderProperties();
    if (!this.storyBody.contains(document.activeElement) || !(document.activeElement instanceof HTMLInputElement)) this.renderStory();
  }

  /** A text field that commits on Enter or when it loses focus, and goes back on Esc. */
  private field(value: string, commit: (text: string) => void, label: string): HTMLInputElement {
    const input = el("input", "field");
    input.type = "text";
    input.value = value;
    input.spellcheck = false;
    input.autocomplete = "off";
    input.setAttribute("aria-label", label);
    let done = false;
    const generation = this.generation;
    const finish = (save: boolean) => {
      if (done) return;
      done = true;
      if (generation !== this.generation) return; // the document this field belonged to is gone
      const text = input.value.trim();
      input.blur();
      if (save && text !== value) commit(text); else this.render();
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); finish(true); }
      else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish(false); }
      else if (e.key === "Tab") {
        // Tab / Shift + Tab: apply, then carry on in the next (previous) field of the same pane - found again by its
        // place in the pane, since applying redraws the pane.
        const pane = input.closest(".pane-body");
        if (!pane) return;
        const fields = () => [...pane.querySelectorAll<HTMLInputElement>("input.field:not(:disabled)")];
        const index = fields().indexOf(input) + (e.shiftKey ? -1 : 1);
        if (index < 0 || index >= fields().length) return;
        e.preventDefault();
        finish(true);
        const next = fields()[index];
        if (next) { next.focus(); next.select(); }
      }
    });
    input.addEventListener("blur", (e) => {
      // Committing redraws the pane. If the focus left because a button in the pane is being clicked,
      // let that click land first - otherwise the button would be replaced under the mouse and the click lost.
      const to = e.relatedTarget;
      if (to instanceof HTMLElement && this.root.contains(to) && to.closest("button")) {
        document.addEventListener("click", () => setTimeout(() => finish(true), 0), { once: true, capture: true });
        setTimeout(() => finish(true), 500);
      } else finish(true);
    });
    return input;
  }

  /** A clickable name that leads somewhere: to another object, or to a story. */
  private link(text: string, title: string, go: () => void, kind: "element" | "story"): HTMLButtonElement {
    return this.makeLink(text, title, go, kind);
  }

  /** A story's tag, as in Location: makes that story the active one. */
  storyLink(story: Story): HTMLButtonElement {
    const b = this.link(story.name, `Make ${story.name} the active story`, () => this.editor.setActiveStory(story.id), "story");
    b.dataset.storyId = story.id;
    return b;
  }

  private makeLink(text: string, title: string, go: () => void, kind: "element" | "story"): HTMLButtonElement {
    const button = el("button", `link ${kind}`, text);
    button.type = "button";
    button.title = title;
    button.addEventListener("click", go);
    return button;
  }

  elementLink(element: BuildingElement, go: () => void = () => this.editor.select(element.id)): HTMLButtonElement {
    const b = this.link(displayName(element), `Show ${displayName(element)} in the Property Inspector`, go, "element");
    b.dataset.elementId = element.id;
    return b;
  }

  // ----- Property Inspector -----

  /** Sections that are folded away: all but Position & Dimensions at first; the user's choices are remembered while the editor is open. */
  private collapsed = new Set<string>(ALL_SECTIONS.filter((name) => !OPEN_AT_FIRST.includes(name)));
  /** Items (one per hosted element) whose settings are folded out in a wall's lists: all closed at first. Keys: "item:<id>". (The panes inside them are open until folded: "pane:<id>:<name>" in `collapsed`.) */
  private opened = new Set<string>();

  /**
   * What the pane showed at the last redraw: the selection, and the component shown on its own if any.
   * A redraw of the same view keeps the scroll position; a fresh view starts at the top (or where it was).
   */
  private shownView = "";
  /** Where the wall's pane was scrolled to when a component of it took the pane over; put back when the wall comes back. */
  private wallScrollTop = 0;
  /** Set by the link back from a component's pane: the item to bring into view once the wall's pane is drawn. */
  private pendingReveal: string | null = null;
  /** What the document's rules found, worked out once per redraw. */
  private problemCache: Problem[] | null = null;
  /** The fold keys of the item panes drawn at the last redraw (what "Collapse all" folds in an element's or part's own pane). */
  private drawnPanes: string[] = [];

  /**
   * Redraw the Property Inspector.
   * @param keepView a section was just folded or opened: keep what the user is looking at where it is. If the
   *   contents became too short to scroll that far, an invisible spacer at the bottom makes up the difference;
   *   it shrinks as the user scrolls back up (see the scroll listener in the constructor) and is gone at the top.
   *   The spacer is always worked out from the scroll position, so folding and opening again cannot pile it up.
   */
  private renderProperties(keepView = false) {
    const body = this.propertiesBody;
    const top = body.scrollTop;
    const ownPart = this.isolatedPart(), foundationPart = this.isolatedFoundationPart();
    const view = `${this.editor.selectedIds.join(",")}|${this.isolated()?.id ?? (ownPart ? partName(ownPart.part) : foundationPart ? foundationPart.name : "")}`, was = this.shownView;
    this.shownView = view;
    this.problemCache = null;
    this.drawProperties();
    if (view !== was) { this.placeFreshView(was, top); return; }
    if (!keepView && body.querySelector(".scroll-keeper") === null) return;
    // The spacer is only for the case where the pane would stop scrolling altogether (and so jump to its top):
    // while the contents are still longer than the pane, nothing is added and the browser settles the view.
    const content = this.contentHeight(body);
    const lack = top - (content - body.clientHeight);
    if (lack > 0 && content <= body.clientHeight) {
      const spacer = el("div", "scroll-keeper");
      spacer.style.height = `${lack}px`;
      body.appendChild(spacer);
    }
    body.scrollTop = top;
  }

  /**
   * The pane shows something new: another object, a component on its own, or its wall again. A new object
   * starts at the top. A component's pane starts at the top too, remembering where the wall's pane was; the
   * wall's pane comes back where it was - or, by the link back from the component's pane, at the component's item.
   */
  private placeFreshView(was: string, top: number) {
    const body = this.propertiesBody;
    const [wasSelection, wasIsolated] = was.split("|");
    const [selection, isolated] = this.shownView.split("|");
    const sameWall = selection === wasSelection;
    if (isolated) this.wallScrollTop = !sameWall ? 0 : wasIsolated ? this.wallScrollTop : top;
    const reveal = this.pendingReveal;
    this.pendingReveal = null;
    if (reveal && !isolated) { this.revealItem(reveal); return; }
    body.scrollTop = !isolated && wasIsolated && sameWall ? this.wallScrollTop : 0;
  }

  /** Scroll the wall's pane to the top of the section an item is in; if the item is further down than that shows, to the item itself. */
  private revealItem(itemSelector: string) {
    const body = this.propertiesBody;
    const item = body.querySelector<HTMLElement>(itemSelector);
    const section = item?.closest<HTMLElement>(".fold");
    if (!item || !section) { body.scrollTop = 0; return; }
    const place = (e: HTMLElement) => e.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop;
    body.scrollTop = place(section);
    if (place(item) + 24 > body.scrollTop + body.clientHeight) body.scrollTop = place(item) - 8;
  }


  /** Redraw after a setting of this pane itself changed (nothing in the document did), keeping the view where it is. */
  redraw() { this.renderProperties(true); }

  problems(): Problem[] { return (this.problemCache ??= documentProblems(this.editor.doc)); }

  commit(): boolean {
    const ok = this.editor.documentChanged();
    if (!ok) this.renderProperties(true); // the document was put back: show it as it is
    return ok;
  }

  /** The real height of a pane's contents without the spacer (scrollHeight cannot be used: it never reads less than the pane's own height). */
  private contentHeight(body: HTMLElement): number {
    const last = [...body.children].filter((c) => !c.classList.contains("scroll-keeper")).pop() as HTMLElement | undefined;
    if (!last) return 0;
    return last.getBoundingClientRect().bottom - body.getBoundingClientRect().top + body.scrollTop + parseFloat(getComputedStyle(body).paddingBottom);
  }

  private drawProperties() {
    const body = this.propertiesBody;
    body.replaceChildren();
    this.drawnPanes = [];
    const selected = this.editor.selectedElements;
    if (!selected.length) { body.appendChild(el("p", "empty note", "Nothing selected. Choose the Selector Tool and click an object.")); return; }
    const isolated = this.isolated();
    if (isolated) { this.drawIsolated(isolated); return; }
    const ownPart = this.isolatedPart();
    if (ownPart) { this.drawPart(ownPart.wall, ownPart.part, ownPart.title); return; }
    const foundationPart = this.isolatedFoundationPart();
    if (foundationPart) { this.drawFoundationPart(foundationPart.foundation, foundationPart.part, foundationPart.title, foundationPart.name); return; }
    const single = selected.length === 1 ? selected[0] : null;
    body.appendChild(single ? this.heading(single) : this.multiHeading(selected));
    body.appendChild(this.locationSection(selected));
    const placement = this.placementSection(selected);
    if (placement) body.appendChild(placement);

    // The wall sections. With several walls selected, the ones about the wall as a whole show what the walls
    // share; what is hosted on a wall (openings, trim, fixtures) is listed for a single wall only.
    const walls = selected.filter((e): e is WallElement => e.kind === "wall");
    if (walls.length && walls.length === selected.length) {
      const wall = walls.length === 1 ? walls[0] : null;
      body.appendChild(this.collapsible("assembly", "Wall Type & Assembly", [
        this.subsection("type", "Type", [this.fieldRows(walls, TYPE_FIELDS)]),
        layersBlock(this, walls),
      ]));
      const framingParts: Node[] = [this.subsection("studs", "Core & Studs", [this.fieldRows(walls, FRAMING_FIELDS)])];
      if (walls.every((w) => CORE_TYPES[w.framing.core].studs)) framingParts.push(this.subsection("framing-opening", "Opening", [this.fieldRows(walls, OPENING_FIELDS)], { fold: "framing-opening" }));
      else framingParts.push(el("p", "note", walls.length === 1 || walls.every((w) => !CORE_TYPES[w.framing.core].studs)
        ? "A concrete core has no studs, plates or opening framing."
        : "Some of the selected walls have a concrete core, so the stud settings are hidden; select only framed walls to change them."));
      if (wall && CORE_TYPES[wall.framing.core].studs) framingParts.push(this.membersBlock(wall));
      body.appendChild(this.collapsible("framing", "Framing", framingParts));
      body.appendChild(this.facesSection(walls));
      body.appendChild(boundariesSection(this, walls));
      if (wall) body.appendChild(openingsSection(this, wall));
      if (wall) body.appendChild(trimSection(this, wall));
      body.appendChild(connectionsSection(this, walls));
      if (wall) body.appendChild(fixturesSection(this, wall));
    }
    // The foundation sections: for several foundations only what they share, nothing type-specific.
    const foundations = selected.filter((e): e is FoundationElement => e.kind === "foundation");
    if (foundations.length && foundations.length === selected.length) body.append(...foundationSections(this, foundations));
    if (single && !this.built().objects.get(single.id)) body.appendChild(el("p", "empty note", "This kind of object is not drawn yet."));
    // The schema-driven "Properties" (hot/cold, wet/dry, ...) and "Attached to this ..." lists are kept
    // (propertyRows, attachedRows) but not shown for now.
  }

  /** The hosted element shown on its own: the editor's focused component, when it belongs to the single selected wall. */
  private isolated(): Component | null {
    const component = this.editor.component;
    if (component?.kind === "access") return this.editor.selectedId === component.foundationId ? component : null;
    return component && isHosted(component) && this.editor.selectedId === component.wallId ? component : null;
  }

  /**
   * A hosted element on its own: its heading (with its kind), Location ("Wall 3 -> Story 1": the wall link leads back
   * to the wall's pane with this element's item open) and one section, Details, holding exactly what its item in the
   * wall's list holds - no name link, no delete button. The wall's own fold state is left alone for its return.
   */
  private drawIsolated(element: Component) {
    const body = this.propertiesBody;
    body.appendChild(this.heading(element, kindTag(element)));
    body.appendChild(this.locationSection([element]));
    const box = el("div", "item open isolated");
    box.dataset.item = element.id;
    const inner = el("div", "item-body");
    if (element.kind === "access") {
      const foundation = getElement(this.editor.doc, element.foundationId);
      inner.append(...(foundation?.kind === "foundation" ? accessContent(this, foundation, element) : [this.note("The foundation this belongs to was not found.")]));
    } else {
      const wall = hostWall(this.editor.doc, element);
      inner.append(...(wall ? this.hostedContent(wall, element) : [this.note("The wall this belongs to was not found.")]));
    }
    box.append(inner);
    this.collapsed.delete("details"); // Details is the whole point of this view: always open for the object it shows
    body.appendChild(this.collapsible("details", "Details", [box]));
    if (!this.built().objects.get(element.id)) body.appendChild(el("p", "empty note", "This kind of object is not drawn yet."));
  }

  /** What an item holds for each kind of hosted element: the same in the wall's lists and in the Details section. */
  private hostedContent(wall: WallElement, element: HostedElement): Node[] {
    switch (element.kind) {
      case "opening": return openingContent(this, wall, element);
      case "trim": return trimContent(this, wall, element);
      case "fixture": return fixtureContent(this, wall, element);
    }
  }

  /**
   * The wall link in a hosted element's Location (the foundation link in an access's): back to the wall's (foundation's)
   * pane, with the section that lists the element open and scrolled to, and its item open.
   */
  private returnToWall(element: Component) {
    this.collapsed.delete(SECTION_OF[element.kind]);
    this.opened.add(`item:${element.id}`);
    this.pendingReveal = `.item[data-item="${element.id}"]`;
    this.editor.focusComponent(null);
  }

  // ----- parts of a wall (a face, a layer of its assembly, a framing member) shown on their own -----

  /**
   * The part shown on its own: the editor's focused part when no hosted element has the focus and the part is
   * one of the single selected wall's (parts.ts). A name the wall has no part for (a layer that went with
   * another assembly) shows the wall.
   */
  private isolatedPart(): { wall: WallElement; part: WallPart; title: string } | null {
    const { editor } = this;
    if (editor.selectedComponent || editor.selectedIds.length !== 1) return null;
    const wall = editor.selectedElements[0];
    const part = parsePart(editor.selectedPart);
    if (!part || wall?.kind !== "wall") return null;
    const title = partTitle(editor.doc, wall, part);
    return title ? { wall, part, title } : null;
  }

  /** A link to a part of the selected wall on its own. */
  partLink(text: string, part: string, title = `Show ${text} on its own`): HTMLButtonElement {
    const b = this.link(text, title, () => this.editor.focusPart(part), "element");
    b.classList.add("part");
    b.dataset.part = part;
    return b;
  }

  /** The wall link in a part's Location: back to the wall's pane, with the section the part belongs to open and scrolled to. */
  private returnFromPart(part: WallPart) {
    this.collapsed.delete(PART_KINDS[part.kind].section);
    this.pendingReveal = PART_HOME[part.kind](part);
    this.editor.focusPart(null);
  }

  /**
   * A part of the wall on its own, like a hosted element: its heading (not a name, so it cannot be renamed) with
   * its kind, Location ("Wall 3 -> Story 1": the wall link leads back to the section of the wall's pane the part
   * belongs to) and one section, Details.
   */
  private drawPart(wall: WallElement, part: WallPart, title: string) {
    const body = this.propertiesBody;
    const heading = el("div", "selection-heading object-box fixed-name");
    const name = el("span", "object-name");
    name.append(el("span", "object-name-text", title));
    heading.title = `${title} of ${displayName(wall)}`;
    heading.dataset.part = partName(part);
    heading.append(name, el("span", "kind-tag", PART_KINDS[part.kind].tag));
    body.appendChild(heading);
    body.appendChild(this.locationSection([wall], part));
    const box = el("div", "item open isolated");
    box.dataset.part = partName(part);
    const inner = el("div", "item-body");
    inner.append(...(part.kind === "face" ? this.faceDetails(wall, part.role) : part.kind === "layer" ? this.layerDetails(wall, part.index) : this.memberDetails(wall, part.index)));
    box.append(inner);
    this.collapsed.delete("details"); // as for a hosted element: Details is the whole view
    body.appendChild(this.collapsible("details", "Details", [box]));
  }

  // ----- parts of a foundation (its slab, a wall or footing along one edge, a pier ...) shown on their own -----

  /**
   * The foundation part shown on its own: the editor's focused part when no component has the focus and the single
   * selection is a foundation that has that part (foundationParts.ts). A part that is gone (an edge merged away, a
   * pier removed) shows the foundation.
   */
  private isolatedFoundationPart(): { foundation: FoundationElement; part: FoundationPart; title: string; name: string } | null {
    const { editor } = this;
    if (editor.selectedComponent || editor.selectedIds.length !== 1) return null;
    const foundation = editor.selectedElements[0];
    const part = parseFoundationPart(editor.selectedPart);
    if (!part || foundation?.kind !== "foundation") return null;
    const title = this.foundationPartTitle(foundation, part);
    return title ? { foundation, part, title, name: editor.selectedPart! } : null;
  }

  /** "Perimeter Footing", "Pier 3", "Pavement Section 2" - or null when the foundation has no such part. */
  private foundationPartTitle(f: FoundationElement, part: FoundationPart): string | null {
    const label = FOUNDATION_PART_KINDS[part.kind].label;
    const numbered = (ids: string[]) => { const i = ids.indexOf(part.id ?? ""); return i < 0 ? null : `${label} ${i + 1}`; };
    if (part.edgeId && !f.footprint.some((c) => c.edgeId === part.edgeId)) return null;
    switch (part.kind) {
      case "interior-footing": return numbered(f.supports.paths.map((p) => p.id));
      // (a pier's pad has the pier's id)
      case "pad": { const pier = padPier(f, part.id ?? ""); return pier ? `${label} - Pier ${f.piers.positions.indexOf(pier) + 1}` : numbered(f.supports.pads.map((p) => p.id)); }
      case "pier": return numbered(f.piers.positions.map((p) => p.id));
      case "beam": return numbered(f.piers.beams.map((b) => b.id));
      case "section": return `${label} ${(part.index ?? 0) + 1}`;
      case "vent": return `${label} ${(part.index ?? 0) + 1}`;
      case "well": return getElement(this.editor.doc, part.id)?.kind === "access" ? label : null;
      default: return label;
    }
  }

  /**
   * A part of a foundation on its own, like a part of a wall: its heading ("Perimeter Footing") with a kind tag,
   * Location ("Foundation 1 -> Story 1": the foundation link leads back to the section of its pane the part belongs
   * to) and Details with that part's own fields.
   */
  private drawFoundationPart(f: FoundationElement, part: FoundationPart, title: string, name: string) {
    const body = this.propertiesBody;
    const heading = el("div", "selection-heading object-box fixed-name");
    const text = el("span", "object-name");
    text.append(el("span", "object-name-text", title));
    const edge = part.edgeId ? footprintEdges(f).find((e) => e.id === part.edgeId) : undefined;
    heading.title = `${title}${edge ? ` - ${edge.name}` : ""} of ${displayName(f)}`;
    heading.dataset.part = name;
    heading.append(text, el("span", "kind-tag", FOUNDATION_PART_KINDS[part.kind].tag));
    body.appendChild(heading);
    body.appendChild(this.locationSection([f], () => this.returnFromFoundationPart(part)));
    const box = el("div", "item open isolated");
    box.dataset.part = name;
    const inner = el("div", "item-body");
    inner.append(...foundationPartContent(this, f, part));
    box.append(inner);
    this.collapsed.delete("details");
    body.appendChild(this.collapsible("details", "Details", [box]));
  }

  /** The foundation link in a part's Location: back to the foundation's pane, at the block that lists the part. */
  private returnFromFoundationPart(part: FoundationPart) {
    const f = this.editor.selectedElements[0];
    const pierPadOf = part.kind === "pad" && f?.kind === "foundation" && !!padPier(f, part.id ?? "");
    const section = pierPadOf ? "fd-piers" : FOUNDATION_PART_KINDS[part.kind].section;
    this.collapsed.delete(section);
    this.pendingReveal = part.kind === "edge" ? `[data-group="fd-edges"] [data-edge="${part.edgeId}"]`
      : part.id && part.kind !== "well" ? `[data-support="${part.id}"]`
      : part.kind === "well" ? `.item[data-item="${part.id}"]`
      : `[data-group="${section}"] .fold-body`;
    if (part.kind === "well" && part.id) { this.collapsed.delete("fd-access"); this.opened.add(`item:${part.id}`); }
    if (part.kind === "edge") this.collapsed.delete("fd-footprint");
    this.editor.focusPart(null);
  }

  /** "Label: value" rows that only report (nothing to type): lengths in grayed boxes, words as text. */
  reportRows(items: [label: string, value: string, why?: string][]): HTMLElement {
    const list = this.rows(items.map(([label, value, why]): RowItem =>
      [label, why === undefined ? el("span", "field-text", value) : this.fixedField(value, label, why), "read-only"]));
    list.classList.add("report");
    return list;
  }

  /** A face on its own: its finish and finish regions, then what it adjoins and its exposure - the same controls as in the wall's Faces and Boundaries & Exposure sections. */
  private faceDetails(wall: WallElement, role: "interior" | "exterior"): Node[] {
    return [
      this.reportRows([["Facing", this.faceDirection(wall, role).replace(/^faces /, "")]]),
      this.pane(wall.id, `face-${role}-finish`, "Finish", () => [this.fieldRows([wall], faceFields(role)), regionsBlock(this, wall, role), this.note(TEXTURE_ANGLE_NOTE)]),
      this.pane(wall.id, `face-${role}-boundary`, "Boundaries & Exposure", () => boundaryContent(this, [wall], role)),
    ];
  }

  /** A layer of the assembly on its own. Read-only: the layers follow from the assembly (and the stud size). */
  private layerDetails(wall: WallElement, index: number): Node[] {
    const layers = wallLayers(wall), layer = layers[index];
    const span = layerSpan(layers, index);
    const follows = "Follows from the wall's assembly";
    return [
      this.reportRows([
        ["Name", layer.name],
        ["Role", LAYER_ROLE_LABELS[layer.role] ?? layer.role],
        ["Thickness", this.small(layer.thickness), layer.role === "core" ? "Follows from the wall's assembly and stud size" : follows],
        ["Position", `${index + 1} of ${layers.length}${index === 0 ? " (exterior-most)" : index === layers.length - 1 ? " (interior-most)" : ""}`],
        ["From exterior face", `${this.small(span.from)} to ${this.small(span.to)}`, "Where the layer sits across the wall, measured from the exterior face"],
        ["Assembly", assemblyOf(wall).label],
      ]),
      this.note("A layer follows from the wall's assembly: choose another assembly (or stud size) under Wall Type & Assembly to change it."),
    ];
  }

  /** A framing member on its own. Read-only: the framing is worked out from the wall's Framing settings and its openings. */
  private memberDetails(wall: WallElement, index: number): Node[] {
    const members = framingMembers(this.editor.doc, wall), member = members[index];
    const { nth, of } = memberOrdinal(members, index);
    const labels = FRAMING_ROLE_LABELS[member.role];
    const why = "Worked out from the wall's Framing settings and its openings";
    // under a foot, a size reads in inches (mm) like the other small sizes
    const size = (m: number) => (Math.abs(m) < 0.3048 ? this.small(m) : this.len(m));
    // the section actually cut, as the Stud size drop-down gives it: thickness x depth across the wall
    const section = member.role === "header" ? `${inchText(member.width)} in deep` : `${inchText(STUD_SIZES[wall.framing.studSize]?.width ?? member.width)} \u00d7 ${inchText(member.depth)} in`;
    return [
      this.reportRows([
        ["Role", labels.one],
        ["Member", `${nth} of ${of}${of > 1 ? " " + labels.many.toLowerCase() : ""}`],
        ["Nominal size", `${timesSign(nominalSize(wall, member))} (${section})`],
        ["Length", size(member.length), why],
        ["Along wall", size(member.x), `${why}. Its start, measured from the wall's start`],
        ["Height", size(member.y), `${why}. Its bottom, above the wall's bottom`],
        ["Runs", member.vertical ? "Vertical" : "Horizontal"],
      ]),
      this.note("Framing follows the wall's Framing settings and is rebuilt around its openings: change those to change it."),
    ];
  }

  /** Framing > Members: what the settings above come to, by role with how many ("Studs x 9"). Each is a link to the first member of that role on its own. */
  private membersBlock(wall: WallElement): HTMLElement {
    const groups = memberGroups(framingMembers(this.editor.doc, wall));
    const list = el("div", "links member-links");
    for (const g of groups) {
      const labels = FRAMING_ROLE_LABELS[g.role];
      list.append(this.partLink(`${g.count === 1 ? labels.one : labels.many} \u00d7 ${g.count}`, g.part, `Show the first ${labels.one.toLowerCase()} on its own`));
    }
    const content: Node[] = groups.length ? [list] : [this.note("None: the wall is too short to frame.")];
    content.push(this.note("Worked out from the settings above and the wall's openings. Click a member in the Framing View to see it on its own."));
    return this.subsection("members", "Members", content);
  }

  /** A section whose title folds it away and opens it again. `extra` sits at the right end of the title row (e.g. a button). */
  collapsible(name: string, title: string, parts: Node[], extra?: HTMLElement, options: { flag?: Flag; flagTitle?: string } = {}): HTMLElement {
    const box = el("section", "fold");
    box.dataset.group = name;
    const open = !this.collapsed.has(name);
    const row = el("div", "fold-row");
    const head = el("button", "fold-head");
    head.type = "button";
    head.setAttribute("aria-expanded", String(open));
    head.append(this.chevron(open), el("span", "fold-title", title));
    if (options.flag) head.append(this.flagMark(options.flag, options.flagTitle));
    head.addEventListener("click", () => {
      if (this.collapsed.has(name)) this.collapsed.delete(name); else this.collapsed.add(name);
      this.renderProperties(true);
    });
    row.append(head);
    if (extra) row.append(extra);
    box.appendChild(row);
    if (open) { const content = el("div", "fold-body"); content.append(...parts); box.appendChild(content); }
    return box;
  }

  /**
   * Location: where the object sits in the structure, not in space. Always shown, never folded.
   * @param partOf the pane shows this part of the (single) selected wall: the wall itself is then the first step
   */
  private locationSection(selected: BuildingElement[], partOf?: WallPart | (() => void)): HTMLElement {
    const { doc } = this.editor;
    const chains = selected.map((e) => locationOf(doc, e));
    const key = (c: ReturnType<typeof locationOf>) => [...c.parents.map((p) => p.id), c.story?.id ?? "-"].join(">");
    const box = el("section", "fold fixed");
    box.dataset.group = "location";
    const row = el("div", "fold-row");
    row.append(el("div", "fold-title-fixed", "Location"));
    const content = el("div", "fold-body");
    const inner = el("div", "sub-box");
    content.append(inner);
    box.append(row, content);
    if (chains.some((c) => key(c) !== key(chains[0]))) { inner.appendChild(el("span", "mixed", "Mixed")); return box; }
    const location = chains[0];
    const trail = el("div", "trail");
    const only = selected.length === 1 ? selected[0] : null;
    const hosted = only && (isHosted(only) || only.kind === "access") ? only : null;
    // (a hosted element's only parent is its wall: that link leads back to the wall's pane at the element's item;
    //  a part's "parent" is the wall itself: that link leads back to the block of the wall's pane that lists the part)
    const steps: Node[] = location.parents.map((p) => this.elementLink(p, hosted ? () => this.returnToWall(hosted) : undefined));
    if (partOf) steps.push(this.elementLink(selected[0], typeof partOf === "function" ? partOf : () => this.returnFromPart(partOf)));
    if (location.story) {
      steps.push(this.storyLink(location.story));
    } else steps.push(el("span", "empty note", "Not on a story"));
    steps.forEach((step, i) => { if (i) trail.append(el("span", "trail-arrow", "\u2192")); trail.append(step); });
    inner.appendChild(trail);
    return box;
  }

  // ----- building blocks: sub-sections and labeled fields -----

  /**
   * A sub-section: a small title with a line running on to the pane's edge, over a lightly shaded box.
   * @param note  a few words set into the line near its end (e.g. "faces east")
   * @param fold  the name to remember it by if its title folds it away
   * @param part  the part of the selected wall it describes (e.g. "face:interior"): its title is then a link to that part on its own
   */
  subsection(name: string, title: string, content: Node[], options: { note?: string; fold?: string; extraClass?: string; part?: string; flag?: Flag; flagTitle?: string } = {}): HTMLElement {
    const box = el("div", "subsection" + (options.extraClass ? " " + options.extraClass : ""));
    box.dataset.group = name;
    const open = !options.fold || !this.collapsed.has(options.fold);
    const head = el(options.fold ? "button" : "div", "sub-head");
    if (options.fold) {
      const fold = options.fold;
      (head as HTMLButtonElement).type = "button";
      head.setAttribute("aria-expanded", String(open));
      head.append(this.chevron(open));
      head.addEventListener("click", () => {
        if (this.collapsed.has(fold)) this.collapsed.delete(fold); else this.collapsed.add(fold);
        this.refold();
      });
    }
    const label = options.part ? this.partLink(title, options.part) : el("span", "", title);
    label.className = "sub-title" + (options.part ? " sub-link" : "");
    head.append(label);
    if (options.flag) head.append(this.flagMark(options.flag, options.flagTitle));
    head.append(el("span", "sub-line"));
    if (options.note) head.append(el("span", "sub-note", options.note), el("span", "sub-line tail"));
    box.appendChild(head);
    if (open) { const inner = el("div", "sub-box"); inner.append(...content); box.appendChild(inner); }
    return box;
  }

  /** Open these sections; the user's other fold choices stay. */
  unfold(names: string[]) { for (const name of names) this.collapsed.delete(name); }

  /** The "!" on a title: red for a problem (an error), amber for a warning; its title says what to do. */
  private flagMark(flag: Flag, title?: string): HTMLElement {
    const mark = el("span", `item-flag ${flag}`, "!");
    mark.title = title ?? (flag === "problem" ? "There is a problem here: open it to read why" : "There is a warning here: open it to read why");
    return mark;
  }

  /** The arrow on a folding title: pointing down when open, right when folded. */
  private chevron(open: boolean): HTMLElement {
    const c = el("span", "fold-chevron" + (open ? " open" : ""));
    c.innerHTML = CHEVRON;
    return c;
  }

  /** "Label: [value]" rows; with `pairs`, two of them share each line. */
  rows(items: RowItem[], pairs = false): HTMLElement {
    const dl = el("dl", "fields" + (pairs ? " pairs" : ""));
    for (const [label, control, className] of items) {
      const dt = el("dt", className ?? "");
      dt.append(label);
      const dd = el("dd", className ?? "");
      dd.append(control);
      dl.append(dt, dd);
    }
    return dl;
  }

  note(text: string, kind?: "problem" | "warning"): HTMLElement {
    return el("p", "note" + (kind ? " " + kind : ""), text);
  }

  iconButton(icon: string, label: string, onClick: () => void, className = ""): HTMLButtonElement {
    const button = el("button", "tiny-button" + (className ? " " + className : ""));
    button.type = "button";
    button.title = label;
    button.setAttribute("aria-label", label);
    button.innerHTML = icon;
    button.addEventListener("click", onClick);
    return button;
  }

  /** A drop-down. (Unlike the typed fields, a choice does not record the change itself: `apply` calls commit().) */
  choice(label: string, options: Option[], value: string, apply: (value: string) => void, placeholder = ""): HTMLElement {
    return dropdown(options, value, apply, label, placeholder);
  }

  // ----- items: one foldable entry per hosted element (opening, trim run, fixture), with foldable panes inside -----

  item(id: Id, title: string, content: () => Node[], options: { flag?: "problem" | "warning"; tag?: string; extra?: Node } = {}): HTMLElement {
    const open = this.opened.has(`item:${id}`);
    const element = getElement(this.editor.doc, id);
    const box = el("div", "item" + (open ? " open" : ""));
    box.dataset.item = id;
    const row = el("div", "item-row");
    // the chevron folds the settings out right here; the name is a link to the element's own pane
    const head = el("button", "item-head");
    head.type = "button";
    head.setAttribute("aria-expanded", String(open));
    head.setAttribute("aria-label", `${open ? "Fold" : "Open"} ${title}`);
    head.title = open ? `Fold ${title}` : `Open ${title} here`;
    head.append(this.chevron(open));
    head.addEventListener("click", () => this.toggleItem(id));
    const name = element ? this.elementLink(element) : el("span", "item-title", title);
    name.classList.add("item-name");
    row.append(head, name);
    if (options.flag) {
      const mark = el("span", `item-flag ${options.flag}`, "!");
      mark.title = options.flag === "problem" ? "There is a problem with it: open it to read why" : "There is a warning about it: open it to read why";
      row.append(mark);
    }
    if (options.extra) { const extra = el("span", "item-extra"); extra.append(options.extra); row.append(extra); }
    if (options.tag) row.append(el("span", "item-tag", options.tag));
    row.append(this.iconButton(ICONS.trash, `Delete ${title}`, () => this.deleteHosted(id, title), "item-remove"));
    box.append(row);
    if (open) { const inner = el("div", "item-body"); inner.append(...content()); box.append(inner); }
    return box;
  }

  /** The chevron of an item: fold its settings out here, or away again. Nothing else moves. */
  private toggleItem(id: Id) {
    const key = `item:${id}`;
    if (this.opened.has(key)) this.opened.delete(key); else this.opened.add(key);
    this.renderProperties(true);
  }

  reveal(id: Id) { this.editor.focusComponent(id); }

  /** The trash button of an item: delete that hosted element only (an opening takes its casing along). Undo brings it back. */
  private deleteHosted(id: Id, title: string) {
    const removed = removeElement(this.editor.doc, id);
    for (const gone of removed) {
      this.opened.delete(`item:${gone}`);
      for (const key of [...this.collapsed]) if (key.startsWith(`pane:${gone}:`)) this.collapsed.delete(key);
    }
    if (this.commit()) this.notify(removed.length > 1 ? `Deleted ${title} and ${removed.length - 1} attached trim run${removed.length > 2 ? "s" : ""}` : `Deleted ${title}`);
  }

  /** A pane of an item's settings (Rough Opening, Movement ...): open until folded, remembered per item. */
  pane(ownerId: Id, name: string, title: string, content: () => Node[]): HTMLElement {
    const key = `pane:${ownerId}:${name}`, open = !this.collapsed.has(key);
    this.drawnPanes.push(key);
    const box = el("div", "item-pane" + (open ? " open" : ""));
    box.dataset.pane = name;
    const head = el("button", "pane-head");
    head.type = "button";
    head.setAttribute("aria-expanded", String(open));
    head.append(this.chevron(open), el("span", "pane-title", title), el("span", "sub-line"));
    head.addEventListener("click", () => {
      if (this.collapsed.has(key)) this.collapsed.delete(key); else this.collapsed.add(key);
      this.renderProperties(true);
    });
    box.append(head);
    if (open) { const inner = el("div", "pane-box"); inner.append(...content()); box.append(inner); }
    return box;
  }

  fieldPanes<T>(ownerId: Id, target: T, panes: FieldPane<T>[], ctx: FieldContext, extra: Record<string, () => Node[]> = {}): HTMLElement[] {
    return panes.filter((p) => !p.when || p.when(target, ctx)).map((p) => this.pane(ownerId, p.key, p.title, () => {
      const parts: Node[] = [];
      if (p.fields.length) parts.push(this.fieldRows([target], p.fields, ctx));
      parts.push(...(extra[p.key]?.() ?? []));
      const note = typeof p.note === "function" ? p.note(target, ctx) : p.note;
      if (note) parts.push(this.note(note));
      return parts;
    }));
  }

  // ----- typed fields: each records its change itself (one step of Undo) -----

  /** A field for text (a name). */
  textField(label: string, value: string, apply: (text: string) => void): HTMLInputElement {
    const input = this.field(value, (text) => { apply(text); this.commit(); }, label);
    input.classList.add("text");
    return input;
  }

  /**
   * A field for a plain number, with its unit shown inside the field after the value ("90°", "35%").
   * @param value null when the selected objects differ ("Mixed")
   */
  numberField(label: string, value: number | null, apply: (value: number) => void,
    range: { min: number; max: number; aboveMin?: boolean; integer?: boolean; unit?: string; hint?: string }): HTMLInputElement {
    const unit = range.unit ?? "";
    const input = this.field(value === null ? "" : `${trim(value, 3)}${unit}`, (text) => {
      const typed = text.replace(/\u00b0|%|deg(rees)?/gi, "").trim();
      const n = Number(typed);
      const ok = /^-?\d*\.?\d+$/.test(typed) && (range.aboveMin ? n > range.min : n >= range.min) && n <= range.max && (!range.integer || Number.isInteger(n));
      if (!ok) {
        const what = range.integer ? "a whole number" : "a number";
        const span = range.aboveMin ? `above ${range.min}${unit} and up to ${range.max}${unit}` : `from ${range.min}${unit} to ${range.max}${unit}`;
        this.notify(`${label}: enter ${what} ${span}${range.hint ? " " + range.hint : ""}.`, true);
        this.render();
        return;
      }
      apply(n);
      this.commit();
    }, label);
    if (value === null) input.placeholder = "Mixed";
    return input;
  }

  /**
   * A field for a length. What is typed is read in the current units (or any unit written with it);
   * `check` can turn a value down with a message. A change is one step of Undo.
   * @param value null when the selected objects differ ("Mixed")
   * @param small a small size: shown and read in inches (metric: millimeters), so a bare 5 is 5 in and not 5 ft
   */
  lengthField(label: string, value: number | null, apply: (meters: number) => void, check?: (meters: number) => string | null, small = false): HTMLInputElement {
    const input = this.field(value === null ? "" : small ? this.small(value) : this.len(value), (text) => {
      const parsed = small ? parseSmallLength(text, this.editor.units) : parseLength(text, this.editor.units);
      if (!parsed.ok) { this.notify(`${label}: ${parsed.error}`, true); this.render(); return; }
      const problem = check?.(parsed.meters);
      if (problem) { this.notify(`${label}: ${problem}`, true); this.render(); return; }
      apply(parsed.meters);
      this.commit();
    }, label);
    if (value === null) input.placeholder = "Mixed";
    return input;
  }

  /** Typed coordinates stay within this far of the origin, so one extra digit cannot fling an object out of sight. */
  private withinSite = (m: number): string | null =>
    Math.abs(m) > SITE_LIMIT ? `enter a coordinate between ${this.len(-SITE_LIMIT)} and ${this.len(SITE_LIMIT)}.` : null;

  /** A value that is shown like a field but cannot be typed into; `why` says so on hover. */
  fixedField(text: string, label: string, why: string): HTMLInputElement {
    const input = el("input", "field fixed");
    input.type = "text";
    input.value = text;
    input.disabled = true;
    if (why) input.title = why;
    input.setAttribute("aria-label", label);
    return input;
  }

  /**
   * Position & Dimensions: where the object is and how big it is - every value can be typed.
   * Typed values follow the Move Tool's rules: a new position moves the whole object, a joint coordinate
   * pivots the wall about its other end (keeping its length) or moves it whole, a new length slides the
   * end joint along the wall, and a new rotation turns the wall about its center.
   */
  private placementSection(selected: BuildingElement[]): HTMLElement | null {
    // a foundation's position and corners are under its Footprint section
    if (selected.every((e) => e.kind === "foundation")) return null;
    const parts: Node[] = [];
    const single = selected.length === 1 ? selected[0] : null;
    const wall = single?.kind === "wall" ? single : null;
    if (single) {
      const object = this.built().objects.get(single.id);
      if (object) {
        object.updateWorldMatrix(true, false);
        const p = object.getWorldPosition(new THREE.Vector3());
        const center = wall ? wallCenter(wall) : { x: p.x, z: p.z };
        const movable = canMove(single);
        const coordField = (axis: "x" | "z") => movable
          ? this.lengthField(`Position ${axis.toUpperCase()}`, center[axis], (m) => moveElement(single, axis === "x" ? m - center.x : 0, axis === "z" ? m - center.z : 0, this.editor.doc), this.withinSite)
          : this.fixedField(this.len(center[axis]), `Position ${axis.toUpperCase()}`, "This object is placed along its wall and moves with it.");
        const y = this.fixedField(this.len(p.y), "Position Y",
          "Height of the center above the ground. Objects stand on their story's floor, so Y follows from the story's Base Elevation and the object's Height.");
        let turn: HTMLInputElement;
        if (wall) {
          const degrees = trim(wallRotation(wall), 2);
          turn = this.field(`${degrees}\u00b0`, (text) => {
            const n = Number(text.replace(/\u00b0|deg/gi, "").trim());
            if (!text.trim() || !Number.isFinite(n)) { this.notify("Rotation: enter an angle in degrees, e.g. 90 or -45.", true); this.render(); return; }
            setWallRotation(wall, n);
            this.editor.documentChanged();
          }, "Rotation");
          turn.title = "Degrees, turning about the wall's center: 0 runs east, 90 runs north";
        } else {
          const rotation = new THREE.Euler().setFromQuaternion(object.getWorldQuaternion(new THREE.Quaternion()), "YXZ");
          turn = this.fixedField(`${trim(THREE.MathUtils.radToDeg(rotation.y), 2)}\u00b0`, "Rotation", "This object cannot be turned yet.");
        }
        parts.push(this.subsection("position", "Position (center)", [
          this.rows([["X", coordField("x")], ["Y", y, "read-only"], ["Z", coordField("z")], ["Rotation", turn]], true),
        ]));
      }
      const joints = jointsOf(single);
      if (joints.length) {
        const list = el("div", "joint-list");
        for (const j of joints) {
          const targeted = this.editor.selectedJoint === j.key;
          const row = el("div", "joint-row" + (targeted ? " targeted" : ""));
          row.dataset.joint = j.key;
          const name = el("span", "joint-name", j.label);
          if (targeted) name.title = "The joint the arrow keys move";
          const field = (axis: "x" | "z") => this.lengthField(`${j.label} ${axis.toUpperCase()}`, j.point[axis], (m) => {
            const result = moveJointTo(single, j.key, axis, m, this.editor.doc);
            if (result === "element") this.notify("That runs along the wall, so the whole wall moved (as with the arrow keys). Change Length to make it longer or shorter.");
          }, this.withinSite);
          row.append(name, this.rows([["X", field("x")], ["Z", field("z")]], true));
          list.append(row);
        }
        parts.push(this.subsection("joints", "Joints (Start / End)", [list]));
      }
    }
    const walls = selected.filter((e): e is WallElement => e.kind === "wall");
    if (walls.length && walls.length === selected.length) {
      // Walls: where the wall is placed (story, base offset, what its drawn line stands for), then its size,
      // read from the document. The thickness is not typed: it follows from the assembly's layers.
      // (one wall: the foundation edge it stands on, and how far its outer core face is from it)
      parts.push(this.subsection("wall-placement", "Placement", [this.fieldRows(walls, PLACEMENT_FIELDS), ...(walls.length === 1 ? wallSupportRows(this, walls[0]) : [])]));
      parts.push(this.subsection("dimensions", "Dimensions", [this.fieldRows(walls, DIMENSION_FIELDS)]));
      return this.collapsible("placement", "Position & Dimensions", parts);
    }
    // Other objects: measured from each mesh; with several objects, a value they differ in shows "Mixed".
    const sizes = selected.map((e) => {
      const mesh = this.built().objects.get(e.id) as THREE.Mesh | undefined;
      if (!mesh?.isMesh) return null;
      mesh.geometry.computeBoundingBox();
      const size = mesh.geometry.boundingBox!.getSize(new THREE.Vector3()).multiply(mesh.getWorldScale(new THREE.Vector3()));
      const labels = (mesh.userData.dimensionLabels ?? { x: "Size X", y: "Size Y", z: "Size Z" }) as Record<"x" | "y" | "z", string>;
      return (["x", "y", "z"] as const).map((axis) => ({ label: labels[axis], meters: size[axis] }));
    });
    if (sizes.length && sizes.every((s) => s)) {
      const first = sizes[0]!;
      const same = (i: number) => sizes.every((s) => s![i].label === first[i].label && this.len(s![i].meters) === this.len(first[i].meters));
      const items: RowItem[] = first.map(({ label, meters }, i) =>
        [label, same(i) ? this.fixedField(this.len(meters), label, "Not editable for this kind of object yet.") : el("span", "mixed", "Mixed")]);
      parts.push(this.subsection("dimensions", "Dimensions", [this.rows(items)]));
    }
    return parts.length ? this.collapsible("placement", "Position & Dimensions", parts) : null;
  }

  /**
   * A control for each field, showing the value the targets share ("Mixed" if they differ); a change applies
   * to all of them and is one step of Undo.
   */
  fieldRows<T>(targets: T[], fields: Field<T>[], ctx: FieldContext = { doc: this.editor.doc }, notes?: (key: string) => Node[]): HTMLElement {
    const items: RowItem[] = [];
    for (const field of fields) {
      if (field.when && !targets.every((t) => field.when!(t, ctx))) continue;
      let control: Node = this.fieldControl(targets, field, ctx);
      const note = typeof field.note === "function" ? (targets.length === 1 ? field.note(targets[0], ctx) : undefined) : field.note;
      const more = notes?.(field.key) ?? [];
      if (note || more.length) {
        const wrap = el("div", "with-note");
        wrap.append(control);
        if (note) wrap.append(el("div", "note", note));
        wrap.append(...more);
        control = wrap;
      }
      items.push([field.label, control]);
    }
    return this.rows(items);
  }

  /** The control for one field. A choice, toggle or text with a `check` is refused with its reason (a message) and nothing changes. */
  fieldControl<T>(targets: T[], field: Field<T>, ctx: FieldContext = { doc: this.editor.doc }): HTMLElement {
    const shared = <V>(get: (target: T, ctx: FieldContext) => V): V | null => {
      const values = targets.map((t) => get(t, ctx));
      return values.every((v) => v === values[0]) ? values[0] : null;
    };
    const all = (change: (target: T) => void) => targets.forEach(change);
    /** Apply a value to every target unless one of them turns it down; then record the change. */
    const applyChecked = <V>(value: V, check: ((target: T, value: V, ctx: FieldContext) => string | null) | undefined, set: (target: T) => void) => {
      const refused = check && targets.map((t) => check(t, value, ctx)).find((r) => r);
      if (refused) { this.notify(`${field.label}: ${refused}`, true); this.render(); return; }
      all(set);
      this.commit();
    };
    switch (field.kind) {
      case "choice": {
        const common = shared(field.get);
        // with several targets, only what every one of them offers
        const lists = targets.map((t) => field.options(ctx, t));
        const options = lists[0].filter((o) => lists.every((list) => list.some((x) => x.value === o.value)));
        const picker = dropdown(options, common ?? "", (v) => applyChecked(v, field.check, (t) => field.set?.(t, v, ctx)), field.label, common === null ? "Mixed" : "None", field.reapply);
        if (!options.length || !field.set) picker.querySelector("button")!.disabled = true;
        return picker;
      }
      case "toggle": {
        const common = shared(field.get), [yes, no] = field.words ?? ["Yes", "No"];
        return dropdown([{ value: "true", label: yes }, { value: "false", label: no }], common === null ? "" : String(common),
          (v) => applyChecked(v === "true", field.check, (t) => field.set(t, v === "true", ctx)), field.label, "Mixed");
      }
      case "length": {
        const common = shared(field.get), set = field.set, { min, max } = field;
        const show = (m: number) => (field.small ? this.small(m) : this.len(m));
        if (!set) return this.fixedField(common === null ? "Mixed" : show(common), field.label, field.why ?? "");
        return this.lengthField(field.label, common, (m) => all((t) => set(t, m, ctx)), (m) => {
          if (min !== undefined && max !== undefined && (m < min - 1e-9 || m > max + 1e-9)) return `enter a length between ${show(min)} and ${show(max)}.`;
          if (min !== undefined && m < min - 1e-9) return `enter at least ${show(min)}.`;
          if (max !== undefined && m > max + 1e-9) return `enter at most ${show(max)}.`;
          for (const t of targets) { const problem = field.check?.(t, m, ctx); if (problem) return problem; }
          return null;
        }, field.small);
      }
      case "number": {
        const common = shared(field.get), set = field.set;
        const unit = typeof field.unit === "function" ? field.unit(targets[0]) : field.unit ?? "";
        if (!set) return this.fixedField(common === null ? "Mixed" : `${trim(common, 3)}${unit}`, field.label, field.why ?? "");
        const max = typeof field.max === "function" ? field.max(targets[0]) : field.max;
        return this.numberField(field.label, common, (v) => all((t) => set(t, v, ctx)), { ...field, max, unit });
      }
      case "color":
        return this.colorPicker(field.label, shared(field.get), field.shown(targets[0], ctx), (v) => { all((t) => field.set(t, v, ctx)); this.commit(); });
      case "text": {
        const common = shared(field.get), set = field.set;
        if (set) {
          const input = this.field(common ?? "", (text) => applyChecked(text, field.check, (t) => set(t, text, ctx)), field.label);
          input.classList.add("text");
          if (common === null) input.placeholder = "Mixed";
          return input;
        }
        return el("span", "field-text" + (common === null ? " mixed" : ""), common ?? "Mixed");
      }
    }
  }

  /**
   * A face's color: a box on the right showing the color with an eyedropper mark - click it to pick another.
   * When the face has a color of its own, a small button beside it goes back to the material's color.
   * @param own the color the faces share ("" = the material's own, null = they differ)
   */
  colorPicker(label: string, own: string | null, shown: string, apply: (value: string) => void): HTMLElement {
    const wrap = el("span", "color-wrap");
    if (own) {
      const reset = el("button", "color-reset");
      reset.type = "button";
      reset.title = "Back to the material's own color";
      reset.setAttribute("aria-label", "Back to the material's own color");
      reset.innerHTML = ICONS.reset;
      reset.addEventListener("click", () => apply(""));
      wrap.append(reset);
    }
    const box = el("label", "color-box" + (own === null ? " is-mixed" : ""));
    box.title = own === null ? `${label}: the selected walls differ - click to pick one for all` : own ? `${label}: ${own} - click to pick another` : `${label}: the material's own - click to pick another`;
    const swatch = el("span", "color-swatch");
    if (own !== null) swatch.style.background = own || shown;
    const icon = el("span", "color-icon");
    icon.innerHTML = ICONS.eyedropper;
    const input = el("input", "color-field");
    input.type = "color";
    input.value = own || shown;
    input.setAttribute("aria-label", label);
    input.addEventListener("change", () => { apply(input.value); input.blur(); });
    box.append(swatch, icon, input);
    wrap.append(box);
    return wrap;
  }

  /** Faces: the interior and exterior face of the wall; the button beside the title swaps their sides. */
  private facesSection(walls: WallElement[]): HTMLElement {
    const parts: Node[] = [];
    for (const role of ["interior", "exterior"] as const) {
      // A face's finish, then its finish regions: bands with a finish of their own (tile below 4 ft, paint above).
      const content: Node[] = [this.fieldRows(walls, faceFields(role))];
      content.push(walls.length === 1 ? regionsBlock(this, walls[0], role) : this.note("Finish regions: select one wall to see and edit its regions."));
      const block = this.subsection(role, role === "interior" ? "Interior" : "Exterior", content,
        { note: walls.length === 1 ? this.faceDirection(walls[0], role) : undefined, extraClass: role, part: walls.length === 1 ? partName({ kind: "face", role }) : undefined });
      block.dataset.face = role;
      parts.push(block);
    }
    parts.push(this.note(TEXTURE_ANGLE_NOTE));
    const swap = el("button", "mini-button swap");
    swap.type = "button";
    swap.id = "swap-orientation";
    swap.title = "Swap Orientation";
    swap.setAttribute("aria-label", "Swap Orientation");
    swap.innerHTML = ICONS.swapSides;
    swap.addEventListener("click", () => {
      for (const w of walls) swapOrientation(w);
      this.commit();
      this.notify(walls.length === 1 ? "Swapped the wall's inside and outside" : `Swapped inside and outside on ${walls.length} walls`);
    });
    return this.collapsible("faces", "Faces", parts, swap);
  }

  /** Which way a face looks, as a compass direction (north = -Z). */
  private faceDirection(wall: WallElement, role: "interior" | "exterior"): string {
    const dx = wall.end.x - wall.start.x, dz = wall.end.z - wall.start.z, len = Math.hypot(dx, dz) || 1;
    const side = role === "exterior" ? wall.exteriorSide : wall.exteriorSide === "left" ? "right" : "left";
    const n = side === "left" ? { x: dz / len, z: -dx / len } : { x: -dz / len, z: dx / len };
    const names = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];
    const heading = (Math.atan2(n.x, -n.z) * 180 / Math.PI + 360) % 360;
    return `faces ${names[Math.round(heading / 45) % 8]}`;
  }

  /** (Not shown for now.) What the Building Document records about an element, taken from the schema. */
  propertyRows(selected: BuildingElement): Row[] {
    const fields = ELEMENT_KINDS[selected.kind].fields;
    const value = (key: string) => (selected as unknown as Record<string, unknown>)[key];
    const rows: Row[] = [];
    const system = systemOf(selected);
    if (fields.some((f) => f.type === "system")) rows.push(["System", system ? SYSTEM_LABELS[system] : "None"]);
    for (const f of fields) {
      if (f.type === "boolean") rows.push([f.label, value(f.key) ? (f.trueLabel ?? "Yes") : (f.falseLabel ?? "No")]);
      else if (f.type === "choice") rows.push([f.label, String(value(f.key))]);
      else if (f.type === "length" && typeof value(f.key) === "number") rows.push([f.label, this.len(value(f.key) as number)]);
      else if (f.type === "material") rows.push([f.label, getMaterial(this.editor.doc, value(f.key) as string)?.name ?? "None"]);
    }
    return rows;
  }

  /** (Not shown for now.) The objects attached to an element, by kind, as links. */
  attachedRows(selected: BuildingElement): Row[] {
    const children = childrenOf(this.editor.doc, selected.id);
    return childKindsOf(selected.kind).map((kind): Row => {
      const mine = children.filter((c) => c.kind === kind.kind);
      if (!mine.length) return [kind.plural, "None"];
      const list = el("span", "links");
      mine.forEach((c) => list.append(this.elementLink(c)));
      return [kind.plural, list];
    });
  }

  /** Several objects selected: no names, just their kind tags and the total. */
  private multiHeading(elements: BuildingElement[]): HTMLElement {
    const h = el("div", "selection-heading object-box multi");
    const tags = el("span", "kind-tags");
    const kinds = [...new Set(elements.map((e) => e.kind))];
    for (const kind of kinds) {
      const n = elements.filter((e) => e.kind === kind).length;
      tags.append(el("span", "kind-tag", n > 1 ? `${ELEMENT_KINDS[kind].label} \u00d7 ${n}` : ELEMENT_KINDS[kind].label));
    }
    h.append(tags, el("span", "multi-count", `Total Selected: ${elements.length}`));
    return h;
  }

  /**
   * The object's name and what kind of object it is, together in one outlined box.
   * The outline says it can be edited: double-click it to rename (Enter saves, Esc cancels).
   */
  private heading(element: BuildingElement, tag = ELEMENT_KINDS[element.kind].label): HTMLElement {
    const box = el("div", "selection-heading object-box");
    box.title = `${displayName(element)} - double-click to rename`;
    box.tabIndex = 0;
    box.setAttribute("role", "button");
    box.setAttribute("aria-label", `Name: ${displayName(element)}. Double-click to rename.`);
    const name = el("span", "object-name");
    const text = el("span", "object-name-text", displayName(element));
    const pencil = el("span", "object-name-edit");
    pencil.innerHTML = ICONS.pencil;
    name.append(text, pencil);
    const kind = el("span", "kind-tag", tag);
    kind.title = element.id;
    box.append(name, kind);
    const edit = () => {
      if (box.classList.contains("editing")) return;
      const input = this.field(displayName(element), (value) => {
        if (!value) { this.render(); return; }
        element.name = value;
        this.editor.documentChanged();
      }, "Object name");
      input.classList.add("object-name-input");
      box.classList.add("editing");
      name.replaceWith(input);
      input.focus();
      input.select();
    };
    box.addEventListener("dblclick", edit);
    box.addEventListener("keydown", (e) => { if (e.target === box && (e.key === "Enter" || e.key === "F2")) { e.preventDefault(); edit(); } });
    return box;
  }

  // ----- Active Story -----

  private renderStory() {
    const body = this.storyBody;
    body.replaceChildren();
    const { doc } = this.editor;
    const story = this.editor.activeStory;

    // Which floor am I editing? Highest floor first, like a building. Beside the drop-down, two small
    // buttons step one story up or down, so a short move does not need the list.
    const ordered = storiesInOrder(doc);
    const at = ordered.findIndex((x) => x.id === story.id);
    const picker = dropdown(
      [...ordered].reverse().map((x) => ({ value: x.id, label: x.name })),
      story.id, (id) => this.editor.setActiveStory(id), "Active story");
    picker.id = "story-picker";
    picker.classList.add("story-picker");
    const step = (id: string, label: string, to: Story | undefined, up: boolean) => {
      const button = el("button", "story-step");
      button.type = "button";
      button.id = id;
      button.title = to ? `${label}: ${to.name}` : up ? "This is the top story" : "This is the bottom story";
      button.setAttribute("aria-label", label);
      button.disabled = !to;
      button.innerHTML = CHEVRON;
      if (up) button.classList.add("up");
      if (to) button.addEventListener("click", () => this.editor.setActiveStory(to.id));
      return button;
    };
    const steps = el("div", "story-steps");
    steps.append(step("story-up", "Story Above", ordered[at + 1], true), step("story-down", "Story Below", ordered[at - 1], false));
    const pick = el("div", "story-pick");
    pick.append(picker, steps);
    body.appendChild(pick);

    const actions = el("div", "story-actions");
    const addButton = (id: string, label: string, icon: string, make: () => Story) => {
      const button = el("button", "mini-button add");
      button.type = "button";
      button.id = id;
      button.title = label;
      button.setAttribute("aria-label", label);
      button.innerHTML = icon;
      button.addEventListener("click", () => {
        const created = make();
        this.editor.documentChanged(created.id); // and switch to it
        this.notify(`Added ${created.name}`);
      });
      return button;
    };
    const addTop = addButton("story-add-top", "Add Top Story", ICONS.addTop, () => addStoryOnTop(doc));
    const addBottom = addButton("story-add-bottom", "Add Bottom Story", ICONS.addBottom, () => addStoryAtBottom(doc));
    const remove = el("button", "mini-button delete");
    remove.type = "button";
    remove.id = "story-delete";
    remove.title = doc.stories.length > 1 ? `Delete ${story.name}` : "The last story cannot be deleted";
    remove.setAttribute("aria-label", "Delete the active story");
    remove.disabled = doc.stories.length <= 1;
    remove.innerHTML = ICONS.trash;
    remove.addEventListener("click", () => this.deleteStory(story));
    actions.append(addTop, addBottom, remove);
    body.appendChild(actions);

    // Everything below is about this story: a header with the story's name - which can be edited there
    // (the pencil, or a double-click) - then its details, laid out like a section of the Property Inspector.
    const section = el("section", "fold fixed");
    section.dataset.group = "story";
    const row = el("div", "fold-row");
    const title = el("div", "fold-title-fixed story-title");
    title.title = `${story.name} - double-click to rename`;
    const titleText = el("span", "story-title-text", story.name);
    const pencil = el("button", "story-rename");
    pencil.type = "button";
    pencil.title = "Rename this story";
    pencil.setAttribute("aria-label", "Rename this story");
    pencil.innerHTML = ICONS.pencil;
    title.append(titleText, pencil);
    const rename = () => {
      if (title.classList.contains("editing")) return;
      const input = this.field(story.name, (text) => {
        if (!text) { this.render(); return; }
        if (doc.stories.some((other) => other !== story && other.name.trim().toLowerCase() === text.toLowerCase())) {
          this.notify(`There is already a story called ${text}. Give this one another name.`, true);
          this.render();
          return;
        }
        story.name = text;
        this.editor.documentChanged();
      }, "Story name");
      input.classList.add("story-name-input");
      title.classList.add("editing");
      title.replaceChildren(input);
      input.focus();
      input.select();
    };
    pencil.addEventListener("click", rename);
    title.addEventListener("dblclick", rename);
    row.append(title);
    const height = this.lengthField("New Wall Height", story.defaultWallHeight, (m) => setStoryWallHeight(doc, story.id, m),
      (m) => (m < 0.1 || m > 100 ? `enter a height between ${this.len(0.1)} and ${this.len(100)}.` : null));
    const content = el("div", "fold-body");
    content.append(
      this.subsection("details", "Details", [this.rows([
        ["Base Elevation", this.fixedField(this.len(story.baseElevation), "Base Elevation", "Follows from the heights of the stories beneath"), "read-only"],
        ["New Wall Height", height],
      ])], { fold: "story-details" }),
      this.subsection("visibility", "Visibility", [this.rows([
        ["Show", dropdown(
          (Object.keys(VISIBILITY_LABELS) as StoryVisibility[]).map((v) => ({ value: v, label: VISIBILITY_LABELS[v] })),
          this.editor.visibility, (v) => this.editor.setVisibility(v), "Show")],
      ])], { fold: "story-visibility" }),
    );
    section.append(row, content);
    body.appendChild(section);
  }

  private async deleteStory(story: Story) {
    const { doc } = this.editor;
    const contents = elementsInStory(doc, story.id);
    const counts = Object.values(ELEMENT_KINDS)
      .map((k) => [contents.filter((e) => e.kind === k.kind).length, k] as const)
      .filter(([n]) => n > 0)
      .map(([n, k]) => `${n} ${(n === 1 ? k.label : k.plural).toLowerCase()}`);
    const what = counts.length ? `It has ${counts.join(", ")}, which will be deleted with it.` : "It is empty.";
    const ok = await confirmPane(`Delete ${story.name}?`, `${what} The other stories close the gap. You can bring it back with Undo (Ctrl + Z).`, "Delete story", true);
    if (!ok || !getStory(this.editor.doc, story.id)) return;
    // Carry on in a neighboring story on the same side of the ground: the one beneath an upper
    // story, the one above a basement - or whichever neighbor there is.
    const ordered = storiesInOrder(this.editor.doc);
    const index = ordered.findIndex((s) => s.id === story.id);
    const below = ordered[index - 1], above = ordered[index + 1];
    const next = story.level >= 1 ? ((below && below.level >= 1 ? below : above) ?? below) : (above ?? below);
    removeStory(this.editor.doc, story.id);
    this.editor.documentChanged(next.id);
    this.notify(`Deleted ${story.name}`);
  }
}
