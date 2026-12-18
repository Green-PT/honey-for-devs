"use strict";
// hooks/eco.js against SAEF v3.2.0's own published columns: the per-billed-token factor
// at the default mix (85% input, no cache) checks the token basis, the class factors
// and the training term together.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const eco = require("./eco.js");

const cfg = eco.loadConfig();
const close = (a, b, tol = 1e-3) => assert.ok(Math.abs(a - b) <= tol * Math.abs(b), `${a} != ${b}`);

test("model ids map to SAEF size classes by tier word", () => {
  const cls = (m) => eco.estimate(m, 1, cfg).class;
  for (const m of ["claude-opus-5-5", "claude-fable-5-2", "claude-mythos-5-2", "gpt-6.2-astra", "gpt-6.2-sol", "o3", "some-new-model"])
    assert.equal(cls(m), "C", m);
  for (const m of ["claude-sonnet-5-5", "gpt-4o", "gpt-4.1", "gemini-2.5-pro"]) assert.equal(cls(m), "B", m);
  for (const m of ["claude-haiku-5-5", "gpt-4o-mini", "gpt-4.1-nano", "o4-mini", "gemini-2.5-flash", "gpt-6-luna", "gpt-6.1-terra"])
    assert.equal(cls(m), "A", m);
});

test("reproduces SAEF factor_kg_co2e_per_m_billed_tokens_default_mix", () => {
  const billedDefaultMix = { input: 850000, output: 150000 }; // 1M billed, 85% input share
  close(eco.estimate("claude-opus-5-5", billedDefaultMix, cfg).gco2, 146.69);
  close(eco.estimate("claude-sonnet-5-5", billedDefaultMix, cfg).gco2, 38.85);
  close(eco.estimate("claude-haiku-5-5", billedDefaultMix, cfg).gco2, 11.53);
  close(eco.estimate("claude-opus-5-5", billedDefaultMix, cfg).effTokens, 302465, 1e-5);
});

test("cache reads weigh 0.05, cache writes as fresh input, a number is output only", () => {
  const e = (t) => eco.estimate("claude-opus-5-5", t, cfg).effTokens;
  close(e({ cache_read: 1e6 }), 0.05e6 / 1.339);
  close(e({ cache_write: 1e6 }), e({ input: 1e6 }));
  assert.equal(e(1000), e({ output: 1000 }));
  close(eco.estimate("claude-opus-5-5", { output: 1339 }, cfg).waterMl, 3.1599); // 1k effective, class C
});

test("num keeps two significant figures so measured micro-figures don't print as 0", () => {
  assert.deepEqual([0, 0.0004, 0.0312, 0.011, 1.234, 12.34, 146.69].map(eco.num), ["0", "<0.001", "0.031", "0.011", "1.2", "12", "147"]);
});

// The class factors re-derived from the method's stated constants (eco-config.json
// _scope; paper §4): electricity = facility energy x grid; water = on-site WUE x server
// energy (facility / PUE) + off-site EWIF x facility energy. Embodied and construction
// per class are the paper's §4.4 values. Catches a factor typed wrong in the config.
test("footprint and water factors follow from grid, PUE, WUE and EWIF", () => {
  const GRID = 0.4832, PUE = 1.2, WUE = 0.55, EWIF = 3.142, EWIF_EXCL_HYDRO = 1.572;
  const fixed = { A: 0.00089 + 0.00046, B: 0.00334 + 0.0015, C: 0.01284 + 0.0056 }; // kg/M eff
  for (const [cls, f] of Object.entries(cfg.classes)) {
    close(f.footprint_kg_per_m_eff, f.facility_kwh_per_m_eff * GRID + fixed[cls], 2e-3);
    const onsite = (f.facility_kwh_per_m_eff / PUE) * WUE; // L per M eff = mL per 1k eff
    close(f.water_ml_per_1k_eff, onsite + f.facility_kwh_per_m_eff * EWIF, 2e-3);
    close(f.water_excl_hydro_ml_per_1k_eff, onsite + f.facility_kwh_per_m_eff * EWIF_EXCL_HYDRO, 2e-3);
  }
});

// SOMA's own headline: one 1,210-token exchange (928 in + 282 out) uses 0.029 Wh (A)
// to 0.35 Wh (C) — https://somaai.earth/ai-footprint.
test("energy per exchange matches SOMA's published 0.029-0.35 Wh range", () => {
  const wh = (m) => eco.estimate(m, { input: 928, output: 282 }, cfg).energyKwh * 1000;
  close(wh("claude-haiku-5-5"), 0.029, 0.05);
  close(wh("claude-opus-5-5"), 0.35, 0.05);
});

test("unknown ids are class C and flagged assumed; known frontier ids are not", () => {
  assert.equal(eco.estimate("claude-opus-5-5", 1, cfg).assumed, false);
  assert.equal(eco.estimate("gpt-5.5-codex", 1, cfg).assumed, false);
  const u = eco.estimate("some-new-model", 1, cfg);
  assert.equal(u.class, "C");
  assert.equal(u.assumed, true);
});

// GreenPT reports energy in W·ms and CO2e in µg. A live reply (2026-12-16) gave 8666 Wms
// and 176 µg: read with those units that is 73 g/kWh, a low-carbon grid as GreenPT claims
// (Paris DC5). Misreading the unit (mWh, J) would give an impossible intensity.
test("GreenPT impact units: W·ms and µg give a plausible grid intensity", () => {
  const e = eco.estimate("glm-5.3-flash", { impact: { energy_wms: 8666, emissions_ug: 176 } }, cfg);
  close(e.energyKwh * 1000, 8666 / 3.6e6); // 0.0024 Wh
  const gPerKwh = e.gco2 / e.energyKwh;
  assert.ok(gPerKwh > 10 && gPerKwh < 500, `${gPerKwh} g/kWh`);
  close(e.waterMl, (e.energyKwh / 1.25) * 0.25 * 1000);
});
