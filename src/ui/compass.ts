// The compass at the top of the viewport: a strip of headings (N, E, S, W with little ticks between)
// that slides as the camera turns; the mark in the middle is the way the viewer is facing.
// It only shows direction - it is a frame of reference when talking about the building.

const PIXELS_PER_DEGREE = 1.4;
const LABELS: Record<number, string> = { 0: "N", 45: "NE", 90: "E", 135: "SE", 180: "S", 225: "SW", 270: "W", 315: "NW" };

export class Compass {
  private tape: HTMLDivElement;

  constructor(parent: HTMLElement) {
    const root = document.createElement("div");
    root.id = "compass";
    root.setAttribute("role", "img");
    this.tape = document.createElement("div");
    this.tape.className = "compass-tape";
    // Three turns of the strip side by side, so it can slide without ever showing an end.
    for (let turn = -1; turn <= 1; turn++) {
      for (let deg = 0; deg < 360; deg += 15) {
        const at = (turn * 360 + deg) * PIXELS_PER_DEGREE;
        const label = LABELS[deg];
        const tick = document.createElement("div");
        tick.className = label ? (deg % 90 === 0 ? "compass-tick cardinal" : "compass-tick mid") : "compass-tick";
        tick.style.left = `${at}px`;
        this.tape.appendChild(tick);
        if (label) {
          const text = document.createElement("div");
          text.className = deg % 90 === 0 ? "compass-label cardinal" : "compass-label";
          text.textContent = label;
          text.style.left = `${at}px`;
          this.tape.appendChild(text);
        }
      }
    }
    const needle = document.createElement("div");
    needle.className = "compass-needle";
    root.append(this.tape, needle);
    parent.appendChild(root);
    this.root = root;
  }

  private root: HTMLDivElement;

  /** @param heading the direction faced, in degrees clockwise from north (0 = north, 90 = east) */
  update(heading: number) {
    const h = ((heading % 360) + 360) % 360;
    const width = this.root.clientWidth;
    this.tape.style.transform = `translateX(${width / 2 - h * PIXELS_PER_DEGREE}px)`;
    this.root.setAttribute("aria-label", `Facing ${Math.round(h) % 360}\u00b0 ${LABELS[(Math.round(h / 45) % 8) * 45]}`);
  }
}
