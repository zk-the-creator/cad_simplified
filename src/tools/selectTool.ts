// Selector: left-click an object to select it and show it in the Property Inspector; Shift + click adds
// more objects to the selection (or takes one out). A click on empty space clears the selection.
// What a wall is made of can be clicked on its own once the wall is selected: the first click on a wall
// always selects the wall; a click on one of its components (an opening, a trim run, a fixture) then focuses
// that component, and a click on one of its own parts - a face, a layer of its assembly (they show on the
// wall's top and ends), a framing member (Framing View) - focuses that part. A click on the part that has
// the focus goes back to the whole wall. Esc steps back out: part or component -> wall -> nothing.
// Only what is actually under the pointer counts: from above (Floorplan View) that is the wall's top and what
// stands out past it; a Wall Elevation (Alt in the Wall Tool) shows the face, with everything on it - there an
// opening is picked anywhere inside its hole, even where there is nothing in the hole to hit (pickInElevation).
// In Floorplan View, with exactly one wall selected, Alt (pressed and released on its own) hands over to the
// Wall Tool's openings mode, which opens the Wall Elevation of that wall - the same as pressing 3, then Alt.
// With one foundation selected it hands over to the Foundation Tool's Access & Penetrations mode the same way
// (4, then Alt). A foundation works like a wall here: first click = the foundation, then its accesses and parts.
// The camera is never moved by the left button; orbiting is on the middle button.
import { clickTarget, pickInElevation, type PlanPointer, type Tool, type ToolContext } from "./tool";

/**
 * Whether Alt in the Selector opens an elevation: only in Floorplan View, with exactly one wall selected (the Wall
 * Tool's Openings mode) - or one foundation (the Foundation Tool's Access & Penetrations mode, on a foundation wall).
 */
export function altOpensElevation(view: string, selectedKind: string | undefined): boolean {
  return view === "floorplan" && (selectedKind === "wall" || selectedKind === "foundation");
}

export class SelectTool implements Tool {
  /** Alt is down and nothing else has been pressed since: releasing it counts as "pressing Alt". */
  private altAlone = false;
  /** Called for Alt on a single selected wall (foundation) in Floorplan View: main.ts switches to the Wall Tool (Foundation Tool) and steps its mode. */
  onAlt: () => void = () => {};

  constructor(private ctx: ToolContext) {
    // The same "Alt alone" rule as the Wall Tool: not Alt + another key, a mouse button, or Alt + Tab away.
    window.addEventListener("keydown", (e) => { if (e.key !== "Alt") this.altAlone = false; }, true);
    for (const press of ["pointerdown", "mousedown"]) window.addEventListener(press, () => { this.altAlone = false; }, true);
    window.addEventListener("blur", () => { this.altAlone = false; });
  }
  activate() {}
  deactivate() { this.altAlone = false; this.ctx.hover(null); }
  /** What a click would act on is tinted faintly: the component or part if its wall is already selected, else the wall. */
  pointerMove(p: PlanPointer) {
    const picked = p.inside ? pickInElevation(this.ctx, p) : null;
    if (!picked) { this.ctx.hover(null); return; }
    if (p.shift) { this.ctx.hover(picked.hostId); return; } // (with Shift a click only ever takes whole walls)
    const target = clickTarget(this.ctx, picked)!;
    this.ctx.hover(target.id, target.component ? null : target.part);
  }

  pointerDown(p: PlanPointer) {
    const { editor } = this.ctx;
    const picked = pickInElevation(this.ctx, p);
    if (p.shift) { if (picked) editor.toggleSelected(picked.hostId); return; }
    const target = clickTarget(this.ctx, picked);
    if (target?.component) editor.focusComponent(target.id, target.part);
    else if (target?.part) editor.focusPart(target.part); // (its wall is the single selection already)
    else editor.select(target ? target.id : null); // (also drops a focused component or part: back to the wall alone)
  }

  /** Esc steps back out: focused component or part -> its wall -> nothing. */
  keyDown(e: KeyboardEvent) {
    const { editor } = this.ctx;
    if (e.key === "Alt") { if (!e.repeat) this.altAlone = true; return altOpensElevation(editor.view, editor.selected?.kind); }
    if (e.key !== "Escape" || !editor.hasSelection) return false;
    if (editor.selectedComponent || editor.selectedPart) editor.focusComponent(null); else editor.select(null);
    return true;
  }
  keyUp(e: KeyboardEvent) {
    if (e.key !== "Alt") return;
    const alone = this.altAlone;
    this.altAlone = false;
    const { editor } = this.ctx;
    if (alone && altOpensElevation(editor.view, editor.selected?.kind)) this.onAlt();
  }
  refresh() {}
}
