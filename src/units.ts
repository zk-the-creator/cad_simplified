// Length units for CAD Simplified.
// Internally every length is stored in METERS. Conversion happens only at
// input (parseLength) and display (formatLength).

export type UnitSystem = "metric" | "imperial";

/** Exact conversion factors to meters (1 in = 0.0254 m by definition). */
export const METERS_PER: Record<string, number> = {
  mm: 0.001,
  cm: 0.01,
  m: 1,
  in: 0.0254,
  ft: 0.3048,
  yd: 0.9144,
};

const UNIT_ALIASES: Record<string, string> = {
  mm: "mm", millimeter: "mm", millimeters: "mm", millimetre: "mm", millimetres: "mm",
  cm: "cm", centimeter: "cm", centimeters: "cm", centimetre: "cm", centimetres: "cm",
  m: "m", meter: "m", meters: "m", metre: "m", metres: "m",
  in: "in", inch: "in", inches: "in", '"': "in", "″": "in", "''": "in",
  ft: "ft", foot: "ft", feet: "ft", "'": "ft", "′": "ft",
  yd: "yd", yard: "yd", yards: "yd",
};

export type ParseResult = { ok: true; meters: number } | { ok: false; error: string };

// A number (optionally a fraction like 1/2 or a mixed number like 6 1/2) followed by an optional unit.
// A mixed number may be written with a hyphen, as U.S. lumber and trim sizes often are: 3-1/2 is 3 1/2.
const TERM = /^\s*(\d+(?:\.\d*)?|\.\d+)(?:(?:\s+|-)(\d+)\/(\d+)|\/(\d+))?\s*(mm|millimet(?:er|re)s?|cm|centimet(?:er|re)s?|met(?:er|re)s?|m|inch(?:es)?|in|''|"|\u2033|feet|foot|ft|'|\u2032|yards?|yd)?/i;

/**
 * Parse a length typed by the user, e.g. "8ft", "8'", "8 ft 6 in", "5' 6 1/2\"", "5'-6\"", "3-1/2in", "2.4384 m", "96in", "250 mm".
 * A bare number uses the default unit of the current system (m for metric, ft for imperial).
 */
export function parseLength(input: string, system: UnitSystem = "metric"): ParseResult {
  let s = input.trim();
  if (!s) return { ok: false, error: "Enter a length, e.g. 8ft or 2.4 m" };
  let negative = false;
  if (s.startsWith("-")) { negative = true; s = s.slice(1); }
  let total = 0;
  let terms = 0;
  let sawBareNumber = false;
  let prevUnit = "";
  while (s.trim().length) {
    const m = TERM.exec(s);
    if (!m || m[0].trim() === "") return { ok: false, error: `Can't read "${s.trim()}"` };
    let value = parseFloat(m[1]);
    if (m[2] && m[3]) value += Number(m[2]) / Number(m[3]);          // mixed number: 6 1/2
    else if (m[4]) value = value / Number(m[4]);                     // fraction: 1/2
    if (!Number.isFinite(value)) return { ok: false, error: "Invalid number" };
    let unit = m[5] ? UNIT_ALIASES[m[5].toLowerCase()] : undefined;
    if (!unit) {
      // A bare number after feet means inches (8' 6); otherwise use the system default.
      if (terms > 0 && prevUnit === "ft") unit = "in";
      else { unit = system === "imperial" ? "ft" : "m"; sawBareNumber = true; }
    }
    prevUnit = unit;
    total += value * METERS_PER[unit];
    terms++;
    // Between feet and inches a hyphen is a separator too (5'-6"), never a minus.
    s = s.slice(m[0].length).replace(unit === "ft" ? /^\s*(?:[,+]|-(?=\s*[\d.]))?\s*/ : /^\s*[,+]?\s*/, "");
    if (sawBareNumber && s.trim().length) return { ok: false, error: "Add a unit to each part, e.g. 8ft 6in" };
  }
  return { ok: true, meters: negative ? -total : total };
}

/** Round away floating-point noise (e.g. 8 * 0.3048 = 2.4384000000000006). */
function clean(n: number, decimals: number): string {
  const f = Number(n.toFixed(decimals));
  return (Object.is(f, -0) ? 0 : f).toString();
}

export function formatMeters(meters: number, decimals = 4): string {
  return `${clean(meters, decimals)} m`;
}

/** Feet and inches, inches rounded to the nearest 1/16. e.g. 8' 0", 5' 6 1/2" */
export function formatFeetInches(meters: number, denominator = 16): string {
  const sign = meters < 0 ? "-" : "";
  let sixteenths = Math.round((Math.abs(meters) / METERS_PER.in) * denominator);
  const feet = Math.floor(sixteenths / (12 * denominator));
  sixteenths -= feet * 12 * denominator;
  const wholeIn = Math.floor(sixteenths / denominator);
  let num = sixteenths - wholeIn * denominator;
  let den = denominator;
  while (num && num % 2 === 0 && den % 2 === 0) { num /= 2; den /= 2; }
  const inches = num ? `${wholeIn} ${num}/${den}` : `${wholeIn}`;
  return `${sign}${feet}' ${inches}"`;
}

export function formatInches(meters: number, decimals = 3): string {
  return `${clean(meters / METERS_PER.in, decimals)} in`;
}

/** Primary display of a length in the chosen system. */
export function formatLength(meters: number, system: UnitSystem): string {
  return system === "metric" ? formatMeters(meters) : formatFeetInches(meters);
}

// ---------- small sizes ----------
// Trim, frames, jambs, layers and door / window units are sized in inches (or millimeters), never in feet or
// meters: a baseboard is 5 1/2 in, not 0' 5 1/2", and a typed "3" means 3 inches.

/** A mixed number with a fraction to the nearest 1/denominator, reduced: 5 1/2, 3/4, 12. */
function mixedFraction(value: number, denominator: number): string {
  const parts = Math.round(value * denominator);
  const whole = Math.floor(parts / denominator);
  let num = parts - whole * denominator, den = denominator;
  while (num && num % 2 === 0 && den % 2 === 0) { num /= 2; den /= 2; }
  return num ? (whole ? `${whole} ${num}/${den}` : `${num}/${den}`) : `${whole}`;
}

/**
 * A small size for display. Imperial: inches only, with fractions to the nearest 1/16 and the "in" postfix -
 * 5 1/2 in, 3/4 in, 1 1/4 in (a value of a foot or more still reads in inches: 15 in, 36 in; one thinner than
 * 1/32 in as a decimal). Metric: whole millimeters - 140 mm (under 10 mm one decimal is kept, so a thin membrane
 * does not read as 0 mm). parseSmallLength reads both forms back, and the inch mark (5 1/2") too.
 */
export function formatSmallLength(meters: number, system: UnitSystem): string {
  const sign = meters < 0 ? "-" : "";
  const size = Math.abs(meters);
  if (system === "imperial") {
    let text = mixedFraction(size / METERS_PER.in, 16);
    if (text === "0" && size > 0) text = clean(size / METERS_PER.in, 3); // thinner than 1/32 in: a decimal rather than 0 in
    return `${text === "0" ? "" : sign}${text} in`;
  }
  const mm = size / METERS_PER.mm;
  const text = clean(mm, mm < 9.95 ? 1 : 0);
  return `${text === "0" ? "" : sign}${text} mm`;
}

// A bare number, fraction or mixed number with no unit at all: 5, 5.5, 3/4, 5 1/2, 5-1/2.
const BARE = /^\s*(-)?\s*(\d+(?:\.\d*)?|\.\d+)(?:(?:\s+|-)(\d+)\/(\d+)|\/(\d+))?\s*$/;

/**
 * Read a small size typed by the user. A bare number means inches (imperial) or millimeters (metric):
 * "5 1/2" = 5 1/2 in, "140" = 140 mm. Anything written with a unit is read as usual (parseLength):
 * 2ft, 5cm, 0.14 m, 1' 6".
 */
export function parseSmallLength(input: string, system: UnitSystem = "metric"): ParseResult {
  const m = BARE.exec(input);
  if (!m) return parseLength(input, system);
  let value = parseFloat(m[2]);
  if (m[3] && m[4]) value += Number(m[3]) / Number(m[4]);
  else if (m[5]) value = value / Number(m[5]);
  if (!Number.isFinite(value)) return { ok: false, error: "Invalid number" };
  const meters = value * (system === "imperial" ? METERS_PER.in : METERS_PER.mm);
  return { ok: true, meters: m[1] ? -meters : meters };
}

const SQUARE_FEET = METERS_PER.ft * METERS_PER.ft;

/** An area for display: square feet (whole, or one decimal under 10 sq ft) or square meters (two decimals). */
export function formatArea(squareMeters: number, system: UnitSystem): string {
  if (system === "imperial") {
    const sqft = squareMeters / SQUARE_FEET;
    return `${clean(sqft, Math.abs(sqft) < 10 ? 1 : 0)} sq ft`;
  }
  return `${clean(squareMeters, 2)} m\u00b2`;
}
