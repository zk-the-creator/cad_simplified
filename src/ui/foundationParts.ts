// The parts of a foundation that can be shown on their own, pure. The geometry names each mesh with its part
// (userData.part, src/geometry/foundation*.ts); a click on one focuses it (editor.focusPart) and the Property
// Inspector shows that part alone: its label as the heading ("Perimeter Footing", "Foundation Wall" ...), a kind
// tag, and its own fields. The names:
//   "slab" | "thickened-edge" | "wall:<edgeId>" | "footing:<edgeId>" | "interior-footing:<id>" | "pad:<id>" |
//   "pier:<id>" | "beam:<id>" | "ground" | "section:<n>" | "vent:<edgeId>:<n>" | "well:<accessId>" | "edge:<edgeId>"

export type FoundationPartKind =
  | "slab" | "thickened-edge" | "wall" | "footing" | "interior-footing" | "pad" | "pier" | "beam" | "ground" | "section" | "vent" | "well" | "edge";

export interface FoundationPart {
  kind: FoundationPartKind;
  /** The footprint edge it belongs to (wall, footing, vent, edge). */
  edgeId?: string;
  /** The support's id (interior footing, pad, pier, beam) or the access's id (well). */
  id?: string;
  /** A pavement section's or a vent's number (0-based). */
  index?: number;
}

/** What each kind of part is called (the heading of its own pane), its kind tag, and the section of the foundation's pane it belongs to. */
export const FOUNDATION_PART_KINDS: Record<FoundationPartKind, { label: string; tag: string; section: string }> = {
  "slab": { label: "Slab", tag: "Slab", section: "fd-slab" },
  "thickened-edge": { label: "Thickened Edge", tag: "Slab", section: "fd-thickened" },
  "wall": { label: "Foundation Wall", tag: "Wall", section: "fd-wall" },
  "footing": { label: "Perimeter Footing", tag: "Footing", section: "fd-footings" },
  "interior-footing": { label: "Interior Footing", tag: "Footing", section: "fd-footings" },
  "pad": { label: "Footing Pad", tag: "Footing", section: "fd-footings" },
  "pier": { label: "Pier", tag: "Support", section: "fd-piers" },
  "beam": { label: "Beam", tag: "Support", section: "fd-piers" },
  "ground": { label: "Crawlspace Floor", tag: "Ground", section: "fd-crawlspace" },
  "section": { label: "Pavement Section", tag: "Pavement", section: "fd-pavement" },
  "vent": { label: "Foundation Vent", tag: "Vent", section: "fd-crawlspace" },
  "well": { label: "Window Well", tag: "Well", section: "fd-access" },
  "edge": { label: "Footprint Edge", tag: "Edge", section: "fd-footprint" },
};

const isKind = (s: string): s is FoundationPartKind => Object.hasOwn(FOUNDATION_PART_KINDS, s);
const whole = (s: string | undefined): number | null => (s !== undefined && /^\d+$/.test(s) ? Number(s) : null);

/** Read a part's name; null for a name that is not a foundation part. */
export function parseFoundationPart(name: string | null | undefined): FoundationPart | null {
  if (!name) return null;
  const [kind, ...rest] = name.split(":");
  if (!isKind(kind)) return null;
  switch (kind) {
    case "slab": case "thickened-edge": case "ground":
      return rest.length ? null : { kind };
    case "wall": case "footing": case "edge":
      return rest.length === 1 && rest[0] ? { kind, edgeId: rest[0] } : null;
    case "interior-footing": case "pad": case "pier": case "beam": case "well":
      return rest.length === 1 && rest[0] ? { kind, id: rest[0] } : null;
    case "section": {
      const n = whole(rest[0]);
      return rest.length === 1 && n !== null ? { kind, index: n } : null;
    }
    case "vent": {
      const n = whole(rest[1]);
      return rest.length === 2 && rest[0] && n !== null ? { kind, edgeId: rest[0], index: n } : null;
    }
  }
}

/** The name of a part (the inverse of parseFoundationPart). */
export function foundationPartName(part: FoundationPart): string {
  switch (part.kind) {
    case "slab": case "thickened-edge": case "ground": return part.kind;
    case "wall": case "footing": case "edge": return `${part.kind}:${part.edgeId}`;
    case "interior-footing": case "pad": case "pier": case "beam": case "well": return `${part.kind}:${part.id}`;
    case "section": return `section:${part.index}`;
    case "vent": return `vent:${part.edgeId}:${part.index}`;
  }
}
