# Compressing what a coding agent reads

What it saves, what it costs, and what it cannot reach. Measured 2026-12-19 on 1,754 real
Claude Code sessions and on 26 models. Every figure below can be regenerated from this
repo; the limits are at the end.

**In short**

- **Reading is 87% of a session's cost.** Command output, the part an output compressor
  works on, is 19% of that.
- **Shorter output did not cost answers.** 1,646 of 1,668 right with Honey's compression,
  1,603 without, across 26 models from Anthropic, OpenAI and GreenPT.
- **It is cheaper when the agent skims** (13% overall, and cheaper on 24 of 26 models)
  **and can cost more when it has to go back** for a row that was left out (6% more
  overall, in a test where a quarter of the questions force that).
- **On real work Honey removes 1.3% of command-output tokens**, 98% of that without
  dropping a line. A proxy that drops lines removes 15.6%, and costs more than no
  compression once a second question follows.
- **The larger costs are elsewhere:** what the app adds to every request (28%), the
  model's own tool calls (20%), tool results more than 20 requests old (20%) and context
  billed again after an idle hour (20%). `honey doctor` shows yours.

## 1. Where the tokens go

<p align="center">
  <img src="../assets/compression-session.svg" alt="Share of the cost of everything the model reads in a coding session: tool calls the model wrote 19.6%, command output 18.7%, system prompt and tool definitions 14.5%, tool lists, skills and instructions the app adds 10.6%, the model's earlier thinking 9.4%, MCP and app tool results 7.4%, file reads 6.1%, what you typed 0.3%." width="100%">
</p>

Every Claude Code session on one developer's Mac was replayed request by request: 1,754
sessions, 209,238 requests, 74.6 billion prompt tokens, $33.8k at list price. The billed
tokens of each request are the provider's own figures; they are split over what was in
context at that moment, by size. The recorded content accounts for 92% of the billed
tokens.

- A hook on command output sees 19% of what is read. Compressing it perfectly and
  without loss (about 4% of it repeats) would save under 1% of a session.
- 57% is nothing a tool returned: what the app adds, the tool calls the model wrote and
  its earlier thinking. All of it is read again on every later request.
- What you type is 0.3%.
- Codex is different: command output is 42% of what it reads. In OpenCode web pages
  lead, at 25%.

Full tables for the three agents, with energy: [bench/session/RESULTS.md](../bench/session/RESULTS.md).

## 2. Do answers stay right?

<p align="center">
  <img src="../assets/compression-models.svg" alt="Change in cost with compression on, for 26 models. Skimmed questions are cheaper on 24 models, by 3 to 45 percent. With look-ups included, 18 models cost the same as without compression or less; GPT-6.2 Sol, GPT-6.3 Astra and one DeepSeek endpoint cost about 25 percent more." width="100%">
</p>

One conversation per command output. The model runs the command, gets the raw or the
compressed output, and answers four questions over four turns, so the output stays in
context as it does in real work. It can `grep` or read any file the output names. 7
outputs, 28 questions with answers computed from the data, matched exactly; 7 of them
need a row or value the compressor took out. Honey's rules are the system prompt, prompt
caching is on, cost is at list prices.

| Models | Right, raw | Right, compressed | Cost, skimmed | Cost, detail needed |
|---|---:|---:|---:|---:|
| Claude (4), 3 repeats | 336/336 | 334/336 | −26% | −14% |
| OpenAI (4), 3 repeats | 323/328 | 328/328 | −1% | +24% |
| GreenPT (11), 2 repeats | 572/612 | 600/612 | −19% | −4% |
| GreenPT `-honey` endpoints (7), 2 repeats | 372/392 | 384/392 | −19% | −3% |
| **All 26** | **1,603/1,668** | **1,646/1,668** | **−13%** | **+6%** |

*Skimmed* is the 21 questions the shortened output answers by itself. *Detail needed* is
all 28, including the look-ups.

- No model lost more than one answer to compression. Most raw misses are miscounts: 30
  repeated lines counted as 28 or 34. The compressed output states the count.
- A look-up is one more request, and every request reads the whole conversation again.
  That is why going back costs more than the sample saved.
- GPT-6.2 Sol and GPT-6.3 Astra gain nothing from skimming and pay about 25% more with
  look-ups. Fable 5.2 and Opus 5.5 are cheaper either way.
- GreenPT reports the energy of every reply. On its 18 models compression used 29% less
  on the skimmed questions and 7% less over all of them.

Per model, per output, every miss: [bench/hook/RESULTS.md](../bench/hook/RESULTS.md).

## 3. What each change to the output is worth

| What the hook does | Loses anything? | Right, raw | Right, compressed | Cost, skimmed | Cost, detail needed | Share of real savings |
|---|---|---:|---:|---:|---:|---:|
| Names each file once in grep-style output | no | 472/480 | 472/480 | −5% | −5% | 98.1% |
| Folds repeated lines into one, with a count | the lines' timestamps and ids | 424/468 | 463/468 | −9% | +4% | 1.7% |
| Samples a long JSON array | the rows not shown | 707/720 | 711/720 | −24% | +14% | 0.2% |

The last column is from replaying the compressor over 141,845 real command outputs
(66.6M tokens): it shortens 3.7% of them and removes 1.3% of all command-output tokens.
Real output is rarely a bare JSON array, so the change that could lose something is also
the one that almost never runs. The original is always saved first, one row per line,
and the note in the output says where.

## 4. What the benchmark changed in Honey

- **The lowest and highest row are always shown.** Four models answered "which request
  was slowest?" from the sample and got it wrong. After the change, none did.
- **The note says what was counted and to `grep` the saved file.** With the first wording
  models read the whole file back in 48 of 147 look-ups, which costs more than the sample
  saved. Now 16 of 659.
- **Small arrays are left alone.** A 3,800-character array cost 20% more sampled than raw
  even when no dropped row was needed. Sampling now starts at 5,000 characters, and that
  array is out of the tables above.

## 5. Against a proxy that drops lines

Caveman 5.1.0 shortens tool results in a local proxy and picks the lines to keep with the
user's question. Its release binaries were run as they ship, default settings.

| | Tokens removed, real output | Outputs with lines dropped | Right (of 760) | Cost, first question | Cost, all questions |
|---|---:|---:|---:|---:|---:|
| No compression | | | 755 | | |
| Honey hook | 1.4% | 0.1% | 758 | −14% | +16% |
| Caveman proxy | 15.6% | 15.8% | 752 | −8% | +38% |

Offline: every tenth recorded command output, 14,205 outputs. Live: 8 outputs and 32
questions on the Claude and OpenAI models, 3 repeats, before the size threshold moved.

The proxy removes eleven times as many tokens, and removing tokens is not the same as
saving money: every follow-up question about output it trimmed for another question costs
a look-up. Its own benchmark runs one task per session and measures the other end. How
often a real session asks again about earlier output decides between the two. A proxy
also reaches every tool and Codex's code mode, which a hook cannot.

## 6. What does not pay

Measured on the same sessions, as a share of the reading cost:

| Idea | Would save |
|---|---:|
| ESON or columnar JSON for tool results (only 1.7% of tool-result text is JSON) | 0.1% |
| Minifying JSON tool results | 0.0% |
| Replacing blocks of 8 or more lines already sent with a reference | 0.3% |
| Cutting long build logs | 0.1% |
| Not sending whole tool results twice | 0.3% |

ESON stays what it was built for: messages between agents.

## 7. Check your own machine

```bash
honey doctor
```

lists what every request of yours carries and what it cost in the last 30 days: the
system prompt, tool definitions, skills list, instruction files and each MCP server with
how often it was called. It also counts how often a session went on after its cache had
expired. On the machine measured here, 16% of the spend was carrying what the app adds,
17% was context billed again after an idle hour, and eight connected servers were never
called.

```bash
honey-usage --savings
```

shows what the compressor did on your sessions, from its own log: tokens kept out of
context, outputs shortened, and how many were read back.

## Reproduce

| What | Command | Needs |
|---|---|---|
| Where a session's tokens go | `node bench/session/replay.mjs` | your own sessions; local, nothing uploaded |
| Savings on real command output | `node bench/hook/replay.mjs` | your own sessions; local |
| Tables of section 2 and 3 | `node bench/hook/api.mjs` | nothing: reads `bench/hook/api-runs.jsonl` |
| Run the models again | `node bench/hook/api.mjs <models> <repeats> <max dollars>` | API keys; about $22 for all 26 |
| Proxy comparison, offline | `node bench/hook/vs-proxy.mjs 10` | the proxy running locally |
| The two figures | `node bench/charts.mjs` | nothing: reads the result tables |

Prices are in `bench/pricing.json`. The compressor is `hooks/shrink.js`, 139 lines.

## Limits

- The sessions are one developer's: long, tool-heavy, often left idle for hours. Shares
  will differ on other machines; `honey doctor` and the replay scripts give yours.
- How tokens split over sources is by character count, so a single source's share is an
  estimate. Totals are the providers' own figures.
- The test outputs are built to trigger every change, and a quarter of the questions
  need something that was left out. Real work needs that far less often; how often is
  not known.
- The 5,000-character threshold was set from the same runs it is reported on. The
  sampled arrays that remain are 5,500 to 7,400 characters; nothing larger was tested.
- Per-model cost moves by several points between repeats. Read the group rows first.
- Codex ignores the hook for models it runs in "code mode" (OpenAI's current ones), so
  the OpenAI figures apply to OpenCode and the API, not to Codex.
- The proxy comparison covers Claude and OpenAI models and short conversations.
