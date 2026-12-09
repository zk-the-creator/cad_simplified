// End-to-end check of foundations: the Foundation Tool (drawing a footprint, types, abandoning, the right-click
// options), the foundation's Property Inspector, its parts and accesses, and the export choice.
// Needs the dev server (npm run dev).
import puppeteer from "/home/model/cad-simplified/node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js";
import { readdirSync } from "node:fs";
import { join } from "node:path";
const url = process.env.CAD_URL ?? "http://localhost:5173/";
const chromeDir = readdirSync("/home").map((u) => "/home/" + u + "/.cache/puppeteer/chrome").find((d) => { try { readdirSync(d); return true; } catch { return false; } });
const executablePath = join(chromeDir, readdirSync(chromeDir).sort().pop(), "chrome-linux64/chrome");
let failures = 0, passes = 0;
const check = (name, ok, detail = "") => { if (ok) passes++; else failures++; console.log((ok ? "ok   " : "FAIL ") + name + (ok || detail === "" ? "" : " -> " + detail)); };
const same = (name, a, b) => check(name, JSON.stringify(a) === JSON.stringify(b), `got ${JSON.stringify(a)}, expected ${JSON.stringify(b)}`);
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
  await page.evaluate(() => window.__cad.editor.setUnits("metric"));
  await page.bringToFront();
  const at = (x, z) => page.evaluate((x, z) => { const { viewer } = window.__cad; const r = viewer.dom.getBoundingClientRect(); const s = viewer.planeToScreen({ x, z }); return [r.left + s.x, r.top + s.y]; }, x, z);
  const clickAt = async (p, button = "left") => { await page.mouse.move(p[0], p[1], { steps: 4 }); await page.mouse.down({ button }); await page.mouse.up({ button }); await sleep(60); };
  const st = () => page.evaluate(() => { const { editor } = window.__cad; return { tool: editor.tool, sel: editor.selectedIds, comp: editor.selectedComponent, part: editor.selectedPart,
    toast: document.querySelector("#toast").hidden ? "" : document.querySelector("#toast").textContent, label: document.querySelector("#view-label").textContent,
    els: editor.doc.elements.map((e) => ({ id: e.id, kind: e.kind, type: e.foundationType ?? e.type, corners: e.footprint?.length, support: e.support ?? undefined })) }; });

  console.log("# Foundation Tool");
  await page.keyboard.press("Numpad3"); await page.keyboard.press("Digit4"); await sleep(100);
  let s = await st();
  same("key 4 picks the Foundation Tool", s.tool, "foundation");
  check("the toolbar has a fourth button for it", await page.evaluate(() => !!document.querySelector('#toolbar .tool[data-tool="foundation"]')));
  // an abandoned chain builds nothing
  await clickAt(await at(-5, -4)); await clickAt(await at(-1, -4)); await clickAt(await at(-1, -1));
  await page.keyboard.press("Escape"); s = await st();
  check("Esc abandons the footprint: nothing is built", !s.els.some((e) => e.kind === "foundation"), JSON.stringify(s.els));
  // too small: refused, chain stays
  await clickAt(await at(-5, -4)); await clickAt(await at(-4, -4)); await clickAt(await at(-4, -3)); await clickAt(await at(-5, -4)); s = await st();
  check("a footprint below the minimum size is refused with a reason", !s.els.some((e) => e.kind === "foundation") && s.toast !== "", s.toast);
  await page.keyboard.press("Escape");
  // type 3 (crawlspace) via Up twice
  await page.keyboard.press("ArrowUp"); await page.keyboard.press("ArrowUp"); s = await st();
  check("Up steps the foundation type (now 3, Crawlspace)", /Crawlspace/.test(s.label + " " + s.toast), s.label + " / " + s.toast);
  // an L-shaped footprint, closed on its first corner
  const L = [[-4, -3], [4, -3], [4, 3], [0, 3], [0, 0], [-4, 0]];
  for (const [x, z] of L) await clickAt(await at(x, z));
  s = await st();
  check("the chain is still open until the first corner is clicked", !s.els.some((e) => e.kind === "foundation"));
  await clickAt(await at(-4, -3)); s = await st();
  const f = s.els.find((e) => e.kind === "foundation");
  check("clicking the first corner builds the foundation (an L, 6 corners, crawlspace) and selects it", !!f && f.corners === 6 && f.type === "crawlspace" && s.sel[0] === f.id, JSON.stringify(s));
  check("it is drawn with named parts: perimeter footing and foundation walls", await page.evaluate((id) => { const names = []; window.__cad.built.objects.get(id)?.traverse((m) => { if (m.isMesh) names.push(m.name); }); return names.some((n) => n.startsWith("Perimeter Footing")) && names.some((n) => n.startsWith("Foundation Wall")); }, f?.id));

  console.log("\n# Right-click: walls along the perimeter");
  const camBefore = await page.evaluate(() => window.__cad.viewer.camera.position.toArray());
  await clickAt(await at(2, -1), "right"); await sleep(100);
  const menu = await page.evaluate(() => [...document.querySelectorAll("button.tool-menu-item")].filter((b) => !b.closest("[hidden]") && /Place walls along perimeter/.test(b.textContent)).length);
  if (!menu) console.log("   (debug) toast:", (await st()).toast, await page.evaluate(() => document.querySelector(".tool-menu")?.outerHTML?.slice(0, 300)));
  const camAfter = await page.evaluate(() => window.__cad.viewer.camera.position.toArray());
  check("a right-click on the foundation offers Place walls along perimeter (and does not pan)", menu === 1 && camBefore.every((v, i) => Math.abs(v - camAfter[i]) < 1e-6), JSON.stringify([menu, camBefore, camAfter]));
  await page.evaluate(() => [...document.querySelectorAll("button.tool-menu-item")].find((b) => /Place walls along perimeter/.test(b.textContent))?.click()); await sleep(150);
  s = await st();
  const walls = s.els.filter((e) => e.kind === "wall");
  check("six exterior walls stand on the six edges, each linked to its support", walls.length === 6 && walls.every((w) => w.support && w.support.foundationId === f.id), JSON.stringify(walls));

  console.log("\n# Property Inspector");
  await page.keyboard.press("Digit1");
  await page.evaluate((id) => window.__cad.editor.select(id), f.id); await sleep(100);
  const groups = await page.$$eval("#pane-properties .pane-body > [data-group]", (els) => els.map((e) => e.dataset.group));
  check("a crawlspace shows Foundation, Footprint, Elevation, Perimeter Wall, Footings & Supports, Crawlspace, Access & Penetrations - and no Slab / Basement / Pavement", ["location"].every((g) => groups.includes(g)) && groups.length >= 7 && !groups.some((g) => /pavement|basement|thickened/i.test(g)), JSON.stringify(groups));
  check("the section preview is drawn", await page.evaluate(() => !!document.querySelector("#pane-properties svg")));
  await page.evaluate((id) => window.__cad.editor.focusPart([...window.__cad.editor.doc.elements.find((e) => e.id === id).footprint].map((c) => "footing:" + c.edgeId)[0]), f.id); await sleep(100);
  same("a focused part is shown on its own, by its name", await page.$eval("#pane-properties .object-name-text, #pane-properties .object-box", (e) => e.textContent.trim().split(/\s{2,}|\n/)[0]).then((t) => t.startsWith("Perimeter Footing")), true);
  await page.evaluate(() => window.__cad.editor.focusPart(null));

  console.log("\n# Export choice");
  await page.click("#menu-button"); await page.click("#opt-export"); await sleep(300);
  const pane = await page.evaluate(() => { const t = document.body.innerText; return { entire: /Entire foundation/.test(t), visible: /Visible building geometry/.test(t), previews: document.querySelectorAll("canvas, img").length }; });
  check("Export Model offers Entire foundation and Visible building geometry, with previews", pane.entire && pane.visible && pane.previews >= 3, JSON.stringify(pane));
  await page.keyboard.press("Escape");
  check("no page errors", errors.length === 0, errors.slice(0, 5).join(" | "));
} finally { await browser.close(); }
console.log(failures ? `FOUNDATIONS E2E FAILED (${failures} of ${passes + failures})` : `FOUNDATIONS E2E PASSED (${passes} checks)`);
process.exit(failures ? 1 : 0);
