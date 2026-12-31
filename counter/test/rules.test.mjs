import test from "node:test";
import assert from "node:assert/strict";
import { cleanSolve, cleanStart, easternDate, numberAt, puzzleOk, shape, MAX_MOVES } from "../src/rules.js";

const at = s => Date.parse(s);

test("Eastern date and puzzle number", () => {
  assert.equal(easternDate(at("2027-01-07T04:59:00Z")), "2027-01-06");   // 11:59 p.m. Eastern the night before
  assert.equal(easternDate(at("2027-01-07T05:00:00Z")), "2027-01-07");   // midnight Eastern
  assert.equal(numberAt(at("2027-01-07T12:00:00-05:00")), 1);
  assert.equal(numberAt(at("2027-01-09T10:00:00-05:00")), 3);
  assert.equal(numberAt(at("2026-12-25T18:00:00-05:00")), -12);
  assert.equal(numberAt(at("2027-03-14T03:30:00-04:00")), 67);           // the day the clocks go forward
  assert.equal(numberAt(at("2027-04-07T23:00:00-04:00")), 91);
});

test("which puzzles exist", () => {
  const before = at("2026-12-25T18:00:00-05:00"), day3 = at("2027-01-09T10:00:00-05:00");
  assert.equal(puzzleOk("preview", before), true);
  assert.equal(puzzleOk("no-001", before), false);
  assert.equal(puzzleOk("preview", day3), false);
  assert.equal(puzzleOk("no-003", day3), true);
  assert.equal(puzzleOk("no-001", day3), true);
  assert.equal(puzzleOk("no-004", day3), false);                         // not yet
  assert.equal(puzzleOk("no-000", day3), false);
  assert.equal(puzzleOk("no-3", day3), false);
  assert.equal(puzzleOk("no-0003", day3), false);
  assert.equal(puzzleOk("NO-003", day3), false);
  assert.equal(puzzleOk("no-003; drop", day3), false);
  assert.equal(puzzleOk(undefined, day3), false);
  assert.equal(puzzleOk(3, day3), false);
  // ten minutes' grace either side of midnight
  assert.equal(puzzleOk("no-004", at("2027-01-09T23:55:00-05:00")), true);
  assert.equal(puzzleOk("no-004", at("2027-01-09T23:45:00-05:00")), false);
  assert.equal(puzzleOk("preview", at("2027-01-07T00:05:00-05:00")), true);
  assert.equal(puzzleOk("preview", at("2027-01-07T00:15:00-05:00")), false);
  assert.equal(puzzleOk("no-001", at("2027-01-06T23:55:00-05:00")), true);
  assert.equal(puzzleOk("no-1000", at("2029-10-03T12:00:00-04:00")), true);
});

test("what counts as a solve", () => {
  const day3 = at("2027-01-09T10:00:00-05:00"), ok = { p: "no-003", g: "fold", s: "easy", m: 2 };
  assert.deepEqual(cleanSolve(ok, day3), { ...ok, b: false });                    // as an older copy of the page sends it: a solve, not a finish
  assert.deepEqual(cleanSolve({ ...ok, b: 1 }, day3), { ...ok, b: true });        // the page counted this reader's start too
  assert.deepEqual(cleanSolve({ p: "no-002", g: "balance", s: "6", m: 72 }, day3), { p: "no-002", g: "balance", s: "6", m: 72, b: false });
  assert.deepEqual(cleanSolve({ p: "no-003", g: "column", s: "hard", m: 11, b: 1 }, day3), { p: "no-003", g: "column", s: "hard", m: 11, b: true });
  assert.deepEqual(cleanSolve({ p: "no-001", g: "hogwash", s: "standard", m: 1 }, day3), { p: "no-001", g: "hogwash", s: "standard", m: 1, b: false });   // a weekly case, sent under the day its week began
  assert.equal(cleanSolve({ p: "no-003", g: "column", s: "5", m: 3 }, day3), null);
  assert.equal(cleanSolve({ p: "no-003", g: "hogwash", s: "easy", m: 0 }, day3), null);
  assert.equal(cleanSolve({ ...ok, m: 5000 }, day3).m, MAX_MOVES);
  for (const bad of [null, [], "x", {}, { ...ok, p: "no-004" }, { ...ok, g: "chess" }, { ...ok, g: "__proto__" }, { ...ok, g: "constructor" },
    { ...ok, s: "6" }, { ...ok, s: 4 }, { ...ok, m: 0 }, { ...ok, m: -1 }, { ...ok, m: 2.5 }, { ...ok, m: "2" }, { ...ok, m: 1e9 }, { ...ok, m: NaN },
    { ...ok, b: 0 }, { ...ok, b: 2 }, { ...ok, b: true }, { ...ok, b: "1" }, { ...ok, b: null }])
    assert.equal(cleanSolve(bad, day3), null, JSON.stringify(bad));
});

test("what counts as a start", () => {
  const day3 = at("2027-01-09T10:00:00-05:00"), ok = { p: "no-003", g: "fold", s: "easy" };
  assert.deepEqual(cleanStart(ok, day3), ok);
  assert.deepEqual(cleanStart({ p: "no-001", g: "hogwash", s: "hard", extra: "ignored" }, day3), { p: "no-001", g: "hogwash", s: "hard" });
  assert.deepEqual(cleanStart({ p: "preview", g: "balance", s: "6" }, at("2026-12-30T19:00:00-05:00")), { p: "preview", g: "balance", s: "6" });
  for (const bad of [null, [], "x", {}, { ...ok, p: "no-004" }, { ...ok, p: "preview" }, { ...ok, g: "chess" }, { ...ok, g: "__proto__" }, { ...ok, s: "6" }, { ...ok, s: 4 }, { p: "no-003", g: "fold" }])
    assert.equal(cleanStart(bad, day3), null, JSON.stringify(bad));
});

test("the shape the page reads", () => {
  const out = shape("no-003", [{ game: "fold", size: "easy", moves: 2, n: 9 }, { game: "fold", size: "easy", moves: 3, n: 4 }, { game: "balance", size: "6", moves: 40, n: 1 }, { game: "other", size: "x", moves: 1, n: 1 }]);
  const none = { "fold/easy": 0, "fold/standard": 0, "fold/hard": 0, "balance/4": 0, "balance/5": 0, "balance/6": 0, "column/easy": 0, "column/standard": 0, "column/hard": 0, "hogwash/easy": 0, "hogwash/standard": 0, "hogwash/hard": 0 };
  assert.deepEqual(out, { p: "no-003", totals: { "fold/easy": { "2": 9, "3": 4 }, "fold/standard": {}, "fold/hard": {}, "balance/4": {}, "balance/5": {}, "balance/6": { "40": 1 },
    "column/easy": {}, "column/standard": {}, "column/hard": {}, "hogwash/easy": {}, "hogwash/standard": {}, "hogwash/hard": {} }, started: none, finished: none });
  assert.deepEqual(Object.keys(shape("preview", []).totals).length, 12);
  // starts and finishes ride along, every size present, and a row for a game that doesn't exist is left out
  const both = shape("no-003", [{ game: "fold", size: "easy", moves: 2, n: 9 }], [{ game: "fold", size: "easy", n: 14, done: 9 }, { game: "balance", size: "6", n: 5, done: 0 }, { game: "other", size: "x", n: 3, done: 3 }, { game: "constructor", size: "x", n: 1, done: 1 }]);
  assert.deepEqual(both.started, { ...none, "fold/easy": 14, "balance/6": 5 });
  assert.deepEqual(both.finished, { ...none, "fold/easy": 9 });
});
