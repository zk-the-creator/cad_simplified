// The length bar: a small box next to the cursor that fills with what the user types.
// It never takes keyboard focus - the active tool feeds it key presses - so it can be
// reused by any tool that needs an exact length.
import { parseLength, type UnitSystem } from "../units";

/** Characters that open the bar. (Letters are left alone so they can stay hotkeys.) */
const STARTERS = /^[0-9.,-]$/;
/** Longest text the bar takes. */
const MAX_CHARS = 24;
/** Longest length the bar accepts, in meters. Anything beyond is a slip of the finger. */
const MAX_METERS = 1000;
/** Shortest length the bar accepts, in meters. */
const MIN_METERS = 0.001;

export class LengthBar {
  private el: HTMLDivElement;
  private textEl: HTMLSpanElement;
  private hintEl: HTMLSpanElement;
  private text = "";
  private units: UnitSystem = "metric";

  /**
   * @param area the part of `parent` the bar must stay inside (pixels), so it is never cut off
   *             by the edge of the viewport or hidden under a panel
   */
  constructor(private parent: HTMLElement, private area: () => { left: number; top: number; right: number; bottom: number } = () =>
    ({ left: 0, top: 0, right: parent.clientWidth, bottom: parent.clientHeight })) {
    this.el = document.createElement("div");
    this.el.className = "length-bar";
    this.el.hidden = true;
    this.textEl = document.createElement("span");
    this.textEl.className = "length-bar-text";
    this.hintEl = document.createElement("span");
    this.hintEl.className = "length-bar-hint";
    this.el.append(this.textEl, this.hintEl);
    this.parent.appendChild(this.el);
  }

  get isOpen(): boolean { return !this.el.hidden; }

  setUnits(units: UnitSystem) { this.units = units; this.render(); }

  private at = { x: 0, y: 0 };

  /** Place the bar just below and to the right of the cursor, or on the other side if there is no room. */
  moveTo(x: number, y: number) {
    this.at = { x, y };
    if (!this.isOpen) return;
    const gap = 18, w = this.el.offsetWidth, h = this.el.offsetHeight, a = this.area();
    let left = x + gap, top = y + gap;
    if (left + w > a.right) left = x - gap - w;
    if (top + h > a.bottom) top = y - gap - h;
    this.el.style.left = `${Math.max(a.left, Math.min(left, a.right - w))}px`;
    this.el.style.top = `${Math.max(a.top, Math.min(top, a.bottom - h))}px`;
  }

  close() { this.text = ""; this.el.hidden = true; this.el.classList.remove("error"); }

  /** Why the typed text cannot be used, or null if it can. */
  private problem(): string | null {
    const r = parseLength(this.text, this.units);
    if (!r.ok) return "not a length";
    if (r.meters <= 0) return "must be more than 0";
    if (r.meters < MIN_METERS) return "too short";
    if (r.meters > MAX_METERS) return "too long";
    return null;
  }

  /** The typed length in meters, or null while it cannot be read as a usable length. */
  meters(): number | null {
    if (this.problem()) return null;
    const r = parseLength(this.text, this.units);
    return r.ok ? r.meters : null;
  }

  /**
   * Feed a key press. Returns "commit" when Enter was pressed on a valid length,
   * "handled" when the bar used the key, and "ignored" when the key is not for the bar.
   */
  key(e: KeyboardEvent): "commit" | "handled" | "ignored" {
    if (e.ctrlKey || e.metaKey || e.altKey) return "ignored";
    // Shift is held to lock the wall's direction, which would turn the digit keys into symbols.
    const digit = /^(?:Digit|Numpad)([0-9])$/.exec(e.code);
    const ch = digit ? digit[1] : e.code === "NumpadDecimal" || (e.shiftKey && e.code === "Period") ? "." : e.key;
    if (!this.isOpen) {
      if (!STARTERS.test(ch)) return "ignored";
      this.text = ch;
      this.el.hidden = false;
      this.render();
      return "handled";
    }
    if (ch === "Enter") return this.submit();
    if (ch === "Backspace") {
      this.el.classList.remove("error");
      this.text = this.text.slice(0, -1);
      if (!this.text) this.close(); else this.render();
      return "handled";
    }
    if (ch.length === 1) {
      // Every typed character is kept, so nothing is silently dropped: "3,5" stays "3,5" and is refused on Enter.
      this.el.classList.remove("error");
      if (this.text.length < MAX_CHARS) this.text += ch;
      this.render();
      return "handled";
    }
    return "ignored";
  }

  /** The user confirms what they typed (Enter, or a click in the Wall Tool). "commit" if it is a usable length. */
  submit(): "commit" | "handled" {
    if (!this.isOpen) return "handled";
    if (this.meters() === null) { this.el.classList.add("error"); this.render(); return "handled"; }
    return "commit";
  }

  private render() {
    this.textEl.textContent = this.text;
    const bare = /^[0-9.\s]*$/.test(this.text);
    // A bare number is read in the display units; the hint says which.
    this.hintEl.textContent = this.el.classList.contains("error") ? (this.problem() ?? "") : bare ? (this.units === "metric" ? "m" : "ft") : "";
    this.moveTo(this.at.x, this.at.y); // its width changed
  }
}
