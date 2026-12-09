// End-to-end check in a headless browser: views, tools, inspectors, stories, key bindings, save / load / export.
// Needs the dev server running (npm run dev). Usage: node scripts/e2e.mjs [url]
import puppeteer from "puppeteer-core";
import { readdirSync, mkdtempSync, existsSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { readGlb } from "./check-glb.mjs";

const url = process.argv[2] ?? "http://localhost:5173/";
const chromeDir = "/home/claude/.cache/puppeteer/chrome";
const executablePath = process.env.CHROME ?? join(chromeDir, readdirSync(chromeDir).sort().pop(), "chrome-linux64/chrome");
const out = mkdtempSync(join(tmpdir(), "cad-e2e-"));

let failures = 0, passes = 0;
const check = (name, ok, detail = "") => {
  if (ok) passes++; else failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === "" ? "" : " -> " + detail}`);
};
const same = (name, actual, expected) => check(name, JSON.stringify(actual) === JSON.stringify(expected), `got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let startUnits;

const browser = await puppeteer.launch({ executablePath, headless: true,
  args: ["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--window-size=1280,800"] });
try {
  const errors = [];
  const open = async () => {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 800 });
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    page.on("dialog", (d) => d.accept()); // "leave the page?" if the dev server reloads it mid-run
    await page.goto(url, { waitUntil: "networkidle0" });
    await page.bringToFront(); // keys must reach this page (Ctrl+L opens a file chooser only in the page in front)
    // Use plain downloads instead of the save dialog, into a temp folder.
    const cdp = await page.createCDPSession();
    await cdp.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: out });
    await page.evaluate(() => { window.showSaveFilePicker = undefined; });
    // The editor starts in Imperial; these checks were written in meters, so they switch to Metric first.
    startUnits ??= await page.evaluate(() => window.__cad.editor.units);
    await page.evaluate(() => window.__cad.editor.setUnits("metric"));
    return page;
  };
  let page = await open();

  const text = (sel) => page.$eval(sel, (el) => el.innerText);
  const shown = (sel) => page.$eval(sel, (el) => getComputedStyle(el).display !== "none" && getComputedStyle(el).visibility !== "hidden" && !el.hidden);
  const state = () => page.evaluate(() => {
    const { editor } = window.__cad;
    return { view: editor.view, tool: editor.tool, units: editor.units, selected: editor.selectedId, joint: editor.selectedJoint, story: editor.activeStoryId,
      stories: editor.doc.stories, walls: editor.doc.elements.filter((e) => e.kind === "wall") };
  });
  const ends = (w) => [w.start.x, w.start.z, w.end.x, w.end.z];
  /** Screen position of a point on the active story's plane (meters). */
  const at = (x, z) => page.evaluate((x, z) => {
    const { viewer } = window.__cad;
    const r = viewer.dom.getBoundingClientRect();
    const s = viewer.planeToScreen({ x, z });
    return [r.left + s.x, r.top + s.y];
  }, x, z);
  const move = async (x, z) => page.mouse.move(...(await at(x, z)), { steps: 4 });
  const click = async (x, z) => { await move(x, z); await page.mouse.down(); await page.mouse.up(); };
  const menu = async (id) => { await page.click("#menu-button"); await page.click(id); };
  const tool = (name) => page.click(`[data-tool="${name}"]`);
  const view = (n) => page.keyboard.press(`Numpad${n}`);
  const orbit = (from, to) => drag(from, to, "middle");
  const rightClick = async () => { await page.mouse.down({ button: "right" }); await page.mouse.up({ button: "right" }); await sleep(50); };
  const dot = () => page.$eval(".snap-marker:not(.start)", (el) => el.hidden ? null : [parseFloat(el.style.left), parseFloat(el.style.top)]);
  const screenOf = (x, z) => page.evaluate((x, z) => { const s = window.__cad.viewer.planeToScreen({ x, z }); return [s.x, s.y]; }, x, z);
  const ctrl = async (key) => { await page.keyboard.down("Control"); await page.keyboard.press(key); await page.keyboard.up("Control"); };
  const camera = () => page.evaluate(() => { const c = window.__cad.viewer.camera; return [...c.position.toArray().map((n) => +n.toFixed(3)), +c.zoom.toFixed(3)]; });
  const drag = async (from, to, button = "left") => { await page.mouse.move(...from); await page.mouse.down({ button }); await page.mouse.move(...to, { steps: 6 }); await page.mouse.up({ button }); await sleep(350); };
  const download = async (name, action) => {
    const file = join(out, name);
    rmSync(file, { force: true });
    await action();
    for (let i = 0; i < 50 && !existsSync(file); i++) await sleep(100);
    await sleep(150);
    return existsSync(file) ? file : null;
  };
  const loadFile = async (path, viaKey = false) => {
    const waiting = page.waitForFileChooser();
    // (a click on the header first: in headless Chrome a brand-new page sometimes misses the very first key press)
    if (viaKey) { await page.mouse.click(400, 20); await ctrl("l"); } else { await page.click("#menu-button"); await page.click("#opt-load"); }
    await (await waiting).accept([path]);
    await sleep(300);
  };
  const modalShown = () => page.$eval("#modal", (el) => !el.hidden);
  // Sections of the Property Inspector other than Position & Dimensions start folded: open them all (stays so).
  const openAll = async () => {
    for (let i = 0; i < 12; i++) {
      const done = await page.evaluate(() => { const b = document.querySelector('#pane-properties .fold-head[aria-expanded="false"], #pane-properties button.sub-head[aria-expanded="false"]'); if (b) b.click(); return !b; });
      if (done) return;
    }
  };
  const pick = async (dropdownSel, label) => {
    if (dropdownSel.startsWith("#pane-properties")) await openAll();
    await page.click(`${dropdownSel} .dropdown-button`);
    const options = await page.$$(`${dropdownSel} .dropdown-option`);
    // (clicked in the page: puppeteer would scroll the pane to reach the option, and scrolling closes the list)
    for (const o of options) if ((await o.evaluate((el) => el.innerText)) === label) { await o.evaluate((el) => el.click()); return; }
    throw new Error(`no option "${label}" in ${dropdownSel}`);
  };
  const setField = async (label, value) => {
    await page.click(`input[aria-label="${label}"]`, { clickCount: 3 });
    await page.keyboard.type(value);
    await page.keyboard.press("Enter");
  };

  console.log("\n# Layout");
  same("header title", await text("#header h1"), "CAD Simplified");
  same("the display units start as Imperial", startUnits, "imperial");
  same("starts in 3D View", await text("#view-label"), "3D View - Numpad 2");
  check("toolbar and inspector shown", (await shown("#toolbar")) && (await shown("#inspector")));
  same("toolbar order: selector, move, wall, foundation", await page.$$eval("#toolbar .tool", (els) => els.map((e) => e.dataset.tool)), ["select", "move", "wall", "foundation"]);
  await page.click("#menu-button");
  same("options entries", await page.$$eval("#options > .menu-item", (els) => els.map((e) => e.innerText.replace(/\s+/g, " ").trim())), ["\u25c2 Display Units Metric", "Save Ctrl + S", "Load Ctrl + L", "Export Model", "\u25c2 Help"]);
  const arrow = await page.evaluate(() => { const a = document.querySelector("#opt-units .menu-arrow").getBoundingClientRect(), t = document.querySelector("#opt-units").getBoundingClientRect(); return [a.left - t.left, t.right - a.right]; });
  check("Display Units arrow is at the left of the entry, pointing left", arrow[0] < 20 && arrow[1] > 100, JSON.stringify(arrow));
  await page.click("#opt-units");
  const unitsLeft = await page.evaluate(() => document.querySelector("#units-pane").getBoundingClientRect().right <= document.querySelector("#options").getBoundingClientRect().left);
  check("the units pane opens on the left, where the arrow points", unitsLeft);
  await page.keyboard.press("Escape");
  for (const [name, expected] of [["select", "Selector Tool"], ["move", "Move Tool"], ["wall", "Wall Tool"]]) {
    check(`${expected}: no info box until hovered`, !(await shown(`[data-tool="${name}"] .tool-tip`)));
    await page.hover(`[data-tool="${name}"]`); await sleep(250);
    const tip = await page.$eval(`[data-tool="${name}"] .tool-tip`, (el) => { const r = el.getBoundingClientRect(), b = el.parentElement.getBoundingClientRect(); return { text: el.innerText, rightOf: r.left >= b.right, level: r.top < b.bottom && r.bottom > b.top }; });
    check(`${expected}: hovering shows an info box to its right, with its key`, (await shown(`[data-tool="${name}"] .tool-tip`)) && tip.text.startsWith(`${expected} (${["select", "move", "wall"].indexOf(name) + 1}) - `) && tip.rightOf && tip.level, JSON.stringify(tip));
  }
  check("the Wall Tool's info box speaks of LMB, and no longer of RMB", (await page.$eval("#tip-wall", (el) => el.innerText)).includes("LMB to place wall joint") && (await page.$eval("#tip-wall", (el) => el.innerText)).includes("LMB (or Enter) to place an exact wall"));
  check("the inspector starts in tabs", (await page.$eval("#inspector", (el) => el.dataset.layout)) === "tabs" && (await shown(".tabs")) && (await shown("#pane-properties")) && !(await shown("#pane-story")));
  await page.click("#inspector-swap"); // the rest of this script reads both panes at once
  await page.screenshot({ path: join(out, "0-tooltip.png") });
  await page.mouse.move(640, 500);

  console.log("\n# Views and hotkeys");
  for (const key of ["Numpad2", "Numpad4", "Numpad6", "Numpad8"]) {   // Num Lock off: these arrive as arrow keys
    await page.evaluate((code) => window.dispatchEvent(new KeyboardEvent("keydown", { key: { Numpad2: "ArrowDown", Numpad4: "ArrowLeft", Numpad6: "ArrowRight", Numpad8: "ArrowUp" }[code], code, bubbles: true })), key);
  }
  same("numpad keys still count as numpad keys with Num Lock off (the last one pressed with a view is Numpad 4)", await text("#view-label"), "Framing View - Numpad 4");
  check("Framing View takes the finished skin off and shows the framing", await page.evaluate(() => window.__cad.built.modelView === "framing"));
  await page.keyboard.press("Numpad2");
  check("...and the other views put it back", await page.evaluate(() => window.__cad.built.modelView === "finish"));
  await page.keyboard.press("1");
  same("number key 1 is not a view any more", await text("#view-label"), "3D View - Numpad 2");
  await view(1);
  same("Numpad 1 -> Free View", await text("#view-label"), "Free View - Numpad 1");
  check("Free View hides toolbar, inspector and drawing overlays, keeps the header", !(await shown("#toolbar")) && !(await shown("#inspector")) && !(await shown("#overlay")) && (await shown("#header")));
  const home = await camera();
  await drag([500, 400], [650, 450]);
  same("Free View: left-drag no longer orbits", await camera(), home);
  await orbit([500, 400], [650, 450]);
  check("Free View: middle-drag orbits", JSON.stringify(await camera()) !== JSON.stringify(home));
  await page.keyboard.press("r"); await sleep(300);
  same("R resets the camera", await camera(), home);
  await view(3);
  same("Numpad 3 -> Floorplan View", await text("#view-label"), "Floorplan View - Numpad 3");
  check("Floorplan View shows the tools and looks straight down", (await shown("#toolbar")) && await page.evaluate(() => { const v = window.__cad.viewer; return v.camera.isOrthographicCamera && Math.abs(v.camera.getWorldDirection(v.camera.position.clone()).y + 1) < 1e-9; }));
  const planHome = await camera();
  await drag([500, 400], [620, 470], "right");
  check("Floorplan View: right-drag pans", (await camera())[0] !== planHome[0]);
  await page.keyboard.press("R"); await sleep(200);
  same("R resets the Floorplan camera", await camera(), planHome);
  await view(2);
  same("Numpad 2 -> 3D View", await text("#view-label"), "3D View - Numpad 2");
  check("3D View is a perspective camera, with the tools", (await shown("#toolbar")) && (await shown("#inspector")) && await page.evaluate(() => window.__cad.viewer.camera.isPerspectiveCamera));
  same("3D View shares Free View's camera position", await camera(), home);
  await drag([500, 400], [620, 470], "right");
  const panned = await page.evaluate(() => window.__cad.viewer.camera.getWorldDirection(window.__cad.viewer.camera.position.clone()).toArray().map((n) => +n.toFixed(4)));
  const homeDir = await page.evaluate(() => { const v = window.__cad.viewer; const c = v.camera.clone(); c.position.set(7, 6, 10); c.lookAt(0, 1, 0); return c.getWorldDirection(c.position.clone()).toArray().map((n) => +n.toFixed(4)); });
  check("3D View: right-drag pans (camera moves, direction unchanged)", JSON.stringify(await camera()) !== JSON.stringify(home) && JSON.stringify(panned) === JSON.stringify(homeDir), JSON.stringify([panned, homeDir]));
  await orbit([500, 400], [620, 470]);
  check("3D View: middle-drag orbits", JSON.stringify(await page.evaluate(() => window.__cad.viewer.camera.getWorldDirection(window.__cad.viewer.camera.position.clone()).toArray().map((n) => +n.toFixed(4)))) !== JSON.stringify(homeDir));
  await page.keyboard.press("r"); await sleep(300);
  for (const [key, expected] of [["2", "move"], ["3", "wall"], ["1", "select"]]) {
    await page.keyboard.press(key);
    same(`number key ${key} picks the ${expected} tool`, [(await state()).tool, await page.$eval(".tool.active", (el) => el.dataset.tool)], [expected, expected]);
  }

  console.log("\n# Wall tool (Floorplan View)");
  await view(3);
  await page.keyboard.press("3");
  check("wall tool button shows as active, the others as inactive", await page.$$eval("#toolbar .tool", (els) => els.map((e) => e.classList.contains("active")).join()) === "false,false,true,false");
  await click(-3.04, -1.97);
  await move(1.02, -2.04);
  same("preview shows the wall's length", await text(".length-label"), "4 m");
  await page.mouse.down(); await page.mouse.up();
  let s = await state();
  same("first wall placed with snapped ends", ends(s.walls[0]), [-3, -2, 1, -2]);
  same("it gets a name, the active story and the story's height", [s.walls[0].name, s.walls[0].storyId, s.walls[0].height], ["Wall 1", "story-1", 2.4]);
  await move(1.3, 0.5);
  check("the chain continues after a wall is placed", await shown(".length-label"));
  await page.keyboard.down("Shift");
  same("Shift locks the direction to an axis", await text(".length-label"), "2.5 m");
  await page.keyboard.type("3");
  await page.keyboard.up("Shift");                 // let go of Shift and type the rest normally
  same("the lock stays on while typing, without holding Shift", [await text(".length-bar-text"), await text(".length-label")], ["3", "3 m"]);
  check("the white cursor dot is hidden while a length is typed", (await dot()) === null);
  await page.keyboard.type(".5");
  await move(1.6, 0.9);                            // the lock still follows the cursor
  const lockedPreview = await page.evaluate(() => { const m = window.__cad.viewer.overlay.children.find((c) => c.isMesh && c.geometry.type === "BoxGeometry"); return Math.abs(Math.cos(m.rotation.y)) < 1e-9; });
  check("...and still holds the wall to the axis when the cursor moves", lockedPreview);
  check("...and the dot stays hidden when the mouse moves while typing", (await dot()) === null);
  await rightClick();
  same("a right-click places nothing, even with a length typed", [(await state()).walls.length, await text(".length-bar-text")], [1, "3.5"]);
  await page.keyboard.press("Enter");
  s = await state();
  same("Enter places the typed length exactly along the locked axis", ends(s.walls[1]), [1, -2, 1, 1.5]);
  const endOnScreen = await screenOf(1, 1.5), dotNow = await dot();
  check("after that the dot comes back on the end just placed", dotNow && Math.hypot(dotNow[0] - endOnScreen[0], dotNow[1] - endOnScreen[1]) < 1, JSON.stringify([dotNow, endOnScreen]));
  same("the right-click did not pan the camera", (await camera()).join(), planHome.join());
  await move(1.6, 2.2);
  same("the lock is off again for the next wall", await page.evaluate(() => { const m = window.__cad.viewer.overlay.children.find((c) => c.isMesh && c.geometry.type === "BoxGeometry"); return Math.abs(Math.cos(m.rotation.y)) > 0.1; }), true);
  const dotBefore = await dot();
  await page.keyboard.type("2"); 
  same("number keys type a length during a chain instead of switching tool", [(await state()).tool, await text(".length-bar-text")], ["wall", "2"]);
  await page.keyboard.press("Backspace");
  same("clearing the typed length brings the dot back where it was", await dot(), dotBefore);
  for (const [typed, why] of [["3,5", "a comma"], ["-3", "negative"], ["0", "zero"], ["99999", "absurdly long"], ["1x", "not a length"]]) {
    await page.keyboard.type(typed); await page.keyboard.press("Enter");
    check(`refused: ${why} ("${typed}")`, (await state()).walls.length === 2 && (await text(".length-bar-text")) === typed);
    for (const _ of typed) await page.keyboard.press("Backspace");
  }
  await click(-3, 1.5);
  await move(-3.06, -1.93);
  check("snaps to an existing wall end", await page.$eval(".snap-marker", (el) => el.classList.contains("endpoint")));
  await page.mouse.down(); await page.mouse.up();
  await page.keyboard.press("Escape");
  s = await state();
  same("four walls close the room exactly", s.walls.map(ends), [[-3, -2, 1, -2], [1, -2, 1, 1.5], [1, 1.5, -3, 1.5], [-3, 1.5, -3, -2]]);
  await move(0.5, 0.5);
  check("Esc ends the chain (no preview, tool still active)", !(await shown(".length-label")) && (await state()).tool === "wall");

  console.log("\n# Corner joints");
  const fills = () => page.evaluate(() => { const list = []; window.__cad.viewer.model.traverse((o) => { if (o.userData.generated === "wallJoint") list.push({ name: o.name, layer: o.userData.layer, walls: o.userData.wallIds }); }); return list; });
  same("each of the room's four corners has a generated fill, on the finish layer", (await fills()).map((f) => f.layer), ["finish", "finish", "finish", "finish"]);
  const cornerBox = await page.evaluate(() => { const THREE = null; const m = window.__cad.viewer.model.getObjectByName("joint-wall-1-wall-4") ?? window.__cad.viewer.model.getObjectByName("joint-wall-4-wall-1"); m.geometry.computeBoundingBox(); const b = m.geometry.boundingBox; return [b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z].map((n) => +n.toFixed(4)); });
  same("the corner at (-3, -2) is squared off flush with both outer faces", cornerBox, [-3.0571, 0, -2.0571, -3, 2.4, -2]);

  console.log("\n# Wall tool (3D View)");
  await view(2);
  const before3d = await camera();
  await click(3, 0);                                // the pointer is mapped onto the story's plane through the perspective camera
  await move(5.04, 0.03);
  same("3D View: preview length from plane-mapped, snapped points", await text(".length-label"), "2 m");
  await page.mouse.down(); await page.mouse.up();
  await move(4.6, -1.2);
  await page.keyboard.down("Shift"); await page.keyboard.type("1"); await page.keyboard.up("Shift"); await page.keyboard.type(".5"); await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  s = await state();
  same("3D View: clicked wall, then Shift-locked typed wall (Enter still works too)", [ends(s.walls[4]), ends(s.walls[5])], [[3, 0, 5, 0], [5, 0, 5, -1.5]]);
  same("3D View: drawing with the left button does not move the camera", await camera(), before3d);
  await page.screenshot({ path: join(out, "1-3d-walls.png") });

  console.log("\n# Selector");
  await tool("select");
  const onWall = await page.evaluate(() => { const { viewer } = window.__cad; const r = viewer.dom.getBoundingClientRect(); const s = viewer.worldToScreen(-2.5, 2, -2); return [r.left + s.x, r.top + s.y]; });
  await drag(onWall, [onWall[0] + 80, onWall[1] + 30]);
  same("3D View: pressing on an object selects it...", (await state()).selected, "wall-1");
  same("...and does not orbit, even when dragged", await camera(), before3d);
  await orbit([300, 700], [380, 720]);
  check("3D View: middle-drag orbits with the selector too...", JSON.stringify(await camera()) !== JSON.stringify(before3d));
  same("...and keeps the selection", (await state()).selected, "wall-1");
  await page.keyboard.press("r"); await sleep(300);
  await drag([300, 700], [380, 720]);
  same("left-drag on empty space no longer orbits...", await camera(), before3d);
  same("...it is a click on empty space, which clears the selection", (await state()).selected, null);
  const hoverParts = () => page.evaluate(() => window.__cad.viewer.overlay.getObjectByName("HoverHighlight").children.length);
  await page.mouse.move(onWall[0] + 1, onWall[1], { steps: 2 });
  const hoverLook = await page.evaluate(() => { const g = window.__cad.viewer.overlay.getObjectByName("HoverHighlight"), sel = window.__cad.viewer.overlay.getObjectByName("SelectionHighlight"); const m = g.children.find((c) => c.isMesh)?.material; return m ? [m.color.getHexString(), m.opacity < 0.3, sel.children.length] : null; });
  same("hovering an object with the Selector tints it faintly in the selection color", hoverLook, ["ff9800", true, 0]);
  await page.mouse.move(300, 700, { steps: 2 });
  same("...and the tint goes when the pointer leaves it", await hoverParts(), 0);
  await page.mouse.click(...onWall);
  check("on a selected wall the hover tint moves to the part a click would pick (a face), no longer the whole wall", await page.evaluate(() => { const h = window.__cad.viewer.overlay.getObjectByName("HoverHighlight"); return h.children.length <= 2; }));
  // (the values sit in fields, which innerText leaves out)
  const paneText = (sel = "#pane-properties") => page.$eval(sel, (el) => el.innerText + " " + [...el.querySelectorAll("input")].map((i) => i.value || i.placeholder).join(" "));
  let props = await paneText();
  check("Property Inspector: name, location, position, joints, dimensions", ["wall 1", "location", "story 1", "position", "joints", "length", "4 m", "height", "2.4 m", "thickness", "114 mm"].every((t) => props.toLowerCase().includes(t)), props);
  same("sections: Location (always open), then Position & Dimensions, Wall Type & Assembly, Framing, Faces", await page.$$eval("#pane-properties .pane-body > [data-group]", (els) => els.map((e) => e.dataset.group)), ["location", "placement", "assembly", "framing", "faces", "boundaries", "openings", "trim", "connections", "fixtures"]);
  same("the section is called Position & Dimensions", await page.$eval('#pane-properties [data-group="placement"] .fold-title', (el) => el.textContent), "Position & Dimensions");
  same("only Position & Dimensions starts open", await page.$$eval("#pane-properties .fold-head", (els) => els.map((e) => e.getAttribute("aria-expanded"))), ["true", "false", "false", "false", "false", "false", "false", "false", "false"]);
  check("Properties and Attached are no longer shown", !/Hot \/ cold|Attached to this wall/.test(props), props);
  same("Position & Dimensions holds Position, Joints, Placement and Dimensions", await page.$$eval('#pane-properties [data-group="placement"] .subsection', (els) => els.map((e) => e.dataset.group)), ["position", "joints", "wall-placement", "dimensions"]);
  check("Location has no fold; the other sections do", (await page.$('#pane-properties [data-group="location"] .fold-head')) === null && (await page.$$eval("#pane-properties .fold-head", (els) => els.length)) === 9);
  const pd = await page.evaluate(() => {
    const sub = (g) => document.querySelector(`#pane-properties [data-group="${g}"]`);
    const box = sub("position").querySelector(".sub-box"), line = sub("position").querySelector(".sub-line");
    const pane = document.querySelector("#pane-properties .pane-body").getBoundingClientRect();
    const inputs = [...sub("placement").querySelectorAll("input.field")];
    return {
      labels: [...sub("position").querySelectorAll("dt")].map((d) => d.textContent),
      colon: getComputedStyle(sub("position").querySelector("dt"), "::after").content,
      shaded: getComputedStyle(box).backgroundColor, outline: getComputedStyle(box).borderTopStyle,
      lineToEdge: Math.abs(line.getBoundingClientRect().right - box.getBoundingClientRect().right) < 1.5 && line.getBoundingClientRect().width > 40,
      inputs: inputs.length, right: inputs.every((i) => getComputedStyle(i).textAlign === "right"),
      yFixed: inputs.filter((i) => i.disabled).map((i) => i.getAttribute("aria-label")),
      inPane: box.getBoundingClientRect().right <= pane.right + 0.5,
    };
  });
  same("Position reads X, Y over Z, Rotation, as 'Label: value'", [pd.labels, pd.colon], [["X", "Y", "Z", "Rotation"], '":"']);
  check("each sub-section is a white box without an outline, under a title whose line runs to the box's edge", pd.shaded === "rgb(255, 255, 255)" && pd.outline === "none" && pd.lineToEdge && pd.inPane, JSON.stringify(pd));
  {
    // The header's stretch is the same folded or open; an open section's contents sit in a box of the dividing lines' color.
    const shape = () => page.evaluate(() => {
      const pane = document.querySelector("#pane-properties .pane-body").getBoundingClientRect();
      return [...document.querySelectorAll("#pane-properties .pane-body > .fold")].map((f) => {
        const row = f.querySelector(".fold-row").getBoundingClientRect(), body = f.querySelector(".fold-body"), sub = body?.querySelector(".sub-head, .sub-box");
        const b = body?.getBoundingClientRect(), inner = body?.querySelector(".sub-box")?.getBoundingClientRect();
        return { name: f.dataset.group, top: row.top - f.getBoundingClientRect().top, rowH: row.height, children: f.querySelector(".fold-row").children.length,
          gap: sub ? sub.getBoundingClientRect().top - row.bottom : null, bg: body ? getComputedStyle(body).backgroundColor : null, line: getComputedStyle(f).borderTopColor,
          full: b ? Math.abs(b.left - (pane.left + 12)) < 1 && b.width > 200 : null, pad: inner ? [inner.left - b.left, b.right - inner.right] : null, nextTop: b ? b.bottom : row.bottom };
      });
    });
    const open = await shape();
    await page.evaluate(() => document.querySelector('#pane-properties [data-group="placement"] .fold-head').click());
    const folded = await shape();
    await page.evaluate(() => document.querySelector('#pane-properties [data-group="placement"] .fold-head').click());
    const po = open.find((x) => x.name === "placement"), pf = folded.find((x) => x.name === "placement");
    check("a section's header stretch is the same folded or open, with nothing else in it", po.rowH === pf.rowH && po.top === pf.top && po.children === 1 && pf.gap === null, JSON.stringify([po, pf]));
    check("revealed contents start below where the dividing line was, about 5 px further down", po.gap >= 5 && po.gap <= 8, JSON.stringify(po));
    check("...inside a box of the dividing lines' color that runs from line to line, with space left and right of the white group boxes", po.bg === po.line && po.bg === "rgb(230, 233, 237)" && po.full && po.pad[0] >= 6 && Math.abs(po.pad[0] - po.pad[1]) < 1, JSON.stringify(po));
    check("Location is boxed the same way", open[0].name === "location" && open[0].bg === po.bg && open[0].rowH === po.rowH, JSON.stringify(open[0]));
    const fonts = await page.evaluate(() => { const px = (sel) => [...new Set([...document.querySelectorAll(sel)].map((el) => parseFloat(getComputedStyle(el).fontSize)))];
      return { head: px("#inspector .fold-head, #inspector .fold-title-fixed"), sub: px("#inspector .sub-head"), body: px("#inspector dl.fields dt, #inspector dl.fields input, #inspector dl.fields .dropdown-button, #inspector .joint-name, #inspector .trail .link") }; });
    check("type sizes: headers largest, then sub-headers, then labels and values (one size each, in both panes)", fonts.head.length === 1 && fonts.sub.length === 1 && fonts.body.length === 1 && fonts.head[0] > fonts.sub[0] && fonts.sub[0] > fonts.body[0], JSON.stringify(fonts));
    const storyBoxes = await page.evaluate(() => { const box = document.querySelector("#pane-story .fold-body"); return { bg: box && getComputedStyle(box).backgroundColor, subs: [...document.querySelectorAll("#pane-story .subsection")].map((s) => [s.dataset.group, getComputedStyle(s.querySelector(".sub-box")).backgroundColor]) }; });
    same("the Active Story pane uses the same group boxes", storyBoxes, { bg: "rgb(230, 233, 237)", subs: [["details", "rgb(255, 255, 255)"], ["visibility", "rgb(255, 255, 255)"]] });
  }
  check("every position, joint and dimension value is a right-aligned field; only Y and the derived Thickness cannot be typed", pd.inputs === 12 && pd.right && JSON.stringify(pd.yFixed) === '["Position Y","Thickness"]', JSON.stringify(pd));

  {
  console.log("\n# Typing into Position & Dimensions");
  var typeInto = async (label, value) => { await page.click(`#pane-properties input[aria-label="${label}"]`, { clickCount: 3 }); await page.keyboard.type(value); await page.keyboard.press("Enter"); await sleep(50); };
  const w1 = async () => (await state()).walls.find((w) => w.id === "wall-1");
  const wlen = (w) => Math.hypot(w.end.x - w.start.x, w.end.z - w.start.z);
  const startW1 = await w1();
  await typeInto("Length", "5");
  let w = await w1();
  check("Length: the end slides along the wall, the start stays", near(wlen(w), 5) && JSON.stringify(w.start) === JSON.stringify(startW1.start), JSON.stringify(w));
  same("...and the field shows the new length", await page.$eval('#pane-properties input[aria-label="Length"]', (el) => el.value), "5 m");
  await ctrl("z");
  same("(undo puts it back)", ends(await w1()), ends(startW1));
  const cx = (startW1.start.x + startW1.end.x) / 2, cz = (startW1.start.z + startW1.end.z) / 2;
  await typeInto("Position X", String(cx + 10));
  w = await w1();
  check("Position X moves the whole wall by its center, keeping its size", near((w.start.x + w.end.x) / 2, cx + 10) && near(wlen(w), wlen(startW1)) && near(w.start.z, startW1.start.z), JSON.stringify(w));
  await ctrl("z");
  await typeInto("Rotation", "90");
  w = await w1();
  check("Rotation turns the wall about its center (90 runs north)", near((w.start.x + w.end.x) / 2, cx) && near((w.start.z + w.end.z) / 2, cz) && near(w.start.x, w.end.x) && w.end.z < w.start.z && near(wlen(w), wlen(startW1)), JSON.stringify(w));
  await ctrl("z");
  await typeInto("End Z", String(startW1.end.z - 1));
  w = await w1();
  check("a joint's Z pivots the wall about its other end, keeping its length", near(w.end.z, startW1.end.z - 1) && JSON.stringify(w.start) === JSON.stringify(startW1.start) && near(wlen(w), wlen(startW1), 1e-5), JSON.stringify(w));
  await ctrl("z");
  await typeInto("End Z", "400");
  w = await w1();
  check("...and a ridiculous value moves the whole wall instead of stretching it", near(w.end.z, 400) && near(wlen(w), wlen(startW1), 1e-5), JSON.stringify(w));
  await ctrl("z");
  await typeInto("Height", "abc");
  check("a value that cannot be read is refused with a message", near((await w1()).height, startW1.height) && (await text("#toast")).includes("Height"), await text("#toast"));
  await typeInto("Base Offset", "0.5");
  check("Base Offset lifts the wall's bottom above the story's floor", near((await w1()).baseOffset, 0.5) && await page.evaluate(() => { const o = window.__cad.built.objects.get("wall-1"); o.geometry.computeBoundingBox(); return Math.abs(o.position.y + o.geometry.boundingBox.min.y - 0.5) < 1e-6; }));
  await ctrl("z");
  await typeInto("Height", "3");
  same("Height is set as typed", (await w1()).height, 3);
  same("the rotation field shows degrees inside its box", await page.$eval('#pane-properties input[aria-label="Rotation"]', (el) => el.value.endsWith("\u00b0")), true);
  await typeInto("Position X", "99999999");
  check("a coordinate far off the site is refused", near((await w1()).start.x, startW1.start.x) && (await text("#toast")).includes("coordinate"), await text("#toast"));
  await page.click('#pane-properties input[aria-label="Position X"]', { clickCount: 3 });
  await page.keyboard.type(String(cx + 1)); await page.keyboard.press("Tab");
  same("Tab applies the value and goes on to the next field", [near(((await w1()).start.x + (await w1()).end.x) / 2, cx + 1), await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))], [true, "Position Z"]);
  await page.keyboard.press("Escape");
  await ctrl("z");
  await ctrl("z");
  same("(all undone)", [ends(await w1()), (await w1()).height], [ends(startW1), startW1.height]);
  }
  let storyPane = await text("#pane-story");
  check("the selector no longer fills the Active Story pane", !/Hot|Wet|Doors|Wall 1/.test(storyPane), storyPane);

  console.log("\n# Object name");
  const nameStyle = await page.$eval(".object-name-text", (el) => { const box = el.closest(".object-box"); return { size: parseFloat(getComputedStyle(el).fontSize), body: parseFloat(getComputedStyle(document.querySelector("dl.fields dd")).fontSize), underline: getComputedStyle(el).borderBottomStyle, boxBorder: box && getComputedStyle(box).borderTopStyle, tagInside: !!box?.querySelector(".kind-tag") }; });
  check("the name is larger, with no underline, in an outlined box that also holds the kind tag", nameStyle.size > nameStyle.body && nameStyle.underline === "none" && nameStyle.boxBorder === "solid" && nameStyle.tagInside && (await shown(".object-name-edit")), JSON.stringify(nameStyle));
  await page.click(".object-name-text");
  check("a single click does not start editing", (await page.$(".object-name-input")) === null);
  await page.click(".object-name-text", { clickCount: 2 });
  check("double-click turns the name into a text box", (await page.$(".object-name-input")) !== null);
  await page.keyboard.type("North wall 2"); await page.keyboard.press("Enter");
  s = await state();
  same("Enter saves the new name; the id is unchanged", [s.walls[0].id, s.walls[0].name, await text(".object-name-text")], ["wall-1", "North wall 2", "North wall 2"]);
  same("typing digits in the name did not switch views or tools", [s.view, s.tool], ["3d", "select"]);
  await page.click(".object-name-text", { clickCount: 2 });
  await page.keyboard.type("zzz"); await page.keyboard.press("Escape");
  same("Esc cancels a rename", (await state()).walls[0].name, "North wall 2");

  console.log("\n# A component of a wall");
  const winId = await page.evaluate(async () => {
    const { editor } = window.__cad;
    const { newOpening, setOpeningType } = await import("/src/document/openings.ts");
    const o = newOpening(editor.doc, "wall-1", { distanceAlongWall: 2, width: 1, height: 1, sillHeight: 0.9 });
    setOpeningType(editor.doc, o, "window");
    editor.documentChanged();
    editor.select(o.id);
    return o.id;
  });
  same("selecting a window selects its wall and focuses the window", await page.evaluate(() => [window.__cad.editor.selectedIds, window.__cad.editor.selectedComponent]), [["wall-1"], winId]);
  same("the inspector shows the window on its own: its name, Location 'wall -> story', and a Details section", [await text(".object-name-text"), await page.$$eval("#pane-properties .pane-body > [data-group]", (els) => els.map((x) => x.dataset.group)), (await text('#pane-properties [data-group="location"] .trail')).replace(/\s+/g, " "), await page.$eval(`#pane-properties [data-group="details"] .item[data-item="${winId}"]`, (el) => el.classList.contains("open"))], ["Window 1", ["location", "details"], "North wall 2 \u2192 Story 1", true]);
  check("the window is drawn, and cut out of the wall", await page.evaluate((id) => { const { built } = window.__cad; const o = built.objects.get(id); let glass = false; o?.traverse((m) => { if (m.name.startsWith("glass")) glass = true; }); return !!o && glass; }, winId));
  await page.keyboard.press("Escape");
  same("Esc steps back to the wall alone, and the folds return", [await page.evaluate(() => window.__cad.editor.selectedComponent), (await state()).selected, await page.$$eval("#pane-properties .fold-head", (els) => els.filter((h) => h.getAttribute("aria-expanded") === "true").map((h) => h.closest(".fold").dataset.group))], [null, "wall-1", ["placement"]]);
  await ctrl("z");
  check("(window removed again)", await page.evaluate(() => !window.__cad.editor.doc.elements.some((x) => x.kind === "opening")));

  console.log("\n# Active Story pane");
  storyPane = await paneText("#pane-story");
  check("shows the story drop-down, Details and Visibility", ["Story 1", "STORY 1", "Details", "Base Elevation", "0 m", "New Wall Height", "Visibility", "Show", "Active Story Only"].every((t) => storyPane.includes(t)) && !storyPane.includes("Name"), storyPane);
  const storyLook = await page.evaluate(() => {
    const pick = document.querySelector(".story-pick"), up = document.querySelector("#story-up"), down = document.querySelector("#story-down"), box = document.querySelector("#pane-story .fold-body").getBoundingClientRect();
    const add = document.querySelector("#story-add-top").getBoundingClientRect(), u = up.getBoundingClientRect(), d = down.getBoundingClientRect(), dd = document.querySelector("#story-picker").getBoundingClientRect();
    const title = document.querySelector("#pane-story .story-title"), head = document.querySelector("#pane-properties .fold-head, #pane-properties .fold-title-fixed");
    const sec = document.querySelector('#pane-story [data-group="story"]');
    return { stacked: u.bottom <= d.top + 0.5 && Math.abs(u.left - d.left) < 0.5, rightOfPicker: u.left >= dd.right, sameWidth: Math.abs(u.width - add.width) < 0.5, lower: u.height < add.height, flush: Math.abs(u.right - box.right) < 1,
      blue: getComputedStyle(up).backgroundColor, arrow: getComputedStyle(up).color, disabled: [up.disabled, down.disabled], inPick: !!pick,
      titleFont: getComputedStyle(title).fontSize + getComputedStyle(title).textTransform + getComputedStyle(title).fontWeight, headFont: head ? getComputedStyle(head).fontSize + getComputedStyle(head).textTransform + getComputedStyle(head).fontWeight : null,
      pencil: !!title.querySelector(".story-rename svg"), line: getComputedStyle(sec).borderTopStyle, actionsAbove: document.querySelector(".story-actions").getBoundingClientRect().bottom <= sec.getBoundingClientRect().top };
  });
  check("two step buttons sit stacked to the right of the drop-down: as wide as the other buttons, lower, white with gray chevrons, flush with the box below", storyLook.stacked && storyLook.rightOfPicker && storyLook.sameWidth && storyLook.lower && storyLook.flush && storyLook.blue === "rgb(255, 255, 255)" && storyLook.arrow !== "rgb(255, 255, 255)", JSON.stringify(storyLook));
  same("with one story, neither step button can be pressed", storyLook.disabled, [true, true]);
  check("a dividing line, then the story's name as a header like the Properties headers, with a pencil", storyLook.line === "solid" && storyLook.actionsAbove && storyLook.pencil && storyLook.titleFont.startsWith("12px") && storyLook.titleFont.includes("uppercase"), JSON.stringify(storyLook));
  same("the story drop-down shows the name and a down arrow (a tailless chevron), no elevation", [(await text("#story-picker .dropdown-button")).replace(/\s+/g, " ").trim(), await page.$eval("#story-picker .dropdown-arrow svg path", (p) => p.getAttribute("d"))], ["Story 1", "M2.5 4.5L6 8l3.5-3.5"]);
  const mini = await page.evaluate(() => ["#story-add-top", "#story-add-bottom", "#story-delete"].map((sel) => { const el = document.querySelector(sel), r = el.getBoundingClientRect(), cs = getComputedStyle(el), pane = document.querySelector("#pane-story .pane-body").getBoundingClientRect(); return { w: r.width, right: pane.right - r.right, bg: cs.backgroundColor, border: cs.borderColor, color: cs.color, disabled: el.disabled, below: r.top >= document.querySelector("#story-picker").getBoundingClientRect().bottom }; }));
  check("add top / add bottom (green boxes) and delete (red outline): small, on the left, under the drop-down", mini.every((m) => m.w <= 30 && m.right > 150 && m.below) && mini[0].bg === "rgb(46, 157, 58)" && mini[1].bg === "rgb(46, 157, 58)" && mini[2].border === "rgb(198, 40, 40)" && mini[2].color === "rgb(198, 40, 40)", JSON.stringify(mini));
  same("their labels", await page.$$eval(".story-actions button", (els) => els.map((e) => e.getAttribute("aria-label"))), ["Add Top Story", "Add Bottom Story", "Delete the active story"]);
  check("the only story cannot be deleted", mini[2].disabled);
  check("Base Elevation is read-only, New Wall Height is a field; the name is no longer in Details", await page.evaluate(() => { const dds = [...document.querySelectorAll('#pane-story [data-group="details"] dd')]; return dds.length === 2 && dds[0].querySelector("input").disabled && !dds[1].querySelector("input").disabled; }));
  await page.click("#story-add-top");
  s = await state();
  same("Add Top Story adds a story on top and switches to it", [s.stories.length, s.story, s.stories[1].name, s.stories[1].baseElevation], [2, "story-2", "Story 2", 2.4]);
  check("the pane now shows Story 2 and where it starts", (await text("#story-picker .dropdown-button")).includes("Story 2") && (await page.$eval('#pane-story input[aria-label="Base Elevation"]', (el) => el.value)) === "2.4 m");
  check("the drawing plane moved up to Story 2", await page.evaluate(() => window.__cad.viewer.elevation === 2.4));
  await page.click("#story-down");
  same("the down button steps to the story below...", [(await state()).story, await page.$eval("#story-down", (b) => b.disabled), await page.$eval("#story-up", (b) => b.disabled)], ["story-1", true, false]);
  await page.click("#story-up");
  same("...and the up button back to the one above", (await state()).story, "story-2");
  const faded = () => page.evaluate(() => Object.fromEntries([...window.__cad.built.storyGroups].map(([id, g]) => [id, !!g.userData.faded])));
  same("Active Story Only: the other story is faded", await faded(), { "story-1": true, "story-2": false });
  check("a faded story is drawn with very low opacity", await page.evaluate(() => { const ms = [].concat(window.__cad.built.objects.get("wall-1").material); return ms.every((m) => m.transparent && m.opacity <= 0.15); }));
  await tool("wall");
  await click(-3, -2); await click(1, -2); await click(1, 1.5); await page.keyboard.press("Escape");
  s = await state();
  same("walls drawn now belong to Story 2", s.walls.slice(-2).map((w) => w.storyId), ["story-2", "story-2"]);
  same("...and stand on Story 2's base elevation", await page.evaluate((id) => { const o = window.__cad.built.objects.get(id); return +o.getWorldPosition(o.position.clone()).y.toFixed(4); }, s.walls.at(-1).id), 3.6);
  await tool("select");
  const lower = await page.evaluate(() => { const { viewer } = window.__cad; const r = viewer.dom.getBoundingClientRect(); const p = viewer.worldToScreen(-3, 0.6, -0.5); return [r.left + p.x, r.top + p.y]; });
  await page.mouse.click(...lower);
  same("a faded story cannot be clicked", (await state()).selected, null);
  await tool("wall");
  await page.click('#pane-story [data-group="visibility"] .dropdown-button');
  await click(-2, 3);
  check("a click that closes a drop-down does not also draw", !(await shown('#pane-story [data-group="visibility"] .dropdown-list')) && !(await shown(".snap-marker.start")));
  await tool("select");
  await pick('#pane-story [data-group="visibility"]', "Active Story + Floor Below");
  same("Active Story + Floor Below: both in full", await faded(), { "story-1": false, "story-2": false });
  await page.click("#story-add-top");
  same("...with three stories, the lowest is faded from Story 3", await faded(), { "story-1": true, "story-2": false, "story-3": false });
  await pick('#pane-story [data-group="visibility"]', "All Stories");
  same("All Stories: nothing faded", await faded(), { "story-1": false, "story-2": false, "story-3": false });
  await page.screenshot({ path: join(out, "2-three-stories.png") });
  await pick('#pane-story [data-group="visibility"]', "Active Story Only");
  await view(1);
  same("Free View always shows the whole building", await faded(), { "story-1": false, "story-2": false, "story-3": false });
  await view(2);

  console.log("\n# Story details");
  await pick("#story-picker", "Story 1");
  same("the drop-down switches the active story", (await state()).story, "story-1");
  await setField("New Wall Height", "3");
  s = await state();
  same("New Wall Height 3: every wall on Story 1 is now 3 m", [...new Set(s.walls.filter((w) => w.storyId === "story-1").map((w) => w.height))], [3]);
  same("...walls on Story 2 keep their height", [...new Set(s.walls.filter((w) => w.storyId === "story-2").map((w) => w.height))], [2.4]);
  same("...and the stories above move up", s.stories.map((x) => x.baseElevation), [0, 3, 5.4]);
  same("...taking their walls along (story-relative)", await page.evaluate((id) => { const o = window.__cad.built.objects.get(id); return +o.getWorldPosition(o.position.clone()).y.toFixed(4); }, s.walls.at(-1).id), 3 + 1.2);
  await setField("New Wall Height", "abc");
  check("a bad height is refused with a message", (await state()).stories[0].defaultWallHeight === 3 && (await text("#toast")).includes("New Wall Height"));
  // A click on a pane button while a field still holds uncommitted text: both must take effect.
  await page.click("#pane-story .story-rename");
  check("the pencil turns the story's title into a field", await page.evaluate(() => document.activeElement?.getAttribute("aria-label") === "Story name"));
  await page.keyboard.type("Ground");
  await page.click("#inspector-swap"); await sleep(100);
  check("clicking a button while a field is being edited commits the field and still presses the button", (await state()).stories[0].name === "Ground" && (await shown(".tabs")));
  await page.click("#inspector-swap");
  await page.click("#pane-story .story-title-text", { clickCount: 2 });
  await page.keyboard.type("Ground floor"); await page.keyboard.press("Enter");
  same("the story can be renamed", [(await state()).stories[0].name, (await text("#story-picker .dropdown-button")).includes("Ground floor")], ["Ground floor", true]);
  await menu("#opt-units"); await page.click('[data-units="imperial"]'); await page.keyboard.press("Escape");
  await setField("New Wall Height", "8ft");
  same("heights can be typed in feet", (await state()).stories.map((x) => x.baseElevation), [0, 2.4384, 4.8384]);
  check("...and are shown in feet and inches", (await page.$eval('#pane-story input[aria-label="Base Elevation"]', (el) => el.value)) === "0' 0\"" && await page.$eval('input[aria-label="New Wall Height"]', (el) => el.value === "8' 0\""));
  await menu("#opt-units"); await page.click('[data-units="metric"]'); await page.keyboard.press("Escape");

  console.log("\n# Deleting a story");
  await pick("#story-picker", "Story 2");
  await page.click("#story-delete");
  check("a warning pane appears first, saying what will be lost", (await modalShown()) && (await text(".modal-title")) === "Delete Story 2?" && (await text(".modal-message")).includes("2 walls"), await text(".modal-message"));
  await page.keyboard.press("Delete"); await view(1); await page.keyboard.press("2");
  check("keys do nothing behind the warning pane", (await state()).view === "3d" && (await state()).tool === "select" && (await state()).stories.length === 3);
  await page.click(".modal-cancel");
  same("Cancel keeps the story", [(await state()).stories.length, await modalShown()], [3, false]);
  await page.click("#story-delete");
  check("the warning pane takes the keyboard: Cancel is focused", await page.evaluate(() => document.activeElement?.classList.contains("modal-cancel")));
  await page.click(".modal-confirm");
  s = await state();
  same("Delete removes the story and its walls; the story above closes the gap", [s.stories.map((x) => [x.id, x.level, x.name, x.baseElevation]), s.walls.length], [[["story-1", 1, "Ground floor", 0], ["story-3", 2, "Story 2", 2.4384]], 6]);
  same("editing carries on in the story beneath", s.story, "story-1");
  await ctrl("z");
  s = await state();
  same("Ctrl+Z brings the story and its walls back", [s.stories.length, s.walls.length, s.story], [3, 8, "story-2"]);
  await ctrl("y");
  same("Ctrl+Y deletes it again", [(await state()).stories.length, (await state()).walls.length], [2, 6]);
  await ctrl("z");
  await pick("#story-picker", "Ground floor");
  await page.evaluate(() => window.__cad.editor.select("wall-7"));
  await page.click('#pane-properties [data-group="location"] .link.story');
  same("clicking the story in Location changes the active story, not the selection", [(await state()).story, (await state()).selected], ["story-2", "wall-7"]);
  await pick("#story-picker", "Ground floor");
  await page.click("#story-add-bottom");
  s = await state();
  const added = s.stories.find((x) => x.level === 0);
  same("Add Bottom Story adds Story 0 under the ground floor, below ground, and switches to it", [added?.name, added?.baseElevation, s.story === added?.id, await page.evaluate(() => window.__cad.viewer.elevation)], ["Story 0", -2.4384, true, -2.4384]);
  same("...the stories above stay where they were", s.stories.filter((x) => x.level >= 1).map((x) => x.baseElevation), [0, 2.4384, 4.8384]);
  await ctrl("z");
  same("(undone)", [(await state()).stories.length, (await state()).story], [3, "story-1"]);

  console.log("\n# Move Tool");
  await view(3);
  await page.keyboard.press("2");
  same("key 2 picks the Move Tool", (await state()).tool, "move");
  await click(-1, -2);
  same("clicking the middle of a wall targets the whole wall", [(await state()).selected, (await state()).joint], ["wall-1", null]);
  same("handles mark the wall's two joints", await page.$$eval(".joint-handle:not(.hover)", (els) => els.map((e) => [e.dataset.joint, e.classList.contains("targeted")])), [["start", false], ["end", false]]);
  await page.keyboard.press("ArrowUp");
  s = await state();
  same("Floorplan View faces north: Arrow Up moves the whole wall north by one grid step", ends(s.walls[0]), [-3, -2.1, 1, -2.1]);
  await page.keyboard.press("ArrowRight"); await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowLeft");
  same("right, down, left bring it back (east, south, west)", ends((await state()).walls[0]), [-3, -2, 1, -2]);
  await page.keyboard.down("Shift"); await page.keyboard.press("ArrowUp"); await page.keyboard.up("Shift");
  same("Shift + arrow is a fine step", ends((await state()).walls[0]), [-3, -2.01, 1, -2.01]);
  await ctrl("z");
  same("Ctrl+Z undoes one move", ends((await state()).walls[0]), [-3, -2, 1, -2]);
  await click(0.98, -2.02);
  same("clicking the very end of a wall targets that joint", [(await state()).selected, (await state()).joint], ["wall-1", "end"]);
  await click(0.98, -2.02);
  same("clicking the same corner again steps to the other wall's joint there", [(await state()).selected, (await state()).joint], ["wall-2", "start"]);
  await click(0.98, -2.02);
  check("the targeted joint's handle is filled, and the inspector marks it", await page.$eval('.joint-handle[data-joint="end"]', (el) => el.classList.contains("targeted")) && await page.$eval("#pane-properties .joint-row.targeted .joint-name", (el) => el.textContent === "End"));
  const len = (w) => Math.hypot(w.end.x - w.start.x, w.end.z - w.start.z);
  await page.keyboard.press("ArrowRight");
  same("a joint pushed away along the wall moves the whole wall (no lengthening)", ends((await state()).walls[0]), [-2.9, -2, 1.1, -2]);
  await page.keyboard.press("ArrowLeft");
  same("...and pushed back toward it, too (no shortening)", ends((await state()).walls[0]), [-3, -2, 1, -2]);
  await page.keyboard.press("ArrowDown");
  s = await state();
  check("a joint moved sideways goes exactly one step that way and the wall pivots, keeping its length", s.walls[0].end.z === -1.9 && near(len(s.walls[0]), 4, 1e-5) && ends(s.walls[0]).slice(0, 2).join() === "-3,-2", JSON.stringify(s.walls[0]));
  same("the other wall at that corner stays where it was", ends((await state()).walls[1]), [1, -2, 1, 1.5]);
  await ctrl("z");
  await page.keyboard.down("Control"); await page.keyboard.press("ArrowRight"); await page.keyboard.up("Control");
  same("Ctrl + arrow away from the other end lengthens the wall at that joint", ends((await state()).walls[0]), [-3, -2, 1.1, -2]);
  await page.keyboard.down("Control"); await page.keyboard.press("ArrowLeft"); await page.keyboard.press("ArrowLeft"); await page.keyboard.up("Control");
  same("Ctrl + arrow toward it shortens the wall", ends((await state()).walls[0]), [-3, -2, 0.9, -2]);
  await page.keyboard.down("Control"); await page.keyboard.press("ArrowUp"); await page.keyboard.up("Control");
  check("Ctrl + an arrow across the wall changes nothing and says why", ends((await state()).walls[0]).join() === "-3,-2,0.9,-2" && (await text("#toast")).includes("points along the wall"));
  for (let i = 0; i < 3; i++) await ctrl("z");
  same("undo puts the length back", ends((await state()).walls[0]), [-3, -2, 1, -2]);
  same("the joint is still the target after undoing", [(await state()).selected, (await state()).joint], ["wall-1", "end"]);
  await ctrl("y");
  same("Ctrl+Y redoes one step", ends((await state()).walls[0]), [-3, -2, 1.1, -2]);
  await ctrl("z");

  // Shift + click: several objects, moved as one.
  await click(-1, -2);
  await page.keyboard.down("Shift"); await click(1, 0); await page.keyboard.up("Shift");
  same("Shift + click adds a second wall to the selection", await page.evaluate(() => window.__cad.editor.selectedIds), ["wall-1", "wall-2"]);
  same("with two selected, no joint handles are shown", await page.$$eval(".joint-handle:not(.hover)", (els) => els.length), 0);
  check("both are highlighted", await page.evaluate(() => window.__cad.viewer.overlay.getObjectByName("SelectionHighlight").children.length === 4));
  same("the inspector shows only what they share: no names, no position or joints", await page.$$eval("#pane-properties .pane-body > [data-group], #pane-properties [data-group='placement'] .subsection", (els) => els.map((e) => e.dataset.group)), ["location", "placement", "wall-placement", "dimensions", "assembly", "framing", "faces", "boundaries", "connections"]);
  await openAll();
  props = await text("#pane-properties");
  const dims = await page.$$eval('#pane-properties [data-group="dimensions"] input', (els) => els.map((i) => [i.getAttribute("aria-label"), i.value || "(" + i.placeholder + ")"]));
  check("...their kind tag instead of names, 'Total Selected', and Mixed where they differ", props.includes("Wall \u00d7 2") && props.includes("Total Selected: 2") && !props.includes("North wall 2") && JSON.stringify(dims) === JSON.stringify([["Length", "(Mixed)"], ["Height", "2.4384 m"], ["Thickness", "114 mm"]]) && /Wall Type:?\s+Interior Partition/.test(props) && /Story 1|Ground floor/.test(props), props + JSON.stringify(dims));
  await typeInto("Height", "2.5");
  same("Dimensions can be typed for all of them at once", (await state()).walls.filter((x) => x.id === "wall-1" || x.id === "wall-2").map((x) => x.height), [2.5, 2.5]);
  await ctrl("z");
  await page.keyboard.press("ArrowLeft");
  s = await state();
  same("an arrow moves all selected objects together", [ends(s.walls[0]), ends(s.walls[1]), ends(s.walls[2])], [[-3.1, -2, 0.9, -2], [0.9, -2, 0.9, 1.5], [1, 1.5, -3, 1.5]]);
  await ctrl("z");
  await page.keyboard.down("Shift"); await click(1, 0); await page.keyboard.up("Shift");
  same("Shift + click on a selected wall takes it out again", await page.evaluate(() => window.__cad.editor.selectedIds), ["wall-1"]);
  await click(-1, 0.5);
  same("a click on empty space clears the whole selection", await page.evaluate(() => window.__cad.editor.selectedIds), []);

  // In 3D View the arrows follow the camera: Up is the way the viewer faces.
  await view(2);
  await page.mouse.click(...onWall);
  same("the Move Tool also picks in 3D View", (await state()).selected, "wall-1");
  const cam3 = await camera();
  await page.keyboard.press("ArrowUp");
  same("facing north (the starting camera), Up moves north", ends((await state()).walls[0]), [-3, -2.1, 1, -2.1]);
  same("...without moving the camera", await camera(), cam3);
  await ctrl("z");
  const face = (x, z) => page.evaluate((x, z) => { const v = window.__cad.viewer; v.freeControls.target.set(0, 1, 0); v.camera.position.set(x, 6, z); v.freeControls.update(); }, x, z);
  await face(-10, 0.5); await sleep(100);           // now looking east
  await page.keyboard.press("ArrowUp");
  same("facing east, Up moves the wall east, straight ahead", ends((await state()).walls[0]), [-2.9, -2, 1.1, -2]);
  await page.keyboard.press("ArrowLeft");
  same("...and Left moves it north, to the viewer's left", ends((await state()).walls[0]), [-2.9, -2.1, 1.1, -2.1]);
  await face(0.5, -10); await sleep(100);           // looking south
  await page.keyboard.press("ArrowUp"); await page.keyboard.press("ArrowRight");
  same("facing south: Up goes south, Right goes west", ends((await state()).walls[0]), [-3, -2, 1, -2]);
  await page.keyboard.press("r"); await sleep(300);
  for (let i = 0; i < 4; i++) await ctrl("z");
  await page.screenshot({ path: join(out, "3-move-3d.png") });

  console.log("\n# Delete");
  await tool("select");
  await page.evaluate(() => window.__cad.editor.select("wall-6"));
  await page.keyboard.press("Delete");
  s = await state();
  same("Delete removes the selected object", [s.walls.some((w) => w.id === "wall-6"), s.walls.length, s.selected], [false, 7, null]);
  await ctrl("z");
  await page.evaluate(() => { window.__cad.editor.select("wall-5"); window.__cad.editor.toggleSelected("wall-6"); });
  await page.keyboard.press("Delete");
  same("Delete removes every selected object", (await state()).walls.map((w) => w.id).filter((id) => id === "wall-5" || id === "wall-6"), []);
  await ctrl("z");
  await page.evaluate(() => window.__cad.editor.select("wall-6"));
  await page.keyboard.press("Delete");
  await page.keyboard.press("Delete");
  same("Delete with nothing selected does nothing", (await state()).walls.length, 7);
  await ctrl("z");
  same("Ctrl+Z brings it back", (await state()).walls.some((w) => w.id === "wall-6"), true);
  await page.keyboard.down("Control"); await page.keyboard.down("Shift"); await page.keyboard.press("z"); await page.keyboard.up("Shift"); await page.keyboard.up("Control");
  same("Ctrl+Shift+Z redoes as well", (await state()).walls.some((w) => w.id === "wall-6"), false);
  await ctrl("z");

  console.log("\n# Inspector layout");
  await page.click("#inspector-swap");
  check("swap button switches to tabs", (await shown("#pane-properties")) && !(await shown("#pane-story")) && (await shown(".tabs")));
  await page.click('[data-tab="story"]');
  check("the other tab shows the Active Story pane", !(await shown("#pane-properties")) && (await shown("#pane-story")));
  await page.click("#inspector-swap");
  check("swap again returns to the split", (await shown("#pane-properties")) && (await shown("#pane-story")) && !(await shown(".tabs")));

  console.log("\n# Save, load, export");
  const snapshot = () => page.evaluate(() => ({
    doc: window.__cad.editor.doc,
    meshes: [...window.__cad.built.objects].map(([id, o]) => [id, o.matrixWorld.toArray().map((n) => +n.toFixed(9)), o.geometry?.attributes.position.count ?? 0, o.parent.name]),
    fills: (() => { const list = []; window.__cad.viewer.model.traverse((o) => { if (o.userData.generated === "wallJoint") list.push([o.name, o.parent.name, [...o.geometry.getAttribute("position").array].map((n) => +n.toFixed(6))]); }); return list; })(),
  }));
  const before = await snapshot();
  const saved = await download("building.json", () => ctrl("s"));
  check("Ctrl+S saves building.json", saved !== null);
  const savedDoc = JSON.parse(readFileSync(saved, "utf8"));
  same("saved file is the Building Document", savedDoc, before.doc);
  const glbFile = await download("building.glb", async () => { await menu("#opt-export"); await sleep(400); await page.evaluate(() => document.querySelector("#export-pane .export-go").click()); });
  const glb = await readGlb(glbFile);
  same("export holds every wall and every corner fill, grouped by story", [new Set(glb.filter((m) => /^wall-\d+$/.test(m.node)).map((m) => m.node)).size, glb.filter((m) => m.node.startsWith("joint-")).length, [...new Set(glb.map((m) => m.parent))].sort()], [8, before.fills.length, ["Ground_floor", "Story_2"]]);
  // a wall with a different look on each side comes back as one mesh per look: take their union
  const w1 = glb.filter((m) => m.node === "wall-1").reduce((u, m) => ({ min: u.min.map((v, i) => Math.min(v, m.min[i])), max: u.max.map((v, i) => Math.max(v, m.max[i])) }), { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] });
  same("exported wall-1: drawn size and place (meters, Y up)", [w1.min, w1.max], [[-3, 0, -2.0571], [1, 2.4384, -1.9429]]);
  check("faded stories are exported solid", await page.evaluate(() => Object.values(Object.fromEntries([...window.__cad.built.storyGroups].map(([id, g]) => [id, g.userData.faded]))).some(Boolean)) && glb.every((m) => m.opacity === 1), JSON.stringify(glb.map((m) => m.opacity)));

  await page.close();
  page = await open();
  same("fresh page starts empty", (await state()).walls.length, 0);
  await loadFile(saved, true);
  const after = await snapshot();
  same("Ctrl+L opens the file explorer and loads the file: same Building Document", after.doc, before.doc);
  same("...same wall meshes", after.meshes, before.meshes);
  same("...same corner fills", after.fills, before.fills);
  check("a message confirms the load", (await text("#toast")).includes("Loaded building.json (8 walls)"), await text("#toast"));
  await ctrl("z");
  check("loading starts a fresh undo history", (await state()).walls.length === 8 && (await text("#toast")).includes("Nothing to undo"));

  await tool("wall"); await view(3);
  await click(4, 3); await click(6, 3); await page.keyboard.press("Escape");
  const bad = join(out, "bad.json");
  writeFileSync(bad, JSON.stringify({ ...savedDoc, elements: [{ ...savedDoc.elements[0], storyId: "story-9" }] }));
  await loadFile(bad);
  check("a broken file is refused with a reason, without a question", (await text("#toast")).includes("Could not load bad.json") && !(await modalShown()) && (await state()).walls.length === 9, await text("#toast"));
  await loadFile(saved);
  check("loading over unsaved changes asks first", (await modalShown()) && (await text(".modal-title")) === "Load building.json?");
  await page.click(".modal-cancel");
  same("Cancel keeps the current design", (await state()).walls.length, 9);
  await loadFile(saved);
  await page.click(".modal-confirm"); await sleep(200);
  same("Load anyway replaces it", (await state()).walls.length, 8);

  const old = join(out, "old-format.json");
  writeFileSync(old, JSON.stringify({ format: "cad-simplified/building-document", version: 1, units: "m",
    stories: [{ id: "story-1", level: 1, name: "Story 1", baseElevation: 0, defaultWallHeight: 2.4 }],
    materials: [{ id: "material-1", name: "Wall - plain", color: "#d9d4c7" }],
    elements: [{ id: "wall-1", kind: "wall", storyId: "story-1", start: { x: 0, z: 0 }, end: { x: 4, z: 0 }, height: 2.4, thickness: 0.15, materialId: "material-1", hot: false, wet: false }] }));
  await loadFile(old);
  await tool("select"); await click(2, 0);
  same("a file saved before names existed still loads; the wall shows a default name", [(await state()).selected, await text(".object-name-text")], ["wall-1", "Wall 1"]);

  await view(2); await sleep(200);
  await page.screenshot({ path: join(out, "4-loaded-old.png") });

  console.log("\n# Wall Tool: undo keeps the chain, snapping, anchors");
  await page.close();
  page = await open();
  await view(3); await page.keyboard.press("3");
  const walls = async () => (await state()).walls.map(ends);
  const startAt = async () => page.$eval(".snap-marker.start", (el) => el.hidden ? null : [parseFloat(el.style.left), parseFloat(el.style.top)]);
  const nearScreen = (a, b) => a && b && Math.hypot(a[0] - b[0], a[1] - b[1]) < 1.5;
  await click(0, 0); await click(3, 0); await click(3, 2);
  same("two walls in a chain", await walls(), [[0, 0, 3, 0], [3, 0, 3, 2]]);
  await ctrl("z");
  check("Ctrl+Z takes the last wall back but the chain goes on from the previous joint", (await walls()).length === 1 && nearScreen(await startAt(), await screenOf(3, 0)));
  await click(5, 0);
  same("the next click draws from that joint - no need to click it again", (await walls())[1], [3, 0, 5, 0]);
  await ctrl("z"); await ctrl("z");
  check("undoing the chain's first wall steps back to where the chain began", (await walls()).length === 0 && nearScreen(await startAt(), await screenOf(0, 0)));
  await ctrl("y");
  check("Ctrl+Y puts the wall back and the chain moves forward with it", (await walls()).length === 1 && nearScreen(await startAt(), await screenOf(3, 0)));
  await page.keyboard.press("Escape");

  await move(2.96, 1.97);
  check("near a grid-line crossing the cursor is pulled onto it", await page.$eval(".snap-marker:not(.start)", (el) => el.classList.contains("crossing") && !el.classList.contains("crossing-major")) && nearScreen(await dot(), await screenOf(3, 2)));
  check("...and the blue ring grows a little there", await page.$eval(".snap-marker:not(.start)", (el) => el.getBoundingClientRect().width > 13 && el.getBoundingClientRect().width < 17 && getComputedStyle(el).borderRadius === "50%"));
  // zoomed in (3x), a crossing of two major lines pulls from further away than an ordinary crossing
  await page.evaluate(() => { const v = window.__cad.viewer; v.planCamera.zoom = 3; v.planCamera.position.x = 4.5; v.planControls.target.x = 4.5; v.planCamera.updateProjectionMatrix(); v.planControls.update(); });
  await move(4.94, 0.04);
  check("a crossing of two major lines pulls from further away (zoomed in)", nearScreen(await dot(), await screenOf(5, 0)));
  await move(3.94, 1.04);
  check("...than an ordinary crossing at the same distance", !nearScreen(await dot(), await screenOf(4, 1)));
  await page.keyboard.press("r"); await sleep(200);
  await move(3.82, 1.12);
  check("away from crossings the ordinary 0.1 m grid applies", nearScreen(await dot(), await screenOf(3.8, 1.1)) && await page.$eval(".snap-marker:not(.start)", (el) => !el.classList.contains("crossing") && !el.classList.contains("crossing-major")));
  await page.keyboard.down("Control");
  await move(1.234, 0.567);
  check("holding Ctrl turns all snapping off", await page.$eval(".snap-marker:not(.start)", (el) => el.classList.contains("free")));
  await page.mouse.down(); await page.mouse.up();
  await move(2.345, 0.678); await page.mouse.down(); await page.mouse.up();
  await page.keyboard.up("Control");
  await page.keyboard.press("Escape");
  const free = (await state()).walls.at(-1);
  check("...so points land exactly where the cursor is (off the grid)", [free.start.x, free.start.z, free.end.x, free.end.z].every((v) => Math.abs(v * 10 - Math.round(v * 10)) > 0.001) && near(free.start.x, 1.234, 0.03) && near(free.end.z, 0.678, 0.03), JSON.stringify(free));

  await click(-2, -2); await move(-2.4, -2.9);
  await page.keyboard.type("2");
  const camBefore = await camera(), wallsBeforeRmb = (await state()).walls.length;
  await page.mouse.down({ button: "right" }); await page.mouse.move(700, 500, { steps: 4 }); await page.mouse.up({ button: "right" });
  same("with a length typed, RMB still only pans: no wall is placed and the length stays", [(await state()).walls.length, await text(".length-bar-text")], [wallsBeforeRmb, "2"]);
  check("...and the camera did pan", JSON.stringify(await camera()) !== JSON.stringify(camBefore));
  await page.keyboard.press("Backspace");
  await move(-4, -4); await page.keyboard.type("1.5");
  await page.mouse.down(); await page.mouse.up();
  const lmbWall = (await state()).walls.at(-1);
  same("a left click with a length typed places that length too, not the point under the cursor", +Math.hypot(lmbWall.end.x - lmbWall.start.x, lmbWall.end.z - lmbWall.start.z).toFixed(6), 1.5);
  await page.keyboard.press("Escape");

  await page.click('[data-tab="story"]');
  await page.click("#story-add-top");
  await page.click('[data-tab="properties"]');
  const storyOneEnds = (await state()).walls.filter((w) => w.storyId === "story-1").length * 2;
check("on the story above, the tops of the walls below are not marked all the time", storyOneEnds > 0 && (await page.$$eval(".anchor-marker", (els) => els.length)) === 0);
  await view(2); await sleep(200);
  const anchor = await page.evaluate(() => { const { viewer } = window.__cad; const r = viewer.dom.getBoundingClientRect(); const s = viewer.worldToScreen(3, 2.4, 0); return [r.left + s.x + 5, r.top + s.y + 4]; });
await page.mouse.move(...anchor, { steps: 3 });
  const cursorLook = () => page.$eval(".snap-marker:not(.start)", (el) => ["endpoint", "anchor", "crossing", "crossing-major", "free"].filter((c) => el.classList.contains(c)).join() + "|" + getComputedStyle(el).backgroundImage.slice(0, 14));
  same("hovering the top of a wall below shows the anchor box (green corners, sides cut away)", await cursorLook(), "anchor|url(\"data:imag");
  await page.mouse.down(); await page.mouse.up();
  await click(3, -3); await page.keyboard.press("Escape");
  same("a new wall can start exactly on the top of a wall below", ends((await state()).walls.at(-1)).slice(0, 2), [3, 0]);
  await page.mouse.move(anchor[0] + 1, anchor[1], { steps: 3 });
  same("once a wall of this story ends there, the wall end wins: a solid box", (await cursorLook()).split("|")[0], "endpoint");
  await ctrl("z"); await page.mouse.move(anchor[0], anchor[1], { steps: 2 });
  same("after undo it is an anchor again", (await cursorLook()).split("|")[0], "anchor");
  const storiesBefore = (await state()).stories.length;
  await page.mouse.down(); await page.mouse.up();
  await ctrl("z");
  same("Ctrl + Z right after clicking the start point takes back only that point (not the story)", [(await state()).stories.length, await shown(".snap-marker.start")], [storiesBefore, false]);

  console.log("\n# Compass and Help");
  check("a compass sits at the top of the viewport", await shown("#compass") && (await page.$$eval("#compass .compass-label.cardinal", (els) => els.length)) >= 4 && (await page.$$eval("#compass .compass-tick", (els) => els.length)) > 40);
  same("...with no backdrop, frame or shadow", await page.$eval("#compass", (el) => { const cs = getComputedStyle(el); return [cs.backgroundColor, cs.borderBottomStyle, cs.boxShadow]; }), ["rgba(0, 0, 0, 0)", "none", "none"]);
  const facing = () => page.$eval("#compass", (el) => el.getAttribute("aria-label"));
  check("in 3D View it shows the camera's heading", /Facing 3[0-4]\d\u00b0 (NW|N)/.test(await facing()), await facing());
  await view(3);
  same("in Floorplan View it faces north", await facing(), "Facing 0\u00b0 N");
  await view(2);
  await orbit([500, 400], [700, 400]);
  check("it turns with the camera", !/Facing 3[0-4]\d/.test(await facing()), await facing());
  await page.keyboard.press("r"); await sleep(300);
  await page.click("#menu-button"); await page.click("#opt-help");
  same("Help opens a small pane with Manual", [await shown("#help-pane"), await text("#opt-manual")], [true, "Manual"]);
  await page.click("#opt-manual");
  const manual = await page.$eval("#manual", (el) => el.textContent);
  check("Manual opens over a faded screen", (await shown("#manual")) && manual.trim().startsWith("Manual") && await page.$eval("#manual", (el) => getComputedStyle(el).backgroundColor !== "rgba(0, 0, 0, 0)"));
  check("it names the mouse buttons and covers every tool, the fine Ctrl + Shift sizing and the joint", ["LMB", "RMB", "MMB", "Selector Tool", "Move Tool", "Wall Tool", "A joint is an endpoint of a wall", "Ctrl + Shift + arrows", "Numpad 1", "Swap Orientation", "Position & Dimensions"].every((t) => manual.replace(/\s+/g, " ").includes(t)), manual.slice(0, 300));
  const manualShape = await page.evaluate(() => ({
    first: document.querySelector(".manual-body").firstElementChild.className,
    legend: document.querySelector(".manual-legend").innerText.replace(/\s+/g, " "),
    titles: [...document.querySelectorAll(".manual-section h3")].map((h) => h.textContent),
    lines: [...document.querySelectorAll(".manual-section")].slice(1).every((s) => getComputedStyle(s).borderTopStyle === "solid"),
    toolbarCenterd: getComputedStyle([...document.querySelectorAll(".manual-section")][1]).textAlign,
    boldInTables: [...document.querySelectorAll(".manual-section dt")].some((th) => Number(getComputedStyle(th).fontWeight) >= 600),
    rowLines: [...document.querySelectorAll(".manual-section dl")].every((dl) => [...dl.querySelectorAll("dt")].slice(1).every((dt) => getComputedStyle(dt).borderTopStyle === "solid" && getComputedStyle(dt.nextElementSibling).borderTopStyle === "solid")),
    wallSection: [...document.querySelectorAll(".manual-section")].find((s) => s.querySelector("h3").textContent.startsWith("Wall Tool")).textContent,
    lmbOncePerSection: [...document.querySelectorAll(".manual-section")].every((s) => [...s.querySelectorAll("kbd")].filter((k) => k.textContent === "LMB" && !k.nextSibling?.textContent?.includes("+") && !k.previousSibling?.textContent?.includes("+")).length <= 1),
  }));
  same("the manual starts with the LMB / MMB / RMB legend, then its sections", [manualShape.first, manualShape.legend, manualShape.titles], ["manual-legend", "LMB left mouse button · MMB middle mouse button (the wheel, pressed) · RMB right mouse button", ["Camera and Views", "Toolbar", "Selector Tool - key 1", "Move Tool - key 2", "Wall Tool - key 3", "Foundation Tool - key 4", "Property Inspector", "Inspector pane & Active Story", "Options menu", "Keys"]]);
  check("sections are separated by lines, the Toolbar text is centerd, control lists are not bold and have faint lines between rows, LMB appears once per section", manualShape.lines && manualShape.toolbarCenterd === "center" && !manualShape.boldInTables && manualShape.rowLines && manualShape.lmbOncePerSection, JSON.stringify(manualShape));
  check("the Wall Tool section no longer gives RMB a job", !manualShape.wallSection.includes("RMB") && manualShape.wallSection.includes("Enter"));
  await page.keyboard.press("2");
  same("keys do not reach the editor while it is open", (await state()).tool, "wall");
  await page.keyboard.press("Escape");
  same("Esc closes it", await shown("#manual"), false);

  console.log("\n# Wall assembly");
  await page.keyboard.press("1");
  await page.evaluate(() => window.__cad.editor.select("wall-1"));
  await pick('#pane-properties [data-group="assembly"]', "Exterior Wall");
  s = await state();
  same("choosing Exterior Wall applies its build", [s.walls[0].wallType, +s.walls[0].thickness.toFixed(4), s.walls[0].framing.bearing, s.walls[0].framing.studSize, s.walls[0].faces.exterior.cladding], ["exterior", 0.1842, true, "2x6", "lap-siding"]);
  const looks = () => page.evaluate(() => window.__cad.built.objects.get("wall-1").material.map((m) => m.name));
  const l1 = await looks();
  check("the mesh shows siding outside and drywall inside", l1[5] === "Lap siding (exterior)" && l1[4] === "Painted drywall (interior)", JSON.stringify(l1));
await openAll();
  same("the faces say which way they look, set into their title lines", await page.$$eval("#pane-properties [data-face] > .sub-head .sub-note", (els) => els.map((e) => e.innerText)), ["faces south", "faces north"]);
  const facesLook = await page.evaluate(() => {
    const row = document.querySelector('#pane-properties [data-group="faces"] .fold-row');
    const lines = ["interior", "exterior"].map((f) => getComputedStyle(document.querySelector(`#pane-properties [data-face="${f}"] .sub-line`)).borderTopColor);
    const colorBox = document.querySelector('#pane-properties [data-face="interior"] .color-box').getBoundingClientRect();
    const box = document.querySelector('#pane-properties [data-face="interior"] .sub-box').getBoundingClientRect();
    return { swapInTitleRow: !!row.querySelector("#swap-orientation"), swapHeight: document.querySelector("#swap-orientation").getBoundingClientRect().height,
      lines, dots: document.querySelectorAll("#pane-properties .face-dot").length, ownText: /material's own/.test(document.querySelector('#pane-properties [data-group="faces"]').innerText),
      colorRight: box.right - colorBox.right < 10, eyedropper: !!document.querySelector('#pane-properties [data-face="interior"] .color-box .color-icon svg') };
  });
  same("Faces: the swap button sits in the title row, low; colored title lines instead of dots; no 'material's own' text; the color box is on the right with an eyedropper",
    [facesLook.swapInTitleRow, facesLook.swapHeight <= 22, facesLook.lines, facesLook.dots, facesLook.ownText, facesLook.colorRight, facesLook.eyedropper],
    [true, true, ["rgb(217, 164, 65)", "rgb(63, 127, 191)"], 0, false, true, true]);
  check("drop-downs show a chevron drawn as a picture, not a text triangle", await page.$$eval("#pane-properties .dropdown-arrow", (els) => els.length > 3 && els.every((a) => a.querySelector("svg") && !a.textContent.trim())));
  await page.hover("#swap-orientation");
  same("the swap button is called Swap Orientation", await page.$eval("#swap-orientation", (el) => el.title), "Swap Orientation");
  await page.click("#swap-orientation");
  const l2 = await looks();
  check("Swap Orientation puts the siding on the other side", (await state()).walls[0].exteriorSide === "right" && l2[4] === "Lap siding (exterior)" && l2[5] === "Painted drywall (interior)", JSON.stringify(l2));
  await ctrl("z");
  same("(undo)", (await state()).walls[0].exteriorSide, "left");
  await pick('#pane-properties [data-group="framing"]', "Non-bearing");
  same("Non-bearing applies the non-bearing framing preset (the assembly keeps its stud size)", [(await state()).walls[0].framing.bearing, (await state()).walls[0].framing.studSize, (await state()).walls[0].framing.topPlates], [false, "2x6", 1]);
  await page.$eval('#pane-properties [data-face="exterior"] input[type=color]', (el) => { el.value = "#336699"; el.dispatchEvent(new Event("change", { bubbles: true })); });
  same("a face color can be set", (await state()).walls[0].faces.exterior.color, "#336699");
  await page.$eval('#pane-properties [data-face="exterior"] .color-reset', (el) => el.click());
  same("...and the little reset button goes back to the material's color", (await state()).walls[0].faces.exterior.color, null);
  await ctrl("z");
  await page.click('#pane-properties [data-face="interior"] input[aria-label="Texture scale"]', { clickCount: 3 });
  await page.keyboard.type("2"); await page.keyboard.press("Enter");
  same("...and its texture scale", (await state()).walls[0].faces.interior.textureScale, 2);
  await page.click('#pane-properties [data-group="framing"] .fold-head');
  await page.evaluate(() => window.__cad.editor.select("wall-2"));
  same("a folded section stays folded for the next object", await page.$eval('#pane-properties [data-group="framing"] .fold-head', (el) => el.getAttribute("aria-expanded")), "false");
  await page.click('#pane-properties [data-group="framing"] .fold-head');
  await page.evaluate(() => { const { editor } = window.__cad; editor.select("wall-2"); editor.toggleSelected("wall-3"); });
  await pick('#pane-properties [data-group="assembly"]', "Short Wall (Pony Wall)");
  s = await state();
  same("with two walls selected, a change applies to both", s.walls.filter((w) => w.id === "wall-2" || w.id === "wall-3").map((w) => [w.wallType, +w.height.toFixed(4)]), [["short", 1.0668], ["short", 1.0668]]);
  check("a short wall gets a cap board", await page.evaluate(() => !!window.__cad.built.objects.get("wall-2").getObjectByName("wall-2-cap")));
  await page.evaluate(() => window.__cad.editor.select("wall-2"));
  await pick('#pane-properties [data-group="assembly"]', "Foundation Wall");
  s = await state();
  same("a Foundation Wall is poured concrete, at the story's height again", [s.walls.find((w) => w.id === "wall-2").framing.core, s.walls.find((w) => w.id === "wall-2").height, s.walls.find((w) => w.id === "wall-2").faces.interior.materialId], ["poured-concrete", 2.4, "lib-concrete"]);
  check("...and its framing section says a concrete core has no studs", (await text('#pane-properties [data-group="framing"]')).includes("no studs"));
  const textured = await download("building.glb", async () => { await menu("#opt-export"); await sleep(400); await page.evaluate(() => document.querySelector("#export-pane .export-go").click()); });
  const tglb = await readGlb(textured);
  const tjson = JSON.parse(readFileSync(textured).subarray(20, 20 + readFileSync(textured).readUInt32LE(12)).toString());
  check("the export keeps the faces' textures (siding, concrete)", tglb.some((m) => m.textured) && (tjson.images ?? []).length >= 1, JSON.stringify(tglb.map((m) => [m.node, m.material, m.textured])));
  check("...and carries no copies of the editor's own material bookkeeping", !JSON.stringify(tjson.nodes).includes("baseMaterial") && readFileSync(textured).readUInt32LE(12) < 60000, String(readFileSync(textured).readUInt32LE(12)));
  await page.screenshot({ path: join(out, "5-assembly.png") });

  console.log("");
  check("no errors in the browser console", errors.length === 0, JSON.stringify(errors));
  console.log("Files and screenshots:", out);
} catch (e) { failures++; console.error(e); }
finally { await browser.close(); }
console.log(failures ? `E2E FAILED (${failures} of ${passes + failures})` : `E2E PASSED (${passes} checks)`);
process.exit(failures ? 1 : 0);
