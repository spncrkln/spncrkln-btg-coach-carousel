// Cards belong to a coach, not to a spreadsheet row number. When a new tracker is uploaded,
// every card is matched back to its coach by name, and takes on that coach's new row number.
import { norm, nameVariants } from "./names.mjs";
import { strictSame } from "./teamnames.mjs";

const key = (first, last) => norm(`${first} ${last}`).trim();
const list = (s) => String(s || "").split(",").map((x) => x.trim()).filter(Boolean);

// How well a tracker row fits what we already know about the coach on a card.
function score(c, card, old) {
  let n = 0;
  if (old) {
    if (old.alma && norm(old.alma) === norm(c.alma)) n += 4;
    const had = list(old.colleges).map((x) => norm(x));
    n += list(c.colleges).filter((x) => had.includes(norm(x))).length;
  }
  for (const tm of [card.from_team, card.to_team]) if (tm && [c.current, ...list(c.colleges)].some((x) => strictSame(x, tm))) n += 2;
  if (c.row === card.row) n += 0.5;
  return n;
}

// Updates rows in place. Returns how many moved and which coaches couldn't be found.
export function relink(cards, roster, oldRoster = []) {
  const oldByRow = new Map(oldRoster.map((c) => [c.row, c]));
  const exact = new Map(), loose = new Map();
  const add = (m, k, c) => { if (!m.has(k)) m.set(k, []); if (!m.get(k).includes(c)) m.get(k).push(c); };
  for (const c of roster) {
    add(exact, key(c.first, c.last), c);
    for (const v of nameVariants(c.first, c.last)) add(loose, v, c);
  }
  let moved = 0; const lost = [];
  for (const m of cards) {
    if (m.row == null && !m.unlinked) continue; // logged by hand without a row, on purpose
    const name = norm(m.coach_name).trim();
    let old = oldByRow.get(m.row);
    if (old && key(old.first, old.last) !== name) old = null;
    let cands = exact.get(name) || [];
    if (!cands.length) {
      const [f, ...rest] = name.split(" ");
      const vars = nameVariants(f, rest.join(" "));
      cands = [...new Set(vars.flatMap((v) => loose.get(v) || []))];
      // A nickname match alone isn't proof: something else about the coach has to line up too.
      cands = cands.filter((c) => score(c, m, old) >= 1);
    }
    const best = cands.map((c) => [score(c, m, old), c]).sort((a, b) => b[0] - a[0])[0]?.[1];
    if (best) { if (best.row !== m.row) moved++; m.row = best.row; delete m.unlinked; }
    else { if (m.row != null) lost.push(m.coach_name); m.row = null; m.unlinked = true; }
  }
  return { moved, lost: [...new Set(lost)] };
}
