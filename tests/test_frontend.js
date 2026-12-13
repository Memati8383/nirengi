/* Ön yüz güvenlik yardımcılarının testleri (node:test, DOM gerektirmez).
 *
 * Çalıştırma:
 *     node --test tests/test_frontend.js
 */
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const sandbox = {
  window: {},
  URL,
  Intl,
  Date,
  Math,
  String,
  Number,
  isFinite
};
vm.createContext(sandbox);
vm.runInContext(
  fs.readFileSync(path.join(__dirname, "..", "docs", "health.js"), "utf8"),
  sandbox,
  { filename: "docs/health.js" }
);

const { escapeHtml, safeUrl, weatherText, trafficSpanHours } = sandbox.window.NIRENGI_UTIL;
const { statusOf, pill, render } = sandbox.window.NIRENGI_HEALTH;

test("escapeHtml tehlikeli karakterleri kaçırır", () => {
  assert.equal(
    escapeHtml('<img src=x onerror="alert(1)">'),
    "&lt;img src=x onerror=&quot;alert(1)&quot;&gt;"
  );
});

test("safeUrl http ve https bağlantılarını kabul eder", () => {
  assert.equal(safeUrl("https://ornek.com/yol?x=1"), "https://ornek.com/yol?x=1");
  assert.equal(safeUrl("  HTTP://ornek.com  "), "http://ornek.com/");
  assert.equal(safeUrl("https://ornek.com/a b"), "https://ornek.com/a%20b");
});

test("safeUrl javascript, data ve göreli bağlantıları reddeder", () => {
  for (const value of [
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox(1)",
    "//evil.example/yol",
    "/goreli/yol",
    "ftp://ornek.com/dosya",
    "https://",
    "",
    null,
    undefined
  ]) {
    assert.equal(safeUrl(value), "", String(value));
  }
});

test("safeUrl kimlik bilgisi taşıyan bağlantıları reddeder", () => {
  assert.equal(safeUrl("https://kullanici:parola@ornek.com/"), "");
  assert.equal(safeUrl("https://kullanici@ornek.com/"), "");
});

test("weatherText WMO kodlarını Türkçe metne çevirir", () => {
  assert.equal(weatherText(0), "Açık");
  assert.equal(weatherText("3"), "Kapalı");
  assert.equal(weatherText(95), "Gök gürültülü fırtına");
  assert.equal(weatherText(99), "Şiddetli dolu fırtınası");
  for (const value of [null, undefined, "", 1234, "abc"]) {
    assert.equal(weatherText(value), "", String(value));
  }
});

test("trafficSpanHours etiketi veriden hesaplar", () => {
  const fiveMinute = [];
  const start = Date.parse("2026-12-12T00:00:00Z");
  for (let i = 0; i < 288; i++) {
    fiveMinute.push({ time: new Date(start + i * 300000).toISOString() });
  }
  assert.equal(trafficSpanHours(fiveMinute), 24);
  assert.equal(
    trafficSpanHours([
      { time: "2026-12-12T00:00:00Z" },
      { time: "2026-12-12T04:00:00Z" }
    ]),
    4
  );
  assert.equal(trafficSpanHours([]), null);
  assert.equal(trafficSpanHours([{ time: "2026-12-12T00:00:00Z" }]), null);
  assert.equal(
    trafficSpanHours([{ time: "bozuk" }, { time: "2026-12-12T04:00:00Z" }]),
    null
  );
});

test("statusOf bilinçli kapatılan kaynağı hata saymaz", () => {
  const now = Date.now();
  assert.equal(statusOf({ active: false, optional: true }, now), "off");
  assert.equal(statusOf({ active: false, note: "anahtar tanımlı değil" }, now), "off");
  assert.equal(statusOf({ active: false }, now), "err");
});

test("pill toplayıcı durduğunda hata gösterir", () => {
  const button = { className: "", title: "" };
  const text = { textContent: "" };
  pill(
    { ok: 2, warn: 0, stale: 0, err: 0, off: 0, collectorStale: true },
    button,
    null,
    text
  );
  assert.match(button.className, /is-error/);
  assert.equal(text.textContent, "toplayıcı durmuş");
  assert.match(button.title, /90 dakikadır/);
});

test("render son koşu bilgisini ve durmuş toplayıcıyı gösterir", () => {
  const container = { innerHTML: "" };
  const old = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
  const counts = render(
    {
      generated_at: old,
      last_run_at: old,
      sources: [
        { id: "a", name: "A", active: true, last_success: old, count: 1 }
      ]
    },
    container
  );
  assert.equal(counts.collectorStale, true);
  assert.match(container.innerHTML, /Son koşu: 2 sa önce/);
  assert.match(container.innerHTML, /toplayıcı durmuş olabilir/);
});

test("ensureIndex arama dizinini yerinde değiştirmez", async () => {
  const rows = [
    ["İstanbul", "p", 29.0, 41.0, 0, 34, 15000000],
    ["Ankara", "p", 32.8, 39.9, 0, 6, 5700000]
  ];
  const payload = { items: rows, generated_at: "2026-12-12T00:00:00Z" };
  const settlementsSandbox = {
    window: {},
    fetch: async () => ({ ok: true, json: async () => payload })
  };
  vm.createContext(settlementsSandbox);
  vm.runInContext(
    fs.readFileSync(path.join(__dirname, "..", "docs", "settlements.js"), "utf8"),
    settlementsSandbox,
    { filename: "docs/settlements.js" }
  );
  const SET = settlementsSandbox.window.NIRENGI_SETTLEMENTS;
  const index = await SET.ensureIndex();
  assert.equal(index, rows);
  assert.equal(rows[0].length, 7);
  assert.equal(rows[0][7], undefined);
});

test("katman eskime eşikleri manifest ile aynı", () => {
  const layersSandbox = { window: {} };
  vm.createContext(layersSandbox);
  vm.runInContext(
    fs.readFileSync(path.join(__dirname, "..", "docs", "layers.js"), "utf8"),
    layersSandbox,
    { filename: "docs/layers.js" }
  );
  const { LAYERS } = layersSandbox.window.NIRENGI;
  const manifest = JSON.parse(
    fs.readFileSync(
      path.join(__dirname, "..", "docs", "data", "manifest.json"),
      "utf8"
    )
  );
  const byId = new Map(manifest.sources.map((source) => [source.id, source]));
  let checked = 0;
  for (const layer of LAYERS) {
    if (!layer.sourceId || !layer.staleAfter) continue;
    const source = byId.get(layer.sourceId);
    assert.ok(source, `manifest kaynağı yok: ${layer.sourceId}`);
    assert.equal(
      layer.staleAfter,
      source.stale_after_seconds,
      `${layer.id}: arayüz ${layer.staleAfter}s, toplayıcı ${source.stale_after_seconds}s`
    );
    checked += 1;
  }
  assert.ok(checked >= 16, `doğrulanan katman sayısı düşük: ${checked}`);
});
