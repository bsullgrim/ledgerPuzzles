// The Holliston Ledger's puzzle counter.
//
// It does three things: takes in a start, takes in a solve, and hands back a puzzle's totals.
// It keeps counts only: one line per puzzle, game, size and number of moves, and one line per puzzle, game and
// size for how many readers began the page and how many of those finished it. No names, no reader
// identifiers, no network addresses, no logs of its own.
//
//   GET  /            "ok", to see that it is up
//   GET  /totals?p=   the totals for one puzzle ("preview" or "no-012")
//   GET  /latest      the Ledger's newest post, read from the Ledger's own public feed: its headline, subtitle, link and date.
//                     The page shows it at its foot. Nothing about the reader is kept or passed on, and nothing is stored.
//   POST /start       one start, a reader's first move on a page: {"p":"no-012","g":"fold","s":"easy"}
//   POST /solve       one solve: {"p":"no-012","g":"fold","s":"easy","m":3,"b":1}; answers with the new totals.
//                     "b":1 says the page sent this reader's start too, so the solve also counts as a finish.
import { DurableObject } from "cloudflare:workers";
import { FEED, SITE, cleanSolve, cleanStart, latestOf, puzzleOk, shape } from "./rules.js";

const HOLD = 20 * 1000;               // how long one running copy of the service reuses a puzzle's totals
const held = new Map();               // puzzle -> { at, body }

// The counts. One object holds them all, so two solves arriving together are counted one after the other.
export class Tally extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS solves (puzzle TEXT NOT NULL, game TEXT NOT NULL, size TEXT NOT NULL, " +
      "moves INTEGER NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (puzzle, game, size, moves))");
    // n: readers who began the page. done: how many of those solved it.
    ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS starts (puzzle TEXT NOT NULL, game TEXT NOT NULL, size TEXT NOT NULL, " +
      "n INTEGER NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (puzzle, game, size))");
  }
  begin(p, g, s) {
    this.ctx.storage.sql.exec(
      "INSERT INTO starts (puzzle, game, size, n, done) VALUES (?, ?, ?, 1, 0) " +
      "ON CONFLICT (puzzle, game, size) DO UPDATE SET n = n + 1", p, g, s);
  }
  add(p, g, s, m, began) {
    this.ctx.storage.sql.exec(
      "INSERT INTO solves (puzzle, game, size, moves, n) VALUES (?, ?, ?, ?, 1) " +
      "ON CONFLICT (puzzle, game, size, moves) DO UPDATE SET n = n + 1", p, g, s, m);
    if (began) this.ctx.storage.sql.exec(
      "INSERT INTO starts (puzzle, game, size, n, done) VALUES (?, ?, ?, 0, 1) " +
      "ON CONFLICT (puzzle, game, size) DO UPDATE SET done = done + 1", p, g, s);
    return this.totals(p);
  }
  totals(p) {
    return { solves: this.ctx.storage.sql.exec("SELECT game, size, moves, n FROM solves WHERE puzzle = ? ORDER BY game, size, moves", p).toArray(),
      starts: this.ctx.storage.sql.exec("SELECT game, size, n, done FROM starts WHERE puzzle = ? ORDER BY game, size", p).toArray() };
  }
}

const tally = env => env.TALLY.get(env.TALLY.idFromName("ledger-puzzles"));

// The Ledger's newest post. The feed is read at most once in fifteen minutes; if a read fails, the last good answer stands.
// FEED_URL is set only when the tests run the service against a feed of their own. It is never set on Cloudflare.
const FRESH = 15 * 60 * 1000;
let post = { at: 0, body: null, asking: null };
async function newest(env) {
  if (Date.now() - post.at < FRESH) return post.body;
  if (!post.asking) post.asking = (async () => {
    try {
      const r = await fetch(env.FEED_URL || FEED, { headers: { "Accept": "application/rss+xml, application/xml;q=0.9, text/xml;q=0.8", "User-Agent": "LedgerPuzzles/1.0 (+" + SITE + ")" }, signal: AbortSignal.timeout(6000) });
      const found = r.ok ? latestOf(await r.text()) : null;
      if (found) post.body = found;
    } catch (_) {}
    post.at = Date.now(); post.asking = null;         // a failed read is not tried again for fifteen minutes either
    return post.body;
  })();
  return post.asking;
}

export default {
  async fetch(request, env) {
    // TEST_NOW is set only when the tests run the service on a chosen date. It is never set on Cloudflare.
    const now = env.TEST_NOW ? Date.parse(env.TEST_NOW) : Date.now();
    const url = new URL(request.url), origin = request.headers.get("Origin");
    const cors = { "Vary": "Origin" };
    if (origin === SITE) cors["Access-Control-Allow-Origin"] = SITE;
    const send = (status, body, extra) => new Response(body == null ? null : typeof body === "string" ? body : JSON.stringify(body),
      { status, headers: Object.assign({ "Content-Type": typeof body === "string" ? "text/plain; charset=utf-8" : "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }, cors, extra) });

    try {
      if (request.method === "OPTIONS")
        return send(204, null, { "Access-Control-Allow-Methods": "GET, POST", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400" });

      if ((url.pathname === "/" || url.pathname === "/health") && request.method === "GET")
        return send(200, "Ledger Puzzles counter: ok\n");

      if (url.pathname === "/latest" && request.method === "GET") {
        const body = await newest(env);
        return body ? send(200, body, { "Cache-Control": "public, max-age=300" }) : send(204, null);
      }

      if (url.pathname === "/totals" && request.method === "GET") {
        const p = url.searchParams.get("p");
        if (!puzzleOk(p, now)) return send(400, { error: "no such puzzle" });
        const hit = held.get(p);
        let body = hit && Date.now() - hit.at < HOLD ? hit.body : null;
        if (!body) { const t = await tally(env).totals(p); body = shape(p, t.solves, t.starts); held.set(p, { at: Date.now(), body }); }
        return send(200, body, { "Cache-Control": "public, max-age=20" });
      }

      const start = url.pathname === "/start", solve = url.pathname === "/solve";
      if ((start || solve) && request.method === "POST") {
        if (origin !== SITE) return send(403, { error: "not from the puzzle page" });
        if (Number(request.headers.get("Content-Length")) > 1000) return send(400, { error: "too long" });
        const text = await request.text();
        if (text.length > 200) return send(400, { error: "too long" });
        let body = null; try { body = JSON.parse(text); } catch (_) {}
        const v = start ? cleanStart(body, now) : cleanSolve(body, now);
        if (!v) return send(400, { error: start ? "not a start" : "not a solve" });
        if (env.LIMITER) {                                   // Cloudflare's own rate limit, if one is attached
          const { success } = await env.LIMITER.limit({ key: request.headers.get("CF-Connecting-IP") || "unknown" });
          if (!success) return send(429, { error: "slow down" });
        }
        if (start) { await tally(env).begin(v.p, v.g, v.s); held.delete(v.p); return send(204, null); }
        const t = await tally(env).add(v.p, v.g, v.s, v.m, v.b), out = shape(v.p, t.solves, t.starts);
        held.set(v.p, { at: Date.now(), body: out });
        return send(200, out);
      }

      return send(404, { error: "not found" });
    } catch (e) {
      return send(500, { error: "the counter had a problem" });
    }
  }
};
