# Ledger Puzzles counter

The small service behind "Everyone so far" on [puzzles.hollistonledger.com](https://puzzles.hollistonledger.com), from The Holliston Ledger.

It does three things for the count: takes in a start, takes in a solve, and hands back a puzzle's totals.

It also does one thing that is not counting. It reads the Ledger's own public feed and hands the puzzle page the newest post's headline, subtitle, link and date (`/latest`), for the block at the foot of the page. A reader's browser asks only this service, so nothing loads from the newsletter's host until the reader taps the link. The feed is read at most once in fifteen minutes. Only a link to the Ledger's own site is ever passed along. Nothing about this is stored, and nothing about the reader is kept or sent on.

## What it keeps

One line per puzzle, game, size and number of moves, with a count. For example: No. 12, The Fold, easy, 3 folds: 14. Hogwash is weekly, so its solves are kept under the number of the day its week began, and its "moves" are filings.

One more line per puzzle, game and size, with two counts: how many readers began the page (made a first move on it), and how many of those went on to solve it. For example: No. 12, The Fold, hard: 20 began, 14 finished. The second over the first is the share who finish a page they began, which is the plainest sign of how hard it was.

The totals for a puzzle (`/totals?p=no-012`, or `preview` before the first day) carry all three: `totals` by number of moves, `started` and `finished`. Starts were first counted on December 30, 2026. A solve from before then, or from a copy of the page older than that, is in `totals` but is not a finish.

It keeps no names, no reader or device identifiers, no network addresses and no logs of its own.

## How it is guarded

(These are about the count. `/latest` takes nothing in: it only gives out what the Ledger has already published.)

- Only the puzzle page may send a start or a solve from a browser.
- It accepts only a puzzle that exists: "preview" before the first day, then No. 1 through the current number.
- Moves must be a whole number; a very long game is counted as 200.

These stop the casual case. The totals are for fun, not for the record.

## Running it

- `npm install`, then `npm test`. The tests start the service locally with Cloudflare's own runtime and local storage. No account or key is needed.
- `npm run dev` runs it at `http://127.0.0.1:8787`.
- Cloudflare puts a new version up when a push changes this folder. The counts live in storage built into the service (a Durable Object with SQLite), so there is no database to set up.

The rules live in `src/rules.js`. Keep `FIRST_DAY` and the sizes there in step with the puzzle page.
