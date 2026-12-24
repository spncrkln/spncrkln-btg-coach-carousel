// Finds who handles football media (the SID or comms contact) at a school or team right now.
import { getStore } from "@netlify/blobs";
import { teamKey } from "./teamnames.mjs";

const sids = () => getStore({ name: "carousel-sid", consistency: "strong" });
export const sidKey = (team) => teamKey(team).replace(/[^a-z0-9]+/gi, "-");
export const getSid = (key) => sids().get(key, { type: "json" });
export const setSid = (key, v) => sids().setJSON(key, v);
export async function allSids() {
  const { blobs } = await sids().list();
  const out = await Promise.all(blobs.map((b) => getSid(b.key).catch(() => null)));
  return out.filter(Boolean);
}

const SYSTEM = `You verify sports information contacts for a documentary team that emails football programs.
Find who is the primary football media contact at the given school or team RIGHT NOW: the football SID, or football communications / media relations lead. Also give one backup football or athletics communications contact if there is one.

Rules:
- Check the program's own official staff directory or football media page first. A recent game notes PDF or press release from the program is also good. Use other sites only if those have nothing.
- Report an email only if you saw that exact address published. Never guess one from a pattern. Use null if it isn't published.
- source_url is the page where you saw the person in that job.
- Watch for people who have recently left or changed jobs. If the pages disagree or look old, say so in the note.
- Similar names are different schools (Miami FL and Miami OH, Washington and Washington State). Be sure you have the right one.

End with ONLY this JSON, no code fences:
{"contacts":[{"name":string,"title":string,"email":string|null,"role":"primary"|"backup","source_url":string}],"confidence":"high"|"medium"|"low","note":string}
note is one short plain sentence, or "" if there is nothing to add. Return an empty contacts list if you can't find anyone.`;

const web = (u) => (/^https?:\/\//i.test(String(u || "")) ? String(u) : null);

export function parseSid(text) {
  for (let i = text.lastIndexOf('{"contacts"'); i >= 0; i = i ? text.lastIndexOf('{"contacts"', i - 1) : -1) {
    const end = text.lastIndexOf("}");
    let j;
    try { j = JSON.parse(text.slice(i, end + 1)); } catch { continue; }
    if (!Array.isArray(j.contacts)) continue;
    const contacts = j.contacts.filter((c) => c && c.name).slice(0, 3).map((c) => ({
      name: String(c.name), title: String(c.title || ""), role: c.role === "backup" ? "backup" : "primary",
      email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(c.email || "").trim()) ? String(c.email).trim() : null,
      source_url: web(c.source_url),
    }));
    return { contacts, confidence: ["high", "medium", "low"].includes(j.confidence) ? j.confidence : "low", note: String(j.note || "") };
  }
  return null;
}

export async function lookupSid(team, level = "") {
  const key = process.env.BTG_CAROUSEL_ANTHROPIC_API_KEY;
  if (!key) throw new Error("BTG_CAROUSEL_ANTHROPIC_API_KEY is not set");
  const messages = [{ role: "user", content: `Today is ${new Date().toISOString().slice(0, 10)}. Team: ${team}${level ? ` (${level} football)` : ""}. Who is the football SID or football communications contact?` }];
  let text = "";
  for (let turn = 0; turn < 6; turn++) {
    const data = await call(key, messages);
    text += (data.content || []).filter((b) => b.type === "text").map((b) => b.text).join("");
    if (data.stop_reason !== "pause_turn") break;
    messages.push({ role: "assistant", content: data.content }); // long search: carry on where it paused
  }
  const out = parseSid(text);
  if (!out) throw new Error("The search finished without a readable answer. Try again.");
  return out;
}

async function call(key, messages) {
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    let res;
    try {
      res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST", signal: AbortSignal.timeout(240000),
        headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
        body: JSON.stringify({
          model: process.env.BTG_CAROUSEL_MODEL || "claude-sonnet-5-5", max_tokens: 8000, system: SYSTEM, messages,
          tools: [
            { type: "web_search_20260318", name: "web_search", max_uses: 5, allowed_callers: ["direct"] },
            { type: "web_fetch_20260318", name: "web_fetch", max_uses: 5, max_content_tokens: 25000, allowed_callers: ["direct"] },
          ],
        }),
      });
      if (res.ok) return await res.json();
    } catch (e) { lastErr = e; }
    if (res) {
      lastErr = new Error(`Claude API ${res.status}: ${(await res.text()).slice(0, 300)}`);
      if (![408, 409, 429, 500, 502, 503, 504, 529].includes(res.status)) throw lastErr;
    }
    await new Promise((r) => setTimeout(r, 5000 * 2 ** attempt));
  }
  throw lastErr;
}
