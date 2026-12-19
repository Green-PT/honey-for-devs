# 🍯 Honey (I Shrunk the AI)

<p align="center">
  <img src="assets/honey-banner.svg" alt="Honey — I shrunk the AI. Versus no skill on Claude Opus 5.5: output tokens −40%, lines of code −52%, cost −31%, 100% of tests passing." width="100%">
</p>

**Write less code and say less about it.** Honey (I Shrunk the AI) by
[GreenPT](https://github.com/Green-PT) is a
cross-tool coding skill that cuts the output tokens AI coding agents spend —
making them emit less code *and* less prose without losing correctness. It works
with **Claude (claude.ai and the API), Claude Code, Cursor, GitHub Copilot, Codex, Gemini CLI, Windsurf, Cline,
OpenClaw, oh-my-pi, Kiro, Kilo Code, Hermes Agent, Kimi Code, Devin CLI, Grok Build, Qoder,
Antigravity, and CodeBuddy**. Three independent levers, applied reflexively:

1. **Less code** — YAGNI first. Walk a ladder (does it need to exist? → stdlib →
   language native → existing dependency → one line → minimum block) and stop at
   the first rung that works. The cheapest line is the one you never write.
2. **Less prose** — drop the wind-up, the hedging, the narration of code that
   already speaks for itself. Answer first.
3. **Denser agent-to-agent handoffs** — when the reader is another agent, not a
   human, hand it the most token-efficient format it parses losslessly (compact /
   columnar JSON, or [ESON](eso/SPEC.md)). Smaller handoffs with no loss of
   recovery (−49% on Opus 4.8, −15% on Opus 5.5; two tasks, so no p-value).
   Fires only here — never as a user-facing answer.

Honey combines what [Ponytail](https://github.com/DietrichGebert/ponytail)
(minimal code) and [Caveman](https://github.com/JuliusBrussee/caveman) (terse
prose) do separately, then goes further:

- **Auto-intensity** — `lite` / `full` / `ultra` chosen reflexively from the
  request, with no deliberation tax (it never spends reasoning tokens deciding
  *how* to comply — that would defeat the purpose on reasoning models).
- **Safety carve-outs** — input validation, error handling, auth, secrets,
  migrations, deletes, and anything you explicitly asked for are **never**
  compressed. Lazy ≠ broken.
- **A skill family, not one prompt** — an always-on core plus on-demand satellites
  (review, eco, gain, compress) and a *hive* of read-only subagents that return
  compressed handoffs. See [Skills and subagents](docs/skills.md).

## Results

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
cost figure above is single-call only ([details](bench/README.md#result-on-opus-55-cline-opus55)). Per-tier numbers, older models, method and every caveat:
[docs/benchmark.md](docs/benchmark.md) and [`bench/`](bench/). Regenerate any figure
offline with `node bench/src/report.js --stamp full-opus55b --by-type`.

### What the agent reads

<p align="center">
  <img src="assets/compression-session.svg" alt="Share of the cost of everything the model reads in a coding session: tool calls the model wrote 19.6%, command output 18.7%, system prompt and tool definitions 14.5%, tool lists, skills and instructions the app adds 10.6%, the model's earlier thinking 9.4%, MCP and app tool results 7.4%, file reads 6.1%, what you typed 0.3%." width="100%">
</p>

Reading is 87% of a session's cost. Honey shortens command output before it enters
context, automatically, in Claude Code, Codex and OpenCode. Measured on 1,754 real
sessions and 26 models from Anthropic, OpenAI and GreenPT:

- **Answers stay right:** 1,654 of 1,676 with compression, 1,608 without.
- **Cheaper on every model when the agent skims:** −21% overall. In a test where a
  quarter of the questions force it to go back for a dropped row: −8%, cheaper or equal
  on 20 of 26 models.
- **1.3% of command-output tokens removed on real work**, 98% of that without dropping a
  line. Command output is 19% of what a session reads, so the larger costs are
  elsewhere: `honey doctor` shows what your own setup carries on every request.

Per-model results, a comparison with a proxy that drops lines, what did not pay, and the
limits: [docs/compression-benchmark.md](docs/compression-benchmark.md).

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

Every other platform (Codex, Cursor, Copilot, Gemini CLI, Windsurf, Cline, Kiro, plain
Claude and ChatGPT, …) and the one-line installer: [docs/platforms.md](docs/platforms.md).

## Run your agents on GreenPT models

A GreenPT coding plan gives you an API key. The `honey` CLI runs Claude Code
and Codex on the models that key includes:

```bash
npm install -g github:Green-PT/honey-for-devs
```

```bash
honey login
```

```bash
honey launch claude
```

```bash
honey launch codex
```

`honey login` checks the key and stores it in `~/.config/honey/greenpt.json`
(mode 600). It tells a coding plan (flat rate) from a pay-as-you-go key (credits);
`honey check --json` prints that for scripts and the Mac app. Every app gets the key's
GLM, DeepSeek and Kimi models; there is no model to pick.

One key of each kind can be saved. The last one you log in with is in use;
`honey use coding` and `honey use payg` switch, also for an agent that is already
running from the Mac app. `honey logout payg` forgets one of them, `honey logout` both.

`honey setup opencode`, `honey setup pi` and `honey setup terminal` point those
apps at GreenPT: they reference Honey's key file (never a copy of the key), back up
the config once, and `--remove` puts back what they replaced. Restart OpenCode
afterwards; the Mac app restarts it for you. `honey models` lists your models; `--model <id>` picks one, and the
choice is remembered. Arguments after the agent name pass through
(`honey launch claude -p "fix the test"`). `GREENPT_API_KEY` overrides the saved key.

GreenPT serves the OpenAI Chat Completions API. `honey launch` starts a proxy on
`127.0.0.1` that translates Claude Code's Anthropic Messages API and Codex's
Responses API, protected by a token generated for each launch. The proxy stops
when the agent exits. `/model` lists your key's models during the launch; your own
config is not edited, and a GreenPT model you pick there is put back to your previous
one when the agent stops. For other agents, `honey serve --port 11435` runs it alone
and prints the base URL and token. Agents that accept an OpenAI-compatible
provider (OpenCode, Cline, …) can skip the proxy: use base URL
`https://api.greenpt.ai/v1` with your key.

## More

- [Skills and subagents](docs/skills.md) — the satellites (review, eco, gain, compress, check, …) and the read-only hive
- [Agent handoffs and big inputs](docs/handoffs-and-big-input.md) — ESON, CCR, PX
- [Carbon badge and usage report](docs/carbon-and-usage.md)
- [Benchmark results](docs/benchmark.md) · [Methodology](bench/METHODOLOGY.md)
- [Compression benchmark](docs/compression-benchmark.md) — where a session's tokens go, output compression on 26 models
- [Contributing](docs/contributing.md) — one source skill, generated rule files
- [Changelog](CHANGELOG.md)

## License

MIT — see [LICENSE](LICENSE).

The carbon and water factors in `hooks/eco-config.json` are a subset of the
[SAEF dataset v3.2.0](https://doi.org/10.5281/zenodo.24460344) by G. Llopis-Garcia,
under **CC BY 4.0**. See [NOTICE](NOTICE) for details.
GreenPT models use GreenPT's own measured figures
([method](https://docs.greenpt.ai/sustainability/carbon-calculations)) instead.
