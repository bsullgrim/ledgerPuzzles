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

// Check one solve as the page sends it. Returns the clean values, or null if anything is off.
export function cleanSolve(body, ms) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const { p, g, s, m } = body;
  if (!puzzleOk(p, ms)) return null;
  if (!Object.prototype.hasOwnProperty.call(SIZES, g) || !SIZES[g].includes(s)) return null;
  if (!Number.isInteger(m) || m < 1 || m > 100000) return null;
  return { p, g, s, m: Math.min(m, MAX_MOVES) };
}

// Rows from storage -> what the page reads: { "fold/easy": { "2": 9, "3": 4 }, ... } with every size present.
export function shape(p, rows) {
  const totals = {};
  for (const g of Object.keys(SIZES)) for (const s of SIZES[g]) totals[g + "/" + s] = {};
  for (const r of rows || []) { const k = r.game + "/" + r.size; if (totals[k]) totals[k][String(r.moves)] = Number(r.n); }
  return { p, totals };
}
