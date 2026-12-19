# Where a session's tokens go

Measured 2026-12-19 with `node bench/session/replay.mjs`, over every session recorded on
one developer's Mac: 1,752 Claude Code sessions (209,102 requests, 74.5 billion prompt
tokens), 23 Codex sessions and 118 OpenCode sessions. Local, nothing uploaded.

**In short, for Claude Code:**

- Reading is 87% of the cost, writing 13%.
- A hook on Bash sees 20% of what is read. Honey saves 1.4% of that today: 0.3% of the
  reading cost.
- 34% is what the app adds before you type: the system prompt, 58 tool definitions (about
  35,000 tokens on every request), tool lists, skills and instructions.
- 21% is what the model wrote itself in tool calls, mostly file edits, re-read on every
  later request.
- 22% of the cost, and 33% of the energy, is tool results more than 20 requests old.
- 20% is context billed again in full after the session sat idle for over an hour and
  the cache expired.
- Content sent twice is small: 3%.

These overlap, so they do not add up to 100%.

## How it is measured

The replay walks each session request by request. The billed tokens of every request are
the provider's own figures (new, written to cache, read from cache). They are split over
the content in context at that moment in proportion to its size in characters: who put
it there, whether it was new or re-read, whether it had been sent before. Totals are
exact; a source's share is an estimate.

Checked against `honey-usage`: 74.52 against 74.51 billion prompt tokens and $33,807
against $33,804 at list price for Claude Code. List price is what pay-as-you-go would
cost; a subscription pays a flat fee.

Columns: *Size* is the content counted once. *Billed as new* is larger, because content
is billed again each time the cache has expired. *Read from cache* is every later request
re-reading it.

## Claude Code

1,752 sessions, 209,102 requests, 74.51B prompt tokens billed. List price $33804: 87.4% for what the model read, 12.6% for what it wrote. Recorded content accounts for 51.8% of the prompt tokens; the rest is counted as system prompt and tool definitions.

| What the model read | Cost of reading | Energy of reading | Size | Billed as new | Read from cache |
|---|---:|---:|---:|---:|---:|
| Tool calls the model wrote (commands, file edits) | 21.3% | 19.9% | 66.5M | 249.0M | 14.35B |
| System prompt and tool definitions | 20.9% | 22.3% | 101.0M | 161.9M | 16.78B |
| Command output | 20.1% | 21.7% | 78.6M | 250.0M | 15.82B |
| Tool lists, skills and instructions the app adds | 10.4% | 11.4% | 51.4M | 99.9M | 8.53B |
| MCP and app tool results | 9.3% | 10.1% | 35.0M | 108.3M | 7.37B |
| File reads | 7.0% | 5.9% | 24.0M | 70.0M | 4.31B |
| Model's earlier replies | 4.1% | 2.9% | 11.9M | 43.5M | 2.07B |
| Reminders and notices from the app | 2.9% | 1.8% | 6.4M | 25.1M | 1.31B |
| Other tool results | 1.8% | 2.0% | 5.7M | 15.2M | 1.48B |
| Subagent reports | 0.6% | 0.4% | 1.2M | 5.5M | 307.6M |
| Edit confirmations | 0.6% | 0.5% | 1.5M | 5.7M | 348.8M |
| Web pages | 0.4% | 0.4% | 5.0M | 10.7M | 259.5M |
| Your messages | 0.4% | 0.4% | 1.5M | 3.9M | 270.5M |
| Summary after compaction | 0.2% | 0.3% | 597k | 1.8M | 249.4M |
| Search results | 0.0% | 0.0% | 2k | 142k | 808k |

| What a compressor could act on | Share of reading cost | Share of reading energy |
|---|---:|---:|
| Everything tools returned | 39.9% | 41.0% |
| Command output, all a hook on Bash sees | 20.1% | 21.7% |
| Tool results older than 20 requests, re-read | 22.3% | 33.1% |
| Lines already sent in an earlier tool result | 3.0% | 3.4% |
| Whole tool results sent before | 0.3% | 0.2% |
| Context billed again in full (cache expired, or none) | 20.2% | 4.4% |
| Everything the app adds before you type | 34.1% | 35.5% |

Going back: 12.1% of 14,129 file reads were of a file already read and not changed since; 3.4% of 151,440 commands had been run before in the same session.
Recorded request shapes (2559): median system prompt 12k tokens, tool list 35k tokens for 58 tools.

## Codex

23 sessions, 6,309 requests, 858.6M prompt tokens billed. List price $918: 90.6% for what the model read, 9.4% for what it wrote. Recorded content accounts for 79.5% of the prompt tokens; the rest is counted as system prompt and tool definitions.

| What the model read | Cost of reading | Energy of reading | Size | Billed as new | Read from cache |
|---|---:|---:|---:|---:|---:|
| Command output | 44.9% | 51.1% | 9.7M | 12.7M | 437.8M |
| MCP and app tool results | 21.4% | 16.8% | 4.4M | 5.8M | 133.3M |
| System prompt and tool definitions | 21.2% | 19.2% | 2.7M | 5.2M | 162.1M |
| Tool calls the model wrote (commands, file edits) | 10.1% | 9.9% | 1.7M | 5.1M | 69.5M |
| Your messages | 1.1% | 1.5% | 263k | 327k | 13.3M |
| Model's earlier replies | 0.6% | 0.5% | 103k | 296k | 3.9M |
| Subagent reports | 0.6% | 0.9% | 104k | 89k | 8.4M |
| Other tool results | 0.1% | 0.1% | 22k | 53k | 677k |

| What a compressor could act on | Share of reading cost | Share of reading energy |
|---|---:|---:|
| Everything tools returned | 67.0% | 68.9% |
| Command output, all a hook on Bash sees | 44.9% | 51.1% |
| Tool results older than 20 requests, re-read | 24.8% | 34.2% |
| Lines already sent in an earlier tool result | 17.0% | 16.3% |
| Whole tool results sent before | 0.0% | 0.0% |
| Context billed again in full (cache expired, or none) | 12.5% | 7.0% |
| Everything the app adds before you type | 21.2% | 19.2% |

Going back: 1.1% of 4,459 commands had been run before in the same session.

## OpenCode

118 sessions, 914 requests, 34.2M prompt tokens billed. List price $35: 85.2% for what the model read, 14.8% for what it wrote. Recorded content accounts for 75.6% of the prompt tokens; the rest is counted as system prompt and tool definitions.

| What the model read | Cost of reading | Energy of reading | Size | Billed as new | Read from cache |
|---|---:|---:|---:|---:|---:|
| Web pages | 27.8% | 28.8% | 2.1M | 3.7M | 5.0M |
| System prompt and tool definitions | 23.4% | 21.7% | 973k | 2.8M | 5.6M |
| Tool calls the model wrote (commands, file edits) | 22.3% | 23.3% | 601k | 2.9M | 4.9M |
| File reads | 9.6% | 9.0% | 405k | 956k | 2.7M |
| Subagent reports | 9.2% | 9.6% | 155k | 1.1M | 2.0M |
| Your messages | 2.6% | 2.7% | 121k | 359k | 421k |
| Command output | 2.3% | 2.3% | 95k | 308k | 417k |
| Model's earlier replies | 1.6% | 1.7% | 204k | 233k | 223k |
| Other tool results | 1.1% | 0.8% | 37k | 109k | 315k |
| Search results | 0.1% | 0.1% | 4k | 6k | 21k |
| Edit confirmations | 0.0% | 0.1% | 1k | 7k | 9k |

| What a compressor could act on | Share of reading cost | Share of reading energy |
|---|---:|---:|
| Everything tools returned | 50.1% | 50.6% |
| Command output, all a hook on Bash sees | 2.3% | 2.3% |
| Tool results older than 20 requests, re-read | 1.5% | 1.1% |
| Lines already sent in an earlier tool result | 4.0% | 4.1% |
| Whole tool results sent before | 0.6% | 0.6% |
| Context billed again in full (cache expired, or none) | 48.8% | 56.1% |
| Everything the app adds before you type | 23.4% | 21.7% |

Going back: 11.3% of 159 file reads were of a file already read and not changed since; 0.7% of 274 commands had been run before in the same session.

## What it changes

- **Bash output is the smallest lever we could have picked.** Perfect lossless
  compression of it (about 4%) would save under 1% of the reading cost.
- **The largest pool is not tool output.** What the app adds and what the model wrote in
  its own tool calls are 55% of the reading cost between them, and no hook sees either.
- **Old tool results are the lever for energy** (33%), and the moment to fold them is
  free: after the cache has expired everything is billed again anyway, so rewriting
  history then costs nothing extra.
- **Sending things once is worth little in Claude Code** (3%) and a lot in Codex (17%).
- **Agents do go back.** 12% of file reads re-read a file that had not changed, 3% of
  commands had been run before. Anything dropped has to stay one cheap step away.

## Limits

- One developer's sessions: long, tool-heavy, many of them idle for hours.
- Thinking the model replays is not recorded with its size, and images are counted at a
  fixed 1,500 tokens; both end up spread over the other sources.
- "System prompt and tool definitions" is what the recorded content does not explain,
  sized from each session's first request.
- OpenCode's "billed again" includes providers with no prompt cache at all.
- Shares are of list-price cost; the split by size does not know that a provider's
  tokenizer counts code and prose differently.
