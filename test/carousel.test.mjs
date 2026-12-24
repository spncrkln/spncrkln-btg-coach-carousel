// Run with: npm test
import { test, mock } from "node:test";
import assert from "node:assert/strict";

const db = new Map();
mock.module("@netlify/blobs", { namedExports: { getStore: ({ name }) => ({
  get: async (k) => { const v = db.get(name + "/" + k); return v === undefined ? null : JSON.parse(v); },
  setJSON: async (k, v) => { db.set(name + "/" + k, JSON.stringify(v)); },
  list: async () => ({ blobs: [...db.keys()].filter((k) => k.startsWith(name + "/")).map((k) => ({ key: k.slice(name.length + 1) })) }),
}) } });
const get = (k) => JSON.parse(db.get("carousel/" + k) ?? "null");
const put = (k, v) => db.set("carousel/" + k, JSON.stringify(v));

const T = (id, div, names, league = "NCAA") => ({ id, div, league, names });
const TEAMS = [
  T(1, "FBS", ["Michigan"]), T(2, "FBS", ["Western Michigan", "W Michigan"]), T(3, "FBS", ["Washington"]), T(4, "FBS", ["Washington State", "Washington St"]),
  T(5, "FBS", ["Florida Atlantic", "FAU", "Florida Atlantic Owls"]), T(6, "FBS", ["Miami"]), T(7, "FBS", ["Miami (OH)"]), T(8, "FBS", ["Ole Miss"]),
  T(9, "FBS", ["Oregon"]), T(10, "FBS", ["Illinois"]), T(11, "FBS", ["Texas A&M"]), T(12, "NFL", ["Los Angeles Chargers", "Chargers", "Chargers", "LAC"], "NFL"),
];
const names = await import("../netlify/lib/teamnames.mjs");
const scan = await import("../netlify/lib/scan.mjs");
const { relink } = await import("../netlify/lib/relink.mjs");
const { scoopSitemaps } = await import("../netlify/lib/sources.mjs");
const { parseSid } = await import("../netlify/lib/sid.mjs");
const api = (await import("../netlify/functions/api.mjs")).default;
names.setTeamDirectory(TEAMS);

const coach = (row, first, last, o = {}) => ({ row, first, last, alma: "", current: "", colleges: "", title: "", years: "", nfl: false, nflTeams: "", nflYears: "", ...o });
let n = 0;
const card = (o) => ({ id: "c" + ++n, row: 9, coach_name: "Test Coach", move_type: "Hired", from_team: "Miami", to_team: "Oregon", origin: "scan", status: "new", certainty: "reported",
  is_new_development: true, effective_date: "2026-10-01", first_reported: "2026-10-01", found_at: "2026-10-01", sources: [{ url: "https://espn.com/" + n, date: "2026-10-01", news: true }], ...o });

test("team names: same schools match, look-alikes don't", () => {
  for (const [a, b] of [["FAU", "Florida Atlantic"], ["Mississippi", "Ole Miss"], ["Washington St.", "Washington State"], ["Miami (FL)", "Miami"], ["LAC", "Los Angeles Chargers"], ["University of Michigan", "MICHIGAN"], ["Mount Vernon HS (OH)", "Mount Vernon High School"], ["Texas A&M University", "Texas A&M"]])
    assert.ok(names.strictSame(a, b), `${a} = ${b}`);
  for (const [a, b] of [["Michigan", "Western Michigan"], ["Washington", "Washington State"], ["Miami", "Miami (OH)"], ["Illinois", "Illinois College"], ["Trinity (CT)", "Trinity (TX)"], ["Oregon", ""]])
    assert.ok(!names.strictSame(a, b), `${a} != ${b}`);
});

test("saved cards are never dropped, whatever their status or the tracker says", () => {
  const cards = ["new", "confirmed", "dismissed"].map((status, i) => card({ status, row: 20 + i, coach_name: "Coach " + i, effective_date: "2025-01-01" }));
  cards.push(card({ row: 30, coach_name: "Generic", to_team: "new coordinator" }));
  assert.equal(scan.cleanMoves(cards).length, 4);
});

test("duplicates merge, and dismissing one doesn't hide the other", () => {
  const out = scan.cleanMoves([card({ to_team: "FAU", status: "dismissed" }), card({ to_team: "Florida Atlantic" })]);
  assert.equal(out.length, 1); assert.equal(out[0].status, "new"); assert.equal(out[0].sources.length, 2);
});

test("a hire between look-alike schools stays a hire, and mislabeled ones are repaired", () => {
  const m = scan.buildMove({ move_type: "Hired", from_team: "Washington", to_team: "Washington State", is_new_development: true }, coach(9, "Test", "Coach"), { url: "u", title: "t", source: "s", date: "2026-12-01" }, "2026-12-01T00:00:00Z");
  assert.equal(m.move_type, "Hired");
  assert.equal(scan.cleanMoves([card({ move_type: "Title Change", from_team: "Washington", to_team: "Washington State" })])[0].move_type, "Hired");
});

test("season cutoff only labels cards", () => {
  assert.equal(scan.isPastSeason(card({}), "2027-08-31"), false);
  assert.equal(scan.isPastSeason(card({}), "2027-09-01"), true);
  assert.equal(scan.isPastSeason(card({ first_reported: "2027-09-02" }), "2027-09-10"), false);
});

test("cards follow the coach when rows move", () => {
  const old = [coach(4, "Mike", "Kelly", { alma: "Bluffton" }), coach(5, "Mike", "Kelly", { alma: "Capital" }), coach(6, "Ann", "Gone"), coach(7, "Bob", "Smith", { alma: "Navy" })];
  const now = [coach(4, "New", "Guy"), coach(5, "Mike", "Kelly", { alma: "Bluffton" }), coach(6, "Mike", "Kelly", { alma: "Capital" }), coach(9, "Robert", "Smith", { alma: "Navy" })];
  const cards = [card({ row: 4, coach_name: "Mike Kelly" }), card({ row: 5, coach_name: "Mike Kelly" }), card({ row: 6, coach_name: "Ann Gone" }), card({ row: 7, coach_name: "Bob Smith" }), card({ row: null, coach_name: "Mike Kelly", origin: "manual" })];
  const r = relink(cards, now, old);
  assert.deepEqual(cards.map((c) => c.row), [5, 6, null, 9, null]);
  assert.deepEqual(r, { moved: 3, lost: ["Ann Gone"] });
  relink(cards, [...now, coach(12, "Ann", "Gone")], now);
  assert.equal(cards[2].row, 12);
});

test("FootballScoop sitemaps", () => {
  assert.deepEqual(scoopSitemaps(new Date("2027-01-31T12:00:00Z")).map((u) => u.split("/").pop()), ["news.xml", "sitemap-2027-01.xml", "sitemap-2026-12.xml"]);
  const it = scan.parseScoopSitemap("<urlset><url><loc>https://www.footballscoop.com/2026/12/24/a-story</loc></url><url><loc>https://www.footballscoop.com/page/x</loc></url></urlset>");
  assert.equal(it.length, 1); assert.equal(it[0].date, "2026-12-24"); assert.ok(it[0].needsBody);
});

test("SID answers are cleaned up", () => {
  const r = parseSid('Found it. {"contacts":[{"name":"A B","title":"SID","email":"a@b.edu","role":"primary","source_url":"https://b.edu/staff"},{"name":"C","email":"not published","source_url":"javascript:x"}],"confidence":"high","note":""}');
  assert.equal(r.contacts[0].email, "a@b.edu"); assert.equal(r.contacts[1].email, null); assert.equal(r.contacts[1].source_url, null);
  assert.equal(parseSid("nothing"), null);
});

test("full scan and API", async () => {
  process.env.BTG_CAROUSEL_ANTHROPIC_API_KEY = "test";
  const calls = { claude: 0, bg: [] };
  globalThis.fetch = async (url, opts) => {
    url = String(url);
    const ok = (b) => new Response(typeof b === "string" ? b : JSON.stringify(b));
    if (url.includes("api.anthropic.com")) {
      calls.claude++;
      const b = JSON.parse(opts.body);
      if (b.tools) return calls.claude % 2 ? ok({ stop_reason: "pause_turn", content: [{ type: "text", text: "Looking. " }] }) : ok({ stop_reason: "end_turn", content: [{ type: "text", text: '{"contacts":[{"name":"Sid Person","title":"SID","email":"sid@oregon.edu","role":"primary","source_url":"https://goducks.com"}],"confidence":"high","note":""}' }] });
      return ok({ content: [{ type: "text", text: String(b.system[0].text).startsWith("You track") ? '[{"row":10,"move_type":"Hired","certainty":"reported","from_team":"Miami","to_team":"Oregon","to_title":"OC","is_new_development":true,"effective_date":"2026-12-20"}]' : '{"verdict":"accept"}' }] });
    }
    if (url.includes("sid-background") || url.includes("scan-background")) { calls.bg.push(opts); return new Response(null, { status: 202 }); }
    if (url.endsWith("news.xml")) return ok("<loc>https://www.footballscoop.com/2026/12/20/jane-doe-to-the-ducks</loc>");
    if (url.includes("/jane-doe")) return ok("<title>Jane Doe to the Ducks</title><article><p>Oregon has hired Jane Doe as its next offensive coordinator, sources say.</p></article>");
    return ok("<html></html>");
  };
  put("teams", { builtAt: new Date().toISOString(), teams: TEAMS });
  put("roster", { updatedAt: "a", source: "x", coaches: [coach(9, "Test", "Coach", { current: "Oregon" }), coach(10, "Jane", "Doe", { current: "Miami", alma: "Navy" })] });
  put("moves", [card({ status: "confirmed" }), card({ coach_name: "Test Coach", move_type: "Fired", to_team: null, from_team: "Miami", first_reported: "2026-09-10", status: "new" })]);
  put("meta", { schema: 5, runs: [] });
  const before = calls.claude;
  const log = await scan.runScan("manual");
  assert.deepEqual(log.errors, []); assert.equal(log.newMoves, 1);
  assert.equal(calls.claude - before, 2, "one read, one fact-check, no re-check of old cards");
  assert.equal(get("moves").length, 3); assert.equal(get("meta").scanning, undefined); assert.equal(get("meta").runs.length, 1);
  assert.equal((await scan.runScan("manual")).claudeCalls, 0, "nothing is read twice");

  const call = async (method, path, body) => { const r = await api(new Request("https://x.test/api/" + path, { method, body: body && JSON.stringify(body) })); return r.json(); };
  const st = await call("GET", "state");
  assert.equal(st.moves.length, 3); assert.equal(st.meta.schema, 6); assert.ok(get("backup-before-v6").moves.length === 3);

  // New tracker: rows shift, and the tracker already shows the new jobs. Every card stays.
  const filler = Array.from({ length: 10 }, (_, i) => coach(20 + i, "Filler", "Name" + i));
  const up = await call("POST", "roster", { fileName: "new.xlsx", coaches: [coach(4, "Jane", "Doe", { current: "Oregon", alma: "Navy" }), coach(10, "Test", "Coach", { current: "Oregon" }), ...filler] });
  assert.equal(up.moved, 3);
  await scan.runScan("schedule");
  const after = get("moves");
  assert.equal(after.length, 3); assert.equal(after.find((m) => m.coach_name === "Jane Doe").row, 4);

  const id = after.find((m) => m.coach_name === "Jane Doe").id;
  const q = await call("POST", "sid", { id });
  assert.equal(q.sid.status, "queued");
  calls.claude = 0;
  const bg = (await import("../netlify/functions/sid-background.mjs")).default;
  await bg(new Request("https://x.test", { method: "POST", body: calls.bg.at(-1).body }));
  const { sids } = await call("GET", "sid");
  assert.equal(sids[0].status, "done"); assert.equal(sids[0].contacts[0].email, "sid@oregon.edu"); assert.equal(calls.claude, 2, "continues after a pause");
  const queued = calls.bg.length; await call("POST", "sid", { id }); assert.equal(calls.bg.length, queued, "a fresh result isn't paid for twice");

  // Spencer's own delete still works and sticks.
  await call("DELETE", "moves/" + id);
  assert.equal(get("moves").length, 2); assert.equal(get("deleted")[0].card.id, id);
});
