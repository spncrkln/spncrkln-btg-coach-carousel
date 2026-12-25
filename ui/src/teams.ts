/* Matching a school or team name, however it was written, to the ESPN team list. */
export type Team = { id: string; league: string; div: string; logo?: string; dark?: string; color?: string; label: string; names: string[] }

export const norm = (s: unknown) => " " + String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
  .replace(/&amp;|&/g, " and ").replace(/[’'`ʻ‘]/g, "").replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim() + " ";
const ALIAS: Record<string, string> = {
  "unc": "north carolina", "north carolina state": "nc state", "pitt": "pittsburgh", "southern california": "usc",
  "miami fl": "miami", "miami florida": "miami", "miami ohio": "miami oh", "connecticut": "uconn", "umass": "massachusetts",
  "fiu": "florida international", "fau": "florida atlantic", "central florida": "ucf", "louisiana state": "lsu",
  "brigham young": "byu", "texas christian": "tcu", "southern methodist": "smu", "army west point": "army",
  "west point": "army", "naval academy": "navy", "wvu": "west virginia", "ole miss": "ole miss", "mississippi": "ole miss",
  "louisiana lafayette": "louisiana", "ul lafayette": "louisiana", "louisiana monroe": "ul monroe", "ulm": "ul monroe",
  "southern mississippi": "southern miss", "app state": "appalachian state", "sam houston state": "sam houston",
  "cal": "california", "cal berkeley": "california", "berkeley": "california", "uc berkeley": "california",
  "virginia military institute": "vmi", "north carolina central": "nc central", "nccu": "nc central",
  "north carolina a and t": "north carolina a and t", "nc a and t": "north carolina a and t", "ut martin": "ut martin",
  "tennessee martin": "ut martin", "uta": "ut arlington", "utep": "utep", "uab": "uab", "utsa": "utsa", "unlv": "unlv",
  "nevada las vegas": "unlv", "hawaii": "hawaii", "texas am": "texas a and m", "tamu": "texas a and m",
  "penn st": "penn state", "ohio st": "ohio state", "virginia tech hokies": "virginia tech",
  "oak": "las vegas raiders", "oakland raiders": "las vegas raiders", "sd": "los angeles chargers", "san diego chargers": "los angeles chargers",
  "stl": "los angeles rams", "st louis rams": "los angeles rams", "was": "washington commanders", "redskins": "washington commanders",
  "washington redskins": "washington commanders", "washington football team": "washington commanders", "jac": "jax",
  "arz": "ari", "houston oilers": "tennessee titans", "baltimore colts": "indianapolis colts",
};

let map = new Map<string, Team>()
const cache = new Map<string, Team | null>()
const RANK: Record<string, number> = { NFL: 4, FBS: 3, FCS: 2, Other: 1 }

export function setTeams(teams: Team[]) {
  map = new Map()
  cache.clear()
  for (const t of teams) for (const n of t.names) {
    const k = norm(n).trim(), ex = map.get(k)
    if (k && (!ex || RANK[t.div] > RANK[ex.div])) map.set(k, t)
  }
}

/** Forgiving, for logos and levels. */
export function findTeam(name?: string | null): Team | null {
  if (!name || !map.size) return null
  if (cache.has(name)) return cache.get(name)!
  const base = norm(name.replace(/\(([^)]*)\)/g, ' $1 ')).trim()
  const s = base.replace(/\b(the|university|univ|of|college)\b/g, ' ').replace(/\s+/g, ' ').trim()
  const tries = [base, ALIAS[base], s, ALIAS[s]]
  if (/^st /.test(s)) tries.push(s.replace(/^st /, 'saint '))
  if (/ st$/.test(s)) tries.push(s.replace(/ st$/, ' state'))
  tries.push(base.split(' ').slice(0, -1).join(' ')) // drop a trailing nickname like "Florida State Seminoles"
  const k = tries.find((x) => x && map.has(x))
  const hit = k ? map.get(k)! : null
  cache.set(name, hit)
  return hit
}

/** Exact, for anything that ends up in the tracker. */
export function strictTeam(name?: string | null): Team | null {
  if (!name) return null
  const base = norm(name.replace(/[()]/g, ' ')).trim()
  const bare = base.replace(/^the /, '').replace(/^university of /, '').replace(/ university$/, '')
  const k = [base, ALIAS[base], bare, ALIAS[bare], bare.replace(/ st$/, ' state')].find((x) => x && map.has(x))
  return k ? map.get(k)! : null
}

export function sameTeam(a?: string | null, b?: string | null) {
  if (!a || !b) return false
  if (norm(a).trim() === norm(b).trim()) return true
  const p = strictTeam(a)
  return !!p && p === strictTeam(b)
}

export const levelOf = (m: { to_team?: string | null; from_team?: string | null }) => (findTeam(m.to_team) || findTeam(m.from_team))?.div || 'Other'

/** Some tracker rows are typed in all caps. MICHIGAN reads as Michigan, LSU stays LSU. */
export const nice = (n?: string | null) => (n && n.length > 4 && /^[A-Z .&]+$/.test(n) ? findTeam(n)?.names.find((x) => x !== n && x.toLowerCase() === n.toLowerCase()) || n.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) : n || '')
