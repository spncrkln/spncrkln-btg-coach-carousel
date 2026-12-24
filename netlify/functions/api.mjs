import { getRoster, getMoves, setMoves, getMeta, patchMeta, setJSON, getJSON as getBlob } from "../lib/store.mjs";
import { cleanMoves, tombstoneOf, isPastSeason, NEXT_SEASON } from "../lib/scan.mjs";
import { setTeamDirectory, isKnownTeam } from "../lib/teamnames.mjs";
import { relink } from "../lib/relink.mjs";
import { sidKey, getSid, setSid, allSids } from "../lib/sid.mjs";
import { getTeams } from "../lib/teams.mjs";
import { MOVE_TYPES } from "../lib/claude.mjs";
import { SCOOP_PAGES, scoopSitemaps, RSS_FEEDS } from "../lib/sources.mjs";

const SCHEMA = 6;
const SID_PER_DAY = 100; // the site is open to anyone with the link, so paid lookups have a daily ceiling
async function loadTeamNames() { try { setTeamDirectory((await getTeams()).teams); } catch {} }

const json = (d, s = 200) => new Response(JSON.stringify(d), { status: s, headers: { "content-type": "application/json", "cache-control": "no-store" } });

export default async (req, context) => {
  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/api\/?/, "");
  const method = req.method;
  try {
    if (path === "state" && method === "GET") {
      let [moves, meta, roster] = await Promise.all([getMoves(), getMeta(), getRoster()]);
      // One-time tidy when the matching rules change: fix team names and row links, merge duplicates. Never drops cards.
      if ((meta.schema || 1) < SCHEMA && !meta.scanning) {
        await setJSON("backup-before-v" + SCHEMA, { savedAt: new Date().toISOString(), moves });
        await loadTeamNames();
        relink(moves, roster.coaches);
        moves = cleanMoves(moves);
        await setMoves(moves);
        await patchMeta({ schema: SCHEMA });
        meta = await getMeta();
      }
      const sids = await allSids().catch(() => []);
      return json({
        moves: moves.map((m) => ({ ...m, past: isPastSeason(m) })), meta, sids, nextSeason: NEXT_SEASON(), moveTypes: MOVE_TYPES,
        roster: { updatedAt: roster.updatedAt, source: roster.source, count: roster.coaches.length, coaches: roster.coaches },
        sources: { footballscoop: [...SCOOP_PAGES, ...scoopSitemaps()], feeds: RSS_FEEDS.map((f) => f.name) },
        hasKey: !!process.env.BTG_CAROUSEL_ANTHROPIC_API_KEY,
      });
    }

    if (path === "teams" && method === "GET") return json(await getTeams());

    // Compact view of every card (for audits): one line per move, no source lists.
    if (path === "digest" && method === "GET") {
      const [moves, meta, del] = await Promise.all([getMoves(), getMeta(), getBlob("deleted", [])]);
      const lines = moves.map((m) => [m.first_reported, m.row, m.coach_name, m.move_type, m.certainty, `${m.from_team || "?"} (${m.from_title || ""}) -> ${m.to_team || "-"} (${m.to_title || ""})`, m.status + (m.historical ? " HIST" : "") + (m.verified === false ? " UNVERIFIED" : "") + (m.unlinked ? " UNLINKED" : ""), `${m.source_count || (m.sources || []).length} src`, (m.sources || [])[0]?.title || ""].join(" | "));
      const runs = (meta.runs || []).slice(0, 5).map((r) => ({ startedAt: r.startedAt, trigger: r.trigger, chain: r.chain, finishedAt: r.finishedAt, scoop: Object.fromEntries(Object.entries(r.sources || {}).filter(([k]) => k.startsWith("FootballScoop"))), collected: r.collected, relevant: r.relevant, claudeCalls: r.claudeCalls, verifyCalls: r.verifyCalls, newMoves: r.newMoves, updatedMoves: r.updatedMoves, remaining: r.remaining, skips: r.skips, rejected: r.rejected, errors: r.errors }));
      const roster = await getRoster();
      return new Response([`schema ${meta.schema} · tracker "${roster.source}" ${roster.updatedAt} (${roster.coaches.length}) · scanning ${!!meta.scanning} · ${moves.length} cards · ${del.length} deleted`, ...lines, "", JSON.stringify(runs, null, 1)].join("\n"), { headers: { "content-type": "text/plain", "cache-control": "no-store" } });
    }

    if (path === "roster" && method === "POST") {
      const body = await req.json();
      if (!Array.isArray(body.coaches) || body.coaches.length < 10) return json({ error: "No coaches found in that file" }, 400);
      const coaches = body.coaches.map((c) => ({
        row: Number(c.row), first: String(c.first || ""), last: String(c.last || ""), alma: String(c.alma || ""),
        current: String(c.current || ""), colleges: String(c.colleges || ""), title: String(c.title || ""),
        years: String(c.years || ""), nfl: !!c.nfl, nflTeams: String(c.nflTeams || ""), nflYears: String(c.nflYears || ""),
      }));
      const before = await getRoster();
      await loadTeamNames();
      await setJSON("roster", { updatedAt: new Date().toISOString(), source: body.fileName || "Uploaded tracker", coaches });
      // Rows may have shifted, so point every card (and every deleted-card record) at its coach's new row.
      const [moves, del] = await Promise.all([getMoves(), getBlob("deleted", [])]);
      const links = relink(moves, coaches, before.coaches);
      relink(del, coaches, before.coaches);
      await Promise.all([setMoves(moves), setJSON("deleted", del)]);
      return json({ ok: true, count: coaches.length, ...links });
    }

    if (path === "scan" && method === "POST") {
      const meta = await getMeta();
      if (meta.scanning && Date.now() - Date.parse(meta.scanning.startedAt) < 14.5 * 60e3) return json({ ok: false, message: "A scan is already running." });
      const last = meta.lastScan?.startedAt ? Date.parse(meta.lastScan.startedAt) : 0;
      const wait = Math.ceil((last + 2 * 60e3 - Date.now()) / 60e3);
      if (wait > 0) return json({ ok: false, message: `Last scan was just run. Try again in ${wait} min.` });
      await fetch(`${url.origin}/.netlify/functions/scan-background`, { method: "POST", headers: { "x-scan-trigger": "manual" } });
      return json({ ok: true, message: "Scan started." });
    }

    if (path === "moves" && method === "POST") {
      const b = await req.json();
      if (!b.coach_name || !MOVE_TYPES.includes(b.move_type)) return json({ error: "Coach and move type are required" }, 400);
      const moves = await getMoves();
      const now = new Date().toISOString();
      const m = {
        id: "x" + Date.now().toString(36), row: b.row ? Number(b.row) : null, coach_name: b.coach_name, move_type: b.move_type,
        certainty: b.certainty === "official" ? "official" : "reported", from_team: b.from_team || null, from_title: b.from_title || null,
        to_team: b.to_team || null, to_title: b.to_title || null, effective_date: b.effective_date || now.slice(0, 10),
        summary: b.summary || "", match_confidence: "high", match_reason: "Logged manually",
        status: "confirmed", origin: "manual",
        sources: b.source_url ? [{ url: b.source_url, title: b.source_title || b.source_url, source: b.source_name || "Manual entry", date: b.effective_date || null }] : [],
        found_at: now, updated_at: now,
      };
      m.first_reported = (b.effective_date || now).slice(0, 10);
      moves.push(m);
      await setMoves(moves);
      return json({ ok: true, move: m });
    }

    // SID re-check: queue a lookup for the school on a card. The page then polls GET sid.
    if (path === "sid" && method === "GET") return json({ sids: await allSids() });
    if (path === "sid" && method === "POST") {
      const b = await req.json();
      const move = (await getMoves()).find((x) => x.id === b.id);
      if (!move?.to_team) return json({ error: "That card has no new school to check" }, 400);
      await loadTeamNames();
      const key = sidKey(move.to_team), now = Date.now();
      const all = await allSids();
      const cur = await getSid(key);
      if (cur && ["queued", "checking"].includes(cur.status) && now - Date.parse(cur.queuedAt) < 14 * 60e3) return json({ ok: true, sid: cur });
      if (cur?.status === "done" && now - Date.parse(cur.checkedAt) < 10 * 60e3) return json({ ok: true, sid: cur });
      if (all.filter((x) => now - Date.parse(x.queuedAt || x.checkedAt || 0) < 864e5).length >= SID_PER_DAY) return json({ error: `Today's limit of ${SID_PER_DAY} SID checks is used up. Try again tomorrow.` }, 429);
      const job = { key, team: move.to_team, level: isKnownTeam(move.to_team) ? "" : "small college, high school, or pro", status: "queued", queuedAt: new Date(now).toISOString(), last: cur?.contacts ? { contacts: cur.contacts, checkedAt: cur.checkedAt } : cur?.last };
      await setSid(key, job);
      await fetch(`${url.origin}/.netlify/functions/sid-background`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ key }) });
      return json({ ok: true, sid: job });
    }

    const mm = path.match(/^moves\/([\w-]+)$/);
    if (mm && (method === "PATCH" || method === "DELETE")) {
      const moves = await getMoves();
      const i = moves.findIndex((x) => x.id === mm[1]);
      if (i < 0) return json({ error: "Move not found" }, 404);
      if (method === "DELETE") {
        // Remember what was deleted so later scans never recreate it.
        const del = await getBlob("deleted", []);
        del.push(tombstoneOf(moves[i]));
        await setJSON("deleted", del.slice(-2000));
        moves.splice(i, 1);
      }
      else {
        const b = await req.json();
        const editable = ["status", "row", "coach_name", "move_type", "certainty", "from_team", "from_title", "to_team", "to_title", "effective_date", "summary", "note"];
        for (const k of editable) if (k in b) moves[i][k] = k === "row" && b[k] !== null ? Number(b[k]) : b[k];
        if ("effective_date" in b && moves[i].origin === "manual") moves[i].first_reported = String(b.effective_date).slice(0, 10);
        moves[i].updated_at = new Date().toISOString();
      }
      await setMoves(moves);
      return json({ ok: true });
    }

    return json({ error: "Not found" }, 404);
  } catch (e) {
    return json({ error: e.message }, 500);
  }
};

export const config = { path: "/api/*" };
