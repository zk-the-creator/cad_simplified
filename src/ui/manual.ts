// Help > Manual: how the editor is used, section by section, with the bound keys and buttons set in
// little boxes inside the explanation. Where a section has controls of its own, they are listed below
// its explanation: the control on the left, what it does on the right.
// Keep this in step with the "Controls" section of README.md (same text, generated from it).

/** A key or mouse button, set in a little box. */
const K = (key: string) => `<kbd>${key}</kbd>`;
/** Keys pressed together. */
const KK = (...keys: string[]) => keys.map(K).join(" + ");
const ARROWS = `${K("\u2191")} ${K("\u2193")} ${K("\u2190")} ${K("\u2192")}`;

export interface ManualSection {
  title: string;
  /** Paragraphs of explanation. Centered when `centered` is set. */
  body: string[];
  centered?: boolean;
  /** Controls of this section: [control, what it does]. A button is listed once; key combinations count as their own control. */
  rows?: [string, string][];
}

export const MANUAL_LEGEND = `${K("LMB")} left mouse button &nbsp;·&nbsp; ${K("MMB")} middle mouse button (the wheel, pressed) &nbsp;·&nbsp; ${K("RMB")} right mouse button`;

export const MANUAL_SECTIONS: ManualSection[] = [
  {
    title: "Camera and Views",
    body: [
      `The camera is moved with the mouse: drag with ${K("MMB")} to orbit (in Floorplan View, which looks straight down and does not turn, it pans instead), drag with ${K("RMB")} to pan, and turn the wheel to zoom. ${K("R")} puts the camera back where it started. The left button never moves the camera - it belongs to the tools. The compass at the top of the viewport shows which way the camera faces.`,
      "The four views decide what the camera may do and what is shown:",
    ],
    rows: [
      [K("Numpad 1"), "Free View - look around freely; every panel and tool is hidden."],
      [K("Numpad 2"), "3D View - perspective, with the tools; the cursor is mapped onto the active story's floor."],
      [K("Numpad 3"), "Floorplan View - straight down, north at the top; the camera pans and zooms but does not turn."],
      [K("Numpad 4"), "Framing View - 3D View as an x-ray: the finished skin is taken off and the framing of every wall shows (studs, plates, headers, king and jack studs, sills, cripples), rebuilt around each rough opening."],
    ],
  },
  {
    title: "Toolbar",
    centered: true,
    body: [
      `Using ${K("LMB")} or the bound keys you can select a tool; hovering over a button reveals an information panel that explains what the control does.`,
      `Every tool uses the ordinary arrow cursor. While it is not over something the tool can act on, a small icon beside the cursor says what the tool does (the Move Tool's arrows, the Wall Tool's brick wall or scissors or fixture, the Foundation Tool's slab with its type number); over something it can act on, the tool's own markers take over.`,
    ],
  },
  {
    title: "Selector Tool - key 1",
    body: [
      "Picks the object to look at. The selected object is highlighted and the Property Inspector shows everything about it; several objects can be selected at once, and then the inspector shows what they have in common.",
      "A wall carries its own components: openings (windows, doors, cased openings, passages, niches), trim and fixtures. The first click on a wall always selects the wall. Once it is selected, each of its components can be clicked on its own: the component is highlighted, the wall fades to a faint tint, and the Property Inspector shows that object alone - its name, its Location (the wall, then the story) and a Details section with everything about it. The wall's name in Location leads back to the wall, with the list that holds the object open and in view. The wall's faces, the layers of its assembly (the strips on its top and ends) and, in Framing View, its framing members can be clicked the same way. In Floorplan View only what can be seen from above can be picked; to reach the rest of a wall, open its elevation (Wall Tool, Alt). An object under the cursor is tinted faintly to show what a click would pick.",
    ],
    rows: [
      [K("LMB"), "On an object: select it. On a component of the selected wall: focus that component. On the wall itself again: back to the whole wall. On empty space: clear the selection."],
      [`${K("Shift")} + ${K("LMB")}`, "On an object: add it to the selection, or take it out again (whole walls only)."],
      [K("Delete"), "Delete the selected objects, with everything attached to them - or, with a component focused, only that component."],
      [K("Esc"), "Step back: from a component to its wall, then clear the selection."],
    ],
  },
  {
    title: "Move Tool - key 2",
    body: [
      `The Move Tool repositions what is already drawn, precisely and from the keyboard, so walls line up exactly without dragging. Pick a target - a whole object, or one joint of a wall - and move it in grid steps with the arrow keys (${ARROWS}), as seen from the camera but snapped to north, east, south and west, so "up" on the screen is always the way you expect. Several objects can be targeted and moved together as one. An object under the cursor is tinted faintly to show it can be picked.`,
      `A joint is an endpoint of a wall; when picked it can be moved with the arrow keys. The joint moves exactly one step in the pressed direction (shifting a hair along the wall, so the length stays the same) and the wall pivots about its other end. If the press runs mostly along the wall (within 45 degrees of the line the wall had when the joint was picked), the whole wall moves instead. To make the wall longer or shorter, hold ${K("Ctrl")} with the arrows.`,
      `Every value can also be typed in the Property Inspector under Position & Dimensions, which follows the same rules.`,
    ],
    rows: [
      [K("LMB"), "On an object: target the whole object. On the end of a wall: target that joint (a filled square marks it); again on the same corner: step to the next wall that ends there. On empty space: clear the target."],
      [KK("Shift", "LMB"), "Add an object to the target; all of them then move together as one (their joints are hidden)."],
      [ARROWS, "Move the target one grid step (0.1 m, or 6 in) ahead, back, left or right."],
      [`${K("Shift")} + arrows`, "The same, in fine steps: 1 cm, or 1 in."],
      [`${K("Ctrl")} + arrows`, "On a joint: change the wall's length - away from the other end makes it longer, toward it shorter."],
      [`${KK("Ctrl", "Shift")} + arrows`, "Change the length in fine steps (1 cm, or 1 in), for precise sizing."],
      [K("Esc"), "Clear the target."],
    ],
  },
  {
    title: "Wall Tool - key 3",
    body: [
      `The Wall Tool draws walls on the active story, one after another in a chain: each wall starts where the last one ended, until you end the chain. A preview shows the next wall and its length as you move the mouse.`,
      `For an exact length, just type it - e.g. 3.5, 8ft, 8' 6", 240cm (a bare number is in the display units). The cursor ring hides while you type, and comes back on the new end once the wall is placed, toward the cursor.`,
      `The cursor snaps as it goes, and its look says to what: to a wall end on the active story (a solid green box), to the top of a wall end of the story below (a green box with open sides - an anchor; once a wall of this story ends there, it shows as a wall end), and, with a slight pull, to grid-line crossings (the blue ring grows a little, and more where two major lines cross); otherwise it moves on a 0.1 m (6 in) grid. A room closed back on its first point gets every wall's exterior face on the outside.`,
      `The Wall Tool has two more modes, for what goes into a wall; ${K("Alt")} steps through them: walls, openings, fixtures, and back to walls (changing tool or view also goes back to walls). Both work on the one selected wall. In 3D View the wall's face toward the camera is tinted and gets a grid of its own (lines every 6 in, heavier every 2 ft; in metric 0.1 m and 0.5 m), and the cursor snaps to it, with the same slight pull toward crossings. With no wall selected, the first click on a wall picks it; a click on another wall makes that wall the one being worked on. In Floorplan View, Alt with a wall selected turns the camera to look straight at that wall's face - its elevation - where the same two modes work; ${K("\u2190")} and ${K("\u2192")} flip to the wall's other face, and going back to walls mode returns to the view from above. While the elevation is open, the Selector can pick any object of that wall.`,
      `<b>Openings mode</b> (scissors beside the cursor; on the wall's face a square marks the corner): click one corner of the opening on the wall's face, move to see the cut-out and its size, and click the opposite corner to cut it. The new opening appears in the Property Inspector under Openings, as <i>Unlisted</i>, until you choose its type there - window, door, cased opening, untrimmed passage or niche - which gives it the parts and settings of that type. An opening that would not fit - past the wall's end or top, too close to a corner for its framing, or overlapping another opening - is refused with the reason, and the cut-out you are drawing turns red as soon as it would break a rule - that includes a header that would not fit under the wall's top plates.`,
      `<b>Fixtures mode</b> (the cursor shows the fixture): click to mount the fixture on the wall's face. The cursor is pulled toward the usual height of the fixture (a receptacle low, a switch at 48 in), shown as a line on the grid. The grid is left out where nothing can be mounted: inside openings, on trim, and where the fixture's edge would come within 4 in of the wall's edges or an opening. Placing a fixture marks its wall as carrying power or water. Each fixture joins its system (electrical or plumbing) by its type; wiring and piping come later, with a tool of their own.`,
    ],
    rows: [
      [K("LMB"), "Place a point: the first starts the chain, every further one places a joint and carries on from it. While a length is typed, it places the wall at that length instead."],
      [K("Enter"), "Place the typed length, toward the cursor (a click does too)."],
      [K("Backspace"), "Correct the typed length; clearing it brings the cursor ring back."],
      [`${K("Shift")} (held)`, "Lock the wall to the X or Z axis. Held when typing starts, the lock stays on until that wall is placed; Shift pressed while typing (for the inch mark) does not lock."],
      [`${K("Ctrl")} (held)`, "No snapping at all: the point goes exactly where the cursor is."],
      [KK("Ctrl", "Z"), "Take back the last wall; the chain carries on from the previous joint. With no wall placed yet, it takes back the start point."],
      [K("Alt"), "Step to the next mode: walls, openings, fixtures. It acts when the key is released."],
      [`${K("\u2191")} ${K("\u2193")}`, "Fixtures mode: step through the fixtures that can be placed."],
      [`${K("\u2190")} ${K("\u2192")}`, "Wall elevation (from Floorplan View): look at the wall's other face."],
      [K("Esc"), "End the chain. Openings mode: drop the first corner."],
    ],
  },
  {
    title: "Foundation Tool - key 4",
    body: [
      `The Foundation Tool draws the building's footprint, chooses what supports it, and shows the result in section: the footprint says where the house sits in plan, the section what a view from above cannot - where the floor sits against the ground, how far the foundation goes below it, and whether the space under the house is solid, a crawlspace or a basement. A foundation is an editable assembly, like a wall's: its slab, perimeter walls and footings belong to it while keeping their own sizes and materials.`,
      `Footprints are drawn on the bottom story only, with the same cursor as the Wall Tool (grid, pull toward crossings, ${K("Shift")} to lock an axis, ${K("Ctrl")} for no snapping). Each click adds a corner; the footprint is built only when you click its first corner again, and only if it is a closed shape that does not cross itself and is large enough - anything else (Esc, another tool) drops it. Corners of existing foundations show a green box, so a garage slab can start where the house foundation ends.`,
      `${K("\u2191")} and ${K("\u2193")} choose the type, shown as a number on the cursor: 1 Slab-on-grade, thickened edge (the default) - 2 Slab-on-grade, stem wall - 3 Crawlspace - 4 Basement - 5 Pavement (driveways, sidewalks) - 6 Pier and beam.`,
      `A right-click on a foundation (not a pavement) offers <b>Place walls along perimeter</b>: exterior walls whose outer core faces stand on the foundation's edges (siding or trim changes leave that alignment alone). A right-click on a closed loop of walls offers <b>Create foundation from walls</b>: a footprint from the walls' outer core faces, angled corners included. A right-click never places anything, and a drag with the right button still pans.`,
      `${K("Alt")} switches to <b>Access & Penetrations</b> (the cursor shows scissors): cut a crawlspace access, a basement window or door, or a utility sleeve into a foundation wall (or a sleeve through a slab) with two clicks, then choose its type in the Property Inspector - as with the Wall Tool's openings.`,
      `Select a foundation to see and change it in the Property Inspector: its type and assembly preset, footprint (corners, dimensions, named edges), elevations (the grade is the outdoor ground and stays independent of the stories), and its slab, perimeter walls, footings and supports - only the parts its type has - with a section drawing across any edge. What the rules find (U.S. minimums, frost depth, clearances, supports) is shown at the top and next to the field it concerns. Click a part of the foundation (the footing strip, the wall, the slab, a pier) to see that part on its own.`,
    ],
    rows: [
      [K("LMB"), "Add a corner; on the first corner: close and build the footprint."],
      [`${K("\u2191")} ${K("\u2193")}`, "Choose the foundation type (1 - 6)."],
      [K("RMB"), "Click (no drag) on a foundation or a loop of walls: the menu with Place walls along perimeter / Create foundation from walls. Drag: pan."],
      [K("Alt"), "Switch between the footprint and Access & Penetrations."],
      [K("Esc"), "Drop the footprint being drawn."],
    ],
  },
  {
    title: "Property Inspector",
    body: [
      `The Property Inspector shows the selected object: its name, where it sits in the building (Location), its Position & Dimensions and - for walls - Wall Type & Assembly, Framing, Faces, Boundaries & Exposure, Openings, Trim & Transitions, Connections & Ends and Fixtures & Services. With several walls selected, a value they differ in reads <i>Mixed</i>, and a change applies to all of them.`,
      `${K("LMB")} on a section title folds the section away or opens it again (only Position & Dimensions starts open; your choices are remembered), on a name in Location it shows that object - or makes that story the active one - and a double-click on the name box renames the object.`,
      `In Position & Dimensions every value can be typed; typed values follow the Move Tool's rules. X and Z move the object by its center, a joint's X or Z pivots the wall about its other end, keeping its length (or moves the wall whole when the change runs along it), Rotation turns the wall about its center, Length slides the end joint along the wall, and Height is set as typed. Under Placement, Story states the story the wall belongs to (it cannot be reassigned), Base Offset lifts its bottom above the story's floor, and Alignment says what the drawn line stands for: the wall's centerline, a face of its core, or a finished face. Y and Thickness are shown but cannot be typed: Y follows from the story and the base offset, and the thickness is the sum of the assembly's layers. A value that makes no sense is refused with a message.`,
      `Wall Type & Assembly picks the kind of wall and one of its assemblies, and lists that assembly's layers in order from the exterior side with their thicknesses. Boundaries & Exposure records, for each face, what it adjoins (a room, outdoors, an unconditioned garage, soil, a wet area...) and its moisture exposure as a percentage. Connections & Ends shows what each end of the wall meets and records how corners, T-junctions, free ends, the floor and the ceiling or roof are handled.`,
      `Openings lists the wall's openings by type - Unlisted cuts first, then Windows, Doors, Cased Openings, Passages and Niches; an object's name is a link that shows it on its own, and its chevron folds its settings open in place - Size & Placement (the rough opening that was cut, and the size of the window or door unit inside it), the panes of its type (for a window: Frame & Sash, Layout, Appearance & Hardware, Movement; for a door: Operation, Leaf Arrangement, Direction, Leaf Design, Glazing, Frame & Accessories, Movement) and Opening Treatment. A new cut, trim run or fixture is shown on its own as soon as it is made. A door shows its swing arc or travel arrow on the floor, and anything in the way of the swing, or in a pocket door's cavity, is flagged in its item. Trim & Transitions lists the wall's trim runs - baseboard, crown, casing, chair rail, wainscoting, panel molding, battens, pilasters, corner trim, reveals and finish transitions - each with its application, profile, size, material, extent and end treatment. Fixtures & Services lists the fixtures mounted on the wall by system, and says whether they make the wall hot (power) or wet (water). A face, a layer of the assembly or a framing member that was clicked is shown on its own in the same way as an opening, with the wall's name leading back.`,
      `The wall's openings, trim and fixtures follow it through every edit. A change that would leave one of them impossible - a wall shortened until a window no longer fits - is refused, and the message names what is in the way.`,
      `Under Faces, the colored line beside Interior (amber) and Exterior (blue) tells the two faces apart, and the words in it say which way each one looks. The <b>Swap Orientation</b> button beside the Faces title exchanges the wall's inside and outside. Click a color box to give a face a color of its own; the little circular arrow beside it goes back to the material's color. Texture direction is an angle: 0° points up, 90° to the right, 180° down. Finish regions are bands of a face with another finish - tile below a given height, paint above it.`,
    ],
    rows: [
      [K("Enter"), "Apply a typed value (leaving the field does too)."],
      [K("Esc"), "Go back to the value before typing."],
    ],
  },
  {
    title: "Inspector pane & Active Story",
    body: [
      `The pane on the right has two tabs, Properties and Active Story. The <b>swap</b> button at its top right shows both at once, half each, or goes back to tabs; the button to its right folds every section of the pane at once. Small sizes - trim, frames, layer thicknesses - are shown and typed in inches (millimeters in metric).`,
      `The active story is the floor you are working on; choose it in the story drop-down. <b>Add Top Story</b> and <b>Add Bottom Story</b> add a story above the building or below it (a basement) and switch to it, and the <b>trash can</b> deletes the active story with everything on it (it asks first). Two small arrow buttons beside the drop-down step one story up or down. Under the buttons, the story's name heads everything that belongs to it; the pencil beside the name (or a double-click) renames it. New Wall Height is the height of the story and of its walls (short walls keep their own); the stories above move with it. Show chooses which stories are drawn in full: the active one only, with the floor below, or all.`,
    ],
  },
  {
    title: "Options menu",
    body: [
      `The button at the top right opens the Options menu. Display Units switches between metric and imperial for everything shown and typed. Save writes the design to a file and Load opens one. Export Model writes the building as a .glb mesh for other programs. Help > Manual opens this page.`,
    ],
  },
  {
    title: "Keys",
    body: [
      `These work whichever tool is out. While a wall's length is being typed, number keys go into the length - after Esc, the number keys and the numpad pick tools and views again.`,
    ],
    rows: [
      [K("Delete"), "Delete the selected object(s)."],
      [KK("Ctrl", "Z"), "Undo."],
      [`${KK("Ctrl", "Y")} or ${KK("Ctrl", "Shift", "Z")}`, "Redo."],
      [KK("Ctrl", "S"), "Save the design."],
      [KK("Ctrl", "L"), "Load a design."],
      [K("Esc"), "End a wall chain, clear the selection, or close a pane (this one too)."],
    ],
  },
];

/** Open the manual over a faded screen. Esc, the close button or a click outside closes it. */
export function openManual(): void {
  let root = document.getElementById("manual");
  if (!root) {
    root = document.createElement("div");
    root.id = "manual";
    root.innerHTML = `<div class="manual-box panel" role="dialog" aria-modal="true" aria-labelledby="manual-title">
      <div class="manual-head"><h2 id="manual-title">Manual</h2><button type="button" class="manual-close" aria-label="Close">\u00d7</button></div>
      <div class="manual-body"><p class="manual-legend">${MANUAL_LEGEND}</p></div></div>`;
    const body = root.querySelector(".manual-body")!;
    for (const section of MANUAL_SECTIONS) {
      const box = document.createElement("section");
      box.className = "manual-section" + (section.centered ? " centered" : "");
      box.innerHTML = `<h3>${section.title}</h3>${section.body.map((p) => `<p>${p}</p>`).join("")}` +
        (section.rows ? `<dl>${section.rows.map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join("")}</dl>` : "");
      body.appendChild(box);
    }
    document.body.appendChild(root);
    const close = () => { root!.hidden = true; window.removeEventListener("keydown", onKey, true); };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
      // Tab stays in the box (its only control is the close button), so nothing behind it can be reached.
      if (e.key === "Tab") { e.preventDefault(); (root!.querySelector(".manual-close") as HTMLElement).focus(); }
      // The reading keys scroll the list.
      const scroller = root!.querySelector(".manual-body") as HTMLElement;
      const by: Record<string, number> = { ArrowDown: 40, ArrowUp: -40, PageDown: scroller.clientHeight - 40, PageUp: -(scroller.clientHeight - 40), " ": scroller.clientHeight - 40 };
      if (e.key in by) { e.preventDefault(); scroller.scrollBy({ top: by[e.key] }); }
      if (e.key === "Home" || e.key === "End") { e.preventDefault(); scroller.scrollTop = e.key === "Home" ? 0 : scroller.scrollHeight; }
    };
    root.addEventListener("pointerdown", (e) => { if (e.target === root) close(); });
    root.querySelector(".manual-close")!.addEventListener("click", close);
    (root as any).openKeys = () => window.addEventListener("keydown", onKey, true);
  }
  root.hidden = false;
  (root as any).openKeys();
  (root.querySelector(".manual-close") as HTMLElement).focus();
}

export const manualIsOpen = (): boolean => { const m = document.getElementById("manual"); return !!m && !m.hidden; };
