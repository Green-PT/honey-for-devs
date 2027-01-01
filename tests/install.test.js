#!/usr/bin/env node
// Guards the install matrix in bin/install.js. OpenCode used to be a rule-file
// agent writing <project>/.opencode/AGENTS.md — a path OpenCode never reads on
// its own, so an install that skipped the opencode.json `instructions` step did
// nothing at all. It is a global CLI-style install now; keep it that way.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { CLI_AGENTS, RULE_AGENTS } = require('../bin/install');
const { NAMES } = require('../scripts/build-openclaw-skills');

const ROOT = path.join(__dirname, '..');

test('opencode installs globally, not as a per-repo rule file', () => {
  assert.ok(CLI_AGENTS.some((a) => a.id === 'opencode'), 'opencode missing from CLI_AGENTS');
  assert.ok(!RULE_AGENTS.some((a) => a.id === 'opencode'), 'opencode must not be a rule agent');
});

test('every agent id is unique across both lists', () => {
  const ids = [...CLI_AGENTS, ...RULE_AGENTS].map((a) => a.id);
  assert.equal(new Set(ids).size, ids.length, 'duplicate id — the wizard would list it twice');
});

test('every skill the opencode install copies exists', () => {
  for (const name of NAMES)
    assert.ok(fs.existsSync(path.join(ROOT, 'skills', name, 'SKILL.md')), `missing skills/${name}`);
});

test('every rule file an agent copies exists', () => {
  for (const a of RULE_AGENTS)
    assert.ok(fs.existsSync(path.join(ROOT, a.src)), `missing ${a.src} for ${a.id}`);
});

// ---- output compressor: run the real installer against throwaway homes -------
const os = require('os');
const { spawnSync } = require('child_process');
const { pathToFileURL } = require('url');

const rows = JSON.stringify(Array.from({ length: 60 }, (_, i) => ({ id: i, status: 'ok', msg: 'request handled normally by the worker, nothing else to report' })));

function sandbox() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'honey-install-'));
  const env = { ...process.env, HOME: home, USERPROFILE: home, CODEX_HOME: path.join(home, '.codex'),
    XDG_CONFIG_HOME: path.join(home, '.config'), CLAUDE_CONFIG_DIR: path.join(home, '.claude'), HONEY_CCR_DIR: path.join(home, 'ccr') };
  // --hooks for installs: the full codex install calls the real `codex` and GitHub.
  const run = (...args) => spawnSync(process.execPath, [path.join(ROOT, 'bin', 'install.js'), ...args], { env, encoding: 'utf8' });
  return { home, env, run, hooksFile: path.join(home, '.codex', 'hooks.json') };
}
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

test('rovo: detect the CLI home and install only the portable core skill', () => {
  const { home, run } = sandbox();
  const dir = path.join(home, '.rovo', 'skills', 'honey');
  const skill = path.join(dir, 'SKILL.md');
  fs.mkdirSync(path.join(home, '.rovo'));
  assert.match(run('--list').stdout, /\[x\] rovo\s+Rovo CLI/);
  assert.match(run('--only', 'rovo', '--dry-run').stdout, /\[dry-run\] copy/);
  assert.ok(!fs.existsSync(skill));
  assert.equal(run('--only', 'rovo').status, 0);
  assert.equal(fs.readFileSync(skill, 'utf8'), fs.readFileSync(path.join(ROOT, '.openclaw', 'skills', 'honey', 'SKILL.md'), 'utf8'));
  assert.deepEqual(fs.readdirSync(home), ['.rovo']);
  assert.deepEqual(fs.readdirSync(path.dirname(dir)), ['honey']);
  assert.match(run('--only', 'rovo', '--uninstall', '--dry-run').stdout, /\[dry-run\] remove/);
  assert.ok(fs.existsSync(skill));
  fs.writeFileSync(path.join(dir, 'notes.md'), 'keep');
  assert.equal(run('--uninstall', '--only', 'rovo').status, 0);
  assert.deepEqual(fs.readdirSync(dir), ['notes.md']);
});

test('rovo: an older or edited copy is updated and saved as a backup, a skill of their own comes back', () => {
  const { home, run } = sandbox();
  const skill = path.join(home, '.rovo', 'skills', 'honey', 'SKILL.md');
  assert.equal(run('--only', 'rovo').status, 0);
  const current = fs.readFileSync(skill, 'utf8');
  fs.appendFileSync(skill, '\nLocal edits.');
  run('--only', 'rovo');
  assert.equal(fs.readFileSync(skill, 'utf8'), current);
  assert.equal(fs.readFileSync(skill + '.honey-backup', 'utf8'), current + '\nLocal edits.');

  const own = '---\nname: honey\n---\nAll about beekeeping.\n';
  fs.writeFileSync(skill, own);
  run('--only', 'rovo');
  assert.equal(fs.readFileSync(skill, 'utf8'), current);
  run('--uninstall', '--only', 'rovo');
  assert.equal(fs.readFileSync(skill, 'utf8'), own);
  assert.match(run('--uninstall', '--only', 'rovo').stdout, /kept/);
  assert.equal(fs.readFileSync(skill, 'utf8'), own);
});

test('rovo: skip an occupied skills path on install and uninstall', () => {
  const { home, run } = sandbox();
  const skills = path.join(home, '.rovo', 'skills');
  fs.mkdirSync(path.dirname(skills));
  fs.writeFileSync(skills, 'keep');
  for (const args of [[], ['--uninstall']]) {
    const result = run('--only', 'rovo', ...args);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /kept/);
  }
  assert.equal(fs.readFileSync(skills, 'utf8'), 'keep');
});

test('rovo: never follow a linked skill directory', { skip: process.platform === 'win32' }, () => {
  const { home, run } = sandbox();
  const shared = path.join(home, '.agents', 'skills', 'honey');
  fs.mkdirSync(shared, { recursive: true });
  fs.mkdirSync(path.join(home, '.rovo', 'skills'), { recursive: true });
  fs.symlinkSync(shared, path.join(home, '.rovo', 'skills', 'honey'));
  assert.match(run('--only', 'rovo').stdout, /kept/);
  assert.deepEqual(fs.readdirSync(shared), []);
});

test('codex: the hook is added beside the user\'s own, once, and replaces the output', { skip: process.platform === 'win32' }, () => {
  const { env, run, hooksFile } = sandbox();
  const own = { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo mine' }] };
  fs.mkdirSync(path.dirname(hooksFile), { recursive: true });
  fs.writeFileSync(hooksFile, JSON.stringify({ description: 'mine', hooks: { Stop: [own], PostToolUse: [own] } }));

  assert.equal(run('--hooks', '--only', 'codex').status, 0);
  const first = fs.readFileSync(hooksFile, 'utf8');
  const installed = read(hooksFile);
  assert.deepEqual([installed.description, installed.hooks.Stop, installed.hooks.PostToolUse[0]], ['mine', [own], own]);
  assert.equal(installed.hooks.PostToolUse.length, 2);
  run('--hooks', '--only', 'codex');
  assert.equal(fs.readFileSync(hooksFile, 'utf8'), first, 'a rewrite would cost the user their approval');

  const fire = (command = installed.hooks.PostToolUse[1].hooks[0].command, id = 'call_1') => spawnSync('/bin/sh', ['-c', command], {
    env, encoding: 'utf8', input: JSON.stringify({ tool_name: 'Bash', tool_use_id: id, cwd: env.HOME, tool_input: { command: 'x' }, tool_response: rows }) });
  const reply = JSON.parse(fire().stdout);
  assert.equal(reply.continue, false);
  assert.match(reply.reason, /15 of 60 rows shown/);
  assert.equal(fire(undefined, 'exec-1').stdout, '', 'Codex ignores a replacement in code mode');
  assert.equal(fire('"/gone/node" x 2>/dev/null || true').status, 0);

  const rules = path.join(env.CODEX_HOME, 'AGENTS.md');
  fs.writeFileSync(rules, '<!-- honey:mode=off -->\nHoney (I Shrunk the AI) is off.');
  assert.equal(fire().stdout, '', 'off in the Mac app turns it off here too');
});

test('codex: an unreadable hooks.json is left alone and reported', () => {
  const { run, hooksFile } = sandbox();
  fs.mkdirSync(path.dirname(hooksFile), { recursive: true });
  fs.writeFileSync(hooksFile, '{ not json');
  assert.equal(run('--hooks', '--only', 'codex').status, 1);
  assert.equal(fs.readFileSync(hooksFile, 'utf8'), '{ not json');
});

test('codex: uninstall removes only Honey\'s hook', () => {
  const { env, run, hooksFile } = sandbox();
  env.PATH = path.join(env.HOME, 'no-codex-here'); // never touch a real codex plugin
  run('--hooks', '--only', 'codex');
  run('--uninstall', '--only', 'codex');
  assert.ok(!fs.existsSync(hooksFile), 'a file that only held our hook goes away');
  assert.ok(!fs.existsSync(path.join(env.CODEX_HOME, 'honey')));

  const own = { hooks: { PostToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo mine' }] }] } };
  fs.writeFileSync(hooksFile, JSON.stringify(own));
  run('--hooks', '--only', 'codex');
  run('--uninstall', '--only', 'codex');
  assert.deepEqual(read(hooksFile), own);
});

test('opencode: the installed plugin compresses bash output, and only that', async () => {
  const { env, run } = sandbox();
  const dir = path.join(env.XDG_CONFIG_HOME, 'opencode');
  assert.equal(run('--only', 'opencode').status, 0);
  const file = path.join(dir, 'plugins', 'honey.js');
  // .mjs copy: plain node only guesses ESM for a bare .js, OpenCode's runtime doesn't care.
  fs.copyFileSync(file, path.join(dir, 'plugins', 'honey.mjs'));
  const { default: plugin } = await import(pathToFileURL(path.join(dir, 'plugins', 'honey.mjs')));
  const after = (await plugin.server({ directory: env.HOME }))['tool.execute.after'];
  const fire = async (tool, command) => {
    const output = { output: rows };
    await after({ tool, args: { command } }, output);
    return output.output;
  };
  const view = await fire('bash', 'x');
  assert.match(view, /15 of 60 rows shown/);
  const saved = view.match(/one per line: (\S+) /)[1];
  assert.deepEqual(JSON.parse(fs.readFileSync(saved, 'utf8')), JSON.parse(rows));
  assert.equal(await fire('bash', 'cat ' + saved), rows);
  assert.equal(await fire('read', 'x'), rows);
  const cut = { output: rows, metadata: { truncated: true } };
  await after({ tool: 'bash', args: { command: 'x' } }, cut);
  assert.equal(cut.output, rows, 'output OpenCode already cut is left alone');

  // OpenCode 2: another tool name, one event, and the output in content parts.
  let hook;
  await plugin.setup({ location: { directory: env.HOME }, tool: { hook: async (name, fn) => { if (name === 'execute.after') hook = fn; } } });
  const notice = { type: 'text', text: 'Command exited with code 1.' };
  const fire2 = async (event, content = [{ type: 'text', text: rows }, notice]) => {
    const e = { tool: 'shell', status: 'completed', codemode: false, sessionID: 's', input: { command: 'x' }, result: { content, metadata: { truncated: false } }, ...event };
    await hook(e);
    return e.result?.content;
  };
  const [short, kept] = await fire2();
  assert.match(short.text, /15 of 60 rows shown/);
  assert.deepEqual(kept, notice);
  for (const event of [{ tool: 'read' }, { codemode: true }, { input: { command: 'cat ' + saved } }, { result: { content: [{ type: 'text', text: rows }], metadata: { truncated: true } } }])
    assert.equal((await fire2(event))[0].text, rows);
  assert.deepEqual(await fire2({}, []), [], 'nothing to shorten');
  assert.equal(await fire2({ status: 'error', result: undefined, error: { message: 'no' } }), undefined);
  run('--uninstall', '--only', 'opencode');
  assert.ok(!fs.existsSync(file) && !fs.existsSync(path.join(dir, 'honey')));
});

test('opencode: a version that cannot load the plugin keeps what it has', { skip: process.platform === 'win32' }, () => {
  for (const [version, installed] of [['1.2.27', false], ['1.18.29', true], ['2.7.0', true]]) {
    const { home, env, run } = sandbox();
    fs.mkdirSync(path.join(home, 'bin'));
    fs.writeFileSync(path.join(home, 'bin', 'opencode'), `#!/bin/sh\necho ${version}\n`, { mode: 0o755 });
    env.PATH = path.join(home, 'bin');
    assert.equal(run('--hooks', '--only', 'opencode').status, 0);
    assert.equal(fs.existsSync(path.join(env.XDG_CONFIG_HOME, 'opencode', 'plugins', 'honey.js')), installed, version);
  }
});

// A full claude install with a stand-in `claude` on PATH, so no real agent runs.
function claudeSandbox(settings) {
  const box = sandbox();
  const bin = path.join(box.home, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'claude'), '#!/bin/sh\n', { mode: 0o755 });
  box.env.PATH = bin;
  const file = path.join(box.env.CLAUDE_CONFIG_DIR, 'settings.json');
  fs.mkdirSync(box.env.CLAUDE_CONFIG_DIR);
  fs.writeFileSync(file, settings);
  return { ...box, file };
}

test('claude: the statusLine is added to settings.json that is empty or starts with a BOM', { skip: process.platform === 'win32' }, () => {
  for (const [settings, kept] of [['', []], ['\uFEFF{"env":{"A":"1"}}', ['env']]]) {
    const { run, file } = claudeSandbox(settings);
    assert.equal(run('--only', 'claude').status, 0);
    assert.deepEqual(Object.keys(read(file)), [...kept, 'statusLine']);
  }
});

test('claude: an unparseable settings.json is left alone and reported', { skip: process.platform === 'win32' }, () => {
  for (const settings of ['{\n  // mine\n  "env": {"A": "1"}\n}\n', '{"env":{"A":"1"},}']) {
    const { run, file } = claudeSandbox(settings);
    const out = run('--only', 'claude');
    assert.equal(out.status, 1);
    assert.match(out.stdout, /is not valid JSON, left alone/);
    assert.equal(fs.readFileSync(file, 'utf8'), settings);
  }
});

test('claude: uninstall takes the statusLine out of a settings.json with a BOM, and reports an unparseable one', { skip: process.platform === 'win32' }, () => {
  const { env, run, file } = claudeSandbox('{"env":{"A":"1"}}');
  run('--only', 'claude');
  fs.writeFileSync(file, '\uFEFF' + fs.readFileSync(file, 'utf8'));
  run('--uninstall', '--only', 'claude');
  assert.deepEqual(read(file), { env: { A: '1' } });

  const broken = '// mine\n{}';
  fs.writeFileSync(file, broken);
  const out = run('--uninstall', '--only', 'claude');
  assert.equal(out.status, 0);
  assert.match(out.stdout, /is not valid JSON, left alone/);
  assert.equal(fs.readFileSync(file, 'utf8'), broken);
  assert.ok(!fs.existsSync(path.join(env.CLAUDE_CONFIG_DIR, 'honey')));
});

test('your own rules files are backed up on install and come back on uninstall', () => {
  const { env, run } = sandbox();
  const dir = path.join(env.XDG_CONFIG_HOME, 'opencode');
  const file = path.join(dir, 'AGENTS.md');
  const backup = file + '.honey-backup';
  const own = '# My rules\nUse tabs.\n\n# Honey (I Shrunk the AI)\npasted in by hand\n';
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, own);
  assert.match(run('--only', 'opencode', '--dry-run').stdout, /would be saved as/);
  assert.equal(fs.readFileSync(file, 'utf8'), own);

  run('--only', 'opencode');
  assert.equal(fs.readFileSync(backup, 'utf8'), own);
  assert.ok(fs.readFileSync(file, 'utf8').startsWith('<!-- AUTO-GENERATED'));
  run('--only', 'opencode'); // Honey's own copy needs no backup
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.includes('backup')), ['AGENTS.md.honey-backup']);
  run('--uninstall', '--only', 'opencode');
  assert.equal(fs.readFileSync(file, 'utf8'), own);
  assert.ok(!fs.existsSync(backup));
  run('--uninstall', '--only', 'opencode');
  assert.equal(fs.readFileSync(file, 'utf8'), own, 'never deletes a file that is not Honey\'s');
});

test('a linked rules file is set aside as a link, and its target is not written to', { skip: process.platform === 'win32' }, () => {
  const { home, env, run } = sandbox();
  const dir = path.join(env.XDG_CONFIG_HOME, 'opencode');
  const target = path.join(home, 'dotfiles.md');
  const file = path.join(dir, 'AGENTS.md');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(target, 'mine');
  fs.symlinkSync(target, file);
  run('--only', 'opencode');
  assert.equal(fs.readFileSync(target, 'utf8'), 'mine');
  assert.ok(fs.readFileSync(file, 'utf8').includes('Honey'));
  run('--uninstall', '--only', 'opencode');
  assert.equal(fs.readlinkSync(file), target);
});

test('rules added to Honey\'s file are saved, on install and on uninstall', () => {
  const { env, run } = sandbox();
  const dir = path.join(env.XDG_CONFIG_HOME, 'opencode');
  const file = path.join(dir, 'AGENTS.md');
  const saved = () => fs.readdirSync(dir).filter((f) => f.includes('backup')).map((f) => fs.readFileSync(path.join(dir, f), 'utf8'));
  for (const args of [[], ['--uninstall']]) {
    run('--only', 'opencode');
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('## Intensity', '- never touch prod\n\n## Intensity'));
    run('--only', 'opencode', ...args);
  }
  assert.ok(!fs.existsSync(file), 'Honey is off after uninstall');
  assert.equal(saved().filter((s) => s.includes('never touch prod')).length, 2);

  // A rule line further down is not the end of the frontmatter.
  fs.writeFileSync(file, '---\ntitle: x\n---\nmine\n\n---\n\n' + fs.readFileSync(path.join(ROOT, 'AGENTS.md'), 'utf8'));
  run('--uninstall', '--only', 'opencode');
  assert.match(fs.readFileSync(file, 'utf8'), /^mine$/m);
});

test('the npm package holds every file the installer copies', () => {
  const { files } = read(path.join(ROOT, 'package.json'));
  const { NAMES: HERMES } = require('../scripts/build-hermes-skills');
  for (const src of [...RULE_AGENTS.map((a) => a.src), ...HERMES.map((n) => `.hermes/skills/${n}/SKILL.md`)])
    assert.ok(files.some((f) => src === f || src.startsWith(f + '/')), src);
});

test('Honey\'s own rules files are recognised, so installing again makes no backup', () => {
  const { home, env } = sandbox();
  const repo = path.join(home, 'repo');
  fs.mkdirSync(repo);
  const run = () => spawnSync(process.execPath, [path.join(ROOT, 'bin', 'install.js'), '--with-init', ...RULE_AGENTS.flatMap((a) => ['--only', a.id])], { env, cwd: repo, encoding: 'utf8' });
  run();
  for (const a of RULE_AGENTS) { // a checkout on Windows
    const f = path.join(repo, a.dest);
    fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/\r?\n/g, '\r\n'));
  }
  fs.writeFileSync(path.join(repo, 'AGENTS.md'), '<!-- honey:mode=off -->\nHoney (I Shrunk the AI) is off.\n'); // the Mac app
  assert.doesNotMatch(run().stdout, /saved as/);
});

test('install.sh runs without a terminal, as in a Docker build', { skip: process.platform === 'win32' }, () => {
  const { home, env } = sandbox();
  const bin = path.join(home, 'bin');
  fs.mkdirSync(bin);
  // A stand-in for `git clone`, whose last argument is the target folder.
  fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh
for d; do :; done
mkdir -p "$d/bin" && echo 'console.log("ran", ...process.argv.slice(2))' > "$d/bin/install.js"
`, { mode: 0o755 });
  // detached: a session of its own, so /dev/tty exists but can't be opened.
  const r = spawnSync('bash', ['-s', '--', '--only', 'rovo'], { detached: true, encoding: 'utf8',
    env: { ...env, PATH: bin + path.delimiter + env.PATH }, input: fs.readFileSync(path.join(ROOT, 'install.sh')) });
  assert.equal(r.stdout, 'ran --only rovo\n', r.stderr);
  assert.equal(r.status, 0);
});
