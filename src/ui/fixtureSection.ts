// Property Inspector > Fixtures & Services: the outlets, switches, lights and plumbing outlets mounted on
// the wall, grouped by the system they belong to. The wall supplies the mount location and the face; the
// electrical or plumbing system owns the connection and the route.
import type { FixtureElement, SystemType, WallElement } from "../document/types";
import { FIXTURE_TYPES } from "../document/fixtures";
import { hostedOn } from "../document/host";
import { displayName } from "../document/document";
import { SYSTEM_LABELS } from "../document/schema";
import { FIXTURE_FIELDS } from "./fixtureFields";
import { flagOf, problemNotes } from "./openingSection";
import type { Kit } from "./kit";

const SYSTEMS: SystemType[] = ["electrical", "plumbing"];

export function fixturesSection(kit: Kit, wall: WallElement): HTMLElement {
  const { doc } = kit.editor;
  const fixtures = hostedOn(doc, wall.id).filter((e): e is FixtureElement => e.kind === "fixture");
  const problems = kit.problems();
  const parts: Node[] = [];
  for (const system of SYSTEMS) {
    const mine = fixtures.filter((f) => f.system === system);
    if (!mine.length) continue;
    parts.push(kit.subsection(`fixtures-${system}`, SYSTEM_LABELS[system] ?? system, mine.map((f) =>
      kit.item(f.id, displayName(f), () => fixtureContent(kit, wall, f), { flag: flagOf(problems, f.id), tag: fixtureTag(f) }))));
  }
  if (!fixtures.length) parts.push(kit.note("No fixtures. With the wall selected, press Alt twice in the Wall Tool to place one."));
  // What the fixtures make of the wall: hot when it hosts an electrical fixture, wet when it hosts a plumbing one.
  const from = "Follows from the fixtures on the wall";
  parts.push(kit.subsection("fixtures-services", "Services in This Wall", [kit.rows([
    ["Power", kit.fixedField(wall.hot ? "Hot" : "Cold", "Power", `${from}: hot when it hosts an electrical fixture`), "read-only"],
    ["Water", kit.fixedField(wall.wet ? "Wet" : "Dry", "Water", `${from}: wet when it hosts a plumbing fixture`), "read-only"],
  ]), kit.note("Placing a fixture marks its wall: hot for an electrical fixture, wet for a plumbing one.")]));
  parts.push(kit.note("The route (wiring, piping) belongs to the system, which comes later."));
  return kit.collapsible("fixtures", "Fixtures & Services", parts);
}

/** Everything inside a fixture's item: what the rules found, then its fields. */
export function fixtureContent(kit: Kit, wall: WallElement, fixture: FixtureElement): Node[] {
  return [...problemNotes(kit, kit.problems(), fixture.id), kit.fieldRows([fixture], FIXTURE_FIELDS, { doc: kit.editor.doc, wall })];
}

/** The fixture's type beside its name - unless the name already says it. */
export function fixtureTag(fixture: FixtureElement): string | undefined {
  const label = FIXTURE_TYPES[fixture.fixtureType]?.label ?? fixture.fixtureType;
  return displayName(fixture).toLowerCase().includes(label.toLowerCase()) ? undefined : label;
}
