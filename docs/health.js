/* Sağlık paneli ve ortak biçimlendirme yardımcıları. */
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

  function fmtAge(iso, now) {
    if (!iso) return "hiç";
    var t = Date.parse(iso);
    if (!isFinite(t)) return "bilinmiyor";
    var sec = Math.max(0, Math.floor(((now || Date.now()) - t) / 1000));
    if (sec < 45) return "az";
    if (sec < 3600) return Math.round(sec / 60) + " dk";
    if (sec < 86400) return Math.round(sec / 3600) + " sa";
    return Math.round(sec / 86400) + " gün";
  }

  function fmtTime(iso) {
    if (!iso) return "—";
    var t = Date.parse(iso);
    if (!isFinite(t)) return "—";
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
    if (!iso) return "—";
    var t = Date.parse(iso);
    if (!isFinite(t)) return "—";
    try {
      return new Intl.DateTimeFormat("tr-TR", {
        timeZone: TZ, hour: "2-digit", minute: "2-digit"
      }).format(new Date(t));
    } catch (e) {
      return new Date(t).toISOString().slice(11, 16);
    }
  }

  function statusOf(entry, now) {
    now = now || Date.now();
    if (!entry) return "err";
    if (!entry.active) return entry.optional ? "off" : "err";
    if (!entry.last_success) return entry.last_error ? "err" : "warn";
    var limit = entry.stale_after_seconds || entry.staleAfter || 3600;
    var age = (now - Date.parse(entry.last_success)) / 1000;
    if (!isFinite(age)) return "err";
    if (age > limit) return "stale";
    if (entry.last_error) return "warn";
    return "ok";
  }

  var LABELS = { ok: "çalışıyor", stale: "eski veri", warn: "son hata", err: "hata", off: "kapalı" };

  function render(manifest, container, opts) {
    opts = opts || {};
    if (!manifest || !manifest.sources) {
      container.innerHTML = '<p class="empty">Manifest okunamadı.</p>';
      return { ok: 0, warn: 0, err: 0, off: 0 };
    }
    var now = Date.now();
    var counts = { ok: 0, warn: 0, stale: 0, err: 0, off: 0 };
    var rows = manifest.sources.map(function (src) {
      var status = statusOf(src, now);
      counts[status] = (counts[status] || 0) + 1;
      var err = src.last_error
        ? '<div class="health-detail">Son hata: <code>' + escapeHtml(src.last_error) + "</code></div>"
        : "";
      var note = src.note ? '<div class="health-detail">' + escapeHtml(src.note) + "</div>" : "";
      var rowClass = status === "off" || status === "stale" ? "warn" : status;
      var badgeClass = status === "ok" ? "live" : status === "off" ? "off" : status === "err" ? "err" : "stale";
      return '<div class="health-row ' + rowClass + '">' +
        '<span class="health-dot"></span>' +
        "<div>" +
          '<div class="health-name">' + escapeHtml(src.name) +
            ' <span class="badge badge-' + badgeClass + '">' +
              (LABELS[status] || status) + "</span>" +
          "</div>" +
          err + note +
          (src.url ? '<div class="health-detail"><a href="' + escapeHtml(src.url) +
            '" target="_blank" rel="noopener">' + escapeHtml(src.url) + "</a></div>" : "") +
        "</div>" +
        '<div class="health-meta"><b>' + (src.count != null ? src.count : "—") + "</b> kayıt<br>" +
          fmtAge(src.last_success, now) + " önce</div>" +
      "</div>";
    });

    var head = '<div class="health-row"><div></div><div class="health-detail">' +
      "Son güncelleme: " + fmtTime(manifest.generated_at) +
      " · " + (manifest.sources.length) + " kaynak</div><div class=\"health-meta\">durum</div></div>";

    container.innerHTML = head + rows.join("");
    return counts;
  }

  function pill(counts, pill, dot, text) {
    if (!pill) return;
    var total = (counts.ok || 0) + (counts.warn || 0) + (counts.stale || 0) +
      (counts.err || 0) + (counts.off || 0);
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
    pill.className = cls;
    if (text) text.textContent = label;
    if (pill) pill.title = "Sağlık: " + counts.ok + " çalışıyor, " + (counts.stale || 0) +
      " eski, " + (counts.warn || 0) + " uyarı, " + counts.err + " hata, " +
      (counts.off || 0) + " kapalı";
  }

  window.NIRENGI_UTIL = {
    escapeHtml: escapeHtml,
    fmtAge: fmtAge,
    fmtTime: fmtTime,
    fmtClock: fmtClock,
    statusOf: statusOf
  };

  window.NIRENGI_HEALTH = { render: render, pill: pill, statusOf: statusOf };
})();
