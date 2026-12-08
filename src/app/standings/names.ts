import { createHash } from "node:crypto";

/** One-word stand-in names for the standings, so nobody's real name is shown. */
const WORDS = [
  "Kingfisher", "Comet", "Lotus", "Monsoon", "Tiger", "Falcon", "Mango", "Ferry", "Cobra", "Lantern",
  "Meteor", "Jackfruit", "Heron", "Thunder", "Banyan", "Otter", "Nebula", "Saffron", "Dolphin", "Orbit",
  "Firefly", "Glacier", "Hornbill", "Jasmine", "Kestrel", "Lynx", "Magpie", "Nimbus", "Osprey", "Panther",
  "Quasar", "Raven", "Sparrow", "Typhoon", "Viper", "Walrus", "Zephyr", "Avalanche", "Bison", "Cyclone",
  "Dynamo", "Eclipse", "Fennec", "Gecko", "Harbor", "Ibis", "Jaguar", "Koel", "Lagoon", "Mongoose",
  "Nova", "Oriole", "Pelican", "Quokka", "Rocket", "Shalik", "Tempest", "Uranus", "Vortex", "Wombat",
  "Yak", "Zebra", "Atlas", "Boson",
];

/**
 * A name per user id, the same every time for the same `round` (the sprint), and a
 * fresh set next round so names can't be followed from sprint to sprint. Two people
 * never share a name while there are more words than people.
 */
export function standInNames(ids: string[], round: string): Map<string, string> {
  const hash = (id: string) => createHash("sha256").update(`${round}:${id}`).digest().readUInt32BE(0);
  const taken = new Set<string>();
  const names = new Map<string, string>();
  // In hash order, so who gets bumped on a clash doesn't depend on the order the ids came in.
  for (const id of [...ids].sort((a, b) => hash(a) - hash(b) || a.localeCompare(b))) {
    let i = hash(id) % WORDS.length;
    for (let tries = 0; taken.has(WORDS[i]) && tries < WORDS.length; tries++) i = (i + 1) % WORDS.length;
    const word = taken.has(WORDS[i]) ? `${WORDS[i]} ${taken.size}` : WORDS[i];
    taken.add(word);
    names.set(id, word);
  }
  return names;
}
