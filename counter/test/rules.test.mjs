import test from "node:test";
import assert from "node:assert/strict";
import { cleanSolve, cleanStart, latestOf, easternDate, numberAt, puzzleOk, shape, MAX_MOVES } from "../src/rules.js";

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

test("the newest post, read from the feed", () => {
  const feed = items => '<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title><![CDATA[The Holliston Ledger]]></title><link>https://www.hollistonledger.com</link>' + items.join("") + "</channel></rss>";
  const item = (title, sub, link, date) => "<item><title>" + title + "</title><description>" + sub + "</description><link>" + link + "</link><guid isPermaLink=\"false\">" + link + "</guid><pubDate>" + date + "</pubDate><enclosure url=\"https://example.com/x.jpg\" length=\"0\" type=\"image/jpeg\"/><content:encoded><![CDATA[<p>The whole article, with <a href=\"https://example.com\">a link</a>.</p>]]></content:encoded></item>";
  const older = item("<![CDATA[An older post]]>", "<![CDATA[Its subtitle]]>", "https://www.hollistonledger.com/p/older", "Tue, 29 Dec 2026 12:00:00 GMT");
  // the first item is the newest; the wrapper comes off, and the link loses its tracking tail
  assert.deepEqual(latestOf(feed([item("<![CDATA[A sample headline & a second clause]]>", "<![CDATA[A sample subtitle, with a \u201cquote\u201d.]]>", "https://www.hollistonledger.com/p/a-sample?utm_source=rss&utm_medium=feed", "Thu, 31 Dec 2026 12:00:22 GMT"), older])),
    { title: "A sample headline & a second clause", subtitle: "A sample subtitle, with a \u201cquote\u201d.", url: "https://www.hollistonledger.com/p/a-sample", date: "2026-12-31T12:00:22.000Z" });
  // a feed that writes its text plainly, with entities and stray markup, reads the same
  assert.deepEqual(latestOf(feed([item("A sample headline &amp; a second clause", "A sample subtitle, with a &#8220;quote&#8221;.  <b>Bold</b>\n", "https://www.hollistonledger.com/p/a-sample", "Thu, 31 Dec 2026 12:00:22 GMT")])),
    { title: "A sample headline & a second clause", subtitle: "A sample subtitle, with a \u201cquote\u201d. Bold", url: "https://www.hollistonledger.com/p/a-sample", date: "2026-12-31T12:00:22.000Z" });
  // nothing in a title can become markup on the page: tags are dropped here, and the page sets it as text
  assert.equal(latestOf(feed([item("<![CDATA[Hello <script>alert(1)</script> there]]>", "x", "https://www.hollistonledger.com/p/a", "x")])).title, "Hello alert(1) there");
  // a subtitle that only repeats the headline is dropped; a date that cannot be read is left out; a long headline is cut with an ellipsis
  const odd = latestOf(feed([item("Same", "Same", "https://hollistonledger.com/p/same", "sometime")]));
  assert.deepEqual(odd, { title: "Same", subtitle: "", url: "https://hollistonledger.com/p/same", date: "" });
  const long = latestOf(feed([item("word ".repeat(80), "x", "https://www.hollistonledger.com/p/long", "Thu, 31 Dec 2026 12:00:22 GMT")]));
  assert.ok(long.title.length <= 160 && long.title.endsWith("\u2026"));
  // only a link to the Ledger's own site is passed along
  for (const link of ["https://example.com/p/a", "http://www.hollistonledger.com/p/a", "https://www.hollistonledger.com.example.com/p/a", "https://examplehollistonledger.com/p/a", "javascript:alert(1)", "https://user:pw@www.hollistonledger.com/p/a", "", "not a link"])
    assert.equal(latestOf(feed([item("A title", "A subtitle", link, "Thu, 31 Dec 2026 12:00:22 GMT")])), null, link);
  // and a feed with nothing to show gives nothing
  for (const bad of [feed([]), feed([item("", "A subtitle", "https://www.hollistonledger.com/p/a", "x")]), "", "<html><body>Just a moment...</body></html>", null, undefined, 42, {}])
    assert.equal(latestOf(bad), null, String(bad).slice(0, 40));
});
