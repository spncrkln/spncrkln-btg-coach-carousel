/* The spreadsheet side: reading an uploaded tracker, and exporting confirmed moves.
   Both happen in the browser. Contact info never leaves it. */
import { levelOf, norm, sameTeam, strictTeam } from './teams'
import type { Coach, Move } from './types'

export const dateOf = (m: Move) => m.first_reported || (m.sources || []).map((x) => x.date).filter(Boolean).sort()[0] || m.effective_date || String(m.found_at || '').slice(0, 10)

const splitList = (s: unknown) => String(s || "").split(",").map((x) => x.trim()).filter(Boolean);
const OUT = ["Fired", "Resigned", "Departed", "Retired", "Passed Away"];
// What each coach's tracker row should say after their confirmed moves. Headers match the Coaches tab.
export function trackerUpdates(moves: Move[], all: Move[], byRow: Map<number, Coach>) {
  const byCoach = new Map<string | number, Move[]>();
  for (const m of [...moves].sort((a, b) => String(dateOf(a)).localeCompare(String(dateOf(b))))) {
    const k = m.row || m.coach_name; if (!byCoach.has(k)) byCoach.set(k, []); byCoach.get(k)!.push(m);
  }
  const rows: Record<string, string | number>[] = [];
  for (const ms of byCoach.values()) {
    const c: Partial<Coach> = byRow.get(ms[0].row!) || {};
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
    const waiting = all.filter((m) => m.status === "new" && (m.row || m.coach_name) === (ms[0].row || ms[0].coach_name) && dateOf(m) >= dateOf(last))
      .map((m) => `${m.move_type}${m.to_team ? ` to ${m.to_team}` : ""}`).join("; ");
    const [first, ...rest] = ms[0].coach_name.split(" ");
    rows.push({ ROW: ms[0].row || "", "FIRST NAME": c.first || first, "LAST NAME": c.last || rest.join(" "),
      "CURRENT SCHOOL/TEAM": current || "None", "COLLEGE(S) COACHED": colleges.join(", "), "HIGHEST/MOST RECENT POSITION": title,
      "NFL (Y/N)": nfl ? "Y" : "N", "NFL TEAM(S) COACHED": nflTeams.join(", ") || "None",
      "NEEDS UPDATE?": waiting ? `Review first: ${waiting}` : same ? "No, tracker matches" : "Yes", "WHAT HAPPENED": ms.map((m) => `${m.move_type}${m.from_team ? ` from ${m.from_team}` : ""}${m.to_team ? ` to ${m.to_team}` : ""}`).join("; "),
      "FIRST REPORTED": dateOf(last), SOURCE: last.sources?.[0]?.url || "" });
  }
  const order = (x: Record<string, string | number>) => (x["NEEDS UPDATE?"] === "Yes" ? 0 : String(x["NEEDS UPDATE?"]).startsWith("Review") ? 1 : 2);
  return rows.sort((a, b) => order(a) - order(b) || (Number(a.ROW) || 1e9) - (Number(b.ROW) || 1e9));
}

export async function exportConfirmed(moves: Move[], byRow: Map<number, Coach>) {
  const done = moves.filter((m) => m.status === 'confirmed' && !m.past)
  if (!done.length) return 0
  const XLSX = await import('xlsx')
  const all = done.map((m) => ({ ROW: m.row || '', COACH: m.coach_name, MOVE: m.move_type, 'FROM SCHOOL/TEAM': m.from_team || '', 'FROM TITLE': m.from_title || '', 'TO SCHOOL/TEAM': m.to_team || '', 'NEW TITLE': m.to_title || '', 'FIRST REPORTED': dateOf(m), SOURCES: (m.sources || []).slice(0, 3).map((s) => s.url).join('  ') }))
  const wb = XLSX.utils.book_new()
  const sheet = (name: string, rows: object[], w: number[]) => { const ws = XLSX.utils.json_to_sheet(rows); ws['!cols'] = w.map((wch) => ({ wch })); XLSX.utils.book_append_sheet(wb, ws, name) }
  sheet('Tracker updates', trackerUpdates(done, moves, byRow), [6, 14, 16, 26, 50, 36, 10, 24, 20, 44, 14, 50])
  sheet('All confirmed moves', all, [6, 22, 14, 26, 30, 26, 30, 14, 60])
  XLSX.writeFile(wb, `BTG_Confirmed_Moves_${new Date().toISOString().slice(0, 10)}.xlsx`)
  return done.length
}

const KEY = 'btgcc:sidEmails'
export async function readTracker(file: File) {
  const XLSX = await import('xlsx')
  const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' })
  const name = wb.SheetNames.find((n) => n.trim().toLowerCase() === 'coaches')
  if (!name) throw new Error('That file has no tab named Coaches.')
  const ws = wb.Sheets[name], range = XLSX.utils.decode_range(ws['!ref'] || 'A1')
  const cell = (r: number, c: number) => { const v = ws[XLSX.utils.encode_cell({ r, c })]; const s = v ? String(v.w ?? v.v ?? '').trim() : ''; return /^(none|n\/a)$/i.test(s) ? '' : s }
  const coaches: object[] = [], sids = new Map<string, string[]>()
  for (let r = 3; r <= range.e.r; r++) { // Excel row 4 = index 3
    const first = cell(r, 0), last = cell(r, 1)
    if (!first && !last) continue
    const team = cell(r, 5), emails = (cell(r, 3).match(/[^\s/,;]+@[^\s/,;]+\s*\((?:[^)]*\b)?(?:SID|COMMS)\b[^)]*\)/gi) || []).map((x) => x.replace(/\s*\(.*/, ''))
    if (team && emails.length) sids.set(team, [...new Set([...(sids.get(team) || []), ...emails])])
    coaches.push({ row: r + 1, first, last, alma: cell(r, 4), current: cell(r, 5), colleges: cell(r, 7), title: cell(r, 8), years: cell(r, 10), nfl: cell(r, 11).toUpperCase() === 'Y', nflTeams: cell(r, 12), nflYears: cell(r, 13) })
  }
  return { coaches, keepSids: () => { try { localStorage.setItem(KEY, JSON.stringify([...sids].map(([team, emails]) => ({ team, emails })))) } catch { /* private window */ } } }
}
/** The tracker's own SID and comms emails stay in this browser, saved on upload and never sent to the site. */
export function trackerSids(team: string): string[] {
  let all: { team: string; emails: string[] }[] = []
  try { all = JSON.parse(localStorage.getItem(KEY) || '[]') } catch { /* nothing saved */ }
  return [...new Set(all.filter((x) => sameTeam(x.team, team)).flatMap((x) => x.emails))]
}
