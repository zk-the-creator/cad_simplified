import "./style.css";
import "./tool-overlays.css";
import * as THREE from "three";
import { Viewer, type ViewMode } from "./scene/viewer";
import { rebuildModel, type BuiltModel } from "./scene/modelBuilder";
import { Highlight, partProxy } from "./scene/highlight";
import { PlanOutlines } from "./scene/outlines";
import { Editor, type ToolId } from "./editor/editor";
import { displayName, getElement, parseDocument, removeElement, serializeDocument, storiesInOrder, storyOf } from "./document/document";
import { ELEMENT_KINDS } from "./document/schema";
import { GLB_FILE, JSON_FILE, excludedFromExport, isBelowGrade, openTextFile, saveFile, toGlb } from "./io/files";
import { Inspectors } from "./ui/inspectors";
import { LengthBar } from "./ui/lengthBar";
import { confirmPane, modalIsOpen } from "./ui/modal";
import { anyDropdownOpen, closeAllDropdowns } from "./ui/dropdown";
import type { PlanPointer, Tool, ToolContext } from "./tools/tool";
import { SelectTool } from "./tools/selectTool";
import { Compass } from "./ui/compass";
import { manualIsOpen, openManual } from "./ui/manual";
import { MoveTool } from "./tools/moveTool";
import { WALL_MODES, WallTool } from "./tools/wallTool";
import { FOUNDATION_MODES, FoundationTool } from "./tools/foundationTool";
import { foundationElevationTarget } from "./tools/foundationAccessTool";
import { FOUNDATION_TOOL_ICON, SCISSORS_ICON } from "./tools/toolIcons";
import { footprintEdges } from "./document/foundations";
import { exportPaneIsOpen, openExportPane } from "./io/exportPane";
import { elevationLabel, otherFace, wallElevationTarget } from "./tools/elevation";
import { wallPartGeometry } from "./geometry";
import { formatLength, formatSmallLength, type UnitSystem } from "./units";
import { setLengthFormatter, setSmallLengthFormatter } from "./document/rules";

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;

const editor = new Editor();
const viewer = new Viewer($("#viewport"));
const outlines = new PlanOutlines(viewer.overlay);
const highlight = new Highlight(viewer.overlay);
// A whole foundation is highlighted depth-tested, so the walls standing on it stay in view (in Floorplan View they
// vanished under its tint); a part of it picked on its own still shows through whatever covers it.
highlight.supportsOthers = (object) => {
  const id = object.userData.elementId;
  return typeof id === "string" && built?.objects.get(id) === object && getElement(editor.doc, id)?.kind === "foundation";
};
let built: BuiltModel = rebuildModel(viewer.model, editor.doc);

// ---------- messages ----------
const toastEl = $("#toast");
let toastTimer = 0;
function toast(message: string, isError = false) {
  toastEl.textContent = message;
  toastEl.classList.toggle("error", isError);
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (toastEl.hidden = true), isError ? 8000 : 3500);
}
/** Take down a hint that belonged to what was just left (a tool's mode hint). An error stays: it is about something that happened. */
function clearHint() {
  if (toastEl.hidden || toastEl.classList.contains("error")) return;
  clearTimeout(toastTimer);
  toastEl.hidden = true;
}

// ---------- tools ----------
// The length bar stays inside the part of the viewport that is not covered by the inspector.
const lengthBar = new LengthBar($("#overlay"), () => {
  const overlay = $("#overlay").getBoundingClientRect(), inspector = $("#inspector").getBoundingClientRect();
  const right = inspector.width > 0 ? inspector.left - overlay.left : overlay.width;
  return { left: 6, top: 6, right: right - 6, bottom: overlay.height - 6 };
});
/** The group holding a wall's framing members, if the wall has any. */
const framingOf = (wallId: string): THREE.Object3D | undefined => built.framing.get(wallId);
/** What stands for an element on screen: its object - or, for a wall whose finish is off (Framing View), its framing. */
function drawnObject(id: string): THREE.Object3D | undefined {
  const object = built.objects.get(id);
  if (!object || editor.view !== "framing" || object.visible) return object;
  const framing = framingOf(id);
  return framing?.visible ? framing : object;
}
/**
 * The object to highlight for a part of a wall: a framing member is a mesh of its own; a face or a layer is a
 * piece of the wall's one mesh, so a stand-in carrying just that piece is made. Null if the wall has no such part.
 */
function wallPartObject(wallId: string, part: string): THREE.Object3D | null {
  if (part.startsWith("framing:")) {
    let member: THREE.Object3D | null = null;
    framingOf(wallId)?.traverse((o) => { if (!member && o.userData.part === part) member = o; });
    return member;
  }
  const mesh = built.objects.get(wallId) as THREE.Mesh | undefined;
  const geometry = mesh?.isMesh ? wallPartGeometry(mesh, part) : null;
  return mesh && geometry ? partProxy(mesh, geometry) : null;
}
/**
 * The object to highlight for a part of a foundation: its mesh (or group) carrying that userData.part - several
 * meshes when the part is split at grade (its above- and below-grade pieces), then stand-ins for all of them.
 */
function foundationPartObject(foundationId: string, part: string): THREE.Object3D | null {
  const found: THREE.Object3D[] = [];
  const visit = (o: THREE.Object3D) => {
    if (o.userData.part === part) { found.push(o); return; } // (its children are part of it)
    o.children.forEach(visit);
  };
  const object = built.objects.get(foundationId);
  if (object) visit(object);
  if (found.length <= 1) return found[0] ?? null;
  const group = new THREE.Group();
  for (const piece of found) piece.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.visible) return;
    const proxy = partProxy(mesh, mesh.geometry);
    proxy.userData.noEdges = false; // (a solid piece: its edges are real)
    group.add(proxy);
  });
  return group;
}
/** The object to highlight for a part of a wall or of a foundation (see wallPartObject, foundationPartObject). */
function partObject(id: string, part: string): THREE.Object3D | null {
  return getElement(editor.doc, id)?.kind === "foundation" ? foundationPartObject(id, part) : wallPartObject(id, part);
}
/** The part of the single selected wall (or foundation) that has the focus on its own (a face, a layer, a framing member; a footing, a slab...), if any. */
const focusedWallPart = (): string | null => (!editor.selectedComponent && editor.selectedId ? editor.selectedPart : null);
/** The wall an opening, trim run or fixture is on; the foundation an access is cut into. */
function hostOfElement(element: ReturnType<typeof getElement>): string | null {
  if (!element) return null;
  if (element.kind === "access") return element.foundationId;
  return "wallId" in element ? element.wallId : null;
}

/** What is under the pointer in the Selector and Move Tool, tinted faintly to say it can be clicked: an object, or one part of a wall. */
let hovered: { id: string; part: string | null } | null = null;
function syncHover() {
  if (!hovered) { highlight.showHover(null); return; }
  const { id, part } = hovered;
  // A wall carries its full highlight while it is selected with nothing of it in focus.
  const wallInFull = (wallId: string) => editor.selectedIds.includes(wallId) && !editor.selectedComponent && !focusedWallPart();
  if (part) {
    // A part of the selected wall: on a fully highlighted wall it needs the stronger look to show.
    highlight.showHover(partObject(id, part), wallInFull(id));
    return;
  }
  // An object that already has its full highlight gets no tint: a selected wall, or the focused component.
  // While a component or part has the focus its wall is tinted faintly anyway, so hovering the wall adds nothing.
  const full = editor.selectedComponent ? [editor.selectedComponent, ...editor.selectedIds] : editor.selectedIds;
  const object = !full.includes(id) ? drawnObject(id) : undefined;
  // A component of the selected wall lies on a fully highlighted wall: it needs the stronger look to show.
  const element = object ? getElement(editor.doc, id) : undefined;
  const host = hostOfElement(element);
  highlight.showHover(object ?? null, !!host && wallInFull(host));
}
const toolContext: ToolContext = {
  editor, viewer, built: () => built, layer: $("#overlay"), notify: toast,
  hover: (id, part = null) => {
    if ((hovered?.id ?? null) === id && (hovered?.part ?? null) === (id ? part : null)) return;
    hovered = id ? { id, part } : null;
    syncHover();
  },
};
const wallTool = new WallTool(toolContext, lengthBar);
wallTool.onModeChange = () => syncWallMode();
const foundationTool = new FoundationTool(toolContext, lengthBar);
foundationTool.onModeChange = () => syncFoundationMode();
const selectTool = new SelectTool(toolContext);
// Floorplan View, one wall selected, Alt in the Selector: the Wall Tool's openings mode, i.e. the wall's elevation.
// One foundation selected: the Foundation Tool's Access & Penetrations, on the elevation of one of its edges.
selectTool.onAlt = () => {
  if (editor.selected?.kind === "foundation") { editor.setTool("foundation"); foundationTool.stepMode(); return; }
  editor.setTool("wall"); wallTool.stepMode();
};
const tools: Record<ToolId, Tool> = {
  select: selectTool,
  move: new MoveTool(toolContext),
  wall: wallTool,
  foundation: foundationTool,
};
let activeTool: Tool = tools[editor.tool];
/** Tools work in the 3D and Floorplan views; Free View is for looking only. */
const toolsLive = () => editor.view !== "free";

document.querySelectorAll<HTMLButtonElement>("#toolbar .tool").forEach((button) =>
  button.addEventListener("click", () => editor.setTool(button.dataset.tool as ToolId)));

// ---------- inspectors ----------
const inspectors = new Inspectors($("#inspector"), editor, () => built, toast);

// ---------- keeping the screen in step with the editor ----------
// Views are on the numpad keys, tools on the number keys above the letters.
const VIEW_NAMES: Record<ViewMode, string> = {
  free: "Free View - Numpad 1", "3d": "3D View - Numpad 2", floorplan: "Floorplan View - Numpad 3", framing: "Framing View - Numpad 4",
};
const VIEW_KEYS: Record<string, ViewMode> = { Numpad1: "free", Numpad2: "3d", Numpad3: "floorplan", Numpad4: "framing" };
const TOOL_KEYS: Record<string, ToolId> = { Digit1: "select", Digit2: "move", Digit3: "wall", Digit4: "foundation" };

/**
 * Framing View shows the model without its finish skin (the framing of every wall, x-ray style); every
 * other view shows it finished. A rebuilt model starts finished, so this is asked again after each rebuild.
 */
function syncModelView() { built.setModelView(editor.view === "framing" ? "framing" : "finish"); }
syncModelView();

/** Which stories are shown in full; the others are very faded. Free View always shows the whole building. */
function syncStoryDisplay() {
  const active = editor.activeStory;
  const below = storiesInOrder(editor.doc).filter((s) => s.level < active.level).pop();
  for (const story of editor.doc.stories) {
    const full = editor.view === "free" || editor.visibility === "all" || story.id === active.id ||
      (editor.visibility === "below" && story.id === below?.id);
    built.setStoryFaded(story.id, !full);
  }

  // Outlines make walls read clearly from straight above; they are a Floorplan View thing.
  const meshes = editor.view === "floorplan"
    ? [...built.storyGroups.values()].filter((g) => !g.userData.faded).flatMap((g) => g.children)
    : [];
  outlines.update(meshes);
}
/**
 * When the active story or the Show setting changes, objects on a story that is now faded drop out of the
 * selection: they could not be clicked, and the arrow keys would move them unseen.
 */
function dropFadedSelection() {
  const visible = editor.selectedIds.filter((id) => {
    const element = getElement(editor.doc, id);
    const story = element ? storyOf(editor.doc, element) : undefined;
    return !story || !built.storyGroups.get(story.id)?.userData.faded;
  });
  if (visible.length !== editor.selectedIds.length) editor.setSelection(visible);
}
/** The object drawn for the focused component - or just its named part (a wainscot's cap), when one was picked. */
function componentObject(): THREE.Object3D | undefined {
  const object = editor.selectedComponent ? built.objects.get(editor.selectedComponent) : undefined;
  if (!object || !editor.selectedPart) return object;
  let part: THREE.Object3D | undefined;
  object.traverse((o) => { if (!part && o.userData.part === editor.selectedPart) part = o; });
  return part ?? object;
}
function syncSelection() {
  const selected = editor.selectedIds.map((id) => drawnObject(id)).filter((o) => !!o) as THREE.Object3D[];
  // With a component in focus, it gets the full highlight and its wall only the faint tint of a hover.
  // The same for a part of the wall itself (a face, a layer, a framing member): the part in full, the wall faint.
  const part = focusedWallPart();
  const focus = componentObject() ?? (part ? partObject(editor.selectedId!, part) : null);
  // In Framing View that faint wall is all of its framing members at once: fainter still and without edges there,
  // or the member in focus could not be told from its neighbors.
  // A foundation is many solid pieces drawn x-ray style over each other: its context is the faint fill alone too.
  const crowd = editor.view === "framing" || editor.selected?.kind === "foundation";
  if (focus) highlight.show([focus], selected, crowd); else highlight.show(selected);
  syncHover();
  inspectors.render();
  activeTool.refresh();
}
/** What the pointer is over may act differently after a change of selection (a wall's components become clickable): read it again. */
function replayPointer() {
  if (toolsLive() && lastPointer) activeTool.pointerMove({ ...planPointer(lastPointer.event, lastPointer.inside), shift: shiftHeld, ctrl: ctrlHeld, replay: true });
}
/** The display-units formatter, for the messages of the document's rules. */
function syncRuleUnits() {
  setLengthFormatter((meters) => formatLength(meters, editor.units));
  setSmallLengthFormatter((meters) => formatSmallLength(meters, editor.units)); // (sizes such as "2 in")
}
function syncTool() {
  document.querySelectorAll<HTMLButtonElement>("#toolbar .tool").forEach((button) => {
    const on = button.dataset.tool === editor.tool;
    button.classList.toggle("active", on);
    button.setAttribute("aria-pressed", String(on));
  });
  for (const id of Object.keys(tools)) document.body.classList.toggle(`tool-${id}`, editor.tool === id);
}
function syncView() {
  viewer.setMode(editor.view);
  for (const mode of Object.keys(VIEW_NAMES)) document.body.classList.toggle(`view-${mode}`, editor.view === mode);
  syncModelView();
  syncViewLabel();
  syncStoryDisplay();
  syncSelection(); // what stands for a wall on screen differs between the finished model and its framing
}
/** How many pixels of the viewport's right side the inspector covers (0 when it is not shown). */
function coveredRight(): number {
  const inspector = $("#inspector").getBoundingClientRect(), area = $("#viewport").getBoundingClientRect();
  return inspector.width > 0 ? Math.max(0, area.right - inspector.left) : 0;
}
/**
 * Wall Elevation (Floorplan View looking at a wall's face): point the camera at the face the editor names,
 * or go back to the aerial camera when there is none.
 * @param keepView the wall may have changed under the elevation: follow it, but leave the user's pan and zoom alone
 */
function syncElevation(keepView = false) {
  const elevation = editor.elevation;
  const wall = elevation ? getElement(editor.doc, elevation.wallId) : undefined;
  // (a foundation's elevation looks at the face of its perimeter wall along one footprint edge)
  const target = elevation && wall?.kind === "wall" ? wallElevationTarget(editor.doc, wall, elevation.face)
    : elevation?.edgeId && wall?.kind === "foundation" ? foundationElevationTarget(editor.doc, wall, elevation.edgeId, elevation.face) : null;
  if (target) viewer.showElevation(target, coveredRight(), keepView); else viewer.clearElevation();
  document.body.classList.toggle("view-elevation", !!target);
  syncViewLabel();
}
/** An elevation lasts only while its wall is the single selection. */
function endStaleElevation() {
  if (editor.elevation && editor.selectedId !== editor.elevation.wallId) editor.setElevation(null);
}
/** Leave a Wall Elevation for the aerial view; the Wall Tool goes back to drawing walls with it. */
function leaveElevation() {
  restartTool(); // (first: a Wall Tool still in a face mode would ask for its elevation again)
  editor.setElevation(null);
}
/** Tell the view label how much of the viewport's right side the inspector covers, so it centers in what is left (see tool-overlays.css). */
function placeViewLabel() {
  const label = $("#view-label");
  const inspector = $("#inspector").getBoundingClientRect(), area = (label.offsetParent ?? document.body).getBoundingClientRect();
  label.style.setProperty("--covered", `${inspector.width > 0 ? Math.max(0, area.right - inspector.left) : 0}px`);
}
window.addEventListener("resize", placeViewLabel);
/** The view's name, and beside it the Wall Tool's mode when it is not drawing walls. */
function syncViewLabel() {
  const label = $("#view-label");
  placeViewLabel();
  // (in an elevation the name says what is shown instead of repeating the key: "Floorplan View - Wall Elevation (Interior face)")
  label.textContent = editor.elevation ? `Floorplan View - ${elevationName(editor.elevation)}` : VIEW_NAMES[editor.view];
  // The active drawing tool's mode: the Wall Tool's when it is not drawing walls; the Foundation Tool's always (its type or Access & Penetrations).
  const modeLabel = editor.tool === "foundation" ? foundationTool.modeLabel : wallTool.modeLabel;
  if (modeLabel) {
    const mode = document.createElement("span");
    mode.className = "wall-mode-label";
    mode.textContent = modeLabel;
    label.append(mode);
  }
}
/** What an elevation shows: "Wall Elevation (Interior face)", or for a foundation's edge "East foundation wall (Exterior face)". */
function elevationName(elevation: NonNullable<typeof editor.elevation>): string {
  const element = getElement(editor.doc, elevation.wallId);
  if (element?.kind !== "foundation") return elevationLabel(elevation.face);
  const edge = footprintEdges(element).find((e) => e.id === elevation.edgeId);
  return `${edge?.name ?? "Foundation wall"} (${elevation.face === "interior" ? "Interior" : "Exterior"} face)`;
}
/** The Foundation Tool's mode (Alt) and type: a body class, the scissors on its toolbar button in Access & Penetrations, and the view label. */
const foundationButton = $<HTMLButtonElement>('#toolbar .tool[data-tool="foundation"]');
foundationButton.insertAdjacentHTML("afterbegin", FOUNDATION_TOOL_ICON);
const foundationModeIcon = document.createElement("span");
foundationModeIcon.className = "tool-mode-icon";
foundationModeIcon.hidden = true;
foundationButton.insertBefore(foundationModeIcon, foundationButton.querySelector(".tool-tip"));
function syncFoundationMode() {
  for (const mode of FOUNDATION_MODES) document.body.classList.toggle(`foundation-mode-${mode}`, foundationTool.mode === mode);
  const access = foundationTool.mode === "access";
  foundationModeIcon.hidden = !access;
  foundationModeIcon.innerHTML = access ? SCISSORS_ICON : "";
  foundationButton.dataset.mode = foundationTool.mode;
  foundationButton.dataset.type = String(foundationTool.typeNumber);
  syncViewLabel();
}
/** The Wall Tool's mode (Alt): a body class for the cursor, the mode's icon on the toolbar button, and the view label. */
const wallButton = $<HTMLButtonElement>('#toolbar .tool[data-tool="wall"]');
const wallModeIcon = document.createElement("span");
wallModeIcon.className = "tool-mode-icon";
wallModeIcon.hidden = true;
wallButton.insertBefore(wallModeIcon, wallButton.querySelector(".tool-tip"));
function syncWallMode() {
  for (const mode of WALL_MODES) document.body.classList.toggle(`wall-mode-${mode}`, wallTool.mode === mode);
  const icon = wallTool.modeIcon;
  wallModeIcon.hidden = !icon;
  wallModeIcon.innerHTML = icon ?? "";
  wallButton.dataset.mode = wallTool.mode;
  if (wallTool.mode === "fixtures") wallButton.dataset.fixture = wallTool.fixtureType; else delete wallButton.dataset.fixture;
  syncViewLabel();
}
function syncUnits() {
  syncRuleUnits();
  viewer.setGrid(editor.grid.cell, editor.grid.majorEvery);
  lengthBar.setUnits(editor.units);
  $("#opt-units-value").textContent = editor.units === "metric" ? "Metric" : "Imperial";
  document.querySelectorAll<HTMLButtonElement>("#units-pane [data-units]").forEach((b) =>
    b.setAttribute("aria-checked", String(b.dataset.units === editor.units)));
  inspectors.render();
  activeTool.refresh();
}
/** Drop whatever the active tool had half-done (a wall chain) and start it afresh. */
function restartTool() {
  activeTool.deactivate();
  if (toolsLive()) activeTool.activate();
}

editor.on("document", () => {
  highlight.clearRefused();
  built = rebuildModel(viewer.model, editor.doc);
  syncModelView();
  viewer.setPlaneElevation(editor.activeStory.baseElevation); // the active story may have moved up or down
  syncStoryDisplay();
  endStaleElevation();
  if (editor.elevation) syncElevation(true); // the wall may have moved or changed size
  // A focused part that the wall no longer has (a layer of the assembly it had, a framing member that is gone): back to the wall.
  const part = focusedWallPart();
  if (part && !partObject(editor.selectedId!, part)) editor.focusPart(null);
  syncSelection();
});
editor.on("selection", () => { endStaleElevation(); syncSelection(); replayPointer(); });
editor.on("elevation", () => { syncElevation(); activeTool.refresh(); replayPointer(); });
// A change the document's rules refused: it was taken back, and the message names what was in the way -
// which shows in red for a moment (instead of the selection's orange).
editor.on("rejected", () => {
  toast(editor.lastRejection ?? "That change is not possible.", true);
  const refused = editor.lastRejectionId ? drawnObject(editor.lastRejectionId) : undefined;
  highlight.flashRefused(refused ? [refused] : []);
});
editor.on("activeStory", () => {
  restartTool(); // a chain of walls cannot carry over to another story
  viewer.setPlaneElevation(editor.activeStory.baseElevation);
  syncStoryDisplay();
  dropFadedSelection();
  inspectors.render();
});
editor.on("visibility", () => { syncStoryDisplay(); dropFadedSelection(); inspectors.render(); });
editor.on("restore", () => {
  inspectors.cancelEdits();
  // The Wall Tool keeps its chain through Undo / Redo (stepping back to the last wall's end); others restart.
  if (toolsLive() && activeTool.restore) activeTool.restore(); else restartTool();
});
editor.on("units", syncUnits);
editor.on("tool", () => {
  activeTool.deactivate();
  clearHint(); // (before the new tool starts: a hint of its own - the Selector's Alt into the Wall Tool - comes after)
  // A targeted joint only means something to the Move Tool; the object itself stays selected.
  if (editor.selectedJoint && editor.tool !== "move") editor.select(editor.selectedId);
  // A Wall Elevation is for the Wall Tool's face modes and for selecting on the face; moving walls is done from above.
  if (editor.tool === "move") editor.setElevation(null);
  activeTool = tools[editor.tool];
  if (toolsLive()) activeTool.activate();
  syncTool();
  syncViewLabel(); // (the Foundation Tool shows its type there)
});
editor.on("view", () => {
  activeTool.deactivate();
  syncView();
  if (toolsLive()) activeTool.activate();
});

/** The last pointer event over the viewport, kept so the cursor can be re-read when the camera moves under it. */
let lastPointer: { event: PointerEvent; inside: boolean } | null = null;
/** Whether Shift is down right now (the last pointer event may be older than the last key press). */
let shiftHeld = false;
/** Whether Ctrl (or Cmd) is down right now. */
let ctrlHeld = false;
const compass = new Compass($("#viewport"));
// When the camera moves under a still cursor, the cursor is over a new spot on the plane.
viewer.onCameraChange = () => {
  compass.update(viewer.heading());
  if (toolsLive() && lastPointer) activeTool.pointerMove({ ...planPointer(lastPointer.event, lastPointer.inside), shift: shiftHeld, ctrl: ctrlHeld, replay: true });
  else activeTool.refresh();
};

syncView();
syncTool();
syncUnits();
syncSelection();
syncWallMode();
syncFoundationMode();

// ---------- pointer ----------
function planPointer(e: PointerEvent, inside = true): PlanPointer {
  const r = viewer.dom.getBoundingClientRect();
  return {
    screenX: e.clientX - r.left, screenY: e.clientY - r.top, clientX: e.clientX, clientY: e.clientY, inside,
    point: inside ? viewer.pointerToPlane(e.clientX, e.clientY) : null, shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey,
  };
}
viewer.dom.addEventListener("pointermove", (e) => {
  shiftHeld = e.shiftKey;
  ctrlHeld = e.ctrlKey || e.metaKey; // (also corrects a Ctrl whose key-up went to a dialog)
  lastPointer = { event: e, inside: true };
  if (toolsLive()) activeTool.pointerMove(planPointer(e));
});
viewer.dom.addEventListener("pointerleave", (e) => {
  lastPointer = { event: e, inside: false };
  if (toolsLive()) activeTool.pointerMove(planPointer(e, false));
});
// The camera controls treat Shift / Ctrl + right-drag as an orbit and Shift / Ctrl + middle-drag as a pan.
// Here the middle button is the only orbit and Shift is the Wall Tool's axis lock, so a right or middle
// press is handed to the controls without its modifier keys. (Runs first: registered before the handler below.)
$("#viewport").addEventListener("pointerdown", (e) => {
  if (!e.isTrusted || e.target !== viewer.dom || (e.button !== 1 && e.button !== 2) || !(e.shiftKey || e.ctrlKey || e.metaKey)) return;
  e.stopImmediatePropagation();
  viewer.dom.dispatchEvent(new PointerEvent("pointerdown", {
    bubbles: true, cancelable: true, composed: true, pointerId: e.pointerId, pointerType: e.pointerType, isPrimary: e.isPrimary,
    clientX: e.clientX, clientY: e.clientY, screenX: e.screenX, screenY: e.screenY, button: e.button, buttons: e.buttons,
    altKey: e.altKey, shiftKey: false, ctrlKey: false, metaKey: false,
  }));
}, true);
// No autoscroll or paste from the middle button over the drawing.
viewer.dom.addEventListener("mousedown", (e) => { if (e.button === 1) e.preventDefault(); });
viewer.dom.addEventListener("auxclick", (e) => { if (e.button === 1) e.preventDefault(); });
// Listening on the viewport during the capture phase puts the tools ahead of the camera controls
// (which listen on the canvas itself), so a tool can decide whether this press may orbit the camera.
$("#viewport").addEventListener("pointerdown", (e) => {
  if (e.target !== viewer.dom) return;
  shiftHeld = e.shiftKey;
  lastPointer = { event: e, inside: true };
  // Take keyboard focus off whichever button or field was used last.
  if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) document.activeElement.blur();
  // A press that closes the options pane or a drop-down does only that: with any button, it does not also
  // place a point, change the selection, pan or orbit.
  if (!menu.hidden || anyDropdownOpen()) { closeMenu(); closeAllDropdowns(); e.stopPropagation(); return; }
  if (e.button === 2) rightPress = { x: e.clientX, y: e.clientY }; // (a right-click, if it comes back up where it went down)
  if (e.button !== 0) return; // right = pan, middle = orbit: the camera controls take it, whatever the tool is doing
  if (toolsLive()) activeTool.pointerDown(planPointer(e));
}, true);
// A right-click - the right button pressed and released without dragging - is the active tool's (the Foundation
// Tool's menu at the cursor). A drag is the pan it always was, and the right button never places anything.
let rightPress: { x: number; y: number } | null = null;
/** How far (pixels) the pointer may travel between the right button's press and release and still be a click, not a pan. */
const RIGHT_CLICK_SLOP = 5;
window.addEventListener("pointerup", (e) => {
  if (e.button !== 2 || !rightPress) return;
  const click = Math.hypot(e.clientX - rightPress.x, e.clientY - rightPress.y) <= RIGHT_CLICK_SLOP;
  rightPress = null;
  if (!click || !toolsLive() || !activeTool.contextMenu || modalIsOpen() || manualIsOpen()) return;
  const r = viewer.dom.getBoundingClientRect();
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return;
  activeTool.contextMenu(planPointer(e));
}, true);
// No browser menu over the drawing (the camera controls already stop it on the canvas; this covers the markers on top).
$("#viewport").addEventListener("contextmenu", (e) => { if (e.target === viewer.dom || $("#overlay").contains(e.target as Node)) e.preventDefault(); });

// ---------- files ----------
/** The name of the file last saved or loaded, offered again at the next Save. */
let fileName = "building.json";

const describe = () => {
  const parts = Object.values(ELEMENT_KINDS)
    .map((k) => [editor.doc.elements.filter((e) => e.kind === k.kind).length, k] as const)
    .filter(([n]) => n > 0)
    .map(([n, k]) => `${n} ${(n === 1 ? k.label : k.plural).toLowerCase()}`);
  return parts.length ? parts.join(", ") : "an empty design";
};

/** Finish whatever is being typed in a field, so it is part of what happens next. */
function commitField() {
  if (typingInField(document.activeElement)) (document.activeElement as HTMLElement).blur();
}

async function save() {
  commitField();
  const result = await saveFile(serializeDocument(editor.doc), fileName, JSON_FILE);
  if (result.saved) { editor.markSaved(); fileName = result.name; toast(`Saved ${result.name} (${describe()})`); }
}

async function load() {
  commitField();
  // The file explorer has to open straight from the click or key press, so any question comes after the file is chosen.
  const file = await openTextFile($<HTMLInputElement>("#file-input"));
  if (!file) return;
  try {
    const parsed = parseDocument(file.text);
    if (!parsed.ok) {
      const more = parsed.errors.length > 2 ? ` (and ${parsed.errors.length - 2} more)` : "";
      toast(`Could not load ${file.name}: ${parsed.errors.slice(0, 2).join("; ")}${more}`, true);
      return;
    }
    if (editor.dirty && !(await confirmPane(`Load ${file.name}?`, "It replaces the current design, which has changes that were not saved.", "Load anyway"))) return;
    editor.setDocument(parsed.doc);
    fileName = file.name;
    toast(`Loaded ${file.name} (${describe()})`);
  } catch (e: any) {
    toast(`Could not load ${file.name}: ${e?.message ?? e}`, true);
  }
}

/** The size of the export pane's preview pictures (pixels). */
const EXPORT_PREVIEW = { width: 300, height: 200 };

/** The building as it really is - finished, whatever is faded or skinned on screen right now - for exporting and its previews. */
function showForExport() {
  built.setModelView("finish");
  for (const story of editor.doc.stories) built.setStoryFaded(story.id, false);
}

async function exportModel() {
  if (built.objects.size === 0) { toast("Nothing to export yet - draw a wall first."); return; }
  commitField();
  // First the choice: Entire foundation, or Visible building geometry (nothing below grade) - each with a preview.
  let belowGrade = false;
  viewer.model.traverse((o) => { if (isBelowGrade(o)) belowGrade = true; });
  showForExport();
  const previews = {
    entire: viewer.snapshot(EXPORT_PREVIEW.width, EXPORT_PREVIEW.height, (o) => excludedFromExport(o, "entire")),
    visible: viewer.snapshot(EXPORT_PREVIEW.width, EXPORT_PREVIEW.height, (o) => excludedFromExport(o, "visible")),
  };
  syncModelView();
  syncStoryDisplay();
  const choice = await openExportPane({ previews, belowGrade });
  if (!choice) return;
  try {
    showForExport();
    const glb = await toGlb(viewer.model, choice);
    syncModelView();
    syncStoryDisplay();
    const suffix = choice === "visible" && belowGrade ? "-above-grade" : "";
    const result = await saveFile(glb, fileName.replace(/\.json$/i, "") + suffix + ".glb", GLB_FILE);
    if (result.saved) toast(`Exported ${result.name} (${result.bytes.toLocaleString()} bytes)`);
  } catch (e: any) {
    syncModelView();
    syncStoryDisplay();
    toast("Export failed: " + (e?.message ?? e), true);
  }
}

function deleteSelected() {
  // With one component of a wall in focus, only that component goes; its wall stays selected.
  const component = editor.component;
  if (component) {
    const name = displayName(component);
    const extra = removeElement(editor.doc, component.id).length - 1;
    editor.documentChanged();
    toast(extra > 0 ? `Deleted ${name} and ${extra} attached object${extra > 1 ? "s" : ""}` : `Deleted ${name}`);
    return;
  }
  const elements = editor.selectedElements;
  if (!elements.length) return;
  // A face, a layer or a framing member - or a footing, a slab, a pier of a foundation - is not an object of its own:
  // it cannot be deleted (and Delete must not take the whole wall when the user was looking at one part of it).
  if (focusedWallPart()) {
    const whole = elements[0].kind === "foundation" ? "foundation" : "wall";
    toast(`This is a part of ${displayName(elements[0])} and cannot be deleted on its own. Press Esc to go back to the ${whole}.`);
    return;
  }
  const names = elements.map(displayName);
  let removed = 0;
  for (const element of elements) if (editor.doc.elements.includes(element)) removed += removeElement(editor.doc, element.id).length;
  editor.documentChanged();
  const what = names.length === 1 ? names[0] : `${names.length} objects`;
  const extra = removed - names.length;
  toast(extra > 0 ? `Deleted ${what} and ${extra} attached object${extra > 1 ? "s" : ""}` : `Deleted ${what}`);
}

// ---------- keyboard ----------
const typingInField = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));
window.addEventListener("keydown", (e) => {
  shiftHeld = e.shiftKey;
  ctrlHeld = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();
  if (manualIsOpen()) { // the Manual has the keyboard until it is closed
    if ((e.ctrlKey || e.metaKey) && (key === "s" || key === "l")) e.preventDefault();
    return;
  }
  if (modalIsOpen() || exportPaneIsOpen()) { // the warning pane (or the export pane) must be answered first
    if ((e.ctrlKey || e.metaKey) && (key === "s" || key === "l")) e.preventDefault();
    return;
  }
  // A modifier key on its own (Ctrl stops the Wall Tool's snapping, Shift locks its axis) goes straight to the tool,
  // whatever other modifiers are already down.
  if (["Control", "Meta", "Shift", "Alt"].includes(e.key)) {
    if (toolsLive() && !typingInField(e.target)) {
      // Alt belongs to the Wall Tool (it steps through walls / openings / fixtures): the browser must not
      // also move the keyboard focus to its menu bar.
      // (Likewise the Selector's Alt on a wall in Floorplan View, which opens that wall's elevation.)
      const used = activeTool.keyDown(e);
      if (e.key === "Alt" && (editor.tool === "wall" || editor.tool === "foundation" || used)) e.preventDefault();
    }
    return;
  }
  // Ctrl + arrow keys belong to the Move Tool (changing a wall's length), so they go to the tool below.
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.code.startsWith("Arrow")) {
    // Save and Load work from anywhere; Undo and Redo leave text fields to their own undo.
    if (key === "s") { e.preventDefault(); if (!e.repeat) void save(); }
    else if (key === "l") { e.preventDefault(); if (!e.repeat) void load(); }
    else if (!typingInField(e.target) && (key === "y" || (key === "z" && e.shiftKey))) { e.preventDefault(); if (!editor.redo()) toast("Nothing to redo"); }
    else if (!typingInField(e.target) && key === "z") {
      e.preventDefault();
      if (toolsLive() && activeTool.undoStep?.()) return; // e.g. a wall chain's start point, which is not in the document
      if (!editor.undo()) toast("Nothing to undo");
    }
    return;
  }
  if (typingInField(e.target)) return;
  if (e.key === "Escape" && (!menu.hidden || anyDropdownOpen())) { closeMenu(); closeAllDropdowns(); return; }
  // The active tool gets the key first: while a wall chain is open, the number keys type a length.
  if (toolsLive() && activeTool.keyDown(e)) { e.preventDefault(); return; }
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  if (VIEW_KEYS[e.code]) {
    e.preventDefault();
    // The key of the view that is already on: from a Wall Elevation, that is the way back to the aerial view.
    if (editor.elevation && VIEW_KEYS[e.code] === editor.view) leaveElevation(); else editor.setView(VIEW_KEYS[e.code]);
  }
  else if (TOOL_KEYS[e.code]) editor.setTool(TOOL_KEYS[e.code]);
  // Wall Elevation: Left / Right arrow turns to the wall's other face.
  else if (editor.elevation && (e.code === "ArrowLeft" || e.code === "ArrowRight")) {
    e.preventDefault();
    editor.setElevation({ ...editor.elevation, face: otherFace(editor.elevation.face) });
  }
  else if (key === "r") viewer.resetCamera(coveredRight());
  else if (e.key === "Delete" && toolsLive()) deleteSelected();
});
window.addEventListener("keyup", (e) => {
  shiftHeld = e.shiftKey;
  ctrlHeld = e.ctrlKey || e.metaKey;
  if (e.key === "Alt" && (editor.tool === "wall" || editor.tool === "foundation" || editor.tool === "select") && toolsLive() && !typingInField(e.target)) e.preventDefault(); // (see keydown)
  if (toolsLive()) activeTool.keyUp(e);
});
// A button clicked with the mouse does not keep keyboard focus, so Enter or Space pressed later
// (to finish a typed length, say) cannot press it again. Buttons reached with Tab are left alone.
document.addEventListener("click", (e) => {
  const button = e.detail > 0 && e.target instanceof Element ? e.target.closest("button") : null;
  if (button && button === document.activeElement) button.blur();
});

// ---------- options menu ----------
const menuButton = $("#menu-button"), menu = $("#options"), unitsItem = $("#opt-units"), unitsPane = $("#units-pane");
const helpItem = $("#opt-help"), helpPane = $("#help-pane");
function openUnitsPane(open: boolean) {
  unitsPane.hidden = !open;
  unitsItem.setAttribute("aria-expanded", String(open));
  if (open) openHelpPane(false);
}
function openHelpPane(open: boolean) {
  helpPane.hidden = !open;
  helpItem.setAttribute("aria-expanded", String(open));
  // the Help pane opens level with its item
  if (open) { helpPane.style.top = `${helpItem.offsetTop - 6}px`; openUnitsPane(false); }
}
function closeMenu() {
  menu.hidden = true;
  openUnitsPane(false);
  openHelpPane(false);
  menuButton.setAttribute("aria-expanded", "false");
}
menuButton.addEventListener("click", () => {
  if (!menu.hidden) { closeMenu(); return; }
  menu.hidden = false;
  menuButton.setAttribute("aria-expanded", "true");
});
document.addEventListener("pointerdown", (e) => {
  if (e.target === viewer.dom) return; // the viewport's own handler closes the menu
  if (!menu.hidden && !menu.contains(e.target as Node) && !menuButton.contains(e.target as Node)) closeMenu();
});
unitsItem.addEventListener("click", () => openUnitsPane(unitsPane.hidden !== false));
unitsPane.querySelectorAll<HTMLButtonElement>("[data-units]").forEach((b) =>
  b.addEventListener("click", () => { editor.setUnits(b.dataset.units as UnitSystem); openUnitsPane(false); }));
$("#opt-save").addEventListener("click", () => { closeMenu(); void save(); });
$("#opt-load").addEventListener("click", () => { closeMenu(); void load(); });
$("#opt-export").addEventListener("click", () => { closeMenu(); void exportModel(); });
helpItem.addEventListener("click", () => openHelpPane(helpPane.hidden !== false));
$("#opt-manual").addEventListener("click", () => { closeMenu(); openManual(); });

// Closing or reloading the tab with unsaved changes asks first.
window.addEventListener("beforeunload", (e) => { if (editor.dirty) e.preventDefault(); });

// For the automated checks and for poking around in the browser console.
(window as any).__cad = { editor, viewer, tools, wallTool, foundationTool, highlight, get built() { return built; } };
