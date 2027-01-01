# Changelog

Every manifest carries the same version (`tests/versions.test.js` checks it). Releases are
tagged on `main`.

## 1.7.0 — 2027-01-01

### Added
- Proton's Lumo Code: `node bin/install.js --only lumo` adds the skills, the session hook, a
  status badge and `/honey`. Thanks to veroes21.

### Fixed
- `install.sh` stopped with "No such device or address" where there is no terminal, such as a
  Docker build or CI. It now installs there without asking anything.

## 1.6.0 — 2026-12-31

### Added
- Atlassian's Rovo CLI: `node bin/install.js --only rovo` installs the core skill in
  `~/.rovo/skills/honey/`. Thanks to Shubham Raizada.

### Fixed
- The output compressor works in OpenCode 2, which doesn't run plugins written for
  version 1. Run `node bin/install.js --hooks --only opencode` to update it.
- The local GreenPT proxy answers a request it can't read with an error, instead of
  stopping for every agent that uses it.
- `honey-check` stays fast on lines with long runs of punctuation, and prints no terminal
  control codes from the files it reads.
- `honey-usage` bills GPT-5.5 and GPT-5.4 requests over 272K tokens at OpenAI's
  long-context rate.

## 1.5.1 — 2026-12-29

### Changed
- Energy, CO₂e and water estimates weigh cached input at 0.10 instead of 0.05, the upper
  bound SAEF v3.2.0 gives, because cached tokens are still read at every decode step.
  Cache-heavy sessions show higher figures, at most double. Past sessions are
  recalculated too; replies measured by GreenPT do not change.
- Prices for Opus 5.6, Sonnet 5.6, GLM-5.4 and MiniMax M3, and GreenPT's current prices.

### Fixed
- The installer no longer loses your own files. An `AGENTS.md` or other rules file of your
  own, or a Honey file you edited, is moved to `<file>.honey-backup`; your own comes
  back on uninstall. A `settings.json` it can't parse is left alone.
- The npm package holds the Hermes skills and the editor rule files the installer copies.
- `honey restore` also works after a crash when another program has taken the session's
  port, the local proxy checks its token before anything else, and Codex's `config.toml` is
  private while it holds that token.
- Model names from the server are checked before they go into config files, and the session
  hook no longer runs a program that a repository's own git config names.
- One very long line of output no longer slows the compressor down.
- Originals of shortened output can only be read by you, and are never saved in a folder
  that belongs to another user.
- Bash output that Claude Code or OpenCode already shortened itself is left alone; the hook
  only got part of it, so its counts and saved original were incomplete.
- `honey-usage` reads OpenCode v2 sessions and counts a repeated Codex event once.

## 1.5.0 — 2026-12-19

### Added
- `honey` CLI: `honey login`, `honey models`, `honey launch claude|codex` and `honey serve`
  run Claude Code and Codex on the GreenPT models a coding-plan API key includes, through
  a local proxy that translates the Anthropic Messages and OpenAI Responses APIs to
  GreenPT's Chat Completions.
- `honey check [--json]` and `honey login` report whether a key is a coding plan or a
  pay-as-you-go key (credits left), and default to a chat-capable model.
- `honey setup <opencode|pi|terminal> [--remove]` writes each app's GreenPT config with
  every model the key has (OpenCode's winning `.jsonc`, Pi's `models.json`, a marked
  `.zshrc` block) and restores the replaced values on `--remove`.
- No more model picking: `honey launch` uses the first chat model; all models stay available.
- GreenPT models report GreenPT's own measured CO₂e and energy (the `impact` on every
  reply) instead of the SAEF estimate; water is that energy x GreenPT's on-site WUE
  (0.25 L/kWh, PUE 1.25). `honey launch claude` sums it per session for the badge and
  `honey-eco`; other models keep SAEF.
- Automatic Bash output compression now also runs in OpenCode (plugin) and Codex (hook,
  approve once with `/hooks`; no effect on models Codex runs in code mode).
  `install.js --hooks` (re)wires just that.
- `grep`/compiler output names each file once instead of on every line: 1.3% of all Bash
  tokens on 142k real outputs, where the older transforms saved 0.03% (`bench/hook`).
- A sampled output always shows each number column's lowest and highest row (models
  otherwise answered "which was slowest?" from the sample), and its note gives counts per
  category and says to `grep` the saved file, which is written one row per line. Tested
  on 26 Claude, OpenAI and GreenPT models (`bench/hook/api.mjs`).
- `honey-usage --savings` adds what output compression measurably kept out of context,
  net of read-backs, from a ledger the hook writes.
- `bench/session/replay.mjs`: where a whole session's tokens, cost and energy go, per
  kind of content, replayed from the sessions recorded on your machine. It reads the
  recorded system prompt, tool definitions and thinking, and measures characters per
  token per agent.
- `honey doctor [--days 30] [--json]`: what every Claude Code request of yours carries
  (system prompt, tool definitions, skills list, instruction files, each MCP server and
  how often it was called), what that cost, how often context was billed again after the
  cache expired, and which servers were never called.
- [docs/compression-benchmark.md](docs/compression-benchmark.md): the compression
  results on real sessions and 26 models in one page, with figures drawn from the result
  tables by `bench/charts.mjs`.
- [docs/cli.md](docs/cli.md): every command, flag and file of the CLI in one page.
- A redesigned README: what Honey is in three parts, a before-and-after figure of the
  output compressor, and both benchmarks. Its figures are Elyx designs in `design/`,
  rendered with `npm run figures`.

### Changed
- Output compression samples a JSON array from 5,000 characters, not 2,000: on 26 models
  a 3,800-character array cost 20% more sampled than raw, because models went back to the
  saved file anyway.
- CO₂ now uses the token-based method of Llopis-Garcia (2026, *Sustainable Production
  and Consumption* 70, doi:10.1016/j.spc.2026.11.003) with SAEF v3.2.0 factors (CC BY
  4.0), replacing the EcoLogits port. Input and cache tokens count, size classes replace
  per-model params, and the grid is the global average. Opus figures drop ~60× per
  output token, and the CO₂ saved shrinks to the output share of the session.
- Water estimate (on-site + off-site) in the badge, `honey-eco` and `honey-usage`.
- Badge no longer shows $ saved: session cost x saving ratio overclaimed, since most cost
  is input and cache. `honey-usage --savings` prices saved output tokens.
- Pricing for Claude Fable 5.2 / Mythos 5.2, the Sonnet 5.5 cache rate, and GPT-6.x
  (Astra, Sol, Terra, Luna); OpenAI cache writes no longer billed at 1.25x.
- Pricing re-verified 2026-12-19: GPT-5.5 was listed at half its price; GPT-6.3 Astra,
  GPT-5.6, Opus 4.5 and the Fable 5.1 cache rate added; GreenPT's GLM, Kimi and DeepSeek
  models added in euros (they were billed at the $3/$15 fallback); Haiku 5.5 requests
  over 100K tokens and GPT-6 requests over 272K are priced at their higher rate.
- Bench client: adaptive thinking on current Claude models (`budget_tokens` 400s there).
- CI on Node 22; `@toon-format/toon` 2.3.1 (GHSA-p95v-992w-h6c3).

### Fixed
- Claude Code spend was understated by about a fifth: it keeps its prompt cache for an
  hour, billed at 2x input, and those writes were priced at 1.25x.
- Compressed output names the saved file instead of an `eson` command plugin and app
  installs don't have, and reading that file back is no longer compressed again.
- The CO₂ badge never rendered since 1.4.0: the statusline referenced a removed `DIR`.
- GreenPT proxy: non-ASCII text split across network chunks no longer arrives corrupted; a
  tool call cut off by `max_tokens` ends as such instead of as an error; upstream errors and
  dropped streams are reported; parallel tool calls keep their own arguments.
- `honey login` gives set-up apps the new key's models; `honey logout` undoes their setup
  first. `--remove` keeps a default model picked since, and commented configs are backed up
  on every rewrite.
- Compression benchmark: OpenAI models get the rules as the first message instead of in
  `instructions`. GPT-6.2 Sol and GPT-6.3 Astra never cache that field, so they paid the
  rules in full on every request and looked 25% dearer with compression than they are.

### Removed
- `hooks/eco-models.json`, `scripts/eco_report.py`, `scripts/build-eco-models.py`.

## 1.4.0 — 2026-10-18

### Added
- `honey-check`: no-model `memory` lint (stale paths, dead `@imports`, duplicated rules, a
  `MEMORY.md` past what loads) and `fidelity` check for compressed rewrites.
  `honey-compress` restores its backup when fidelity fails.
- Honey mode per project; `/honey default <mode>` sets the fallback for every repo.
- Repo map at session start (~50 tokens) so the agent reuses before writing; `HONEY_MAP=0`
  turns it off.
- Core rule: never cut a name a provided stub, interface or public API defines. Found by
  the external suite (Honey dropped stub constants the hidden tests import); with it Honey
  passes 63/63 there (was 60/63) and the regression gate passes.
- Core rule: end with one line naming what was skipped or not verified. Benched free:
  output +0.3% (p=0.90) against the skill without it.
- New hosts: Kimi Code, Devin CLI, Grok Build, Qoder, Antigravity, CodeBuddy, oh-my-pi.
- `honey-usage`: actual token usage across local coding agents, with `--savings`.
- `honey-chat` compact edition for 1,500-character custom-instruction fields.
- GPT-6 Astra pricing and alias.
- Animated README banner; the README is one screen, with detail in `docs/`.

### Changed
- Shortcuts are marked `shortcut:` instead of `honey:` (`honey-debt` reads both).
- `honey-review` numbers its findings.
- Bench: Opus 5.5 reference stamp `full-opus55b` against the competitor skills re-pinned on
  2026-10-18. Honey vs no skill: output −40%, lines of code −52%, cost −31% (p<0.001),
  judge a tie, 100% tests. Opus 5, Sonnet 5, Haiku 4.5 and Fable 5 stamps added.
- Bench pricing: Opus 5.5 $4/$20, Sonnet 5 corrected to $2/$10, Haiku 5.5 added.

### Measured (all Opus 5.5 unless named)
- External suite: 21 Exercism tasks picked by rule. Honey −20% output, −36% LOC, −13%
  cost, 95% tests (baseline 98%); after the stub-names rule −21% / −37% / −10% at 100%.
- Agent loop (Cline): compact rule −39% output with no extra turns, cost flat (−1%, ns);
  the full skill as a per-turn rule costs 36% more.
- Sonnet 5.5: −37% output (gets a savings entry). Haiku 5.5: −38% LOC but output −3% (ns),
  because thinking grows; no savings claim.
- `honey-design` cuts 52% but loses the web judge on all 7 pages; stays opt-in.

### Fixed
- Log compressor returns Bash's output object as `updatedToolOutput`, so Claude Code
  applies it.
- Bench judges on thinking-by-default models: 4096-token budget (200 left 40–57% of scores
  empty) and a parser that takes the last `{"score": …}` object.
- Bench refuses to overwrite a live stamp without `--resume`, locks a stamp while a run
  writes it, fails a run with more than 5% empty judge seats, and keeps mock runs in
  `mock-latest`.
- `--uninstall` removes Honey; the Codex plugin installs from the marketplace; OpenCode
  installs globally.
- Bench grader sanitizes its child-process call; refused cells are excluded from pairing.

## 1.3.1 — 2026-08-03

Multi-tool skill, reproducible benchmark with paired per-task reporting, and the ESON
handoff format. 23-task mixed suite on Opus 4.8: 29% lower median output, 100% tests, no
measurable overall quality loss.

## 1.1.0 — 2026-07-03

Honey harness and ESON.
