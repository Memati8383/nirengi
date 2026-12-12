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

const { escapeHtml, safeUrl } = sandbox.window.NIRENGI_UTIL;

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
