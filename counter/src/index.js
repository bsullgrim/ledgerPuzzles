// The Holliston Ledger's puzzle counter.
//
// It does two things: takes in a solve, and hands back a puzzle's totals.
// It keeps counts only: one line per puzzle, game, size and number of moves. No names, no reader
// identifiers, no network addresses, no logs of its own.
//
//   GET  /            "ok", to see that it is up
//   GET  /totals?p=   the totals for one puzzle ("preview" or "no-012")
//   POST /solve       one solve: {"p":"no-012","g":"fold","s":"easy","m":3}; answers with the new totals
import { DurableObject } from "cloudflare:workers";
import { SITE, cleanSolve, puzzleOk, shape } from "./rules.js";

const HOLD = 20 * 1000;               // how long one running copy of the service reuses a puzzle's totals
const held = new Map();               // puzzle -> { at, body }

// The counts. One object holds them all, so two solves arriving together are counted one after the other.
export class Tally extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS solves (puzzle TEXT NOT NULL, game TEXT NOT NULL, size TEXT NOT NULL, " +
      "moves INTEGER NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (puzzle, game, size, moves))");
  }
  add(p, g, s, m) {
    this.ctx.storage.sql.exec(
      "INSERT INTO solves (puzzle, game, size, moves, n) VALUES (?, ?, ?, ?, 1) " +
      "ON CONFLICT (puzzle, game, size, moves) DO UPDATE SET n = n + 1", p, g, s, m);
    return this.totals(p);
  }
  totals(p) {
    return this.ctx.storage.sql.exec("SELECT game, size, moves, n FROM solves WHERE puzzle = ? ORDER BY game, size, moves", p).toArray();
  }
}

const tally = env => env.TALLY.get(env.TALLY.idFromName("ledger-puzzles"));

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

      if (url.pathname === "/totals" && request.method === "GET") {
        const p = url.searchParams.get("p");
        if (!puzzleOk(p, now)) return send(400, { error: "no such puzzle" });
        const hit = held.get(p);
        let body = hit && Date.now() - hit.at < HOLD ? hit.body : null;
        if (!body) { body = shape(p, await tally(env).totals(p)); held.set(p, { at: Date.now(), body }); }
        return send(200, body, { "Cache-Control": "public, max-age=20" });
      }

      if (url.pathname === "/solve" && request.method === "POST") {
        if (origin !== SITE) return send(403, { error: "not from the puzzle page" });
        if (Number(request.headers.get("Content-Length")) > 1000) return send(400, { error: "too long" });
        const text = await request.text();
        if (text.length > 200) return send(400, { error: "too long" });
        let body = null; try { body = JSON.parse(text); } catch (_) {}
        const v = cleanSolve(body, now);
        if (!v) return send(400, { error: "not a solve" });
        if (env.LIMITER) {                                   // Cloudflare's own rate limit, if one is attached
          const { success } = await env.LIMITER.limit({ key: request.headers.get("CF-Connecting-IP") || "unknown" });
          if (!success) return send(429, { error: "slow down" });
        }
        const out = shape(v.p, await tally(env).add(v.p, v.g, v.s, v.m));
        held.set(v.p, { at: Date.now(), body: out });
        return send(200, out);
      }

      return send(404, { error: "not found" });
    } catch (e) {
      return send(500, { error: "the counter had a problem" });
    }
  }
};
