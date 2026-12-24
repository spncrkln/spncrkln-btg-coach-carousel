// Decides whether two team names mean the same team. Exact after cleanup and aliases, never "contains":
// Michigan is not Western Michigan, and Washington is not Washington State.
import { norm } from "./names.mjs";

const ALIAS = {
  "unc": "north carolina", "north carolina state": "nc state", "n c state": "nc state", "pitt": "pittsburgh", "southern california": "usc",
  "miami fl": "miami", "miami florida": "miami", "miami fla": "miami", "miami ohio": "miami oh", "connecticut": "uconn", "umass": "massachusetts",
  "fiu": "florida international", "fau": "florida atlantic", "central florida": "ucf", "south florida": "usf", "louisiana state": "lsu",
  "brigham young": "byu", "texas christian": "tcu", "southern methodist": "smu", "army west point": "army",
  "west point": "army", "naval academy": "navy", "wvu": "west virginia", "mississippi": "ole miss",
  "louisiana lafayette": "louisiana", "ul lafayette": "louisiana", "louisiana monroe": "ul monroe", "ulm": "ul monroe",
  "southern mississippi": "southern miss", "app state": "appalachian state", "sam houston state": "sam houston",
  "cal": "california", "cal berkeley": "california", "berkeley": "california", "uc berkeley": "california",
  "virginia military institute": "vmi", "north carolina central": "nc central", "nccu": "nc central",
  "nc a and t": "north carolina a and t", "tennessee martin": "ut martin", "uta": "ut arlington", "nevada las vegas": "unlv",
  "texas am": "texas a and m", "texas aandm": "texas a and m", "tamu": "texas a and m", "etsu": "east tennessee state", "mtsu": "middle tennessee",
  "middle tennessee state": "middle tennessee", "western kentucky": "wku", "alabama birmingham": "uab", "texas san antonio": "utsa", "texas el paso": "utep",
  "oak": "las vegas raiders", "oakland raiders": "las vegas raiders", "san diego chargers": "los angeles chargers",
  "stl": "los angeles rams", "st louis rams": "los angeles rams", "was": "washington commanders", "washington redskins": "washington commanders",
  "washington football team": "washington commanders", "jac": "jacksonville jaguars", "arz": "arizona cardinals",
};
const RANK = { NFL: 4, FBS: 3, FCS: 2, Other: 1 };

let DIR = new Map();
export function setTeamDirectory(teams) {
  const m = new Map();
  for (const tm of teams || []) for (const n of tm.names || []) {
    const k = clean(n), ex = m.get(k);
    if (k && (!ex || RANK[tm.div] > RANK[ex.div])) m.set(k, tm);
  }
  DIR = m;
}

const clean = (s) => norm(String(s || "").replace(/[()]/g, " ")).trim().replace(/\bhigh school\b/g, "hs").replace(/ football$/, "");

function resolve(name) {
  const base = clean(name);
  const bare = base.replace(/^the /, "").replace(/^university of /, "").replace(/ university$/, "");
  const tries = [base, ALIAS[base], bare, ALIAS[bare], bare.replace(/ st$/, " state")].filter(Boolean);
  for (const k of tries) if (DIR.has(k)) { const tm = DIR.get(k); return "id:" + tm.league + ":" + tm.id; }
  const s = bare.replace(/ st$/, " state");
  return "s:" + (ALIAS[s] || s);
}

export const teamKey = (name) => (clean(name) ? resolve(name) : "");
export const isKnownTeam = (name) => teamKey(name).startsWith("id:");

// Both names given and the same team.
export function strictSame(a, b) {
  if (!clean(a) || !clean(b)) return false;
  const x = teamKey(a), y = teamKey(b);
  if (x === y) return true;
  if (x.startsWith("id:") || y.startsWith("id:")) return false;
  // Small schools: "Mount Vernon HS (OH)" is "Mount Vernon HS", but "Trinity (CT)" is not "Trinity (TX)".
  const paren = /\([^)]*\)/;
  if (paren.test(a) && paren.test(b)) return false;
  return teamKey(String(a).replace(paren, " ")) === teamKey(String(b).replace(paren, " "));
}
// Same team, or one side wasn't reported.
export const sameTeam = (a, b) => !clean(a) || !clean(b) || strictSame(a, b);
