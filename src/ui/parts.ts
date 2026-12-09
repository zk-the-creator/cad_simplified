// The parts of a wall that can be shown on their own in the Property Inspector: its two faces, the layers of
// its assembly and the members of its framing. A part is named by a string (the editor's selectedPart):
//   "face:interior" | "face:exterior"   a face
//   "layer:<n>"                         the n-th layer of wallLayers(wall), 0 = the exterior-most
//   "framing:<n>"                       the n-th member of framingLayout(wall, openingsOn(doc, wall.id))
// Everything here is pure: reading a part's name, its heading, and the figures its Details section reports.
import type { BuildingDocument, WallElement, WallFaceRole, WallLayer } from "../document/types";
import { wallLayers } from "../document/assemblies";
import { HEADER_DEPTHS, STUD_SIZES } from "../document/wallTypes";
import { openingsOn } from "../document/host";
import { framingLayout, type FramingMember, type FramingRole } from "../geometry/framing";

export type WallPart =
  | { kind: "face"; role: WallFaceRole }
  | { kind: "layer"; index: number }
  | { kind: "framing"; index: number };

/** For each kind of part: the tag beside its heading, and the section of the wall's pane it is a part of (where the link back leads). */
export const PART_KINDS: Record<WallPart["kind"], { tag: string; section: string }> = {
  face: { tag: "Face", section: "faces" },
  layer: { tag: "Layer", section: "assembly" },
  framing: { tag: "Framing", section: "framing" },
};

export const FACE_TITLES: Record<WallFaceRole, string> = { interior: "Interior Face", exterior: "Exterior Face" };

/** What each framing member is called, one and several. */
export const FRAMING_ROLE_LABELS: Record<FramingRole, { one: string; many: string }> = {
  "bottom-plate": { one: "Bottom Plate", many: "Bottom Plates" },
  "top-plate": { one: "Top Plate", many: "Top Plates" },
  "stud": { one: "Stud", many: "Studs" },
  "king-stud": { one: "King Stud", many: "King Studs" },
  "jack-stud": { one: "Jack Stud", many: "Jack Studs" },
  "header": { one: "Header", many: "Headers" },
  "rough-sill": { one: "Rough Sill", many: "Rough Sills" },
  "cripple": { one: "Cripple", many: "Cripples" },
  "blocking": { one: "Blocking", many: "Blocking" },
};

export const partName = (part: WallPart): string => (part.kind === "face" ? `face:${part.role}` : `${part.kind}:${part.index}`);

/** Read a part's name; null for anything that is not one (a wainscot's "cap" is a part of a trim run, not of the wall). */
export function parsePart(name: string | null | undefined): WallPart | null {
  const match = /^(face|layer|framing):(.+)$/.exec(name ?? "");
  if (!match) return null;
  const [, kind, rest] = match;
  if (kind === "face") return rest === "interior" || rest === "exterior" ? { kind, role: rest } : null;
  return /^\d+$/.test(rest) ? { kind: kind as "layer" | "framing", index: Number(rest) } : null;
}

/** The wall's framing members, in the order the parts are numbered. */
export const framingMembers = (doc: BuildingDocument, wall: WallElement): FramingMember[] => framingLayout(wall, openingsOn(doc, wall.id));

/** The layer or member a part names, or null when the wall has no such part (any more). */
export function layerOf(wall: WallElement, part: WallPart): WallLayer | null {
  return part.kind === "layer" ? wallLayers(wall)[part.index] ?? null : null;
}
export function memberOf(doc: BuildingDocument, wall: WallElement, part: WallPart): FramingMember | null {
  return part.kind === "framing" ? framingMembers(doc, wall)[part.index] ?? null : null;
}

/** A layer's name as its heading shows it: the size at its front goes ("1/2 in OSB sheathing and house wrap" -> "OSB sheathing and house wrap"), since the thickness is a row of its own. */
export const layerShortName = (layer: WallLayer): string => layer.name.replace(/^\d+(?:\/\d+)?(?:\.\d+)?\s*in\s+/i, "");

/** The heading of a part: "Interior Face", "Layer 2 - OSB sheathing", "King Stud". Null when the wall has no such part. */
export function partTitle(doc: BuildingDocument, wall: WallElement, part: WallPart): string | null {
  if (part.kind === "face") return FACE_TITLES[part.role];
  if (part.kind === "layer") {
    const layer = layerOf(wall, part);
    return layer ? `Layer ${part.index + 1} - ${layerShortName(layer)}` : null;
  }
  const member = memberOf(doc, wall, part);
  return member ? FRAMING_ROLE_LABELS[member.role].one : null;
}

/** Where a layer sits across the wall: from / to, measured from the exterior face. */
export function layerSpan(layers: WallLayer[], index: number): { from: number; to: number } {
  const from = layers.slice(0, index).reduce((sum, l) => sum + l.thickness, 0);
  return { from, to: from + (layers[index]?.thickness ?? 0) };
}

/** Which one of its role a member is: the 3rd of 9 studs (counted in layout order). */
export function memberOrdinal(members: FramingMember[], index: number): { nth: number; of: number } {
  const role = members[index]?.role;
  return { nth: members.slice(0, index + 1).filter((m) => m.role === role).length, of: members.filter((m) => m.role === role).length };
}

/** The framing by role, in the order the roles first appear: how many of each, and the first one's part name. */
export function memberGroups(members: FramingMember[]): { role: FramingRole; count: number; part: string }[] {
  const groups = new Map<FramingRole, { role: FramingRole; count: number; part: string }>();
  members.forEach((m, index) => {
    const group = groups.get(m.role);
    if (group) group.count++; else groups.set(m.role, { role: m.role, count: 1, part: partName({ kind: "framing", index }) });
  });
  return [...groups.values()];
}

/**
 * A member's nominal size, as lumber is sold: the wall's stud size ("2x4") for everything cut from the stud
 * stock; a header by its own setting ("2x10 doubled"), unless it was cut down to fit under the plates.
 */
export function nominalSize(wall: WallElement, member: FramingMember): string {
  const stud = wall.framing.studSize;
  if (member.role !== "header") return stud;
  const header = wall.framing.opening.header;
  const full = HEADER_DEPTHS[header];
  if (full !== undefined && Math.abs(full - member.width) < 1e-6) return header === "LVL" ? "LVL" : header;
  // a niche's flat header, or a header with less room than its setting asks for
  return Math.abs(member.width - (STUD_SIZES[stud]?.width ?? 0)) < 1e-6 ? `flat ${stud}` : `${header} (cut to fit)`;
}
