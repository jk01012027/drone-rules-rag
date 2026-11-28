// Query expansion with a domain thesaurus (shared by local search AND the Edge Function).
//
// Problem it solves — vocabulary mismatch: pilots say "drone", "license", "spotter",
// "for fun"; the regulations say "small unmanned aircraft", "remote pilot certificate",
// "visual observer", "limited recreational operations". Keyword search can't bridge
// that; embeddings bridge it only partly. A small hand-written thesaurus is the
// cheapest, fastest, most debuggable fix (zero latency, zero cost, no LLM).
//
// Alternatives (see docs/RAG-GUIDE.md): LLM query rewriting, HyDE (embed a
// hypothetical answer), multi-query. Those generalise better but add a model call.
//
// WARNING (overfitting): it is easy to keep adding entries until your eval set is
// perfect. That's why eval/holdout.json exists — questions written *after* this list,
// never used to tune it. Watch the holdout score, not just the golden score.
const THESAURUS: [RegExp, string][] = [
  [/\b(drones?|quad(copter)?s?|uavs?|uas)\b/i, "small unmanned aircraft"],
  [/\b(licen[cs]e[sd]?|cert|certified|part 107 card)\b/i, "remote pilot certificate"],
  [/\bspotters?\b/i, "visual observer"],
  [/\b(fun|hobby|hobbyists?|recreation(al|ally)?|for pleasure)\b/i, "limited recreational operations 44809 community-based"],
  [/\b(registration number|registration|register|tail number)\b/i, "registration unique identifier marking"],
  [/\b(tfrs?|stadium|wildfire)\b/i, "temporary flight restrictions notice to airmen"],
  [/\b(sunset|sunrise|dark|night|nighttime|dusk|twilight)\b/i, "night civil twilight anti-collision lighting"],
  [/\b(crowds?|people|persons?|spectators?|bystanders?)\b/i, "operation over human beings"],
  [/\b(car|truck|driving|boat|vehicles?)\b/i, "moving vehicle"],
  [/\b(beer|drinks?|drinking|alcohol|drunk|marijuana|drugs?)\b/i, "alcohol beverage drug"],
  [/\b(crash(ed|es)?|accidents?|hurt|injur(y|ed|ies)|damage)\b/i, "accident report serious injury"],
  [/\b(how high|altitude|ceiling|400 ?f(ee)?t)\b/i, "altitude above ground level"],
  [/\b(speed|fast|mph|knots)\b/i, "groundspeed miles per hour"],
  [/\b(weather|visibility|clouds?|fog)\b/i, "flight visibility distance from clouds"],
  [/\b(airports?|class [bcde]|controlled airspace|laanc)\b/i, "airspace authorization air traffic control"],
  [/\bwaive(r|rs|d)?\b/i, "waiver list of regulations subject to waiver"],
  [/\b(remote ?id|rid|broadcast)\b/i, "remote identification broadcast module"],
  [/\b(swarm|fleet|multiple drones|two drones|three drones)\b/i, "multiple small unmanned aircraft"],
  [/\b(police|officer|cops?|law enforcement)\b/i, "law enforcement present certificate upon request"],
  [/\b(pre-?flight|check before|inspect(ion)?)\b/i, "preflight inspection condition for safe operation"],
  [/\b(moved|move|address|new house)\b/i, "change of address"],
  [/\b(fail(ed)?|retake|retest)\b/i, "retesting after failure knowledge test"],
  [/\b(maintenance|maintain|repairs?)\b/i, "maintenance inspection recordkeeping"],
  [/\b(how old|age|minimum age|teenager|kid)\b/i, "eligibility years of age"],
  [/\b(helicopters?|planes?|airplanes?|manned aircraft)\b/i, "right-of-way yield manned aircraft"],
  [/\b(deliver(y|ies)?|package|payload)\b/i, "carriage of property"],
];

/** Returns the extra terms to append to a query (empty string if none matched). */
export function expansionTerms(query: string): string {
  const extra = THESAURUS.filter(([re]) => re.test(query)).map(([, t]) => t);
  return [...new Set(extra)].join(" ");
}

export function expandQuery(query: string): string {
  const extra = expansionTerms(query);
  return extra ? `${query} ${extra}` : query;
}
