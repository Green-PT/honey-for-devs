<p align="center">
  <img src="assets/readme/hero.png" alt="Honey, by GreenPT. Coding agents that write less, read less. Output tokens −40%, lines of code −52%, conversation cost with compression on −21%. A terminal runs honey doctor, which lists what every request carries and what it cost." width="100%">
</p>

# 🍯 Honey (I Shrunk the AI)

**Coding agents that write less and read less.** Honey by [GreenPT](https://github.com/Green-PT)
cuts the tokens AI coding agents spend, without losing correctness. Three parts, each
measured:

| | What it does | Measured |
|---|---|---|
| **A skill** | The agent writes the minimum code that needs to exist and says less about it | −40% output tokens, −52% lines of code, 100% of tests passing (Opus 5.5) |
| **An output compressor** | Command output is shortened before the model reads it, automatically, in Claude Code, Codex and OpenCode | 1,654 of 1,676 answers right against 1,608 without; conversations 21% cheaper when the agent skims (26 models) |
| **A CLI** | `honey doctor` shows what every request of yours carries and what it costs. `honey launch` runs your agents on GreenPT models | on one machine, 16% of spend was carrying what the app adds |

[Install](#install) · [Results](#results) · [The CLI](#the-honey-cli) · [Docs](#more)

The skill works with **Claude (claude.ai and the API), Claude Code, Cursor, GitHub Copilot,
Codex, Gemini CLI, Windsurf, Cline, OpenClaw, oh-my-pi, Kiro, Kilo Code, Hermes Agent, Lumo Code, Rovo CLI,
Kimi Code, Devin CLI, Grok Build, Qoder, Antigravity, and CodeBuddy**.

## Write less: the skill

Three levers, applied reflexively:

1. **Less code.** YAGNI first. Walk a ladder (does it need to exist? → already in this
   repo → stdlib → language native → existing dependency → one line → minimum block) and
   stop at the first rung that works. The cheapest line is the one you never write.
2. **Less prose.** Drop the wind-up, the hedging, the narration of code that already
   speaks for itself. Answer first.
3. **Denser agent-to-agent handoffs.** When the reader is another agent, hand it the most
   token-efficient format it parses losslessly: compact or columnar JSON, or
   [ESON](eso/SPEC.md). Smaller handoffs with no loss of recovery (−49% on Opus 4.8,
   −15% on Opus 5.5; two tasks, so no p-value). Never as a user-facing answer.

Honey combines what [Ponytail](https://github.com/DietrichGebert/ponytail) (minimal code)
and [Caveman](https://github.com/JuliusBrussee/caveman) (terse prose) do separately, then
goes further:

- **Auto-intensity.** `lite` / `full` / `ultra` chosen from the request, with no
  deliberation tax: it never spends reasoning tokens deciding how to comply.
- **Safety carve-outs.** Input validation, error handling, auth, secrets, migrations,
  deletes, and anything you explicitly asked for are never compressed. Lazy ≠ broken.
- **A skill family, not one prompt.** An always-on core plus on-demand satellites
  (review, eco, gain, compress) and a hive of read-only subagents that return compressed
  handoffs. See [Skills and subagents](docs/skills.md).

## Read less: output compression

Reading is 87% of what a session costs. While Honey is on, command output is shortened
before the model reads it:

<p align="center">
  <img src="assets/readme/compress.png" alt="Three before and after examples. Grep output that repeats a file path on every line becomes the path once with its lines under it: nothing lost, 13 percent fewer tokens. A deploy log with 46 near-identical lines becomes one line with a count and a note saying where the full output is: 87 percent fewer. A JSON array of 80 rows becomes 15 rows and a note with the counts per status and the file holding all rows: 74 percent fewer." width="100%">
</p>

The first change loses nothing and is 98% of what Honey saves on real work. The other
two save the original first, and their note says what was counted and where the rest is,
so the model can `grep` one row back instead of reading everything again. Excerpts; the
percentages are for the whole output in the benchmark.

It runs in Claude Code through the plugin, and in Codex and OpenCode after
`honey-install --hooks`. `/honey off` switches it off.

## Know what you pay: the CLI

Most of a prompt is not tool output. `honey doctor` reads your own Claude Code sessions
and lists what every request carried before you typed anything, largest cost first: the
system prompt, tool definitions, skills list, instruction files, and each MCP server
with how often the model called it. It also counts how often an idle hour made a session
pay for its whole context again, and names the servers that were never called.

```bash
honey doctor
```

`honey-usage` reports what you actually spent, per day, model and agent, with CO₂e and
water. Every command: [The `honey` CLI](#the-honey-cli).

## Results

### What the agent writes

Claude Opus 5.5, 23 tasks × 3 runs, against the current upstream skills. Every figure
is a paired per-task median vs no skill, with a Wilcoxon p-value
([`full-opus55b`](bench/results/full-opus55b/)):

| Skill | Output | Lines of code | Cost | Judge vs no skill | Tests |
|-------|-------:|--------------:|-----:|------------------:|------:|
| Caveman v4.0.1 | −29% | −27% | −26% | tie (3/8/10) | 100% |
| Ponytail v5.3.2 | −28% | −52% | −26% | worse (1/16/4, p<0.001) | 100% |
| **Honey** | **−40%** | **−52%** | **−31%** | tie (5/12/4) | 100% |

Quality is a tie with no skill: fewer tokens at the same quality, not better quality.
Those 23 tasks are author-written. On 21 Exercism tasks picked by a fixed rule, Honey cuts
less: output −21%, lines −37%, cost −10% (all p≤0.007), with 100% of tests passing against
97% for no skill ([`ext-opus55-stub`](bench/results/ext-opus55-stub/)); read that as the
conservative figure. In a real agent loop (Cline, Opus 5.5) the output cut holds (−39%,
no extra turns) but the bill stays flat (−1%, ns), because input dominates a session; the
cost figure above is single-call only ([details](bench/README.md#result-on-opus-55-cline-opus55)).
Per-tier numbers, older models, method and every caveat:
[docs/benchmark.md](docs/benchmark.md) and [`bench/`](bench/). Regenerate any figure
offline with `node bench/src/report.js --stamp full-opus55b --by-type`.

### What the agent reads

<p align="center">
  <img src="assets/compression-session.svg" alt="Share of the cost of everything the model reads in a coding session: tool calls the model wrote 19.6%, command output 18.7%, system prompt and tool definitions 14.5%, tool lists, skills and instructions the app adds 10.6%, the model's earlier thinking 9.4%, MCP and app tool results 7.4%, file reads 6.1%, what you typed 0.3%." width="100%">
</p>

Measured on 1,754 real sessions and on 26 models from Anthropic, OpenAI and GreenPT.
Each cell is *the agent skims the output / it has to look a row up*, against no
compression:

| Models | Right, raw → compressed | Tokens read | Tokens written | Cost |
|---|---:|---:|---:|---:|
| Claude (4) | 336 → 334 of 336 | −6% / +2% | −16% / +17% | −26% / −14% |
| OpenAI (4) | 328 → 336 of 336 | −10% / +1% | −51% / −1% | −18% / −8% |
| GreenPT (11) | 572 → 600 of 612 | −3% / +9% | −33% / −10% | −19% / −4% |
| GreenPT `-honey` endpoints (7) | 372 → 384 of 392 | −7% / +5% | −35% / −13% | −19% / −3% |
| **All 26** | **1,608 → 1,654 of 1,676** | **−6% / +5%** | **−32% / −5%** | **−21% / −8%** |

- **Answers stay right.** No model lost more than one answer; most raw misses are
  miscounts the compressed output prevents.
- **Cheaper on every model when the agent skims.** When a quarter of the questions send
  it back for a dropped row, 20 of 26 models still cost the same or less.
- **On real work it removes 1.3% of command-output tokens**, and command output is 19%
  of what a session reads. The larger costs are what the app adds to every request
  (28%), the model's own tool calls (20%) and context billed again after an idle hour
  (20%). That is what `honey doctor` is for.

Per model, a comparison with a proxy that drops lines, what did not pay, and the limits:
[docs/compression-benchmark.md](docs/compression-benchmark.md).

## Install

### Claude Code (plugin marketplace)

```
/plugin marketplace add Green-PT/honey-for-devs
/plugin install honey@greenpt
```

Then `/honey` **once** to turn it on (`/honey lite|full|ultra` to set intensity,
`/honey off` to stop). The state persists across sessions and is kept per
project; `/honey default <mode>` sets it for every repo without its own. A
SessionStart hook re-activates it every session and adds a ~50-token map of the
repo's top-level folders and shared helpers, so the agent reuses before it writes
(`HONEY_MAP=0` turns the map off). A 🍯 badge shows the
active mode in your statusline. If your client autocompletes `/honey` to
`honey:honey`, that's the same command.

### Lumo Code (plugin)

```shell
lumo plugin add github:Green-PT/honey-for-devs
```

Then `/honey` **once** to turn it on (`/honey lite|full|ultra|off`). Details:
[docs/lumo.md](docs/lumo.md).

Every other platform (Codex, Cursor, Copilot, Gemini CLI, Windsurf, Cline, Kiro, plain
Claude and ChatGPT, …) and the one-line installer: [docs/platforms.md](docs/platforms.md).

## The `honey` CLI

```bash
npm install -g github:Green-PT/honey-for-devs
```

| Command | What it does |
|---|---|
| `honey doctor` | what every Claude Code request carries before you type, and what it costs |
| `honey-usage` | actual tokens, cost, CO₂e and water across Claude Code, Codex and OpenCode; `--savings` adds what Honey saved |
| `honey login`, `honey launch claude`, `honey launch codex` | run Claude Code and Codex on the GreenPT models your key includes |
| `honey setup opencode`, `pi`, `terminal` | point those apps at GreenPT |
| `honey-install` | put the skill and the output compressor into every agent on this machine |
| `honey-check memory` | lint memory and rule files without a model |
| `eson` | pack, sample and stash big structured output |

Flags, files and how each figure is calculated: [docs/cli.md](docs/cli.md).

### Run your agents on GreenPT models

A GreenPT coding plan gives you an API key. The CLI runs Claude Code and Codex on the
models that key includes:

```bash
honey login
```

```bash
honey launch claude
```

```bash
honey launch codex
```

`honey login` checks the key and stores it in `~/.config/honey/greenpt.json` (mode 600).
Every app gets the key's GLM, DeepSeek and Kimi models; there is no model to pick.
`honey launch` starts a proxy on `127.0.0.1` that translates Claude Code's and Codex's
APIs to GreenPT's, protected by a token generated for each launch, and stops it when the
agent exits. Your own config is not edited. GreenPT reports the energy of every reply,
so the CO₂ badge shows measured figures for these models.

Keys, models, the proxy and `honey setup`: [docs/cli.md](docs/cli.md#greenpt-models).

## More

- [The Honey CLI](docs/cli.md) — every command, flag and file
- [Compression benchmark](docs/compression-benchmark.md) — where a session's tokens go, output compression on 26 models
- [Benchmark results](docs/benchmark.md) · [Methodology](bench/METHODOLOGY.md) — the skill
- [Skills and subagents](docs/skills.md) — the satellites (review, eco, gain, compress, check, …) and the read-only hive
- [Agent handoffs and big inputs](docs/handoffs-and-big-input.md) — ESON, CCR, PX
- [Carbon badge and usage report](docs/carbon-and-usage.md)
- [Every platform](docs/platforms.md) · [Contributing](docs/contributing.md) · [Changelog](CHANGELOG.md)

## License

MIT — see [LICENSE](LICENSE).

The carbon and water factors in `hooks/eco-config.json` are a subset of the
[SAEF dataset v3.2.0](https://doi.org/10.5281/zenodo.24460344) by G. Llopis-Garcia,
under **CC BY 4.0**. See [NOTICE](NOTICE) for details.
GreenPT models use GreenPT's own measured figures
([method](https://docs.greenpt.ai/sustainability/carbon-calculations)) instead.
