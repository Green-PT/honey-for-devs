"use strict";
// Local proxy that lets Claude Code (Anthropic Messages API) and Codex (OpenAI
// Responses API) run on GreenPT, which serves only OpenAI Chat Completions.
// Every request is translated to a streaming chat completion; the stream is
// re-encoded in the client's dialect. Binds to 127.0.0.1 and requires a
// per-launch token, so other local processes can't spend the user's key.
//
// shortcut: model reasoning (`reasoning_content`) is dropped, and images inside
// tool results are not forwarded; add thinking blocks if users ask to see it.

const http = require("http");
const crypto = require("crypto");
const { recordImpact } = require("../hooks/eco.js");

const DEFAULT_BASE = process.env.GREENPT_BASE_URL || "https://api.greenpt.ai/v1";
const uid = (p) => p + crypto.randomUUID().replace(/-/g, "");
const TEXT = new Set(["text", "input_text", "output_text"]);
const text = (c) =>
  typeof c === "string" ? c : (c || []).filter((b) => TEXT.has(b.type)).map((b) => b.text).join("");

// ---- request translation ----------------------------------------------------

// The levels GreenPT's models take (measured 2026-12: DeepSeek V4.1 and GLM 5.3 think longer up to max).
const EFFORT = { none: "none", minimal: "minimal", low: "low", medium: "medium", high: "high", xhigh: "xhigh", max: "max", ultra: "max" };

function fromAnthropic(b) {
  const messages = [];
  if (b.system) messages.push({ role: "system", content: text(b.system) });
  for (const m of b.messages || []) {
    if (typeof m.content === "string") {
      messages.push({ role: m.role, content: m.content });
      continue;
    }
    const parts = [];
    const calls = [];
    for (const c of m.content) {
      if (c.type === "text") parts.push({ type: "text", text: c.text });
      else if (c.type === "image") {
        const s = c.source || {};
        const url = s.type === "base64" ? `data:${s.media_type};base64,${s.data}` : s.url;
        if (url) parts.push({ type: "image_url", image_url: { url } });
      } else if (c.type === "tool_use")
        calls.push({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.input ?? {}) } });
      else if (c.type === "tool_result")
        messages.push({ role: "tool", tool_call_id: c.tool_use_id, content: (c.is_error ? "Error: " : "") + text(c.content) });
    }
    if (m.role === "assistant") {
      if (parts.length || calls.length)
        messages.push({ role: "assistant", content: text(parts) || null, ...(calls.length && { tool_calls: calls }) });
    } else if (parts.length) {
      messages.push({ role: "user", content: parts.every((p) => p.type === "text") ? text(parts) : parts });
    }
  }
  const tc = b.tool_choice;
  return {
    messages,
    tools: (b.tools || []).filter((t) => t.input_schema).map((t) => ({
      type: "function",
      function: { name: t.name, description: t.description, parameters: t.input_schema },
    })),
    tool_choice: tc && ({ auto: "auto", any: "required", none: "none" }[tc.type] || { type: "function", function: { name: tc.name } }),
    reasoning_effort: b.thinking?.type === "disabled" ? "none" : EFFORT[b.output_config?.effort],
    max_tokens: b.max_tokens,
    temperature: b.temperature,
    top_p: b.top_p,
    stop: b.stop_sequences,
  };
}

function fromResponses(b) {
  const messages = [];
  const custom = new Set();
  if (b.instructions) messages.push({ role: "system", content: b.instructions });
  const input = typeof b.input === "string" ? [{ role: "user", content: b.input }] : b.input || [];
  for (const it of input) {
    const type = it.type || "message";
    if (type === "message") {
      const role = it.role === "developer" ? "system" : it.role;
      const c = it.content;
      const image = Array.isArray(c) && c.some((p) => p.type === "input_image");
      messages.push({
        role,
        content: image
          ? c.map((p) => (p.type === "input_image" ? { type: "image_url", image_url: { url: p.image_url } } : { type: "text", text: p.text }))
          : text(c),
      });
    } else if (type === "function_call" || type === "custom_tool_call") {
      const args = type === "function_call" ? it.arguments : JSON.stringify({ input: it.input });
      const call = { id: it.call_id, type: "function", function: { name: it.name, arguments: args } };
      const last = messages.at(-1);
      if (last && last.role === "assistant") (last.tool_calls = last.tool_calls || []).push(call);
      else messages.push({ role: "assistant", content: null, tool_calls: [call] });
    } else if (type === "function_call_output" || type === "custom_tool_call_output") {
      const o = it.output;
      messages.push({ role: "tool", tool_call_id: it.call_id, content: typeof o === "string" ? o : text(o) || JSON.stringify(o) });
    }
  }
  const tools = [];
  for (const t of b.tools || []) {
    if (t.type === "function") tools.push({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } });
    else if (t.type === "custom") {
      custom.add(t.name);
      tools.push({
        type: "function",
        function: {
          name: t.name,
          description: t.description,
          parameters: { type: "object", properties: { input: { type: "string" } }, required: ["input"] },
        },
      });
    }
  }
  const tc = b.tool_choice;
  return {
    custom,
    chat: {
      messages,
      tools,
      tool_choice: tc && typeof tc === "object" ? { type: "function", function: { name: tc.name } } : tc,
      reasoning_effort: EFFORT[b.reasoning?.effort],
      max_tokens: b.max_output_tokens,
      temperature: b.temperature,
      top_p: b.top_p,
    },
  };
}

// ---- upstream ---------------------------------------------------------------

async function openUpstream(base, key, chat, signal) {
  const r = await fetch(base + "/chat/completions", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    // Without tools (a summary, a title) GreenPT refuses a tool_choice.
    body: JSON.stringify({ ...chat, ...(!chat.tools?.length && { tools: undefined, tool_choice: undefined }), stream: true, stream_options: { include_usage: true } }),
    signal,
  });
  if (!r.ok) {
    const error = await r.text();
    // Each model accepts its own set of levels: step down to high, then to the model's default.
    if (r.status === 400 && chat.reasoning_effort && /reasoning_effort/.test(error)) return openUpstream(base, key, { ...chat, reasoning_effort: { xhigh: "high", max: "high" }[chat.reasoning_effort] }, signal);
    throw Object.assign(new Error(error || r.statusText), { status: r.status });
  }
  return r;
}

// Yields the parsed `data:` payloads of an SSE body, including a last line without a newline.
async function* sse(body) {
  const dec = new TextDecoder();
  let buf = "";
  for await (const chunk of body) {
    buf += dec.decode(chunk, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop();
    for (const l of lines) if (l.startsWith("data:")) yield l.slice(5).trim();
  }
  buf += dec.decode();
  if (buf.startsWith("data:")) yield buf.slice(5).trim();
}

// Normalizes the chat-completion SSE stream to {t:text|tool|args|end} events. Anthropic
// blocks can't interleave, so only the first tool call streams; text and further calls
// that arrive while it is open are held back and emitted whole, in order, at the end.
// onImpact gets GreenPT's measured `impact` (final chunk) once the stream ends.
async function* events(r, onImpact) {
  let reason = null;
  let done = false;
  let usage = {};
  let impact = null;
  let tail = "";
  let first;
  let last = 0;
  const calls = new Map();
  for await (const data of sse(r.body)) {
    if (data === "[DONE]") {
      done = true;
      continue;
    }
    const c = JSON.parse(data);
    if (c.error) throw new Error(c.error.message || JSON.stringify(c.error));
    if (c.usage) usage = c.usage;
    if (c.impact) impact = c.impact;
    const ch = c.choices && c.choices[0];
    if (!ch) continue;
    if (ch.finish_reason) reason = ch.finish_reason;
    const d = ch.delta || {};
    if (d.content) {
      if (first === undefined) yield { t: "text", v: d.content };
      else tail += d.content;
    }
    for (const tc of d.tool_calls || []) {
      const n = (last = tc.index ?? tc.id ?? last);
      let call = calls.get(n);
      if (!call) {
        calls.set(n, (call = { t: "tool", i: n, id: tc.id || uid("call_"), name: tc.function?.name || "", args: "" }));
        if (first === undefined) {
          first = n;
          yield call;
        }
      } else call.name ||= tc.function?.name || "";
      const v = tc.function?.arguments;
      if (v && n === first) yield { t: "args", i: n, v };
      else if (v) call.args += v;
    }
  }
  // A dropped connection must not read as a finished answer.
  if (!reason && !done) throw new Error("GreenPT closed the stream before the answer was complete");
  for (const [n, call] of calls) {
    if (n === first) continue;
    yield call;
    if (call.args) yield { t: "args", i: n, v: call.args };
  }
  if (tail) yield { t: "text", v: tail };
  if (impact && onImpact) onImpact(impact, usage);
  yield { t: "end", reason: reason || "stop", usage };
}

// ---- response encoders ------------------------------------------------------
// Each builds the final object and, when `write` is a real SSE writer, streams it.

// Arguments cut off by max_tokens are not valid JSON. Streaming clients already have the
// raw text; the stop reason tells them it is incomplete.
const parseArgs = (s, fallback) => {
  try {
    return JSON.parse(s || "{}");
  } catch {
    return fallback;
  }
};

const STOP = { stop: "end_turn", length: "max_tokens", tool_calls: "tool_use", content_filter: "refusal" };

async function toAnthropic(evs, model, write) {
  const msg = { id: uid("msg_"), type: "message", role: "assistant", model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 0, output_tokens: 0 } };
  write("message_start", { type: "message_start", message: msg });
  const args = {};
  let open = null;
  const close = () => {
    if (open === null) return;
    const block = msg.content[msg.content.length - 1];
    if (block.type === "tool_use") block.input = parseArgs(args[open], {});
    write("content_block_stop", { type: "content_block_stop", index: msg.content.length - 1 });
    open = null;
  };
  const start = (block, key) => {
    close();
    msg.content.push(block);
    open = key;
    write("content_block_start", { type: "content_block_start", index: msg.content.length - 1, content_block: { ...block, ...(block.type === "tool_use" && { input: {} }) } });
  };
  for await (const e of evs) {
    const index = msg.content.length - 1;
    if (e.t === "text") {
      if (open !== "text") start({ type: "text", text: "" }, "text");
      msg.content[msg.content.length - 1].text += e.v;
      write("content_block_delta", { type: "content_block_delta", index: msg.content.length - 1, delta: { type: "text_delta", text: e.v } });
    } else if (e.t === "tool") {
      start({ type: "tool_use", id: e.id, name: e.name, input: {} }, e.i);
    } else if (e.t === "args") {
      args[e.i] = (args[e.i] || "") + e.v;
      write("content_block_delta", { type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: e.v } });
    } else {
      close();
      const u = e.usage;
      msg.stop_reason = STOP[e.reason] || "end_turn";
      msg.usage = {
        // OpenAI prompt_tokens includes cached tokens; Anthropic input_tokens excludes them.
        input_tokens: (u.prompt_tokens || 0) - (u.prompt_tokens_details?.cached_tokens || 0),
        output_tokens: u.completion_tokens || 0,
        cache_read_input_tokens: u.prompt_tokens_details?.cached_tokens || 0,
      };
      write("message_delta", { type: "message_delta", delta: { stop_reason: msg.stop_reason, stop_sequence: null }, usage: msg.usage });
      write("message_stop", { type: "message_stop" });
    }
  }
  return msg;
}

async function toResponses(evs, model, write, custom) {
  const resp = { id: uid("resp_"), object: "response", created_at: Math.floor(Date.now() / 1000), model, status: "in_progress", output: [], usage: null };
  write("response.created", { type: "response.created", response: resp });
  const add = (item) => {
    resp.output.push(item);
    write("response.output_item.added", { type: "response.output_item.added", output_index: resp.output.length - 1, item });
    return item;
  };
  let msg = null;
  const tools = {};
  for await (const e of evs) {
    if (e.t === "text") {
      msg = msg || add({ type: "message", id: uid("msg_"), role: "assistant", status: "in_progress", content: [{ type: "output_text", text: "", annotations: [] }] });
      msg.content[0].text += e.v;
      write("response.output_text.delta", { type: "response.output_text.delta", item_id: msg.id, output_index: resp.output.indexOf(msg), content_index: 0, delta: e.v });
    } else if (e.t === "tool") {
      tools[e.i] = add({ type: "function_call", id: uid("fc_"), status: "in_progress", call_id: e.id, name: e.name, arguments: "" });
    } else if (e.t === "args") {
      tools[e.i].arguments += e.v;
    } else {
      for (const item of [msg, ...Object.values(tools)].filter(Boolean)) {
        if (custom.has(item.name)) {
          item.type = "custom_tool_call";
          item.input = parseArgs(item.arguments, { input: item.arguments }).input ?? "";
          delete item.arguments;
        }
        item.status = "completed";
        write("response.output_item.done", { type: "response.output_item.done", output_index: resp.output.indexOf(item), item });
      }
      const u = e.usage;
      resp.status = e.reason === "length" ? "incomplete" : "completed";
      resp.usage = {
        input_tokens: u.prompt_tokens || 0,
        input_tokens_details: { cached_tokens: u.prompt_tokens_details?.cached_tokens || 0 },
        output_tokens: u.completion_tokens || 0,
        output_tokens_details: { reasoning_tokens: u.completion_tokens_details?.reasoning_tokens || 0 },
        total_tokens: u.total_tokens || 0,
      };
      write("response.completed", { type: "response.completed", response: resp });
    }
  }
  return resp;
}

// ---- server -----------------------------------------------------------------

const digest = (s) => crypto.createHash("sha256").update(String(s)).digest();

// Takes its options, or a function that returns them: the key can change while it runs. The
// token doesn't; it is on the function, and checked before the function may use the key.
function createProxy(options) {
  return http.createServer(async (req, res) => {
    const json = (status, body) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    const got = req.headers["x-api-key"] || (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
    if (!options.token || !crypto.timingSafeEqual(digest(got), digest(options.token))) return json(401, { error: { type: "authentication_error", message: "invalid local token" } });
    let opts;
    try {
      opts = typeof options === "function" ? await options() : options;
    } catch (e) {
      return json(502, { error: { type: "upstream_error", message: e.message } });
    }
    const { key, model, models = [], aliases = {}, base = DEFAULT_BASE } = opts;

    const url = req.url.split("?")[0].replace(/\/+$/, "");
    if (req.method === "GET" && url.endsWith("/models")) {
      try {
        const r = await fetch(base + "/models", { headers: { authorization: `Bearer ${key}` } });
        return json(r.status, await r.json());
      } catch (e) {
        return json(502, { error: { message: e.message } }); // unreachable, or not JSON
      }
    }
    const route = { "/v1/messages": "anthropic", "/v1/messages/count_tokens": "count", "/v1/responses": "responses" }[url];
    if (req.method !== "POST" || !route) return json(404, { error: { message: `not found: ${req.method} ${url}` } });

    let body, size;
    try {
      const raw = [];
      for await (const c of req) raw.push(c); // join bytes first: a character can span chunks
      const sent = Buffer.concat(raw).toString("utf8");
      size = sent.length;
      body = JSON.parse(sent);
    } catch {
      return json(400, { error: { type: "invalid_request_error", message: "body must be JSON" } });
    }
    // shortcut: ~4 chars/token estimate; GreenPT has no token-count endpoint.
    if (route === "count") return json(200, { input_tokens: Math.ceil(size / 4) });

    let chat, custom;
    try {
      ({ chat, custom } = route === "anthropic" ? { chat: fromAnthropic(body) } : fromResponses(body));
    } catch (e) { // valid JSON in a shape we don't know must not end the proxy
      return json(400, { error: { type: "invalid_request_error", message: "cannot read this request: " + e.message } });
    }
    const wanted = aliases[body.model] || body.model;
    const use = models.includes(wanted) ? wanted : model;
    const abort = new AbortController();
    res.on("close", () => abort.abort());
    let upstream;
    try {
      upstream = await openUpstream(base, key, { ...chat, model: use }, abort.signal);
    } catch (e) {
      const status = e.status || 502;
      return route === "anthropic"
        ? json(status, { type: "error", error: { type: "api_error", message: e.message } })
        : json(status, { error: { type: "upstream_error", message: e.message } });
    }
    // Claude Code drops unknown usage fields from its transcript, so measured impact goes
    // to a per-session file the statusline reads (hooks/eco.js readImpact).
    const sid = req.headers["x-claude-code-session-id"];
    const evs = events(upstream, (i, u) => sid && recordImpact(sid, use, i, u));
    const stream = body.stream === true;
    if (stream) res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
    const write = stream ? (ev, data) => res.write(`event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`) : () => {};
    try {
      const out = route === "anthropic"
        ? await toAnthropic(evs, use, write)
        : await toResponses(evs, use, write, custom);
      stream ? res.end() : json(200, out);
    } catch (e) {
      if (abort.signal.aborted) return;
      if (!stream) return json(502, { error: { message: e.message } });
      route === "anthropic"
        ? write("error", { type: "error", error: { type: "api_error", message: e.message } })
        : write("response.failed", { type: "response.failed", response: { status: "failed", error: { code: "upstream_error", message: e.message } } });
      res.end();
    }
  });
}

module.exports = { createProxy, fromAnthropic, fromResponses, DEFAULT_BASE };
