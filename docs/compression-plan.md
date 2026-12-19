# Plan: the best compression tool for coding agents

Written 2026-12-19, from the measurements in [`bench/hook/RESULTS.md`](../bench/hook/RESULTS.md)
and [`bench/session/RESULTS.md`](../bench/session/RESULTS.md). Step 1 is done and has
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
| Tokens removed from real Bash output | 1.4%, 98% of it lossless | 15.6%, lines dropped in 16% of outputs |
| Right answers, 8 Claude and OpenAI models | 758/760 (raw 755) | 752/760 |
| Cost, first question about an output | −14% | −8% |
| Cost, with follow-up questions | +16% | +38% |
| Reach | Bash output in Claude Code, OpenCode, Codex (direct shell only) | every tool result, 30+ agents, through a proxy |
| Measured energy per reply | yes, on GreenPT models | no |
| Sends usage data | no | yes, unless switched off |

We are ahead on quality, honesty and measurement. We are behind on how much we touch.

## What a session is made of (step 1, done)

Replayed over 1,752 real Claude Code sessions, 74.5 billion prompt tokens. Reading is 87%
of the cost. Of that reading cost:

| | Share | Who can act on it |
|---|---:|---|
| What the app adds before you type: system prompt, 58 tool definitions, tool lists, skills, instructions | 34% | the user's setup, or a proxy |
| What the model wrote in its own tool calls, mostly file edits | 21% | a proxy |
| Command output | 20% | a hook (today) |
| Other tool results: MCP, file reads, web, subagents | 20% | a hook per tool, or a proxy |
| *Tool results older than 20 requests, re-read (33% of the energy)* | *22%* | a proxy |
| *Context billed again in full after an hour idle* | *20%* | a nudge today, a proxy later |
| *Content sent twice* | *3%* | a proxy |

The rows in italics overlap the others. Today's hook saves 1.4% of the command output:
**0.3% of the reading cost.** Even perfect lossless compression of Bash output stays
under 1%. The work that matters is elsewhere.

## What the measurements say

1. **A look-up costs more than a sample saves.** It is one more request, and every request
   re-reads the whole conversation. Never make the model come back.
2. **Most of a prompt is not tool output.** What the app adds and what the model wrote
   itself are 55% of the reading cost, and no hook sees either.
3. **There is a free moment.** After an hour idle the cache has expired and everything is
   billed again anyway. Rewriting history at that moment costs nothing extra; at any
   other moment it throws the cache away.
4. **Dollars and energy point in different directions.** Cached context is nearly free in
   dollars on new models. GreenPT's measured energy still follows tokens processed, so
   old tool results are a third of the energy. Honey is the only tool that can optimise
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

### 2. Show people what their setup costs (1 week)

No compression needed, and it addresses the two largest pools.

- `honey doctor`: what each request carries before you type (tool definitions, each MCP
  server, skill lists, instructions), in tokens and in money per day, and which of it
  was never used.
- How often the cache expired and what that cost, per session.
- The same figures in the Mac app.

Done when the report names, for this Mac, the tools and servers that cost most and were
used least.

### 3. Use the free moment (2 weeks)

- In Claude Code today: when a session resumes after more than an hour with a large
  context, say what resuming will cost and that compacting first avoids it.
- Measure on the replay what compacting at that moment would have saved.

Done when the replay shows the share of "billed again" falling on sessions where the
nudge was followed. Target: half of the 20%.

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

- old tool results folded to their facts (22% of cost, 33% of energy)
- file edits the model wrote, once applied, replaced by a reference to the file (21%)
- tool definitions in a stable order with shorter descriptions (part of the 34%)
- the same content sent once (3% in Claude Code, 17% in Codex)

Not on the list: letting a model pick which lines to drop from fresh output.

### 6. Never make the model come back (with every lossy step)

Facts instead of samples: every folded block carries what was verified about the part
left out (counts, ranges, which ids are present, "no errors in the folded lines"), and a
one-step way back. Gate: fewer than 5% of folded blocks are read back, accuracy at or
above raw on all 26 models.

### 7. Lossless output transforms (when there is time)

Repeated path prefixes, repeated lines that are not adjacent, test-runner and package
manager output. Worth doing because nobody can object to them; worth under 1%.

### 8. Prove it in public (continuous)

- One command reproduces every published number.
- Other tools run in the same harness, offline and live, as Caveman does now.
- Results per model, with GreenPT's measured energy next to cost.
- A gate in CI: a change ships only if cost and energy do not go up and accuracy does
  not go down.

### 9. A repo people trust at first sight

- The README opens with what a session is made of, and three before-and-after outputs.
- One page per transform: what it changes, what it never touches, its measured effect.
- A switch per transform, Windows.

## What we will not do

- Send usage data by default, or route prompts through our servers.
- Drop anything that cannot be recovered in one step.
- Publish a saving that was modelled when it could have been measured.

## Targets

| | Today | Target |
|---|---|---|
| Reading cost of a real Claude Code session | −0.3% | −10% after steps 2 and 3, −25% after step 5 |
| Energy of reading, same sessions | about −0.3% | −30% after step 5 |
| Folded content read back | unknown, ledger now records it | under 5% |
| Agents with full coverage | Claude Code, OpenCode | plus Codex on OpenAI models |
| Published numbers reproducible with one command | most | all |
