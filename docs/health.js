/* Nirengi ortak yardımcıları ve veri sağlığı paneli.
 *
 * Sağlık kararı manifestteki son başarı zamanı, stale eşiği ve son hataya
 * göre verilir. Ağır bir durum tüm siteyi düşürmez; yalnızca rozet değişir.
 */
(function () {
  "use strict";

  var TZ = "Europe/Istanbul";
  // 20 dakikalık toplama turu + GitHub gecikme payı; bu süre aşılırsa
  // zamanlayıcının durduğu varsayılır.
  var COLLECTOR_STALE_SECONDS = 5400;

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

  // Open-Meteo `weather_code` alanı WMO ölçeğini kullanır. Bilinmeyen kod
  // boş döner; çağıran taraf satırı çizmez.
  var WEATHER_TEXT = {
    0: "Açık",
    1: "Az bulutlu",
    2: "Parçalı bulutlu",
    3: "Kapalı",
    45: "Sisli",
    48: "Kırağılı sis",
    51: "Hafif çisenti",
    53: "Çisenti",
    55: "Yoğun çisenti",
    56: "Dondurucu çisenti",
    57: "Yoğun dondurucu çisenti",
    61: "Hafif yağmur",
    63: "Yağmur",
    65: "Şiddetli yağmur",
    66: "Dondurucu yağmur",
    67: "Şiddetli dondurucu yağmur",
    71: "Hafif kar",
    73: "Kar",
    75: "Yoğun kar",
    77: "Kar taneleri",
    80: "Hafif sağanak",
    81: "Sağanak",
    82: "Şiddetli sağanak",
    85: "Hafif kar sağanağı",
    86: "Yoğun kar sağanağı",
    95: "Gök gürültülü fırtına",
    96: "Dolu ile fırtına",
    99: "Şiddetli dolu fırtınası"
  };

  function weatherText(code) {
    if (code == null || code === "") return "";
    var key = Number(code);
    return Object.prototype.hasOwnProperty.call(WEATHER_TEXT, key) ? WEATHER_TEXT[key] : "";
  }

  // Geçmiş serisinin kapsadığı saati veriden hesaplar; böylece etiket
  // sabit bir sayıya değil, gerçek zaman aralığına bağlı kalır.
  function trafficSpanHours(history) {
    if (!Array.isArray(history) || history.length < 2) return null;
    var first = Date.parse(history[0] && history[0].time);
    var last = Date.parse(history[history.length - 1] && history[history.length - 1].time);
    if (!isFinite(first) || !isFinite(last) || last <= first) return null;
    return Math.max(1, Math.round((last - first) / 3600000));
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
    // Bilinçli kapatılan kaynak (not veya optional) hata değil, kapalı sayılır.
    if (!entry.active) return entry.optional || entry.note ? "off" : "err";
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
      '<div class="health-meta"><b>' + (entry.count != null ? escapeHtml(entry.count) : "—") +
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
    // Toplayıcı kalp atışı: 20 dakikalık tur + gecikme payı. 90 dakikadır
    // koşu yoksa zamanlayıcı durmuş olabilir; panel bunu ayrıca söyler.
    var lastRun = toTime(manifest.last_run_at);
    var runAge = lastRun == null ? null : (now - lastRun) / 1000;
    var collectorStale = runAge != null && runAge > COLLECTOR_STALE_SECONDS;
    var runText = " · Son koşu: " + (runAge == null ? "bilinmiyor" : fmtAge(manifest.last_run_at, now) + " önce");
    var head = '<div class="health-row health-head">' +
      '<div></div>' +
      '<div class="health-detail">Son veri değişimi: ' + fmtTime(manifest.generated_at) +
        runText +
        " · " + manifest.sources.length + " kaynak" +
        (collectorStale ? ' · <b>toplayıcı durmuş olabilir</b>' : "") + "</div>" +
      '<div class="health-meta">durum</div>' +
    "</div>";
    var rows = manifest.sources.map(function (entry) {
      counts[statusOf(entry, now)]++;
      return healthRow(entry, now);
    });
    container.innerHTML = head + rows.join("");
    counts.collectorStale = collectorStale;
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
    } else if (counts.collectorStale) {
      cls += " is-error";
      label = "toplayıcı durmuş";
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
      counts.off + " kapalı" +
      (counts.collectorStale ? " · toplayıcı 90 dakikadır koşmadı" : "");
  }

  window.NIRENGI_UTIL = {
    escapeHtml: escapeHtml,
    safeUrl: safeUrl,
    weatherText: weatherText,
    trafficSpanHours: trafficSpanHours,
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
