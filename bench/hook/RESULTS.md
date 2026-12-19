# Automatic output compression: savings and quality

Measured 2026-12-19 with `hooks/shrink.js`, the code Claude Code, Codex and OpenCode run.

**In short:** answers stay as good (1,193 of 1,200 right with compression, 1,179 without,
over 26 models). On real work it saves 1.4% of Bash tokens, nearly all from a change that
loses nothing. Sampling long JSON pays when the agent only skims the output and costs more
than it saves when the agent has to go back for a row.

## Savings on real work

`node bench/hook/replay.mjs` replays the compressor over every Bash output recorded on one
developer's Mac (o200k tokens, local, nothing uploaded).

| Agent | Bash outputs | Tokens | Compressed | Their tokens | All Bash tokens saved |
|---|---:|---:|---:|---:|---:|
| Claude Code | 141,330 | 66.1M | 5,265 (3.7%) | 6.13M → 5.24M (−14.6%) | **1.4%** |
| Codex, direct shell calls | 29 | 8k | 0 | n/a | 0% |
| OpenCode | 260 | 98k | 0 | n/a | 0% |

Of the 897k tokens saved, 98.0% come from naming each file once in grep-style output,
1.7% from folding repeated lines and 0.3% from sampling JSON: real output is rarely a bare
JSON array. The Codex and OpenCode samples are too small to say anything about them.

Not built: cutting long build logs would add at most 0.1%. Cutting everything over 8,000
characters would save up to 13.5%, but that is mostly code the agent asked to read.

## Quality and cost on 26 models

`node bench/hook/api.mjs`. One conversation per command output (8 outputs,
`bench/hook/fixtures.mjs`): the model runs the command, gets the raw or the compressed
output, and answers four questions over four turns, so the output stays in context. It can
`grep` or read any file the output names. Honey's rules (`AGENTS.md`) are the system
prompt, prompt caching is on, thinking and effort are each API's defaults. 32 questions,
answers computed from the data; 9 of them need a row or value the hook took out.

Two cost columns, both against the raw run at list prices:

- **skimmed**: the questions the compressed output answers by itself
- **detail needed**: all questions, including the 9 that need a look-up

### Claude and OpenAI, 3 repeats

| Model | Outputs | Right, raw | Right, compressed | Cost, skimmed | Cost, detail needed | Look-ups |
|---|---:|---:|---:|---:|---:|---:|
| `claude-fable-5-2` | 24 | 96/96 | 96/96 | −28% | −12% | 28 |
| `claude-opus-5-5` | 24 | 96/96 | 96/96 | −18% | −5% | 31 |
| `claude-sonnet-5-5` | 24 | 96/96 | 95/96 | −12% | +2% | 30 |
| `claude-haiku-5-5` | 24 | 96/96 | 95/96 | +4% | +14% | 30 |
| `gpt-6.3-astra` | 23 | 91/92 | 92/92 | +1% | +30% | 24 |
| `gpt-6.2-sol` | 23 | 90/92 | 92/92 | +0% | +29% | 24 |
| `gpt-6.1-terra` | 24 | 96/96 | 96/96 | −18% | −5% | 25 |
| `gpt-6-luna` | 24 | 94/96 | 96/96 | −15% | −1% | 28 |

### GreenPT, 1 repeat

GreenPT allows two requests a second, so these ran once; the per-model cost figures are
indicative, not precise.

| Model | Outputs | Right, raw | Right, compressed | Cost, skimmed | Cost, detail needed | Look-ups |
|---|---:|---:|---:|---:|---:|---:|
| `glm-5.3` | 7 | 27/28 | 28/28 | −24% | −9% | 10 |
| `glm-5.3-flash` | 6 | 23/24 | 24/24 | −21% | −1% | 11 |
| `glm-5.2` | 7 | 28/28 | 28/28 | −17% | +2% | 10 |
| `kimi-k3.1-pro` | 6 | 23/24 | 24/24 | −22% | +16% | 14 |
| `kimi-k3` | 6 | 24/24 | 24/24 | −24% | +2% | 10 |
| `kimi-k2.7-code` | 7 | 26/28 | 28/28 | −19% | −11% | 9 |
| `kimi-k2.6` | 7 | 25/28 | 26/28 | −21% | −15% | 9 |
| `deepseek-v4.1-flash-1214` | 5 | 20/20 | 20/20 | +22% | +34% | 12 |
| `deepseek-v4.1-flash-1017` | 6 | 22/24 | 24/24 | −7% | +71% | 34 |
| `deepseek-v4.1-flash` | 6 | 24/24 | 24/24 | −29% | −16% | 10 |
| `deepseek-v4-flash-0731` | 6 | 22/24 | 22/24 | −20% | +10% | 10 |

### GreenPT `-honey` endpoints, 1 repeat

Billed at their base model's price (checked against credits used).

| Model | Outputs | Right, raw | Right, compressed | Cost, skimmed | Cost, detail needed | Look-ups |
|---|---:|---:|---:|---:|---:|---:|
| `glm-5.3-honey` | 5 | 20/20 | 20/20 | −2% | +14% | 12 |
| `glm-5.3-flash-honey` | 6 | 23/24 | 23/24 | −16% | +2% | 9 |
| `glm-5.2-honey` | 6 | 23/24 | 24/24 | −22% | +8% | 9 |
| `glm-5.2-honey-lite` | 6 | 24/24 | 24/24 | −20% | +8% | 9 |
| `glm-5.2-honey-ultra` | 6 | 23/24 | 24/24 | −9% | +6% | 10 |
| `kimi-k3.1-pro-honey` | 6 | 24/24 | 24/24 | −24% | +8% | 9 |
| `deepseek-v4.1-flash-1214-honey` | 6 | 23/24 | 24/24 | +23% | +51% | 23 |

### What this says

- **Quality.** Claude 382/384 compressed against 384/384 raw, OpenAI 376/376 against
  371/376, GreenPT 272/276 against 264/276, the `-honey` endpoints 163/164 against 160/164.
  Most raw misses are miscounts (30 repeated lines counted as 28 or 34); the note gives
  the count. No model is worse with compression by more than one answer.
- **Cost depends on the model.** Skimming is 12–28% cheaper on Fable 5.2, Opus 5.5,
  Sonnet 5.5, GPT-6.1 Terra and GPT-6 Luna, and 9–24% cheaper on the GLM and Kimi models
  (GLM-5.3 `-honey`: 2%). With look-ups those end up within about 15% of raw, either way.
  Haiku 5.5, GPT-6.2 Sol and GPT-6.3 Astra gain nothing when skimming and pay 14–30% more
  with look-ups. Two DeepSeek v4.1 Flash endpoints (1017, 1214 `-honey`) looked things up
  two to three times as often as the rest, and 1214 came out dearer both ways.
- **One wording for all.** No model needed its own; see the comparison below.
- **Energy, measured by GreenPT** on its 18 models: −22% on the skimmed questions, +3%
  over all questions. By what the hook did: file names grouped −24%, repeats folded −14%,
  JSON sampled +18% (half of those questions need a dropped row).

By output, all 26 models together:

| Output | What the hook does | Right, raw | Right, compressed | Cost, skimmed | Cost, detail needed |
|---|---|---:|---:|---:|---:|
| pods | JSON sampled | 163/168 | 168/168 | −33% | +8% |
| requests | JSON sampled | 168/168 | 167/168 | −18% | +14% |
| lint | JSON sampled | 166/168 | 168/168 | −14% | +29% |
| issues | JSON sampled | 163/168 | 165/168 | +13% | +57% |
| deploy | repeats folded | 155/160 | 159/160 | −2% | +22% |
| install | repeats folded | 85/88 | 88/88 | −16% | −16% |
| grep | files grouped | 159/160 | 158/160 | −4% | −4% |
| env | files grouped | 120/120 | 120/120 | −4% | −4% |

`issues` is the smallest array (1,100 tokens): too little to gain, and a look-up costs
the same as anywhere else.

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
has one row per line, and the note says to `grep` it. Same outputs, old wording against
new:

| Model | Right, old / new | Cost skimmed, old / new | Cost detail needed, old / new | Whole-file reads, old / new |
|---|---:|---:|---:|---:|
| `claude-sonnet-5-5` | 96/96 / 95/96 | −12% / −12% | +13% / +2% | 7 / 0 |
| `claude-haiku-5-5` | 93/96 / 95/96 | +8% / +4% | +14% / +14% | 12 / 0 |
| `gpt-6.1-terra` | 96/96 / 96/96 | −4% / −18% | +7% / −5% | 8 / 0 |
| `gpt-6-luna` | 95/96 / 96/96 | −0% / −15% | +7% / −1% | 14 / 2 |
| `glm-5.3-flash` | 24/28 / 24/24 | −1% / −21% | +9% / −1% | 2 / 0 |
| `deepseek-v4.1-flash-1214` | 24/24 / 20/20 | +11% / +22% | +27% / +34% | 2 / 0 |

With the old wording models read the whole file back in 45 of 117 look-ups; with the new
one in 7 of 440. Before the lowest and highest rows were always shown, 4 models (Haiku 5.5, Sonnet 5.5,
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

- GreenPT models ran once, on 5 to 7 of the 8 outputs each; their rate limit ended the
  run before the second repeat.
- The outputs are built to trigger every transform, and 9 of 32 questions need a dropped
  row. Real work needs one far less often, how often is not known.
- Codex ignores the hook for models it runs in "code mode" (OpenAI's current ones), so
  the OpenAI figures apply to OpenCode and the API, not to Codex.
- The proxy comparison covers Claude and OpenAI models only, and its conversations are
  short: a long session would earn back more of the one-hour cache entry.
- Two traps found while measuring, both fixed before the runs reported here: a session-id
  line starting with "Run" sent GPT-6.2 Sol looking for a command of that name, and
  without a few thousand tokens of standing context a shortened output fell below the
  providers' minimum for prompt caching, which made compression look up to 180% dearer.
