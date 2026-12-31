# Where a session's tokens go

Measured 2026-12-19 with `node bench/session/replay.mjs`, over every session recorded on
one developer's Mac: 1,754 Claude Code sessions (209,238 requests, 74.6 billion prompt
tokens), 23 Codex sessions and 118 OpenCode sessions. Local, nothing uploaded.

**In short, for Claude Code:**

- Reading is 87% of the cost, writing 13%.
- A hook on Bash sees 19% of what is read. Honey saves 1.3% of that today: about a
  quarter of a percent of the reading cost.
- 28% is what the app adds before you type: tool lists, skills and instruction files
  (11%), tool definitions and the system prompt (13%), reminders (3%).
- 20% is what the model wrote itself in tool calls, mostly file edits, and 9% is its
  earlier thinking. Both are re-read on every later request.
- 20% of the cost, and 29% of the energy, is tool results more than 20 requests old.
- 20% is context billed again in full after the session sat idle for over an hour and
  the cache expired.
- Content sent twice is small: 3%.

The last three overlap the others, so the list does not add up to 100%.

`honey doctor` gives the same picture for your own machine, item by item.

The energy shares below were computed with cached input weighed at 0.05. Honey has used
0.10 since (see [carbon-and-usage.md](../../docs/carbon-and-usage.md)), so a new run gives
content that is re-read from cache a larger share. Cost is not affected.

## How it is measured

The replay walks each session request by request. The billed tokens of every request are
the provider's own figures (new, written to cache, read from cache). They are split over
the content in context at that moment in proportion to its size: who put it there,
whether it was new or re-read, whether it had been sent before. Totals are exact; a
source's share is an estimate.

Two checks. The totals match `honey-usage` (74.5 billion prompt tokens, $33.8k at list
price). And the recorded content, at the measured 2.2 characters per token for Claude,
accounts for 92% of the billed prompt tokens; the rest is images and tokenizer spread,
shown as its own row. List price is what pay-as-you-go would cost; a subscription pays a
flat fee.

Columns: *Size* is the content counted once. *Billed as new* is larger, because content
is billed again each time the cache has expired. *Read from cache* is every later request
re-reading it.

## Claude Code

1,754 sessions, 209,254 requests, 74.60B prompt tokens billed. List price $33834: 87.4% for what the model read, 12.6% for what it wrote. Recorded content accounts for 92.4% of the prompt tokens.

| What the model read | Cost of reading | Energy of reading | Size | Billed as new | Read from cache |
|---|---:|---:|---:|---:|---:|
| Tool calls the model wrote (commands, file edits) | 19.6% | 18.5% | 100.0M | 214.1M | 13.50B |
| Command output | 18.7% | 20.6% | 118.2M | 217.7M | 15.16B |
| Tool lists, skills and instructions the app adds | 10.6% | 11.6% | 77.1M | 104.8M | 8.63B |
| Model's earlier thinking | 9.4% | 10.7% | 60.4M | 115.4M | 7.84B |
| MCP and app tool results | 7.4% | 7.9% | 43.1M | 88.0M | 5.77B |
| System prompt and tools, where the session does not record them | 6.9% | 5.3% | 32.7M | 41.4M | 3.97B |
| File reads | 6.1% | 4.8% | 30.2M | 59.0M | 3.49B |
| Tool definitions | 5.9% | 7.9% | 52.9M | 63.2M | 5.95B |
| Not in the transcript (images, tokenizer) | 5.1% | 3.2% | 16.4M | 45.2M | 2.29B |
| Reminders and notices from the app | 2.8% | 1.8% | 9.6M | 24.4M | 1.27B |
| Model's earlier replies | 1.8% | 1.7% | 11.7M | 20.9M | 1.22B |
| Other tool results | 1.7% | 1.9% | 8.6M | 14.2M | 1.42B |
| System prompt | 1.7% | 2.3% | 14.2M | 17.5M | 1.70B |
| Subagent reports | 0.6% | 0.4% | 1.8M | 5.4M | 300.2M |
| Edit confirmations | 0.6% | 0.5% | 2.2M | 5.1M | 329.4M |
| Web pages | 0.4% | 0.4% | 7.6M | 10.1M | 250.4M |
| Your messages | 0.3% | 0.3% | 2.0M | 3.3M | 220.6M |
| Summary after compaction | 0.2% | 0.3% | 895k | 1.8M | 236.0M |
| Search results | 0.0% | 0.0% | 3k | 14k | 725k |

| What a compressor could act on | Share of reading cost | Share of reading energy |
|---|---:|---:|
| Everything tools returned | 35.5% | 36.4% |
| Command output, all a hook on Bash sees | 18.7% | 20.6% |
| Tool results older than 20 requests, re-read | 20.1% | 29.3% |
| Lines already sent in an earlier tool result | 2.8% | 3.2% |
| of which in blocks of 8 lines or more | 0.3% | 0.4% |
| Whole tool results sent before | 0.3% | 0.2% |
| JSON tool results: spacing a minifier removes | 0.0% | 0.0% |
| JSON tool results: keys ESON writes once | 0.1% | 0.0% |
| Context billed again in full (cache expired, or none) | 20.2% | 4.4% |
| Everything the app adds before you type | 27.9% | 28.8% |

Going back: 12.1% of 14,188 file reads were of a file already read and not changed since; 3.4% of 151,592 commands had been run before in the same session.
JSON: 2,945 tool results, 1.7% of all tool-result text; the saving would come from MCP and app tool results (90.9%), Command output (7.5%), Other tool results (1.6%).
Measured on requests that only added new content: 2.14 characters per token (sizes above assume 2.2).

## Codex

23 sessions, 6,309 requests, 858.6M prompt tokens billed. List price $918: 90.6% for what the model read, 9.4% for what it wrote. Recorded content accounts for 81.5% of the prompt tokens.

| What the model read | Cost of reading | Energy of reading | Size | Billed as new | Read from cache |
|---|---:|---:|---:|---:|---:|
| Command output | 41.9% | 47.9% | 10.0M | 11.8M | 410.1M |
| System prompt and tools, where the session does not record them | 23.3% | 21.6% | 3.6M | 5.4M | 184.6M |
| MCP and app tool results | 19.7% | 15.5% | 4.6M | 5.5M | 122.1M |
| Tool calls the model wrote (commands, file edits) | 9.4% | 9.3% | 1.8M | 4.8M | 64.7M |
| Not in the transcript (images, tokenizer) | 3.4% | 2.9% | 883k | 1.4M | 22.8M |
| Your messages | 1.0% | 1.4% | 272k | 298k | 12.5M |
| Model's earlier replies | 0.6% | 0.5% | 107k | 232k | 3.6M |
| Subagent reports | 0.5% | 0.9% | 107k | 86k | 8.1M |
| Other tool results | 0.1% | 0.1% | 22k | 31k | 669k |

| What a compressor could act on | Share of reading cost | Share of reading energy |
|---|---:|---:|
| Everything tools returned | 62.3% | 64.4% |
| Command output, all a hook on Bash sees | 41.9% | 47.9% |
| Tool results older than 20 requests, re-read | 23.3% | 32.4% |
| Lines already sent in an earlier tool result | 15.7% | 15.1% |
| of which in blocks of 8 lines or more | 3.9% | 3.8% |
| Whole tool results sent before | 0.0% | 0.0% |
| JSON tool results: spacing a minifier removes | 0.0% | 0.0% |
| JSON tool results: keys ESON writes once | 0.0% | 0.0% |
| Context billed again in full (cache expired, or none) | 12.5% | 7.0% |
| Everything the app adds before you type | 23.3% | 21.6% |

Going back: 1.1% of 4,459 commands had been run before in the same session.
JSON: 5 tool results, 0.0% of all tool-result text; the saving would come from Other tool results (100.0%).
Measured on requests that only added new content: 3.22 characters per token (sizes above assume 3.2).

## OpenCode

118 sessions, 914 requests, 34.2M prompt tokens billed. List price $35: 85.2% for what the model read, 14.8% for what it wrote. Recorded content accounts for 68.9% of the prompt tokens.

| What the model read | Cost of reading | Energy of reading | Size | Billed as new | Read from cache |
|---|---:|---:|---:|---:|---:|
| Web pages | 24.9% | 25.9% | 1.9M | 3.3M | 4.4M |
| System prompt and tools, where the session does not record them | 23.7% | 22.1% | 1.1M | 2.9M | 5.4M |
| Tool calls the model wrote (commands, file edits) | 20.3% | 21.3% | 529k | 2.7M | 4.2M |
| Subagent reports | 9.1% | 9.5% | 136k | 1.1M | 2.0M |
| File reads | 8.4% | 7.9% | 357k | 818k | 2.4M |
| Not in the transcript (images, tokenizer) | 7.0% | 6.9% | 390k | 918k | 2.0M |
| Your messages | 2.3% | 2.4% | 107k | 311k | 369k |
| Command output | 2.0% | 2.0% | 83k | 261k | 356k |
| Model's earlier replies | 1.3% | 1.3% | 180k | 182k | 158k |
| Other tool results | 0.9% | 0.7% | 32k | 97k | 262k |
| Search results | 0.1% | 0.1% | 4k | 5k | 20k |
| Edit confirmations | 0.0% | 0.0% | 1k | 6k | 8k |

| What a compressor could act on | Share of reading cost | Share of reading energy |
|---|---:|---:|
| Everything tools returned | 45.4% | 46.0% |
| Command output, all a hook on Bash sees | 2.0% | 2.0% |
| Tool results older than 20 requests, re-read | 1.4% | 1.0% |
| Lines already sent in an earlier tool result | 3.2% | 3.4% |
| of which in blocks of 8 lines or more | 0.3% | 0.3% |
| Whole tool results sent before | 0.6% | 0.6% |
| JSON tool results: spacing a minifier removes | 0.3% | 0.1% |
| JSON tool results: keys ESON writes once | 0.1% | 0.1% |
| Context billed again in full (cache expired, or none) | 48.8% | 56.1% |
| Everything the app adds before you type | 23.7% | 22.1% |

Going back: 11.3% of 159 file reads were of a file already read and not changed since; 0.7% of 274 commands had been run before in the same session.
JSON: 50 tool results, 1.7% of all tool-result text; the saving would come from Web pages (55.2%), Other tool results (44.5%), Command output (0.3%).
Measured on requests that only added new content: 3.75 characters per token (sizes above assume 3.75).

## What it changes

- **Bash output is a small lever.** Perfect lossless compression of it (about 4%) would
  save under 1% of the reading cost.
- **Half of a prompt is not tool output.** What the app adds, what the model wrote in
  its own tool calls and its earlier thinking are 57% of the reading cost between them,
  and no hook sees any of it.
- **Old tool results are the lever for energy** (29%), and the moment to fold them is
  free: after the cache has expired everything is billed again anyway, so rewriting
  history then costs nothing extra.
- **Sending things once is worth little in Claude Code** (3%, and only 0.3% sits in
  blocks of 8 lines or more that a fold could replace) and more in Codex (16%, 4% in blocks).
- **ESON has nothing to work on here.** Only 1.7% of tool-result text is JSON at all.
  Minifying it and writing array keys once, both lossless, would save 0.1% of the
  reading cost. ESON stays what it was built for: messages between agents.
- **Agents do go back.** 12% of file reads re-read a file that had not changed, 3% of
  commands had been run before. Anything dropped has to stay one cheap step away.

## Limits

- One developer's sessions: long, tool-heavy, many of them idle for hours.
- Sizes come from characters at one measured rate per agent; a tokenizer counts code,
  JSON and prose differently, so a single source can be off by more than the total is.
- Images are counted at a fixed 1,500 tokens.
- Codex and OpenCode do not record their system prompt and tools; there, and in older
  Claude Code sessions, they are what the first request holds beyond the recorded content.
- OpenCode's "billed again" includes providers with no prompt cache at all.
