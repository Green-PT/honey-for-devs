# Honey on Lumo Code

[Lumo Code](https://github.com/ProtonLumo/lumo-code) is Proton's privacy-first terminal
coding agent. Needs Lumo Code 0.6.9 or newer, and Node.js on your `PATH`.

## Install

```sh
curl -fsSL https://raw.githubusercontent.com/Green-PT/honey-for-devs/main/install.sh | bash -s -- --only lumo
```

Or run `node bin/install.js --only lumo` in a checkout. It copies the plugin to
`~/.lumo/honey` (or `$LUMO_HOME/honey`) and adds it with `lumo plugin add`. Run it again to
update. `lumo plugin add github:…` doesn't work: it needs a `plugin.json` in the repo root,
and Grok Build and Copilot CLI would load that one instead of their own.

Then run `/honey` once in a session to turn it on for that project.

| Command | What it does |
|---------|--------------|
| `/honey` | on, at `full` |
| `/honey lite`, `full` or `ultra` | on, at that intensity |
| `/honey off` | off for this project |
| `/honey default <mode>` | the mode for every project without its own |

While it is on, the status line shows `🍯 honey:<mode>`.

For always-on Honey in one project without the plugin, copy `AGENTS.md` into its root. Lumo
Code reads it as project instructions.

## What you get

- **The skills**: `honey` and its 12 companions, loaded on demand.
- **A session hook** that gives the agent the short Honey directive and a map of the repo's
  folders and shared helpers, so it reuses before it writes.
- **`/honey`** saves the mode, then sends it to the running session, which takes one short
  turn. On Windows, where `lumo ui` isn't available yet, it applies from the next session.

The mode is stored next to the plugin, apart from Claude Code's.

## What differs from Claude Code

- Lumo's subagents don't run session hooks. The `honey-superpowers` skill has the directive to
  paste into a subagent's prompt.
- Honey's Bash output compressor doesn't run here: Lumo's `post_tool` hooks can't replace
  output, and Lumo already shortens long command output itself.

## Uninstall

```sh
node bin/install.js --uninstall --only lumo
```
