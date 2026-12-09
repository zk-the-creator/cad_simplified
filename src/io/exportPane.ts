// The export pane (Options > Export Model): what goes into the .glb file, chosen with a preview of each choice.
// Below-grade geometry is exported on purpose, never by accident: "Entire foundation" writes everything, footings
// and basement walls included; "Visible building geometry" writes only what shows above grade (the outdoor ground
// surface) - the pieces of a foundation below grade (userData.belowGrade, see files.ts) are left out.
import type { ExportChoice } from "./files";
import "./exportPane.css";

export type { ExportChoice };

/** The two choices, in the order shown. */
export const EXPORT_CHOICES: { id: ExportChoice; label: string; description: string }[] = [
  { id: "entire", label: "Entire foundation", description: "The whole building, with everything below grade: footings, foundation walls, basement floors, piers." },
  { id: "visible", label: "Visible building geometry", description: "Only what shows above grade: the parts of the foundations below the ground surface are left out." },
];

let open = false;
/** While the pane is up, it has the keyboard (main.ts leaves the keys alone). */
export const exportPaneIsOpen = (): boolean => open;

/**
 * Ask what to export, showing a preview picture of each choice. Resolves to the choice, or null for Cancel / Esc.
 * @param previews a picture (data URL) of what each choice would write
 * @param belowGrade whether the model has anything below grade at all (if not, both choices write the same)
 */
export function openExportPane(options: { previews: Record<ExportChoice, string>; belowGrade: boolean; initial?: ExportChoice }): Promise<ExportChoice | null> {
  let chosen: ExportChoice = options.initial ?? "entire";
  const root = document.createElement("div");
  root.id = "export-pane";
  root.innerHTML = `
    <div class="export-box panel" role="dialog" aria-modal="true" aria-labelledby="export-title">
      <h2 id="export-title">Export Model</h2>
      <p class="export-note"></p>
      <div class="export-choices" role="radiogroup" aria-label="What to export"></div>
      <div class="export-buttons"><button type="button" class="export-cancel">Cancel</button><button type="button" class="export-go">Export .glb</button></div>
    </div>`;
  root.querySelector(".export-note")!.textContent = options.belowGrade
    ? "Choose what goes into the file. Below-grade geometry is only exported when you ask for it."
    : "Nothing in this model is below grade: both choices export the same.";
  const list = root.querySelector(".export-choices")!;
  const cards = EXPORT_CHOICES.map((choice) => {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "export-choice";
    card.dataset.choice = choice.id;
    card.setAttribute("role", "radio");
    const img = document.createElement("img");
    img.src = options.previews[choice.id];
    img.alt = `Preview: ${choice.label}`;
    const title = document.createElement("span");
    title.className = "export-choice-label";
    title.textContent = choice.label;
    const text = document.createElement("span");
    text.className = "export-choice-text";
    text.textContent = choice.description;
    card.append(img, title, text);
    list.append(card);
    return card;
  });
  const select = (id: ExportChoice) => {
    chosen = id;
    for (const card of cards) card.setAttribute("aria-checked", String(card.dataset.choice === id));
  };
  select(chosen);
  document.body.append(root);
  open = true;
  const go = root.querySelector<HTMLButtonElement>(".export-go")!, cancel = root.querySelector<HTMLButtonElement>(".export-cancel")!;
  go.focus();
  return new Promise((resolve) => {
    const finish = (answer: ExportChoice | null) => {
      open = false;
      root.remove();
      window.removeEventListener("keydown", key, true);
      resolve(answer);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish(null); }
      else if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); finish(chosen); }
      else if (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        select(chosen === "entire" ? "visible" : "entire");
      }
    };
    for (const card of cards) {
      card.addEventListener("click", () => select(card.dataset.choice as ExportChoice));
      card.addEventListener("dblclick", () => finish(card.dataset.choice as ExportChoice));
    }
    go.addEventListener("click", () => finish(chosen));
    cancel.addEventListener("click", () => finish(null));
    root.addEventListener("pointerdown", (e) => { if (e.target === root) finish(null); }); // (a click beside the box)
    window.addEventListener("keydown", key, true);
  });
}
