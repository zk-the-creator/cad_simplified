
import puppeteer from "/home/model/cad-simplified/node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js";
import { readdirSync } from "node:fs";
import { join } from "node:path";
// End-to-end check of what lives on a wall: the Wall Tool's Openings and Fixtures modes (Alt), selecting components
// with the Selector, and the Property Inspector's sections for them. Needs the dev server (npm run dev).
const url = process.env.CAD_URL ?? "http://localhost:5173/";
const chromeDir = readdirSync("/home").map((u) => "/home/" + u + "/.cache/puppeteer/chrome").find((d) => { try { readdirSync(d); return true; } catch { return false; } });
const executablePath = join(chromeDir, readdirSync(chromeDir).sort().pop(), "chrome-linux64/chrome");
let failures = 0;
const same = (name, actual, expected) => check(name, JSON.stringify(actual) === JSON.stringify(expected), `got ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`);
const check = (name, ok, detail = "") => { if (!ok) failures++; console.log((ok ? "ok   " : "FAIL ") + name + (ok || detail === "" ? "" : " -> " + detail)); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath, headless: true, args: ["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--window-size=1280,800"] });
try {
  const errors = [];
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800 });
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("dialog", (d) => d.accept());
  await page.goto(url, { waitUntil: "networkidle0" });
  await page.evaluate(() => window.__cad.editor.setUnits("metric")); // (the editor starts in Imperial; these checks are in meters)
  await page.bringToFront();
  check("page loads with __cad", await page.evaluate(() => !!window.__cad), errors.join(" | "));
  const at = (x, z) => page.evaluate((x, z) => { const { viewer } = window.__cad; const r = viewer.dom.getBoundingClientRect(); const s = viewer.planeToScreen({ x, z }); return [r.left + s.x, r.top + s.y]; }, x, z);
  const face = (x, y) => page.evaluate((x, y) => { const { viewer, wallTool } = window.__cad; const r = viewer.dom.getBoundingClientRect(); const s = wallTool.face.faceToScreen(x, y); return s && [r.left + s.x, r.top + s.y, s.face]; }, x, y);
  const clickAt = async (p) => { await page.mouse.move(p[0], p[1], { steps: 4 }); await page.mouse.down(); await page.mouse.up(); await sleep(60); };
  const st = () => page.evaluate(() => { const { editor, wallTool } = window.__cad; return {
    mode: wallTool.mode, label: wallTool.modeLabel, fixtureType: wallTool.fixtureType, sel: editor.selectedIds, comp: editor.selectedComponent, part: editor.selectedPart, tool: editor.tool,
    body: document.body.className, toast: document.querySelector("#toast").hidden ? "" : document.querySelector("#toast").textContent, viewLabel: document.querySelector("#view-label").textContent,
    els: editor.doc.elements.map((e) => ({ id: e.id, kind: e.kind, type: e.type ?? e.fixtureType, wallId: e.wallId, face: e.face, system: e.system, d: e.distanceAlongWall, w: e.width, h: e.height, sill: e.sillHeight, elev: e.elevation })) }; });
  const world = (id) => page.evaluate((id) => { const { built, viewer } = window.__cad; const o = built.objects.get(id); if (!o) return null; const b = new (Object.getPrototypeOf(o.position).constructor)(); o.updateWorldMatrix(true, true);
    let box = null; o.traverse((m) => { if (m.isMesh) { m.geometry.computeBoundingBox(); const bb = m.geometry.boundingBox.clone().applyMatrix4(m.matrixWorld); box = box ? box.union(bb) : bb; } });
    if (!box) return null; const c = box.getCenter(b); const r = viewer.dom.getBoundingClientRect(); const s = viewer.worldToScreen(c.x, c.y, c.z); return [r.left + s.x, r.top + s.y]; }, id);

  // --- draw a wall with the Wall Tool (3D View) ---
  await page.keyboard.press("Numpad2"); await page.keyboard.press("Digit3");
  await clickAt(await at(-2, 0)); await clickAt(await at(2, 0)); await page.keyboard.press("Escape");
  let s = await st();
  const wall = s.els.find((e) => e.kind === "wall");
  check("a wall was drawn", !!wall, JSON.stringify(s.els));

  // --- Alt without a selected wall ---
  await page.keyboard.press("Alt"); s = await st();
  check("Alt without a selected wall enters the mode and asks for a wall", s.mode === "openings" && /Click the wall to work on/.test(s.toast) && !(await page.evaluate(() => window.__cad.viewer.overlay.getObjectByName("WallFaceGrid")?.visible)), s.mode + " / " + s.toast);
  await clickAt(await at(0.5, 0)); s = await st();
  check("...and the first click on a wall picks it (and places nothing)", s.sel.length === 1 && s.sel[0] === wall.id && s.els.length === 1, JSON.stringify([s.sel, s.els.length]));
  await page.keyboard.press("Alt"); await page.keyboard.press("Alt"); s = await st();
  check("(two more Alts: back to walls)", s.mode === "walls", s.mode);
  await page.keyboard.press("Digit1"); await page.keyboard.press("Escape"); await page.keyboard.press("Digit3");

  // --- select it, back to the Wall Tool, Alt -> openings ---
  await page.keyboard.press("Digit1"); await clickAt(await at(0, 0)); s = await st();
  check("selector selects the wall", s.sel.length === 1 && s.sel[0] === wall.id && !s.comp, JSON.stringify(s.sel));
  await page.keyboard.press("Digit3"); await page.keyboard.press("Alt"); s = await st();
  check("Alt -> openings mode", s.mode === "openings" && /wall-mode-openings/.test(s.body) && /Openings/.test(s.viewLabel), s.mode + " / " + s.body + " / " + s.viewLabel);
  check("toolbar shows the mode icon", await page.evaluate(() => { const i = document.querySelector('#toolbar .tool[data-tool="wall"] .tool-mode-icon'); return !!i && !i.hidden && !!i.querySelector("svg") && getComputedStyle(document.querySelector('#toolbar .tool[data-tool="wall"] > svg')).display === "none"; }));
  check("grid is drawn on the face", await page.evaluate(() => { const g = window.__cad.viewer.overlay.getObjectByName("WallFaceGrid"); return !!g && g.visible && !!g.getObjectByName("face-grid-minor") && g.getObjectByName("face-grid-minor").geometry.attributes.position.count > 20; }));
  const a = await face(1, 0.9), b = await face(2, 2.1);
  await page.mouse.move(a[0], a[1], { steps: 3 }); await sleep(50);
  check("square cursor marker is shown", await page.evaluate(() => { const m = document.querySelector(".face-marker.opening:not(.corner)"); return !!m && !m.hidden; }));
  await clickAt(a);
  await page.mouse.move(b[0], b[1], { steps: 5 }); await sleep(80);
  const label = await page.evaluate(() => [...document.querySelectorAll(".length-label")].filter((l) => !l.hidden).map((l) => l.textContent).join("|"));
  check("preview label shows W x H", / x /.test(label), label);
  await page.screenshot({ path: "/tmp/tools-opening-preview.png" });
  await clickAt(b); s = await st();
  const opening = s.els.find((e) => e.kind === "opening");
  check("opening created, unlisted, 1 m x 1.2 m at 1.5 / sill 0.9", !!opening && opening.type === "unlisted" && Math.abs(opening.d - 1.5) < 1e-6 && Math.abs(opening.w - 1) < 1e-6 && Math.abs(opening.h - 1.2) < 1e-6 && Math.abs(opening.sill - 0.9) < 1e-6, JSON.stringify(opening) + " toast=" + s.toast);
  check("the new opening is focused, its wall still selected, mode stays", !!opening && s.comp === opening.id && s.sel[0] === wall.id && s.mode === "openings", JSON.stringify([s.comp, s.sel, s.mode]));
  await page.screenshot({ path: "/tmp/tools-opening-done.png" });
  // overlapping opening -> refused
  const n0 = s.els.length;
  await clickAt(await face(1.5, 1.0)); await clickAt(await face(2.5, 2.0)); s = await st();
  check("an overlapping opening is refused with a message", s.els.length === n0 && s.toast !== "", s.els.length + " vs " + n0 + " toast=" + s.toast);
  await page.keyboard.press("Escape");

  // Alt + another key, or Alt held then released after another key, does not step the mode
  await page.keyboard.down("Alt"); s = await st();
  check("Alt down alone does not step yet", s.mode === "openings", s.mode);
  await page.keyboard.press("KeyQ"); await page.keyboard.up("Alt"); s = await st();
  check("Alt + key does not step the mode", s.mode === "openings", s.mode);
  await page.keyboard.down("Alt"); await page.evaluate(() => window.dispatchEvent(new Event("blur"))); await page.keyboard.up("Alt"); s = await st();
  check("Alt released after the window lost focus does not step", s.mode === "openings", s.mode);
  // --- Alt -> fixtures ---
  await page.keyboard.press("Alt"); s = await st();
  check("Alt -> fixtures mode", s.mode === "fixtures" && /wall-mode-fixtures/.test(s.body) && /Fixtures/.test(s.viewLabel), s.mode + " / " + s.viewLabel);
  const t0 = s.fixtureType;
  await page.keyboard.press("ArrowDown"); s = await st();
  check("ArrowDown steps to the next fixture type", s.fixtureType !== t0 && /^Fixture: /.test(s.toast), s.fixtureType + " / " + s.toast);
  await page.keyboard.press("ArrowUp"); s = await st();
  check("ArrowUp steps back", s.fixtureType === t0, s.fixtureType);
  const f1 = await face(3, 0.4);
  await page.mouse.move(f1[0], f1[1], { steps: 3 }); await sleep(60);
  check("fixture marker shows the icon", await page.evaluate(() => { const m = document.querySelector(".face-marker.fixture"); return !!m && !m.hidden && !!m.querySelector("svg") && !m.classList.contains("blocked"); }));
  await page.screenshot({ path: "/tmp/tools-fixture-marker.png" });
  await clickAt(f1); s = await st();
  const fixture = s.els.find((e) => e.kind === "fixture");
  check("fixture placed on the camera-side face at the snapped point, in its system", !!fixture && fixture.type === t0 && fixture.face === f1[2] && Math.abs(fixture.d - 3) < 1e-6 && Math.abs(fixture.elev - 0.4) < 1e-6 && !!fixture.system, JSON.stringify(fixture) + " toast=" + s.toast);
  const n1 = s.els.length;
  const inHole = await face(1.5, 1.5);
  await page.mouse.move(inHole[0], inHole[1], { steps: 3 }); await sleep(60);
  check("marker is blocked inside an opening", await page.evaluate(() => document.querySelector(".face-marker.fixture").classList.contains("blocked")));
  await clickAt(inHole); s = await st();
  check("no fixture inside an opening", s.els.length === n1 && /opening/.test(s.toast), s.toast);
  await clickAt(await face(0.02, 0.03)); s = await st();
  check("no fixture in the corner", s.els.length === n1 && /edge/.test(s.toast), s.toast);
  await page.screenshot({ path: "/tmp/tools-fixtures.png" });
  await page.keyboard.press("Alt"); s = await st();
  check("Alt a third time -> walls", s.mode === "walls" && !/wall-mode-(openings|fixtures)/.test(s.body), s.mode + " / " + s.body);
  await page.keyboard.press("Alt"); await page.keyboard.press("Digit1"); s = await st();
  check("changing the tool returns to walls mode", s.mode === "walls" && s.tool === "select", s.mode);

  // --- Selector: components ---
  await page.keyboard.press("Escape"); await page.keyboard.press("Escape"); s = await st();
  check("Esc twice clears component and wall", s.sel.length === 0 && !s.comp, JSON.stringify([s.sel, s.comp]));
  if (fixture) {
    const fp = await world(fixture.id);
    check("fixture has an object in the model", !!fp);
    if (fp) {
      await clickAt(fp); s = await st();
      check("first click on a component selects its wall", s.sel[0] === wall.id && !s.comp, JSON.stringify([s.sel, s.comp]));
      await clickAt(fp); s = await st();
      check("second click focuses the component", s.sel[0] === wall.id && s.comp === fixture.id, JSON.stringify([s.sel, s.comp]));
      check("component highlighted in full, wall faint", await page.evaluate(() => { const o = window.__cad.viewer.overlay; return o.getObjectByName("SelectionHighlight").children.length > 0 && o.getObjectByName("SelectionContext").children.length > 0; }));
      await page.screenshot({ path: "/tmp/tools-component.png" });
      await clickAt(await face(3.6, 1.8) ?? await at(1.6, 0)); s = await st();
      // (faceToScreen needs the wall tool's frame; it works from the selected wall whatever the tool)
      check("click on the wall itself goes back to the wall alone", s.sel[0] === wall.id && !s.comp, JSON.stringify([s.sel, s.comp]));
      await clickAt(fp); await page.keyboard.press("Escape"); s = await st();
      check("Esc: component -> wall", s.sel[0] === wall.id && !s.comp, JSON.stringify([s.sel, s.comp]));
      await clickAt(fp); await page.keyboard.down("Shift"); await clickAt(fp); await page.keyboard.up("Shift"); s = await st();
      check("Shift + click on a component toggles its wall", s.sel.length === 0 && !s.comp, JSON.stringify([s.sel, s.comp]));
      await clickAt(fp); await clickAt(fp); await page.keyboard.press("Delete"); s = await st();
      check("Delete removes only the focused component", !s.els.some((e) => e.id === fixture.id) && s.els.some((e) => e.id === wall.id) && s.sel[0] === wall.id && !s.comp, JSON.stringify([s.sel, s.comp, s.toast]));
      await page.keyboard.down("Control"); await page.keyboard.press("KeyZ"); await page.keyboard.up("Control");
      await page.keyboard.press("Digit2"); await page.keyboard.press("Escape"); await clickAt(fp); s = await st();
      check("Move Tool: a hit on a component takes its wall", s.sel[0] === wall.id && !s.comp, JSON.stringify([s.sel, s.comp]));
    }
  }

  // --- Property Inspector: the wall's sections ---
  await page.keyboard.press("Digit1");
  await page.evaluate((id) => window.__cad.editor.select(id), wall.id);
  const pane = "#pane-properties";
  const fold = (group, open) => page.evaluate((g, open) => { const h = document.querySelector(`#pane-properties .fold[data-group="${g}"] .fold-head`); if ((h.getAttribute("aria-expanded") === "true") !== open) h.click(); }, group, open);
  const choose = async (scope, label, option) => {
    await page.evaluate((scope, label) => document.querySelector(`${scope} .dropdown-button[aria-label="${label}"]`).click(), scope, label);
    const ok = await page.evaluate((scope, option) => { const o = [...document.querySelectorAll(`${scope} .dropdown-list:not([hidden]) .dropdown-option`)].find((x) => x.innerText.trim() === option); if (o) o.click(); return !!o; }, scope, option);
    if (!ok) throw new Error(`no option "${option}" under ${label}`);
    await sleep(60);
  };
  const typeIn = async (scope, label, value) => { await page.evaluate((scope, label) => { const i = document.querySelector(`${scope} input[aria-label="${label}"]`); i.scrollIntoView({ block: "center" }); i.focus(); i.select(); }, scope, label); await page.keyboard.type(value); await page.keyboard.press("Enter"); await sleep(60); };
  const docEl = (id) => page.evaluate((id) => window.__cad.editor.doc.elements.find((x) => x.id === id), id);
  same("a wall's sections, in order", await page.$$eval(`${pane} .pane-body > [data-group]`, (els) => els.map((x) => x.dataset.group)), ["location", "placement", "assembly", "framing", "faces", "boundaries", "openings", "trim", "connections", "fixtures"]);

  await fold("openings", true);
  const item = `${pane} .item[data-item="${opening.id}"]`;
  check("the drawn opening is listed under Unlisted", await page.evaluate((item) => !!document.querySelector(item)?.closest('[data-group="openings-unlisted"]'), item));
  check("its row holds its name as a link, a Type drop-down and a trash button; the chevron folds its settings in place", await page.evaluate((item) => { const row = document.querySelector(item); return !!row.querySelector(".item-name.link") && !!row.querySelector('.dropdown-button[aria-label="Type"]') && !!row.querySelector(".item-remove") && row.querySelector(".item-head").getAttribute("aria-expanded") === "false"; }, item));
  await page.evaluate((item) => document.querySelector(`${item} .item-head`).click(), item);
  check("the chevron opens the settings inline without changing the selection", await page.evaluate((item) => document.querySelector(item).classList.contains("open") && !!document.querySelector(`${item} .item-pane[data-pane="rough"]`), item) && (await st()).comp === null);
  await choose(item, "Type", "Window");
  let op = await docEl(opening.id);
  check("choosing Window moves it under Windows, with a window unit inside the rough opening", op.type === "window" && !!op.window && op.window.unitWidth < op.width && await page.evaluate((item) => !!document.querySelector(item)?.closest('[data-group="openings-window"]'), item), JSON.stringify(op));
  // the name pill: the object on its own
  await page.evaluate((item) => document.querySelector(`${item} .item-name`).click(), item);
  s = await st();
  const iso = await page.evaluate(() => ({ groups: [...document.querySelectorAll("#pane-properties .pane-body > [data-group]")].map((g) => g.dataset.group), name: document.querySelector("#pane-properties .object-name-text")?.textContent, tag: document.querySelector("#pane-properties .kind-tag")?.textContent, trail: document.querySelector('#pane-properties [data-group="location"] .trail')?.innerText.replace(/\s+/g, " "), detailsOpen: document.querySelector('#pane-properties [data-group="details"] .fold-head')?.getAttribute("aria-expanded"), noLink: !document.querySelector('#pane-properties [data-group="details"] .item-name'), noTrash: !document.querySelector('#pane-properties [data-group="details"] .item-remove'), panes: [...document.querySelectorAll('#pane-properties [data-group="details"] .item-pane')].map((p) => p.dataset.pane) }));
  check("clicking the name shows the window on its own: heading, Location 'Wall 1 -> Story 1', and only a Details section with its settings (no link, no trash)", s.comp === opening.id && JSON.stringify(iso.groups) === JSON.stringify(["location", "details"]) && iso.name === "Window 1" && iso.tag === "Window" && iso.trail === "Wall 1 → Story 1" && iso.detailsOpen === "true" && iso.noLink && iso.noTrash && iso.panes.includes("rough") && iso.panes.includes("movement"), JSON.stringify([s.comp, iso]));
  const details = `${pane} [data-group="details"]`;
  await choose(details, "Preset", "Casement");
  op = await docEl(opening.id);
  check("the Casement preset hinges the sash at a side", op.window.preset === "casement" && /^hinge-(left|right)$/.test(op.window.movement.axis), JSON.stringify(op.window.movement));
  await page.evaluate(() => document.querySelector('#pane-properties [data-group="location"] .link.element').click());
  await sleep(100);
  const back = await page.evaluate((item) => { const sec = document.querySelector('#pane-properties [data-group="openings"]'), body = document.querySelector("#pane-properties .pane-body"); const r = sec.getBoundingClientRect(), b = body.getBoundingClientRect(); return { groups: [...body.querySelectorAll(":scope > [data-group]")].length, open: sec.querySelector(".fold-head").getAttribute("aria-expanded"), itemOpen: document.querySelector(item)?.classList.contains("open"), inView: r.top >= b.top - 1 && r.top < b.top + 80 }; }, item);
  check("the wall link goes back to the wall with Openings open, scrolled to, and the window's item open", (await st()).comp === null && back.groups === 10 && back.open === "true" && back.itemOpen && back.inView, JSON.stringify(back));
  check("...and the model now shows a frame, a sash and glass in the hole", await page.evaluate((id) => { const names = []; window.__cad.built.objects.get(id).traverse((m) => names.push(m.name)); return ["frame", "glass-1"].every((n) => names.includes(n)) && names.some((n) => n.startsWith("sash-")); }, opening.id));
  check("the wall mesh has a hole where the window is", await page.evaluate((id) => { const { built, viewer, editor } = window.__cad; const m = built.objects.get(id); m.geometry.computeBoundingBox(); const area = (() => { const p = m.geometry.attributes.position, idx = m.geometry.index; let a = 0; const g = m.geometry.groups.find((x) => x.materialIndex === 4); const v = (i) => [p.getX(i), p.getY(i)]; for (let i = g.start; i < g.start + g.count; i += 3) { const [a0, b0, c0] = [0, 1, 2].map((k) => v(idx ? idx.getX(i + k) : i + k)); a += Math.abs((b0[0] - a0[0]) * (c0[1] - a0[1]) - (c0[0] - a0[0]) * (b0[1] - a0[1])) / 2; } return a; })(); const wl = editor.doc.elements.find((x) => x.id === id); return Math.abs(area - (4 * wl.height - 1 * 1.2)) < 0.01; }, wall.id));

  // rules: a change that would leave the window impossible is refused, naming it
  await fold("placement", true);
  const lenBefore = 4;
  await typeIn(pane, "Length", "1.2");
  s = await st();
  const wl = await docEl(wall.id);
  check("shortening the wall until the window no longer fits is refused, and the message names the window", Math.abs(Math.hypot(wl.end.x - wl.start.x, wl.end.z - wl.start.z) - lenBefore) < 1e-6 && new RegExp(op.name).test(s.toast), s.toast);
  await typeIn(pane, "Length", "5");
  check("a longer wall is fine, and the window stays where it was along the wall", Math.abs((await docEl(opening.id)).distanceAlongWall - 1.5) < 1e-9 && await page.evaluate((id) => { const w = window.__cad.editor.doc.elements.find((x) => x.id === id); return Math.abs(Math.hypot(w.end.x - w.start.x, w.end.z - w.start.z) - 5) < 1e-6; }, wall.id));
  await page.keyboard.down("Control"); await page.keyboard.press("KeyZ"); await page.keyboard.up("Control");

  // assembly: layers and derived thickness
  await fold("assembly", true);
  const layers = () => page.$$eval(`${pane} [data-group="layers"] dt`, (els) => els.length);
  const t0w = (await docEl(wall.id)).thickness, l0 = await layers();
  await choose(`${pane} [data-group="assembly"]`, "Wall Type", "Exterior Wall");
  s = await st();
  check("a wall type whose deeper header would no longer fit over the window is refused, with the reason", Math.abs((await docEl(wall.id)).thickness - t0w) < 1e-9 && /header/i.test(s.toast), s.toast);
  // lower the window's top, then the exterior build (doubled 2x10 header) fits
  await page.evaluate((id) => { const { editor } = window.__cad; const o = editor.doc.elements.find((x) => x.id === id); o.height = 1.0; if (o.window) o.window.unitHeight = Math.min(o.window.unitHeight, 0.98); editor.documentChanged(); }, opening.id);
  await choose(`${pane} [data-group="assembly"]`, "Wall Type", "Exterior Wall");
  const t1w = (await docEl(wall.id)).thickness;
  check("the assembly's layers are listed and the thickness follows from them", l0 >= 3 && (await layers()) > l0 && Math.abs(t0w - 0.1143) < 1e-6 && Math.abs(t1w - 0.18415) < 1e-6 && await page.$eval(`${pane} input[aria-label="Thickness"]`, (i) => i.disabled), JSON.stringify([l0, t0w, t1w]));

  // trim: added from the pane, drawn in the model
  await fold("trim", true);
  await page.evaluate(() => document.querySelector("#trim-add").click()); await sleep(80);
  s = await st();
  const trim = s.els.find((x) => x.kind === "trim");
  check("Add in Trim & Transitions adds a baseboard to the wall, and it is drawn", !!trim && await page.evaluate((id) => { let n = 0; window.__cad.built.objects.get(id)?.traverse((m) => { if (m.isMesh) n++; }); return n > 0; }, trim?.id), JSON.stringify(trim));
  check("the baseboard stops at nothing here (no door) and belongs to a face", !!trim && !!trim.face);
  check("...and the new run is shown on its own right away", (await st()).comp === trim?.id && await page.evaluate(() => !!document.querySelector('#pane-properties [data-group="details"] .dropdown-button[aria-label="Application"]')));
  await page.evaluate(() => window.__cad.editor.focusComponent(null)); await sleep(60);
  check("(back at the wall: the trim run is listed under Baseboard with its name as a link)", await page.evaluate((id) => !!document.querySelector(`#pane-properties [data-group="trim-baseboard"] .item[data-item="${id}"] .item-name.link`), trim?.id));

  // faces: a finish region
  await fold("faces", true);
  await page.evaluate(() => document.querySelector('#pane-properties [data-regions="interior"] .add-region').click()); await sleep(80);
  const regions = (await docEl(wall.id)).faces.interior.regions;
  check("a finish region can be added to a face (tile below 1.2 m by default)", regions.length === 1 && regions[0].from === 0 && regions[0].to > 1 && await page.evaluate((id) => window.__cad.built.objects.get(id).material.some((m) => m.userData.regionId), wall.id), JSON.stringify(regions));

  // notes are italic and one size below the labels, in every section
  for (const g of ["boundaries", "connections", "fixtures"]) await fold(g, true);
  const notes = await page.$$eval(`${pane} .note`, (els) => els.map((n) => [getComputedStyle(n).fontStyle, parseFloat(getComputedStyle(n).fontSize)]));
  const labelPx = await page.$eval(`${pane} dl.fields dt`, (d) => parseFloat(getComputedStyle(d).fontSize));
  check("every note is italic and one size below the labels", notes.length >= 5 && notes.every(([st2, px]) => st2 === "italic" && px === labelPx - 1), JSON.stringify([labelPx, notes]));

  // folding a long section must not move the view
  const body = `${pane} .pane-body`;
  await page.evaluate(() => window.__cad.editor.focusComponent(null)); // (a focused item is kept in place instead)
  for (const g of ["placement", "assembly", "faces", "boundaries", "openings", "trim", "connections", "fixtures"]) await fold(g, true);
  await page.$eval(body, (b) => { b.scrollTop = b.scrollHeight; });
  await sleep(50);
  await fold("faces", false); await sleep(50);
  check("while the pane can still scroll after a fold, no spacer is added", await page.$eval(body, (b) => !b.querySelector(".scroll-keeper") && b.scrollHeight > b.clientHeight + 50));
  for (const g of ["placement", "assembly", "boundaries", "openings", "trim", "connections", "fixtures"]) await fold(g, false);
  await fold("faces", true); await page.$eval(body, (b) => { b.scrollTop = 150; }); await sleep(50);
  const topBefore = await page.$eval(body, (b) => b.scrollTop);
  await fold("faces", false); // the one long section: without it the pane cannot scroll at all
  await sleep(50);
  let sc = await page.$eval(body, (b) => { const last = [...b.children].filter((c) => !c.classList.contains("scroll-keeper")).pop(); return { top: b.scrollTop, spacer: b.querySelector(".scroll-keeper")?.offsetHeight ?? 0, natural: last.getBoundingClientRect().bottom - b.getBoundingClientRect().top + b.scrollTop - b.clientHeight }; });
  check("folding everything (the pane could no longer scroll) keeps the view where it was: a spacer makes up the lost length", topBefore === 150 && Math.abs(sc.top - topBefore) <= 1 && sc.spacer > 0 && sc.natural <= 0, JSON.stringify([topBefore, sc]));
  await fold("fixtures", true); await fold("fixtures", false); await fold("fixtures", true); await fold("fixtures", false);
  const sc2 = await page.$eval(body, (b) => ({ top: b.scrollTop, spacer: b.querySelector(".scroll-keeper")?.offsetHeight ?? 0 }));
  check("folding and opening again does not pile the spacer up", sc2.spacer <= sc.spacer + 1 && Math.abs(sc2.top - topBefore) <= 1, JSON.stringify([sc, sc2]));
  await page.$eval(body, (b) => { b.scrollTop = Math.max(0, b.scrollTop - 60); b.dispatchEvent(new Event("scroll")); }); await sleep(50);
  const sc3 = await page.$eval(body, (b) => b.querySelector(".scroll-keeper")?.offsetHeight ?? 0);
  await page.$eval(body, (b) => { b.scrollTop = 0; b.dispatchEvent(new Event("scroll")); }); await sleep(50);
  check("the spacer shrinks as the view scrolls back up, and is gone at the top", sc3 < sc2.spacer && await page.$eval(body, (b) => !b.querySelector(".scroll-keeper")), JSON.stringify([sc2.spacer, sc3]));

  check("no page errors", errors.length === 0, errors.slice(0, 5).join(" | "));
} finally { await browser.close(); }
console.log(failures ? failures + " FAILED" : "ALL OK");
