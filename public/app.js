/* BTG Coach Carousel dashboard */
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const TYPE_COLOR = {
  Hired: "--hired", Promoted: "--promoted", "Title Change": "--title", Interim: "--interim", Fired: "--fired",
  Resigned: "--resigned", Retired: "--retired", Departed: "--departed", "Passed Away": "--passed",
};
const cvar = (t) => `var(${TYPE_COLOR[t] || "--muted"})`;

const S = {
  moves: [], meta: {}, roster: { coaches: [] }, types: [], teams: null,
  q: "", typeOn: new Set(), level: "", status: "active", sort: "date-desc",
  view: localGet("view") || "cards",
};
function localGet(k) { try { return localStorage.getItem("btgcc:" + k); } catch { return null; } }
function localSet(k, v) { try { localStorage.setItem("btgcc:" + k, v); } catch {} }

/* ---------- team logos ---------- */
const norm = (s) => " " + String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
  .replace(/&amp;|&/g, " and ").replace(/[’'`ʻ‘]/g, "").replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim() + " ";
const ALIAS = {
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
let TEAM_MAP = null;
function buildTeamMap(teams) {
  const rank = { NFL: 4, FBS: 3, FCS: 2, Other: 1 };
  const m = new Map();
  for (const t of teams) for (const n of t.names) {
    const k = norm(n).trim(); if (!k) continue;
    const ex = m.get(k);
    if (!ex || rank[t.div] > rank[ex.div]) m.set(k, t);
  }
  TEAM_MAP = m;
}
const teamCache = new Map();
function findTeam(name) {
  if (!name || !TEAM_MAP) return null;
  if (teamCache.has(name)) return teamCache.get(name);
  const base = norm(name.replace(/\(([^)]*)\)/g, " $1 ")).trim();
  const tries = [base, ALIAS[base]];
  let s = base.replace(/\b(the|university|univ|of|college)\b/g, " ").replace(/\s+/g, " ").trim();
  tries.push(s, ALIAS[s]);
  if (/^st /.test(s)) tries.push(s.replace(/^st /, "saint "), s.replace(/^st /, "st "));
  if (/ st$/.test(s)) tries.push(s.replace(/ st$/, " state"));
  tries.push(base.split(" ").slice(0, -1).join(" ")); // drop a trailing nickname like "Florida State Seminoles"
  let hit = null;
  for (const k of tries) if (k && TEAM_MAP.has(k)) { hit = TEAM_MAP.get(k); break; }
  teamCache.set(name, hit);
  return hit;
}
function hashColor(s) { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) | 0; return `hsl(${Math.abs(h) % 360} 35% 38%)`; }
function initials(s) {
  const w = String(s).replace(/\(.*?\)/g, "").split(/[\s/-]+/).filter((x) => x && !/^(of|the|and|&|university|college)$/i.test(x));
  return (w.length === 1 ? w[0].slice(0, 3) : w.slice(0, 3).map((x) => x[0]).join("")).toUpperCase();
}
function logo(name, cls = "logo") {
  if (!name) return `<div class="mono none">${cls === "logo" ? "No team" : "—"}</div>`;
  const t = findTeam(name);
  const isDark = matchMedia("(prefers-color-scheme: dark)").matches;
  if (t && t.logo) {
    const src = isDark && t.dark ? t.dark : t.logo;
    return cls === "logo"
      ? `<div class="logo"><img src="${esc(src)}" alt="${esc(t.label)}" loading="lazy" onerror="this.parentNode.outerHTML='${esc(monoHtml(name, t.color))}'"></div>`
      : `<img src="${esc(src)}" alt="" loading="lazy" onerror="this.outerHTML='${esc(monoHtml(name, t.color))}'">`;
  }
  return monoHtml(name, t?.color);
}
function monoHtml(name, color) { return `<div class="mono" style="background:${color || hashColor(name)}">${esc(initials(name))}</div>`; }
function levelOf(m) {
  const t = findTeam(m.to_team) || findTeam(m.from_team);
  return t ? t.div : "Other";
}

/* ---------- data ---------- */
async function api(path, opts = {}) {
  const r = await fetch("/api/" + path, { ...opts, headers: { "content-type": "application/json", ...(opts.headers || {}) } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Request failed (${r.status})`);
  return j;
}
async function load() {
  const st = await api("state");
  S.moves = st.moves; S.meta = st.meta || {}; S.roster = st.roster; S.types = st.moveTypes; S.sources = st.sources; S.hasKey = st.hasKey;
  S.sids = st.sids || [];
  S.byRow = new Map(S.roster.coaches.map((c) => [c.row, c]));
  render();
  return st;
}
async function loadTeams() {
  try { const t = await api("teams"); S.teams = t.teams; buildTeamMap(t.teams); teamCache.clear(); render(); }
  catch (e) { console.warn("Logos unavailable:", e.message); }
}

/* ---------- filtering / sorting ---------- */
function filtered() {
  const q = norm(S.q).trim();
  let list = S.moves.filter((m) => {
    const main = m.verified !== false && !m.historical && !m.past;
    if (S.status === "active" && (m.status === "dismissed" || !main)) return false;
    if (S.status === "past" && !m.past) return false;
    if (S.status === "unverified" && (m.past || m.verified !== false || m.historical || m.status === "dismissed")) return false;
    if (S.status === "historical" && !m.historical) return false;
    if (["new", "confirmed"].includes(S.status) && (m.status !== S.status || !main)) return false;
    if (S.status === "dismissed" && m.status !== "dismissed") return false;
    if (S.typeOn.size && !S.typeOn.has(m.move_type)) return false;
    if (S.level && levelOf(m) !== S.level) return false;
    if (q) {
      if (/^\d+$/.test(q)) return String(m.row) === q;
      const hay = norm([m.coach_name, m.from_team, m.to_team, m.from_title, m.to_title, m.summary, m.move_type].join(" "));
      if (!q.split(" ").every((w) => hay.includes(" " + w) )) return false;
    }
    return true;
  });
  const [key, dir] = S.sort.split("-");
  const sgn = dir === "asc" ? 1 : -1;
  const val = {
    date: (m) => dateOf(m), name: (m) => (m.coach_name || "").split(" ").slice(-1)[0] + " " + m.coach_name,
    row: (m) => m.row ?? 1e9, from: (m) => m.from_team || "~", to: (m) => m.to_team || "~", type: (m) => m.move_type,
    title: (m) => m.to_title || m.from_title || "~",
  }[key];
  list.sort((a, b) => {
    const x = val(a), y = val(b);
    const c = typeof x === "number" ? x - y : String(x).localeCompare(String(y));
    return c * sgn || String(b.found_at).localeCompare(String(a.found_at));
  });
  return list;
}

/* ---------- render ---------- */
const dateOf = (m) => m.first_reported || (m.sources || []).map((x) => x.date).filter(Boolean).sort()[0] || m.effective_date || String(m.found_at || "").slice(0, 10);
const fmtShort = (d) => { const x = new Date(String(d).slice(0, 10) + "T12:00:00"); return isNaN(x) ? "" : x.toLocaleDateString(undefined, { month: "short", day: "numeric" }); };
const fmtDate = (d) => { if (!d) return ""; const x = new Date(d.length === 10 ? d + "T12:00:00" : d); return x.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }); };
const fmtTime = (d) => new Date(d).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
function nextScheduled() { const d = new Date(); d.setUTCMinutes(0, 0, 0); d.setUTCHours(Math.floor(d.getUTCHours() / 8) * 8 + 8); return d; }

function render() {
  renderHeader(); renderStats(); renderChips(); renderList(); renderLog();
}
function renderHeader() {
  const r = S.roster;
  $("#rosterLine").innerHTML = `Watching <b>${r.count?.toLocaleString() || 0}</b> coaches from <b>${esc(r.source)}</b>, updated ${fmtDate(r.updatedAt)}`;
  const sc = S.meta.scanning, last = S.meta.lastScan;
  let html = "";
  if (sc) html = `<span class="live">Scanning…</span> ${esc(sc.stage || "")}`;
  else if (last) html = `Last scan ${fmtTime(last.finishedAt || last.startedAt)}, ${last.newMoves} new. Next one around ${fmtTime(nextScheduled())}`;
  else html = `No scans yet. First one around ${fmtTime(nextScheduled())}`;
  $("#scanStatus").innerHTML = html;
  $("#scanBtn").disabled = !!sc;
  const b = $("#banner");
  if (S.hasKey === false) { b.hidden = false; b.innerHTML = `<b>Almost ready.</b> Add <code>BTG_CAROUSEL_ANTHROPIC_API_KEY</code> in Netlify → Site configuration → Environment variables, then redeploy. Scans can't read articles until it's set.`; }
  else b.hidden = true;
}
function renderStatusCounts() {
  const c = (f) => S.moves.filter(f).length;
  const opt = (v, label, n) => { const o = document.querySelector(`#status option[value="${v}"]`); if (o) o.textContent = n === undefined ? label : `${label} (${n})`; };
  opt("unverified", "Unverified, single source", c((m) => m.verified === false && !m.historical && m.status !== "dismissed"));
  opt("past", "Past seasons", c((m) => m.past));
  opt("historical", "Earlier deaths (before tracking)", c((m) => m.historical));
}
function renderStats() {
  renderStatusCounts();
  const act = S.moves.filter((m) => m.status !== "dismissed" && m.verified !== false && !m.historical && !m.past);
  const week = Date.now() - 7 * 864e5;
  const c = (f) => act.filter(f).length;
  const items = [
    ["Moves tracked", act.length, () => { S.typeOn.clear(); S.status = "active"; }],
    ["Last 7 days", c((m) => Date.parse(m.found_at) > week), () => { S.sort = "date-desc"; }],
    ["Needs review", c((m) => m.status === "new"), () => { S.status = "new"; }],
    ["Hired", c((m) => m.move_type === "Hired"), () => { S.typeOn = new Set(["Hired"]); }],
    ["Fired or out", c((m) => ["Fired", "Resigned", "Departed"].includes(m.move_type)), () => { S.typeOn = new Set(["Fired", "Resigned", "Departed"]); }],
    ["Coaches moved", new Set(act.map((m) => m.row || m.coach_name)).size, null],
  ];
  $("#stats").innerHTML = items.map(([l, v, f], i) => { const t = f ? "button" : "div"; return `<${t} class="stat" data-i="${i}"><b>${v}</b><span>${l}</span></${t}>`; }).join("");
  $("#stats").querySelectorAll(".stat").forEach((el) => el.onclick = () => { const f = items[el.dataset.i][2]; if (f) { f(); syncControls(); render(); } });
}
function renderChips() {
  $("#typeChips").innerHTML = S.types.map((t) => `<button class="chip ${S.typeOn.has(t) ? "on" : ""}" aria-pressed="${S.typeOn.has(t)}" data-t="${esc(t)}"><i style="background:${cvar(t)}"></i>${esc(t)}</button>`).join("");
  $("#typeChips").querySelectorAll(".chip").forEach((el) => el.onclick = () => { const t = el.dataset.t; S.typeOn.has(t) ? S.typeOn.delete(t) : S.typeOn.add(t); render(); });
}
const ARROW = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h15M13 6l6 6-6 6"/></svg>`;
const srcA = (s) => `<a href="${esc(s.url)}" target="_blank" rel="noopener"><span>${esc(s.title || s.url)}</span><em>${esc(s.source || "Source")}${s.date ? `, ${esc(fmtShort(s.date))}` : ""}</em></a>`;
function srcLinks(m) {
  const all = [...(m.sources || [])].sort((a, b) => String(a.date || "9").localeCompare(String(b.date || "9")));
  if (!all.length) return `<span class="ttl">No source link</span>`;
  const shown = all.slice(0, 2).map(srcA).join("");
  const total = Math.max(m.source_count || 0, all.length);
  if (all.length <= 2) return shown;
  return `${shown}<details class="more"><summary>+ ${total - 2} more source${total - 2 === 1 ? "" : "s"}</summary>${all.slice(2).map(srcA).join("")}${total > all.length ? `<span class="ttl">Showing the first ${all.length} of ${total}.</span>` : ""}</details>`;
}
function card(m) {
  const toLabel = m.to_team || ({ Retired: "Retired", Fired: "Out", Resigned: "Out", Departed: "Out", "Passed Away": "In memoriam" }[m.move_type] || "TBD");
  const toLogo = m.to_team ? logo(m.to_team) : `<div class="mono none">${m.move_type === "Hired" ? "TBD" : "None"}</div>`;
  const tracker = m.row && S.byRow.get(m.row);
  return `<article class="card ${m.status}" style="--c:${cvar(m.move_type)}">
    <div class="head">
      <div><button class="coach" data-row="${m.row ?? ""}" data-name="${esc(m.coach_name)}">${esc(m.coach_name)}</button>
        <div class="rowtag">${m.row ? `Tracker row ${m.row}` : "Not linked to a row"}${tracker?.current ? `, listed at ${esc(tracker.current)}` : ""}</div></div>
      <div class="badges"><span class="type">${esc(m.move_type)}</span><span class="cert ${esc(m.certainty)}">${esc(m.certainty === "official" ? "official" : "reported")}</span>${m.verified === false ? `<span class="cert single" title="Only one non-major outlet has reported this. It moves to the main feed automatically once a second outlet or a primary source confirms it.">single source</span>` : ""}${m.historical ? `<span class="cert">before tracking</span>` : ""}</div>
    </div>
    <div class="flow">
      <div class="side">${logo(m.from_team)}<div class="team">${esc(m.from_team || "Unknown")}</div><div class="ttl">${esc(m.from_title || "")}</div></div>
      <div class="arrow">${ARROW}</div>
      <div class="side">${toLogo}<div class="team">${esc(m.to_team || toLabel)}</div><div class="ttl">${esc(m.to_title || "")}</div></div>
    </div>
    ${m.summary ? `<div class="summary">${esc(m.summary)}</div>` : ""}
    ${m.origin === "scan" ? `<details class="match" ${m.match_confidence === "high" ? "" : "open"}><summary><span class="lvl ${esc(m.match_confidence)}">${esc(m.match_confidence)} match</span></summary><p>${esc(m.match_reason)}</p></details>` : ""}
    <div class="srcs">${srcLinks(m)}</div>
    ${sidBox(m)}
    <div class="foot"><span title="Date of the earliest article that reported this move"><span class="state ${esc(m.status)}">${m.status === "confirmed" ? "Confirmed" : m.status === "new" ? "Needs review" : "Dismissed"}</span>First reported ${fmtDate(dateOf(m))}</span>
      <span class="btns">${m.status !== "confirmed" ? `<button class="btn small" data-act="confirmed" data-id="${m.id}">Confirm</button>` : ""}
      ${m.status !== "dismissed" ? `<button class="btn small" data-act="dismissed" data-id="${m.id}" title="Wrong person or not a real move">Dismiss</button>` : `<button class="btn small" data-act="new" data-id="${m.id}">Restore</button>`}
      <button class="btn small" data-act="delete" data-id="${m.id}" title="Delete" aria-label="Delete">✕</button></span></div>
  </article>`;
}
function tableSources(list) {
  const a = (s) => `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.source || "link")}</a>`;
  return list.slice(0, 2).map(a).join("<br>") + (list.length > 2 ? `<details class="more"><summary>+ ${list.length - 2} more</summary>${list.slice(2).map(a).join("<br>")}</details>` : "");
}
function table(list) {
  const cols = [["name", "Coach"], ["row", "Row"], ["type", "Move"], ["from", "From"], ["to", "To"], ["title", "New title"], ["date", "Date"]];
  const [k, d] = S.sort.split("-");
  const mini = (n) => n ? `<div class="mini">${logo(n, "mini")}<span>${esc(n)}</span></div>` : "—";
  return `<div class="tablewrap"><table><thead><tr>${cols.map(([c, l]) => `<th data-sort="${c}" class="${k === c ? "sorted " + d : ""}">${l}</th>`).join("")}<th>Source</th><th>Status</th></tr></thead><tbody>
  ${list.map((m) => `<tr class="${m.status}" style="--c:${cvar(m.move_type)}">
    <td><a href="#" class="coachlink" data-row="${m.row ?? ""}" data-name="${esc(m.coach_name)}"><b>${esc(m.coach_name)}</b></a></td>
    <td>${m.row ?? "—"}</td><td><span class="pill">${esc(m.move_type)}</span><br><small>${esc(m.certainty)}</small></td>
    <td>${mini(m.from_team)}<small>${esc(m.from_title || "")}</small></td><td>${mini(m.to_team)}</td>
    <td>${esc(m.to_title || "")}</td><td class="when">${fmtDate(dateOf(m))}</td>
    <td>${tableSources(m.sources || [])}</td>
    <td>${m.status === "new" ? `<button class="btn small" data-act="confirmed" data-id="${m.id}">Confirm</button>` : esc(m.status)}</td></tr>`).join("")}
  </tbody></table></div>`;
}
function renderList() {
  const list = filtered();
  const el = $("#list");
  if (!S.moves.length) {
    el.innerHTML = `<div class="empty"><h3>No moves logged yet</h3><p>The first automatic scan runs within eight hours, or hit <b>Scan now</b>. Moves show up here as Claude matches news to coaches in your tracker.</p></div>`;
  } else if (!list.length) {
    el.innerHTML = `<div class="empty"><h3>Nothing matches</h3><p>Try clearing the search or filters.</p></div>`;
  } else el.innerHTML = S.view === "table" ? table(list) : `<div class="grid">${list.map(card).join("")}</div>`;
  el.querySelectorAll("[data-act]").forEach((b) => b.onclick = () => act(b.dataset.id, b.dataset.act));
  el.querySelectorAll("[data-sid]").forEach((b) => b.onclick = () => checkSid(b.dataset.sid));
  el.querySelectorAll(".coach, .coachlink").forEach((b) => b.onclick = (e) => { e.preventDefault(); openCoach(b.dataset.row, b.dataset.name); });
  el.querySelectorAll("th[data-sort]").forEach((th) => th.onclick = () => {
    const [k, d] = S.sort.split("-"); const c = th.dataset.sort;
    S.sort = `${c}-${k === c && d === "asc" ? "desc" : "asc"}`; syncControls(); renderList();
  });
}
function renderLog() {
  const runs = S.meta.runs || [];
  const srcs = S.sources || { footballscoop: [], feeds: [] };
  $("#logBody").innerHTML = `
    <p>Scans run automatically about every 8 hours. There's no cap on how many articles Claude reads: if one run can't finish within Netlify's 15-minute limit, it saves its progress and starts a follow-up run. Each one reads every story FootballScoop published this month and last month, its carousel trackers, ESPN's college and NFL feeds, and Google News searches covering 247Sports, On3, school press releases, NFL and CFL staff news. Only articles that mention a coach from your tracker by name are sent to Claude.</p>
    <ul>${[...srcs.footballscoop.map((u) => "FootballScoop · " + u.replace("https://www.footballscoop.com", "")), ...srcs.feeds].map((s) => `<li>${esc(s)}</li>`).join("")}</ul>
    ${runs[0]?.nameSearch ? `<p>${esc(runs[0].nameSearch)}. Every coach in the tracker is also searched by name on a rotating basis, so a full pass of all ${S.roster.count?.toLocaleString() || ""} names takes about three scans.${runs[0].skippedOld ? ` Last scan skipped ${runs[0].skippedOld} move(s) your tracker already reflects.` : ""}</p>` : ""}
    ${runs[0]?.rejected?.length || runs[0]?.skips ? `<details><summary>What the last scan filtered out</summary>
      ${runs[0].skips ? `<ul>${Object.entries(runs[0].skips).map(([k, v]) => `<li>${v} × ${esc(k)}</li>`).join("")}</ul>` : ""}
      ${runs[0].rejected?.length ? `<p><b>Rejected by the fact-check pass:</b></p><ul>${runs[0].rejected.map((r) => `<li>${esc(r)}</li>`).join("")}</ul>` : ""}</details>` : ""}
    ${runs.length ? `<table><thead><tr><th>Started</th><th>Trigger</th><th>Headlines</th><th>New</th><th>Coaching</th><th>Tracker names</th><th>Claude reads</th><th>New moves</th><th>Carried to next run</th><th>Issues</th></tr></thead><tbody>
    ${runs.map((r) => `<tr><td>${fmtTime(r.startedAt)}</td><td>${esc(r.trigger)}${r.chain ? ` (part ${r.chain + 1})` : ""}</td><td>${r.collected}</td><td>${r.newItems}</td><td>${r.relevant}</td><td>${r.withCandidates}</td><td>${r.claudeCalls}</td><td>${r.newMoves}</td><td>${r.remaining ?? 0}</td>
    <td>${r.errors?.length ? `<details><summary>${r.errors.length}</summary>${r.errors.map((e) => `<div>${esc(e)}</div>`).join("")}</details>` : "—"}</td></tr>`).join("")}</tbody></table>` : "<p>No scans have run yet.</p>"}`;
}

/* ---------- SID re-check ---------- */
// Same team by name, the way logos are matched.
function sameTeam(a, b) {
  if (!a || !b) return false;
  const x = norm(a).trim(), y = norm(b).trim();
  if (x === y) return true;
  const p = strictTeam(a), q = strictTeam(b);
  return !!p && !!q && p === q;
}
function strictTeam(name) {
  if (!TEAM_MAP) return null;
  const base = norm(String(name).replace(/[()]/g, " ")).trim();
  const bare = base.replace(/^the /, "").replace(/^university of /, "").replace(/ university$/, "");
  for (const k of [base, ALIAS[base], bare, ALIAS[bare], bare.replace(/ st$/, " state")]) if (k && TEAM_MAP.has(k)) return TEAM_MAP.get(k);
  return null;
}
const sidFor = (team) => (S.sids || []).find((x) => sameTeam(x.team, team));
// The tracker's own SID and comms emails stay in this browser. They're saved here on upload, never sent to the site.
function trackerSids(team) {
  let all = []; try { all = JSON.parse(localGet("sidEmails") || "[]"); } catch {}
  return [...new Set(all.filter((x) => sameTeam(x.team, team)).flatMap((x) => x.emails))];
}
function sidBox(m) {
  if (!m.to_team) return "";
  const s = sidFor(m.to_team);
  const busy = s && ["queued", "checking"].includes(s.status) && Date.now() - Date.parse(s.queuedAt) < 14 * 60e3;
  const btn = `<button class="btn small" data-sid="${esc(m.id)}" ${busy ? "disabled" : ""}>${busy ? "Checking…" : "Re-check SID"}</button>`;
  const shown = s?.status === "done" ? s : s?.last;
  let body = "";
  if (shown) {
    const old = trackerSids(m.to_team), low = old.map((e) => e.toLowerCase());
    const found = shown.contacts.map((c) => c.email?.toLowerCase()).filter(Boolean);
    body = shown.contacts.map((c) => `<div><b>${esc(c.name)}</b>${c.role === "backup" ? " (backup)" : ""}, ${esc(c.title)}<br>${c.email ? `<a href="mailto:${esc(c.email)}">${esc(c.email)}</a>` : "Email not published"}${c.source_url ? ` · <a href="${esc(c.source_url)}" target="_blank" rel="noopener">source</a>` : ""}${c.email && low.includes(c.email.toLowerCase()) ? ` · <span class="ok">matches your tracker</span>` : ""}</div>`).join("") || "<div>No football contact found.</div>";
    if (old.length && found.length && !found.some((e) => low.includes(e))) body += `<div class="warn">Your tracker has ${esc(old.join(", "))}</div>`;
    if (shown.note) body += `<div>${esc(shown.note)}</div>`;
    body += `<div class="ttl">Checked ${fmtDate(shown.checkedAt)}${shown.confidence ? ` · ${esc(shown.confidence)} confidence` : ""}</div>`;
  }
  if (s?.status === "failed") body += `<div class="warn">The last check didn't finish: ${esc(s.error)}</div>`;
  return `<div class="sid"><div class="sidhead"><span>SID at ${esc(m.to_team)}</span>${btn}</div>${body}</div>`;
}
let sidTimer = null;
async function checkSid(id) {
  try {
    const r = await api("sid", { method: "POST", body: JSON.stringify({ id }) });
    S.sids = [...S.sids.filter((x) => x.key !== r.sid.key), r.sid];
    renderList(); pollSids();
  } catch (e) { alert(e.message); }
}
function pollSids() {
  clearTimeout(sidTimer);
  if (!S.sids.some((x) => ["queued", "checking"].includes(x.status) && Date.now() - Date.parse(x.queuedAt) < 14 * 60e3)) return;
  sidTimer = setTimeout(async () => {
    const before = JSON.stringify(S.sids);
    try { S.sids = (await api("sid")).sids; } catch {}
    if (JSON.stringify(S.sids) !== before) renderList();
    pollSids();
  }, 5000);
}

/* ---------- export confirmed moves ---------- */
const splitList = (s) => String(s || "").split(",").map((x) => x.trim()).filter(Boolean);
const OUT = ["Fired", "Resigned", "Departed", "Retired", "Passed Away"];
// What each coach's tracker row should say after their confirmed moves. Headers match the Coaches tab.
function trackerUpdates(moves) {
  const byCoach = new Map();
  for (const m of [...moves].sort((a, b) => String(dateOf(a)).localeCompare(String(dateOf(b))))) {
    const k = m.row || m.coach_name; if (!byCoach.has(k)) byCoach.set(k, []); byCoach.get(k).push(m);
  }
  const rows = [];
  for (const ms of byCoach.values()) {
    const c = S.byRow.get(ms[0].row) || {};
    let current = c.current || "", title = c.title || "", nfl = !!c.nfl;
    const colleges = splitList(c.colleges), nflTeams = splitList(c.nflTeams);
    let last = ms[0];
    for (const m of ms) {
      if (OUT.includes(m.move_type)) {
        // A late report about the old job doesn't undo a hire that's already logged.
        const hired = ms.some((x) => x !== m && !OUT.includes(x.move_type) && sameTeam(x.to_team, current) && !sameTeam(m.from_team, current));
        if (hired && m.from_team && m.move_type !== "Passed Away") continue;
        current = "";
      } else {
        current = m.to_team || current; if (m.to_title) title = m.to_title;
        const tm = strictTeam(current);
        if (tm?.league === "NFL") { nfl = true; current = tm.names[0]; if (!nflTeams.some((x) => sameTeam(x, current))) nflTeams.push(tm.names[3] || current); }
        else if (levelOf(m) !== "Other" && !colleges.some((x) => sameTeam(x, current))) colleges.push(current);
      }
      last = m;
    }
    const same = (current ? sameTeam(current, c.current) : !c.current) && norm(title) === norm(c.title || "");
    // A newer move still waiting for review could change this row, so say so instead of calling it ready.
    const waiting = S.moves.filter((m) => m.status === "new" && (m.row || m.coach_name) === (ms[0].row || ms[0].coach_name) && dateOf(m) >= dateOf(last))
      .map((m) => `${m.move_type}${m.to_team ? ` to ${m.to_team}` : ""}`).join("; ");
    const [first, ...rest] = ms[0].coach_name.split(" ");
    rows.push({ ROW: ms[0].row || "", "FIRST NAME": c.first || first, "LAST NAME": c.last || rest.join(" "),
      "CURRENT SCHOOL/TEAM": current || "None", "COLLEGE(S) COACHED": colleges.join(", "), "HIGHEST/MOST RECENT POSITION": title,
      "NFL (Y/N)": nfl ? "Y" : "N", "NFL TEAM(S) COACHED": nflTeams.join(", ") || "None",
      "NEEDS UPDATE?": waiting ? `Review first: ${waiting}` : same ? "No, tracker matches" : "Yes", "WHAT HAPPENED": ms.map((m) => `${m.move_type}${m.from_team ? ` from ${m.from_team}` : ""}${m.to_team ? ` to ${m.to_team}` : ""}`).join("; "),
      "FIRST REPORTED": dateOf(last), SOURCE: last.sources?.[0]?.url || "" });
  }
  const order = (x) => (x["NEEDS UPDATE?"] === "Yes" ? 0 : x["NEEDS UPDATE?"].startsWith("Review") ? 1 : 2);
  return rows.sort((a, b) => order(a) - order(b) || (a.ROW || 1e9) - (b.ROW || 1e9));
}
function exportConfirmed() {
  const done = S.moves.filter((m) => m.status === "confirmed" && !m.past);
  if (!done.length) return alert("Nothing to export yet. Hit Confirm on the moves you've checked, then export again.");
  const all = done.map((m) => ({ ROW: m.row || "", COACH: m.coach_name, MOVE: m.move_type, "FROM SCHOOL/TEAM": m.from_team || "", "FROM TITLE": m.from_title || "", "TO SCHOOL/TEAM": m.to_team || "", "NEW TITLE": m.to_title || "", "FIRST REPORTED": dateOf(m), SOURCES: (m.sources || []).slice(0, 3).map((s) => s.url).join("  ") }));
  const wb = XLSX.utils.book_new();
  const sheet = (name, rows, w) => { const ws = XLSX.utils.json_to_sheet(rows); ws["!cols"] = w.map((wch) => ({ wch })); XLSX.utils.book_append_sheet(wb, ws, name); };
  sheet("Tracker updates", trackerUpdates(done), [6, 14, 16, 26, 50, 36, 10, 24, 20, 44, 14, 50]);
  sheet("All confirmed moves", all, [6, 22, 14, 26, 30, 26, 30, 14, 60]);
  XLSX.writeFile(wb, `BTG_Confirmed_Moves_${new Date().toISOString().slice(0, 10)}.xlsx`);
}
$("#exportBtn").onclick = () => { try { exportConfirmed(); } catch (e) { alert("The export didn't work: " + e.message); } };

/* ---------- coach dialog ---------- */
function openCoach(row, name) {
  const c = row ? S.byRow.get(Number(row)) : null;
  const moves = S.moves.filter((m) => (row && m.row === Number(row)) || (!row && m.coach_name === name))
    .sort((a, b) => String(dateOf(b)).localeCompare(String(dateOf(a))));
  const kv = c ? [["Tracker row", c.row], ["Listed current team", c.current || "None"], ["Most recent title", c.title], ["Colleges coached", c.colleges], ["NFL teams", c.nflTeams], ["Years coaching", c.years], ["Alma mater", c.alma]]
    .filter(([, v]) => v).map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join("") : "<dt>Tracker</dt><dd>Not linked to a row</dd>";
  $("#coachBody").innerHTML = `<button class="close" aria-label="Close" onclick="this.closest('dialog').close()">×</button>
    <h2>${esc(c ? `${c.first} ${c.last}` : name)}</h2><dl class="kv">${kv}</dl>
    <h3>Moves logged (${moves.length})</h3>
    <div class="timeline">${moves.map((m) => `<div style="--c:${cvar(m.move_type)}"><b>${esc(m.move_type)}</b>: ${esc(m.from_team || "Unknown")} → ${esc(m.to_team || "None")}${m.to_title ? `, ${esc(m.to_title)}` : ""}
      <small>First reported ${fmtDate(dateOf(m))}, ${esc(m.certainty)}. ${(m.sources || []).map((s) => `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.source)}</a>`).join(", ")}</small></div>`).join("") || "<div>None yet.</div>"}</div>`;
  $("#coachDlg").showModal();
}
$("#coachDlg").addEventListener("click", (e) => { if (e.target.id === "coachDlg") e.target.close(); });

/* ---------- actions ---------- */
async function act(id, a) {
  try {
    if (a === "delete") { if (!confirm("Delete this move? Scans will never bring it back.")) return; await api("moves/" + id, { method: "DELETE" }); S.moves = S.moves.filter((m) => m.id !== id); }
    else { await api("moves/" + id, { method: "PATCH", body: JSON.stringify({ status: a }) }); S.moves.find((m) => m.id === id).status = a; }
    render();
  } catch (e) { alert(e.message); }
}

let pollTimer = null;
function poll() {
  clearTimeout(pollTimer);
  pollTimer = setTimeout(async () => { const st = await load().catch(() => null); if (st?.meta?.scanning) poll(); }, 6000);
}
$("#scanBtn").onclick = async () => {
  const b = $("#scanBtn"); b.disabled = true;
  try {
    const r = await api("scan", { method: "POST" });
    $("#scanStatus").innerHTML = r.ok ? `<span class="live">Scan started…</span>` : esc(r.message);
    if (r.ok) { setTimeout(() => load().then(poll), 2500); } else b.disabled = false;
  } catch (e) { $("#scanStatus").textContent = e.message; b.disabled = false; }
};

/* ---------- xlsx upload (parsed in the browser; contact info never leaves your computer) ---------- */
$("#xlsxInput").onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return;
  const lbl = $("#uploadLbl"); const old = lbl.firstChild.textContent; lbl.firstChild.textContent = "Reading…";
  try {
    const wb = XLSX.read(await f.arrayBuffer(), { type: "array" });
    const name = wb.SheetNames.find((n) => n.trim().toLowerCase() === "coaches");
    if (!name) throw new Error("Couldn't find a tab named Coaches in that file.");
    const ws = wb.Sheets[name]; const rng = XLSX.utils.decode_range(ws["!ref"]);
    const cell = (r, c) => { const v = ws[XLSX.utils.encode_cell({ r, c })]; const s = v ? String(v.w ?? v.v ?? "").trim() : ""; return /^(none|n\/a)$/i.test(s) ? "" : s; };
    const coaches = [], sidEmails = new Map();
    for (let r = 3; r <= rng.e.r; r++) { // Excel row 4 = index 3
      const first = cell(r, 0), last = cell(r, 1);
      if (!first && !last) continue;
      const team = cell(r, 5), emails = (cell(r, 3).match(/[^\s/,;]+@[^\s/,;]+\s*\((?:[^)]*\b)?(?:SID|COMMS)\b[^)]*\)/gi) || []).map((x) => x.replace(/\s*\(.*/, ""));
      if (team && emails.length) sidEmails.set(team, [...new Set([...(sidEmails.get(team) || []), ...emails])]);
      coaches.push({ row: r + 1, first, last, alma: cell(r, 4), current: cell(r, 5), colleges: cell(r, 7), title: cell(r, 8), years: cell(r, 10), nfl: cell(r, 11).toUpperCase() === "Y", nflTeams: cell(r, 12), nflYears: cell(r, 13) });
    }
    const res = await api("roster", { method: "POST", body: JSON.stringify({ fileName: f.name, coaches }) });
    localSet("sidEmails", JSON.stringify([...sidEmails].map(([team, emails]) => ({ team, emails }))));
    await load();
    alert(`Tracker updated: ${res.count.toLocaleString()} coaches loaded from the Coaches tab. Row numbers now match ${f.name}.${res.moved ? ` ${res.moved} card(s) followed their coach to a new row.` : ""}${res.lost?.length ? ` These coaches have cards but aren't in this file, so their cards are kept without a row: ${res.lost.join(", ")}.` : ""}`);
  } catch (err) { alert(err.message); }
  lbl.firstChild.textContent = old; e.target.value = "";
};

/* ---------- manual add ---------- */
$("#addBtn").onclick = () => {
  $("#addType").innerHTML = S.types.map((t) => `<option>${esc(t)}</option>`).join("");
  $("#coachList").innerHTML = S.roster.coaches.filter((c) => c.first && c.last).map((c) => `<option value="${esc(c.first + " " + c.last)}">Row ${c.row} · ${esc(c.current || "no team")}</option>`).join("");
  $("#addForm").reset(); $("#addForm").effective_date.value = new Date().toISOString().slice(0, 10);
  $("#addDlg").showModal();
};
$("#addForm").coach_name.addEventListener("change", (e) => {
  const v = norm(e.target.value);
  const c = S.roster.coaches.find((x) => norm(x.first + " " + x.last) === v);
  if (c) { const f = $("#addForm"); f.row.value = c.row; if (!f.from_team.value) f.from_team.value = c.current; if (!f.from_title.value) f.from_title.value = c.title; }
});
$("#addForm").addEventListener("submit", async (e) => {
  if (e.submitter?.value !== "save") return;
  e.preventDefault();
  const body = Object.fromEntries(new FormData(e.target));
  try { await api("moves", { method: "POST", body: JSON.stringify(body) }); $("#addDlg").close(); await load(); }
  catch (err) { alert(err.message); }
});

/* ---------- controls ---------- */
function syncControls() {
  $("#q").value = S.q; $("#level").value = S.level; $("#status").value = S.status; $("#sort").value = S.sort;
  document.querySelectorAll(".seg button").forEach((b) => b.classList.toggle("on", b.dataset.view === S.view));
}
$("#q").oninput = (e) => { S.q = e.target.value; renderList(); };
$("#level").onchange = (e) => { S.level = e.target.value; renderList(); };
$("#status").onchange = (e) => { S.status = e.target.value; renderList(); };
$("#sort").onchange = (e) => { S.sort = e.target.value; renderList(); };
document.querySelectorAll(".seg button").forEach((b) => b.onclick = () => { S.view = b.dataset.view; localSet("view", S.view); syncControls(); renderList(); });

syncControls();
load().then((st) => { if (st.meta?.scanning) poll(); pollSids(); }).catch((e) => { $("#list").innerHTML = `<div class="empty"><h3>Couldn't load</h3><p>${esc(e.message)}</p></div>`; });
loadTeams();
