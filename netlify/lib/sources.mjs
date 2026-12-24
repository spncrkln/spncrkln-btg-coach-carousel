// Where the scanner looks. Add or remove sources here.
// No date windows are applied anywhere: old news is filtered out after Claude reads it
// (see "already in tracker" logic in scan.mjs), never by limiting what gets pulled.

const gnews = (q) =>
  `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-US&gl=US&ceid=US:en`;
const bing = (q) => `https://www.bing.com/news/search?q=${encodeURIComponent(q)}&format=rss&count=100`;

// FootballScoop has no RSS feed. Its section pages load stories in the browser, so a scan only sees a few links there.
// The homepage and the two carousel trackers are still worth reading for the links in their tables.
export const SCOOP_PAGES = [
  "https://www.footballscoop.com/",
  "https://www.footballscoop.com/team/carousel-scoop/feed?page=0",
  "https://www.footballscoop.com/team/coordinator-carousel-scoop/feed?page=0",
];
// Its sitemaps list every story: the last few days, plus all of this month and last month.
export function scoopSitemaps(now = new Date()) {
  const month = (back) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1)).toISOString().slice(0, 7);
  return ["news", `sitemap-${month(0)}`, `sitemap-${month(1)}`].map((n) => `https://www.footballscoop.com/sitemaps/${n}.xml`);
}

const BROAD = [
  ["FootballScoop", "site:footballscoop.com"],
  ["247Sports", "site:247sports.com coach (hired OR fired OR coordinator OR retire OR dies)"],
  ["On3", "site:on3.com coach (hired OR fired OR coordinator OR retire OR dies)"],
  ["Coordinators", 'football ("offensive coordinator" OR "defensive coordinator" OR "special teams coordinator") (hired OR named OR fired)'],
  ["Head coach changes", 'football "head coach" (fired OR "parted ways" OR hired OR named OR resigns)'],
  ["Assistants", 'football coach ("named" OR "hired" OR "joins staff") (assistant OR "position coach" OR "line coach")'],
  ["Retirements", 'football coach (retires OR retirement OR "steps down")'],
  ["Deaths", 'former football coach (dies OR died OR "passed away" OR obituary)'],
  ["NFL staff", 'NFL (coach OR coordinator) (fired OR hired OR interim OR "parted ways")'],
  ["CFL staff", "CFL coach (hired OR fired OR coordinator)"],
  ["School releases", 'football "announced" ("defensive coordinator" OR "offensive coordinator" OR "head coach") athletics'],
];

export const RSS_FEEDS = [
  { name: "ESPN College Football", url: "https://www.espn.com/espn/rss/ncf/news" },
  { name: "ESPN NFL", url: "https://www.espn.com/espn/rss/nfl/news" },
  ...BROAD.map(([n, q]) => ({ name: `Google News · ${n}`, url: gnews(q) })),
  ...BROAD.map(([n, q]) => ({ name: `Bing News · ${n}`, url: bing(q.replace(/site:(\S+)/, "site:$1")) })),
];

// Targeted searches by coach name: every coach in the tracker gets searched by name,
// a slice per scan, cycling through the whole list (about every 12 hours).
export const NAMES_PER_QUERY = 8;
export const NAME_QUERIES_PER_SCAN = 80;
export function nameQuery(coaches) {
  const names = coaches.map((c) => `"${c.first.replace(/"/g, "")} ${c.last.replace(/"/g, "")}"`).join(" OR ");
  return { name: "Google News · Coach names", url: gnews(`(${names}) coach`) };
}

// Cheap filter before any article is fetched or sent to Claude.
export const MOVE_WORDS =
  /coach|coordinator|hire|hiring|fire[ds]?\b|parted ways|resign|retire|promot|named|interim|staff|joins|join |lands|tabbed|interview|dismiss|let go|steps? down|stepping down|out at|passed away|dies|died|death|dead at|obituar|funeral|memorial|mourn|\(\d{4}-\d{4}\)|tapped|elevat|reassign|leaving|departs|move[sd]? on/i;
