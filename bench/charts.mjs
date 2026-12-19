// Draws the figures of docs/compression-benchmark.md from the published tables, so a
// figure cannot disagree with its table:  node bench/charts.mjs
// Colors: the banner's surface and inks; the two series hues pass the dataviz validator on
// that surface (all pairs, color-blind included) and differ in shape as well.
import fs from "node:fs";

const at = (p) => new URL(p, import.meta.url);
const read = (p) => fs.readFileSync(at(p), "utf8");
const cells = (line) => line.split("|").slice(1, -1).map((c) => c.trim());
const num = (s) => Number(s.replace("−", "-").replace(/[%+,]/g, ""));
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

const [W, INK, DIM, RULE, GREEN, VIOLET, GRAY] = [960, "#f0f3ee", "#aab0a6", "#2c3a30", "#2eb463", "#9887ef", "#5b7565"];
const frame = (h, title, sub, desc, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${h}" viewBox="0 0 ${W} ${h}" role="img" aria-labelledby="t d">
<title id="t">${esc(title)}</title>
<desc id="d">${esc(desc)}</desc>
<style>
text{font-family:Inter,-apple-system,'Segoe UI',Helvetica,Arial,sans-serif;fill:${INK};font-size:14px}
.h{font-size:22px;font-weight:650;letter-spacing:-.01em}
.s,.s text{fill:${DIM}}
.n{font-variant-numeric:tabular-nums}
.g{font-size:12px;font-weight:600;letter-spacing:.06em;fill:${DIM}}
</style>
<rect width="${W}" height="${h}" rx="16" fill="#16241c"/>
<text class="h" x="40" y="54">${esc(title)}</text>
<text class="s" x="40" y="80">${esc(sub)}</text>
${body}
</svg>
`;

// ---- 1. what a session's reading cost is made of ---------------------------------------
function session() {
  const table = read("session/RESULTS.md").split("## Claude Code")[1].split("\n\n")[2];
  const share = Object.fromEntries(table.split("\n").slice(2).map(cells).map((c) => [c[0], num(c[1])]));
  const take = (...names) => names.reduce((a, n) => { const v = share[n]; delete share[n]; return a + v; }, 0);
  const HOOK = "Command output";
  const rows = [
    ["System prompt and tool definitions", take("System prompt and tools, where the session does not record them", "Tool definitions", "System prompt")],
    ["Images and tokenizer spread, not in the transcript", take("Not in the transcript (images, tokenizer)")],
    ...Object.entries(share).filter(([, v]) => v >= 2.5),
  ].sort((a, b) => b[1] - a[1]);
  for (const [name] of rows) delete share[name];
  const you = take("Your messages");
  rows.push(["Everything else", Object.values(share).reduce((a, v) => a + v, 0)], ["What you typed", you]);
  const [x0, px, top, step] = [400, 22, 150, 34];
  const bar = (v, y, fill) => { const w = Math.max(v * px, 5); return `<path d="M${x0} ${y}h${w - 4}a4 4 0 0 1 4 4v10a4 4 0 0 1-4 4h${-(w - 4)}z" fill="${fill}"/>`; };
  const body = `<rect x="40" y="101" width="12" height="12" rx="2" fill="${GREEN}"/><text class="s" x="60" y="112">What a hook on command output can shrink</text>
<rect x="372" y="101" width="12" height="12" rx="2" fill="${GRAY}"/><text class="s" x="392" y="112">Everything else the model reads</text>
<line x1="${x0}" y1="${top - 12}" x2="${x0}" y2="${top + rows.length * step - 10}" stroke="${RULE}"/>
${rows.map(([name, v], i) => { const y = top + i * step; return `<text x="${x0 - 14}" y="${y + 14}" text-anchor="end">${esc(name)}</text>${bar(v, y, name === HOOK ? GREEN : GRAY)}<text class="n" x="${x0 + Math.max(v * px, 5) + 10}" y="${y + 14}">${v.toFixed(1)}%</text>`; }).join("\n")}
<text class="s" x="40" y="${top + rows.length * step + 22}">Honey removes 1.3% of the green bar, nearly all of it without dropping a line. List prices, one developer's machine.</text>`;
  const sub = "Share of the cost of everything read · 1,754 Claude Code sessions, 209,238 requests, 74.6 billion prompt tokens";
  return frame(top + rows.length * step + 50, "What the model reads in a coding session", sub,
    rows.map(([n, v]) => `${n} ${v.toFixed(1)}%`).join(", ") + ".", body);
}

// ---- 2. cost with compression on, per model ----------------------------------------------
function models() {
  const groups = read("hook/RESULTS.md").split("\n### ").slice(1).map((s) => [s.split("\n")[0], s.split("\n").filter((l) => l.startsWith("| `")).map(cells)]).filter(([name, rows]) => rows.length && /repeats/.test(name));
  const [x0, x1, lo, hi, top, step] = [300, 720, -50, 30, 168, 24];
  const x = (v) => x0 + ((v - lo) / (hi - lo)) * (x1 - x0);
  let y = top, out = "", n = 0;
  for (const [name, rows] of groups) {
    out += `<text class="g" x="40" y="${y + 16}">${esc(name.replace(/`/g, "").toUpperCase())}</text>\n`;
    y += 30;
    for (const c of rows) {
      const [skim, all] = [num(c[5]), num(c[6])], m = y + 8;
      out += `<text x="40" y="${m + 5}">${esc(c[0].replace(/`/g, ""))}</text><line x1="${x(skim)}" y1="${m}" x2="${x(all)}" y2="${m}" stroke="${GRAY}" stroke-width="2"/>` +
        `<circle cx="${x(skim)}" cy="${m}" r="5" fill="${GREEN}" stroke="#16241c" stroke-width="2"/><path d="M${x(all)} ${m - 6.5}l6.5 6.5l-6.5 6.5l-6.5-6.5z" fill="${VIOLET}" stroke="#16241c" stroke-width="2"/>` +
        `<text class="n s" x="${W - 40}" y="${m + 5}" text-anchor="end">${c[2].split("/")[0]} → ${c[3].replace("/", " of ")}</text>\n`;
      y += step; n++;
    }
    y += 6;
  }
  const ticks = [-40, -20, 0, 20].map((v) => `<line x1="${x(v)}" y1="${top - 6}" x2="${x(v)}" y2="${y}" stroke="${v ? RULE : "#5b6b60"}"/><text class="n s" x="${x(v)}" y="${top - 14}" text-anchor="middle">${v ? (v > 0 ? "+" : "−") + Math.abs(v) + "%" : "no compression"}</text>`).join("\n");
  const body = `<circle cx="46" cy="107" r="5" fill="${GREEN}"/><text class="s" x="60" y="112">Skimmed: questions the shortened output answers</text>
<path d="M418 100.5l6.5 6.5l-6.5 6.5l-6.5-6.5z" fill="${VIOLET}"/><text class="s" x="432" y="112">Detail needed: all questions, a quarter of them need a look-up</text>
<text class="s" x="${W - 40}" y="${top - 14}" text-anchor="end">Right, raw → compressed</text>
${ticks}
${out}<text class="s" x="40" y="${y + 24}">Left of the line is cheaper. Same conversation with and without compression, list prices, 7 command outputs, 28 questions.</text>`;
  return frame(y + 50, "Cost of a conversation with compression on", `Change against no compression, ${n} models`,
    groups.flatMap(([, rows]) => rows.map((c) => `${c[0].replace(/`/g, "")}: skimmed ${c[5]}, detail needed ${c[6]}, right ${c[2]} raw and ${c[3]} compressed`)).join("; ") + ".", body);
}

for (const [file, svg] of [["compression-session.svg", session()], ["compression-models.svg", models()]]) {
  fs.writeFileSync(at(`../assets/${file}`), svg);
  console.log("wrote assets/" + file);
}
