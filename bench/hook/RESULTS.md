# Automatic output compression: savings and quality

Measured 2026-12-19 with `hooks/shrink.js`, the code Claude Code, Codex and OpenCode run.
The readable version, with charts, is [docs/compression-benchmark.md](../../docs/compression-benchmark.md).

**In short:** answers are as good or better (1,646 of 1,668 right with compression, 1,603
without, over 26 models). On real work it saves 1.3% of Bash tokens, nearly all from a
change that loses nothing. Sampling long JSON pays when the agent only skims the output
and costs more than it saves when the agent has to go back for a row, so arrays under
5,000 characters are now left alone.

## Savings on real work

`node bench/hook/replay.mjs` replays the compressor over every Bash output recorded on one
developer's Mac (o200k tokens, local, nothing uploaded).

| Agent | Bash outputs | Tokens | Compressed | Their tokens | All Bash tokens saved |
|---|---:|---:|---:|---:|---:|
| Claude Code | 141,845 | 66.6M | 5,184 (3.7%) | 6.08M → 5.19M (−14.6%) | **1.3%** |
| Codex, direct shell calls | 29 | 8k | 0 | n/a | 0% |
| OpenCode | 260 | 98k | 0 | n/a | 0% |

Of the 886k tokens saved, 98.1% come from naming each file once in grep-style output,
1.7% from folding repeated lines and 0.2% from sampling JSON: real output is rarely a bare
JSON array. The Codex and OpenCode samples are too small to say anything about them.

Not built: cutting long build logs would add at most 0.1%. Cutting everything over 8,000
characters would save up to 13.5%, but that is mostly code the agent asked to read.

## Quality and cost on 26 models

`node bench/hook/api.mjs` prints every table below from `api-runs.jsonl`. One conversation
per command output (`bench/hook/fixtures.mjs`): the model runs the command, gets the raw
or the compressed output, and answers four questions over four turns, so the output stays
in context. It can `grep` or read any file the output names. Honey's rules (`AGENTS.md`)
are the system prompt, prompt caching is on, thinking and effort are each API's defaults.
Answers are computed from the data and matched exactly, the same way in both arms.

7 outputs, 28 questions; 7 of them need a row or value the hook took out. Two cost
columns, both against the raw run at list prices:

- **skimmed**: the questions the compressed output answers by itself
- **detail needed**: all questions, including the 7 that need a look-up

### Claude, 3 repeats

| Model | Outputs run | Right, raw | Right, compressed | of which detail | Cost, skimmed | Cost, detail needed | Look-ups (whole file) |
|---|---:|---:|---:|---:|---:|---:|---:|
| `claude-fable-5-2` | 21 | 84/84 | 84/84 | 21/21 | −31% | −18% | 19 (0) |
| `claude-haiku-5-5` | 21 | 84/84 | 83/84 | 20/21 | −5% | +7% | 25 (0) |
| `claude-opus-5-5` | 21 | 84/84 | 84/84 | 21/21 | −21% | −11% | 22 (0) |
| `claude-sonnet-5-5` | 21 | 84/84 | 83/84 | 21/21 | −15% | −3% | 21 (0) |
| **Claude** | 84 | 336/336 | 334/336 | 83/84 | −26% | −14% | 87 (0) |

### OpenAI, 3 repeats

| Model | Outputs run | Right, raw | Right, compressed | of which detail | Cost, skimmed | Cost, detail needed | Look-ups (whole file) |
|---|---:|---:|---:|---:|---:|---:|---:|
| `gpt-6-luna` | 21 | 82/84 | 84/84 | 21/21 | −18% | −5% | 22 (1) |
| `gpt-6.1-terra` | 21 | 84/84 | 84/84 | 21/21 | −18% | −7% | 19 (0) |
| `gpt-6.2-sol` | 20 | 78/80 | 80/80 | 21/21 | −0% | +25% | 18 (0) |
| `gpt-6.3-astra` | 20 | 79/80 | 80/80 | 21/21 | +0% | +26% | 18 (0) |
| **OpenAI** | 82 | 323/328 | 328/328 | 84/84 | −1% | +24% | 77 (1) |

### GreenPT, 2 repeats

| Model | Outputs run | Right, raw | Right, compressed | of which detail | Cost, skimmed | Cost, detail needed | Look-ups (whole file) |
|---|---:|---:|---:|---:|---:|---:|---:|
| `deepseek-v4-flash-0731` | 14 | 53/56 | 54/56 | 14/14 | −21% | −0% | 20 (2) |
| `deepseek-v4.1-flash` | 14 | 53/56 | 56/56 | 14/14 | −45% | −36% | 20 (1) |
| `deepseek-v4.1-flash-1017` | 14 | 53/56 | 56/56 | 14/14 | −3% | +26% | 44 (1) |
| `deepseek-v4.1-flash-1214` | 14 | 54/56 | 55/56 | 13/14 | −7% | +3% | 23 (0) |
| `glm-5.2` | 14 | 54/56 | 55/56 | 14/14 | −21% | −5% | 14 (0) |
| `glm-5.3` | 14 | 52/56 | 56/56 | 14/14 | −18% | −8% | 15 (0) |
| `glm-5.3-flash` | 14 | 53/56 | 55/56 | 14/14 | −18% | −5% | 14 (0) |
| `kimi-k2.6` | 13 | 43/52 | 49/52 | 13/14 | −12% | −5% | 13 (2) |
| `kimi-k2.7-code` | 14 | 48/56 | 52/56 | 14/14 | −20% | −9% | 15 (1) |
| `kimi-k3` | 14 | 55/56 | 56/56 | 14/14 | −20% | −5% | 15 (0) |
| `kimi-k3.1-pro` | 14 | 54/56 | 56/56 | 14/14 | −20% | +1% | 17 (0) |
| **GreenPT** | 153 | 572/612 | 600/612 | 152/154 | −19% | −4% | 210 (7) |

### GreenPT `-honey` endpoints, 2 repeats

Billed at their base model's price (checked against credits used).

| Model | Outputs run | Right, raw | Right, compressed | of which detail | Cost, skimmed | Cost, detail needed | Look-ups (whole file) |
|---|---:|---:|---:|---:|---:|---:|---:|
| `deepseek-v4.1-flash-1214-honey` | 14 | 53/56 | 55/56 | 13/14 | −22% | −7% | 29 (0) |
| `glm-5.2-honey` | 14 | 52/56 | 56/56 | 14/14 | −23% | −6% | 15 (0) |
| `glm-5.2-honey-lite` | 14 | 54/56 | 56/56 | 14/14 | −16% | +1% | 16 (1) |
| `glm-5.2-honey-ultra` | 14 | 52/56 | 53/56 | 14/14 | −11% | −0% | 15 (1) |
| `glm-5.3-flash-honey` | 14 | 54/56 | 55/56 | 14/14 | −13% | +2% | 15 (0) |
| `glm-5.3-honey` | 14 | 54/56 | 53/56 | 13/14 | −14% | −0% | 15 (1) |
| `kimi-k3.1-pro-honey` | 14 | 53/56 | 56/56 | 14/14 | −26% | −5% | 13 (0) |
| **GreenPT -honey** | 98 | 372/392 | 384/392 | 96/98 | −19% | −3% | 118 (3) |

All 26 models:

| Model | Outputs run | Right, raw | Right, compressed | of which detail | Cost, skimmed | Cost, detail needed | Look-ups (whole file) |
|---|---:|---:|---:|---:|---:|---:|---:|
| **All** | 417 | 1603/1668 | 1646/1668 | 415/420 | −13% | +6% | 492 (11) |

### What this says

- **Quality.** Claude 334/336 compressed against 336/336 raw, OpenAI 328/328 against
  323/328, GreenPT 600/612 against 572/612, the `-honey` endpoints 384/392 against
  372/392. Most raw misses are miscounts (30 repeated lines counted as 28 or 34); the
  note gives the count. No model is worse with compression by more than one answer.
  Kimi K2.6 and K2.7 Code returned an empty answer 16 times (10 raw, 6 compressed).
- **Skimming is cheaper on 24 of 26 models**, by 3 to 45%. GPT-6.2 Sol and GPT-6.3 Astra
  gain nothing.
- **With look-ups, 18 models still cost the same as raw or less** (0 to 36% less) and 8 cost more:
  five by 1 to 7%, and GPT-6.2 Sol, GPT-6.3 Astra and DeepSeek v4.1 Flash 1017 by about
  25%. That DeepSeek endpoint looked things up two to three times as often as the rest.
- **One wording for all.** No model needed its own; see the comparison below.
- **Energy, measured by GreenPT** on its 18 models: 29% less on the skimmed questions,
  7% less over all questions.

By what the hook did, all 26 models:

| What the hook does | Outputs | Right, raw | Right, compressed | Cost, skimmed | Cost, detail needed | Energy, skimmed | Energy, detail needed |
|---|---|---:|---:|---:|---:|---:|---:|
| Names each file once | grep, env | 472/480 | 472/480 | −5% | −5% | −7% | −7% |
| Folds repeated lines | deploy, install | 424/468 | 463/468 | −9% | +4% | −40% | −27% |
| Samples a JSON array | pods, requests, lint | 707/720 | 711/720 | −24% | +14% | −38% | +6% |

By output:

| Output | Cells | Raw right | Compressed right | of which detail | Cost, skimmed | Cost, detail needed | Lookups (whole file) |
|---|---:|---:|---:|---:|---:|---:|---:|
| pods | 60 | 231/240 | 238/240 | 120/120 | −35% | +4% | 124 (0) |
| requests | 60 | 239/240 | 237/240 | 120/120 | −21% | +11% | 108 (3) |
| lint | 60 | 237/240 | 236/240 | 118/120 | −13% | +27% | 158 (0) |
| deploy | 60 | 224/240 | 236/240 | 57/60 | −5% | +18% | 64 (1) |
| grep | 60 | 235/240 | 235/240 | 0/0 | −4% | −4% | 3 (0) |
| env | 60 | 237/240 | 237/240 | 0/0 | −5% | −5% | 20 (7) |
| install | 57 | 200/228 | 227/228 | 0/0 | −14% | −14% | 15 (0) |

### The array that was too small to sample

These runs had an eighth output: 50 issues as JSON, 3,800 characters. Sampled, it cost
20% more than raw on the skimmed questions and 59% more with look-ups (234 of 240 right
against 227): too little to gain, and models went back to the file anyway. The hook
sampled arrays from 2,000 characters then. It now starts at 5,000, between this array and
the smallest one that paid (5,500 characters), and `issues` is out of the tables above.
Its runs stay in `api-runs.jsonl`. With it included the totals were 1,880 of 1,908 right
against 1,830, cost −11% skimmed and +11% with look-ups.

### Why a look-up is expensive

A look-up is one more request, and every request re-reads the whole conversation. Here
that is about 4,000 tokens; in a real session it is 50,000 to 100,000, so a look-up there
costs more than in this test, and so does every later turn the saved tokens are not in.
The percentages above compare models; the replay above is the estimate for real work.
The hook logs each shortened output and each read-back, so `honey-usage --savings` shows
the real balance on your own sessions.

### The note's wording

Before: `[honey: kept 15 of 90 rows. Full array: <file>]`. Now the note gives counts per
category, the sample always holds each number column's lowest and highest row, the file
has one row per line, and the note says to `grep` it. All eight outputs, old wording against
new:

| Model | Right, old / new | Cost skimmed, old / new | Cost detail needed, old / new | Whole-file reads, old / new |
|---|---:|---:|---:|---:|
| `claude-sonnet-5-5` | 96/96 / 95/96 | −12% / −12% | +13% / +2% | 7 / 0 |
| `claude-haiku-5-5` | 93/96 / 95/96 | +8% / +4% | +14% / +14% | 12 / 0 |
| `gpt-6.1-terra` | 96/96 / 96/96 | −4% / −18% | +7% / −5% | 8 / 0 |
| `gpt-6-luna` | 95/96 / 96/96 | −0% / −15% | +7% / −1% | 14 / 2 |
| `glm-5.3-flash` | 58/64 / 63/64 | +0% / −11% | +13% / +4% | 4 / 0 |
| `deepseek-v4.1-flash-1214` | 64/64 / 63/64 | +6% / −1% | +20% / +11% | 3 / 0 |

With the old wording models read the whole file back in 48 of 147 look-ups; with the new
one in 16 of 659. Before the lowest and highest rows were always shown, 4 models (Haiku 5.5, Sonnet 5.5,
Kimi K3.1 Pro, GLM-5.3 `-honey`) answered "which request was slowest?" from the sample
and got it wrong; after, none did.

## Against a compressing proxy

Caveman 5.1.0 shortens tool results in a local proxy between the agent and the provider,
and picks the lines to keep with the user's question. Its release binaries were run
as-is, default settings, cache warming off. Reproduce: `bench/hook/vs-proxy.mjs` (offline)
and `bench/hook/api.mjs` with the `proxy` arm (live).

**Offline, real outputs** (every tenth recorded Bash output, 14,205 outputs, 6.77M tokens,
each sent with the user's latest message; nothing left the machine):

| | Tokens removed | Outputs changed | Outputs with lines dropped |
|---|---:|---:|---:|
| Honey hook | 1.4% | 3.8% | 0.1% |
| Caveman proxy | 15.6% | 14.6% | 15.8% |

By output size the proxy removes 2% under 500 tokens, 12% from 500 to 2,000 and 28% from
2,000 to 8,000; the hook 1%, 2% and 1%. One output got no answer from the proxy within
20 seconds, and an earlier run stalled on one for over two minutes.

**Live, same 8 outputs and 32 questions**, Claude and OpenAI models, 3 repeats, cost
against raw at list prices:

| | Right (of 760) | First question | Skimmed | All questions | Look-ups |
|---|---:|---:|---:|---:|---:|
| Raw | 755 | | | | 8 |
| Honey hook | 758 | −14% | −9% | +16% | 220 |
| Caveman proxy | 752 | −8% | +13% | +38% | 291 |

The first question is the one the proxy trimmed for, its best case. After that it costs
more than not compressing: it fetches dropped content more often (36 times the whole
original), adds its own tool and notes to every request, and upgrades part of the prompt
cache to a one-hour entry that a short conversation never earns back (priced as a
five-minute entry it would be −11%, +11%, +36%). Per kind of output, all questions:
JSON +29% hook, +49% proxy; repeated lines +8%, +38%; grep-style −4%, +18%.

What this does and does not show. The proxy removes eleven times as many tokens from
real output, and removing tokens is not the same as saving money: here every follow-up
question about an output it trimmed for another question costs a look-up. Its own
benchmark (one task per session, 43% cheaper, no look-ups on coding tasks) measures the
other end. How often a real session asks again about earlier output decides between the
two, and neither benchmark knows that; Honey's ledger of read-backs measures it per user.
The proxy also reaches every tool and Codex's code mode, which a hook cannot.

## Limits

- The outputs are built to trigger every transform, and 7 of 28 questions need a dropped
  row. Real work needs one far less often, how often is not known.
- The 5,000-character threshold was set from these same runs, so the sampled-JSON figures
  are in-sample. The three arrays left are 5,500 to 7,400 characters; nothing larger was
  tested.
- GreenPT models ran twice, Claude and OpenAI models three times. Per-model cost figures
  move by several points between repeats; read the group rows first.
- Matching is exact: "Line 18" for 18 counts as wrong, in either arm.
- Codex ignores the hook for models it runs in "code mode" (OpenAI's current ones), so
  the OpenAI figures apply to OpenCode and the API, not to Codex.
- The proxy and wording comparisons ran before the threshold moved, on all eight outputs.
  The proxy comparison covers Claude and OpenAI models only, and its conversations are
  short: a long session would earn back more of the one-hour cache entry.
- Two traps found while measuring, both fixed before the runs reported here: a session-id
  line starting with "Run" sent GPT-6.2 Sol looking for a command of that name, and
  without a few thousand tokens of standing context a shortened output fell below the
  providers' minimum for prompt caching, which made compression look up to 180% dearer.
