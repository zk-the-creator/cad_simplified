# CAD Simplified

A floor-plan editor with a 3D viewer that exports the model as a mesh (.glb).
It runs locally in the browser; Node handles development and packaging.

This README is the guideline for the software: the **Building Document** (the engine's data),
the **interface layout**, and where each part lives in the code.

---

## 1. Ground rules

| | |
|---|---|
| **Space** | X/Z is the ground plane, **+Y is up** (the same as glTF, so exports need no axis conversion). |
| **Units** | Everything is stored in **meters**. Metric / imperial conversion happens only when a value is typed in or shown (`src/units.ts`). |
| **Standards** | Construction follows **U.S. practice**: stud sizes (2x4, 2x6), spacings on center (16 in o.c.), assemblies, window and door types, millwork and fixtures use U.S. terms and sizes, and all wording uses U.S. spelling (center, color, molding). The catalogs write sizes as inches times `0.0254`, so the stored values are still meters. |
| **Stack** | Node 22 + npm, TypeScript, three.js (viewer, OrbitControls, GLTFExporter), plain HTML/CSS. Vite is the dev server and bundler; Vitest runs the unit tests. |

Accepted length input: `8ft`, `8'`, `8 ft 6 in`, `8' 6"`, `5' 6 1/2"`, `96in`, `2.4 m`, `240cm`, `2400 mm`.
A number without a unit is read in the current display units (feet for imperial, which is the default; meters for metric).
**Small sizes** - trim, frames, jambs, layer thicknesses, and a door's or window's unit and rough opening sizes - are shown and read in inches with the "in" postfix
(`5 1/2 in`, `36 in` - a size of a foot or more still reads in inches; metric: millimeters, `140 mm`):
there a bare `5` means 5 in, not 5 ft, and a typed inch mark (`5 1/2"`) is read too (`formatSmallLength` / `parseSmallLength` in `src/units.ts`).
Areas read in square feet or square meters (`formatArea`: `1200 sq ft`, `111.48 m²`).

---

## 2. The engine: the Building Document

The main engine is a **Building Document** that describes the structure, plus a set of
**geometry functions** that turn its elements into meshes. The document is plain data (it is what
*Save* writes as JSON); the 3D scene is always rebuilt from it and holds nothing the document does not.

### 2.1 What the document contains

| Element | Information | Used to generate |
|---|---|---|
| **Story** | ID, name, base elevation, default wall height ("New Wall Height") | A drawing plane, and a group for that floor's meshes. |
| **Foundation** | Reference story, foundation type (1 - 6), assembly preset, **footprint** (its corners, each starting an edge with a stable ID and an optional name), elevations (its top relative to the story, the grade absolute), and its parts - slab, perimeter wall, footing, thickened edge, interior footings and pads, crawlspace, basement, pavement, piers and beams - each with its own sizes and materials | One named mesh per part: the slab, the thickened edge, the foundation wall and the perimeter footing along each edge, the crawlspace floor, pavement sections, piers, beams...; what crosses grade is split there (see 2.4). |
| **Access / Penetration** | Parent foundation ID, host (a footprint edge's ID, or the slab), type (unlisted, crawlspace access, basement window, basement door, utility sleeve), distance along the edge (or a point on the slab), width, height, sill height, and the options of its type | A hole in a foundation wall (or a sleeve through the slab) and what fills it: an access door or panel, a basement window with its window well, a basement door, a utility sleeve (see 2.4.3). |
| **Floor** | Story, footprint, thickness, material | A slab with top, bottom and side faces. *Not drawn yet.* |
| **Wall** | Story, start and end points in plan, height, base offset, alignment, core material, hot/cold, wet/dry, the **support** (the foundation edge it stands on, or none) - and its **assembly**: wall type, assembly preset (ordered layers; the thickness is their sum), framing, two **faces** (interior, exterior) with finish regions, what each face adjoins, and how its ends, bottom and top connect | A wall along the drawn line with its openings cut out of it; each face shows its own finish (see 2.3). |
| **Opening** | Parent wall ID, type (unlisted, window, door, cased opening, untrimmed passage, niche), distance along the wall, rough opening width and height, sill height, opening treatment, and the options of its type | A hole in its parent wall (a niche: a recess in one face) and what fills it: a window unit, a door in its frame, jambs and casing... (see 2.3.1). |
| **Trim** | Parent wall ID, face (or opening), application, profile, face size and projection, material, extent, a treatment for each end, and for corner trim whether it wraps the wall's end | Baseboard, crown, casing, chair rail, wainscoting and other millwork on a face of the wall (see 2.3.2). |
| **Fixture** | Parent wall ID, face, fixture type, system, distance along the wall, elevation, rotation | An outlet, switch, light or plumbing outlet mounted on a face of the wall (see 2.3.3). |
| **Framing** | Parent wall ID, stud size, spacing | *Not used: the framing settings live on the wall itself (its assembly, 2.3), and the studs are generated from them. This separate element stays in the file format for now and may be dropped.* |
| **Roof** | Footprint, eave elevation, ridge direction, pitch, overhang | A simple gable roof. |
| **Electrical or Plumbing** | System type, ordered 3D points, diameter or width | Visible conduit or pipe segments with bends. |
| **Material** | ID, name, display color, surface pattern | A reusable appearance assigned to objects. Every document has a small built-in library (painted drywall, plaster, OSB sheathing, poured concrete, concrete block, wood boards, ceramic tile, beadboard paneling, wood paneling). |

Notes on individual fields:

- **Hot/cold and wet/dry** on a wall are booleans. They do not care *where* the wires or pipes are,
  only that they are somewhere in the wall. In the file: `hot: true` = hot, `false` = cold; `wet: true` = wet, `false` = dry.
  Both are **derived, never typed**: a wall is hot exactly while it hosts an electrical fixture and wet while it hosts a plumbing one
  (`syncHotWet` in `fixtures.ts`, run after every change and on load - like the thickness, a wrong value in a file is simply corrected).
- **Story numbering** goes up one at a time: **Story 1 is the ground floor**, Story 2 the floor above,
  **Story 0 the first basement level**. (The file keeps this as a `level` number next to the story's ID and name.)
- **Every element has an ID and a name.** The ID (`wall-1`) never changes and is what other elements refer to;
  the name ("Wall 1") is what the user sees and can change. Openings, trim and fixtures are named after what they
  are, with the number of their ID: "Opening 3" becomes "Window 3" when its type is chosen; "Baseboard 1",
  "Duplex Receptacle 4"; a foundation is "Foundation 2" and its cuts "Access 1", then "Basement Window 1". A name the user typed is kept.

### 2.2 Relations

- **Stories are stacked, and everything is placed relative to its story.** A story's base elevation is never
  typed in: Story 1 sits on the project origin, and each story above starts where the one beneath it ends
  (its *New Wall Height*). Changing a story's height therefore moves every story above it, and because
  walls (and everything else) are positioned relative to their story, they all get new world heights
  without being touched. Changing *New Wall Height* also sets the height of every wall on that story,
  except Short Walls, which keep their own (a loaded file may still hold a wall of another height; it keeps it until the story's height is next set).
  (`restackStories`, `setStoryWallHeight` in `document.ts`.)
- **Parent walls.** Openings, trim and fixtures name their parent wall and are positioned *relative to it*
  (a distance along the wall from its start, and a height above its bottom - the wall-local coordinates of 2.3.4).
  Their place in the world is worked out from the wall every time, so **if the wall moves, turns, or changes
  story, everything on it follows**. Removing a wall removes what is hosted on it; removing an opening removes the casing trim that goes around it.
- **Story and system are two separate groupings of the same elements.** A story groups by floor;
  a system (`electrical`, `plumbing`) groups by service. A fixture belongs to its wall's story and, by its type, to
  a system: a receptacle on a wall of *Story 2* is in *Story 2* and in *Electrical* at the same time, so the user
  can isolate the whole second floor, or all plumbing across the house. The wall supplies the mount location and
  the face; the system owns the connection and the route (wiring and piping come later).
- **Foundations carry what stands on them.** A foundation belongs to its **reference story** (the bottom story, whose floor it carries), and its elevations are
  relative to that story's base - except **grade**, the outdoor ground surface, which is an absolute elevation and independent of the stories (2.4.2).
  A wall's `support` names the foundation and the footprint edge (by the edge's stable ID) it stands on. Reshaping the footprint - moving a corner with the
  Move Tool or typing it in the Property Inspector - moves the ends of the walls standing on the two edges that meet there; moving the whole foundation
  takes its supported walls (with everything they host) and its accesses along. Accesses and penetrations name their foundation and the edge (or the slab)
  they are cut into and are placed along that edge from its start, so they follow it. Removing a foundation removes its accesses; the walls on it stay, with their support cleared.
- **Materials** are stored once and referred to by ID, so many objects share one appearance.

### 2.3 Walls: assembly and faces

*A wall is a wall assembly with two independently editable faces. The assembly describes how the wall itself
is built; each face describes what someone sees from that side. Openings, trim and fixtures attach to the
wall by ID, so they follow it when it moves.*

**Placement.** A wall is a drawn line (start and end) on a story. Two values say where its body is relative to that line:

- **Base offset** (`baseOffset`) - the height of the wall's bottom above its story's floor. 0 = standing on the floor; it may be negative.
- **Alignment** (`alignment`) - what the drawn line stands for: the wall's **centerline** (the default), one **face of
  its core** (the studs or concrete; exterior or interior side), or a **finished face** (exterior or interior). The body is
  shifted sideways accordingly (`alignmentOffset`, `wallAxis` in `assemblies.ts`), and everything on the wall - openings, trim, fixtures, corner fills - moves with it.

**Wall type and assembly.**

| Wall type | Default assembly | What it looks like |
|---|---|---|
| **Interior Partition** | 4½ in thick; 2x4 studs at 24 in o.c., non-bearing, single top plate | Painted drywall on both sides. The default for new walls. |
| **Exterior Wall** | 7¼ in thick; 2x6 studs at 16 in o.c., bearing, double top plate, fire blocking | Lap siding outside (over OSB sheathing), painted drywall inside. |
| **Foundation Wall** | 8 in thick; poured concrete core, bearing | Gray concrete with form-tie holes on both sides. |
| **Short Wall (Pony Wall)** | 4½ in thick, **42 in tall** (a half wall); 2x4, non-bearing | Drywall both sides, with a wooden cap board on top. Keeps its own height when the story's New Wall Height changes. |

Choosing a type applies its preset (default assembly, framing, faces, boundaries, connections; the Short Wall its height).
Each type then offers several **assembly presets** (`ASSEMBLIES` in `assemblies.ts`), each a named, **ordered list of layers from the
exterior face to the interior face**, every layer with a name, a thickness and a role (finish, sheathing, membrane, core, insulation, air gap):

| Wall type | Assembly presets |
|---|---|
| Interior Partition | 2x4 partition with ½ in gypsum board (default) · 2x6 plumbing wall · 2x4 with ⅝ in Type X gypsum board · 2x4 sound wall with resilient channel · 2x4 wet wall with cement backer board · 2x3 partition |
| Exterior Wall | 2x6 with lap siding (default) · 2x4 with lap siding · 2x6 board and batten · 2x6 brick veneer (with a 1 in air gap) · 2x6 stucco · 2x6 lap siding with 1 in continuous insulation |
| Foundation Wall | 8 in poured concrete (default) · 10 in poured concrete · 8 in concrete block · 12 in concrete block · 8 in poured, furred and finished inside · 8 in poured with 2 in exterior insulation |
| Short Wall | 2x4 pony wall (default) · 2x6 pony wall |

For example the default exterior wall is: ¾ in lap siding, ½ in OSB sheathing and house wrap, 2x6 wood studs with batt insulation (5½ in), ½ in gypsum board = 7¼ in.

**Thickness is derived, never typed.** A wall's `thickness` is the sum of its assembly's layers (`wallLayers`, `layersThickness`).
In a framed assembly the core layer is as deep as the wall's own studs, so changing the stud size under Framing changes the thickness too.
The value is kept in the file so a saved file explains itself, but it is recomputed on load and after every change - a wrong number in a file is simply corrected.
Choosing an assembly also sets the wall's core type and stud size, and the cladding its exterior finish layer stands for.

**Framing**: core type (wood studs, steel studs, poured concrete, concrete block), bearing / non-bearing (choosing
one applies a framing preset that suits it), stud size (2x3, 2x4, 2x6, 2x8) and spacing (12, 16, 19.2 or 24 in o.c.), bottom and top plates,
blocking, corner backing, and **Opening** framing - header, king studs, jack studs, rough sill - for the rough openings in the wall.
A concrete core has no studs, so those settings are hidden for it. The studs, plates and headers are generated from
these settings and rebuilt around every opening; the **Framing View** shows them (see 2.7).

**Faces**: `interior` and `exterior`, each with a finish material, a color (or the material's own), a texture
scale and a **texture direction as an angle in degrees** (`textureAngle`: 0° points up, 90° to the right, 180° down, as you look at the face;
siding and brick courses default to 90°, board and batten to 0°). The exterior face can also have a **cladding** (lap siding, board and batten, brick veneer,
stucco), which covers its material. Patterns are drawn at real size (siding boards 15 cm, bricks 20 x 6.7 cm,
form ties every 60 cm), tinted with the color.

**Finish regions** (`faces.<role>.regions`): bands of a face with another finish, each with an id, a name, *from* and *to* heights
above the wall's bottom, a material and an optional color - tile below 4 ft and paint above it, for example. They are drawn over the
face as bands, cut by the openings like the face itself. Regions of one face may not overlap (the inspector refuses it).

**Boundaries & exposure** (`boundaries.interior`, `boundaries.exterior`): for each face, a list of everything it **adjoins** - conditioned room,
unconditioned room, garage (unconditioned), outdoors, covered porch, soil / below grade, crawl space, attic, wet area (shower or tub surround), adjacent dwelling unit -
and its **moisture exposure** as a percentage, 0 to 100. New walls start with what suits their type (an exterior wall: a conditioned room inside, outdoors at 50% outside;
a foundation wall: soil at 80%). This is recorded for later work on foundations and moisture; nothing is computed from it yet.

**Connections & ends** (`connections`): how the wall behaves at a **corner** (mitered; butt joint, this wall runs through; butt joint, this wall stops against the other),
at a **T-junction** (butt; framed intersection; ladder blocking), the finish of a **free end** (drywall wrap, corner bead, end cap trim, exposed core),
what it **meets at the floor** (subfloor, concrete slab, foundation wall, footing) and **above** (ceiling, floor framing, roof, open).
These are recorded with the wall; the geometry does not act on them yet - corners are still drawn with the generated fill of 2.7.
(Trim does look at the corner itself - what the drawing shows at each end of the wall - see 2.3.2.)

**Sides**: which physical side is the exterior is `exteriorSide` (`left` / `right`, looking along the wall
from its start to its end, seen from above). New walls are exterior on the left - so a room drawn clockwise
(as seen from above) has its exterior faces outside. **Swap Orientation** flips it. An interior partition has no outdoors; its "exterior" is simply its other face.

Corner fills take the look of the face on their side (as a flat color).

#### 2.3.1 Openings

An opening is one element kind (`opening`) with a `type`. It starts as **unlisted** - just the hole that was cut with the Wall Tool -
and becomes a **window**, **door**, **cased opening** (a doorway without a door), **untrimmed passage** or **niche** when its type is chosen
(`setOpeningType`); it then gets that type's options with U.S. default sizes, and loses the options of the type it was.

Every opening has:

- its **rough opening** - the hole the wall's framing leaves free, which is what the user cut: `distanceAlongWall` (from the wall's start to the
  **center** of the hole), `width`, `height`, and `sillHeight` (its bottom above the wall's bottom). A door, a cased opening and a passage always
  start at the floor: choosing one of those types extends the hole down to the bottom of the wall, keeping its top where it was.
- an **opening treatment** - how the hole itself is finished: head shape (square, arched, segmental arch), lining (none, drywall return, wood jamb, bullnose corners) and sill (none, drywall sill, stool and apron, sloped exterior sill).
  Under an arched or segmental head the window or door **follows the curve**: its frame, each sash with its glass and grille, and a door's leaf are shaped to the head
  (a door with a transom keeps square leaves, and the transom lite takes the curve).

**Rough opening vs. unit.** A window or door has a size of its own (`unitWidth`, `unitHeight`), kept apart from the rough opening.
A window unit starts ½ in smaller than its rough opening (shim space); a door's leaf is what is left after the jambs, the shim space, the gap under the door and any sidelights and transom.
The unit may never be larger than its rough opening. The framing around the hole (king and jack studs, header, rough sill) belongs to the *wall* (Framing > Opening), not to the window or door.

**Windows** (`window`):

- **Preset** - Fixed / Picture, Single-Hung, Double-Hung, Horizontal Slider / Glider, Casement, Awning. A preset sets how the sashes are arranged and move, and the usual latch and handle; sizes, frame, glazing and grille are kept.
- **Frame & sash** - the **window frame** is the fixed perimeter of the unit (face width, depth, material: vinyl, wood, aluminum-clad wood, aluminum, fiberglass, steel, composite; color); a **sash** holds the glass and may move (face width, thickness). They are named apart so "frame width" is never ambiguous.
- **Layout** - the unit split into columns (listed left to right) or rows (top to bottom), each section with a proportion and fixed or operable. A wide fixed center with a narrow casement on each side is one window with proportions 1, 2, 1.
  Casements side by side are **mirrored**: each hinges on its outer edge (the leftmost on the left, the rightmost on the right; a single casement hinges where Movement says).
- **Appearance & hardware** - glazing (clear, frosted / obscure, tinted, patterned), grille pattern (none, colonial, prairie, diamond, top row only), latch (none, single cam, double cam, casement lock, awning lock), handle (none, lift rail, finger lifts, crank, pull). "Double cam latch" is hardware; "double-hung" is how the sashes move.
- **Movement** - the hinge edge or slide direction (`axis`), the allowed travel (degrees for a hinge, a share of the sash's own size for a slide) and a preview opening percentage.

**Doors** (`door`):

- **Operation** - hinged, sliding, pocket, bi-fold.
- **Leaf arrangement** - single; pair, equal width; pair, unequal width (with the active leaf's share, 50 - 80%); moving panel + fixed panel. For a pair, which leaf is the active one.
- **Direction** - hinge side and the face it swings toward (hinged, bi-fold), or the slide direction (sliding, pocket).
- **Leaf design** - flush, paneled (2, 4 or 6 panels), partially glazed (half-lite), full-lite; leaf thickness.
- **Leaf material & color** - painted wood, primed MDF, stained oak, stained walnut, stained mahogany, fiberglass, steel, black steel & glass (`DOOR_MATERIALS`; stained leaves show a wood grain), and an optional color of its own over the material's.
- **Glazing** - clear, frosted / obscure, tinted, patterned; chosen separately from the leaf design (it also applies to sidelights and transom).
- **Frame & accessories** - jamb (flat, split, rabbeted) and its thickness, a casing style for the interior and for the exterior face (none, colonial, ranch, craftsman, stepped, flat) and its width, the **frame color** (jambs and casing; painted white unless set), threshold (none, flat, saddle, adjustable sill), handle (knob, lever, pull, handleset, flush pull, none) and lockset (passage, privacy, keyed entry, keyed entry + deadbolt, dummy) - offered together as one choice -, the **handle height** (the center of the handle / lockset above the bottom of the leaf: 36 in to start with, 30 to 48 in allowed), the **hardware finish** (satin nickel, polished chrome, matte black, oil-rubbed bronze, polished brass - handle, lockset and hinges), sidelight (none, left, right, both) and its width, transom (none, fixed, operable) and its height, peephole. Sidelights and a transom share the door's rough opening.
- **Movement** - pivot or track (follows from operation and direction), maximum travel, preview opening percentage.

A new door is a single hinged six-panel door; in an Exterior Wall it starts as an entry door (thicker leaf, adjustable sill, handleset, keyed lock).

**Cased opening** (`cased`): jamb kind, thickness and material, color, a casing style per face and its width.
**Untrimmed passage** (`passage`): the wall finish turns the corner into the hole - corner finish (square corner bead, bullnose, chamfered) and color.
**Niche** (`niche`): a recess that stops inside the wall - the face it is cut into, its **depth** (always less than the wall's thickness), shelves, back finish (match the wall, tile, wood) and color.

**Left and right** of a window or door (hinge side, active leaf, slide direction, sidelight, the order of a window's columns) are always as seen standing on the **interior** side.

#### 2.3.2 Trim & transitions

A trim element (`trim`) belongs to a **face** of its wall or to an **opening** in it. Three separate choices describe it - where it runs, what its cross-section looks like, and how it ends:

- **Application** (where it runs):

  | Application | What it is | Starts as |
  |---|---|---|
  | Baseboard | Along the floor; stops at doors and other openings that reach the floor | 5½ in high, ¾ in projection |
  | Crown Molding | Along the top of the wall | 4⅝ in drop, 3 in projection |
  | Casing | Around an opening on one face: both sides and the head, and the sill of a window | 2¼ in wide |
  | Chair Rail / Wainscot Cap | A horizontal run across the face at an elevation | at 36 in |
  | Wainscoting | A finish region from the wall's bottom up to a top elevation, optionally **capped** by a rail | top at 36 in, beadboard, capped |
  | Panel Molding (Picture-Frame) | Closed rectangles of molding on the face, repeated along the wall | panels 24 x 30 in |
  | Batten | A vertical strip, usually repeated at a spacing | 1½ in wide, every 16 in |
  | Pilaster | A flat column standing out from the face, with optional base and capital | 6 in wide, 1 in deep |
  | Corner Trim | A vertical strip at the ends of the face; it can **wrap the wall's end** | 1⅛ in wide, wrapping |
  | Reveal / Shadow Gap | A recessed joint with a width and a depth - a real groove cut into the face | ½ x ½ in |
  | Finish Transition | A thin strip on the shared boundary between two finish regions | at 48 in |

- **Profile** (the shape seen if you sliced across the trim): square, eased, beveled, stepped, decorative (ogee), or **custom** - a cross-section stored with the trim as points (`customProfile`).
- **Face size** - `height` (the height of a horizontal run, the width of a vertical one) and `projection` (how far it stands out from the wall; for a reveal, how deep it is cut in): "5½ in high, ¾ in projection".
- **Material & finish** - a U.S. millwork list (`TRIM_MATERIALS`): painted wood, painted or primed MDF, primed finger-joint pine, poplar, stained wood, clear and knotty pine, red and white oak, maple, cherry, walnut, mahogany, Douglas fir, cedar, cellular PVC, polyurethane, polystyrene, plaster, fiber cement, aluminum, stainless steel, brass, tile bullnose, stone - and an optional color.
- **Face, elevation & extent** - the face it is on, its elevation above the wall's bottom where that applies, and its extent: the whole wall, between two points along the wall, or around an opening.
- **Joint / end treatment** - miter, butt, cope, or return (a return turns the exposed end back toward the wall), chosen **for each end** of the run (`ends.start` at the wall's start, `ends.end` at its end).
- **Wraps the end** (`wrapsEnd`, corner trim only; on for new corner trim) - the strip turns around the wall's end: at a corner onto the neighboring wall's face, at a free end across the end surface and onto the other face. Off: it stays on its own face.
- What the application needs besides: `spacing` (battens, panel molding), panel width and height, pilaster base and capital, and for wainscoting its finish material and whether it is capped.

Where the pieces actually run is worked out from the wall every time (`trimRuns`): a baseboard stops at a door, a chair rail stops at a window and its casing, so trim never has to be re-cut by hand when an opening is added.

**Corners.** The ends of a run look at the neighboring wall (`faceCornerAt` / `faceCorner` in `corners.ts` say whether a face meets an *inside* corner - the neighbor turns toward the face, or the wall's end butts into another wall's side -, an *outside* corner, or nothing).
A mitered run stops at the neighbor's face in an inside corner and runs on around an outside one, cut on the line that halves the corner - so two baseboards meet cleanly at both kinds, also where the walls are not square to each other; at a free end it is cut square.
**A reveal is a real groove**: the wall's face is cut back by the reveal's depth over its width along the run, and the trim is the groove's dark inside (never deeper than the wall allows, so grooves on both faces cannot meet).

#### 2.3.3 Fixtures & services

A fixture (`fixture`) is mounted on a face of its wall at a distance along the wall and an elevation (both to its center), and can be turned (`rotation`, degrees; 0 = upright). Its type (`FIXTURE_TYPES`) gives its size, its **usual mounting height** (a duplex receptacle 16 in, a switch 48 in, a wall sconce 66 in, a shower head 80 in...) and its **system**:

- **Electrical** - duplex receptacle, GFCI receptacle, weatherproof receptacle, 240 V receptacle (range / dryer), single-pole switch, three-way switch, dimmer switch, wall sconce, exterior wall light, junction box, thermostat, data jack, coax jack.
- **Plumbing** - hose bibb, stop valve (angle stop), shower valve, shower head, tub spout, washing-machine outlet box, ice-maker outlet box, sink drain stub-out, drain cleanout.

A fixture joins its system when it is placed (and changes system if its type is changed to one of the other system), and it marks its wall: hot for an electrical fixture, wet for a plumbing one (2.1).
**Where it may go** (`fixtureNoGoRects`, `fixtureSpotProblem`): its **edge** - not its center - keeps 4 in (`FIXTURE_EDGE_MARGIN`) from the wall's ends, top and bottom and from every opening, and it cannot sit on trim or on a door's casing (a wainscoting's cap counts as trim, but its paneling does not: receptacles and switches may be mounted on wainscoting as on drywall; touching is fine).
Wiring and piping are not part of this yet; they will get a tool and a view of their own.

#### 2.3.4 Wall-local coordinates

Everything hosted on a wall is stored, checked and built in the wall's own coordinates:

- the origin is at the wall's **start**, on the centerline of the wall's **body** (the drawn line shifted by the alignment), at the wall's **bottom** (its story's base plus its base offset);
- **X** runs along the wall toward its end, **Y** up, **Z** across: +Z is the wall's right side and -Z its left, looking from start to end, seen from above;
- a face is the plane z = +thickness / 2 or -thickness / 2 (`faceSign(wall, role)` in `host.ts` says which face is where).

So `distanceAlongWall` is an X, and `sillHeight` / `elevation` a Y. The hosted meshes sit in a group that carries the wall's transform, which is why they follow the wall by construction.

#### 2.3.5 The rules

`src/document/rules.ts` holds what must be true for the walls to make physical sense. `documentProblems(doc)` lists everything that is wrong; every problem names the element it is about and is either an **error** (not buildable) or a **warning** (a flag). The foundation rules (2.4.4) are part of the same list and go through the same guard.

**Refused (errors):**

- A wall without a positive length, height, or layer thickness (or with an unknown stud size).
- An opening that does not **fit its wall**: its rough opening together with the framing beside it (its king and jack studs) must stay clear of both ends of the wall, *including the corner join* - where another wall meets that end, the part of the wall inside the other wall's thickness does not count. It may not go below the wall's bottom, above its top, or into its top plates - and the **header** over it (Framing > Opening) must fit between the opening and the top plates: the message says how much it needs and offers a shallower header or a lower top. A concrete or block wall needs no studs beside an opening.
- A window or door **unit larger than its rough opening** (for a door: leaf, jambs, sidelights and transom together).
- Two **rough openings in the same space**, or too close for the studs between them (side by side they share their king studs but keep their own jack studs). The message offers the combined assembly instead: *"For a transom or sidelight, turn it on in the door's Frame & Accessories."*
- Openings work at different depths: a through-opening cuts the whole wall; a **niche** must be shallower than the wall and may not sit where a through-opening or its studs are; two niches on the same face may not overlap, and two niches back to back on opposite faces are fine as long as their depths do not meet inside the wall.
- A wall that **ends on an opening** of another wall (a T-junction needs solid wall to butt into).
- A **fixture** inside an opening (or a niche on its own face), with its edge within 4 in (`FIXTURE_EDGE_MARGIN`) of an opening or of the wall's ends, top or bottom, or sitting **on trim** or on a casing (2.3.3).
- A door **handle** lower than 30 in or higher than 48 in above the bottom of the leaf.
- Trim "between two points" that runs backward or leaves its wall.

**Flagged (warnings - shown, never blocking):**

- A **door leaf or sash that cannot open all the way**: its sweep at maximum travel (`doorSweep`, `sashSweep`) would hit another wall on the story, or two doors' sweeps cross. (A casement swings outward, an awning projects outward; sliding sashes need no room.)
- A **pocket door's cavity** - the stretch of wall the leaf retracts into is reserved: a fixture or another opening there, or a wall too short for the pocket, is flagged.
- A **door leaf narrower than 18 in** (whatever the kind of leaf), for example beside wide sidelights.

A door or sash whose movement is flagged draws its swing arc or travel arrow in **red** (2.7).

**The editor's guard.** Every change to the document ends in `Editor.documentChanged()`, which first recomputes derived values and then runs the rules. If the change *introduced* an error, the document is put back as it was, nothing is recorded for Undo, and the reason is shown - **naming the element in the way**: shortening a wall until a window no longer fits says which window; so does lowering a story's height, moving a wall's end, choosing a thicker assembly for the wall at the corner, or typing a size. The check is the same whichever way the change came (Wall Tool, Foundation Tool, Move Tool, Property Inspector), and lengths in the messages are in the display units. Errors that were already in the document (a loaded file) do not block, so a document can always be repaired step by step. Warnings appear in the Property Inspector, in the item of the opening they are about.

**Refused, in red.** A refused change still gives its reason, and what it was about is shown in red instead of the selection's orange: the element named by the refusal flashes red for about a second (`editor.lastRejectionId`, `Highlight.flashRefused`),
and while an opening is being cut with the Wall Tool the would-be cut-out turns red as soon as it would break a rule (`openingCandidateProblem` asks the rules on every mouse move, without touching the document) -
the same for an access or penetration being cut with the Foundation Tool (`accessCandidateProblem`), and for a footprint that could not be closed where the pointer is.

### 2.4 Foundations: footprint, assembly and support

*The foundation is where the building meets the ground. Its **footprint** says where the house sits in plan; its **section** shows what a view from above
cannot: where the floor sits against the ground, how far the foundation reaches below it, and whether the space under the house is solid, a crawlspace or a basement.*

A foundation (`FoundationElement`, kind `foundation`, in `src/document/foundations.ts`) is an editable **assembly**, like a wall: a slab, a perimeter wall and a footing
all belong to one foundation while keeping their own dimensions and materials. The whole foundation can be selected to reshape it, or one of its
parts - one edge's foundation wall, to cut a crawlspace access into it. A building can have several foundations - a main house, an attached garage, a rear
addition, a driveway - so each has a name ("Foundation 1" until it is renamed). Foundations are drawn on the **bottom story** with the Foundation Tool (section 3).

**Footprint.** The footprint is the foundation's **outside** outline - the slab edge, or the foundation wall's outer face - stored as corners in plan,
**counter-clockwise seen from above** whichever way it was drawn (the first corner drawn stays the first), so the outside of every edge is on its right.
Corner *i* starts edge *i*, and every edge carries a **stable ID** (`edge-1`, `edge-2`, ...): it does not change when corners move, and it is never reused -
splitting an edge keeps the ID on its first half and gives the second half a new one. That is what lets a basement window store
"East foundation wall, 1.2 m from its start". Edges are named by the way they face - "East foundation wall", "North slab edge", "South stem wall" (the noun follows
the type; two edges facing the same way are numbered) - and can be renamed. The footprint must be closed and simple (2.4.4); rectangles and other simple
polygons are supported, L-shaped houses included.

#### 2.4.1 Types and assemblies

| # | Type | What it is | Its parts |
|---|---|---|---|
| 1 | **Slab-on-grade \| Thickened Edge** (the default) | A solid floor slab whose perimeter extends deeper than its interior (a monolithic slab) | Slab, thickened edge (its inner side sloped at 45°), interior footings and pads |
| 2 | **Slab-on-grade \| Stem Wall** | A perimeter footing, a short foundation wall on it, and a slab inside the perimeter | Perimeter footing, stem wall, slab, interior footings and pads |
| 3 | **Crawlspace** | Perimeter foundation walls and footings enclosing a shallow space below the supported floor | Perimeter footing, foundation walls (with vents when vented), crawlspace floor (the vapor barrier), interior footings and pads |
| 4 | **Basement** | Full-height perimeter foundation walls, continuous footings, and a basement floor slab | Perimeter footing, foundation walls, basement floor slab, window wells, interior footings and pads |
| 5 | **Pavement** | Poured concrete in sections separated by control joints, sloped to drain - driveways, sidewalks, patios | Pavement sections (cut by control-joint grooves), with a texture |
| 6 | **Pier and Beam** | Individual footings and piers with beams supporting the floor above | Piers on footing pads, beams along beam paths (each pier may override the shape, size and height) |

(`FOUNDATION_TYPES`: the number is what the Foundation Tool's cursor shows; `has` lists the parts of each type, and a part a type does not have is neither drawn nor shown in the Property Inspector.)

Each type offers several **assembly presets** (`FOUNDATION_ASSEMBLIES`), U.S. assemblies that fill in every size:

| Type | Assembly presets (the default first) |
|---|---|
| 1 Thickened Edge | 4 in Slab, 12 x 18 in Thickened Edge · 4 in Slab, 12 x 24 in Thickened Edge · 4 in Garage Slab, 12 x 18 in Thickened Edge, Broom Finish · 6 in Slab, 16 x 24 in Thickened Edge (cold climate) |
| 2 Stem Wall | 8 in Stem Wall on 16 x 8 in Footing, 4 in Slab · 8 in CMU Stem Wall on 16 x 8 in Footing, 4 in Slab · 6 in Stem Wall on 12 x 6 in Footing, 3 1/2 in Slab (IRC minimum) · 10 in Stem Wall on 20 x 10 in Footing, 4 in Slab |
| 3 Crawlspace | 8 in CMU Crawlspace, 24 in Clearance, 16 x 8 in Footing · 8 in Poured Crawlspace, 24 in Clearance · 8 in CMU Crawlspace, 36 in Clearance · 8 in Poured Crawlspace, 18 in Clearance (IRC minimum) · 8 in Poured Sealed Crawlspace (unvented), 24 in Clearance |
| 4 Basement | 8 ft Basement, 8 in Poured Wall on 20 x 10 in Footing, 4 in Slab · 9 ft Basement, 10 in Poured Wall on 24 x 12 in Footing · 8 ft Basement, 12 in CMU Wall on 24 x 12 in Footing · 8 ft Walkout Basement, No Window Wells |
| 5 Pavement | 4 in Driveway, Broom Finish, Joints at 10 ft · 6 in Driveway (heavy vehicles), Joints at 12 ft · 4 in Sidewalk, Joints at 5 ft · 4 in Patio, Stamped Slate · 4 in Walkway, Stamped Cobblestone · 4 in Patio, Exposed Aggregate · Paver Walkway, 2 3/8 in Pavers |
| 6 Pier and Beam | 12 in Round Piers at 8 ft, 4x10 Beams, 24 x 24 x 10 in Pads · 12 in Square Piers (CMU) at 6 ft, 4x8 Beams · 16 in Square Piers at 8 ft, 6x10 Beams, 30 x 30 x 12 in Pads |

A new foundation gets its type's default preset. The preset can be changed at any time, even after drawing, also to one of another type: it sets the type and **every size**,
so the mesh and all values change (`applyFoundationAssembly`); the foundation's top, its grade and its footprint stay. Besides the sizes, a foundation has:
slab material and **top finish** (steel-troweled, broom, polished, stained, exposed aggregate, sealed); foundation wall material - **poured concrete** or **concrete
masonry unit (CMU)**, drawn with form-tie holes or 16 x 8 in block courses; interior footing paths and isolated pads; crawlspace vents (on / off, spacing, size);
basement window wells (on / off); a pavement's slope, number of sections and texture (broom, smooth, exposed aggregate, stamped cobblestone, stamped slate, pavers);
and for pier and beam the pier shape (square, round), size and height, the pier positions with their overrides, and the beam paths and size.

#### 2.4.2 Elevations

Every elevation of a foundation is stored **relative to its reference story's base** (0 = that story's floor), with one exception: **grade**, the outdoor ground surface,
is an **absolute** elevation (measured from the project datum, like a story's base elevation) and is **independent of the stories** - grade belongs to the site,
so a basement slab can sit below it while the main floor sits above it.

- The foundation's **top** (`elevation.verticalOffset`) is the top of the slab for the slab and pavement types, the top of the foundation wall for stem wall,
  crawlspace and basement, and the top of the beams for pier and beam; the matching part follows it (`syncFoundation`). A basement's slab is its basement floor.
- Every absolute elevation - top, slab top and bottom, thickened edge bottom, wall top and bottom, footing bottom, crawlspace ground, basement floor, beams, piers,
  grade - is worked out in **one place**, `foundationLevels`, which the geometry, the Property Inspector and the rules all read. The Property Inspector shows them as absolute elevations.
- A new foundation's top is its story's floor (a pavement lies at grade instead). Its grade is the grade of the foundations already on that story (the ground is one),
  otherwise as far below the floor as its preset says (6 in for the default thickened-edge slab, 16 in for a crawlspace...).
- **Changing a slab's thickness keeps its top where it is and moves its underside** (`setSlabThickness`): door thresholds and the floor stay aligned.
  In the same way a foundation wall's height keeps its top and moves its bottom (and its footing), and raising a pier-and-beam foundation's top makes its piers taller while the pads stay in the ground.
  Changing the vertical offset moves the whole foundation; the grade stays.

#### 2.4.3 Access & Penetrations

An access or penetration (`AccessElement`, kind `access`) is an object of its own, like an opening in a wall: it is cut into **one foundation wall** - named by its
footprint edge's stable ID - or **through the slab**. On an edge it is placed by its distance from the edge's start (to its center), a width, a height and a sill height
(its bottom above the bottom of the foundation wall, the top of the footing); on the slab by a point in plan and a width (the sleeve's size). Because it is stored
against the edge, it follows the edge when the footprint is reshaped, and when an edge is split or joined it moves to the right edge.

It starts **unlisted** - just the cut - and becomes one of these when its type is chosen (`setAccessType`), with U.S. defaults; a type goes only where it can:

| Type | Where | Options |
|---|---|---|
| **Crawlspace Access** | A crawlspace's foundation wall | Hinged door, removable panel, or areaway well and hatch; pressure-treated wood, steel, composite or vinyl. At least 16 x 24 in (IRC R408.4). |
| **Basement Window** | A basement's foundation wall | Hopper, slider, fixed or egress casement; vinyl, aluminum or wood frame; a **window well** (none, galvanized steel, composite, concrete, stone) and its depth - given by default when the window is below grade. An egress window needs 5.7 sq ft of clear opening (IRC R310). |
| **Basement Door** | A basement's foundation wall, at the basement floor | Walkout (at grade), areaway stair or bulkhead (cellar door); steel, fiberglass or wood. |
| **Utility Sleeve** | A foundation wall, or through the slab | Water service, sewer, electrical, gas, communications or radon vent; PVC, steel, cast iron or HDPE; its diameter. |

A door or window can never be on the slab - only in a wall. Editing the footprint revalidates every access (2.4.4).

#### 2.4.4 Rules and support alignment

The foundation rules (`src/document/foundationRules.ts`) are part of `documentProblems` (2.3.5), so the editor refuses a change that would make a foundation
unbuildable and says why, and flags what is only advice.

**Refused (errors):**

- A footprint that is not **closed** (at least 3 corners), has two corners on the same point, an edge shorter than **1 ft**, **crosses or touches itself**, or encloses
  less than the least area for its type - **100 sq ft** for the house types (1 - 4), **16 sq ft** for pavement and pier and beam (`footprintProblem`). A corner moved
  across its neighbors' edges (the footprint would turn inside out) is refused too.
- The **U.S. minimums** that are hard (IRC): footings at least 12 in wide and 6 in thick, and no narrower than the wall they carry (R403.1.1); a concrete slab at least
  3 1/2 in (R506.1; pavers excepted); a thickened edge at least 12 in wide and deeper than its slab; a foundation wall at least 6 in thick (8 in for a basement), its top above its bottom;
  at least 18 in of crawlspace clearance from the ground to the floor framing (R408.4, R317.1); piers at least 8 in wide, on pads no narrower than the pier and at least 6 in thick;
  interior footings and pads at least 12 in wide and 6 in thick.
- An **access that no longer fits**: its edge is gone, or it is not clear of the corners by the wall's thickness - so an edit that makes an edge **too short** for the
  window or access on it is refused, and that access **flashes red** (the guard's red flash of 2.3.5) before anything is committed -, it reaches below the bottom or above
  the top of the wall, it overlaps another access, a door or window is on the slab, or a sleeve through the slab lies outside the footprint.

**Flagged (warnings):** footings or a thickened edge less than 12 in below grade (frost depth, R403.1.4); a footing projecting less than 2 in beyond each face of its wall;
a foundation's top less than 4 in above grade (6 in where wood framing sits on it, R404.1.6); a basement floor that is not below grade, or less than 7 ft of basement headroom (R305.1);
a basement slab or crawlspace ground below the top of the footings; crawlspace vents at or below grade; a pavement sloped less than 1 % or more than 15 %, or sections longer
than 2 to 3 times the slab's thickness in feet (control joints); beams within 12 in of the ground (R317.1); a pier more than 10 times as tall as it is wide (R606.6); a pier or
support outside the footprint; a crawlspace access smaller than 16 x 24 in or below grade without an areaway well; a basement window below grade without a window well, or an
egress window under 5.7 sq ft; an access of a kind its foundation no longer has (a crawlspace access after the type changed to basement).

**Support alignment.** A wall's `support` (`{ foundationId, edgeId }` or null) is the foundation edge that carries it. **Place walls along perimeter** and
**Create foundation from walls** (the Foundation Tool's right-click menu) set it: the wall's drawn line is the edge and its alignment is **core-exterior**
(2.3), with the exterior side outward, so the **outer face of its core** stands exactly on the edge. A siding or trim change leaves that alignment intact, because it
changes the finish, not the core; moving a footprint corner moves the walls standing on its two edges. `supportOffsets` makes the alignment **inspectable**: for every
exterior wall (and every supported wall) on a story that has foundations it measures how far the wall's outer core face is outside its support - or the foundation edge
right under it. More than **1/4 in** beyond the edge is a warning ("Wall 3 extends 2 in beyond its support (East foundation wall of Foundation 1).") and is drawn in plan
as a red mark with the offset written beside it, and in the section preview of the Property Inspector; an exterior wall over no foundation at all is flagged as having none.
The software verifies the geometry; it does not move a wall to fix it.

#### 2.4.5 What a foundation is drawn as

A foundation is drawn in its reference story's group from `foundationLevels`, **one named mesh per part** (`userData.part`): `slab`, `thickened-edge`,
`wall:<edgeId>` (Foundation Wall), `footing:<edgeId>` (Perimeter Footing), `interior-footing:<id>`, `pad:<id>`, `pier:<id>`, `beam:<id>`, `ground`
(Crawlspace Floor), `section:<n>` (Pavement Section), `vent:<edgeId>:<n>`, `well:<accessId>` (Window Well) and `edge:<edgeId>` (Footprint Edge - a thin strip along
the top outer edge that draws the footprint's line and is what a click on an edge picks; not exported). The meshes carry those names with the edge's name -
"Perimeter Footing - East foundation wall" - so a click on the wide strip at the bottom of a cutaway reads **Perimeter Footing** in the Property Inspector, and the
concrete above it **Foundation Wall**.

- The bands around the perimeter (footing, wall, thickened edge) are swept along each edge between **mitered corners**: neighbors meet on the line that halves the
  corner, at a convex corner and at the **concave corner** of an L-shaped house alike - no gap, no overlap.
- Foundation walls are cut like walls: every access (and every crawlspace vent) cuts a real hole, lined on its sides, sill and head.
- **Grade**: a part that crosses grade is split there into two meshes of the same part; the one below is marked `belowGrade`, which the export choice uses (2.7).
  A thin translucent earth-colored band at grade around the footprint lets what is buried read (a plan mark: never picked or exported); Floorplan View outlines what is below grade dashed.
- A pavement is cut into its sections by control-joint grooves and falls away from its first edge by its slope; slab tops and pavements show their finish or texture.
- An access is drawn by type: an unlisted cut's lining, a crawlspace access door or panel (or an areaway with a hatch), a basement window with its window well
  (36 in out for an egress window, IRC R310.2.3.1; 24 in otherwise), a basement door with its landing, areaway stair or bulkhead, a sleeve through the wall or the slab.
- The **section** (`foundationSection`) is a 2D cut square to one edge at its middle, made from the same layout as the 3D model: the earth, footing, wall or thickened edge,
  slab or crawlspace ground, interior supports and piers, the wall standing above with its layers and its support offset, the grade and story floor lines and the key dimensions.
  The Property Inspector draws it as the foundation's section preview.

### 2.5 Shape of the saved file

```jsonc
{
  "format": "cad-simplified/building-document",
  "version": 5,
  "units": "m",                       // always meters
  "stories":   [{ "id": "story-1", "level": 1, "name": "Story 1", "baseElevation": 0, "defaultWallHeight": 2.4 }],
  "materials": [{ "id": "material-1", "name": "Wall - plain", "color": "#d9d4c7" },
                { "id": "lib-drywall", "name": "Painted drywall", "color": "#efebe3", "pattern": "smooth" } /* ... the rest of the library */],
  "elements": [
    { "id": "wall-1", "kind": "wall", "name": "Wall 1", "storyId": "story-1",
      "start": { "x": -3, "z": -2 }, "end": { "x": 1, "z": -2 },
      "height": 2.4, "thickness": 0.1143,      // thickness: derived from the assembly's layers, recomputed on load
      "materialId": "material-1", "hot": true, "wet": false,   // hot / wet: derived from the wall's fixtures, recomputed on load
      "baseOffset": 0, "alignment": "centerline",
      "wallType": "interior", "assemblyId": "int-2x4",
      "boundaries": { "interior": { "adjoins": ["conditioned-room"], "moistureExposure": 0, "wetArea": null },
                      "exterior": { "adjoins": ["conditioned-room"], "moistureExposure": 0, "wetArea": null } },
      "connections": { "corner": "miter", "tJunction": "butt", "freeEnd": "drywall-wrap", "meetsFloor": "subfloor", "meetsAbove": "ceiling" },
      "framing": { "core": "wood-stud", "bearing": false, "studSize": "2x4", "spacing": 0.6096, "bottomPlates": 1, "topPlates": 1,
                   "blocking": "none", "cornerBacking": "clips",
                   "opening": { "header": "flat 2x4", "kingStuds": 1, "jackStuds": 1, "roughSill": "single" } },
      "exteriorSide": "left",
      "support": null,                          // or { "foundationId": "foundation-1", "edgeId": "edge-2" }: the foundation edge it stands on
      "faces": { "interior": { "materialId": "lib-drywall", "color": null, "textureScale": 1, "textureAngle": 90,
                               "regions": [{ "id": "region-1", "name": "Ceramic tile 1", "from": 0, "to": 1.2, "materialId": "lib-tile", "color": null }] },
                 "exterior": { "materialId": "lib-drywall", "color": null, "textureScale": 1, "textureAngle": 90, "regions": [], "cladding": "none" } } },

    { "id": "opening-1", "kind": "opening", "name": "Window 1", "wallId": "wall-1", "type": "window",
      "distanceAlongWall": 2, "width": 0.9, "height": 1.2, "sillHeight": 0.9,          // the rough opening
      "treatment": { "head": "square", "lining": "wood-jamb", "sill": "stool-and-apron" },
      "window": { "preset": "fixed", "unitWidth": 0.8873, "unitHeight": 1.1873,        // the unit inside it
                  "frame": { "faceWidth": 0.0508, "depth": 0.08255, "material": "vinyl", "color": null },
                  "sash": { "faceWidth": 0.0381, "thickness": 0.034925 },
                  "layout": { "direction": "columns", "sections": [{ "proportion": 1, "operable": false }] },
                  "glazing": "clear", "grille": "none", "latch": "none", "handle": "none",
                  "movement": { "axis": "none", "maxTravel": 0, "openPercent": 0 } } },
    // a door has "type": "door" and a "door": { operation, leaves, activeLeaf, activeShare, hingeSide, swing, slideDirection,
    //   unitWidth, unitHeight, leafThickness, leafDesign, panels, glazing,
    //   leafMaterial: "painted-wood", leafColor: null, frameColor: null, hardwareFinish: "satin-nickel",
    //   frame: { jamb, jambThickness, casing: { interior: "colonial", exterior: "colonial", width }, threshold, handle, lockset,
    //            handleHeight: 0.9144, sidelight, sidelightWidth, transom: "none", transomHeight, peephole },
    //   movement }; likewise "cased", "passage", "niche"
    // (an opening also keeps, under "remembered" and its other type keys, the options of the types it used to be)

    { "id": "trim-1", "kind": "trim", "name": "Baseboard 1", "wallId": "wall-1", "application": "baseboard",
      "face": "interior", "openingId": null, "profile": "eased", "customProfile": null,
      "height": 0.1397, "projection": 0.01905, "material": "painted-mdf", "color": null,
      "extent": { "mode": "whole-wall", "from": 0, "to": 4 }, "elevation": 0,
      "ends": { "start": "miter", "end": "miter" }, "capsRegionId": null, "wrapsEnd": false, "spacing": 0,
      "panel": { "width": 0.6096, "height": 0.762 }, "pilaster": { "base": true, "capital": true },
      "wainscot": { "materialId": "lib-beadboard", "capped": true } },

    { "id": "fixture-1", "kind": "fixture", "name": "Duplex Receptacle 1", "wallId": "wall-1", "face": "interior",
      "fixtureType": "duplex-receptacle", "system": "electrical", "distanceAlongWall": 3.4, "elevation": 0.4064, "rotation": 0 },

    { "id": "foundation-1", "kind": "foundation", "name": "Foundation 1", "storyId": "story-1",   // storyId: the reference story
      "foundationType": "basement", "assemblyId": "bs-8ft-8-20x10",
      "footprint": [{ "x": -4, "z": -3, "edgeId": "edge-1" }, { "x": -4, "z": 3, "edgeId": "edge-2" },   // counter-clockwise seen from above;
                    { "x": 4, "z": 3, "edgeId": "edge-3" }, { "x": 4, "z": -3, "edgeId": "edge-4" }],  // corner i starts edge i (+ "edgeName" once renamed)
      "elevation": { "verticalOffset": 0, "grade": -0.2032 },    // verticalOffset: the top, relative to the story; grade: ABSOLUTE
      "slab": { "thickness": 0.1016, "materialId": "lib-concrete", "finish": "steel-troweled", "topElevation": -2.3368 },
      "wall": { "thickness": 0.2032, "material": "poured-concrete", "topElevation": 0, "bottomElevation": -2.4384 },
      "footing": { "width": 0.508, "thickness": 0.254 },
      "thickenedEdge": { "width": 0.3048, "depth": 0.4572 },
      "supports": { "paths": [], "pads": [] },
      "crawlspace": { "groundElevation": -0.6096, "vents": { "enabled": true, "spacing": 1.8288, "width": 0.4064, "height": 0.2032 } },
      "basement": { "floorElevation": -2.3368, "windowWells": true },
      "pavement": { "slope": 0.02, "sections": 3, "texture": "broom" },
      "piers": { "shape": "round", "size": 0.3048, "height": 0.6096, "positions": [], "beams": [], "beamWidth": 0.0889, "beamDepth": 0.23495 } },
    // every foundation keeps every group of sizes; only those of its type's parts are used (FOUNDATION_TYPES[type].has)

    { "id": "access-1", "kind": "access", "name": "Basement Window 1", "foundationId": "foundation-1",
      "host": { "edgeId": "edge-2" },             // or { "slab": true }, with "point": { "x", "z" }
      "type": "basement-window", "distanceAlongEdge": 1.2, "point": null, "width": 0.9, "height": 0.6, "sillHeight": 1.5,
      "basementWindow": { "preset": "hopper", "frame": "vinyl", "well": "galvanized-steel", "wellDepth": 0.8876 } }
    // likewise "crawlspaceAccess": { panel, material }, "basementDoor": { style, material }, "utilitySleeve": { purpose, material, diameter }
    // later: { "kind": "run", "system": "plumbing", "storyId": "story-2", "points": [...], "size": 0.05 }
  ]
}
```

Every element has an `id` and a `kind`: `foundation`, `access`, `floor`, `wall`, `opening`, `trim`, `fixture`, `framing`, `roof`, `run`
(`run` = an electrical or plumbing run; its `system` says which). The exact fields are in `src/document/types.ts`.

**Version 5, and older files.** The format is at version 5. Older files still load and are upgraded as they are read.
From **version 4**: a plain `foundation` slab becomes a type 1 foundation (Slab-on-grade | Thickened Edge) with the default preset, its thickness and material kept,
its footprint counter-clockwise with edge IDs; every wall gets `support: null`. A foundation's derived tops are made consistent on load (`syncFoundation`).
From **version 3**: a door gets painted wood, no color overrides, satin-nickel hardware and its handle at 36 in; trim gets `wrapsEnd` (on for corner trim); walls get `hot` / `wet` from their fixtures.
From **version 2**: a trim's single `endTreatment` becomes `ends: { start, end }` and it gets `capsRegionId: null`; a fixture gets `rotation: 0`; a door's or cased opening's casing `true` / `false` per face becomes a style or `"none"`, with a flat jamb; a door's `transom: true` becomes `"fixed"`.
From **version 1**:
its `door` and `window` elements become openings of those types with the type's default options (their IDs and names are kept);
walls get their type's default assembly (or the one built with their stud size), a base offset of 0, centerline alignment, default boundaries and connections;
the old texture direction `"horizontal"` / `"vertical"` becomes 90° / 0°; finish regions get IDs; a metric stud spacing becomes the nearest U.S. one;
and the thickness is recomputed from the layers. A file made by a newer version of the format is refused. A file is checked completely - every option of every opening, trim run, fixture, foundation and access included -
before it replaces the design; a file with a mistake in it is refused with the reason in words.

### 2.6 Where this lives in the code

| File | What it holds |
|---|---|
| `src/document/types.ts` | The data types for the document and every element. |
| `src/document/schema.ts` | A table describing each kind and its simple fields. The file checks are driven by this table (the inspector's schema-driven lists also read it, but are not shown for now). |
| `src/document/document.ts` | New document, adding/removing elements, stories and materials, story stacking, look-ups (`childrenOf`, `storyOf`, `systemOf`, `locationOf`, `elementsInStory`, `elementsInSystem`, `displayName`), saving and loading with full validation and the upgrade of older files. |
| `src/document/validate.ts` | The file check for openings, trim, fixtures, foundations, accesses and a wall's support, and the upgrades of older files: version 1's doors and windows, what versions 3 and 4 added to hosted elements, and version 5's foundations. |
| `src/document/host.ts` | The links between a wall and what it hosts (`hostedOn`, `openingsOn`, `hostWall`), and the two sign conventions: `faceSign` (which face is on which side) and `sideSign` (left / right as seen from the interior). |
| `src/document/corners.ts` | What a wall's end meets (free, corner, T-junction) and what that means for each face: an inside corner, an outside corner, or none (`wallEndMeeting`, `faceCornerAt`, `faceCorner`). The trim geometry cuts its ends by it. |
| `src/document/assemblies.ts` | The assembly presets and their layers; the derived thickness; alignment (`alignmentOffset`, `wallAxis`). |
| `src/document/wallTypes.ts` | The wall catalog: wall types and their presets, framing presets, stud spacings, headers, claddings, what a face can adjoin, the connection options, the built-in material library; applying a type, bearing preset or swap; finish regions; filling in walls from older files. |
| `src/document/openings.ts` | The opening catalog (types, window presets, every window and door option, door materials and hardware finishes, which edge each casement hinges on) and `newOpening`, `setOpeningType`, `applyWindowPreset`; the numbers framing and rules need (`roughRect`, `framingAllowance`, `headerDepth`, `doorLeaves`, `pocketCavity`). |
| `src/document/trim.ts` | The trim catalog (applications, profiles and their outlines, materials, end treatments), `newTrim`, `trimRuns`: where the pieces run, already cut at openings, and `trimFootprints`: the rectangles of a face that trim covers. |
| `src/document/fixtures.ts` | The fixture catalog with each type's system, size, mounting height and icon; `newFixture`; where a fixture may not go (`fixtureNoGoRects`, `fixtureSpotProblem`); `syncHotWet`. |
| `src/document/rules.ts` | The rules of 2.3.5: `documentProblems`, the guard `newErrors`, `openingCandidateProblem` (the same question about an opening before it is cut), door and sash sweeps; it runs the foundation rules too and offers `accessCandidateProblem` (the same question about an access before it is cut). |
| `src/document/foundations.ts` | Foundations (2.4): the six types (`FOUNDATION_TYPES`), the assembly presets (`FOUNDATION_ASSEMBLIES`, `applyFoundationAssembly`), the label catalogs, the part names (`FOUNDATION_PART_LABELS`, `partLabel`); footprints (`newFoundation`, `footprintProblem`, `footprintEdges`, `edgeName`, area, perimeter, bounds, `moveFootprintCorner`, `insertCorner` / `removeCorner`, `moveFoundation`); the elevations (`foundationLevels` and the setters that keep them consistent, e.g. `setSlabThickness`); supports, piers and beams; access and penetrations (`newAccess`, `setAccessType`, `accessRect`, `accessTypesFor`); crawlspace vents. |
| `src/document/foundationWalls.ts` | Walls on foundations: `placeWallsAlongPerimeter`, `closedWallLoop` and `foundationFromWalls`, and `supportOffsets` (support alignment, 2.4.4). |
| `src/document/foundationRules.ts` | The foundation rules of 2.4.4 and `accessCandidateProblems`. |
| `src/document/messages.ts` | How lengths and areas read in the rules' messages, in the display units. |
| `src/document/move.ts` | Joints (the points of an element that can be picked and moved: a wall's two ends, a foundation's corners); moving an element, moving a joint while keeping the size (pivot), and changing a wall's length at a joint. A foundation moves with what stands on it, and its corners carry the walls on their edges. Hosted elements have no joints - they follow their wall (or foundation). |
| `src/geometry/` | The geometry functions, one per kind (`index.ts` is the list): `wall.ts` (the wall mesh and the wall-local frame), `openings.ts`, `trim.ts`, `fixtures.ts`, `framing.ts`, `joints.ts` (corner fills), `appearance.ts` (patterns, glass, concrete finishes), `meshKit.ts` (mesh-building helpers); for foundations `foundation.ts`, `foundationAccess.ts`, `foundationSection.ts` (the section preview's data), `foundationMarks.ts` (support-offset marks) and `foundationMath.ts` (mitered outlines, sweeps, the split at grade). `wall.ts` also names the parts of a wall (2.7). |
| `src/scene/modelBuilder.ts` | Rebuilds the scene from the document: `Model` > one group per story (placed at the story's base elevation) > meshes, each tagged with its element ID, kind, system and layer. A hosted element is a group of its own beside its wall, carrying the wall's transform. The `BuiltModel` it returns also switches the model view (`setModelView`: finished, or the Framing View's x-ray), fades stories, and gets the model ready for the export choice (`prepareExport`). |

### 2.7 One element, several meshes: layers and model views

An element is not one mesh. A wall has its finished outside (drywall, siding) **and** what is
inside it (studs, plates). Each mesh a geometry function produces is tagged with a **layer**:

| Layer | Holds | Shown in |
|---|---|---|
| `finish` | The finished surfaces: a wall's body, the generated corner fills, windows, doors, trim, fixtures, and every part of a foundation and its accesses. | **House View** - the building as it looks finished, with its materials. This is what is on screen, and what is exported. |
| `framing` | Plates, studs, king and jack studs, headers, rough sills, cripples and blocking inside each framed wall. Generated; hidden in House View. | **Framing View** (Numpad 4) - the framing exposed, the finish skin taken off. |
| `annotation` | Plan marks: a door's swing arc or travel arrow, a side-hinged sash's swing arc, the translucent grade band around a foundation, the red support-offset marks (2.4.4). | On screen in 3D View and Floorplan View; **never exported**. |

House View and Framing View are *model* views (what is drawn; `BuiltModel.setModelView("finish" | "framing")` in `scene/modelBuilder.ts`).
The numpad's Framing View (section 3) is the 3D View's camera with the framing model view; every other camera view shows the House View.

**Framing View** is an x-ray of the structure: every framed wall loses its finish skin - its finished mesh, all trim and the corner fills are hidden -
and its framing shows instead. A wall with a concrete or block core has no framing and stays solid. Window and door units and fixtures stay, but on a wall whose
skin is off they are **ghosts** (about 15% opaque), so the rough openings read and it still shows what each is for. Hidden things cannot be clicked.
The choice survives a rebuild of the model and the fading of stories. Foundations have no framing: they stay solid in the Framing View.
*Export Model* always writes the finished building (House View), whatever is on screen; the framing is not in the .glb.

**Below grade, exported on purpose.** Every foundation part that crosses grade is split there, and the piece below is marked `userData.belowGrade`.
*Export Model* first asks which geometry to write, each choice with a **preview** picture of exactly what it would write:
**Entire foundation** (everything, footings and basement walls included) or **Visible building geometry** (only what shows above grade; the file name ends in `-above-grade`).
Plan marks, the footprint's edge strips and hidden objects are never exported.

**The wall mesh.** A finished wall is one mesh of real surfaces, placed from its alignment and base offset: both faces
**with a hole for every through-opening** (a niche recesses only its own face; heads can be square, arched or segmental), the **cut surfaces**
inside each hole - jambs, head and sill - finished as the opening's lining says, the finish regions as bands of their own material, a **groove** wherever a reveal is cut into a face,
the **top and the ends drawn as the assembly** - one strip per layer across the thickness, tinted by the layer's role (the core shows the core material), so the build-up can be seen and a layer clicked -
the bottom in the core material, and the cap board of a Short Wall. Face patterns are laid out in meters, so they come out at real size and turn with the face's texture angle.

**Parts of a wall.** A wall can be picked apart without being split into objects. A part is named by a string: `face:interior` / `face:exterior` (a side, its finish regions included),
`layer:<n>` (a layer of the assembly, 0 = the exterior-most; it shows as its strips on the top and ends) and `framing:<n>` (a framing member; every member is a mesh of its own, seen in Framing View).
`wallPartAt` says which part a click on the wall's mesh landed on (the cut surfaces of an opening, the bottom and a Short Wall's cap are no part), and `wallPartGeometry` gives just that face or that layer's strips for the highlight.
The editor keeps the focused part as `editor.selectedPart` (`editor.focusPart`); see the Selector and the Property Inspector in section 3.

**What goes on it.** Every item of 2.3.1 - 2.3.3 has a mesh: an unlisted opening shows a thin outline frame; a window its frame, mullions,
sashes, glass, grille, latch and handle; a door its jambs, leaves (every operation, arrangement and leaf design), glazing, threshold, handle
and lockset at the door's handle height, sidelights, transom, peephole, track and casing - the leaf in its material and color (stained leaves with a wood grain), the jambs and casing in the frame color, the hardware in its finish; a cased opening its jambs and casing; a passage its corner finish; a niche its sides,
back and shelves. Under an arched or segmental head the unit follows the curve (2.3.1). Trim is its profile swept along the runs the document gives, with each end's treatment, cut to the corner it meets (2.3.2); a wainscot's cap is a part of its own, so clicking the
strip along the top edits the cap and clicking the area below edits the wainscoting. Each fixture type has a small recognizable mesh mounted on its face.

**Moving parts, for export.** A sash or door leaf is its own child object with a fixed name - `sash-1`, `sash-2`, ..., `leaf-active`, `leaf-inactive`, `leaf-fixed`
(and `leaf-active-fold` for the second panel of a bi-fold) - whose **origin is the pivot**: the hinge line, or the closed position of a slider.
The previewed opening percentage is simply that child's rotation or position, so another program can animate the exported mesh about the same pivot.

**Plan marks.** A hinged or bi-fold door draws its swing arc just above the floor, a sliding or pocket door a travel arrow, and a side-hinged sash its arc,
all at maximum travel - so the direction can be checked by eye. A mark is drawn **red** when the rules flag that movement (the sweep hits a wall or another door, or a pocket door's cavity is not free). They are lines on the `annotation` layer: they cannot be clicked and are left out of .glb files.

**Framing.** `framingLayout` lists every member from the wall's framing settings and **rebuilds them around each rough opening**: the studs in the
way are removed, king and jack studs stand on each side, the header sits on the jacks, a rough sill and cripples go under a window, cripples above the header.
Concrete and block walls have none. Every member is a mesh of its own in its wall's framing group (so it can be clicked in Framing View), and the group answers to its wall's ID.

**Corner joints.** Where the ends of two walls share a point, a fill is generated between them so the
outside of the corner is flush: a square for a right angle, widening or narrowing as the angle does
(very sharp corners are cut off square rather than growing a long spike). The fill is its own mesh
on the `finish` layer, generated from the two walls' bodies (so it follows their alignment and base offset) - it is not stored in the document, cannot be
selected, and is exported with the model. Walls in line, walls that cross, and T-junctions need no fill.
Known limit: two walls of *different thickness* meeting at an angle other than 90 degrees are not yet
flush (the thicker wall's end pokes through) - for example an Interior Partition meeting an Exterior Wall
at a slant. In Floorplan View the outline still shows two short seam lines across each corner.

### 2.8 What is built so far

| Part | State |
|---|---|
| Story, Material | In use. Stories are added at the bottom or on top of the building and deleted from the Active Story pane. |
| Wall | In use: drawn with the Wall Tool; meshed with its openings cut out, jamb and sill surfaces, finish regions and corner fills; placed by alignment and base offset; thickness derived from its assembly. Walls do not yet require a foundation; the ground plane stands in for it (`canPlaceWall` in `document.ts` is where that rule will go) - on a story with foundations an exterior wall over none is only flagged (2.4.4). Walls can stand on a foundation's edges (`support`). |
| Opening, Trim, Fixture | In use: openings and fixtures are placed with the Wall Tool's Alt modes (in 3D View, Framing View, or a Wall Elevation in Floorplan View), trim is added in the Property Inspector; all are edited there, drawn, checked by the rules and exported. |
| Wall framing | In use: generated around openings on the `framing` layer and shown in the Framing View (Numpad 4), where each member can be clicked and read in the Property Inspector. It is not exported. |
| Foundation, Access / Penetration | In use: footprints drawn with the Foundation Tool (key 4) on the bottom story, or made from a closed loop of walls; all six types meshed part by part, split at grade, with accesses cut into the walls or through the slab; edited in the Property Inspector (with a section preview), checked by the rules, exported by choice (entire, or above grade only). |
| Floor, Framing (the separate element), Roof, Electrical/Plumbing runs | Data types, schema, validation and relations are in place (they load and save); **geometry functions are not written yet**, so they are not drawn. |
| Isolating by story | The *Show* setting in the Active Story pane (active story only / plus the floor below / all). |
| Isolating by system | The grouping and tags exist (fixtures carry their system); there is no on-screen control for it yet. |

**Known gaps - not built yet, or recorded only:**

- **Framing can be read, not edited piece by piece.** A framing member or an assembly layer shown on its own is read-only: it follows from the wall's Framing settings, its assembly and its openings. There are no custom assemblies.
- **No drawing editor for a custom trim profile.** The custom cross-section is stored and drawn; without drawn points it is a square.
- **Connections & Ends are recorded only.** Corner, T-junction, free-end, floor and ceiling choices do not change the geometry; corners are the generated fill.
- **Boundaries & Exposure are recorded only**, as are hot/cold and wet/dry (which follow from the wall's fixtures); nothing is computed from them yet.
- **One base offset per wall** - no separate top offset, and no sloped walls.
- **Choosing a cladding under Faces does not change the assembly** (and so not the thickness); choosing an assembly does set the cladding.
- **Casing added as trim** (Trim & Transitions > Casing) follows the rectangle of the rough opening, also under an arched head. (The casing of a door or cased opening itself does follow the arch.)
- **Finish regions have no texture angle of their own**; they take their face's.
- **Bypass doors** (two sliding leaves passing each other inside one jamb) are not offered.
- **The Move Tool does not work in a Wall Elevation**: choosing it goes back to the aerial Floorplan View.
- Short-wall caps do not cover corners; steel studs use the lumber sizes.
- **Grade is one flat elevation per foundation** - no sloping site or terrain; the grade band around a footprint only marks it.
- **Interior footings, pads, piers and beams are placed in the Property Inspector** (typed positions, add / remove, "Lay out again" for piers and beams), not drawn with a tool.

Open points for when the other parts are built: a roof's eave elevation and a run that belongs to no story are
absolute heights today, so they would not follow a change in story height; a corner fill between walls of
two different materials takes one wall's material.

---

## 3. Interface layout

The viewport is the centerpiece and fills everything under the header; the other parts float over its edges.

```
+--------------------------------------------------------------------------------+
| [logo] CAD Simplified                                                     [≡]  |  header: full width, slim
|        Floor-plan editor · 3D viewer                              options menu |
+--------------------------------------------------------------------------------+
|                                                          +-------------------+ |
|  +----+                                                  | Property          | |
|  | ▲  | toolbar:                                         | Inspector  [⇅][⇈] | |  inspectors: one per tab, or split
|  | ✥  | selector,                                        |-------------------| |  half / half ([⇅] swaps, [⇈] folds all)
|  | ╱  | move, wall,             VIEWPORT                 | Active Story      | |
|  | ▭  | foundation                                       |                   | |
|  +----+                                                  +-------------------+ |
|                              3D View - Numpad 2                                |  view name and its key
+--------------------------------------------------------------------------------+
```

- **Header** - logo, name and sub-header on the left; the hamburger button on the right opens the options pane.
- **Compass** - a strip at the top of the viewport with N, E, S, W and little ticks between, straight over the view
  with no backdrop or frame; the red mark is
  the way the camera faces. It turns with the camera (north is always up in Floorplan View).
- **Options pane** - *Display Units* (an arrow on its left points to the small pane that opens there, with
  Metric and Imperial; **Imperial is the default**), *Save* (the Building Document as a JSON file), *Load* (opens
  the file explorer, expects that JSON and rebuilds the scene from it), *Export Model* (the meshes as a .glb file:
  always the whole finished building, whatever is faded or skinned on screen; plan marks and the framing are left out. It first opens the **export pane**:
  *Entire foundation* or *Visible building geometry* (nothing below grade), side by side, each with a preview of what it would write; Left / Right switch,
  Enter or *Export .glb* exports, Esc or *Cancel* closes it - see 2.7), *Help > Manual*.
  A file is checked completely before it replaces the design; a file with a mistake in it is refused with the reason.
  Loading over unsaved changes, and closing the tab with unsaved changes, ask first.
  Display units, camera and active story are not part of the saved file - it holds only the Building Document.
- **Messages** - a change the rules refuse (2.3.5) shows a short message naming what is in the way, and that object flashes red for about a second; nothing is changed.

### Camera views

Views are on the **numpad** keys (tools are on the number keys above the letters).

| Key | View | What it is |
|---|---|---|
| **Numpad 1** | **Free View** | Perspective camera. Everything except the header is hidden and switched off. Always shows the whole building. |
| **Numpad 2** | **3D View** | The same perspective camera, with the toolbar and inspectors. The pointer is mapped onto the active story's base plane, so a click is never ambiguous in depth. The editor starts here. |
| **Numpad 3** | **Floorplan View** | Looks straight down like a drawing (north, -Z, is up the screen). Same tools; the Wall Tool's Openings and Fixtures modes, and the Foundation Tool's Access & Penetrations, work here in a **Wall Elevation** (below). |
| **Numpad 4** | **Framing View** | The 3D View's camera and tools with the model as an x-ray: the finish skin is off and the framing of every wall shows, with the window and door units and the fixtures as ghosts (2.7). |

**Wall Elevation** (inside Floorplan View). With one wall selected, **Alt** (in the Wall Tool, or in the Selector) turns the camera to look straight at that wall's face: orthographic and level, the face centered and fitted in the part of the viewport the inspector
does not cover. It pans and zooms like the plan and never turns, and everything nearer to the viewer than 0.5 m in front of the face is cut away (and cannot be clicked), so the opposite wall of a room is not in the way.
It shows the interior face first; the **Left / Right arrows flip** to the wall's other face. The Wall Tool's Openings and Fixtures modes work here exactly as in 3D View, and the Selector (key 1) can select
anything on that wall. The elevation ends - and the aerial camera comes back exactly as it was - when Alt steps the Wall Tool back to walls, when a view key is pressed (Numpad 3 returns to the aerial view),
when the Move Tool is chosen, or when that wall is no longer the single selection. The view label reads "Floorplan View - Wall Elevation (Interior face)".

A **foundation wall** has elevations too: with one foundation selected, **Alt** (in the Foundation Tool, or in the Selector) switches to Access & Penetrations and turns the camera
to the exterior face of one of its foundation walls - the edge whose part has the focus (its wall, footing or edge), else the first edge. **Up / Down arrows** step through the
edges and then the slab (the aerial view again, for utility sleeves), **Left / Right** flip to the wall's other face. The view label names the edge: "Floorplan View - East foundation wall (Exterior face)".
A foundation without walls (a slab, a pavement) has only its slab.

Mouse, in every view: **middle-drag orbits** (the only way to orbit; Floorplan View does not orbit, there the
middle button pans), **right-drag pans**, the wheel zooms. **The right button only ever pans** - it never reaches a tool.
The left button belongs to the tools and never moves the camera. The name of the view and its key are shown faintly at the bottom center
("3D View - Numpad 2"); while the Wall Tool is in one of its Alt modes the mode is shown beside it ("Openings (Alt)", "Fixtures - Duplex Receptacle (Alt)"),
and with the Foundation Tool its type or mode ("Foundation 1 - Slab-on-grade | Thickened Edge", "Access & Penetrations (Alt)").
**R** resets the camera of the current view.

### Toolbar (left, floating, rounded)

Selector (key 1), Move Tool (key 2), Wall Tool (key 3), Foundation Tool (key 4). The active tool is filled blue with a ring; the others are
white with a gray border. Hovering over a tool shows an info box to its right with its name, its key and what it does.
With the Selector or the Move Tool, what a click would pick is tinted with a faint version of the selection
color.

**The cursor.** Every tool uses the Selector's cursor, the ordinary arrow - never a crosshair or a square - and has two states:

- **Not over anything the tool can act on** (no object to move, off the drawing plane, off the wall's face grid...): a small icon, the **cursor badge**, floats to the
  top right of the arrow and says what the tool does - the Move Tool an omni-directional arrow; the Wall Tool a brick wall (walls), a pair of scissors (openings) or the
  fixture a click will place (fixtures; the same icons as on the toolbar button); the Foundation Tool a slab with the foundation type's number, 1 - 6, built into its
  corner (footprints) or the scissors (Access & Penetrations). The Selector has none: its cursor is the arrow.
- **Over something it can act on**: the tool's own markers take over, with the Wall Tool as the model - the blue dot, which grows on grid-line crossings and snaps to the
  weighted regions, a green box on an end point, a dashed (open-sided) green box on an anchor such as a wall end of another story, a dashed blue ring for free movement
  (Ctrl), and a square marking the corner of a cut-out on a face.

Everything each tool does is listed under **Controls** below; in short:

- **Selector** - the first click on a wall always selects the **wall**. Once that wall is the single selection, each of its
  **components** - an opening, a trim run, a fixture - can be clicked on its own (**component focus**): the component gets the full
  highlight, its wall fades to the faint hover tint, and the Property Inspector shows that object alone (see "Hosted objects on
  their own" below). For wainscoting, the area below the rail focuses the wainscoting and the
  strip along its top focuses its cap. The **parts of the wall itself** can be clicked the same way (**part focus**): a **face** (a click on that side),
  a **layer of its assembly** (a click on its strip on the wall's top or an end) and, in Framing View, a **framing member**; the part gets the full highlight,
  the wall the faint tint, and the Property Inspector shows the part on its own. A click on the part that already has the focus (or on a surface that is no part) goes back to the whole wall;
  Esc steps back part or component > wall > nothing.
  Delete with a component focused deletes only that component; a part cannot be deleted on its own (a message says so). Shift + click only ever adds or removes whole walls.
  **Only what is really under the cursor counts.** In the aerial Floorplan View that is what can be seen from above - the wall's top (its layers) and what stands out past it;
  an opening inside the wall cannot be picked there. To reach everything on a wall, open its Wall Elevation: with the wall selected, Alt in the Selector does that too (it is the same as key 3, then Alt).
  A **foundation** works the same way: the first click selects the foundation; once it is the single selection, a click on one of its accesses focuses that access, and a click on
  one of its **parts** - the slab, the thickened edge, the foundation wall or perimeter footing along one edge, a pier, a beam, a footprint edge (the strip along its top) - focuses
  that part, which the Property Inspector shows on its own under the name of what it is ("Perimeter Footing", "Foundation Wall"). A footing cut in two by grade is highlighted whole.
  With one foundation selected in Floorplan View, Alt opens Access & Penetrations on one of its foundation walls (the same as key 4, then Alt).
- **Move Tool** - a hit on an opening, trim run or fixture counts as a hit on its wall: what is hosted on a wall moves with it.
  A **foundation** moves whole, and everything that sits on it moves along (the walls standing on its edges, with what they host, and its accesses).
  Its joints are the footprint's outer corners: moving one reshapes the footprint, and the walls standing on the two edges that meet there follow. An edit that leaves
  an access without room (its edge got too short) is refused, and that access flashes red.
- **Wall Tool** - has three modes, and **Alt** (pressed and released on its own) steps through them: **walls > openings > fixtures > walls**.
  Changing the tool or the view goes back to walls (one exception: inside a Wall Elevation the Selector may take over, and the mode resumes when the Wall Tool is picked again). While an Alt mode is on, the toolbar button shows that mode's icon with a small "Alt" mark.
  - *Walls* - draws walls in a chain, as before.
  - *Openings* and *Fixtures* work on **the one selected wall** (without exactly one selected wall the mode is entered with the message "Click the wall to work on.", and the first click on a wall picks it).
    In 3D View and Framing View it is the wall's face turned toward the camera; in Floorplan View the camera turns to the wall's face - its Wall Elevation (see Camera views).
    The face is tinted and gets the **face grid**: a line every 6 in and a heavier one every 2 ft
    (metric: every 0.1 m, heavier every 0.5 m), measured from the wall's start and bottom. The cursor snaps to it, with a pull toward the heavier lines
    (its own bias, like the floor grid's pull toward crossings); Ctrl turns snapping off. A click on another wall makes that wall the one being worked on (not in a Wall Elevation, which is about its one wall).
  - *Openings* - off the face grid the cursor badge shows a pair of scissors (the mode's icon on the toolbar button too); over the grid a square marks where the corner will go. Click one corner of the rough opening, move to see the cut-out and its width x height, click the opposite corner to cut it.
    The opening is created **unlisted** and is focused in the Property Inspector, where its type is chosen. Esc or Ctrl + Z drops the first corner. The mode stays on for the next opening.
    While the second corner is aimed, the cut-out, its marker and its label turn **red** as soon as the would-be opening breaks a rule (it does not fit, it crowds another opening, its header does not fit under the top plates...); a click then cuts nothing and says why.
  - *Fixtures* - the marker on the face (off the grid: the cursor badge) and the toolbar button show the fixture that a click will place; **Up / Down arrows cycle** through the fixture types.
    The type's **usual mounting height** is a green guide line across the grid with a tag, and it pulls the cursor harder than the grid does (Ctrl = free).
    The grid is left out where the fixture's center may not be - inside openings, on trim and casing, and where the fixture's **edge** would come within 4 in of the wall's four edges or of an opening
    (so the band is 4 in plus half the fixture's size) - there the marker is red and a click is refused with the reason.
    A placed fixture joins its system, marks its wall hot or wet, and is focused in the inspector.
- **Foundation Tool** - draws foundations (2.4). It has two modes, and **Alt** (pressed and released on its own, as for the Wall Tool) switches between them;
  changing the tool or the view goes back to footprints.
  - *Footprints* - only on the **bottom story** (on another story it says so and draws nothing). The cursor is the Wall Tool's: the same grid with its pull toward
    crossings, green boxes on ends, Shift to lock to an axis, Ctrl for no snapping, and a typed length (with Enter or a click) for an exact side. Each LMB adds a corner;
    a corner whose side would cross or fold back over the outline is refused at once. The chain **ends only by clicking its first corner**: the footprint is then checked
    (closed, simple, every side at least 1 ft, large enough for its type - otherwise the reason is shown and the chain stays) and the foundation is built, of the current type,
    and selected. **Esc, switching tools or views, or any other way out abandons the chain - nothing is built**; Ctrl + Z takes back the last corner.
    **Up / Down arrows** cycle the type 1 - 6 (the number on the cursor badge; a message names the type). The preview is the outline so far, a dashed line back to
    the first corner, a translucent slab of what would be built and the side's length - all red when closing there would be refused.
    The outer corners of existing foundations show a **green box**, like wall ends: a new footprint - of any type - can start and end on them (a House foundation, then a Garage pavement).
  - *Access & Penetrations* - like the Wall Tool's Openings mode, on the one selected foundation (without one: "Click the foundation to work on."). On one of its foundation
    walls a face grid is drawn and two clicks give the opposite corners of the cut; on the slab, seen from above, two clicks give a square utility sleeve. The cut is made
    **unlisted** and is focused in the Property Inspector, where its type is chosen (only the types that can go there are offered). While the second corner is aimed,
    the cut turns red as soon as the rules would refuse it. Esc or Ctrl + Z drops the first corner. In Floorplan View this mode works in a foundation wall's elevation (Camera views).
  - **Right-click** (the right button pressed and released without dragging; a drag still pans, and the right button never places anything) opens a small menu at the cursor:
    on a foundation, **Place walls along perimeter** - an Exterior Wall on every edge that has none, its outer core face on the edge (2.4.4); inside a closed loop of walls on the
    bottom story, **Create foundation from walls** - a foundation of the current type whose footprint is the loop's outer core faces, angled corners included.
    Esc or a click elsewhere closes the menu.

### Inspectors (right, floating)

They start as two tabs, **Properties** and **Active Story**; the swap button in the pane's top-right corner switches to a half-and-half split and back.
To its right is the **Collapse all** button, styled the same: it folds everything that folds in what is showing - the tab in front, or both panes in the split layout
(in a wall's pane every section and item; in the pane of an object or part shown on its own, the panes inside Details; in Active Story, Details and Visibility) - and scrolls the Property Inspector to its top.
Both buttons are in **exactly the same place in either layout**, so they do not move when the layout is swapped; in the split layout the Property Inspector's content starts a little lower, so the object-name box never runs under them.

**Property Inspector** (the Properties pane) - everything about the selected object, top to bottom. Every section except
Location folds away with a click on its title. Only Position & Dimensions starts open; the others start folded,
and whatever the user opens or folds stays that way for the next object.
A section is a dividing line and, under it, the header's stretch (chevron and title), which is always the same height
and never holds anything else. When the section is open, its contents sit between that stretch and the next dividing
line, in a box filled with the dividing lines' color, with a little space left, right and on top. In it are
sub-sections: a small title with a line running on to the box's edge, over a white group box of "Label: [value]" rows,
the value's box stretched to the right edge. Location is boxed the same way, without a chevron, its tags centered in the box.

**Type sizes**, in both panes: section headers are the largest (**12 px**), then sub-headers (**11 px**), then labels and values,
which share one size (**10 px**). **Notes** - any line that explains rather than holds a value - are always *italic and one size smaller (9 px)*.
The sizes are set once as `--fs-head`, `--fs-sub`, `--fs-body`, `--fs-note` on `#inspector` in `style.css`.

**Keeping the view still.** Folding a long section can leave the pane too short to scroll to where the user was. Instead of jumping,
the pane adds an invisible spacer at the bottom that makes up exactly the missing length, so what the user was looking at stays put.
The spacer shrinks as the user scrolls back up and is gone at the top. It is only added when the fold would otherwise move the view,
and it is always worked out from the scroll position, so folding and opening again cannot pile it up.

The sections for a wall, in order:

1. **Name** - in larger type, in an outlined box together with the object's kind tag (e.g. "Wall") and a
   pencil: **double-click the box to rename** (Enter saves, Esc cancels).
2. **Location** (always open) - where the object is *in the structure*, not in space: `Wall 1 -> Story 1`.
   Each step is clickable: an object switches the inspector to that object; the story makes it the active
   story (and leaves the inspector as it is).
3. **Position & Dimensions** - four sub-sections:
   - *Position (center)* - X, Y over Z, Rotation. X / Z move the whole wall by its center; Rotation turns it about its center (0 runs east, 90 north).
     **Y cannot be typed** (shown grayed): it follows from the story and the base offset.
   - *Joints (Start / End)* - X and Z of each end. A joint's X / Z pivots the wall about its other end keeping its length, or moves it whole when the change runs along the wall (the Move Tool's rules).
   - *Placement* - **Story** (read-only: it states the story the wall belongs to; an object is not reassigned to another story), **Base Offset**, **Alignment**, with a note under it saying what the drawn line stands for,
     and **Support** (read-only: the foundation edge the wall stands on as a link - "Foundation 1 - East foundation wall" - or None), with the support offset when the wall overhangs it (2.4.4).
   - *Dimensions* - Length (slides the end joint along the wall), Height (0.1 to 100 m), and **Thickness, which is read-only**: it follows from the assembly's layers (shown as a small size: `4 1/2 in`).

   Every typed value is applied with Enter or by leaving the field (Esc goes back); each change is one step of Undo; a value that cannot be read, is out of range, or breaks a rule is refused with a message.
4. **Wall Type & Assembly** - *Type*: Wall Type and Assembly (with a note describing the chosen assembly). *Layers*: the assembly's layers in order, exterior side first, each with its thickness (a small size), and the total - read-only. Each layer's name is a link that shows that layer on its own.
5. **Framing** - *Core & Studs* (core type, bearing, stud size, spacing, plates, blocking, corner backing) and *Opening* (header, king studs, jack studs, rough sill), which folds on its own. For a single framed wall, *Members* lists what those settings come to, by role with the count ("Studs × 9", "King Studs × 2"); each is a link that shows the first member of that role on its own.
6. **Faces** - the **Swap Orientation** button sits on the title row, at its right end. Each face is a
   sub-section whose line is colored (interior amber, exterior blue) with the way it looks set into the line near
   its end ("Interior ——— faces east ——"); its title is a link that shows that face on its own. In it: Finish material, Cladding (exterior), Color, Texture scale, **Texture direction in degrees** ("90°"),
   and the face's **Finish regions** - a list with an add button; each region has a name, From, To, Material, Color and a remove button.
   The color is a box showing the color with an eyedropper mark (click to pick); when a color of its own is set, a small circular-arrow button beside it goes back to the material's color.
7. **Boundaries & Exposure** - one sub-section per face: *Adjoins* - the title with, on the same row to its right and stretched to the box's edge, the *Add…* drop-down of what is not listed
   yet (a full-size drop-down like Finish material); under it what is listed as chips with an x ("Nothing yet." when empty), then with clear space *Exposure* in percent, and *Wet area* (None / A band of the face, then Along from / to and Height from / to).
8. **Openings** - the wall's openings under *Unlisted*, *Windows*, *Doors*, *Cased Openings*, *Passages* and *Niches* (a list shows only when it has something in it).
   Each opening is an **item row**: a chevron that folds its settings open in place, its **name as a blue pill link** (click: the object on its own, see below),
   a mark if the rules found something, and a trash button (the trash can fills its box); an Unlisted row also carries the **Type** drop-down (choosing one moves it to that type's list).
   Inside an item: the Type row, then foldable panes:
   - every type: **Rough Opening** (Rough width, Rough height, Rough sill, Along wall, *Depth*: Through the wall / Recess / niche - a recess is our niche type -, then Recess depth and face for a niche, and the cut's Head, Jamb finish and Sill finish);
   - a window: **Size & Placement** (Preset, Unit width, Unit height; Sill height and Along wall read-only: the unit is centered in the rough opening), **Frame & Sash**, **Layout** (Split into: Single section / Columns / Rows, Proportions "1, 2, 1", Section N Fixed / Operable), **Appearance & Hardware**, **Movement** (Moves, Opens to in degrees or Travel as a length, Preview open %);
   - a door: **Operation & Leaf** (operation, leaves, active leaf, hinge side and swing "seen from Face A" - Face A is the interior face, Face B the exterior -, slide direction, leaf design, glazing, **Leaf material**, **Leaf color**, unit size, leaf thickness), **Frame & Accessories** (Jamb, Jamb thickness, Casing Face A / Face B styles and width, **Frame color**, Threshold, Handle / lockset combos with **Handle height** and **Hardware finish** right under them, Sidelight, Peephole, Transom), **Movement** (Max travel, Preview open %, and the swing / pocket warnings or "The swing is clear...");
   - a cased opening: **Jambs & Casing**; a passage: **Passage** (Head, Corner bead); a niche: **Recess**.

   Errors and warnings from the rules are shown as notes at the top of the item (red for a problem, amber for a warning).
9. **Trim & Transitions** - the wall's trim runs grouped by application (Baseboard, Crown Molding, Casing, Chair Rail / Wainscot Cap, Wainscoting, Panel Molding, Batten, Pilaster, Corner Trim, Reveal / Shadow Gap, Finish Transition), each an item row as above.
   Inside an item one flat list: Application, Face, Profile, Height, Projection, Material, Color, Extent (Whole Wall / Between Two Points / Around an Opening, with From / To or Opening), Elevation (where it applies), Spacing, Panel width / height, Base, Capital, **Wraps the end** (corner trim: Yes / No), Caps region (chair rail), the wainscoting fields, At start, At end - and for a custom profile a point editor (x up the face, y out from it, Add point).
   At the bottom, the **Add row**, stacked: the [application] drop-down across the full width, and under it the [face] drop-down with [+ Add] beside it; the new run is shown on its own right away.
10. **Connections & Ends** - *Found at the Ends* (read-only, worked out from the drawing: "Corner with Wall 2", "T-junction into Wall 5", "Free end", and walls that run into its side) and *Behavior & Finish* (corners, T-junctions, free ends, meets floor, meets above).
11. **Fixtures & Services** - the wall's fixtures grouped under *Electrical* and *Plumbing*; each item row (chevron, name pill, type tag, trash) folds open to Type (same system only), Face, Along wall, Height and Rotation.

The sections for a **foundation**, grouped the way U.S. foundation plans are - a section or field of a part the type does not have is not shown
(`FOUNDATION_TYPES[type].has`), so a crawlspace shows no Slab and a slab no Perimeter Wall:

1. **Name** and **Location**, as for a wall ("Foundation 1 -> Story 1"; the kind tag reads Foundation).
2. **Foundation** - Name, **Foundation type** (read-only, with its number: "1 - Slab-on-grade | Thickened Edge"), **Assembly preset** (every preset of every type;
   choosing one changes the type, the mesh and all values), **Reference story** (a Story tag, like Location's), and the **section preview**: an SVG of the foundation cut
   across the edge chosen in *Section across*, with the earth, grade and story floor lines, every part labeled and dimensioned, and the wall standing above in its layers -
   a support offset drawn and written in red. A part in the drawing (or its name) is a link that shows that part on its own.
3. **Footprint** - its position (X / Z), the **Corners** (X / Z of each, the Move Tool's joints; corners can be added and removed), **Dimensions** (area in sq ft or m²,
   perimeter, overall width x depth - read-only) and the **Edges**: each edge's name (editable), its length along the outside face, and a link that shows that edge on its own.
4. **Elevation** - reference story, vertical offset, **grade** (absolute - the outdoor ground surface, independent of the story elevations), the top of slab or top of
   foundation wall, how far the top is above grade and how far the foundation reaches below it. Elevations are shown absolute (from the project datum).
5. **Slab** - thickness (the note says a change keeps the top and moves the underside), material, top finish, top elevation.
6. **Perimeter Wall** - thickness, material (poured concrete or CMU), top and bottom elevation, height (derived).
7. **Footings & Supports** - the continuous footing's width and thickness, and the interior footings and footing pads as lists (add, edit, remove).
8. The type's own section, for that type only: **Thickened Edge** (edge width, total edge depth), **Crawlspace** (crawlspace ground elevation, vents: on / off, spacing, size),
   **Basement** (basement floor elevation, window wells on / off), **Pavement** (slope, sections, texture) or **Piers & Beams** (pier shape, size and height; the piers with
   their overrides; the beams; *Lay out again*).
9. **Access & Penetrations** - listed like Openings: *Unlisted* (with the Type drop-down in the row), then *Crawlspace Accesses*, *Basement Windows*, *Basement Doors*,
   *Utility Sleeves*; each item row has a chevron, its name as a pill link, a problem mark and a trash button. Inside an item, **Position & Dimensions** always comes first
   (the edge - or the slab -, along the edge or the point on the slab, width, height, sill) and then its type's pane.
10. **Support** - the walls standing on each edge, with their offset from it; the rules' warnings as notes. (A pavement has neither this nor, until something is cut into it, Access & Penetrations.)

With several foundations selected only what they share is shown - the type and reference story ("Mixed" where they differ) and the Elevation section; the footprint, the parts and the type's own controls are left out.

How the pane behaves:

- **Hosted objects on their own** - a cut opening, a trim run or a fixture is an object of its own. Clicking it in the view (once its wall is selected),
  clicking its name pill in the wall's list, or creating one (a cut with the Wall Tool, a run from the Add row, a fixture placed) shows **only that object**:
  its heading (name, which renames, and kind tag), its Location "Wall 3 → Story 1", and one section **Details** holding everything its item holds in the wall's list
  (without the link and the trash button). The wall link in Location goes back to the wall with the list that holds the object open, scrolled to, and the item open;
  Esc in the view does the same and restores the folds and scroll position as they were.
- **Parts of a wall on their own** - a face, a layer of the assembly or a framing member with the focus (clicked in the view, or its link in the wall's pane) is shown the same way:
  a heading that is not a name (so it cannot be renamed) - "Interior Face", "Layer 2 - OSB sheathing and house wrap", "King Stud" - with the tag **Face**, **Layer** or **Framing**, its Location "Wall 3 → Story 1", and **Details**.
  A face's Details hold its finish, finish regions and Boundaries & Exposure (the same controls as in the wall's sections). A layer's (name, role, thickness, position in the assembly, where it sits from the exterior face, the assembly)
  and a framing member's (role, which one of how many, nominal size, length, place along the wall, height, vertical or horizontal) are read-only, with a note saying what they follow from.
  The wall link in Location goes back to the wall's pane at Faces, Wall Type & Assembly or Framing.
- **A foundation's accesses and parts on their own** - an access or penetration with the focus is shown like an opening: its heading with its kind (Crawlspace Access,
  Basement Window...), its Location "Foundation 1 → Story 1" - the foundation link goes back to the foundation's pane with Access & Penetrations open and scrolled to -
  and **Details**: Position & Dimensions, then its type's pane. A focused **part** of a foundation (clicked in the view, in the section preview, or an edge's link) is shown
  like a part of a wall, with all other sections folded away: a heading that names what it is - "Perimeter Footing", "Foundation Wall", "Slab", "Pier", "Footprint Edge" - with
  a kind tag, Location with the foundation as its first link (back to the section the part belongs to), and Details with that part's own fields (a perimeter footing: its edge,
  width, thickness and bottom; a foundation wall: its edge, thickness, material, top and bottom and the accesses in it - the footing and the wall are the same all the way
  around, so a change there applies to every edge, and a note says so; a pier: its own overrides and levels; a footprint edge: its name, length, corners, the accesses on
  it and the walls standing on it with their offset).
- **Small sizes** - trim sizes, spacing and panels, window frame and sash sizes, jamb and casing widths, leaf thickness, handle height, sidelight width, transom height, recess depth, layer thicknesses, the wall's Thickness,
  and a door's or window's **Rough width / height and Unit width / height** - are shown and typed in inches with the "in" postfix ("36 in"; metric: millimeters); a bare number typed there is inches (or millimeters).
  Wall lengths, heights, positions, elevations and a rough opening's sill and place along the wall keep the normal format.
- **Every change goes through the rules.** The editor records it, or - when a rule refuses it - puts the document back and says why.
- **Several walls selected:** names are hidden - only their kind tag(s) and "Total Selected: N" show. Position and Joints are left out. The sections about the wall as a whole (Placement and Dimensions, Wall Type & Assembly, Framing, Faces, Boundaries & Exposure, Connections & Ends) show what the walls share,
  a value that differs between them reads "Mixed", and a change applies to all of them. Openings, Trim & Transitions, Fixtures & Services and the finish regions are listed for a single wall only.
- The schema-driven "Properties" (hot/cold, wet/dry, ...) and "Attached to this ..." lists are kept in the code but not shown for now.

**Active Story** - answers "which floor am I editing?" and "at what elevation will new objects start?":
- The **story drop-down** (name and a down arrow) picks the active story. To its right are two small **step buttons** (white, gray outline and chevrons), stacked: *Story Above* and *Story Below*
  move the active story one step without opening the drop-down (each is disabled at the top or bottom of the building).
- Under it, on the left: two green buttons, **Add Top Story** (a new story on top) and **Add Bottom Story** (a new lowest story -
  under Story 1 that is Story 0, a basement below ground). Either switches to the new story. Their icons show a
  see-through floor, an arrow, and the new solid floor above or below it. The
  **trash can** (red) deletes the active story after a warning pane (its contents go with it, and the other
  stories close the gap).
- Then a dividing line and a **header that is the story's name**, set like a section header of the Property Inspector, with a small **pencil** beside it:
  the pencil (or a double-click on the name) renames the story. Everything below that header belongs to the named story.
- **Details** (folds like a sub-section) - *Base Elevation* (read-only: where this story's drawing plane sits relative to
  the project origin, which follows from the stories beneath) and *New Wall Height* (see 2.2). There is no Name field here - the header is the name.
- **Visibility > Show** (folds too) - *Active Story Only* (the others are very faded), *Active Story + Floor Below*,
  *All Stories*. Faded stories cannot be clicked. Applies to the 3D, Framing and Floorplan views (Free View always shows the whole building).

### Controls

The same text is in the app under **Options > Help > Manual**.

<kbd>LMB</kbd> left mouse button  ·  <kbd>MMB</kbd> middle mouse button (the wheel, pressed)  ·  <kbd>RMB</kbd> right mouse button

---

#### Camera and Views

The camera is moved with the mouse: drag with <kbd>MMB</kbd> to orbit (in Floorplan View, which looks straight down and does not turn, it pans instead), drag with <kbd>RMB</kbd> to pan, and turn the wheel to zoom. <kbd>R</kbd> puts the camera back where it started. The left button never moves the camera - it belongs to the tools. The compass at the top of the viewport shows which way the camera faces.

The four views decide what the camera may do and what is shown:

| Control | What it does |
|---|---|
| <kbd>Numpad 1</kbd> | Free View - look around freely; every panel and tool is hidden. |
| <kbd>Numpad 2</kbd> | 3D View - perspective, with the tools; the cursor is mapped onto the active story's floor. |
| <kbd>Numpad 3</kbd> | Floorplan View - straight down, north at the top; the camera pans and zooms but does not turn. |
| <kbd>Numpad 4</kbd> | Framing View - 3D View as an x-ray: the finished skin is taken off and the framing of every wall shows (studs, plates, headers, king and jack studs, sills, cripples), rebuilt around each rough opening. |

---

#### Toolbar

Using <kbd>LMB</kbd> or the bound keys you can select a tool; hovering over a button reveals an information panel that explains what the control does.

Every tool uses the ordinary arrow cursor. While it is not over something the tool can act on, a small icon beside the cursor says what the tool does (the Move Tool's arrows, the Wall Tool's brick wall or scissors or fixture, the Foundation Tool's slab with its type number); over something it can act on, the tool's own markers take over.

---

#### Selector Tool - key 1

Picks the object to look at. The selected object is highlighted and the Property Inspector shows everything about it; several objects can be selected at once, and then the inspector shows what they have in common.

A wall carries its own components: openings (windows, doors, cased openings, passages, niches), trim and fixtures. The first click on a wall always selects the wall. Once it is selected, each of its components can be clicked on its own: the component is highlighted, the wall fades to a faint tint, and the Property Inspector shows that object alone - its name, its Location (the wall, then the story) and a Details section with everything about it. The wall's name in Location leads back to the wall, with the list that holds the object open and in view. The wall's faces, the layers of its assembly (the strips on its top and ends) and, in Framing View, its framing members can be clicked the same way. In Floorplan View only what can be seen from above can be picked; to reach the rest of a wall, open its elevation (Wall Tool, Alt). An object under the cursor is tinted faintly to show what a click would pick.

| Control | What it does |
|---|---|
| <kbd>LMB</kbd> | On an object: select it. On a component of the selected wall: focus that component. On the wall itself again: back to the whole wall. On empty space: clear the selection. |
| <kbd>Shift</kbd> + <kbd>LMB</kbd> | On an object: add it to the selection, or take it out again (whole walls only). |
| <kbd>Delete</kbd> | Delete the selected objects, with everything attached to them - or, with a component focused, only that component. |
| <kbd>Esc</kbd> | Step back: from a component to its wall, then clear the selection. |

---

#### Move Tool - key 2

The Move Tool repositions what is already drawn, precisely and from the keyboard, so walls line up exactly without dragging. Pick a target - a whole object, or one joint of a wall - and move it in grid steps with the arrow keys (<kbd>↑</kbd> <kbd>↓</kbd> <kbd>←</kbd> <kbd>→</kbd>), as seen from the camera but snapped to north, east, south and west, so "up" on the screen is always the way you expect. Several objects can be targeted and moved together as one. An object under the cursor is tinted faintly to show it can be picked.

A joint is an endpoint of a wall; when picked it can be moved with the arrow keys. The joint moves exactly one step in the pressed direction (shifting a hair along the wall, so the length stays the same) and the wall pivots about its other end. If the press runs mostly along the wall (within 45 degrees of the line the wall had when the joint was picked), the whole wall moves instead. To make the wall longer or shorter, hold <kbd>Ctrl</kbd> with the arrows.

Every value can also be typed in the Property Inspector under Position & Dimensions, which follows the same rules.

| Control | What it does |
|---|---|
| <kbd>LMB</kbd> | On an object: target the whole object. On the end of a wall: target that joint (a filled square marks it); again on the same corner: step to the next wall that ends there. On empty space: clear the target. |
| <kbd>Shift</kbd> + <kbd>LMB</kbd> | Add an object to the target; all of them then move together as one (their joints are hidden). |
| <kbd>↑</kbd> <kbd>↓</kbd> <kbd>←</kbd> <kbd>→</kbd> | Move the target one grid step (0.1 m, or 6 in) ahead, back, left or right. |
| <kbd>Shift</kbd> + arrows | The same, in fine steps: 1 cm, or 1 in. |
| <kbd>Ctrl</kbd> + arrows | On a joint: change the wall's length - away from the other end makes it longer, toward it shorter. |
| <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + arrows | Change the length in fine steps (1 cm, or 1 in), for precise sizing. |
| <kbd>Esc</kbd> | Clear the target. |

---

#### Wall Tool - key 3

The Wall Tool draws walls on the active story, one after another in a chain: each wall starts where the last one ended, until you end the chain. A preview shows the next wall and its length as you move the mouse.

For an exact length, just type it - e.g. 3.5, 8ft, 8' 6", 240cm (a bare number is in the display units). The cursor ring hides while you type, and comes back on the new end once the wall is placed, toward the cursor.

The cursor snaps as it goes, and its look says to what: to a wall end on the active story (a solid green box), to the top of a wall end of the story below (a green box with open sides - an anchor; once a wall of this story ends there, it shows as a wall end), and, with a slight pull, to grid-line crossings (the blue ring grows a little, and more where two major lines cross); otherwise it moves on a 0.1 m (6 in) grid. A room closed back on its first point gets every wall's exterior face on the outside.

The Wall Tool has two more modes, for what goes into a wall; <kbd>Alt</kbd> steps through them: walls, openings, fixtures, and back to walls (changing tool or view also goes back to walls). Both work on the one selected wall. In 3D View the wall's face toward the camera is tinted and gets a grid of its own (lines every 6 in, heavier every 2 ft; in metric 0.1 m and 0.5 m), and the cursor snaps to it, with the same slight pull toward crossings. With no wall selected, the first click on a wall picks it; a click on another wall makes that wall the one being worked on. In Floorplan View, Alt with a wall selected turns the camera to look straight at that wall's face - its elevation - where the same two modes work; <kbd>←</kbd> and <kbd>→</kbd> flip to the wall's other face, and going back to walls mode returns to the view from above. While the elevation is open, the Selector can pick any object of that wall.

**Openings mode** (scissors beside the cursor; on the wall's face a square marks the corner): click one corner of the opening on the wall's face, move to see the cut-out and its size, and click the opposite corner to cut it. The new opening appears in the Property Inspector under Openings, as *Unlisted*, until you choose its type there - window, door, cased opening, untrimmed passage or niche - which gives it the parts and settings of that type. An opening that would not fit - past the wall's end or top, too close to a corner for its framing, or overlapping another opening - is refused with the reason, and the cut-out you are drawing turns red as soon as it would break a rule - that includes a header that would not fit under the wall's top plates.

**Fixtures mode** (the cursor shows the fixture): click to mount the fixture on the wall's face. The cursor is pulled toward the usual height of the fixture (a receptacle low, a switch at 48 in), shown as a line on the grid. The grid is left out where nothing can be mounted: inside openings, on trim, and where the fixture's edge would come within 4 in of the wall's edges or an opening. Placing a fixture marks its wall as carrying power or water. Each fixture joins its system (electrical or plumbing) by its type; wiring and piping come later, with a tool of their own.

| Control | What it does |
|---|---|
| <kbd>LMB</kbd> | Place a point: the first starts the chain, every further one places a joint and carries on from it. While a length is typed, it places the wall at that length instead. |
| <kbd>Enter</kbd> | Place the typed length, toward the cursor (a click does too). |
| <kbd>Backspace</kbd> | Correct the typed length; clearing it brings the cursor ring back. |
| <kbd>Shift</kbd> (held) | Lock the wall to the X or Z axis. Held when typing starts, the lock stays on until that wall is placed; Shift pressed while typing (for the inch mark) does not lock. |
| <kbd>Ctrl</kbd> (held) | No snapping at all: the point goes exactly where the cursor is. |
| <kbd>Ctrl</kbd> + <kbd>Z</kbd> | Take back the last wall; the chain carries on from the previous joint. With no wall placed yet, it takes back the start point. |
| <kbd>Alt</kbd> | Step to the next mode: walls, openings, fixtures. It acts when the key is released. |
| <kbd>↑</kbd> <kbd>↓</kbd> | Fixtures mode: step through the fixtures that can be placed. |
| <kbd>←</kbd> <kbd>→</kbd> | Wall elevation (from Floorplan View): look at the wall's other face. |
| <kbd>Esc</kbd> | End the chain. Openings mode: drop the first corner. |

---

#### Foundation Tool - key 4

The Foundation Tool draws the building's footprint, chooses what supports it, and shows the result in section: the footprint says where the house sits in plan, the section what a view from above cannot - where the floor sits against the ground, how far the foundation goes below it, and whether the space under the house is solid, a crawlspace or a basement. A foundation is an editable assembly, like a wall's: its slab, perimeter walls and footings belong to it while keeping their own sizes and materials.

Footprints are drawn on the bottom story only, with the same cursor as the Wall Tool (grid, pull toward crossings, <kbd>Shift</kbd> to lock an axis, <kbd>Ctrl</kbd> for no snapping). Each click adds a corner; the footprint is built only when you click its first corner again, and only if it is a closed shape that does not cross itself and is large enough - anything else (Esc, another tool) drops it. Corners of existing foundations show a green box, so a garage slab can start where the house foundation ends.

<kbd>↑</kbd> and <kbd>↓</kbd> choose the type, shown as a number on the cursor: 1 Slab-on-grade, thickened edge (the default) - 2 Slab-on-grade, stem wall - 3 Crawlspace - 4 Basement - 5 Pavement (driveways, sidewalks) - 6 Pier and beam.

A right-click on a foundation (not a pavement) offers **Place walls along perimeter**: exterior walls whose outer core faces stand on the foundation's edges (siding or trim changes leave that alignment alone). A right-click on a closed loop of walls offers **Create foundation from walls**: a footprint from the walls' outer core faces, angled corners included. A right-click never places anything, and a drag with the right button still pans.

<kbd>Alt</kbd> switches to **Access & Penetrations** (the cursor shows scissors): cut a crawlspace access, a basement window or door, or a utility sleeve into a foundation wall (or a sleeve through a slab) with two clicks, then choose its type in the Property Inspector - as with the Wall Tool's openings.

Select a foundation to see and change it in the Property Inspector: its type and assembly preset, footprint (corners, dimensions, named edges), elevations (the grade is the outdoor ground and stays independent of the stories), and its slab, perimeter walls, footings and supports - only the parts its type has - with a section drawing across any edge. What the rules find (U.S. minimums, frost depth, clearances, supports) is shown at the top and next to the field it concerns. Click a part of the foundation (the footing strip, the wall, the slab, a pier) to see that part on its own.

| Control | What it does |
|---|---|
| <kbd>LMB</kbd> | Add a corner; on the first corner: close and build the footprint. |
| <kbd>↑</kbd> <kbd>↓</kbd> | Choose the foundation type (1 - 6). |
| <kbd>RMB</kbd> | Click (no drag) on a foundation or a loop of walls: the menu with Place walls along perimeter / Create foundation from walls. Drag: pan. |
| <kbd>Alt</kbd> | Switch between the footprint and Access & Penetrations. |
| <kbd>Esc</kbd> | Drop the footprint being drawn. |

---

#### Property Inspector

The Property Inspector shows the selected object: its name, where it sits in the building (Location), its Position & Dimensions and - for walls - Wall Type & Assembly, Framing, Faces, Boundaries & Exposure, Openings, Trim & Transitions, Connections & Ends and Fixtures & Services. With several walls selected, a value they differ in reads *Mixed*, and a change applies to all of them.

<kbd>LMB</kbd> on a section title folds the section away or opens it again (only Position & Dimensions starts open; your choices are remembered), on a name in Location it shows that object - or makes that story the active one - and a double-click on the name box renames the object.

In Position & Dimensions every value can be typed; typed values follow the Move Tool's rules. X and Z move the object by its center, a joint's X or Z pivots the wall about its other end, keeping its length (or moves the wall whole when the change runs along it), Rotation turns the wall about its center, Length slides the end joint along the wall, and Height is set as typed. Under Placement, Story states the story the wall belongs to (it cannot be reassigned), Base Offset lifts its bottom above the story's floor, and Alignment says what the drawn line stands for: the wall's centerline, a face of its core, or a finished face. Y and Thickness are shown but cannot be typed: Y follows from the story and the base offset, and the thickness is the sum of the assembly's layers. A value that makes no sense is refused with a message.

Wall Type & Assembly picks the kind of wall and one of its assemblies, and lists that assembly's layers in order from the exterior side with their thicknesses. Boundaries & Exposure records, for each face, what it adjoins (a room, outdoors, an unconditioned garage, soil, a wet area...) and its moisture exposure as a percentage. Connections & Ends shows what each end of the wall meets and records how corners, T-junctions, free ends, the floor and the ceiling or roof are handled.

Openings lists the wall's openings by type - Unlisted cuts first, then Windows, Doors, Cased Openings, Passages and Niches; an object's name is a link that shows it on its own, and its chevron folds its settings open in place - Size & Placement (the rough opening that was cut, and the size of the window or door unit inside it), the panes of its type (for a window: Frame & Sash, Layout, Appearance & Hardware, Movement; for a door: Operation, Leaf Arrangement, Direction, Leaf Design, Glazing, Frame & Accessories, Movement) and Opening Treatment. A new cut, trim run or fixture is shown on its own as soon as it is made. A door shows its swing arc or travel arrow on the floor, and anything in the way of the swing, or in a pocket door's cavity, is flagged in its item. Trim & Transitions lists the wall's trim runs - baseboard, crown, casing, chair rail, wainscoting, panel molding, battens, pilasters, corner trim, reveals and finish transitions - each with its application, profile, size, material, extent and end treatment. Fixtures & Services lists the fixtures mounted on the wall by system, and says whether they make the wall hot (power) or wet (water). A face, a layer of the assembly or a framing member that was clicked is shown on its own in the same way as an opening, with the wall's name leading back.

The wall's openings, trim and fixtures follow it through every edit. A change that would leave one of them impossible - a wall shortened until a window no longer fits - is refused, and the message names what is in the way.

Under Faces, the colored line beside Interior (amber) and Exterior (blue) tells the two faces apart, and the words in it say which way each one looks. The **Swap Orientation** button beside the Faces title exchanges the wall's inside and outside. Click a color box to give a face a color of its own; the little circular arrow beside it goes back to the material's color. Texture direction is an angle: 0° points up, 90° to the right, 180° down. Finish regions are bands of a face with another finish - tile below a given height, paint above it.

| Control | What it does |
|---|---|
| <kbd>Enter</kbd> | Apply a typed value (leaving the field does too). |
| <kbd>Esc</kbd> | Go back to the value before typing. |

---

#### Inspector pane & Active Story

The pane on the right has two tabs, Properties and Active Story. The **swap** button at its top right shows both at once, half each, or goes back to tabs; the button to its right folds every section of the pane at once. Small sizes - trim, frames, layer thicknesses - are shown and typed in inches (millimeters in metric).

The active story is the floor you are working on; choose it in the story drop-down. **Add Top Story** and **Add Bottom Story** add a story above the building or below it (a basement) and switch to it, and the **trash can** deletes the active story with everything on it (it asks first). Two small arrow buttons beside the drop-down step one story up or down. Under the buttons, the story's name heads everything that belongs to it; the pencil beside the name (or a double-click) renames it. New Wall Height is the height of the story and of its walls (short walls keep their own); the stories above move with it. Show chooses which stories are drawn in full: the active one only, with the floor below, or all.

---

#### Options menu

The button at the top right opens the Options menu. Display Units switches between metric and imperial for everything shown and typed. Save writes the design to a file and Load opens one. Export Model writes the building as a .glb mesh for other programs. Help > Manual opens this page.

---

#### Keys

These work whichever tool is out. While a wall's length is being typed, number keys go into the length - after Esc, the number keys and the numpad pick tools and views again.

| Control | What it does |
|---|---|
| <kbd>Delete</kbd> | Delete the selected object(s). |
| <kbd>Ctrl</kbd> + <kbd>Z</kbd> | Undo. |
| <kbd>Ctrl</kbd> + <kbd>Y</kbd> or <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>Z</kbd> | Redo. |
| <kbd>Ctrl</kbd> + <kbd>S</kbd> | Save the design. |
| <kbd>Ctrl</kbd> + <kbd>L</kbd> | Load a design. |
| <kbd>Esc</kbd> | End a wall chain, clear the selection, or close a pane (this one too). |

## 4. Code map

```
index.html               layout: header, options pane, viewport, toolbar, inspectors
src/main.ts              wires everything together; pointer, keyboard (tools 1 - 4) and options-menu handling; right-click to the active tool;
                         the model view and the Wall Elevation (also of a foundation wall); the export choice and its previews;
                         shows refused changes (message and red flash) and the Wall Tool's and Foundation Tool's modes
src/editor/editor.ts     the editor's state (document, active story, selection, focused component or wall / foundation part, units - Imperial by default -,
                         tool, view, Wall Elevation, visibility), undo / redo, change events, and the guard that runs the rules on every change
src/editor/editor.test.ts  its unit tests: default units, part focus, elevation, refused changes, derived values, a foundation's accesses and parts
src/document/            the Building Document (section 2)
  types.ts               the data types; DOCUMENT_VERSION (5)
  schema.ts              the table of element kinds that drives the file check
  document.ts            create / add / remove, stories, look-ups, names, save and load
  validate.ts            file check for openings, trim, fixtures, foundations, accesses, wall supports; upgrades of older files (versions 1 - 4)
  host.ts                wall <-> hosted elements; faceSign, sideSign
  corners.ts             what a wall's end meets; inside / outside corner per face (wallEndMeeting, faceCornerAt)
  assemblies.ts          assembly presets and layers, derived thickness, alignment
  wallTypes.ts           wall types, framing presets, claddings, adjoining, connections, material library, finish regions
  openings.ts            opening types, window presets, door options, door materials and hardware finishes; newOpening, setOpeningType
  trim.ts                trim applications, profiles, materials; newTrim, trimRuns, trimFootprints
  fixtures.ts            fixture types by system; newFixture; where a fixture may not go; syncHotWet
  rules.ts               the rules: documentProblems, newErrors (the guard), openingCandidateProblem, accessCandidateProblem, doorSweep / sashSweep
  foundations.ts         foundation types, assembly presets, footprints and edges, elevations (foundationLevels), supports, access and penetrations
  foundationWalls.ts     walls along a perimeter, a foundation from walls, supportOffsets
  foundationRules.ts     the foundation rules (footprint, U.S. minimums, accesses, support alignment)
  messages.ts            lengths and areas in the rules' messages
  move.ts                joints; moving, pivoting and resizing walls; moving foundations and their corners
src/geometry/            geometry functions: document element -> mesh
  index.ts               the list of geometry functions; buildElement, buildGenerated
  wall.ts                the wall mesh (faces with holes, jamb surfaces, finish-region bands, reveal grooves, layer strips on top and ends),
                         the parts of a wall (wallPartAt, wallPartGeometry) and the wall-local frame
  openings.ts            windows, doors, cased openings, passages, niches, also under curved heads; plan swing marks (red when flagged)
  framing.ts             framing layout around openings; one mesh per member, shown in Framing View
  trim.ts                every trim application, swept from its profile; corner cuts, corner-trim wrap, reveal grooves
  fixtures.ts            a mesh per fixture type
  joints.ts              corner fills
  foundation.ts          a foundation's meshes, one per named part, split at grade; the grade band
  foundationAccess.ts    what fills an access: doors, panels, basement windows and wells, basement doors, sleeves
  foundationSection.ts   the section across one footprint edge (data for the Property Inspector's preview)
  foundationMarks.ts     the red support-offset marks in plan
  foundationMath.ts      mitered outlines, sweeps along edges, walls with holes, the split at grade
  appearance.ts          face patterns at real size and angle; glass; slab and pavement finishes
  meshKit.ts             helpers: Solid (many boxes, one mesh), sweepOnFace, part
src/scene/viewer.ts      renderer, grid, the cameras and controls of the four views and the Wall Elevation, pointer -> drawing plane, picking, snapshots
src/scene/               modelBuilder (document -> scene; setModelView: finished or framing; prepareExport: below grade or not), selection highlight
                         (component or part + faint wall; red flash for a refused change), plan outlines (below grade dashed);
                         modelBuilder.test.ts (the Framing View, foundations, the export choice), highlight.test.ts
src/tools/               the toolbar tools
  tool.ts                the Tool interface (with contextMenu: a right-click); pickElement (element, host wall or foundation, part), clickTarget
  selectTool.ts          Selector: walls and foundations, then their components and parts; Alt opens a wall's (a foundation wall's) elevation in Floorplan View
  moveTool.ts            Move Tool: objects and joints (wall ends, foundation corners); what stands on a foundation moves with it
  wallTool.ts            Wall Tool: drawing walls; Alt steps the mode (in Floorplan View the face modes open a Wall Elevation); its cursor badge
  foundationTool.ts      Foundation Tool: footprints on the bottom story, types 1 - 6 (Up / Down), the right-click menu, Alt
  foundationAccessTool.ts  the Foundation Tool's Access & Penetrations mode: cuts on a foundation wall's face or through the slab
  foundationTool.css     the right-click menu; the toolbar button in Access & Penetrations
  cursorBadge.ts         the cursor badge: the tool's icon beside the arrow while the pointer is over nothing it can act on
  toolIcons.ts           the tools' icons (move arrows, brick wall, scissors, the slab with its type number)
  wallFaceTool.ts        the Wall Tool's Openings and Fixtures modes on a wall's face; red preview of a refused opening
  wallFaceGrid.ts        the face grid, face snapping, opening corners, the fixture's standard-height guide (pure functions)
  elevation.ts           Wall Elevation helpers: the face to look at, the other face, the view label (pure functions)
  snap.ts                snapping on the floor grid
src/ui/                  panels and controls
  inspectors.ts          the Property Inspector and Active Story panes; fold state, Collapse all, component and part focus, scroll keeping
  foundationSection.ts   a foundation's sections, an access's and a foundation part's own panes, a wall's Support row
  foundationFields.ts    a foundation's and an access's fields (elevations shown absolute)
  foundationParts.ts     the parts of a foundation shown on their own: names, headings, home sections (pure functions)
  foundationPreview.ts   the section preview as an SVG (pure)
  kit.ts                 the building blocks of a section: collapsible, subsection, rows, item, pane, note, fields
  fields.ts              field descriptors (choice, toggle, length - also as a small size -, number, color, text) and panes of fields
  wallFields.ts          the wall's settings as field lists (placement, dimensions, type, framing, faces, boundaries, connections)
  wallSections.ts        layers, finish regions, Boundaries & Exposure, Connections & Ends
  parts.ts               the parts of a wall shown on their own: names, headings, framing members by role (pure functions)
  wallEnds.ts            what a wall's ends meet (free end, corner, T-junction)
  openingFields.ts       the panes and fields of each opening type
  openingSection.ts      the Openings section: lists by type, items, a window's layout sections, problem notes
  trimFields.ts          the panes and fields of a trim run (and of wainscoting)
  trimSection.ts         the Trim & Transitions section: items and the Add row
  fixtureFields.ts       the fields of a fixture
  fixtureSection.ts      the Fixtures & Services section: items by system
  lengthBar.ts, dropdown.ts, modal.ts, compass.ts    length bar, drop-down, warning pane, compass
  manual.ts              Help > Manual (the Controls section above is generated from it)
src/style.css            all styling except the tools' overlays
src/tool-overlays.css    the arrow cursor for every tool, the cursor badge; the Wall Tool's Alt modes: face markers, the mode icon on the toolbar
src/*/README.md          what each folder holds and what each file in it does
src/io/files.ts          save / open files, .glb export (plan marks and hidden objects are left out; "visible": below grade too)
src/io/exportPane.ts     the export pane: Entire foundation / Visible building geometry, each with a preview (+ exportPane.css)
src/units.ts             length parsing and formatting; small sizes in inches ("5 1/2 in") / millimeters; areas
scripts/e2e.mjs          browser test of the whole editor
scripts/e2e-walls.mjs    browser test of what lives on a wall: Alt modes, component focus, the inspector's wall sections
scripts/e2e-foundations.mjs  browser test of foundations: the Foundation Tool, its right-click menu, the foundation's pane, parts and accesses, the export choice
scripts/check-glb.mjs    lists the meshes in a .glb
```

## 5. Commands (run in this folder)

- `npm run dev` - start the editor at http://localhost:5173/
- `npm test` - unit tests (Vitest): units and small sizes; the Building Document, stories, names, moving, corner joints, saving and loading including files of older versions;
  assemblies and derived thickness; openings, trim and fixtures; inside and outside corners; every rule and the editor's guard; the editor (default units, part focus, Wall Elevation, refused changes, derived hot / wet, a foundation's accesses and parts);
  foundations (types and presets, footprints incl. an L-shape and self-crossing, elevations, walls along the perimeter and foundations from walls, support offsets, moving corners, accesses, the version 4 upgrade);
  wall (with its parts), opening, framing, trim and fixture geometry; foundation geometry (mitered and concave corners, closed solids, the split at grade, accesses, the section); the Framing View and the export choice;
  floor snapping, what a click acts on, the Wall Tool's modes and cursor badge, the tool icons, the Foundation Tool's pure parts, the face grid and the Wall Elevation helpers;
  what a wall's ends meet, the parts of a wall and of a foundation, the section preview and the inspector's fields
- `npm run test:e2e` - drives the editor in a headless browser (needs the dev server running). It runs three scripts, one after the other:
  `scripts/e2e.mjs` (views, tools, inspectors, stories, key bindings, save / load / export),
  `scripts/e2e-walls.mjs` (the Wall Tool's Openings and Fixtures modes, selecting components, the Property Inspector's sections for them, notes, and the scroll keeping) and
  `scripts/e2e-foundations.mjs` (the Foundation Tool: drawing, types, abandoning, the right-click options; the foundation's Property Inspector, its parts and accesses; the export choice)
- `node scripts/check-glb.mjs file.glb` - list the meshes in an exported file with their sizes and positions
- `npm run typecheck` - type-check only
- `npm run build` - type-check and package into `dist/`
