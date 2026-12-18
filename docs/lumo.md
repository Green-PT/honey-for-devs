# Honey on Lumo Code

[Lumo Code](https://github.com/ProtonLumo/lumo-code) is Proton's privacy-first
terminal coding agent. It reads `AGENTS.md`, `SKILL.md` skills, hooks and
plugins, so Honey runs on it through a small Lumo plugin in this fork.

## Install

```sh
lumo plugin add github:veroes21/honey
```

Then run `/honey` once to turn it on (`/honey lite|full|ultra` sets intensity,
`/honey off` stops, `/honey default <mode>` sets the default for every repo).
The state persists in `~/.lumo` (or `$LUMO_HOME`). A `🍯 honey:<mode>` badge
shows in the status line while it is active.

Or use the one-line installer from this fork:

```sh
node bin/install.js --only lumo
```

For always-on Honey in one project without the plugin, copy `AGENTS.md` into
the project root. Lumo Code reads it as project instructions (up to 32 KB;
Honey's is about 13 KB).

## What the plugin adds

| Part | File | What it does |
|------|------|--------------|
| Plugin manifest | `plugin.json` | Enables the skills, hook, status badge and `/honey` command |
| Skills | `.lumo/skills/*/SKILL.md` | The core `honey` skill plus the 12 satellites |
| Session hook | `hooks/lumo-session.js` | On `session_start`, injects the Honey directive and a short repo map as `additional_context` |
| Status badge | `hooks/lumo-status.js` | Prints `🍯 honey:<mode>` while active |
| `/honey` command | `hooks/lumo-command.js` | Sets the mode and tells the running agent about the change |

## What was adapted for Lumo Code

Honey's canonical files already work with Lumo Code in part. The fork adds the
missing pieces without changing the canonical skills:

- **Skill descriptions.** Lumo Code's frontmatter parser is line-based, so a
  multi-line YAML `description: >-` would be read as the literal string `>-`.
  `scripts/build-lumo-skills.js` generates `.lumo/skills/` with single-line
  descriptions and the same body as `skills/`.
- **Hook format.** Lumo Code reads Claude Code's `SessionStart` layout, but it
  expects `{"additional_context": "..."}` (or plain text) on stdout, not Claude
  Code's `hookSpecificOutput`. `hooks/lumo-session.js` speaks Lumo's format and
  reads state from `$LUMO_HOME`.
- **State location.** Mode state lives in `$LUMO_HOME/honey-active` and
  `$LUMO_HOME/honey-projects/`, not `~/.claude`.
- **Toggle.** `/honey` is a Lumo plugin UI command, so it runs without the model
  and sends the new directive to the running session with `lumo ui send`.
- **No `SubagentStart` hook.** Lumo Code has no such hook event. The
  `honey-superpowers` skill still gives the directive to paste into subagent
  prompts.
- **No Bash output rewrite hook.** Lumo Code's `post_tool` hook cannot replace
  tool output, and Lumo already compresses long command output itself (see its
  "Saving tokens" help page). The `eson crush` / `eson retrieve` tools still
  work when the agent runs them.

## Requirements

- Node.js on your `PATH` (the hooks are small Node scripts).
- Lumo Code 0.6.9 or newer.

## Uninstall

```sh
lumo plugin remove honey
rm -f ~/.lumo/honey-active
rm -rf ~/.lumo/honey-projects
```
