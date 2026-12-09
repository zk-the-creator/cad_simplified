// How lengths and areas read in the messages of the rules and of the foundation functions. The interface
// plugs in its display units (main.ts: setLengthFormatter); until it does, messages use meters.
// (A module of its own so rules.ts and foundations.ts can both use it without importing each other.)

let formatLength = (meters: number): string => `${Number(meters.toFixed(3))} m`;

/** Messages give lengths through this; the interface plugs in its display-units formatter (default: meters). */
export function setLengthFormatter(fn: (meters: number) => string): void { formatLength = fn; }

let formatSmall: ((meters: number) => string) | null = null;
/** Lengths under a foot are written as small sizes (e.g. "2 in", "50 mm") once the interface plugs this in. */
export function setSmallLengthFormatter(fn: (meters: number) => string): void { formatSmall = fn; }

/** A length as the messages write it, in the display units (a small one in inches / mm). */
export const len = (meters: number): string => (formatSmall && Math.abs(meters) < 0.3048 ? formatSmall(meters) : formatLength(meters));

const SQ_FT = 0.3048 * 0.3048;

/**
 * An area as the messages write it: square feet when the display units are U.S. customary (told apart by
 * how the plugged-in formatter writes a foot), else square meters.
 */
export function area(squareMeters: number): string {
  const imperial = /['"]|\bin\b|\bft\b/.test(formatLength(0.3048));
  return imperial ? `${Math.round(squareMeters / SQ_FT)} sq ft` : `${Number(squareMeters.toFixed(2))} m\u00b2`;
}
