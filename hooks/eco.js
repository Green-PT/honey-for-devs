#!/usr/bin/env node
// Token-based CO2e and water estimate for LLM inference, per the method in
// Llopis-Garcia (2026), "Accounting for purchased artificial intelligence inference in
// corporate greenhouse gas inventories: A token-based method", Sustainable Production
// and Consumption 70, 320-347, doi:10.1016/j.spc.2026.11.003 (preprint arXiv 2606.10660).
// Factors: SAEF dataset v3.2.0, CC BY 4.0 (see eco-config.json and NOTICE). Equations are
// implemented here from the paper; no SAEF code is used.
//
//   T_eff = (out + W_in*(uncached in + cache writes) + W_cache*cache reads) / D
//   kgCO2e = T_eff/1e6 * inference footprint + T_billed/1e6 * training term
//   water  = T_eff/1e3 * mL per 1k effective tokens (on-site WUE + off-site EWIF)
//
// The model id maps to a size class (A small, B standard, C frontier) by tier word;
// unmapped ids get the conservative class C, as the paper prescribes. Region is the
// global average: Claude/GPT routing is not disclosed, the paper's rule for that case.
//
// GreenPT models use GreenPT's own measurement instead: each reply carries `impact`
// (energy in Wms, CO2e in µg, from measured inference time x overhead x PUE and hourly
// datacentre grid intensity). `honey launch` sums it per session (recordImpact); water
// is that energy / PUE x GreenPT's on-site WUE (eco-config.json "greenpt").
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");

function loadConfig() {
  return JSON.parse(fs.readFileSync(path.join(__dirname, "eco-config.json"), "utf8"));
}

function modelClass(model, cfg) {
  const id = String(model || "").toLowerCase();
  const rule = cfg.class_rules.find((r) => r.match.some((s) => id.includes(s)));
  return rule ? rule.class : cfg.default_class;
}

// tokens: output count, or {input, output, cache_read, cache_write} (bench/pricing shape;
// input = uncached). Cache writes are freshly prefilled input, so they weigh as uncached.
// tokens.impact (readImpact's per-model entry) is GreenPT's measured footprint for the
// replies it covers; only tokens beyond those (replies from before the proxy recorded
// impact) are estimated with SAEF.
function estimate(model, tokens, cfg) {
  cfg = cfg || loadConfig();
  const t = typeof tokens === "number" ? { output: tokens } : tokens || {};
  const m = t.impact;
  if (m && m.emissions_ug > 0) {
    const rest = {};
    for (const k of ["input", "output", "cache_read", "cache_write"]) rest[k] = Math.max(0, (t[k] || 0) - (m[k] || 0));
    const e = estimate(model, rest, cfg);
    const kwh = m.energy_wms / 3.6e9; // 1 kWh = 3.6e9 W·ms
    const water = (kwh / cfg.greenpt.pue) * cfg.greenpt.wue_l_per_kwh * 1000; // WUE is per IT kWh
    const gco2 = m.emissions_ug / 1e6;
    return {
      class: "measured",
      assumed: false,
      effTokens: estimate(model, { ...t, impact: null }, cfg).effTokens,
      energyKwh: kwh + e.energyKwh,
      gco2: gco2 + e.gco2,
      gco2High: gco2 + e.gco2High,
      waterMl: water + e.waterMl,
      waterMlExclHydro: water + e.waterMlExclHydro,
    };
  }
  const { input = 0, output = 0, cache_read = 0, cache_write = 0 } = t;
  const tb = cfg.token_basis;
  const cls = modelClass(model, cfg);
  const f = cfg.classes[cls];
  const eff = (output + tb.w_in * (input + cache_write) + tb.w_cache * cache_read) / tb.d;
  const billed = input + output + cache_read + cache_write;
  const training = (billed / 1e6) * f.training_kg_per_m_billed;
  return {
    class: cls,
    assumed: !cfg.class_rules.some((r) => r.match.some((s) => String(model || "").toLowerCase().includes(s))),
    effTokens: eff,
    energyKwh: (eff / 1e6) * f.facility_kwh_per_m_eff,
    gco2: ((eff / 1e6) * f.footprint_kg_per_m_eff + training) * 1000,
    gco2High: ((eff / 1e6) * f.footprint_high_kg_per_m_eff + training) * 1000,
    waterMl: (eff / 1e3) * f.water_ml_per_1k_eff,
    waterMlExclHydro: (eff / 1e3) * f.water_excl_hydro_ml_per_1k_eff,
  };
}

// Saved CO2/$ multiplier: a token reduction R implies baseline = actual/(1-R),
// so savings scale by R/(1-R). Guard R>=1 (a misconfig) to avoid Infinity/NaN.
function savingsFactor(cfg, mode) {
  const R = (cfg.savings_vs_baseline && cfg.savings_vs_baseline[mode]) || 0;
  return R < 1 ? R / (1 - R) : 0;
}

// The savings ratio WITH its provenance. The number is a modelled counterfactual from a
// committed bench stamp — it was never measured for the session being reported — so this
// returns the label callers must print alongside it.
//
// Returns null when no committed stamp covers the session's model. A tool that reports
// its own savings against a counterfactual it never ran is grading its own homework;
// no number is the honest output there, not an extrapolated one.
function savingsInfo(cfg, mode, model) {
  const prov = cfg.savings_provenance || {};
  const byModel = prov.by_model || {};
  const key = model ? Object.keys(byModel).find((k) => String(model).toLowerCase().includes(k)) : null;
  if (!key) return null;

  const src = byModel[key];
  const scale = (cfg.savings_vs_baseline || {})[mode];
  const full = (cfg.savings_vs_baseline || {}).full;
  if (!scale || !full) return null;

  const R = src.ratio * (scale / full); // lite/ultra keep their historical ratio to full
  const measured = mode === prov.measured_mode;
  return {
    R,
    k: R < 1 ? R / (1 - R) : 0,
    measured,
    stamp: src.stamp || prov.stamp,
    model: src.model,
    p: src.p,
    label: measured
      ? `modeled from ${src.stamp || prov.stamp} (${src.model}, n=${src.n ?? prov.n}, p=${src.p}) — not measured for this session`
      : `extrapolated from the '${prov.measured_mode}' figure in ${src.stamp || prov.stamp} — not measured for this session, and this mode was never benchmarked`,
  };
}

// Per-session GreenPT impact sums: { model: {energy_wms, emissions_ug, replies, input,
// output, cache_read} } — the tokens are the replies' own, so estimate() knows what the
// measurement covers. input excludes cached tokens, as in the Anthropic transcript.
// shortcut: one small file per session, never pruned; add cleanup if the folder grows.
function impactFile(session) {
  if (!/^[\w-]+$/.test(String(session))) return null; // a request header becomes a path: no traversal
  const base = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
  return path.join(base, "honey", "impact", `${session}.json`);
}

// Never throws: a failed write must not break the proxied reply.
function recordImpact(session, model, impact, usage = {}) {
  const file = impactFile(session);
  const e = impact && impact.energy, c = impact && impact.emissions;
  if (!file || !e || !c || e.unit !== "Wms" || c.unit !== "ugCO2e") return;
  try {
    let all = {};
    try { all = JSON.parse(fs.readFileSync(file, "utf8")); } catch {}
    const m = (all[model] = all[model] || { energy_wms: 0, emissions_ug: 0, replies: 0 });
    const cached = Number(usage.prompt_tokens_details?.cached_tokens) || 0;
    m.energy_wms += Number(e.total) || 0;
    m.emissions_ug += Number(c.total) || 0;
    m.replies += 1;
    m.input = (m.input || 0) + Math.max(0, (Number(usage.prompt_tokens) || 0) - cached);
    m.output = (m.output || 0) + (Number(usage.completion_tokens) || 0);
    m.cache_read = (m.cache_read || 0) + cached;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(all)); // sync: no interleaving within one proxy
  } catch {}
}

// The transcript's file name is its Claude Code session id.
function readImpact(transcriptPath) {
  try {
    return JSON.parse(fs.readFileSync(impactFile(path.basename(String(transcriptPath), ".jsonl")), "utf8"));
  } catch {
    return {};
  }
}

// Two significant figures, so small measured figures (GreenPT: µg CO2e, sub-mL water per
// reply) don't round to 0. Below 0.001 prints "<0.001" rather than exponent notation.
function num(v) {
  if (v >= 100) return String(Math.round(v));
  return v >= 0.001 || v === 0 ? String(+v.toPrecision(2)) : "<0.001";
}

module.exports = { loadConfig, estimate, savingsFactor, savingsInfo, recordImpact, readImpact, num };
