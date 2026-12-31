// Runs the real service locally (Cloudflare's own runtime, local storage) and talks to it over HTTP.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SITE = "https://puzzles.hollistonledger.com";
let port = 8801;

async function start(when, dir, feed) {
  const p = port++, base = "http://127.0.0.1:" + p;
  const child = spawn("npx", ["wrangler", "dev", "--port", String(p), "--ip", "127.0.0.1", "--persist-to", dir, "--var", "TEST_NOW:" + when].concat(feed ? ["--var", "FEED_URL:" + feed] : []),
    { cwd: new URL("..", import.meta.url).pathname, env: { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "1" }, stdio: "ignore", detached: true });
  for (let i = 0; i < 80; i++) {
    await new Promise(r => setTimeout(r, 500));
    try { const r = await fetch(base + "/"); if (r.ok) return { base, stop: () => { try { process.kill(-child.pid, "SIGKILL"); } catch (_) {} } }; } catch (_) {}
  }
  try { process.kill(-child.pid, "SIGKILL"); } catch (_) {}
  throw new Error("the service did not start");
}
const solve = (base, body, origin = SITE) => fetch(base + "/solve", { method: "POST", headers: origin ? { Origin: origin, "Content-Type": "text/plain" } : {}, body: typeof body === "string" ? body : JSON.stringify(body) });
const begin = (base, body, origin = SITE) => fetch(base + "/start", { method: "POST", headers: origin ? { Origin: origin, "Content-Type": "text/plain" } : {}, body: typeof body === "string" ? body : JSON.stringify(body) });
const whole = async (base, p) => (await fetch(base + "/totals?p=" + p, { headers: { Origin: SITE } })).json();
const totals = async (base, p) => (await whole(base, p)).totals;

test("a numbered day: solves are counted, junk is refused, counts survive a restart", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ctr-"));
  let s = await start("2027-01-09T15:00:00Z", dir);
  try {
    const up = await fetch(s.base + "/"); assert.equal(up.status, 200); assert.match(await up.text(), /ok/);
    assert.deepEqual(await totals(s.base, "no-003"), { "fold/easy": {}, "fold/standard": {}, "fold/hard": {}, "balance/4": {}, "balance/5": {}, "balance/6": {},
      "column/easy": {}, "column/standard": {}, "column/hard": {}, "hogwash/easy": {}, "hogwash/standard": {}, "hogwash/hard": {} });

    const first = await solve(s.base, { p: "no-003", g: "fold", s: "easy", m: 2 });
    assert.equal(first.status, 200);
    assert.equal(first.headers.get("access-control-allow-origin"), SITE);
    assert.deepEqual((await first.json()).totals["fold/easy"], { "2": 1 });        // the answer already includes this solve

    // fifty at once: none lost
    const many = await Promise.all(Array.from({ length: 50 }, (_, i) => solve(s.base, { p: "no-003", g: "fold", s: "easy", m: 2 + (i % 3) })));
    assert.ok(many.every(r => r.status === 200));
    assert.deepEqual((await totals(s.base, "no-003"))["fold/easy"], { "2": 18, "3": 17, "4": 16 });

    await solve(s.base, { p: "no-002", g: "balance", s: "6", m: 72 });
    await solve(s.base, { p: "no-003", g: "balance", s: "6", m: 5000 });            // a very long game is counted as 200
    assert.deepEqual((await totals(s.base, "no-002"))["balance/6"], { "72": 1 });
    assert.deepEqual((await totals(s.base, "no-003"))["balance/6"], { "200": 1 });
    assert.deepEqual((await totals(s.base, "no-001"))["fold/easy"], {});            // one puzzle's counts stay out of another's

    // refused
    for (const [what, r, want] of [
      ["another site", await solve(s.base, { p: "no-003", g: "fold", s: "easy", m: 2 }, "https://example.com"), 403],
      ["no site at all", await solve(s.base, { p: "no-003", g: "fold", s: "easy", m: 2 }, null), 403],
      ["a puzzle not out yet", await solve(s.base, { p: "no-004", g: "fold", s: "easy", m: 2 }), 400],
      ["the preview, after the launch", await solve(s.base, { p: "preview", g: "fold", s: "easy", m: 2 }), 400],
      ["a game that doesn't exist", await solve(s.base, { p: "no-003", g: "chess", s: "easy", m: 2 }), 400],
      ["a size from the other game", await solve(s.base, { p: "no-003", g: "fold", s: "6", m: 2 }), 400],
      ["no moves", await solve(s.base, { p: "no-003", g: "fold", s: "easy", m: 0 }), 400],
      ["moves as text", await solve(s.base, { p: "no-003", g: "fold", s: "easy", m: "2" }), 400],
      ["not JSON", await solve(s.base, "hello"), 400],
      ["far too long", await solve(s.base, JSON.stringify({ p: "no-003", g: "fold", s: "easy", m: 2, x: "y".repeat(500) })), 400],
      ["totals for a made-up puzzle", await fetch(s.base + "/totals?p=whatever"), 400],
      ["totals with no puzzle", await fetch(s.base + "/totals"), 400],
      ["another path", await fetch(s.base + "/admin"), 404],
      ["deleting", await fetch(s.base + "/solve", { method: "DELETE", headers: { Origin: SITE } }), 404],
    ]) assert.equal(r.status, want, what);
    assert.deepEqual((await totals(s.base, "no-003"))["fold/easy"], { "2": 18, "3": 17, "4": 16 });   // none of that changed anything

    // another site's page is not given permission to read
    const other = await fetch(s.base + "/totals?p=no-003", { headers: { Origin: "https://example.com" } });
    assert.equal(other.headers.get("access-control-allow-origin"), null);
    const pre = await fetch(s.base + "/solve", { method: "OPTIONS", headers: { Origin: SITE, "Access-Control-Request-Method": "POST" } });
    assert.equal(pre.status, 204); assert.equal(pre.headers.get("access-control-allow-origin"), SITE);

    // starts and finishes. So far nothing above sent a start, or said its start was counted: all of it reads as solves only.
    let w = await whole(s.base, "no-003");
    assert.equal(w.started["fold/easy"], 0); assert.equal(w.finished["fold/easy"], 0); assert.equal(Object.keys(w.started).length, 12); assert.equal(Object.keys(w.finished).length, 12);
    // five readers begin The Fold's hard page and three of them solve it; one solve comes from an older copy of the page, with no start behind it
    const begun = await Promise.all(Array.from({ length: 5 }, () => begin(s.base, { p: "no-003", g: "fold", s: "hard" })));
    assert.ok(begun.every(r => r.status === 204));
    assert.equal(begun[0].headers.get("access-control-allow-origin"), SITE);
    for (const m of [3, 3, 6]) assert.equal((await solve(s.base, { p: "no-003", g: "fold", s: "hard", m, b: 1 })).status, 200);
    const old = await (await solve(s.base, { p: "no-003", g: "fold", s: "hard", m: 4 })).json();
    assert.deepEqual(old.totals["fold/hard"], { "3": 2, "4": 1, "6": 1 });           // four solves in all
    assert.equal(old.started["fold/hard"], 5); assert.equal(old.finished["fold/hard"], 3);   // three of five who began it finished
    w = await whole(s.base, "no-003");
    assert.equal(w.started["fold/hard"], 5); assert.equal(w.finished["fold/hard"], 3); assert.equal(w.started["fold/easy"], 0);
    assert.equal((await whole(s.base, "no-002")).started["fold/hard"], 0);           // one puzzle's starts stay out of another's
    // a solve can reach the counter before its start does: both are still counted
    assert.equal((await solve(s.base, { p: "no-003", g: "column", s: "easy", m: 6, b: 1 })).status, 200);
    assert.equal((await begin(s.base, { p: "no-003", g: "column", s: "easy" })).status, 204);
    w = await whole(s.base, "no-003"); assert.equal(w.started["column/easy"], 1); assert.equal(w.finished["column/easy"], 1);
    // refused starts change nothing
    for (const [what, r, want] of [
      ["a start from another site", await begin(s.base, { p: "no-003", g: "fold", s: "hard" }, "https://example.com"), 403],
      ["a start from no site at all", await begin(s.base, { p: "no-003", g: "fold", s: "hard" }, null), 403],
      ["a start on a puzzle not out yet", await begin(s.base, { p: "no-004", g: "fold", s: "hard" }), 400],
      ["a start on a game that doesn't exist", await begin(s.base, { p: "no-003", g: "chess", s: "hard" }), 400],
      ["a start on a size from the other game", await begin(s.base, { p: "no-003", g: "fold", s: "6" }), 400],
      ["a start that is not JSON", await begin(s.base, "hello"), 400],
      ["a start that is far too long", await begin(s.base, JSON.stringify({ p: "no-003", g: "fold", s: "hard", x: "y".repeat(500) })), 400],
      ["a solve whose start flag is not 1", await solve(s.base, { p: "no-003", g: "fold", s: "hard", m: 3, b: 7 }), 400],
      ["reading the starts path", await fetch(s.base + "/start", { headers: { Origin: SITE } }), 404],
    ]) assert.equal(r.status, want, what);
    w = await whole(s.base, "no-003"); assert.equal(w.started["fold/hard"], 5); assert.equal(w.finished["fold/hard"], 3);

    s.stop(); await new Promise(r => setTimeout(r, 1500));
    s = await start("2027-01-10T15:00:00Z", dir);                                   // the next day, same storage
    assert.deepEqual((await totals(s.base, "no-003"))["fold/easy"], { "2": 18, "3": 17, "4": 16 });
    w = await whole(s.base, "no-003"); assert.equal(w.started["fold/hard"], 5); assert.equal(w.finished["fold/hard"], 3);   // starts survive a restart too
    assert.equal((await solve(s.base, { p: "no-004", g: "fold", s: "easy", m: 3 })).status, 200);   // now it is out
  } finally { s.stop(); rmSync(dir, { recursive: true, force: true }); }
});

test("before the launch: only the preview exists", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ctr-"));
  const s = await start("2026-12-26T15:00:00Z", dir);
  try {
    assert.equal((await solve(s.base, { p: "preview", g: "balance", s: "5", m: 9 })).status, 200);
    assert.deepEqual((await totals(s.base, "preview"))["balance/5"], { "9": 1 });
    // the preview's starts: two begin, one of them finishes. The solve above, from before starts were counted, is not a finish.
    assert.equal((await begin(s.base, { p: "preview", g: "balance", s: "5" })).status, 204); assert.equal((await begin(s.base, { p: "preview", g: "balance", s: "5" })).status, 204);
    assert.equal((await solve(s.base, { p: "preview", g: "balance", s: "5", m: 7, b: 1 })).status, 200);
    const w = await whole(s.base, "preview"); assert.deepEqual(w.totals["balance/5"], { "7": 1, "9": 1 }); assert.equal(w.started["balance/5"], 2); assert.equal(w.finished["balance/5"], 1);
    assert.equal((await begin(s.base, { p: "no-001", g: "fold", s: "easy" })).status, 400);
    assert.equal((await solve(s.base, { p: "no-001", g: "fold", s: "easy", m: 2 })).status, 400);
    assert.equal((await fetch(s.base + "/totals?p=no-001")).status, 400);
  } finally { s.stop(); rmSync(dir, { recursive: true, force: true }); }
});

test("the newest post: read from the feed, held, and passed to the puzzle page only as a headline, a subtitle, a link and a date", async () => {
  // a feed of the test's own, which can be made to fail, and which counts how often it is read
  let reads = 0, mode = "ok";
  const xml = '<?xml version="1.0"?><rss version="2.0"><channel><title>The Holliston Ledger</title><item><title><![CDATA[A sample headline]]></title><description><![CDATA[A sample subtitle.]]></description><link>https://www.hollistonledger.com/p/a-sample?utm_source=rss</link><pubDate>Thu, 31 Dec 2026 12:00:22 GMT</pubDate><content:encoded><![CDATA[<p>The whole article.</p>]]></content:encoded></item></channel></rss>';
  const feed = createServer((req, res) => { reads++; if (mode === "ok") { res.writeHead(200, { "Content-Type": "application/rss+xml" }); res.end(xml); } else { res.writeHead(503); res.end("Just a moment..."); } });
  await new Promise(r => feed.listen(8791, "127.0.0.1", r));
  const dir = mkdtempSync(join(tmpdir(), "ctr-")), dir2 = mkdtempSync(join(tmpdir(), "ctr-"));
  let s = await start("2026-12-31T15:00:00Z", dir, "http://127.0.0.1:8791/feed"), down = null;
  try {
    const r = await fetch(s.base + "/latest", { headers: { Origin: SITE } });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("access-control-allow-origin"), SITE);
    assert.equal(r.headers.get("cache-control"), "public, max-age=300");
    assert.deepEqual(await r.json(), { title: "A sample headline", subtitle: "A sample subtitle.", url: "https://www.hollistonledger.com/p/a-sample", date: "2026-12-31T12:00:22.000Z" });
    assert.equal((await fetch(s.base + "/latest", { headers: { Origin: "https://example.com" } })).headers.get("access-control-allow-origin"), null);   // another site's page cannot read it
    // twenty more readers: the feed is not read again, and it going down changes nothing for them
    mode = "down";
    const more = await Promise.all(Array.from({ length: 20 }, () => fetch(s.base + "/latest", { headers: { Origin: SITE } }).then(x => x.json())));
    assert.ok(more.every(m => m.title === "A sample headline"));
    assert.equal(reads, 1);
    assert.equal((await fetch(s.base + "/latest", { method: "POST", headers: { Origin: SITE } })).status, 404);
    // the counter is untouched by any of it
    assert.equal((await fetch(s.base + "/totals?p=preview")).status, 200);
    // a service that has never been able to read the feed answers with nothing, and the page shows nothing
    down = await start("2026-12-31T15:00:00Z", dir2, "http://127.0.0.1:8791/feed");
    const none = await fetch(down.base + "/latest", { headers: { Origin: SITE } });
    assert.equal(none.status, 204); assert.equal(await none.text(), "");
    assert.equal((await fetch(down.base + "/latest", { headers: { Origin: SITE } })).status, 204);
    assert.equal(reads, 2);                                                           // and it does not hammer a feed that is down
  } finally { s.stop(); if (down) down.stop(); feed.close(); rmSync(dir, { recursive: true, force: true }); rmSync(dir2, { recursive: true, force: true }); }
});
