// The rules the counter keeps, in plain functions so they can be tested without Cloudflare.
// Keep SITE, FIRST_DAY and SIZES in step with the puzzle page (src/app.js).

export const SITE = "https://puzzles.hollistonledger.com";
export const FIRST_DAY = "2027-01-07";                 // the day of No. 1, Eastern time
// Hogwash is weekly: the page sends its solves under the number of the day the week began, and its "moves" are filings.
export const SIZES = { fold: ["easy", "standard", "hard"], balance: ["4", "5", "6"], column: ["easy", "standard", "hard"], hogwash: ["easy", "standard", "hard"] };
export const MAX_MOVES = 200;                           // a longer game is counted as 200
const GRACE = 10 * 60 * 1000;                           // ten minutes, for a device whose clock runs fast or slow

// The Eastern calendar date, YYYY-MM-DD, at a given moment.
export function easternDate(ms) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(ms));
  const get = t => parts.find(p => p.type === t).value;
  return get("year") + "-" + get("month") + "-" + get("day");
}

const dayCount = s => { const a = s.split("-").map(Number); return Math.round(Date.UTC(a[0], a[1] - 1, a[2]) / 864e5); };

// The puzzle number on a given moment: 1 on the first day, 0 or less before it.
export function numberAt(ms) { return dayCount(easternDate(ms)) - dayCount(FIRST_DAY) + 1; }

// Is this the name of a puzzle that exists by now? "preview" before the first day, then "no-001" up to the current number.
export function puzzleOk(p, ms) {
  if (p === "preview") return numberAt(ms - GRACE) < 1;
  const m = /^no-(\d{3,4})$/.exec(typeof p === "string" ? p : "");
  if (!m) return false;
  const n = Number(m[1]);
  return String(n).padStart(3, "0") === m[1] && n >= 1 && n <= numberAt(ms + GRACE);
}

// Is this a page that exists: a puzzle out by now, a game, and one of that game's sizes?
function pageOk(p, g, s, ms) {
  return puzzleOk(p, ms) && Object.prototype.hasOwnProperty.call(SIZES, g) && SIZES[g].includes(s);
}

// Check one solve as the page sends it. Returns the clean values, or null if anything is off.
// b: 1 says this reader's start on the page was counted too (see cleanStart), so the solve also counts as a finish.
// A solve with no b is one whose start was never counted: it began before starts were counted, or came from an older copy of the page.
export function cleanSolve(body, ms) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const { p, g, s, m, b } = body;
  if (!pageOk(p, g, s, ms)) return null;
  if (!Number.isInteger(m) || m < 1 || m > 100000) return null;
  if (b !== undefined && b !== 1) return null;
  return { p, g, s, m: Math.min(m, MAX_MOVES), b: b === 1 };
}

// Check one start as the page sends it: a reader's first move on a page. Returns the clean values, or null.
export function cleanStart(body, ms) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const { p, g, s } = body;
  if (!pageOk(p, g, s, ms)) return null;
  return { p, g, s };
}

// ---- the Ledger's latest post, for the line at the foot of the puzzle page ----
// The Ledger's own public feed. The service reads it, so a reader's browser asks nobody but this service.
export const FEED = "https://www.hollistonledger.com/feed";
const NAMED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", mdash: "\u2014", ndash: "\u2013", rsquo: "\u2019", lsquo: "\u2018", rdquo: "\u201d", ldquo: "\u201c", hellip: "\u2026" };
// Plain text from a piece of the feed: out of its CDATA wrapper, tags dropped, entities read, white space pulled together.
function plain(t, max) {
  let s = String(t || "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<[^>]*>/g, " ");
  s = s.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]{2,8});/gi, (m, e) => {
    if (e[0] !== "#") return Object.prototype.hasOwnProperty.call(NAMED, e.toLowerCase()) ? NAMED[e.toLowerCase()] : m;
    const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return n > 31 && n < 0x110000 && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : " "; });
  s = s.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return s.length > max ? s.slice(0, max - 1).trimEnd() + "\u2026" : s;
}
// The newest post in the feed: { title, subtitle, url, date }, or null if the feed does not hold one the page should show.
// Only a link to the Ledger's own site is passed along, so the service cannot be made to point readers anywhere else.
export function latestOf(xml) {
  if (typeof xml !== "string" || xml.length > 5000000) return null;
  const item = /<item[\s>][\s\S]*?<\/item>/i.exec(xml);
  if (!item) return null;
  const part = name => { const m = new RegExp("<" + name + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + name + ">", "i").exec(item[0]); return m ? m[1] : ""; };
  const title = plain(part("title"), 160), subtitle = plain(part("description"), 240), link = plain(part("link"), 500);
  let url; try { url = new URL(link); } catch (_) { return null; }
  if (url.protocol !== "https:" || !(url.hostname === "hollistonledger.com" || url.hostname.endsWith(".hollistonledger.com")) || url.username || url.password) return null;
  if (!title) return null;
  const when = Date.parse(plain(part("pubDate"), 80));
  return { title, subtitle: subtitle === title ? "" : subtitle, url: url.origin + url.pathname, date: Number.isFinite(when) ? new Date(when).toISOString() : "" };
}

// Rows from storage -> what the page reads, with every size present:
//   totals:   { "fold/easy": { "2": 9, "3": 4 }, ... }   solves, by number of moves
//   started:  { "fold/easy": 14, ... }                   readers who made a first move on the page
//   finished: { "fold/easy": 11, ... }                   how many of those went on to solve it
// finished over started is the share who finish a page they began. For a puzzle that came out after starts were
// first counted, finished is the same number as the solves in totals.
export function shape(p, rows, begun) {
  const totals = {}, started = {}, finished = {}, has = k => Object.prototype.hasOwnProperty.call(totals, k);
  for (const g of Object.keys(SIZES)) for (const s of SIZES[g]) { const k = g + "/" + s; totals[k] = {}; started[k] = 0; finished[k] = 0; }
  for (const r of rows || []) { const k = r.game + "/" + r.size; if (has(k)) totals[k][String(r.moves)] = Number(r.n); }
  for (const r of begun || []) { const k = r.game + "/" + r.size; if (has(k)) { started[k] = Number(r.n); finished[k] = Number(r.done); } }
  return { p, totals, started, finished };
}
