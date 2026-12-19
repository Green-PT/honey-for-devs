# Plan: the best compression tool for coding agents

Written 2026-12-19, from the measurements in [`bench/hook/RESULTS.md`](../bench/hook/RESULTS.md)
and [`bench/session/RESULTS.md`](../bench/session/RESULTS.md); the public summary is
[compression-benchmark.md](compression-benchmark.md). Steps 1 and 2 are done and have
re-ordered the rest.

## What "best" means

Four claims we want to be able to make, each one checkable:

1. **Largest net saving on real sessions.** Cost and energy of a whole session at equal
   task success. Not tokens removed.
2. **No silent wrong answer.** Whatever is left out, the model knows it, and gets it back
   in one cheap step.
3. **Works everywhere.** Every agent, every tool result, including Codex on OpenAI's models.
4. **Every number reproducible** with one command, with other tools in the same harness.

## Where we are

| | Honey today | Caveman 5.1 |
|---|---|---|
| Tokens removed from real Bash output | 1.3%, 98% of it lossless | 15.6%, lines dropped in 16% of outputs |
| Right answers, 8 Claude and OpenAI models | 758/760 (raw 755) | 752/760 |
| Cost, first question about an output | −14% | −8% |
| Cost, with follow-up questions | +16% | +38% |
| Reach | Bash output in Claude Code, OpenCode, Codex (direct shell only) | every tool result, 30+ agents, through a proxy |
| Measured energy per reply | yes, on GreenPT models | no |
| Sends usage data | no | yes, unless switched off |

We are ahead on quality, honesty and measurement. We are behind on how much we touch.

## What a session is made of (step 1, done)

Replayed over 1,754 real Claude Code sessions, 74.6 billion prompt tokens. Reading is 87%
of the cost. Of that reading cost:

| | Share | Who can act on it |
|---|---:|---|
| What the app adds before you type: tool lists, skills, instruction files, tool definitions, system prompt | 28% | the user's setup (`honey doctor`), or a proxy |
| What the model wrote in its own tool calls, mostly file edits | 20% | a proxy |
| Command output | 19% | a hook (today) |
| Other tool results: MCP, file reads, web, subagents | 17% | a hook per tool, or a proxy |
| The model's earlier thinking | 9% | nobody: the provider needs it back unchanged |
| *Tool results older than 20 requests, re-read (29% of the energy)* | *20%* | a proxy |
| *Context billed again in full after an hour idle* | *20%* | a nudge today, a proxy later |
| *Content sent twice* | *3%* | a proxy |

The rows in italics overlap the others. Today's hook saves 1.3% of the command output:
**about a quarter of a percent of the reading cost.** Even perfect lossless compression of Bash output
stays under 1%. The work that matters is elsewhere.

## What the measurements say

1. **A look-up costs more than a sample saves.** It is one more request, and every request
   re-reads the whole conversation. Never make the model come back.
2. **Half of a prompt is not tool output.** What the app adds, what the model wrote
   itself and its earlier thinking are 57% of the reading cost, and no hook sees any of it.
3. **There is a free moment.** After an hour idle the cache has expired and everything is
   billed again anyway. Rewriting history at that moment costs nothing extra; at any
   other moment it throws the cache away.
4. **Dollars and energy point in different directions.** Cached context is nearly free in
   dollars on new models. GreenPT's measured energy still follows tokens processed, so
   old tool results are 29% of the energy. Honey is the only tool that can optimise
   for energy with measured numbers.
5. **Agents do go back.** 12% of file reads re-read an unchanged file. Anything dropped
   must stay one cheap step away.
6. **The benchmark's shape decides the headline.** One task per session flatters trimming,
   follow-up questions punish it. The replay on real sessions is the referee.

## The plan

In this order. Each step ends in something measured by the same replay.

### 1. Measure whole sessions: done

`node bench/session/replay.mjs`. It also found that Claude Code spend was understated by
a fifth (one-hour cache writes) and that `honey-usage` crashed on a long history; both fixed.

### 2. Show people what their setup costs: first version done

`honey doctor` lists what every request carries before you type (system prompt, tool
definitions, each server, skill list, instruction files, hook output), what carrying it
cost, how often each server was called, and what idle sessions cost. On the Mac this was
measured on: 16% of spend carried, 17% lost to expired caches, eight servers never called.

Still to do: the same figures in the Mac app, and Codex and OpenCode once they record
enough to tell.

### 3. Stop paying for the idle hour (2 weeks)

20% of the cost is context billed again after the cache expired. Compacting at that
moment does not avoid it: the compaction request reads the whole context once too. Two
things do, and the replay can price both before anything is built:

- **Keep the cache warm.** A request that only reads the cache costs a twentieth of
  writing it again, so a ping before the hour is up pays if the user is back within
  about 19 hours. Measure on the recorded idle gaps how much of the 20% a ping for the
  first few hours would have saved, and what the pings would have cost. Needs the proxy
  (step 4) or the app; a hook cannot send a request.
- **Say it before it happens.** In Claude Code today: when a session with a large
  context is about to pass the hour, or resumes after it, show what that costs
  (`honey doctor` has the figure per machine).

Done when the replay shows the share of "billed again" falling. Target: half of the 20%.

### 4. One engine, three ways in (3 to 4 weeks)

The same compressor behind a hook (today), behind Honey's local proxy, and as a command
(`honey shrink`). `bin/greenpt-proxy.js` already translates Anthropic and OpenAI
requests. A proxy is the only place that sees the other 80%: tool definitions, the
model's own tool calls, old results, every tool, and Codex's code mode.

Safe for the prompt cache by construction: decide once per block, never rewrite what the
provider has cached, and a test that fails on any cache miss we cause.

Done when Codex on an OpenAI model gets the same output as Claude Code does today.

### 5. The levers a proxy opens, largest first

Each ships only if it wins on the replay, and only at the free moment unless it is
append-only:

- old tool results folded to their facts (20% of cost, 29% of energy)
- file edits the model wrote, once applied, replaced by a reference to the file (20%)
- tool definitions in a stable order with shorter descriptions (6%)
- the same content sent once (3% in Claude Code, 16% in Codex)

Not on the list: letting a model pick which lines to drop from fresh output.

### 6. Never make the model come back (with every lossy step)

Facts instead of samples: every folded block carries what was verified about the part
left out (counts, ranges, which ids are present, "no errors in the folded lines"), and a
one-step way back. Gate: fewer than 5% of folded blocks are read back, accuracy at or
above raw on all 26 models.

### 7. Lossless output transforms (when there is time)

Repeated path prefixes, test-runner and package manager output. Worth doing because
nobody can object to them; worth under 1%.

Measured and dropped: replacing blocks of 8 or more lines already sent (0.3% of the
reading cost), ESON or minified JSON for tool results (0.1%: only 1.7% of tool-result
text is JSON), cutting long build logs (0.1%).

### 8. Prove it in public (continuous)

- One command reproduces every published number. Done for what is published now:
  [compression-benchmark.md](compression-benchmark.md) lists the command per table, and
  `bench/charts.mjs` draws the figures from the tables.
- Other tools run in the same harness, offline and live, as Caveman does now.
- Results per model, with GreenPT's measured energy next to cost.
- A gate in CI: a change ships only if cost and energy do not go up and accuracy does
  not go down.

### 9. A repo people trust at first sight

- The README shows what a session is made of (done) and three before-and-after outputs.
- One page per transform: what it changes, what it never touches, its measured effect.
- A switch per transform, Windows.

## What we will not do

- Send usage data by default, or route prompts through our servers.
- Drop anything that cannot be recovered in one step.
- Publish a saving that was modelled when it could have been measured.

## Targets

| | Today | Target |
|---|---|---|
| Reading cost of a real Claude Code session | −0.25% | −10% after steps 2 and 3, −25% after step 5 |
| Energy of reading, same sessions | about −0.25% | −30% after step 5 |
| Folded content read back | unknown, ledger now records it | under 5% |
| Agents with full coverage | Claude Code, OpenCode | plus Codex on OpenAI models |
| Published numbers reproducible with one command | most | all |
