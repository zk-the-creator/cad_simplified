// The warning pane: a question in the middle of the screen that must be answered before going on.

let open = false;
export const modalIsOpen = (): boolean => open;

/** Ask the user to confirm something. Resolves true if they confirm. Esc or Cancel resolves false. */
export function confirmPane(title: string, message: string, confirmLabel: string, danger = false): Promise<boolean> {
  const root = document.getElementById("modal")!;
  root.querySelector(".modal-title")!.textContent = title;
  root.querySelector(".modal-message")!.textContent = message;
  const confirm = root.querySelector<HTMLButtonElement>(".modal-confirm")!;
  const cancel = root.querySelector<HTMLButtonElement>(".modal-cancel")!;
  confirm.textContent = confirmLabel;
  confirm.classList.toggle("danger", danger);
  root.hidden = false;
  open = true;
  cancel.focus();
  return new Promise((resolve) => {
    const finish = (answer: boolean) => {
      root.hidden = true;
      open = false;
      confirm.removeEventListener("click", yes);
      cancel.removeEventListener("click", no);
      window.removeEventListener("keydown", key, true);
      resolve(answer);
    };
    const yes = () => finish(true), no = () => finish(false);
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish(false); }
      // Tab stays inside the pane: it only goes back and forth between the two buttons.
      if (e.key === "Tab") { e.preventDefault(); (document.activeElement === cancel ? confirm : cancel).focus(); }
    };
    confirm.addEventListener("click", yes);
    cancel.addEventListener("click", no);
    window.addEventListener("keydown", key, true);
  });
}
