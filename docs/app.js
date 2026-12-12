/* Nirengi uygulama mantığı.
 *
 * Akış: manifest -> açık katmanların dosyaları -> harita kaynakları -> paneller.
 * Her katman bağımsızdır; bir dosya veya canlı uç çökerse diğerleri çalışmaya
 * devam eder, manifest son iyi durumu göstermeyi sürdürür.
 */
(function () {
  "use strict";

  var CFG = window.NIRENGI;
  var U = window.NIRENGI_UTIL;
  var HEALTH = window.NIRENGI_HEALTH;
  var SET = window.NIRENGI_SETTLEMENTS;

  var DATA_DIR = "data/";
  var TZ = "Europe/Istanbul";
  var STORE_LAYERS = "nirengi-layers";
  var STORE_THEME = "nirengi-theme";
  var REFRESH_MS = 60000;
  var UNITS_MIN_ZOOM = 9;
  var UNITS_MAX_PROVINCES = 12;

  // Alt panelin ilk sekmesi deprem listesidir; katman kapalı olsa da bu veri yüklenir.
  var DOCK_LAYERS = ["earthquakes"];

  var DRAW_ORDER = [
    "provinces", "districts", "units",
    "radar", "weather", "airquality", "sea", "flood", "poi", "emergency", "transport",
    "transit", "izmir", "planes", "emsc", "events", "satellites", "traffic", "earthquakes"
  ];

  var state = {
    map: null,
    manifest: null,
    manifestAt: 0,
    data: {},
    stamps: {},
    meta: {},
    errors: {},
    enabled: {},
    hitIds: null,
    theme: "dark",
    popup: null,
    booted: false,
    styleReady: false,
    toastTimer: null,
    loading: {},
    unitToken: 0,
    unitsTimer: null,
    radar: { frames: [], index: 0, timer: null, host: null, mode: null, token: 0 },
    sat: { records: [], timer: null, mode: null }
  };

  /* ---------- küçük yardımcılar ---------- */

  function $(id) { return document.getElementById(id); }

  function fetchJSON(url) {
    return fetch(url, { cache: "no-store" }).then(function (response) {
      if (!response.ok) throw new Error("HTTP " + response.status);
      return response.json();
    });
  }

  function toast(message, ms) {
    var box = $("toast");
    if (!box) return;
    box.textContent = message;
    box.hidden = false;
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function () { box.hidden = true; }, ms || 4200);
  }

  function prefersReducedMotion() {
    return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }

  // Hareket azaltma açıksa uçuş animasyonu yerine doğrudan konuma atla.
  function moveMap(options) {
    if (!state.map) return;
    if (prefersReducedMotion()) {
      var target = {};
      if (options.center) target.center = options.center;
      if (options.zoom != null) target.zoom = options.zoom;
      state.map.jumpTo(target);
    } else {
      state.map.flyTo(options);
    }
  }

  function sourceOf(id) {
    var sources = (state.manifest && state.manifest.sources) || [];
    for (var i = 0; i < sources.length; i++) {
      if (sources[i].id === id) return sources[i];
    }
    return null;
  }

  function layerOf(id) {
    for (var i = 0; i < CFG.LAYERS.length; i++) {
      if (CFG.LAYERS[i].id === id) return CFG.LAYERS[i];
    }
    return null;
  }

  function fmtNum(value, digits) {
    if (value == null || !isFinite(value)) return "—";
    return Number(value).toLocaleString("tr-TR", {
      minimumFractionDigits: digits == null ? 1 : digits,
      maximumFractionDigits: digits == null ? 1 : digits
    });
  }

  function fmtDate(iso) {
    var t = Date.parse(iso);
    if (!isFinite(t)) return "—";
    try {
      return new Intl.DateTimeFormat("tr-TR", {
        timeZone: TZ, day: "2-digit", month: "long", year: "numeric"
      }).format(new Date(t));
    } catch (e) { return iso; }
  }

  function magColor(magnitude) {
    if (magnitude == null || !isFinite(magnitude)) return "#93a4bd";
    if (magnitude < 2) return "#93a4bd";
    if (magnitude < 3) return "#e8c547";
    if (magnitude < 4) return "#ff9f43";
    if (magnitude < 5) return "#ff5a5a";
    return "#d02a3c";
  }

  /* ---------- harita ---------- */

  function initMap() {
    var map = new maplibregl.Map({
      container: "map",
      style: CFG.MAP_STYLES[state.theme],
      center: CFG.MAP_CENTER,
      zoom: CFG.MAP_ZOOM,
      minZoom: 3,
      maxZoom: 13,
      renderWorldCopies: false,
      attributionControl: false,
      dragRotate: false
    });
    state.map = map;
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");

    map.on("error", function (event) {
      var message = event && event.error && (event.error.message || String(event.error));
      // Katman kapatma ve gezinme sırasında iptal edilen istekler hata değildir.
      if (!message || /abort/i.test(message)) return;
      state.errors.map = message;
      console.warn("harita:", message);
    });

    map.on("load", onStyleReady);
    map.on("style.load", onStyleReady);

    // OpenFreeMap sprite'ında bulunmayan görseller (ör. "circle-11") için
    // yerel yedek üretilir: uyarı susar, sembol metinleri görünür kalır.
    map.on("styleimagemissing", function (event) {
      var id = event && event.id;
      if (!id || map.hasImage(id)) return;
      var canvas = document.createElement("canvas");
      var ctx;
      if (id === "circle-11") {
        canvas.width = 16;
        canvas.height = 16;
        ctx = canvas.getContext("2d");
        ctx.beginPath();
        ctx.arc(8, 8, 3.2, 0, Math.PI * 2);
        ctx.fillStyle = "#cbd5e1";
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = "rgba(5,10,20,0.75)";
        ctx.stroke();
      } else {
        // Bilinmeyen desen/simge: saydam tut, metin ve diğer katmanlar bozulmasın.
        canvas.width = 1;
        canvas.height = 1;
        ctx = canvas.getContext("2d");
      }
      try { map.addImage(id, ctx.getImageData(0, 0, canvas.width, canvas.height)); } catch (e) {}
    });

    map.on("click", onMapClick);
    map.on("moveend", function () {
      clearTimeout(state.unitsTimer);
      state.unitsTimer = setTimeout(refreshUnits, 350);
    });
    map.on("mousemove", onHover);
  }

  function onStyleReady() {
    state.styleReady = true;
    ensurePlaneIcon();
    renderAllLayers();
    updateSatellitePositions();
    if (state.enabled.units) refreshUnits();
  }

  function mapFont() {
    try {
      var layers = state.map.getStyle().layers || [];
      for (var i = 0; i < layers.length; i++) {
        var font = layers[i].layout && layers[i].layout["text-font"];
        if (Array.isArray(font) && font.length) return font;
      }
    } catch (e) { /* stil hazır değilse varsayılana düş */ }
    return ["Noto Sans Regular"];
  }

  function renderAllLayers() {
    if (!state.map || !state.styleReady) return;
    // Katman kümesi değişebilir; hover/click için tutulan kimlik listesi
    // burada geçersiz kılınır, bir sonraki olayda yeniden hesaplanır.
    state.hitIds = null;
    DRAW_ORDER.forEach(function (id) {
      var layer = layerOf(id);
      if (!layer) return;
      try {
        applyLayer(layer);
      } catch (err) {
        state.errors["layer:" + id] = String((err && err.message) || err);
        console.warn("katman çizilemedi:", id, err && err.message);
      }
    });
    state.errors.lastRender = Date.now();
  }

  function requestRender() {
    if (state.styleReady) renderAllLayers();
  }

  function removeLayer(id) {
    try { if (state.map.getLayer(id)) state.map.removeLayer(id); } catch (e) {}
  }

  function removeSourceAndLayers(sourceId) {
    var map = state.map;
    if (!map) return;
    var layers = [];
    try { layers = map.getStyle().layers || []; } catch (e) { return; }
    layers.forEach(function (item) {
      if (item.source === sourceId) removeLayer(item.id);
    });
    try { if (map.getSource(sourceId)) map.removeSource(sourceId); } catch (e) {}
  }

  function applyLayer(layer) {
    var map = state.map;
    if (!map || !state.styleReady) return;

    if (layer.kind === "radar") {
      syncRadar();
      return;
    }

    if (layer.kind === "satellites" && !state.enabled[layer.id]) stopSatTimer();

    removeSourceAndLayers("src-" + layer.id);
    var data = state.data[layer.id];
    if (!state.enabled[layer.id] || !data || !data.features) return;
    if (layer.kind === "planes") ensurePlaneIcon();

    try {
      map.addSource("src-" + layer.id, { type: "geojson", data: data });
      layerSpecs(layer).forEach(function (spec) {
        if (!map.getLayer(spec.id)) map.addLayer(spec);
      });
    } catch (err) {
      state.errors["layer:" + layer.id] = String((err && err.message) || err);
      console.warn("katman eklenemedi:", layer.id, err && err.message);
      return;
    }

    if (layer.kind === "satellites") {
      updateSatellitePositions();
      startSatTimer();
    }
  }

  function layerSpecs(layer) {
    var source = "src-" + layer.id;
    var id = layer.id;
    var font = mapFont();

    if (layer.kind === "quakes") {
      return [{
        id: id + "-c", type: "circle", source: source, minzoom: 3.2,
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["coalesce", ["get", "magnitude"], 1],
            1, 3.2, 2, 5, 3, 7, 4, 10, 5, 13, 7, 19],
          "circle-color": ["step", ["coalesce", ["get", "magnitude"], 0],
            "#93a4bd", 2, "#e8c547", 3, "#ff9f43", 4, "#ff5a5a", 5, "#d02a3c"],
          "circle-opacity": 0.86,
          "circle-stroke-width": 1,
          "circle-stroke-color": "rgba(5,10,20,0.85)"
        }
      }, {
        id: id + "-halo", type: "circle", source: source, minzoom: 3.2,
        filter: [">=", ["coalesce", ["get", "magnitude"], 0], 4],
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["coalesce", ["get", "magnitude"], 4], 4, 16, 7, 30],
          "circle-color": "rgba(255,90,90,0.10)",
          "circle-stroke-width": 1,
          "circle-stroke-color": "rgba(255,90,90,0.28)"
        }
      }];
    }

    if (layer.kind === "events") {
      return [{
        id: id + "-c", type: "circle", source: source, minzoom: 3.5,
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 3.5, 5, 8, 8.5],
          "circle-color": ["match", ["get", "category"],
            "wildfires", "#ff7a45",
            "volcanoes", "#ff5a5a",
            "severeStorms", "#60a5fa",
            "floods", "#22d3ee",
            "drought", "#d4a373",
            "dustHaze", "#c9b458",
            "#a3a3a3"],
          "circle-opacity": 0.9,
          "circle-stroke-width": 1.2,
          "circle-stroke-color": "rgba(5,10,20,0.8)"
        }
      }];
    }

    if (layer.kind === "weather") {
      return [{
        id: id + "-c", type: "circle", source: source,
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 3, 3, 6, 5.5, 9, 9],
          "circle-color": ["interpolate", ["linear"], ["coalesce", ["get", "temperature"], 15],
            -10, "#4f8cff", 0, "#64b5ff", 10, "#6fd3b3", 20, "#ffd166", 30, "#ff8a5c", 40, "#ff5a5a"],
          "circle-opacity": 0.9,
          "circle-stroke-width": 1,
          "circle-stroke-color": "rgba(5,10,20,0.55)"
        }
      }, {
        id: id + "-t", type: "symbol", source: source, minzoom: 6.7,
        layout: {
          "text-field": ["concat", ["to-string", ["round", ["coalesce", ["get", "temperature"], 0]]], "°"],
          "text-font": font,
          "text-size": ["interpolate", ["linear"], ["zoom"], 4.4, 9, 7, 12],
          "text-allow-overlap": true,
          "text-ignore-placement": true
        },
        paint: { "text-color": "#08111f" }
      }];
    }

    if (layer.kind === "air") {
      return [{
        id: id + "-c", type: "circle", source: source, minzoom: 4.4,
        paint: {
          "circle-radius": 10,
          "circle-color": ["step", ["coalesce", ["get", "aqi"], 0],
            "#4ade80", 20, "#e8c547", 40, "#ff9f43", 60, "#ff5a5a", 80, "#b06bff", 100, "#7f1d1d"],
          "circle-opacity": 0.82,
          "circle-stroke-width": 1,
          "circle-stroke-color": "rgba(5,10,20,0.6)"
        }
      }, {
        id: id + "-t", type: "symbol", source: source, minzoom: 5.2,
        layout: {
          "text-field": ["to-string", ["coalesce", ["get", "aqi"], 0]],
          "text-font": font,
          "text-size": 9,
          "text-allow-overlap": true
        },
        paint: { "text-color": "#08111f" }
      }];
    }

    if (layer.kind === "sea") {
      return [{
        id: id + "-c", type: "circle", source: source, minzoom: 4.2,
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 4, 4, 7, 7],
          "circle-color": ["interpolate", ["linear"], ["coalesce", ["get", "wave_height"], 0],
            0, "#7dd3fc", 1, "#38bdf8", 2, "#0ea5e9", 4, "#1d4ed8"],
          "circle-opacity": 0.88,
          "circle-stroke-width": 1,
          "circle-stroke-color": "rgba(5,10,20,0.55)"
        }
      }, {
        id: id + "-t", type: "symbol", source: source, minzoom: 6.4,
        layout: {
          "text-field": ["concat", ["to-string", ["coalesce", ["get", "wave_height"], 0]], "m"],
          "text-font": font,
          "text-size": 10,
          "text-offset": [0, 1.1],
          "text-anchor": "top"
        },
        paint: {
          "text-color": "#bfe3ff",
          "text-halo-color": "rgba(5,10,20,0.9)",
          "text-halo-width": 1
        }
      }];
    }

    if (layer.kind === "flood") {
      return [{
        id: id + "-c", type: "circle", source: source, minzoom: 4.2,
        paint: {
          "circle-radius": 5,
          "circle-color": "#60a5fa",
          "circle-opacity": 0.85,
          "circle-stroke-width": 1,
          "circle-stroke-color": "rgba(96,165,250,0.35)"
        }
      }, {
        id: id + "-t", type: "symbol", source: source, minzoom: 6.4,
        layout: {
          "text-field": ["to-string", ["round", ["coalesce", ["get", "discharge"], 0]]],
          "text-font": font,
          "text-size": 9.5,
          "text-offset": [0, 1.1],
          "text-anchor": "top"
        },
        paint: {
          "text-color": "#c7e2ff",
          "text-halo-color": "rgba(5,10,20,0.9)",
          "text-halo-width": 1
        }
      }];
    }

    if (layer.kind === "planes") {
      return [{
        id: id + "-i", type: "symbol", source: source,
        layout: {
          "icon-image": "plane-symbol",
          "icon-size": ["interpolate", ["linear"], ["zoom"], 4, 0.18, 7, 0.3, 10, 0.52],
          "icon-rotate": ["coalesce", ["get", "track"], 0],
          "icon-rotation-alignment": "map",
          "icon-allow-overlap": true,
          "icon-ignore-placement": true
        },
        paint: {
          "icon-color": "#8cc8ff",
          "icon-halo-width": 0.6,
          "icon-halo-color": "rgba(5,10,20,0.75)"
        }
      }, {
        id: id + "-t", type: "symbol", source: source, minzoom: 7.2,
        layout: {
          "text-field": ["coalesce", ["get", "callsign"], ""],
          "text-font": font,
          "text-size": 10,
          "text-offset": [0, 1.2],
          "text-anchor": "top"
        },
        paint: {
          "text-color": "#b9d7f7",
          "text-halo-color": "rgba(5,10,20,0.9)",
          "text-halo-width": 1
        }
      }];
    }

    if (layer.kind === "satellites") {
      return [{
        id: id + "-c", type: "circle", source: source,
        paint: {
          "circle-radius": ["case", ["==", ["get", "highlight"], true], 7, 5],
          "circle-color": ["case", ["==", ["get", "highlight"], true], "#ffd166", "#c9a227"],
          "circle-opacity": 0.95,
          "circle-stroke-width": 1,
          "circle-stroke-color": "rgba(5,10,20,0.6)"
        }
      }, {
        id: id + "-t", type: "symbol", source: source, minzoom: 4.2,
        layout: {
          "text-field": ["get", "label"],
          "text-font": font,
          "text-size": 10,
          "text-offset": [0, 1],
          "text-anchor": "top",
          "text-allow-overlap": true
        },
        paint: {
          "text-color": "#ffe2a1",
          "text-halo-color": "rgba(5,10,20,0.9)",
          "text-halo-width": 1.2
        }
      }];
    }

    if (layer.kind === "traffic") {
      return [{
        id: id + "-c", type: "circle", source: source,
        paint: {
          "circle-radius": 14,
          "circle-color": "rgba(255,159,67,0.18)",
          "circle-stroke-width": 1.5,
          "circle-stroke-color": "#ff9f43"
        }
      }, {
        id: id + "-t", type: "symbol", source: source,
        layout: {
          "text-field": ["to-string", ["coalesce", ["get", "index"], 0]],
          "text-font": font,
          "text-size": 11,
          "text-allow-overlap": true
        },
        paint: { "text-color": "#ffd2a1" }
      }];
    }

    if (layer.kind === "transit") {
      return [{
        id: id + "-c", type: "circle", source: source, minzoom: 5,
        paint: {
          "circle-radius": 3.4,
          "circle-color": layer.color,
          "circle-opacity": 0.8,
          "circle-stroke-width": 0.5,
          "circle-stroke-color": "rgba(5,10,20,0.6)"
        }
      }];
    }

    if (layer.kind === "poi") {
      return [{
        id: id + "-c", type: "circle", source: source, minzoom: 5,
        paint: {
          "circle-radius": 4,
          "circle-color": "rgba(148,163,184,0.75)",
          "circle-stroke-width": 0.5,
          "circle-stroke-color": "rgba(5,10,20,0.6)"
        }
      }];
    }

    if (layer.kind === "facility") {
      return [{
        id: id + "-c", type: "circle", source: source, minzoom: 6,
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 6, 3, 10, 5.5, 13, 8],
          "circle-color": colorMatch(layer.colors, "#94a3b8"),
          "circle-opacity": 0.92,
          "circle-stroke-width": 1.2,
          "circle-stroke-color": "rgba(5,10,20,0.7)"
        }
      }, {
        id: id + "-t", type: "symbol", source: source, minzoom: 11,
        layout: {
          "text-field": ["coalesce", ["get", "name"], ""],
          "text-font": font,
          "text-size": 10,
          "text-offset": [0, 1.2],
          "text-anchor": "top"
        },
        paint: {
          "text-color": "#dbeafe",
          "text-halo-color": "rgba(5,10,20,0.92)",
          "text-halo-width": 1.1
        }
      }];
    }

    if (layer.kind === "admin") {
      if (layer.level === "province") {
        return [{
          id: id + "-c", type: "circle", source: source, minzoom: 3.4,
          paint: {
            "circle-radius": ["interpolate", ["linear"], ["zoom"], 4, 3.2, 7, 6.5],
            "circle-color": "#93c5fd",
            "circle-opacity": 0.9,
            "circle-stroke-width": 1.2,
            "circle-stroke-color": "rgba(5,10,20,0.75)"
          }
        }, {
          id: id + "-t", type: "symbol", source: source, minzoom: 4.4, maxzoom: 8.4,
          layout: {
            "text-field": ["get", "name"],
            "text-font": font,
            "text-size": ["interpolate", ["linear"], ["zoom"], 4.5, 10, 7, 13],
            "text-offset": [0, 1.15],
            "text-anchor": "top"
          },
          paint: {
            "text-color": "#dbeafe",
            "text-halo-color": "rgba(5,10,20,0.92)",
            "text-halo-width": 1.2
          }
        }];
      }
      if (layer.level === "district") {
        return [{
          id: id + "-c", type: "circle", source: source, minzoom: 5.8,
          paint: {
            "circle-radius": ["interpolate", ["linear"], ["zoom"], 6, 2.4, 9, 4.2],
            "circle-color": "#7dd3fc",
            "circle-opacity": 0.88,
            "circle-stroke-width": 1,
            "circle-stroke-color": "rgba(5,10,20,0.65)"
          }
        }, {
          id: id + "-t", type: "symbol", source: source, minzoom: 7.3, maxzoom: 10.4,
          layout: {
            "text-field": ["get", "name"],
            "text-font": font,
            "text-size": ["interpolate", ["linear"], ["zoom"], 7.3, 9, 9.5, 11.5],
            "text-offset": [0, 1.1],
            "text-anchor": "top"
          },
          paint: {
            "text-color": "#d7f0ff",
            "text-halo-color": "rgba(5,10,20,0.92)",
            "text-halo-width": 1.1
          }
        }];
      }
      return [{
        id: id + "-c", type: "circle", source: source, minzoom: 8.8,
        paint: {
          "circle-radius": ["interpolate", ["linear"],
            ["coalesce", ["get", "population"], 0],
            0, 2.2, 1000, 3.2, 10000, 5.2, 100000, 7.5],
          "circle-color": ["match", ["get", "kind"], "m", "#fbbf24", "k", "#86efac", "#fbbf24"],
          "circle-opacity": 0.82,
          "circle-stroke-width": 0.8,
          "circle-stroke-color": "rgba(5,10,20,0.65)"
        }
      }, {
        id: id + "-t", type: "symbol", source: source, minzoom: 11.2,
        layout: {
          "text-field": ["get", "name"],
          "text-font": font,
          "text-size": ["interpolate", ["linear"], ["zoom"], 11.2, 9, 13, 11],
          "text-offset": [0, 1],
          "text-anchor": "top"
        },
        paint: {
          "text-color": "#fff3cd",
          "text-halo-color": "rgba(5,10,20,0.92)",
          "text-halo-width": 1
        }
      }];
    }

    return [];
  }

  function colorMatch(colors, fallback) {
    var expr = ["match", ["get", "kind"]];
    Object.keys(colors || {}).forEach(function (key) {
      expr.push(key, colors[key]);
    });
    expr.push(fallback);
    return expr;
  }

  function ensurePlaneIcon() {
    var map = state.map;
    if (!map || map.hasImage("plane-symbol")) return;
    var size = 64;
    var canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    var ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.translate(size / 2, size / 2);
    ctx.beginPath();
    // Kuzeye bakan sade uçak silueti; haritada track kadar döner.
    ctx.moveTo(0, -26);
    ctx.lineTo(5, -6);
    ctx.lineTo(24, 4);
    ctx.lineTo(24, 10);
    ctx.lineTo(5, 4);
    ctx.lineTo(4, 18);
    ctx.lineTo(12, 26);
    ctx.lineTo(12, 30);
    ctx.lineTo(0, 26);
    ctx.lineTo(-12, 30);
    ctx.lineTo(-12, 26);
    ctx.lineTo(-4, 18);
    ctx.lineTo(-5, 4);
    ctx.lineTo(-24, 10);
    ctx.lineTo(-24, 4);
    ctx.lineTo(-5, -6);
    ctx.closePath();
    ctx.fill();
    map.addImage("plane-symbol", ctx.getImageData(0, 0, size, size), { sdf: true });
  }

  // Sorgulanabilir katman kimlikleri yalnızca katman kümesi değişince
  // yenilenir; mousemove sırasında 19 katmanın tanımını yeniden taramaz.
  function interactiveLayerIds() {
    if (state.hitIds) return state.hitIds;
    var ids = [];
    CFG.LAYERS.forEach(function (layer) {
      if (!state.enabled[layer.id] || !state.data[layer.id]) return;
      layerSpecs(layer).forEach(function (spec) {
        if (state.map.getLayer(spec.id)) ids.push(spec.id);
      });
    });
    state.hitIds = ids;
    return ids;
  }

  var lastHover = 0;
  function onHover(event) {
    var now = Date.now();
    if (now - lastHover < 80) return;
    lastHover = now;
    var ids = interactiveLayerIds();
    if (!ids.length) return;
    var hits = state.map.queryRenderedFeatures(event.point, { layers: ids });
    state.map.getCanvas().style.cursor = hits.length ? "pointer" : "";
  }

  /* ---------- radar ---------- */

  function radarTileUrl(frame) {
    var host = state.radar.host || "https://tilecache.rainviewer.com";
    return host + frame.path + "/256/{z}/{x}/{y}/2/1_1.png";
  }

  function radarBeforeId() {
    var layers = state.map.getStyle().layers || [];
    for (var i = 0; i < layers.length; i++) {
      if (layers[i].type === "symbol") return layers[i].id;
    }
    return undefined;
  }

  function stopRadarTimer() {
    if (state.radar.timer) {
      clearInterval(state.radar.timer);
      state.radar.timer = null;
    }
  }

  function startRadarTimer() {
    var radar = state.radar;
    if (!state.map.getSource("src-radar") || radar.frames.length < 2) return;
    stopRadarTimer();
    // Hareket azaltma açıksa animasyon çalışmaz; en güncel kare sabit kalır.
    if (prefersReducedMotion()) {
      radar.index = radar.frames.length - 1;
      try {
        state.map.getSource("src-radar").setTiles([radarTileUrl(radar.frames[radar.index])]);
      } catch (e) {}
      return;
    }
    // Gizli sekmede kare değiştirmenin anlamı yok; görünür olunca devam eder.
    if (document.hidden) return;
    radar.timer = setInterval(function () {
      var source = state.map.getSource("src-radar");
      if (!source || !radar.frames.length) return;
      radar.index = (radar.index + 1) % radar.frames.length;
      try {
        source.setTiles([radarTileUrl(radar.frames[radar.index])]);
      } catch (e) {}
    }, 750);
  }

  function syncRadar() {
    var map = state.map;
    var radar = state.radar;
    if (!map || !state.styleReady) return;

    if (!state.enabled.radar || !radar.frames.length) {
      radar.token++;
      stopRadarTimer();
      removeSourceAndLayers("src-radar");
      return;
    }

    // Kaynak zaten duruyorsa animasyonu sıfırlama; yalnızca zamanlayıcıyı tamamla.
    if (map.getSource("src-radar") && map.getLayer("radar-r")) {
      if (!radar.timer) startRadarTimer();
      return;
    }

    stopRadarTimer();
    removeSourceAndLayers("src-radar");
    if (radar.index >= radar.frames.length) radar.index = 0;

    try {
      map.addSource("src-radar", {
        type: "raster",
        tiles: [radarTileUrl(radar.frames[radar.index])],
        tileSize: 256,
        // RainViewer döşemeleri en fazla z7 üretir; üstünde son kare büyütülür.
        maxzoom: 7,
        attribution: "RainViewer"
      });
      map.addLayer({
        id: "radar-r", type: "raster", source: "src-radar",
        paint: { "raster-opacity": 0.55, "raster-fade-duration": 0 }
      }, radarBeforeId());
    } catch (err) {
      state.errors.radar = String((err && err.message) || err);
      return;
    }
    startRadarTimer();
  }

  function radarFromArchive(json) {
    var radar = state.radar;
    radar.host = json.host || radar.host;
    var frames = [];
    (json.frames || []).forEach(function (frame) {
      if (frame && frame.path && isFinite(frame.time)) {
        frames.push({ time: frame.time, path: frame.path });
      }
    });
    if (frames.length) {
      radar.frames = frames;
      radar.mode = "arşiv";
      state.meta.radar = {
        loadedAt: Date.now(),
        count: frames.length,
        mode: "arşiv",
        lastSuccess: (state.meta.radar || {}).lastSuccess
      };
    }
    if (!state.enabled.radar) {
      renderLayerPanel();
      return;
    }
    requestRender();
    renderLayerPanel();
    fetchRadarLive();
  }

  function fetchRadarLive() {
    if (!state.enabled.radar) return;
    var token = ++state.radar.token;
    var controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, 6000) : null;

    fetch("https://api.rainviewer.com/public/weather-maps.json", {
      cache: "no-store",
      signal: controller ? controller.signal : undefined
    }).then(function (response) {
      if (!response.ok) throw new Error("HTTP " + response.status);
      return response.json();
    }).then(function (json) {
      if (timer) clearTimeout(timer);
      if (token !== state.radar.token) return;
      var past = json && json.radar && json.radar.past;
      if (!Array.isArray(past) || !past.length) throw new Error("radar karesi yok");
      var frames = [];
      past.slice(-13).forEach(function (frame) {
        if (frame && frame.path && isFinite(frame.time)) {
          frames.push({ time: frame.time, path: frame.path });
        }
      });
      if (!frames.length) throw new Error("geçerli kare yok");
      state.radar.frames = frames;
      state.radar.host = json.host || state.radar.host;
      state.radar.mode = "canlı";
      state.radar.index = 0;
      state.meta.radar = {
        loadedAt: Date.now(),
        count: frames.length,
        mode: "canlı",
        lastSuccess: new Date().toISOString()
      };
      if (state.enabled.radar) requestRender();
      renderLayerPanel();
    }).catch(function (err) {
      if (timer) clearTimeout(timer);
      console.warn("RainViewer canlı alınamadı, arşiv kalıyor:", err.message);
    });
  }

  /* ---------- uydular ---------- */

  function parseTle(text) {
    var lines = String(text || "").split(/\r?\n/);
    var out = [];
    for (var i = 1; i < lines.length; i++) {
      var line1 = lines[i];
      var line2 = lines[i + 1];
      if (line1 && line2 && line1.charAt(0) === "1" && line2.charAt(0) === "2") {
        out.push({
          name: (lines[i - 1] || "").trim(),
          line1: line1.trim(),
          line2: line2.trim()
        });
        i++;
      }
    }
    return out;
  }

  function hydrateSatellites(archive) {
    var items = (archive && archive.satellites) || [];
    if (items.length) setSatelliteRecords(items, "arşiv");
    // Katman kapalıyken konum hesabı yapılmaz; boş bir koleksiyon bırakılır ki
    // kullanıcı açtığında dosya yeniden indirilmesin.
    if (!state.data.satellites || !state.data.satellites.features) {
      state.data.satellites = { type: "FeatureCollection", features: [] };
    }
    fetchLiveTle();
  }

  function fetchLiveTle() {
    var controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, 8000) : null;

    fetch("https://celestrak.org/NORAD/elements/gp.php?GROUP=stations&FORMAT=tle", {
      cache: "no-store",
      signal: controller ? controller.signal : undefined
    }).then(function (response) {
      if (!response.ok) throw new Error("HTTP " + response.status);
      return response.text();
    }).then(function (text) {
      if (timer) clearTimeout(timer);
      var list = parseTle(text);
      if (!list.length) throw new Error("TLE boş");
      setSatelliteRecords(list, "canlı");
    }).catch(function (err) {
      if (timer) clearTimeout(timer);
      console.warn("CelesTrak TLE alınamadı, arşiv kalıyor:", err.message);
    });
  }

  function stopSatTimer() {
    if (state.sat.timer) {
      clearInterval(state.sat.timer);
      state.sat.timer = null;
    }
  }

  function startSatTimer() {
    if (state.sat.timer || !state.sat.records.length || document.hidden) return;
    if (!state.enabled.satellites) return;
    state.sat.timer = setInterval(updateSatellitePositions, 1000);
  }

  function setSatelliteRecords(list, mode) {
    if (!window.satellite) {
      console.warn("satellite.js yüklenemedi; uydu katmanı devre dışı.");
      return;
    }
    var records = [];
    list.forEach(function (item) {
      try {
        var record = window.satellite.twoline2satrec(item.line1, item.line2);
        if (record && !record.error) {
          records.push({ name: item.name, rec: record, line1: item.line1 });
        }
      } catch (e) { /* bozuk TLE atlanır */ }
    });
    if (!records.length) return;
    state.sat.records = records;
    state.sat.mode = mode;
    state.meta.satellites = { loadedAt: Date.now(), count: records.length, mode: mode };
    updateSatellitePositions();
    startSatTimer();
    renderLayerPanel();
  }

  function tleEpochIso(line1) {
    // TLE 1. satır, 19-32: YYDDD.DDDDDDDD (UTC).
    try {
      var raw = line1.slice(18, 32).trim();
      var yy = parseInt(raw.slice(0, 2), 10);
      var dayOfYear = parseFloat(raw.slice(2));
      if (!isFinite(yy) || !isFinite(dayOfYear)) return null;
      var year = yy < 57 ? 2000 + yy : 1900 + yy;
      var ms = Date.UTC(year, 0, 1) + (dayOfYear - 1) * 86400000;
      return new Date(ms).toISOString();
    } catch (e) { return null; }
  }

  function updateSatellitePositions() {
    var map = state.map;
    if (!map || !state.styleReady || !state.sat.records.length || !state.enabled.satellites) return;
    var now = new Date();
    var gmst = window.satellite.gstime(now);
    var features = [];
    state.sat.records.forEach(function (item) {
      try {
        var pv = window.satellite.propagate(item.rec, now);
        if (!pv || !pv.position) return;
        var geo = window.satellite.eciToGeodetic(pv.position, gmst);
        var lon = window.satellite.degreesLong(geo.longitude);
        var lat = window.satellite.degreesLat(geo.latitude);
        if (!isFinite(lon) || !isFinite(lat) || Math.abs(lat) > 85) return;
        var speed = Math.sqrt(
          pv.velocity.x * pv.velocity.x +
          pv.velocity.y * pv.velocity.y +
          pv.velocity.z * pv.velocity.z
        );
        features.push({
          type: "Feature",
          geometry: { type: "Point", coordinates: [lon, lat] },
          properties: {
            label: item.name || "uydu",
            name: item.name,
            height: Math.round(geo.height),
            velocity: Math.round(speed * 100) / 100,
            highlight: /ISS|ZARYA/i.test(item.name),
            tle_epoch: tleEpochIso(item.line1),
            updated_at: now.toISOString(),
            source: "CelesTrak",
            url: "https://celestrak.org/NORAD/elements/gp.php?GROUP=stations&FORMAT=tle"
          }
        });
      } catch (e) { /* konum hatası o uyduyu atlar */ }
    });
    var collection = { type: "FeatureCollection", features: features };
    state.data.satellites = collection;
    var source = map.getSource("src-satellites");
    if (source) source.setData(collection);
    else requestRender();
  }

  /* ---------- veri yükleme ---------- */

  function countOf(layer, json) {
    if (!json) return 0;
    if (layer.id === "traffic") return (json.history || []).length || (json.features ? json.features.length : 0);
    if (layer.id === "radar") return (json.frames || []).length;
    if (json.features) return json.features.length;
    if (layer.id === "satellites" && json.satellites) return json.satellites.length;
    if (layer.id === "tcmb" && json.rates) return Object.keys(json.rates).length;
    if (layer.id === "izmir") return json.count || (json.datasets ? json.datasets.length : 0);
    if (layer.id === "gazete") {
      var total = 0;
      (json.sections || []).forEach(function (section) {
        total += (section.items || []).length;
      });
      return total;
    }
    return json.count || 0;
  }

  function afterLoad(layer, json) {
    if (layer.id === "satellites") hydrateSatellites(json);
    if (layer.id === "radar") radarFromArchive(json);
    if (layer.id === "earthquakes" || layer.id === "tcmb" || layer.id === "gazete") renderTabs();
  }

  function loadStaticLayer(layer) {
    if (!SET) {
      state.errors["data:" + layer.id] = "yerleşim dizini yüklenemedi";
      return Promise.resolve();
    }
    if (layer.level === "unit") {
      refreshUnits();
      return Promise.resolve();
    }
    if (state.loading[layer.id]) return state.loading[layer.id];
    var promise = SET.ensureCore()
      .then(function () { return SET.featuresFor(layer.level); })
      .then(function (collection) {
        state.data[layer.id] = collection;
        state.meta[layer.id] = { loadedAt: Date.now(), count: collection.features.length };
        delete state.errors["data:" + layer.id];
        requestRender();
        renderLayerPanel();
      })
      .catch(function (err) {
        state.errors["data:" + layer.id] = err.message;
        console.warn("yerleşim katmanı okunamadı:", layer.id, err.message);
        renderLayerPanel();
      });
    state.loading[layer.id] = promise;
    promise.then(function () { delete state.loading[layer.id]; });
    return promise;
  }

  function bboxIntersects(a, b) {
    return !(a[2] < b[0] || a[0] > b[2] || a[3] < b[1] || a[1] > b[3]);
  }

  function updateUnitsSource() {
    var map = state.map;
    if (!map || !state.styleReady) return;
    var source = map.getSource("src-units");
    if (source && map.getLayer("units-c")) {
      source.setData(state.data.units);
    } else {
      applyLayer(layerOf("units"));
    }
  }

  function refreshUnits() {
    var layer = layerOf("units");
    if (!layer || !SET || !state.map || !state.styleReady) return;
    if (!state.enabled.units) return;

    var map = state.map;
    if (map.getZoom() < UNITS_MIN_ZOOM) {
      if (state.data.units && state.data.units.features.length) {
        state.data.units = { type: "FeatureCollection", features: [] };
        state.meta.units = { loadedAt: Date.now(), count: 0 };
        updateUnitsSource();
        renderLayerPanel();
      }
      return;
    }

    var token = ++state.unitToken;
    SET.ensureCore().then(function (core) {
      if (token !== state.unitToken) return;
      var bounds = map.getBounds();
      var box = [
        bounds.getWest() - 0.35, bounds.getSouth() - 0.25,
        bounds.getEast() + 0.35, bounds.getNorth() + 0.25
      ];
      var center = map.getCenter();
      var picks = core.provinces.filter(function (province) {
        return province.bbox && bboxIntersects(province.bbox, box);
      });
      picks.sort(function (a, b) {
        var ad = Math.pow(a.lon - center.lng, 2) + Math.pow(a.lat - center.lat, 2);
        var bd = Math.pow(b.lon - center.lng, 2) + Math.pow(b.lat - center.lat, 2);
        return ad - bd;
      });
      picks = picks.slice(0, UNITS_MAX_PROVINCES);
      return Promise.all(picks.map(function (province) { return SET.unitsFor(province.plate); }))
        .then(function (collections) {
          if (token !== state.unitToken) return;
          var features = [];
          collections.forEach(function (collection) {
            collection.features.forEach(function (feature) {
              var coords = feature.geometry && feature.geometry.coordinates;
              if (!coords) return;
              if (coords[0] < box[0] || coords[0] > box[2]) return;
              if (coords[1] < box[1] || coords[1] > box[3]) return;
              features.push(feature);
            });
          });
          if (features.length > 15000) features = features.slice(0, 15000);
          state.data.units = {
            type: "FeatureCollection",
            updated_at: SET.generatedAt(),
            features: features
          };
          state.meta.units = { loadedAt: Date.now(), count: features.length };
          delete state.errors["data:units"];
          updateUnitsSource();
          renderLayerPanel();
        });
    }).catch(function (err) {
      state.errors["data:units"] = err.message;
      console.warn("mahalle katmanı okunamadı:", err.message);
    });
  }

  function loadLayer(layer) {
    if (layer.static) return loadStaticLayer(layer);
    if (!layer.file) return Promise.resolve();
    return fetchJSON(DATA_DIR + layer.file + "?t=" + Date.now()).then(function (json) {
      if (!json) throw new Error("boş yanıt");
      var source = sourceOf(layer.sourceId || layer.id);
      state.data[layer.id] = json;
      state.meta[layer.id] = {
        loadedAt: Date.now(),
        count: countOf(layer, json),
        lastSuccess: source ? source.last_success : null
      };
      delete state.errors["data:" + layer.id];
      afterLoad(layer, json);
      requestRender();
      renderLayerPanel();
      renderTabs();
    }).catch(function (err) {
      state.errors["data:" + layer.id] = err.message;
      console.warn("katman okunamadı:", layer.id, err.message);
      renderLayerPanel();
    });
  }

  function loadManifest(isBoot) {
    return fetchJSON(DATA_DIR + "manifest.json?t=" + Date.now()).then(function (manifest) {
      state.manifest = manifest;
      state.manifestAt = Date.now();
      renderLayerPanel();
      refreshHealth();

      var pending = [];
      var queued = {};

      function queue(layer, source) {
        if (!layer || !layer.file || queued[layer.id] || !source || !source.active) return;
        queued[layer.id] = true;
        pending.push(loadLayer(layer));
      }

      CFG.LAYERS.forEach(function (layer) {
        var source = sourceOf(layer.sourceId);
        // Kaynak geçici olarak yoksa katmanı zorla kapatma; kullanıcı tercihi
        // korunur ve kaynak dönünce katman kendiliğinden yüklenir.
        if (!source || !source.active) return;
        if (!state.enabled[layer.id]) return;
        if (state.stamps[layer.sourceId] !== source.last_success || !state.data[layer.id]) {
          state.stamps[layer.sourceId] = source.last_success;
          queue(layer, source);
        }
      });

      // Alt paneldeki deprem listesi katman kapalı olsa da dolu kalsın.
      DOCK_LAYERS.forEach(function (id) {
        if (!state.data[id]) queue(layerOf(id), sourceOf("afad"));
      });

      CFG.SIDE_SOURCES.forEach(function (side) {
        var source = sourceOf(side.id);
        if (!source || !source.active || !side.file) return;
        if (state.stamps[side.id] !== source.last_success || !state.data[side.id]) {
          state.stamps[side.id] = source.last_success;
          queue(side, source);
        }
      });

      // Statik yerleşim katmanları manifestte yer almaz; ayrı yüklenir.
      CFG.LAYERS.forEach(function (layer) {
        if (!layer.static || !state.enabled[layer.id]) return;
        if (layer.level === "unit") {
          if (!state.data.units) refreshUnits();
          return;
        }
        if (state.data[layer.id] || state.loading[layer.id]) return;
        pending.push(loadStaticLayer(layer));
      });

      return Promise.all(pending);
    }).catch(function (err) {
      console.warn("manifest okunamadı:", err.message);
      if (isBoot) {
        toast("Veri manifesti okunamadı. Site çalışır, katmanlar boş kalır.");
        renderLayerPanel();
      }
    });
  }

  /* ---------- katman paneli ---------- */

  /* ---------- katman paneli ---------- */

  function radarLegendHtml() {
    // Kare saati sabittir; animasyon ilerledikçe panelin yeniden çizilmesi gerekmez.
    var frames = state.radar.frames;
    var last = frames.length ? frames[frames.length - 1] : null;
    var stamp = "";
    if (last && isFinite(last.time)) {
      var ms = last.time > 1e11 ? last.time : last.time * 1000;
      if (isFinite(ms)) {
        try {
          stamp = new Intl.DateTimeFormat("tr-TR", {
            timeZone: TZ, hour: "2-digit", minute: "2-digit"
          }).format(new Date(ms));
        } catch (e) {
          stamp = new Date(ms).toISOString().slice(11, 16);
        }
      }
    }
    return '<div class="radar-legend">' +
      '<div class="radar-legend-head"><span>Yağış şiddeti</span>' +
      (stamp ? '<span class="radar-legend-stamp">son kare ' + U.escapeHtml(stamp) + "</span>" : "") +
      "</div>" +
      '<div class="radar-scale" role="img" aria-label="Renk ölçeği: maviden kırmızıya doğru artan yağış şiddeti"></div>' +
      '<div class="radar-legend-foot"><span>hafif</span><span>şiddetli</span></div>' +
      "</div>";
  }

  function badgesFor(layer, source, meta, hasData, stale) {
    var badges = "";
    if (!source) {
      if (!hasData) badges += '<span class="badge badge-off">kaynak yok</span>';
      return badges;
    }
    if (!source.active) {
      // Kaynak geçici olarak yoksa kullanıcı tercihi silinmez; yalnızca rozet
      // gösterilir. Kaynak dönünce katman yeniden yüklenir.
      return badges + '<span class="badge badge-off">kapalı</span>';
    }
    if (stale) badges += '<span class="badge badge-stale">eski</span>';
    if (layer.live) {
      if (meta.mode === "arşiv") badges += '<span class="badge badge-archive">arşiv</span>';
      else if (meta.mode === "canlı") badges += '<span class="badge badge-live">canlı</span>';
    } else if (layer.archive) {
      badges += '<span class="badge badge-archive">arşiv</span>';
    }
    return badges;
  }

  function renderLayerPanel() {
    var list = $("layer-list");
    if (!list) return;
    var now = Date.now();

    // Yeniden çizim odağı ve kaydırmayı sıfırlamasın.
    var scrollTop = list.scrollTop;
    var activeEl = document.activeElement;
    var activeRow = activeEl && activeEl.closest ? activeEl.closest(".layer-row") : null;
    var focusLayer = activeRow && list.contains(activeRow) ? activeRow.getAttribute("data-layer") : null;

    var buckets = {};
    var order = [];

    CFG.LAYERS.forEach(function (layer) {
      var source = sourceOf(layer.sourceId);
      var meta = state.meta[layer.id] || {};
      var data = state.data[layer.id];
      var active = layer.static ? true : !!(source && source.active);
      var enabled = !!state.enabled[layer.id];
      var hasData = !!data;
      var lastIso = layer.static ? null : ((source && source.last_success) || meta.lastSuccess || null);
      var count = hasData
        ? (meta.count != null ? meta.count : countOf(layer, data))
        : (active && source ? (Number(source.count) || 0) : 0);

      // Canlı kare/TLE alındıysa arşivin yaşı katmanı "eski" göstermemeli.
      var liveMode = !!(layer.live && meta.mode === "canlı");
      var stale = false;
      if (active && lastIso && !liveMode) {
        var age = (now - Date.parse(lastIso)) / 1000;
        stale = isFinite(age) && age > layer.staleAfter;
      }

      var badges = layer.static
        ? '<span class="badge badge-archive">dizin</span>'
        : badgesFor(layer, source, meta, hasData, stale);

      var metaText;
      if (layer.static) {
        if (layer.level === "unit") {
          metaText = count
            ? count + " kayıt · görünür alan"
            : (SET ? SET.totalUnits() + " kayıt · " + UNITS_MIN_ZOOM + ". zoomdan sonra" : "yerleşim dizini");
        } else {
          metaText = count + " kayıt · yerleşim dizini";
        }
      } else if (liveMode) {
        var unit = layer.kind === "radar" ? " kare" : layer.kind === "satellites" ? " uydu" : " kayıt";
        metaText = count + unit + " · canlı";
      } else if (count) {
        metaText = count + " kayıt · " + (lastIso ? U.fmtAge(lastIso, now) + " önce" : "saat bilinmiyor");
      } else if (hasData) {
        metaText = "0 kayıt";
      } else {
        metaText = active ? "veri bekleniyor" : "veri yok";
      }

      var row = '<label class="layer-row' +
        (enabled && active ? " is-on" : " is-off") +
        (stale ? " is-stale" : "") +
        (active ? "" : " is-disabled") + '" data-layer="' + layer.id + '">' +
        '<input type="checkbox" ' + (enabled && active ? "checked" : "") +
          (active ? "" : " disabled") +
          ' aria-label="' + U.escapeHtml(layer.name) + ' katmanı">' +
        '<span class="layer-icon" style="color:' + layer.color + '" aria-hidden="true">' +
          CFG.ICONS[layer.icon] + "</span>" +
        '<span class="layer-main">' +
          '<span class="layer-name"><span class="layer-title">' + U.escapeHtml(layer.name) + "</span>" +
            badges + "</span>" +
          '<span class="layer-meta"><span class="layer-age">' + metaText + "</span></span>" +
        "</span>" +
        '<span class="layer-switch" aria-hidden="true"></span>' +
      "</label>";

      if (layer.id === "radar" && enabled && state.radar.frames.length) {
        row += radarLegendHtml();
      }

      var groupId = layer.group || "diger";
      if (!buckets[groupId]) {
        buckets[groupId] = [];
        order.push(groupId);
      }
      buckets[groupId].push({ html: row, open: enabled && active });
    });

    function groupHtml(id, name, items) {
      var open = 0;
      var body = "";
      items.forEach(function (item) {
        if (item.open) open++;
        body += item.html;
      });
      return '<div class="layer-group" role="group" aria-labelledby="grp-' + id + '">' +
        '<h3 class="layer-group-head" id="grp-' + id + '">' +
          "<span>" + U.escapeHtml(name) + "</span>" +
          '<span class="layer-group-count" aria-label="' + open + " / " + items.length +
            ' katman açık">' + open + "/" + items.length + "</span>" +
        "</h3>" + body + "</div>";
    }

    var html = "";
    var placed = {};
    CFG.GROUPS.forEach(function (group) {
      placed[group.id] = true;
      if (buckets[group.id] && buckets[group.id].length) {
        html += groupHtml(group.id, group.name, buckets[group.id]);
      }
    });
    order.forEach(function (id) {
      if (placed[id]) return;
      html += groupHtml(id, "Diğer", buckets[id]);
    });

    list.innerHTML = html;
    list.scrollTop = scrollTop;

    if (focusLayer) {
      var again = list.querySelector('.layer-row[data-layer="' + focusLayer + '"] input');
      if (again) again.focus({ preventScroll: true });
    }
    $("manifest-age").textContent = state.manifestAt
      ? "manifest " + U.fmtAge(new Date(state.manifestAt).toISOString()) + " önce"
      : "";
  }

  function bindLayerPanel() {
    $("layer-list").addEventListener("change", function (event) {
      var input = event.target;
      if (!input || input.type !== "checkbox") return;
      var row = input.closest(".layer-row");
      if (!row) return;
      var layer = layerOf(row.getAttribute("data-layer"));
      if (!layer) return;
      if (!layer.static) {
        var source = sourceOf(layer.sourceId);
        if (!source || !source.active) return;
      }

      state.enabled[layer.id] = input.checked;
      persistLayers();

      if (input.checked && !state.data[layer.id]) {
        if (layer.static) {
          loadStaticLayer(layer);
          if (layer.level === "unit" && state.map && state.map.getZoom() < UNITS_MIN_ZOOM) {
            moveMap({ zoom: 10, duration: 900 });
            toast("Mahalleler ve köyler " + UNITS_MIN_ZOOM + ". zoomdan sonra görünür.");
          }
        } else if (layer.file) {
          loadLayer(layer);
        }
      }
      requestRender();
      renderLayerPanel();
    });
  }

  function persistLayers() {
    try { localStorage.setItem(STORE_LAYERS, JSON.stringify(state.enabled)); } catch (e) {}
  }

  function loadSavedLayers() {
    var saved = null;
    try { saved = JSON.parse(localStorage.getItem(STORE_LAYERS) || "null"); } catch (e) {}
    CFG.LAYERS.forEach(function (layer) {
      if (saved && typeof saved[layer.id] === "boolean") {
        state.enabled[layer.id] = saved[layer.id];
      } else {
        state.enabled[layer.id] = !!layer.defaultOn;
      }
    });
  }

  /* ---------- popup ---------- */

  var FACILITY_LABELS = {
    fire_station: "İtfaiye",
    police: "Polis",
    ambulance: "Ambulans",
    airport: "Havalimanı",
    rail: "Tren istasyonu",
    bus: "Otogar",
    ferry: "İskele",
    port: "Liman"
  };

  function popupHtml(layer, props) {
    var p = props || {};
    var rows = [];
    function row(key, value) {
      if (value == null || value === "") return;
      rows.push("<dt>" + U.escapeHtml(key) + "</dt><dd>" + value + "</dd>");
    }

    if (layer.kind === "quakes") {
      row("Büyüklük", "M " + fmtNum(p.magnitude, 1));
      row("Derinlik", fmtNum(p.depth, 1) + " km");
      row("Yer", U.escapeHtml(p.label || p.place || "—"));
      row("Zaman", U.fmtTime(p.time || p.updated_at));
      row("Kaynak", U.escapeHtml(p.source || layer.sourceName));
    } else if (layer.kind === "weather") {
      row("Sıcaklık", fmtNum(p.temperature, 1) + " °C");
      row("Hissedilen", fmtNum(p.apparent, 1) + " °C");
      row("Rüzgâr", fmtNum(p.wind_speed, 0) + " km/sa · " + fmtNum(p.wind_direction, 0) + "°");
      row("Yağış", fmtNum(p.precipitation, 1) + " mm");
      row("Durum", U.escapeHtml(U.weatherText(p.weather_code)));
      row("Güncelleme", U.fmtTime(p.updated_at));
    } else if (layer.kind === "air") {
      row("Avrupa AQI", fmtNum(p.aqi, 0));
      row("PM10", fmtNum(p.pm10, 1) + " µg/m³");
      row("PM2.5", fmtNum(p.pm2_5, 1) + " µg/m³");
      row("Güncelleme", U.fmtTime(p.updated_at));
    } else if (layer.kind === "events") {
      row("Olay", U.escapeHtml(p.title || p.label || "—"));
      row("Tür", U.escapeHtml(p.category_label || p.category || "—"));
      if (p.magnitude != null) {
        row("Büyüklük", fmtNum(p.magnitude, 0) + " " + U.escapeHtml(p.magnitude_unit || ""));
      }
      row("Kayıt tarihi", U.fmtTime(p.time));
    } else if (layer.kind === "sea") {
      row("Dalga", fmtNum(p.wave_height, 1) + " m");
      row("Periyot", fmtNum(p.wave_period, 1) + " s");
      row("Yön", fmtNum(p.wave_direction, 0) + "°");
      row("Deniz suyu", fmtNum(p.sea_temp, 1) + " °C");
      row("Ölçüm", U.fmtTime(p.time || p.updated_at));
    } else if (layer.kind === "flood") {
      row("Debi (bugün)", fmtNum(p.discharge, 0) + " m³/s");
      row("7 günlük tepe", fmtNum(p.peak, 0) + " m³/s");
      row("Tepe tarihi", fmtDate(p.peak_date));
      row("Not", "Model tahmini; resmî uyarı değildir");
    } else if (layer.kind === "planes") {
      row("Çağrı adı", U.escapeHtml(p.callsign || "—"));
      row("Tescil", U.escapeHtml(p.registration || "—"));
      row("Tip", U.escapeHtml(p.type || "—"));
      row("İrtifa", p.altitude != null ? fmtNum(p.altitude, 0) + " ft" : "—");
      row("Hız", p.speed != null ? fmtNum(p.speed, 0) + " kt" : "—");
      row("İz", p.track != null ? fmtNum(p.track, 0) + "°" : "—");
      row("Görülme", U.fmtAge(p.seen_at || p.updated_at));
    } else if (layer.kind === "satellites") {
      row("Yükseklik", fmtNum(p.height, 0) + " km");
      row("Hız", fmtNum(p.velocity, 2) + " km/s");
      row("TLE çağı", U.fmtTime(p.tle_epoch));
      row("Konum", U.fmtTime(p.updated_at));
    } else if (layer.kind === "traffic") {
      row("İndeks", fmtNum(p.index, 0));
      row("Seviye", U.escapeHtml(p.level || "—"));
      row("Ölçüm", U.fmtTime(p.measured_at || p.updated_at));
      // Toplayıcı 5 dakikalık adımlarla 24 saat (288 nokta) tutar; etiket
      // serinin gerçek zaman aralığından hesaplanır, sabit yazılmaz.
      var history = ((state.data.traffic && state.data.traffic.history) || []).slice(-288);
      if (history.length > 1) {
        var span = U.trafficSpanHours(history);
        rows.push("<dt>Son " + (span || 24) + " sa</dt><dd>" +
          sparkline(history) + "</dd>");
      }
    } else if (layer.kind === "transit") {
      row("Ad", U.escapeHtml(p.name || p.label || "—"));
      if (p.line) row("Hat", U.escapeHtml(p.line));
      row("Tür", U.escapeHtml(p.mode || p.direction || "—"));
      row("Güncelleme", U.fmtTime(p.updated_at));
    } else if (layer.kind === "poi") {
      row("Ad", U.escapeHtml(p.name || "—"));
      row("Tür", U.escapeHtml(p.category || p.kind || "—"));
      row("Güncelleme", U.fmtTime(p.updated_at));
    } else if (layer.kind === "facility") {
      row("Ad", U.escapeHtml(p.name || "—"));
      row("Tür", U.escapeHtml(FACILITY_LABELS[p.kind] || p.category || "Tesis"));
      if (p.operator) row("İşletme", U.escapeHtml(p.operator));
      row("Güncelleme", U.fmtTime(p.updated_at));
    } else if (layer.kind === "admin") {
      if (p.level === "province") {
        row("Nüfus", p.population != null ? fmtNum(p.population, 0) + " kişi" : null);
        row("Yüzölçümü", p.area ? fmtNum(p.area, 0) + " km²" : null);
        row("Bölge", U.escapeHtml(p.region || "—"));
        row("İlçe sayısı", p.districtCount != null ? fmtNum(p.districtCount, 0) : null);
        if (p.mahalleCount != null) {
          row("Mahalle / köy", fmtNum(p.mahalleCount, 0) + " / " + fmtNum(p.villageCount, 0));
        }
        row("Alan kodu", U.escapeHtml(p.areaCodes || "—"));
        row("Konum", (p.coastal ? "Kıyı" : "İç bölge") + (p.metropolitan ? " · büyükşehir" : ""));
      } else if (p.level === "district") {
        row("İl", U.escapeHtml(p.province || "—"));
        row("Nüfus", p.population != null ? fmtNum(p.population, 0) + " kişi" : null);
        row("Yüzölçümü", p.area ? fmtNum(p.area, 0) + " km²" : null);
        row("Mahalle / köy", fmtNum(p.mahalleCount, 0) + " / " + fmtNum(p.villageCount, 0));
      } else {
        row("Tür", U.escapeHtml(p.typeLabel || (p.kind === "m" ? "Mahalle" : "Köy")));
        row("İlçe", U.escapeHtml(p.district || "—"));
        row("İl", U.escapeHtml(p.province || "—"));
        row("Nüfus", p.population != null ? fmtNum(p.population, 0) + " kişi" : null);
        if (p.postal) row("Posta kodu", U.escapeHtml(p.postal));
      }
    }

    var linkUrl = p.url ? U.safeUrl(p.url) : "";
    var link = linkUrl
      ? '<a href="' + U.escapeHtml(linkUrl) + '" target="_blank" rel="noopener noreferrer">kaynağa git</a>'
      : "<span></span>";

    var title = (layer.kind === "admin" || layer.kind === "facility") && p.name
      ? p.name : layer.name;
    var footer = layer.static
      ? '<span>' + U.escapeHtml(p.source || "TurkiyeAPI · OSM (ODbL)") + "</span>"
      : '<span>' + U.escapeHtml(p.source || layer.sourceName) + " · " +
        U.fmtAge(p.updated_at || p.time || p.seen_at) + " önce</span>";

    return "<h4>" + U.escapeHtml(title) + "</h4>" +
      "<dl>" + rows.join("") + "</dl>" +
      '<div class="popup-source">' + footer + link + "</div>";
  }

  function sparkline(history) {
    var values = history.slice(-48).map(function (item) { return Number(item.index); })
      .filter(function (value) { return isFinite(value); });
    if (values.length < 2) return "—";
    var width = 180;
    var height = 34;
    var min = Math.min.apply(null, values);
    var max = Math.max.apply(null, values);
    var span = max - min || 1;
    var points = values.map(function (value, index) {
      var x = (index / (values.length - 1)) * width;
      var y = height - ((value - min) / span) * (height - 4) - 2;
      return x.toFixed(1) + "," + y.toFixed(1);
    }).join(" ");
    return '<svg class="popup-spark" width="' + width + '" height="' + height +
      '" viewBox="0 0 ' + width + " " + height +
      '" aria-hidden="true"><polyline fill="none" stroke="#ff9f43" stroke-width="1.6" points="' +
      points + '"/></svg>';
  }

  function openPopup(layer, feature) {
    if (state.popup) state.popup.remove();
    var coordinates = feature.geometry && feature.geometry.coordinates;
    if (!coordinates) return;
    state.popup = new maplibregl.Popup({ closeButton: true, maxWidth: "320px", offset: 10 })
      .setLngLat(coordinates)
      .setHTML(popupHtml(layer, feature.properties))
      .addTo(state.map);
  }

  function onMapClick(event) {
    var ids = interactiveLayerIds();
    if (!ids.length) return;
    var hits = state.map.queryRenderedFeatures(event.point, { layers: ids })
      .filter(function (hit) { return !/-halo$/.test(hit.layer.id); });
    if (!hits.length) return;
    var layerId = hits[0].layer.id.replace(/-(c|t|i|halo)$/, "");
    var layer = layerOf(layerId);
    if (layer) openPopup(layer, hits[0].feature || hits[0]);
  }

  /* ---------- sağlık ---------- */

  function refreshHealth() {
    var counts = HEALTH.render(state.manifest, $("health-body"));
    HEALTH.pill(counts, $("status-btn"), $("status-dot"), $("status-text"));
  }

  function bindHealthModal() {
    var modal = $("health-modal");
    var lastFocus = null;

    function focusables() {
      return Array.prototype.slice.call(
        modal.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')
      ).filter(function (node) { return !node.disabled && node.offsetParent !== null; });
    }

    function open() {
      lastFocus = document.activeElement;
      refreshHealth();
      modal.hidden = false;
      $("health-close").focus();
    }

    function close() {
      modal.hidden = true;
      if (lastFocus && typeof lastFocus.focus === "function") lastFocus.focus();
    }

    $("health-open").addEventListener("click", open);
    $("status-btn").addEventListener("click", open);
    $("health-close").addEventListener("click", close);
    modal.addEventListener("click", function (event) {
      if (event.target === modal) close();
    });
    modal.addEventListener("keydown", function (event) {
      if (event.key !== "Tab") return;
      var items = focusables();
      if (!items.length) return;
      var first = items[0];
      var last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    });
    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && !modal.hidden) close();
    });
  }

  /* ---------- alt panel ---------- */

  function setSheet(open) {
    var panel = $("bottom-panel");
    if (!panel) return;
    panel.classList.toggle("is-open", open);
    var toggle = $("sheet-toggle");
    if (toggle) {
      toggle.setAttribute("aria-expanded", open ? "true" : "false");
      toggle.setAttribute("aria-label", open ? "Paneli kapat" : "Paneli aç");
    }
    syncSheetInert(open);
  }

  // Mobilde kapalı panel yalnızca görsel olarak kırpılır (max-height: 0);
  // içerik klavye ve ekran okuyucu için de devre dışı olmalı. Masaüstünde
  // panel her zaman açıktır, dokunulmaz.
  function syncSheetInert(open) {
    var body = document.querySelector("#bottom-panel .tab-body");
    if (!body) return;
    var hidden = window.innerWidth <= 860 && !open;
    if (hidden) {
      body.setAttribute("inert", "");
      body.setAttribute("aria-hidden", "true");
    } else {
      body.removeAttribute("inert");
      body.removeAttribute("aria-hidden");
    }
  }

  function bindTabs() {
    var tabs = Array.prototype.slice.call(document.querySelectorAll(".tab"));

    function activate(tab, focus) {
      tabs.forEach(function (item) {
        var on = item === tab;
        item.classList.toggle("is-active", on);
        item.setAttribute("aria-selected", on ? "true" : "false");
        item.tabIndex = on ? 0 : -1;
      });
      document.querySelectorAll(".tab-pane").forEach(function (pane) {
        var on = pane.id === "tab-" + tab.getAttribute("data-tab");
        pane.classList.toggle("is-active", on);
        pane.hidden = !on;
      });
      if (focus) tab.focus();
    }

    tabs.forEach(function (tab) {
      tab.addEventListener("click", function () {
        activate(tab, false);
        if (window.innerWidth <= 860) setSheet(true);
      });
      tab.addEventListener("keydown", function (event) {
        var index = tabs.indexOf(tab);
        var next = -1;
        if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
        else if (event.key === "ArrowLeft") next = (index - 1 + tabs.length) % tabs.length;
        else if (event.key === "Home") next = 0;
        else if (event.key === "End") next = tabs.length - 1;
        if (next < 0) return;
        event.preventDefault();
        activate(tabs[next], true);
        if (window.innerWidth <= 860) setSheet(true);
      });
    });

    activate(document.querySelector(".tab.is-active") || tabs[0], false);

    $("sheet-toggle").addEventListener("click", function () {
      setSheet(!$("bottom-panel").classList.contains("is-open"));
    });
  }

  function renderTabs() {
    renderQuakeList();
    renderEconomy();
    renderGazette();
  }

  function renderQuakeList() {
    var pane = $("tab-quakes");
    if (!pane) return;
    var data = state.data.earthquakes;
    if (!data || !data.features) {
      pane.innerHTML = '<p class="empty">Deprem verisi bekleniyor…</p>';
      return;
    }

    var dayAgo = Date.now() - 24 * 3600 * 1000;
    var items = data.features.filter(function (feature) {
      var time = Date.parse(feature.properties.time || feature.properties.updated_at);
      return isFinite(time) && time >= dayAgo;
    }).sort(function (a, b) {
      return (b.properties.magnitude || 0) - (a.properties.magnitude || 0);
    }).slice(0, 40);

    if (!items.length) {
      pane.innerHTML = '<p class="empty">Son 24 saatte kayıtlı deprem yok.</p>';
      return;
    }

    var source = sourceOf("afad");
    var html = '<div class="quake-list">';
    items.forEach(function (feature, index) {
      var p = feature.properties;
      var color = magColor(p.magnitude);
      html += '<button class="quake-item" type="button" data-quake="' + index + '">' +
        '<span class="mag" style="background:' + color + '22;color:' + color +
          ';border:1px solid ' + color + '55">' + fmtNum(p.magnitude, 1) + "</span>" +
        '<span class="quake-place"><b>' + U.escapeHtml(p.label || p.place || "—") + "</b>" +
          "<span>" + fmtNum(p.depth, 1) + " km derinlik · " +
          U.escapeHtml(p.source || "AFAD") + "</span></span>" +
        '<span class="quake-time">' + U.fmtClock(p.time) + "</span>" +
      "</button>";
    });
    html += "</div>";
    html += '<p class="panel-note">AFAD son 24 saat, büyüklüğe göre sıralı. Kaynak yaşı: ' +
      U.fmtAge(source && source.last_success) + " önce.</p>";
    pane.innerHTML = html;

    pane.querySelectorAll(".quake-item").forEach(function (button) {
      button.addEventListener("click", function () {
        var feature = items[Number(button.getAttribute("data-quake"))];
        if (!feature) return;
        moveMap({ center: feature.geometry.coordinates, zoom: 7.4, duration: 900 });
        if (window.innerWidth <= 860) setSheet(false);
        setTimeout(function () {
          openPopup(layerOf("earthquakes"), feature);
        }, 950);
      });
    });
  }

  function renderEconomy() {
    var pane = $("tab-economy");
    if (!pane) return;
    var data = state.data.tcmb;
    if (!data || !data.rates) {
      pane.innerHTML = '<p class="empty">TCMB kurları bekleniyor…</p>';
      return;
    }

    var html = '<div class="rate-grid">';
    ["USD", "EUR", "GBP"].forEach(function (code) {
      var rate = data.rates[code];
      if (!rate) return;
      html += '<div class="rate-card"><span class="code">' + code + "</span>" +
        '<span class="value">' + (rate.buying != null ? fmtNum(rate.buying, 4) : "—") + "</span>" +
        '<span class="sub">alış · satış ' +
        (rate.selling != null ? fmtNum(rate.selling, 4) : "—") + "</span></div>";
    });
    html += "</div>";
    html += '<p class="panel-note">TCMB gösterge kurları' +
      (data.bulletin ? ", bülten " + U.escapeHtml(data.bulletin) : "") +
      ", kaynak tarihi " + U.escapeHtml(data.date || "—") +
      " · çekildi " + U.fmtAge(data.fetched_at) +
      " önce. Bilgi amaçlıdır, işlem dayanağı değildir.</p>";
    pane.innerHTML = html;
  }

  function renderGazette() {
    var pane = $("tab-gazette");
    if (!pane) return;
    var data = state.data.gazete;
    if (!data || !data.sections) {
      pane.innerHTML = '<p class="empty">Resmî Gazete başlıkları bekleniyor…</p>';
      return;
    }

    var html = '<div class="gazette-head"><strong>' + fmtDate(data.date) + "</strong>" +
      (data.issue_no ? "<span>Sayı " + U.escapeHtml(data.issue_no) + "</span>" : "") +
      "<span>· " + U.fmtAge(data.fetched_at) + " önce</span></div>";

    data.sections.slice(0, 6).forEach(function (section) {
      html += '<div class="gazette-section"><h3>' + U.escapeHtml(section.title) + "</h3>";
      (section.items || []).slice(0, 10).forEach(function (item) {
        var href = U.safeUrl(item.url);
        if (!href) return;
        html += '<a class="gazette-item" href="' + U.escapeHtml(href) +
          '" target="_blank" rel="noopener noreferrer">' + U.escapeHtml(item.title) + "</a>";
      });
      html += "</div>";
    });
    html += '<p class="panel-note">Günün Resmî Gazete fihristi. Tam metin ve ekler kaynak sitededir.</p>';
    pane.innerHTML = html;
  }

  /* ---------- arama ---------- */

  function layerForSearch(type) {
    if (type === "p") return "provinces";
    if (type === "d") return "districts";
    return "units";
  }

  function enableLayer(id) {
    if (!state.enabled[id]) {
      state.enabled[id] = true;
      persistLayers();
    }
    var layer = layerOf(id);
    if (layer && !state.data[id] && !state.loading[id]) loadLayer(layer);
    renderLayerPanel();
  }

  function selectSearchResult(result) {
    var box = $("search-results");
    var input = $("search-input");
    if (box) {
      box.hidden = true;
      box.innerHTML = "";
    }
    if (input) {
      input.value = result.name;
      input.setAttribute("aria-expanded", "false");
      input.blur();
    }

    if (result.coordless || result.lon == null || result.lat == null) {
      toast('"' + result.name + '" için konum bilgisi yok; kayıt yalnızca yerleşim dizininde.');
      return;
    }

    var layerId = layerForSearch(result.type);
    if (result.type === "unit") enableLayer("districts");
    enableLayer(layerId);
    if (result.type === "unit" && state.map.getZoom() < UNITS_MIN_ZOOM) {
      toast("Mahalleler ve köyler " + UNITS_MIN_ZOOM + ". zoomdan sonra görünür.");
    }

    var zoom = result.type === "p" ? 7.6 : result.type === "d" ? 10.2 : 12.6;
    moveMap({ center: [result.lon, result.lat], zoom: zoom, duration: 1000 });

    setTimeout(function () {
      var fallback = {
        type: "Feature",
        geometry: { type: "Point", coordinates: [result.lon, result.lat] },
        properties: result.props
      };

      function matchIn(collection) {
        if (!collection || !collection.features) return null;
        for (var i = 0; i < collection.features.length; i++) {
          var props = collection.features[i].properties;
          if (props.name === result.name && props.kind === result.type &&
              props.district === result.props.district) {
            return collection.features[i];
          }
        }
        return null;
      }

      // Birim dosyasını doğrudan iste: popup, haritadan tıklanmış gibi posta
      // kodu, OSM kimliği ve kaynak bağlantısını taşır. Görünür alan yüklemesini
      // beklemez, bu yüzden uçuş sırasında da doğru kayıt açılır.
      if (layerId === "units" && SET && result.props.provinceId) {
        SET.unitsFor(result.props.provinceId).then(function (collection) {
          openPopup(layerOf(layerId), matchIn(collection) || fallback);
        }).catch(function () {
          openPopup(layerOf(layerId), fallback);
        });
        return;
      }
      openPopup(layerOf(layerId), fallback);
    }, 1050);
  }

  function bindSearch() {
    var input = $("search-input");
    var box = $("search-results");
    if (!input || !box) return;

    var results = [];
    var active = -1;
    var timer = null;
    var prefetched = false;

    function prefetch() {
      if (prefetched || !SET) return;
      prefetched = true;
      SET.ensureCore()
        .then(function () { return SET.ensureIndex(); })
        .catch(function (err) { console.warn("arama dizini yüklenemedi:", err.message); });
    }

    function hide() {
      results = [];
      active = -1;
      box.hidden = true;
      box.innerHTML = "";
      input.setAttribute("aria-expanded", "false");
      input.removeAttribute("aria-activedescendant");
    }

    function paintActive() {
      var items = box.querySelectorAll(".search-hit");
      items.forEach(function (item, index) {
        var on = index === active;
        item.classList.toggle("is-active", on);
        item.setAttribute("aria-selected", on ? "true" : "false");
      });
      if (active >= 0 && items[active]) {
        input.setAttribute("aria-activedescendant", items[active].id);
        items[active].scrollIntoView({ block: "nearest" });
      } else {
        input.removeAttribute("aria-activedescendant");
      }
    }

    function render() {
      if (!results.length) {
        if (!SET.isIndexReady()) {
          box.innerHTML = '<p class="search-empty">Aranıyor…</p>' +
            '<p class="search-note">Mahalle ve köy dizini yükleniyor.</p>';
          box.hidden = false;
          input.setAttribute("aria-expanded", "true");
          return;
        }
        box.innerHTML = '<p class="search-empty">Eşleşen il, ilçe, mahalle veya köy yok.</p>' +
          '<p class="search-note">Yazımı kontrol edin; "Mah." ve "Köy" ekleri olmadan arayın.</p>';
        box.hidden = false;
        input.setAttribute("aria-expanded", "true");
        return;
      }
      var html = "";
      results.forEach(function (item, index) {
        html += '<button class="search-hit' + (index === active ? " is-active" : "") +
          '" id="search-hit-' + index + '" type="button" role="option" aria-selected="' +
          (index === active ? "true" : "false") + '" data-index="' + index + '">' +
          '<span class="search-hit-main"><b>' + U.escapeHtml(item.name) + "</b>" +
            '<span class="search-hit-sub">' + U.escapeHtml(item.sub || "") + "</span></span>" +
          '<span class="search-hit-type">' + U.escapeHtml(SET.typeLabel(item.type)) + "</span>" +
        "</button>";
      });
      if (!SET.isIndexReady()) {
        html += '<p class="search-note">Mahalle ve köyler yükleniyor…</p>';
      }
      box.innerHTML = html;
      box.hidden = false;
      input.setAttribute("aria-expanded", "true");
      paintActive();
    }

    function run() {
      if (!SET) return;
      var query = input.value.trim();
      if (query.length < 2) {
        hide();
        return;
      }
      results = SET.search(query, 10);
      if (active >= results.length) active = -1;
      render();

      // İl/ilçe sonuçları hemen gelir; tam dizin arka planda yüklenince tazelenir.
      if (!SET.isIndexReady()) {
        SET.ensureIndex().then(function () {
          if (input.value.trim() !== query) return;
          results = SET.search(query, 10);
          render();
        }).catch(function (err) {
          console.warn("arama dizini yüklenemedi:", err.message);
        });
      }
    }

    input.addEventListener("focus", function () {
      prefetch();
      if (input.value.trim().length >= 2) run();
    });

    input.addEventListener("input", function () {
      clearTimeout(timer);
      timer = setTimeout(run, 140);
    });

    input.addEventListener("keydown", function (event) {
      if (event.key === "Escape") {
        hide();
        return;
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        if (box.hidden || !results.length) {
          run();
          if (!results.length) return;
        }
        event.preventDefault();
        var step = event.key === "ArrowDown" ? 1 : -1;
        active = (active + step + results.length) % results.length;
        paintActive();
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        var pick = results[active >= 0 ? active : 0];
        if (pick) selectSearchResult(pick);
        else if (!SET.isIndexReady()) toast("Yerleşim dizini yükleniyor; bir saniye sonra tekrar deneyin.");
        else toast('"' + input.value + '" için sonuç bulunamadı.');
      }
    });

    box.addEventListener("click", function (event) {
      var hit = event.target.closest ? event.target.closest(".search-hit") : null;
      if (!hit) return;
      var item = results[Number(hit.getAttribute("data-index"))];
      if (item) selectSearchResult(item);
    });

    document.addEventListener("click", function (event) {
      if (!box.hidden && !box.contains(event.target) && event.target !== input) hide();
    });
  }

  /* ---------- tema ---------- */

  function applyTheme() {
    document.documentElement.setAttribute("data-theme", state.theme);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute("content", state.theme === "dark" ? "#070c16" : "#edf1f7");
    }
    var button = $("theme-btn");
    if (button) {
      var label = state.theme === "dark" ? "Açık temaya geç" : "Koyu temaya geç";
      button.setAttribute("aria-label", label);
      button.setAttribute("title", label);
    }
  }

  function initTheme() {
    var saved = null;
    try { saved = localStorage.getItem(STORE_THEME); } catch (e) {}
    if (saved === "dark" || saved === "light") {
      state.theme = saved;
    } else if (window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches) {
      state.theme = "light";
    }
    applyTheme();
  }

  function toggleTheme() {
    state.theme = state.theme === "dark" ? "light" : "dark";
    applyTheme();
    try { localStorage.setItem(STORE_THEME, state.theme); } catch (e) {}
    if (state.map) {
      state.styleReady = false;
      // diff: false tam stil yüklemesi yapar; aksi halde MapLibre bazen
      // style.load olayını atlıyor ve katmanlar yeni zemine eklenmiyor.
      state.map.setStyle(CFG.MAP_STYLES[state.theme], { diff: false });
    }
  }

  /* ---------- mobil ---------- */

  function bindMobile() {
    var button = $("layers-btn");
    var panel = $("layers-panel");
    var closeButton = $("layers-close");
    var scrim = $("layers-scrim");
    var mq = window.matchMedia("(max-width: 860px)");

    function syncLabel() {
      var open = panel.classList.contains("is-open");
      button.setAttribute(
        "aria-label",
        mq.matches ? (open ? "Katman panelini kapat" : "Katman panelini aç") : "Katman paneli"
      );
    }

    // Mobilde kapalı çekmece ekran dışında durur; klavye ve ekran okuyucu
    // için tamamen devre dışı bırakılır. Masaüstünde panel her zaman açıktır.
    function syncInert() {
      var hidden = mq.matches && !panel.classList.contains("is-open");
      if (hidden) {
        panel.setAttribute("inert", "");
        panel.setAttribute("aria-hidden", "true");
      } else {
        panel.removeAttribute("inert");
        panel.removeAttribute("aria-hidden");
      }
      // Mobilde çekmece, karartılmış arka planı olan geçici bir penceredir.
      if (mq.matches) {
        panel.setAttribute("role", "dialog");
        panel.setAttribute("aria-modal", "true");
      } else {
        panel.removeAttribute("role");
        panel.removeAttribute("aria-modal");
      }
      syncLabel();
    }

    function close(returnFocus) {
      var wasOpen = panel.classList.contains("is-open");
      panel.classList.remove("is-open");
      button.setAttribute("aria-expanded", "false");
      if (scrim) scrim.hidden = true;
      syncInert();
      if (wasOpen && returnFocus && mq.matches) button.focus();
    }

    function open() {
      panel.classList.add("is-open");
      button.setAttribute("aria-expanded", "true");
      if (scrim) scrim.hidden = false;
      syncInert();
      if (mq.matches) closeButton.focus();
    }

    button.addEventListener("click", function () {
      if (panel.classList.contains("is-open")) close(true);
      else open();
    });
    closeButton.addEventListener("click", function () { close(true); });
    if (scrim) scrim.addEventListener("click", function () { close(true); });
    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && mq.matches && panel.classList.contains("is-open")) {
        close(true);
        return;
      }
      // Açık çekmece kısa süreli bir odak bölgesidir; Tab arkasındaki
      // arayüze kaçmaz. Kapanınca normal sıra geri gelir.
      if (event.key === "Tab" && mq.matches && panel.classList.contains("is-open")) {
        var nodes = panel.querySelectorAll(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
        );
        var items = Array.prototype.filter.call(nodes, function (node) {
          return !node.disabled && node.offsetParent !== null;
        });
        if (!items.length) return;
        var first = items[0];
        var last = items[items.length - 1];
        if (!panel.contains(document.activeElement)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
          return;
        }
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    });
    // Mobilde çekmece kapalıyken "içeriğe geç" bağlantısı hedefe ulaşamaz;
    // önce çekmeceyi aç, ardından bağlantının kendi odak davranışı çalışsın.
    var skip = document.querySelector(".skip-link");
    if (skip) {
      skip.addEventListener("click", function () {
        if (mq.matches && !panel.classList.contains("is-open")) open();
      });
    }
    state.map.on("click", function () {
      if (mq.matches) close(false);
    });
    window.addEventListener("resize", function () {
      if (!mq.matches) {
        close(false);
        setSheet(true);
      } else {
        syncInert();
        syncSheetInert($("bottom-panel").classList.contains("is-open"));
      }
    });
    if (mq.addEventListener) mq.addEventListener("change", syncInert);
    else if (mq.addListener) mq.addListener(syncInert);
    syncInert();
  }

  /* ---------- başlangıç ---------- */

  function bindChrome() {
    $("theme-btn").addEventListener("click", toggleTheme);
    bindSearch();
    bindTabs();
    bindHealthModal();
    bindLayerPanel();
    bindMobile();
    setSheet(window.innerWidth > 860);
  }

  /* ---------- yaşam döngüsü ---------- */

  function bindLifecycle() {
    // Sekme gizlenince radar ve uydu zamanlayıcıları durur; pil ve ağ boşa
    // tüketilmez. Geri dönüldüğünde konumlar hemen tazelenir.
    document.addEventListener("visibilitychange", function () {
      if (document.hidden) {
        stopRadarTimer();
        stopSatTimer();
        return;
      }
      if (state.enabled.satellites && state.sat.records.length) {
        updateSatellitePositions();
        startSatTimer();
      }
      if (state.enabled.radar && state.map && state.map.getSource("src-radar")) {
        startRadarTimer();
      }
      if (!state.manifestAt || Date.now() - state.manifestAt > 120000) {
        loadManifest(false).then(renderTabs);
      }
    });

    window.addEventListener("offline", function () {
      toast("Bağlantı kesildi; son yüklenen veriler gösteriliyor.", 6000);
    });

    window.addEventListener("online", function () {
      toast("Bağlantı geri geldi; veriler yenileniyor.");
      loadManifest(false).then(renderTabs);
    });
  }

  function boot() {
    initTheme();
    loadSavedLayers();

    window.addEventListener("error", function (event) {
      state.errors.window = String((event && event.message) || event);
    });
    window.addEventListener("unhandledrejection", function (event) {
      state.errors.promise = String(
        (event && event.reason && (event.reason.message || event.reason)) || event
      );
    });

    initMap();
    bindChrome();
    bindLifecycle();
    state.booted = true;

    loadManifest(true).then(renderTabs);
    setInterval(function () { loadManifest(false); }, REFRESH_MS);
    // Arama dizinini boşta önceden yükle; ilk tuşta indirme beklemesi olmasın.
    if (SET && SET.prefetchIndex) SET.prefetchIndex();

    // Hata ayıklama ve sağlık kontrolü için iç durumu paylaş (gizli veri yok).
    window.NIRENGI_APP = state;
    state.render = renderAllLayers;
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
