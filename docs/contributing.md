# Contributing

## How it stays in sync

The skill is authored **once** in [`skills/honey/SKILL.md`](../skills/honey/SKILL.md).
Every per-platform rule file (and `AGENTS.md`) is generated from it:

```bash
node scripts/build-rules.js          # regenerate all rule files
node scripts/build-rules.js --check  # CI: fail if any copy drifted
```

The OpenClaw (`.openclaw/skills/`) and Hermes (`.hermes/skills/`) skill packages
are generated the same way from `skills/`; rerun
`node scripts/build-openclaw-skills.js` / `node scripts/build-hermes-skills.js`
after changing a skill. `tests/openclaw-skills.test.js` and
`tests/hermes-skills.test.js` fail if a committed copy is stale.

## README figures

The two drawn figures are Elyx designs in [`design/`](../design): `readme/hero.elyx` and `readme/compress.elyx`, on the
tokens in `tokens.elyx`. The two charts are drawn from the result tables by
`bench/charts.mjs`, so a figure cannot disagree with its table. One command renders all
four into `assets/` (needs the Elyx CLI, `npm install --global @elyx-design/cli`):

```bash
npm run figures
```

A number in a figure is a measured result: change it in the benchmark first.
