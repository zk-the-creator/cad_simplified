// A small drop-down: a button showing the current choice with a down arrow, and a list that opens under it.
// It never keeps keyboard focus after a choice, so the editor's hotkeys keep working.

/** The arrow on drop-downs and folding titles: a chevron without a tail. */
export const CHEVRON = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5L6 8l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';

export interface DropdownOption<T extends string> { value: T; label: string }

/** @param placeholder shown when `value` is none of the options (e.g. "Mixed" when several objects differ) */
export function dropdown<T extends string>(options: DropdownOption<T>[], value: T, onChange: (value: T) => void, label: string, placeholder = "",
  /** Report a choice even when it is the value already shown (e.g. to apply a preset again). */
  notifySame = false): HTMLElement {
  const root = document.createElement("div");
  root.className = "dropdown";
  const button = document.createElement("button");
  button.type = "button";
  button.className = "dropdown-button";
  button.setAttribute("aria-haspopup", "listbox");
  button.setAttribute("aria-expanded", "false");
  button.setAttribute("aria-label", label);
  const text = document.createElement("span");
  const current = options.find((o) => o.value === value);
  text.textContent = current?.label ?? placeholder;
  button.title = `${label}: ${text.textContent}`; // the full text, when the button is too narrow to show it
  if (!current) text.className = "dropdown-placeholder";
  const arrow = document.createElement("span");
  arrow.className = "dropdown-arrow";
  arrow.innerHTML = CHEVRON;
  button.append(text, arrow);

  const list = document.createElement("div");
  list.className = "dropdown-list";
  list.setAttribute("role", "listbox");
  list.hidden = true;
  for (const option of options) {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "dropdown-option";
    item.setAttribute("role", "option");
    item.setAttribute("aria-selected", String(option.value === value));
    item.dataset.value = option.value;
    item.textContent = option.label;
    item.addEventListener("click", () => { close(); if (notifySame || option.value !== value) onChange(option.value); });
    list.appendChild(item);
  }
  const close = () => { list.hidden = true; button.setAttribute("aria-expanded", "false"); };
  button.addEventListener("click", () => {
    const open = list.hidden;
    closeAllDropdowns();
    list.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
    if (!open) return;
    // Placed on the screen rather than inside the pane, so a short or scrolling pane cannot cut it off;
    // it opens upwards when there is more room above the button than below.
    const r = button.getBoundingClientRect(), margin = 8;
    const below = window.innerHeight - r.bottom - margin, above = r.top - margin;
    const up = below < Math.min(list.scrollHeight, 140) && above > below;
    list.style.left = `${r.left}px`;
    list.style.width = `${r.width}px`;
    list.style.maxHeight = `${Math.max(60, Math.min(260, up ? above : below))}px`;
    list.style.top = up ? "" : `${r.bottom + 3}px`;
    list.style.bottom = up ? `${window.innerHeight - r.top + 3}px` : "";
  });
  root.append(button, list);
  return root;
}

export const anyDropdownOpen = (): boolean => document.querySelector(".dropdown-list:not([hidden])") !== null;

export function closeAllDropdowns() {
  document.querySelectorAll<HTMLElement>(".dropdown-list").forEach((list) => {
    list.hidden = true;
    list.previousElementSibling?.setAttribute("aria-expanded", "false");
  });
}

// One listener for all drop-downs: a click anywhere else closes them, and so does scrolling or resizing
// (the list is placed on the screen, so it would otherwise be left behind). The viewport and the
// Esc key are handled in main.ts, where closing a list must not also act on the drawing.
document.addEventListener("pointerdown", (e) => {
  if (e.target instanceof HTMLCanvasElement) return;
  if (!(e.target instanceof Element) || !e.target.closest(".dropdown")) closeAllDropdowns();
});
window.addEventListener("resize", closeAllDropdowns);
document.addEventListener("scroll", (e) => {
  if (!(e.target instanceof Element) || !e.target.closest(".dropdown-list")) closeAllDropdowns();
}, true);
