import { SCOOP_PAGES, scoopSitemaps, RSS_FEEDS, MOVE_WORDS, NAMES_PER_QUERY, NAME_QUERIES_PER_SCAN, nameQuery } from "./sources.mjs";
import { buildNameIndex, findCandidates, norm } from "./names.mjs";
import { extractMoves, verifyMove } from "./claude.mjs";
import { getTeams } from "./teams.mjs";
import { setTeamDirectory, isKnownTeam, sameTeam, strictSame } from "./teamnames.mjs";
import { relink } from "./relink.mjs";
import { getRoster, getMoves, setMoves, getMeta, patchMeta, getJSON, setJSON } from "./store.mjs";

const UA = "Mozilla/5.0 (compatible; BTGCoachCarousel/1.0)";
// No cap on how many articles Claude reads. Netlify stops any single background run at 15 min,
// so each run works for up to ~12 min, saves as it goes, then hands leftovers to a fresh run.
const TIME_BUDGET_MS = 12 * 60e3;
const SAVE_EVERY = 8;          // checkpoint moves + seen list every N Claude reads
const CONCURRENCY = 6;
const MAX_CHAIN = 25;          // follow-up runs allowed for one scan (~5 hours of reading)

async function get(url, ms = 25000, retry = true) {
  try { return await getOnce(url, ms); }
  catch (e) {
    // One more try when a site is briefly busy, so a rate limit doesn't skip that batch of coaches.
    if (!retry || !/HTTP (429|5\d\d)/.test(e.message)) throw e;
    await new Promise((r) => setTimeout(r, 6000 + Math.random() * 6000));
    return getOnce(url, ms);
  }
}
async function getOnce(url, ms) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { headers: { "user-agent": UA, accept: "*/*" }, signal: ctl.signal, redirect: "follow" });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.text();
  } finally { clearTimeout(t); }
}

export function decode(s = "") {
  return String(s)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&nbsp;/g, " ").replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}
const strip = (s = "") => decode(s).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const tag = (xml, t) => { const m = xml.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`, "i")); return m ? decode(m[1]).trim() : ""; };

function unwrapLink(u) {
  // Bing wraps article links in a click-tracker; pull out the real URL.
  const m = u.match(/[?&]url=([^&]+)/);
  if (m && /bing\.com/.test(u)) { try { return decodeURIComponent(m[1]); } catch {} }
  return u;
}

export function parseRss(xml, feedName) {
  const items = [];
  for (const m of xml.matchAll(/<item[\s>][\s\S]*?<\/item>/gi)) {
    const it = m[0];
    let title = strip(tag(it, "title"));
    const link = tag(it, "link") || (it.match(/<guid[^>]*>([^<]+)</i) || [])[1] || "";
    const src = strip(tag(it, "source") || tag(it, "News:Source"));
    if (src && title.endsWith(" - " + src)) title = title.slice(0, -(src.length + 3));
    const pub = tag(it, "pubDate");
    items.push({
      url: unwrapLink(link.trim()), title, source: src || feedName, agg: /news\.google\.com|bing\.com/.test(link),
      date: pub ? new Date(pub).toISOString().slice(0, 10) : null,
      text: `${title}. ${strip(tag(it, "description"))}`.slice(0, 2000),
      needsBody: false,
    });
  }
  return items;
}

export function parseScoopListing(html) {
  const out = new Map();
  for (const m of html.matchAll(/href="((?:https:\/\/www\.footballscoop\.com)?\/(20\d\d)\/(\d\d)\/(\d\d)\/([a-z0-9-]+))"/gi)) {
    const path = m[1].replace("https://www.footballscoop.com", "");
    const url = "https://www.footballscoop.com" + path;
    if (out.has(url)) continue;
    out.set(url, {
      url, source: "FootballScoop", date: `${m[2]}-${m[3]}-${m[4]}`,
      title: m[5].replace(/-/g, " "), text: m[5].replace(/-/g, " "), needsBody: true,
    });
  }
  return [...out.values()];
}

// FootballScoop's sitemaps list every story it publishes, unlike its section pages, which only carry a handful of links.
export function parseScoopSitemap(xml) {
  const links = [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => `href="${m[1]}"`).join("\n");
  return parseScoopListing(links);
}

export function parseScoopArticle(html) {
  const og = (p) => (html.match(new RegExp(`<meta[^>]+property="${p}"[^>]+content="([^"]*)"`, "i")) || [])[1];
  const title = decode(og("og:title") || (html.match(/<title>([^<]*)/i) || [])[1] || "");
  const pub = og("article:published_time");
  let body = "";
  const art = html.match(/<article[\s\S]*?<\/article>/i);
  const scope = art ? art[0] : html;
  const ps = [...scope.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)].map((m) => strip(m[1])).filter((p) => p.length > 30);
  body = ps.join("\n");
  if (body.length < 200) body = strip(scope).slice(0, 30000);
  return { title: title.replace(/\s*[-|]\s*FootballScoop.*$/i, ""), date: pub ? pub.slice(0, 10) : null, text: `${title}\n${body}` };
}

// Aggregator items (Google/Bing) are keyed by headline so the same story from both engines is read once.
const keyFor = (it) => it.agg ? "t:" + norm(it.title).trim() : "u:" + it.url;

async function pool(tasks, n) {
  const out = []; let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < tasks.length) { const k = i++; out[k] = await tasks[k]().then((v) => ({ ok: true, v }), (e) => ({ ok: false, e })); } }));
  return out;
}

export async function collect(log, roster, meta) {
  const items = [];
  const jobs = [
    ...SCOOP_PAGES.map((u) => ({ name: `FootballScoop ${u.replace("https://www.footballscoop.com", "") || "/"}`, run: async () => parseScoopListing(await get(u)) })),
    ...scoopSitemaps().map((u) => ({ name: `FootballScoop ${u.split("/").pop()}`, run: async () => parseScoopSitemap(await get(u)) })),
    ...RSS_FEEDS.map((f) => ({ name: f.name, run: async () => parseRss(await get(f.url), f.name) })),
  ];
  // Rotating name searches: a slice of the tracker each scan, wrapping around the whole list.
  const named = roster.filter((c) => c.first && c.last && c.first.length > 1 && c.last.length > 1 && !/[?]/.test(c.first + c.last));
  const batches = Math.ceil(named.length / NAMES_PER_QUERY);
  let cur = (meta.nameCursor || 0) % Math.max(batches, 1);
  const startCur = cur;
  for (let q = 0; q < Math.min(NAME_QUERIES_PER_SCAN, batches); q++) {
    const slice = named.slice(cur * NAMES_PER_QUERY, (cur + 1) * NAMES_PER_QUERY);
    const f = nameQuery(slice);
    jobs.push({ name: f.name, run: async () => parseRss(await get(f.url), f.name) });
    cur = (cur + 1) % batches;
  }
  meta.nameCursor = cur;
  log.nameSearch = `Coach-name searches covered tracker batch ${startCur + 1}–${((cur - 1 + batches) % batches) + 1} of ${batches}`;
  const res = await pool(jobs.map((j) => j.run), 8);
  res.forEach((r, k) => {
    const nm = jobs[k].name;
    if (r.ok) { items.push(...r.v); log.sources[nm] = (log.sources[nm] || 0) + r.v.length; }
    else log.errors.push(`${nm}: ${r.e?.message || r.e}`);
  });
  const uniq = new Map();
  for (const it of items) { if (!it.url) continue; const k = keyFor(it); if (!uniq.has(k)) uniq.set(k, { ...it, key: k }); }
  return [...uniq.values()];
}

// ---------- one card per real-world event ----------
const CAT = { Hired: "arrive", Promoted: "arrive", "Title Change": "arrive", Interim: "arrive",
  Fired: "exit", Resigned: "exit", Retired: "exit", Departed: "exit", "Passed Away": "death" };
const PREC = { Interim: 4, Promoted: 3, Hired: 2, "Title Change": 1, Fired: 4, Retired: 3, Resigned: 2, Departed: 1, "Passed Away": 1 };
const CERT_RANK = { reported: 1, official: 2 };
const CONF_RANK = { low: 0, medium: 1, high: 2 };
const MAX_SOURCES = 40;
const t = (x) => norm(x || "").trim();
const days = (a, b) => Math.abs(Date.parse(a || 0) - Date.parse(b || 0)) / 864e5;
const d10 = (x) => (x ? String(x).slice(0, 10) : null);

// The card's date: the earliest article that reported it as news. Fixed once set, so cards don't jump around.
export function firstReported(m) {
  const src = m.sources || [];
  const news = src.filter((s) => s.news !== false && s.date).map((s) => d10(s.date)).sort();
  const any = src.filter((s) => s.date).map((s) => d10(s.date)).sort();
  return news[0] || any[0] || d10(m.effective_date) || d10(m.found_at);
}

function sameWho(a, b) { return (a.row && b.row) ? a.row === b.row : t(a.coach_name) === t(b.coach_name); }
export function sameEvent(a, b) {
  if (a.id && a.id === b.id) return true;
  if (!sameWho(a, b) || CAT[a.move_type] !== CAT[b.move_type]) return false;
  const c = CAT[a.move_type];
  if (c === "death") return true;
  const gap = days(a.first_reported || firstReported(a), b.first_reported || firstReported(b));
  if (c === "exit") return gap <= 14 || (sameTeam(a.from_team, b.from_team) && gap <= 120);
  return sameTeam(a.to_team, b.to_team) && gap <= 120;
}

function absorb(ex, m) {
  if ((PREC[m.move_type] || 0) > (PREC[ex.move_type] || 0)) ex.move_type = m.move_type;
  const before = ex.sources.length;
  for (const s of m.sources || []) if (!ex.sources.some((x) => x.url === s.url)) ex.sources.push(s);
  ex.source_count = Math.max(ex.source_count || before, before) + (ex.sources.length - before);
  ex.sources.sort((a, b) => String(a.date || "9").localeCompare(String(b.date || "9")));
  if (ex.sources.length > MAX_SOURCES) ex.sources = ex.sources.slice(0, MAX_SOURCES);
  if ((CERT_RANK[m.certainty] ?? 1) > (CERT_RANK[ex.certainty] ?? 1)) ex.certainty = m.certainty;
  if ((CONF_RANK[m.match_confidence] ?? 1) > (CONF_RANK[ex.match_confidence] ?? 1)) { ex.match_confidence = m.match_confidence; ex.match_reason = m.match_reason; }
  for (const k of ["from_team", "from_title", "to_team", "to_title", "summary", "row"]) if (!ex[k] && m[k]) ex[k] = m[k];
  if (m.is_new_development) ex.is_new_development = true;
  if (!ex.effective_date && m.effective_date) ex.effective_date = m.effective_date;
  if (ex.status !== "dismissed" && m.status === "confirmed") ex.status = "confirmed";
  const fr = firstReported(ex);
  if (!ex.first_reported || (fr && fr < ex.first_reported)) ex.first_reported = fr;
  tagMove(ex);
  ex.updated_at = new Date().toISOString();
}

// True when the tracker already shows the result of this move (i.e. it's old news to Spencer).
export function alreadyInTracker(m, coach) {
  if (!coach) return false;
  const c = CAT[m.move_type];
  if (c === "death" || m.move_type === "Interim") return false;
  if (c === "arrive") {
    if (m.move_type === "Hired") return strictSame(m.to_team, coach.current);
    return strictSame(m.to_team, coach.current) && (!t(m.to_title) || t(m.to_title) === t(coach.title));
  }
  return !t(coach.current) || (!!t(m.from_team) && !sameTeam(m.from_team, coach.current));
}
const isRecent = (m) => Date.now() - Date.parse(m.first_reported || m.effective_date || 0) < 30 * 864e5;
// Fixed floor (not a rolling window): moves that happened before this date are pre-tracking history.
// Change it with the BTG_CAROUSEL_SINCE env var (YYYY-MM-DD). Article publish dates are never limited.
const SINCE = () => process.env.BTG_CAROUSEL_SINCE || "2026-09-01";
export const keepMove = (m, coach) =>
  (m.move_type === "Passed Away" || !m.effective_date || m.effective_date >= SINCE()) && // deaths: kept, but pre-floor ones are marked historical

  (!alreadyInTracker(m, coach) || (m.is_new_development === true && isRecent(m)));

// Generic "destinations" like "new coordinator" or "another program" are not teams.
const GENERIC = new RegExp("\\b(" + [
  "new (head )?(coordinator|coach|job|role|position|staff|program|team|school|gig|home|destination)s?",
  "(offensive|defensive|special teams) coordinators?", "coordinators", "hires", "hiring", "rankings?", "ranked",
  "top \\d+", "best", "various", "unknown", "tbd", "to be determined", "undisclosed", "unnamed", "another (school|program|team|job)",
  "elsewhere", "n a", "none", "unspecified", "multiple", "several", "opening", "vacancy", "landing spot",
  "(college|nfl|cfl|power (4|four|5|five)|sec|big ten|acc|big 12) (team|program|school|job)s?",
].join("|") + ")\\b");
export function genericTeam(name, isKnown = isKnownTeam) {
  const x = t(name);
  if (!x) return false;
  if (isKnown(name)) return false;
  return GENERIC.test(x) || x.length < 3;
}

// ---------- corroboration ----------
// A card shows by default only when 2+ different outlets report it, or one primary/major source does.
const MAJOR = /(^|\.)(footballscoop\.com|espn\.com|cbssports\.com|nytimes\.com|theathletic\.com|apnews\.com|si\.com|sports\.yahoo\.com|foxsports\.com|nfl\.com|cfl\.ca|on3\.com|247sports\.com|usatoday\.com|nbcsports\.com|profootballtalk\.nbcsports\.com)$/;
const MAJOR_NAMES = /^(footballscoop|espn|cbs sports|the athletic|associated press|ap news|sports illustrated|yahoo sports|fox sports|nfl com|cfl ca|on3|247sports|usa today|nbc sports|pro football talk)$/;
export function outletOf(s) {
  try {
    const h = new URL(s.url).hostname.replace(/^www\./, "");
    if (!/news\.google\.com|bing\.com/.test(h)) return h;
  } catch {}
  return t(s.source) || "unknown";
}
const isPrimary = (o) => MAJOR.test(o) || MAJOR_NAMES.test(o) || /\.edu$/.test(o) || /athletics|gopack|rolltide|seminoles|goheels/.test(o);
export function isVerified(m) {
  if (m.origin === "manual") return true;
  const outlets = new Set((m.sources || []).filter((s) => s.news !== false).map(outletOf));
  if (outlets.size >= 2) return true;
  return [...outlets].some(isPrimary);
}
export const isHistorical = (m) => m.move_type === "Passed Away" && !!m.effective_date && m.effective_date < SINCE();
const tagMove = (m) => { m.verified = isVerified(m); m.historical = isHistorical(m); m.outlets = new Set((m.sources || []).map(outletOf)).size; return m; };

function newId(m) {
  const base = [m.row, m.move_type, t(m.to_team), t(m.from_team), m.first_reported, Math.random()].join("|");
  let h = 0; for (let i = 0; i < base.length; i++) h = (h * 31 + base.charCodeAt(i)) | 0;
  return "m" + (h >>> 0).toString(36) + Date.now().toString(36).slice(-4);
}

export function buildMove(raw, coach, article, now) {
  const m = {
    row: coach.row, coach_name: `${coach.first} ${coach.last}`.trim(),
    move_type: raw.move_type, certainty: raw.certainty === "official" ? "official" : raw.certainty === "rumored" ? "rumored" : "reported",
    from_team: raw.from_team || (CAT[raw.move_type] !== "arrive" || raw.move_type === "Hired" ? coach.current || null : null),
    from_title: raw.from_title || null, to_team: raw.to_team || null, to_title: raw.to_title || null,
    effective_date: raw.effective_date || article.date || now.slice(0, 10),
    is_new_development: raw.is_new_development === true, same_as: raw.same_as || null,
    summary: raw.summary || "", match_confidence: raw.match_confidence || "medium", match_reason: raw.match_reason || "",
    status: "new", origin: "scan", found_at: now, updated_at: now,
    sources: [{ url: article.url, title: article.title, source: article.source, date: d10(article.date) || now.slice(0, 10), news: raw.is_new_development === true }],
    source_count: 1,
  };
  if (["Promoted", "Title Change", "Interim"].includes(m.move_type) && !m.to_team) m.to_team = m.from_team || coach.current || null;
  if (m.move_type === "Hired" && strictSame(m.from_team, m.to_team)) m.move_type = "Title Change";
  if (CAT[m.move_type] === "death") m.to_team = null;
  m.first_reported = firstReported(m);
  m.id = newId(m);
  return tagMove(m);
}

// Where does this move go? {kind:"merge", target} | {kind:"new"} | {kind:"skip", why}
export function classify(moves, m, coach, ctx) {
  if (raw_rumor(m)) return { kind: "skip", why: "rumor" };
  if (m.same_as) { const tgt = moves.find((x) => x.id === m.same_as && sameWho(x, m)); if (tgt) return { kind: "merge", target: tgt }; }
  const tgt = moves.find((x) => sameEvent(x, m));
  if (tgt) return m.is_new_development ? { kind: "merge", target: tgt } : { kind: "skip", why: "background mention of a logged move" };
  if ((ctx.tombs || []).some((x) => sameEvent(x, m))) return { kind: "skip", why: "you deleted this move" };
  if (!m.is_new_development) return { kind: "skip", why: "background mention" };
  if (CAT[m.move_type] === "arrive" && (m.move_type === "Hired" ? !t(m.to_team) : false)) return { kind: "skip", why: "no destination" };
  if (genericTeam(m.to_team)) return { kind: "skip", why: `generic destination "${m.to_team}"` };
  if (!keepMove(m, coach)) return { kind: "skip", why: "already in tracker / before tracking start" };
  return { kind: "new" };
}
const raw_rumor = (m) => m.certainty === "rumored";

// Commits a batch of found moves onto the LATEST saved list (never a stale copy), honoring deletions.
export function applyFound(latest, found, tombs) {
  for (const f of found) {
    const m = f.move;
    const tgt = (f.targetId && latest.find((x) => x.id === f.targetId)) || latest.find((x) => sameEvent(x, m));
    if (tgt) { absorb(tgt, m); continue; }
    if ((tombs || []).some((x) => sameEvent(x, m))) continue;
    latest.push(m);
  }
  return cleanMoves(latest);
}

// Tidies the saved list: fixes types and dates, and merges cards that describe the same event.
// It NEVER drops a card. Filters (tracker already updated, too old, generic team) only decide whether
// a brand-new card gets created, in classify(). Once a card is saved, only Spencer can remove it.
export function cleanMoves(moves) {
  const list = moves
    .map((m) => {
      const mm = { ...m, sources: [...(m.sources || [])].sort((a, b) => String(a.date || "9").localeCompare(String(b.date || "9"))) };
      if (mm.move_type === "Hired" && strictSame(mm.from_team, mm.to_team)) mm.move_type = "Title Change";
      else if (mm.origin === "scan" && mm.move_type === "Title Change" && t(mm.from_team) && t(mm.to_team) && !strictSame(mm.from_team, mm.to_team)) mm.move_type = "Hired";
      mm.first_reported = mm.first_reported && mm.origin === "manual" ? mm.first_reported : firstReported(mm);
      return mm;
    })
    .sort((a, b) => String(a.first_reported).localeCompare(String(b.first_reported)) || String(a.found_at).localeCompare(String(b.found_at)));
  const out = [];
  for (const mm of list) {
    const ex = out.find((x) => sameEvent(x, mm));
    if (!ex) { out.push(tagMove(mm)); continue; }
    // Dismissing one of two duplicates must not hide the other one.
    if (ex.status === "dismissed" && mm.status !== "dismissed") ex.status = mm.status;
    absorb(ex, mm);
  }
  for (const m of out) tagMove(m);
  return out.sort((a, b) => String(b.first_reported).localeCompare(String(a.first_reported)) || String(b.found_at).localeCompare(String(a.found_at)));
}

// Cards first reported before this date move to the "Past seasons" filter once the date arrives. They are never deleted.
// Change it with the BTG_CAROUSEL_NEXT_SEASON env var (YYYY-MM-DD).
export const NEXT_SEASON = () => process.env.BTG_CAROUSEL_NEXT_SEASON || "2027-09-01";
export const isPastSeason = (m, today = new Date().toISOString().slice(0, 10)) =>
  today >= NEXT_SEASON() && String(m.first_reported || firstReported(m)) < NEXT_SEASON();

export const tombstoneOf = (m) => ({ id: m.id, row: m.row, coach_name: m.coach_name, move_type: m.move_type, from_team: m.from_team, to_team: m.to_team, first_reported: m.first_reported || firstReported(m), card: m, deleted_at: new Date().toISOString() });

// Full scan: gather headlines, keep coaching-related ones, find roster names, ask Claude, save moves.
// opts.chain = how many follow-up runs came before this one.
export async function runScan(trigger = "manual", opts = {}) {
  const t0 = Date.now();
  const startedAt = new Date(t0).toISOString();
  const chain = opts.chain || 0;
  const meta = await getMeta();
  if (meta.scanning && Date.now() - Date.parse(meta.scanning.startedAt) < 14.5 * 60e3) return { skipped: "A scan is already running" };
  const scanning = { startedAt, trigger, chain, stage: chain ? `Continuing (part ${chain + 1})` : "Collecting headlines" };
  await patchMeta({ scanning });

  const log = { startedAt, trigger, chain, sources: {}, errors: [], rejected: [], skips: {}, collected: 0, newItems: 0, relevant: 0, withCandidates: 0, claudeCalls: 0, verifyCalls: 0, newMoves: 0, updatedMoves: 0, remaining: 0 };
  try {
    // A copy of every card is kept for each day of the last week.
    if (!chain) await setJSON("backup-" + ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][new Date().getUTCDay()], { savedAt: startedAt, moves: await getMoves() });
    const rosterDoc = await getRoster();
    const roster = rosterDoc.coaches;
    const idx = buildNameIndex(roster);
    try { setTeamDirectory((await getTeams()).teams); } catch (e) { log.errors.push("Team list: " + e.message); }
    const seen = await getJSON("seen", {});
    // Leftovers from an earlier run that ran out of time are read first, then fresh headlines.
    const backlog = await getJSON("backlog", []);
    // Follow-up runs only work through the backlog; the first run of a scan collects fresh headlines.
    const all = chain ? [] : await collect(log, roster, meta);
    if (!chain) await patchMeta({ nameCursor: meta.nameCursor });
    log.collected = all.length;
    const keys = new Set();
    const fresh = [...backlog, ...all].filter((it) => !seen[it.key] && !keys.has(it.key) && keys.add(it.key));
    log.newItems = fresh.length;
    const relevant = fresh.filter((it) => it.needsBody || MOVE_WORDS.test(it.title + " " + it.text));
    log.relevant = relevant.length;

    await patchMeta({ scanning: { ...scanning, stage: `Reading ${relevant.length} articles` } });
    // Working view = latest saved cards + cards found this run. Saves always re-read the latest list first,
    // so deletes/confirms made while a scan runs are never overwritten.
    let snapshot = await getMoves();
    let tombs = await getJSON("deleted", []);
    let pending = [];
    const now = new Date().toISOString();
    let saving = Promise.resolve();
    const checkpoint = () => (saving = saving.then(async () => {
      const batch = pending; pending = [];
      tombs = await getJSON("deleted", []);
      // If a new tracker was uploaded while this scan was running, point these moves at the new rows.
      const nowRoster = await getRoster();
      if (nowRoster.updatedAt !== rosterDoc.updatedAt) relink(batch.map((p) => p.move), nowRoster.coaches, roster);
      const latest = applyFound(await getMoves(), batch, tombs);
      await Promise.all([setMoves(latest), setJSON("seen", seen)]);
      snapshot = [...latest, ...pending.map((p) => p.move)];
    }).catch((e) => log.errors.push("Save: " + e.message)));
    const skip = (why) => { log.skips[why] = (log.skips[why] || 0) + 1; };

    let i = 0, stopped = false;
    const worker = async () => {
      while (i < relevant.length && !stopped) {
        if (Date.now() - t0 > TIME_BUDGET_MS) { stopped = true; break; }
        const it = relevant[i++];
        try {
          if (it.needsBody) {
            const a = parseScoopArticle(await get(it.url));
            it.title = a.title || it.title; it.text = a.text || it.text; it.date = a.date || it.date; it.needsBody = false;
          }
          const cands = findCandidates(it.title + "\n" + it.text, idx);
          if (!cands.length) { seen[it.key] = now; continue; }
          log.withCandidates++;
          log.claudeCalls++;
          const loggedFor = (row) => snapshot.filter((x) => x.row === row && x.status !== "dismissed").slice(0, 8);
          const found = await extractMoves(it, cands, loggedFor);
          for (const raw of found) {
            const coach = cands.find((c) => c.row === Number(raw.row));
            if (!coach) continue;
            let m = buildMove(raw, coach, it, now);
            let c = classify(snapshot, m, coach, { tombs });
            if (c.kind === "new") {
              log.verifyCalls++;
              const v = await verifyMove(it, m, coach);
              if (v.verdict !== "accept") { log.rejected.push(`${m.coach_name} (${m.move_type} ${m.from_team || "?"} → ${m.to_team || "-"}): ${v.reason}`); skip("rejected by fact-check"); continue; }
              m = buildMove({ ...raw, ...Object.fromEntries(Object.entries(v).filter(([k, val]) => ["move_type", "from_team", "from_title", "to_team", "to_title", "certainty"].includes(k) && val !== undefined)) }, coach, it, now);
              c = classify(snapshot, m, coach, { tombs });
              if (c.kind === "skip") { skip(c.why); continue; }
            }
            if (c.kind === "skip") { skip(c.why); continue; }
            if (c.kind === "merge") { pending.push({ move: m, targetId: c.target.id }); absorb(c.target, m); log.updatedMoves++; }
            else { pending.push({ move: m }); snapshot.push(m); log.newMoves++; }
          }
          seen[it.key] = now;
          if (log.claudeCalls % SAVE_EVERY === 0) checkpoint();
        } catch (e) {
          log.errors.push(`${it.title.slice(0, 60)}: ${e.message}`);
          if (/API_KEY|Claude API 40[13]/.test(e.message)) { stopped = true; }
        }
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    checkpoint();
    await saving;

    // Irrelevant headlines are marked seen; unread relevant ones become the backlog for the next run.
    for (const it of fresh) if (!relevant.includes(it)) seen[it.key] = now;
    const left = relevant.filter((it) => !seen[it.key]).slice(0, 2000)
      .map(({ url, title, source, date, text, needsBody, key, agg }) => ({ url, title, source, date, text: (text || "").slice(0, 30000), needsBody, key, agg }));
    log.remaining = left.length;
    const cutoff = Date.now() - 400 * 864e5; // long memory so deep FootballScoop pages are never re-read
    for (const k of Object.keys(seen)) if (Date.parse(seen[k]) < cutoff) delete seen[k];
    await Promise.all([setJSON("seen", seen), setJSON("backlog", left)]);
  } catch (e) {
    log.errors.push(e.message);
  }
  log.finishedAt = new Date().toISOString();
  log.errors = log.errors.slice(0, 40);
  log.rejected = log.rejected.slice(0, 60);
  await patchMeta({ scanning: undefined, lastScan: log, runs: [log, ...((await getMeta()).runs || [])].slice(0, 50) });
  log.continue = log.remaining > 0 && chain < MAX_CHAIN && !log.errors.some((e) => /API_KEY|Claude API 40[13]/.test(e));
  return log;
}
