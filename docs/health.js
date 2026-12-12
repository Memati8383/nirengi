/* Nirengi ortak yardımcıları ve veri sağlığı paneli.
 *
 * Sağlık kararı manifestteki son başarı zamanı, stale eşiği ve son hataya
 * göre verilir. Ağır bir durum tüm siteyi düşürmez; yalnızca rozet değişir.
 */
(function () {
  "use strict";

  var TZ = "Europe/Istanbul";

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  // Yalnızca http(s) bağlantılarına izin verir. javascript:, data: ve
  // bilinmeyen şemalar boş döner. CSP zaten script-src 'self' ile
  // javascript: URL'lerini bloklar; bu ikinci savunma katmanıdır.
  function safeUrl(value) {
    var text = String(value == null ? "" : value).trim();
    if (!/^https?:\/\//i.test(text)) return "";
    try {
      var parsed = new URL(text);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
      if (!parsed.hostname || parsed.username || parsed.password) return "";
      return parsed.href;
    } catch (e) {
      return "";
    }
  }

  function toTime(iso) {
    var t = Date.parse(iso);
    return isFinite(t) ? t : null;
  }

  function fmtAge(iso, now) {
    if (!iso) return "hiç";
    var t = toTime(iso);
    if (t == null) return "bilinmiyor";
    var sec = Math.max(0, Math.floor(((now || Date.now()) - t) / 1000));
    if (sec < 45) return "az";
    if (sec < 3600) return Math.round(sec / 60) + " dk";
    if (sec < 86400) return Math.round(sec / 3600) + " sa";
    return Math.round(sec / 86400) + " gün";
  }

  function fmtTime(iso) {
    var t = toTime(iso);
    if (t == null) return "—";
    try {
      return new Intl.DateTimeFormat("tr-TR", {
        timeZone: TZ, day: "2-digit", month: "2-digit", year: "numeric",
        hour: "2-digit", minute: "2-digit"
      }).format(new Date(t));
    } catch (e) {
      return new Date(t).toISOString();
    }
  }

  function fmtClock(iso) {
    var t = toTime(iso);
    if (t == null) return "—";
    try {
      return new Intl.DateTimeFormat("tr-TR", {
        timeZone: TZ, hour: "2-digit", minute: "2-digit"
      }).format(new Date(t));
    } catch (e) {
      return new Date(t).toISOString().slice(11, 16);
    }
  }

  // "ok" | "stale" | "warn" | "err" | "off"
  function statusOf(entry, now) {
    now = now || Date.now();
    if (!entry) return "err";
    if (!entry.active) return entry.optional ? "off" : "err";
    if (!entry.last_success) return entry.last_error ? "err" : "warn";
    var limit = entry.stale_after_seconds || entry.staleAfter || 3600;
    var t = toTime(entry.last_success);
    if (t == null) return "err";
    if (now - t > limit * 1000) return "stale";
    if (entry.last_error) return "warn";
    return "ok";
  }

  var LABELS = {
    ok: "çalışıyor",
    stale: "eski veri",
    warn: "son hata",
    err: "hata",
    off: "kapalı"
  };

  function healthRow(entry, now) {
    var status = statusOf(entry, now);
    var rowClass = status === "stale" || status === "off" ? "warn" : status;
    var badgeClass = status === "ok" ? "live" : status === "err" ? "err" : status === "off" ? "off" : "stale";
    var detail = "";
    if (entry.last_error) {
      detail += '<div class="health-detail">Son hata: <code>' +
        escapeHtml(entry.last_error) + "</code></div>";
      if (entry.last_error_at) {
        detail += '<div class="health-detail">Son deneme: ' +
          fmtAge(entry.last_error_at, now) + " önce" +
          (entry.failures > 1 ? " · üst üste " + entry.failures + " hata" : "") +
          "</div>";
      }
    }
    if (entry.note) {
      detail += '<div class="health-detail">' + escapeHtml(entry.note) + "</div>";
    }
    var href = safeUrl(entry.url);
    if (href) {
      detail += '<div class="health-detail"><a href="' + escapeHtml(href) +
        '" target="_blank" rel="noopener noreferrer">' + escapeHtml(href) + "</a></div>";
    }
    return '<div class="health-row ' + rowClass + '">' +
      '<span class="health-dot" aria-hidden="true"></span>' +
      "<div>" +
        '<div class="health-name">' + escapeHtml(entry.name) +
          ' <span class="badge badge-' + badgeClass + '">' +
            (LABELS[status] || status) + "</span>" +
        "</div>" + detail +
      "</div>" +
      '<div class="health-meta"><b>' + (entry.count != null ? entry.count : "—") +
        "</b> kayıt<br>" + fmtAge(entry.last_success, now) + " önce" +
        (entry.duration_ms ? "<br>" + Math.round(entry.duration_ms / 1000) + " sn" : "") +
        "</div>" +
    "</div>";
  }

  function render(manifest, container, opts) {
    opts = opts || {};
    if (!manifest || !Array.isArray(manifest.sources)) {
      container.innerHTML = '<p class="empty">Manifest okunamadı.</p>';
      return { ok: 0, warn: 0, stale: 0, err: 0, off: 0 };
    }
    var now = Date.now();
    var counts = { ok: 0, warn: 0, stale: 0, err: 0, off: 0 };
    var head = '<div class="health-row health-head">' +
      '<div></div>' +
      '<div class="health-detail">Son güncelleme: ' + fmtTime(manifest.generated_at) +
        " · " + manifest.sources.length + " kaynak</div>" +
      '<div class="health-meta">durum</div>' +
    "</div>";
    var rows = manifest.sources.map(function (entry) {
      counts[statusOf(entry, now)]++;
      return healthRow(entry, now);
    });
    container.innerHTML = head + rows.join("");
    return counts;
  }

  function pill(counts, button, dot, text) {
    if (!button) return;
    var total = counts.ok + counts.warn + counts.stale + counts.err + counts.off;
    var cls = "status-pill";
    var label = "sistem normal";
    if (!total) {
      cls += " is-empty";
      label = "veri yok";
    } else if (counts.err > 0) {
      cls += " is-error";
      label = counts.err + " kaynak hata";
    } else if (counts.stale > 0) {
      cls += " is-warn";
      label = counts.stale + " kaynak eski";
    } else if (counts.warn > 0) {
      cls += " is-warn";
      label = counts.warn + " kaynak uyarı";
    } else {
      cls += " is-ok";
    }
    button.className = cls;
    if (text) text.textContent = label;
    button.title = "Sağlık: " + counts.ok + " çalışıyor, " + counts.stale +
      " eski, " + counts.warn + " uyarı, " + counts.err + " hata, " +
      counts.off + " kapalı";
  }

  window.NIRENGI_UTIL = {
    escapeHtml: escapeHtml,
    safeUrl: safeUrl,
    fmtAge: fmtAge,
    fmtTime: fmtTime,
    fmtClock: fmtClock,
    statusOf: statusOf
  };

  window.NIRENGI_HEALTH = {
    render: render,
    pill: pill,
    statusOf: statusOf
  };
})();
