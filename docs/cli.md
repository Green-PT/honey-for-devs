# The Honey CLI

```bash
npm install -g github:Green-PT/honey-for-devs
```

That puts five commands on your PATH. No usage data is sent anywhere: the only requests
are the ones you make to GreenPT with `honey login`, `honey check`, `honey models` and
`honey launch`, and the plugin downloads `honey-install` starts.

| Command | For |
|---|---|
| [`honey doctor`](#honey-doctor) | what every request of yours carries, and what it costs |
| [`honey-usage`](#honey-usage) | what you actually spent, per day, model and agent |
| [`honey login`, `launch`, `setup`, …](#greenpt-models) | running your agents on GreenPT models |
| [`honey-install`](#honey-install) | putting the skill and the output compressor into your agents |
| [`honey-check`](#honey-check) | checking memory and rule files without a model |
| [`eson`](#eson) | packing, sampling and stashing big structured output |

## `honey doctor`

```bash
honey doctor
```

Reads the Claude Code sessions on this machine and lists what every request carried
before you typed anything, largest cost first:

```text
Claude Code, last 30 days: 1,677 sessions, 205,945 requests, $33,621 at list price.
$5,442 of that (16%) was carrying what the app adds before you type:

What every request carries   Tokens  Calls  Cost
Built-in tool definitions    22,798         $876
Skills list                  10,471         $847
System prompt                15,551         $603
Instruction file: CLAUDE.md  16,816         $594

Idle: 1,749 times a session went on after its cache had expired, and its context was billed again: $5,789 (17%).
```

The full report has one row per MCP server as well, with how often the model called it,
and a line naming the servers that were never called in the period. Those are the ones
to disconnect: their tool definitions ride along on every request.

- **Rows:** the system prompt, built-in tool definitions, each MCP server (definitions,
  deferred tool list and instructions together), the skills list, each instruction file
  (`CLAUDE.md`, `MEMORY.md`, …), the agent types list and hook output. The 20 largest are
  shown, the rest are summed.
- **Tokens** is the item's average size while it was in the prompt.
- **Cost** is each request's share at the price that applied: the cache-read price
  normally, the one-hour cache-write price on a session's first request and on the first
  request after the cache expired.
- **Idle** counts requests where a large part of the cached context had to be written again.
  Claude Code keeps its cache for an hour; a session picked up after that pays for its
  whole context once more.

| Flag | |
|---|---|
| `--days <n>` | look back n days instead of 30 |
| `--json` | the same figures as JSON: `sessions`, `requests`, `usd`, `idle`, `rows` |

Cost is an estimate at list price. A subscription pays a flat fee, but the same tokens
count against its limits. Claude Code only for now: Codex and OpenCode do not record
their system prompt and tools.

## `honey-usage`

```bash
honey-usage
```

Actual token usage, cost, CO₂e and water across Claude Code, Codex and OpenCode, read
from their local data.

| Flag | |
|---|---|
| `--today`, `--since YYYY-MM-DD`, `--until YYYY-MM-DD` | the period |
| `--daily` | one row per day |
| `--client claude,codex,opencode` | only these agents |
| `--savings` | what Honey saved: modelled for the skill, measured for output compression |
| `--json` | machine-readable |

`--savings` has two parts. The skill's saving is modelled from the committed benchmark,
only for Claude Code sessions recorded since Honey was installed and only for models
with a benchmark. Output compression is measured: the hook logs every output it
shortened and every time the agent read an original back, and the line
`measured: output compression kept … input tokens out of context` is the net of the two.

How cost, CO₂e and water are calculated: [carbon-and-usage.md](carbon-and-usage.md).

## Output compression

Nothing to run. While Honey is on, command output is shortened before the model reads it:
`grep`-style output names each file once, repeated log lines fold into one with a count,
and JSON arrays of 5,000 characters or more are sampled. The last two save the original
first and say where it is.

| Agent | Wired by |
|---|---|
| Claude Code | the plugin |
| OpenCode | `honey-install --only opencode`, or `honey-install --hooks` |
| Codex | `honey-install --only codex`, or `honey-install --hooks`; approve it once with `/hooks` |

Codex ignores the hook for models it runs in "code mode", which are OpenAI's current
ones. `/honey off` switches it off. Originals are kept in `$TMPDIR/honey-ccr`
(`HONEY_CCR_DIR` overrides). What it saves and what it costs:
[compression-benchmark.md](compression-benchmark.md).

## GreenPT models

A GreenPT coding plan gives you an API key. These commands run Claude Code and Codex on
the models that key includes.

| Command | |
|---|---|
| `honey login` | check a key and save it (prompted, or piped on stdin) |
| `honey use <coding\|payg>` | switch between a saved coding-plan key and a pay-as-you-go key |
| `honey logout [coding\|payg]` | forget one key, or both |
| `honey check [--json]` | is this key a coding plan or pay-as-you-go, and how much credit is left |
| `honey models` | the models your key can use |
| `honey launch claude [args…]` | run Claude Code on GreenPT |
| `honey launch codex [args…]` | run Codex on GreenPT |
| `honey serve [--port 11435]` | run the proxy alone, for other agents |
| `honey setup <opencode\|pi\|terminal> [--remove]` | point an app at GreenPT with every model the key has |
| `honey session <claude\|codex>` | GreenPT in that desktop app until stdin closes; the Mac app runs this |
| `honey restore` | undo a session that was killed before it could clean up |

- **The key** is stored in `~/.config/honey/greenpt.json`, mode 600. One key of each
  kind can be saved; the last one you logged in with is in use. `GREENPT_API_KEY`
  overrides the saved key, `GREENPT_BASE_URL` overrides `https://api.greenpt.ai/v1`.
- **Models.** Every model the key has is available and the first chat model is the
  default. `--model <id>` picks one, and the choice is remembered. Arguments after the
  agent name pass through: `honey launch claude -p "fix the test"`.
- **The proxy.** GreenPT serves the OpenAI Chat Completions API. `honey launch` starts a
  proxy on `127.0.0.1` that translates Claude Code's Anthropic Messages API and Codex's
  Responses API, protected by a token generated for each launch. It stops when the
  agent exits, and your own config is not edited. `honey serve` runs it alone and prints
  the base URL and token.
- **`honey setup`** references Honey's key file, never a copy of the key, backs up the
  app's config once, and `--remove` puts back what it replaced. Restart OpenCode
  afterwards.
- Agents that accept an OpenAI-compatible provider (OpenCode, Cline, …) can skip the
  proxy: base URL `https://api.greenpt.ai/v1` with your key.

## `honey-install`

```bash
honey-install
```

Detects the coding agents on this machine and installs Honey into each one the way that
agent expects: a plugin or extension for CLI agents, a generated rule file for editor
agents. In a terminal with no flags it asks what to set up.

| Flag | |
|---|---|
| `--all` | every detected CLI agent, plus the statusline badge (default) |
| `--minimal` | plugins only, no statusline |
| `--only <id>` | one agent; repeat for more |
| `--with-init` | also drop rule files into the current repository |
| `--hooks` | only (re)wire the output compressor of Codex and OpenCode |
| `--list` | show every agent and whether it was found |
| `--dry-run` | print what would happen |
| `--uninstall` | remove Honey from the detected agents |
| `--yes`, `-y` | no questions |

Per platform, with the one-line installer: [platforms.md](platforms.md).

## `honey-check`

No model involved.

```bash
honey-check memory
```

lints memory and rule files: paths that no longer exist, dead `@imports`, rules that say
the same thing twice, memory files the index never links. Pass files to check only those.

```bash
honey-check fidelity ORIGINAL NEW
```

checks that a rewritten memory file still holds every fact of the original.

## `eson`

```bash
eson encode < data.json
```

| Subcommand | |
|---|---|
| `encode`, `decode` | to and from [ESON](../eso/SPEC.md), the compact format for messages between agents |
| `crush` | sample a long uniform array and keep the original retrievable |
| `stash` | put bulk aside and get a `<<honey:HASH>>` handle for it |
| `retrieve <hash>` | get a stashed or sampled original back, byte for byte |

When to use which: [handoffs-and-big-input.md](handoffs-and-big-input.md). `eso` is the
same command under its older name.

## Files Honey writes

| Path | What |
|---|---|
| `~/.config/honey/greenpt.json` | your GreenPT keys, mode 600 |
| `$CLAUDE_CONFIG_DIR/.honey-usage-ledger.jsonl` | which sessions ran with Honey on, for `honey-usage --savings` |
| `$CLAUDE_CONFIG_DIR/.honey-compress-ledger.jsonl` | sizes of shortened outputs and of read-backs; no content |
| `$TMPDIR/honey-ccr/` | originals of shortened outputs, readable by you only |

`CLAUDE_CONFIG_DIR` defaults to `~/.claude`, `CODEX_HOME` to `~/.codex`.
