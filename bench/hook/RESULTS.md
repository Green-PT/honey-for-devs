# Automatic output compression: savings and quality

Measured 2026-12-19 with `hooks/shrink.js`, the code Claude Code, Codex and OpenCode run.
The readable version, with charts, is [docs/compression-benchmark.md](../../docs/compression-benchmark.md).

**In short:** answers are as good or better (1,654 of 1,676 right with compression, 1,608
without, over 26 models), and a conversation costs 21% less when the agent skims the
output and 8% less when a quarter of the questions send it back for a row. On real work
it saves 1.3% of Bash tokens, nearly all from a change that loses nothing. Arrays under
5,000 characters are left alone, because sampling them cost more than it saved.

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
in context. It can `grep` or read any file the output names. Honey's rules (`AGENTS.md`,
3,300 tokens) are the system prompt, prompt caching is on, thinking and effort are each
API's defaults. Answers are computed from the data and matched exactly, the same way in
both arms.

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
| `gpt-6-luna` | 21 | 83/84 | 84/84 | 21/21 | −23% | −13% | 20 (0) |
| `gpt-6.1-terra` | 21 | 81/84 | 84/84 | 21/21 | −18% | −7% | 21 (0) |
| `gpt-6.2-sol` | 21 | 81/84 | 84/84 | 21/21 | −19% | −8% | 19 (0) |
| `gpt-6.3-astra` | 21 | 83/84 | 84/84 | 21/21 | −17% | −8% | 18 (0) |
| **OpenAI** | 84 | 328/336 | 336/336 | 84/84 | −18% | −8% | 78 (0) |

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
| **All** | 419 | 1608/1676 | 1654/1676 | 415/420 | −21% | −8% | 493 (10) |

### What this says

- **Quality.** Claude 334/336 compressed against 336/336 raw, OpenAI 336/336 against
  328/336, GreenPT 600/612 against 572/612, the `-honey` endpoints 384/392 against
  372/392. Most raw misses are miscounts (30 repeated lines counted as 28 or 34); the
  note gives the count. No model is worse with compression by more than one answer.
  Kimi K2.6 and K2.7 Code returned an empty answer 16 times (10 raw, 6 compressed).
- **Skimming is cheaper on all 26 models**, by 3 to 45%.
- **With look-ups, 20 models still cost the same as raw or less** (0 to 36% less) and 6
  cost more: five by 1 to 7%, and DeepSeek v4.1 Flash 1017 by 26%. That endpoint looked
  things up two to three times as often as the rest.
- **One wording for all.** No model needed its own; see the comparison below.
- **Energy, measured by GreenPT** on its 18 models: 29% less on the skimmed questions,
  7% less over all questions.

### In tokens

The seven outputs are 12,987 tokens raw and 6,067 compressed (o200k): 53% less. By
output: deploy −87%, requests −83%, lint −78%, pods −74%, install −45%, grep −13%,
env −8%.

Over a whole conversation the change is smaller, because every request also carries the
rules, the questions and the answers, and a look-up adds a request. *Tokens read* is
everything the model read over the conversation, cached or not. *Tokens written* is
everything it wrote, thinking included. Each cell: skimmed / detail needed.

| Model | Tokens read | Tokens written | Cost | Energy |
|---|---:|---:|---:|---:|
| `claude-fable-5-2` | −9% / +1% | −42% / −5% | −31% / −18% |  |
| `claude-haiku-5-5` | −1% / +7% | +10% / +31% | −5% / +7% |  |
| `claude-opus-5-5` | −7% / −2% | −32% / +4% | −21% / −11% |  |
| `claude-sonnet-5-5` | −5% / +3% | −18% / +32% | −15% / −3% |  |
| `gpt-6-luna` | −7% / +2% | −62% / −36% | −23% / −13% |  |
| `gpt-6.1-terra` | −9% / +2% | −35% / +32% | −18% / −7% |  |
| `gpt-6.2-sol` | −12% / −1% | −36% / +54% | −19% / −8% |  |
| `gpt-6.3-astra` | −12% / −1% | −15% / +107% | −17% / −8% |  |
| `deepseek-v4-flash-0731` | −8% / +10% | −50% / −16% | −21% / −0% | −47% / −16% |
| `deepseek-v4.1-flash` | −1% / +7% | −64% / −55% | −45% / −36% | −60% / −51% |
| `deepseek-v4.1-flash-1017` | +15% / +31% | −21% / +38% | −3% / +26% | −12% / +32% |
| `deepseek-v4.1-flash-1214` | +7% / +16% | −36% / −24% | −7% / +3% | −24% / −13% |
| `glm-5.2` | −12% / +1% | −26% / −9% | −21% / −5% | −26% / −9% |
| `glm-5.3` | +0% / +9% | −24% / −2% | −18% / −8% | −26% / −12% |
| `glm-5.3-flash` | −6% / +3% | −31% / −8% | −18% / −5% | −26% / −9% |
| `kimi-k2.6` | −9% / +1% | −4% / +7% | −12% / −5% | −16% / −13% |
| `kimi-k2.7-code` | −9% / +3% | −28% / −10% | −20% / −9% | −29% / −18% |
| `kimi-k3` | −5% / +8% | −38% / −11% | −20% / −5% | −37% / −11% |
| `kimi-k3.1-pro` | −6% / +7% | −26% / +19% | −20% / +1% | −26% / +16% |
| `deepseek-v4.1-flash-1214-honey` | −11% / +3% | −51% / −31% | −22% / −7% | −40% / −21% |
| `glm-5.2-honey` | −10% / +5% | −51% / −32% | −23% / −6% | −43% / −23% |
| `glm-5.2-honey-lite` | −8% / +6% | −17% / +4% | −16% / +1% | −19% / +1% |
| `glm-5.2-honey-ultra` | −3% / +6% | −19% / −6% | −11% / −0% | −18% / −6% |
| `glm-5.3-flash-honey` | −3% / +8% | −22% / +3% | −13% / +2% | −19% / +0% |
| `glm-5.3-honey` | −8% / +4% | −34% / +1% | −14% / −0% | −23% / −1% |
| `kimi-k3.1-pro-honey` | −6% / +5% | −34% / +1% | −26% / −5% | −34% / −0% |
| **Claude** | −6% / +2% | −16% / +17% | −26% / −14% |  |
| **OpenAI** | −10% / +1% | −51% / −1% | −18% / −8% |  |
| **GreenPT** | −3% / +9% | −33% / −10% | −19% / −4% | −28% / −8% |
| **GreenPT -honey** | −7% / +5% | −35% / −13% | −19% / −3% | −31% / −4% |
| **All** | −6% / +5% | −32% / −5% | −21% / −8% | −29% / −7% |

Models write a third less when they skim compressed output: the note already holds the
counts they would otherwise work out. With look-ups the tool calls add writing back, most
visibly on GPT-6.3 Astra, which writes about 50 tokens a conversation to begin with.

By what the hook did, all 26 models, skimmed / detail needed:

| What the hook does | Outputs | Right, raw | Right, compressed | Tokens read | Tokens written | Cost | Energy (GreenPT) |
|---|---|---:|---:|---:|---:|---:|---:|
| Names each file once | grep, env | 470/480 | 472/480 | −6% / −6% | −9% / −9% | −7% / −7% | −7% / −7% |
| Folds repeated lines | deploy, install | 430/476 | 471/476 | −2% / +4% | −50% / −43% | −16% / −5% | −40% / −27% |
| Samples a JSON array | pods, requests, lint | 708/720 | 711/720 | −8% / +13% | −29% / +37% | −36% / −10% | −37% / +6% |

By output:

| Output | Cells | Raw right | Compressed right | of which detail | Cost, skimmed | Cost, detail needed | Lookups (whole file) |
|---|---:|---:|---:|---:|---:|---:|---:|
| pods | 60 | 232/240 | 238/240 | 120/120 | −46% | −22% | 124 (0) |
| requests | 60 | 239/240 | 237/240 | 120/120 | −33% | −7% | 107 (2) |
| lint | 60 | 237/240 | 236/240 | 118/120 | −24% | +2% | 160 (0) |
| deploy | 60 | 222/240 | 236/240 | 57/60 | −14% | +7% | 64 (1) |
| grep | 60 | 233/240 | 235/240 | 0/0 | −6% | −6% | 3 (0) |
| env | 60 | 237/240 | 237/240 | 0/0 | −8% | −8% | 20 (7) |
| install | 59 | 208/236 | 235/236 | 0/0 | −18% | −18% | 15 (0) |

### Why GPT-6.2 Sol and GPT-6.3 Astra first looked flat

In the first runs these two gained nothing from skimming and cost 25% more with look-ups,
while GPT-6.1 Terra and GPT-6 Luna saved 18%. The cause was the test, not the compressor.
It sent the rules in the Responses API's `instructions` field, and Sol and Astra never
cache that field: 0 of 3,300 tokens on every request, in five variations of key and
order. Terra and Luna do cache it. Sent as the first message instead, all four cache it
from the second request on.

Uncached input was 97% of the bill, nearly all of it the rules on each request, and
nothing a compressor does touches them. What those two models did cache was the
conversation, at a twentieth of the input price, so a shorter output saved next to
nothing, and one that fell under the 1,024-token minimum for caching was billed in full
each time. The runs above send the rules as the first message. The earlier ones stay in
`api-runs.jsonl` without a `v` field. Real Codex sessions on GPT-6.3 Astra on this
machine read 98% of their input from cache.

### The array that was too small to sample

These runs had an eighth output: 50 issues as JSON, 3,800 characters. Sampled, it cost
20% more than raw on the skimmed questions and 59% more with look-ups (234 of 240 right
against 227): too little to gain, and models went back to the file anyway. The hook
sampled arrays from 2,000 characters then. It now starts at 5,000, between this array and
the smallest one that paid (5,500 characters), and `issues` is out of the tables above.
Its runs stay in `api-runs.jsonl`.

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
- The proxy and wording comparisons ran before the threshold moved, on all eight outputs,
  and with the rules in `instructions`, so GPT-6.2 Sol and GPT-6.3 Astra paid them in
  full in all three arms. The proxy comparison covers Claude and OpenAI models only, and
  its conversations are short: a long session would earn back more of the one-hour cache
  entry.
- Two traps found while measuring, both fixed before the runs reported here: a session-id
  line starting with "Run" sent GPT-6.2 Sol looking for a command of that name, and
  without a few thousand tokens of standing context a shortened output fell below the
  providers' minimum for prompt caching, which made compression look up to 180% dearer.
