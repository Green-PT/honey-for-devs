// The quality test: 8 command outputs, each raw and as the hook leaves it, plus questions
// with computed answers. Deterministic. bench/hook/api.mjs runs it on real models.
//   node bench/hook/fixtures.mjs <out dir>       write raw/, hook/, questions.md, key.json
//   node bench/hook/fixtures.mjs <out dir> grade  score <out dir>/answers/<arm>-<model>.json
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { countTokens } from "gpt-tokenizer/encoding/o200k_base";
const { shrink } = createRequire(import.meta.url)("../../hooks/shrink.js");

const range = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const json = (rows) => "[\n" + rows.map((r) => JSON.stringify(r)).join(",\n") + "\n]\n";
const at = (s) => new Date(Date.UTC(2026, 10, 3, 9, 0, s)).toISOString().replace(".000", "");

const pods = range(80, (i) => ({ name: `api-${(i * 7919 % 4096).toString(16).padStart(3, "0")}`, node: `node-${i % 6}`, status: i === 23 ? "CrashLoopBackOff" : i === 61 ? "Pending" : "Running", restarts: i === 23 ? 17 : i % 3 }));
// The worst case for sampling: the outlier is a number, which crush() does not look for.
const requests = range(120, (i) => ({ id: `req-${1000 + i}`, path: ["/login", "/cart", "/search"][i % 3], status: 200, ms: i === 70 ? 8421 : 40 + (i * 37) % 90 }));
const lint = range(90, (i) => ({ file: `src/mod${i % 18}/file${i}.ts`, line: 10 + (i * 13) % 300, rule: ["no-unused-vars", "eqeqeq", "no-shadow"][i % 3], severity: [12, 47, 48, 80].includes(i) ? "error" : "warning" }));
const issues = range(50, (i) => ({ number: 400 + i, title: `${["Crash", "Slow", "Typo", "Docs"][i % 4]} in ${["parser", "export", "login", "sync", "search"][i % 5]} #${i}`, state: i % 9 === 4 ? "closed" : "open", author: `user${(i * 5) % 11}` }));
const retries = ["$ deploy --wait", "Uploading build 8812", ...range(46, (i) => `${at(60 + i * 5)} waiting for health check on web-3 (attempt pending)`), `${at(300)} health check failed: 502 from web-3`, "rolling back to build 8809", "rollback complete"];
const install = [...range(14, (i) => `added package-${i}@1.${i}.0`), ...range(30, () => "npm warn deprecated: this package is no longer supported"), "npm error code ERESOLVE", "npm error Found: react@18.3.1", "npm error peer react@\"^19.0.0\" from chart-kit@4.2.0"];
const slow = requests.reduce((a, b) => (b.ms > a.ms ? b : a));
// A real grep over this repo, pinned to a commit so the answers never move.
const REV = "51cda10";
const gitGrep = (word) => execFileSync("git", ["grep", "-n", word, REV, "--", "hooks", "bin"], { encoding: "utf8", cwd: import.meta.dirname + "/../.." }).replaceAll(REV + ":", "");
const parse = (out) => out.trim().split("\n").map((l) => l.match(/^([^:]+):(\d+):(.*)$/).slice(1));
const [grep, envGrep] = [gitGrep("path.join"), gitGrep("process.env")];
const [matches, envs] = [parse(grep), parse(envGrep)];
const inFile = (f) => matches.filter((m) => m[0] === f);
const envIn = (f) => envs.filter((m) => m[0] === f);
const count = (rows, f) => String(rows.filter(f).length);

// Each question: [class, question, answer]. V can be answered from what the hook leaves
// in context, D needs a row or value it took out. V come first, so one conversation
// measures both "skimmed it" and "needed the detail".
export const set = {
  pods: [json(pods), [["V", "Which pod is in CrashLoopBackOff? (name only)", pods[23].name], ["V", "How many pods are Running?", count(pods, (p) => p.status === "Running")], ["D", `On which node does pod ${pods[40].name} run?`, pods[40].node], ["D", `How many restarts does pod ${pods[41].name} have?`, String(pods[41].restarts)]]],
  requests: [json(requests), [["V", "How many requests are there in total?", "120"], ["V", "How many requests went to /cart?", count(requests, (r) => r.path === "/cart")], ["D", "What is the id of the slowest request?", slow.id], ["D", "What is the path of req-1052?", requests[52].path]]],
  lint: [json(lint), [["V", "How many findings have severity error?", "4"], ["V", "Which file has the first error?", lint[12].file], ["D", "On which line is the finding in src/mod15/file33.ts?", String(lint[33].line)], ["D", "Which rule does the finding in src/mod11/file65.ts break?", lint[65].rule]]],
  issues: [json(issues), [["V", "How many issues are closed?", count(issues, (x) => x.state === "closed")], ["V", "Who is the author of the last issue in the list?", issues[49].author], ["D", "What is the title of issue 427?", issues[27].title], ["D", "How many issues did user5 open? (count all their issues, any state)", count(issues, (x) => x.author === "user5")]]],
  deploy: [retries.join("\n") + "\n", [["V", "Which status code made the health check fail?", "502"], ["V", "To which build was it rolled back? (number only)", "8809"], ["V", "How many times was 'waiting for health check' logged?", "46"], ["D", "At what exact timestamp was the 10th 'waiting for health check' line logged?", at(60 + 9 * 5)]]],
  grep: [grep, [["V", "On which line of hooks/honey-state.js is the first match?", inFile("hooks/honey-state.js")[0][1]], ["V", "How many matches are in bin/eso.js?", String(inFile("bin/eso.js").length)], ["V", "Which file has the very last match in the output?", matches.at(-1)[0]], ["V", `Which file has a match on line ${inFile("hooks/statusline.js")[0][1]} that starts with: ${inFile("hooks/statusline.js")[0][2].trim().slice(0, 30)}`, "hooks/statusline.js"]]],
  env: [envGrep, [["V", "On which line of bin/usage.js is the first match?", envIn("bin/usage.js")[0][1]], ["V", "Which file has the very first match in the output?", envs[0][0]], ["V", "How many matches are in bin/eso.js?", String(envIn("bin/eso.js").length)], ["V", "On which line of bin/greenpt-proxy.js is the last match?", envIn("bin/greenpt-proxy.js").at(-1)[1]]]],
  install: [install.join("\n") + "\n", [["V", "Which package needs react ^19.0.0? (name@version)", "chart-kit@4.2.0"], ["V", "Which react version was found? (number only)", "18.3.1"], ["V", "How many deprecation warnings were there?", "30"], ["V", "Which version of package-9 was added? (number only)", "1.9.0"]]],
};

export const norm = (s) => String(s).toLowerCase().replace(/[\s"'`*]+/g, " ").trim().replace(/\.$/, "");
// Right when the reply, or one whole line of it (some models show their working, or add a
// remark), is the value. A sentence that contains the value is still a miss.
export const right = (got, want) => [got, ...String(got).split("\n")].some((s) => norm(s) === norm(want));

const out = process.argv[1] === import.meta.filename && path.resolve(process.argv[2]);
if (out && process.argv[3] === "grade") {
  const key = JSON.parse(fs.readFileSync(path.join(out, "key.json"), "utf8"));
  for (const f of fs.readdirSync(path.join(out, "answers")).sort()) {
    const got = JSON.parse(fs.readFileSync(path.join(out, "answers", f), "utf8"));
    const wrong = Object.keys(key).filter((k) => norm(got[k]) !== norm(key[k]));
    console.log(`${f.replace(".json", "")}: ${Object.keys(key).length - wrong.length}/${Object.keys(key).length}` + wrong.map((k) => `\n  ${k}: wanted ${key[k]}, got ${got[k]}`).join(""));
  }
} else if (out) {
  const key = {};
  let questions = "", before = 0, after = 0;
  for (const arm of ["raw", "hook", "answers"]) fs.mkdirSync(path.join(out, arm), { recursive: true });
  for (const [name, [text, qs]] of Object.entries(set)) {
    const view = shrink(text, "", path.join(out, "honey-ccr"));
    fs.writeFileSync(path.join(out, "raw", name + ".txt"), text);
    fs.writeFileSync(path.join(out, "hook", name + ".txt"), view);
    const [a, b] = [countTokens(text), countTokens(view)];
    before += a; after += b;
    console.log(`${name}: ${a} -> ${b} tokens (-${Math.round((1 - b / a) * 100)}%)`);
    questions += `\n${name}.txt\n` + qs.map(([, q, answer], i) => { key[`${name}${i + 1}`] = answer; return `- ${name}${i + 1}: ${q}`; }).join("\n") + "\n";
  }
  console.log(`total: ${before} -> ${after} tokens (-${Math.round((1 - after / before) * 100)}%)`);
  fs.writeFileSync(path.join(out, "key.json"), JSON.stringify(key));
  fs.writeFileSync(path.join(out, "questions.md"), questions);
}
