#!/usr/bin/env node
// Generate the Lumo Code skill package (.lumo/skills/) from the canonical
// skills/. Lumo Code reads SKILL.md from a plugin's skills folder, but its
// frontmatter parser is line-based: a multi-line YAML `description: >-` would
// be read as the literal string ">-". So each skill gets a single-line
// description here, and the body is copied verbatim from skills/<name>/SKILL.md
// (via build-openclaw-skills) so the ruleset never drifts.
//
// Run:  node scripts/build-lumo-skills.js
// tests/lumo.test.js fails if the committed copies are stale.

const fs = require('fs');
const path = require('path');
const { NAMES, sourceBody } = require('./build-openclaw-skills');

const ROOT = path.join(__dirname, '..');

// Short one-line descriptions: every skill description is sent in each request,
// so keep them small. No newlines, no double quotes.
const LUMO_DESCRIPTIONS = {
  'honey': 'Write less code and say less about it: YAGNI, stdlib-first, terse prose. Cuts token cost.',
  'honey-review': 'Review a diff for over-engineering and verbosity; terse delete-list with lines saved.',
  'honey-design': 'Same pixels, fewer tokens: dense CSS for user-facing UI; keeps the full design.',
  'honey-gain': 'Honey benchmark scoreboard vs baseline and rival skills; committed figures only.',
  'honey-debt': 'Harvest shortcut markers into a debt ledger; flags markers with no revisit trigger.',
  'honey-eco': 'Report session tokens, CO2e and water, plus CO2 saved vs a no-Honey baseline.',
  'honey-ccr': 'Compress-cache-retrieve huge repetitive array tool output; keeps a sample and a hash.',
  'honey-px': 'Read huge dense read-only text as PNG pages; big input cut. Not for files you edit.',
  'honey-compress': 'Rewrite context files (CLAUDE.md, AGENTS.md, notes) terse to cut per-session tokens.',
  'honey-hive': 'Delegate search- and review-heavy work to read-only subagents; compressed returns.',
  'honey-memory': 'Per-project persistent memory file (PROJECT.md) so agents stop re-discovering facts.',
  'honey-loop': 'Cost discipline for recurring /loop runs: cache pacing, no-change short-circuit.',
  'honey-superpowers': 'Inject Honey levers into dispatched subagent prompts (worker and reviewer).',
};

function render(name) {
  const desc = LUMO_DESCRIPTIONS[name];
  if (!desc) throw new Error(`no Lumo description for ${name}`);
  if (desc.includes('\n') || desc.includes('"')) {
    throw new Error(`description for ${name} must be one line and have no double quotes`);
  }
  const frontmatter = `---\nname: ${name}\ndescription: ${desc}\nlicense: MIT\n---\n`;
  return frontmatter + sourceBody(name);
}

function outPath(name) {
  return path.join(ROOT, '.lumo', 'skills', name, 'SKILL.md');
}

module.exports = { LUMO_DESCRIPTIONS, NAMES, render, outPath };

if (require.main === module) {
  for (const name of NAMES) {
    const p = outPath(name);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, render(name));
    console.log('wrote', path.relative(ROOT, p).replace(/\\/g, '/'));
  }
}
