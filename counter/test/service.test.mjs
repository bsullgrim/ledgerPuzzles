// Runs the real service locally (Cloudflare's own runtime, local storage) and talks to it over HTTP.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SITE = "https://puzzles.hollistonledger.com";
let port = 8801;

async function start(when, dir) {
  const p = port++, base = "http://127.0.0.1:" + p;
  const child = spawn("npx", ["wrangler", "dev", "--port", String(p), "--ip", "127.0.0.1", "--persist-to", dir, "--var", "TEST_NOW:" + when],
    { cwd: new URL("..", import.meta.url).pathname, env: { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "1" }, stdio: "ignore", detached: true });
  for (let i = 0; i < 80; i++) {
    await new Promise(r => setTimeout(r, 500));
    try { const r = await fetch(base + "/"); if (r.ok) return { base, stop: () => { try { process.kill(-child.pid, "SIGKILL"); } catch (_) {} } }; } catch (_) {}
  }
  try { process.kill(-child.pid, "SIGKILL"); } catch (_) {}
  throw new Error("the service did not start");
}
const solve = (base, body, origin = SITE) => fetch(base + "/solve", { method: "POST", headers: origin ? { Origin: origin, "Content-Type": "text/plain" } : {}, body: typeof body === "string" ? body : JSON.stringify(body) });
const totals = async (base, p) => (await (await fetch(base + "/totals?p=" + p, { headers: { Origin: SITE } })).json()).totals;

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

    s.stop(); await new Promise(r => setTimeout(r, 1500));
    s = await start("2027-01-10T15:00:00Z", dir);                                   // the next day, same storage
    assert.deepEqual((await totals(s.base, "no-003"))["fold/easy"], { "2": 18, "3": 17, "4": 16 });
    assert.equal((await solve(s.base, { p: "no-004", g: "fold", s: "easy", m: 3 })).status, 200);   // now it is out
  } finally { s.stop(); rmSync(dir, { recursive: true, force: true }); }
});

test("before the launch: only the preview exists", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ctr-"));
  const s = await start("2026-12-26T15:00:00Z", dir);
  try {
    assert.equal((await solve(s.base, { p: "preview", g: "balance", s: "5", m: 9 })).status, 200);
    assert.deepEqual((await totals(s.base, "preview"))["balance/5"], { "9": 1 });
    assert.equal((await solve(s.base, { p: "no-001", g: "fold", s: "easy", m: 2 })).status, 400);
    assert.equal((await fetch(s.base + "/totals?p=no-001")).status, 400);
  } finally { s.stop(); rmSync(dir, { recursive: true, force: true }); }
});
