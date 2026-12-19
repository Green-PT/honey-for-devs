---
name: honey-ccr
description: >-
  Compress-Cache-Retrieve for huge, repetitive array tool output (logs, scan
  results, time series, event streams) before it enters context. Keeps an
  informative sample — endpoints, anomalies/change-points, head/tail — drops the
  redundant rest to a local cache, and leaves a retrievable hash. Use when a
  tool returns a long uniform JSON array you must read but mostly skim, and the
  full set is one command away if needed. Lossy-but-recoverable.
license: MIT
---

# Honey CCR

The cheapest token is the one not sent. A 500-row log read for one error line
costs 500 rows of context. CCR keeps the rows that carry signal and caches the
rest — recoverable by hash, so nothing is lost.

Borrowed from headroom's SmartCrusher. **Lossy by design** — only for data you
skim, never for payloads where every row matters (e.g. a code-review handoff
where the implementer needs all findings; use `eson encode` losslessly there).

## When to use

- A tool returns a **uniform JSON array** of many records (≥ ~5 items, redundant).
- You need to read it but mostly skim — logs, search hits, metrics, events.
- The full data stays reachable, so dropping the boring middle is safe.

## Don't use

- Small arrays (passes through untouched anyway) or non-array data.
- Any array where every element is load-bearing — encode it, don't crush it.

## How

```sh
tool-that-spews-json | eson crush          # → sampled view + sentinel; originals cached
eson retrieve <hash>                        # → the full original array, verbatim
```

`crush` prints the kept sample plus a sentinel
`{"_ccr":"<<ccr:HASH N_rows_offloaded>>"}`. When you need a dropped row, read the
hash from the sentinel and run `eson retrieve <hash>`.

- Cache dir: `.honey-ccr/` (override with `HONEY_CCR_DIR`).
- Below the size gate, `crush` returns the array unchanged with no sentinel — safe to pipe anything.

## Always-on hook (entry-time GC)

While Honey is active, a hook applies this automatically to Bash output in Claude Code,
Codex and OpenCode — no opt-in per call. Big uniform JSON arrays (≥20 items, ≥5k chars) are
crushed; repetitive text (≥25 lines) gets consecutive repeats collapsed to `⟨×N⟩`.
The original is always saved first. The sample always holds the first and last row and
each number column's lowest and highest. The rewritten result ends with a note: how many
rows are shown, counts per category (`By severity: warning 86, error 4`), and the path of
the saved file, one row per line. Take counts from the note. For a row that isn't shown,
`grep` the file; don't read it whole, that costs more than the sample saved.
`/honey off` disables the hook;
history already in context is immutable — this fires at entry, the only place a
hook can act.

Caveats: Claude Code needs 2.1.121+; older builds can't rewrite Bash output (a
session-start warning tells you). Codex runs the hook only after you approve it once
with `/hooks`. Manual `some-tool | eson crush` piping works on
any version — prefer it there.
