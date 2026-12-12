/* Nirengi uygulama mantığı: harita, katmanlar, paneller, arama, popup. */
(function () {
  "use strict";

  var CFG = window.NIRENGI;
  var U = window.NIRENGI_UTIL;
  var HEALTH = window.NIRENGI_HEALTH;

  var DATA = "data/";
  var TZ = "Europe/Istanbul";
  var STORE_LAYERS = "nirengi-layers";
  var STORE_THEME = "nirengi-theme";

  var state = {
    map: null,
    manifest: null,
    manifestAt: 0,
    data: {},
    sourceStamp: {},
    layerMeta: {},
    errors: {},
    enabled: {},
    theme: "dark",
    popup: null,
    sat: { tle: [], records: [], updated: null, timer: null },
    radar: { frames: [], index: 0, timer: null, host: null, mode: null },
    toastTimer: null,
    booted: false,
    styleReady: false
  };

  /* ---------- yardımcılar ---------- */

  function el(id) { return document.getElementById(id); }

  function safeGet(url) {
    return fetch(url, { cache: "no-store" }).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r;
    });
  }

  function fetchJSON(url) {
    return safeGet(url).then(function (r) { return r.json(); });
  }

  function toast(message, ms) {
    var box = el("toast");
    if (!box) return;
    box.textContent = message;
    box.hidden = false;
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(function () { box.hidden = true; }, ms || 4200);
  }

  function srcEntry(id) {
    if (!state.manifest || !state.manifest.sources) return null;
    for (var i = 0; i < state.manifest.sources.length; i++) {
      if (state.manifest.sources[i].id === id) return state.manifest.sources[i];
    }
    return null;
  }

  function magColor(m) {
    if (m == null || !isFinite(m)) return "#8b9bb4";
    if (m < 2) return "#8b9bb4";
    if (m < 3) return "#f2d64b";
    if (m < 4) return "#ff9f43";
    if (m < 5) return "#ff5a5a";
    return "#c0182f";
  }

  function fmtNum(v, digits) {
    if (v == null || !isFinite(v)) return "—";
    return Number(v).toLocaleString("tr-TR", {
      minimumFractionDigits: digits == null ? 1 : digits,
      maximumFractionDigits: digits == null ? 1 : digits
    });
  }

  function fmtDate(iso) {
    if (!iso) return "—";
    var t = Date.parse(iso);
    if (!isFinite(t)) return "—";
    try {
      return new Intl.DateTimeFormat("tr-TR", {
        timeZone: TZ, day: "2-digit", month: "long", year: "numeric"
      }).format(new Date(t));
    } catch (e) { return iso; }
  }

  /* ---------- harita ---------- */

  function initMap() {
    var map = new maplibregl.Map({
      container: "map",
      style: CFG.MAP_STYLES[state.theme],
      center: CFG.MAP_CENTER,
      zoom: CFG.MAP_ZOOM,
      attributionControl: false,
      dragRotate: false,
      maxZoom: 13,
      minZoom: 3,
      renderWorldCopies: false
    });
    state.map = map;
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");

    map.on("error", function (ev) {
      // Stil kaynak hataları tüm uygulamayı düşürmesin; sadece uyarı bırak.
      if (ev && ev.error) {
        var message = ev.error.message || String(ev.error);
        // İptal edilen karo/stil istekleri hata sayılmasın (katman kapatma, gezinme).
        if (/abort/i.test(message)) return;
        state.errors.__map = message;
        console.warn("harita:", message);
      }
    });

    map.on("load", function () {
      state.styleReady = true;
      prepareIcons();
      addBaseHitLayers();
      renderAllLayers();
      hideMapLoader();
    });

    map.on("style.load", function () {
      state.styleReady = true;
      if (!state.booted) return;
      prepareIcons();
      addBaseHitLayers();
      renderAllLayers();
      updateSatellitePositions();
    });

    map.on("click", onMapClick);
    map.on("mousemove", hoverCursor);
  }

  function hideMapLoader() {
    var map = el("map");
    if (map) map.classList.add("is-ready");
  }

  function styleFont() {
    try {
      var layers = state.map.getStyle().layers || [];
      for (var i = 0; i < layers.length; i++) {
        var f = layers[i].layout && layers[i].layout["text-font"];
        if (Array.isArray(f) && f.length) return f;
      }
    } catch (e) { /* stil yoksa varsayılana düş */ }
    return ["Noto Sans Regular"];
  }

  function renderAllLayers() {
    var map = state.map;
    if (!map || !state.styleReady) return;
    // Çizim sırası: alttan üste.
    var order = ["radar", "weather", "airquality", "sea", "flood", "poi", "transit", "izmir",
      "planes", "emsc", "events", "firms", "ais", "satellites", "traffic", "earthquakes"];
    order.forEach(function (id) {
      var layer = layerById(id);
      if (!layer) return;
      try {
        applyLayer(layer);
      } catch (err) {
        state.errors["__render_" + id] = String(err && err.message || err);
        console.warn("katman çizilemedi:", id, err && err.message);
      }
    });
    state.errors.__lastRender = Date.now();
  }

  function requestRender() {
    var map = state.map;
    if (!map) return;
    if (state.styleReady) {
      renderAllLayers();
      return;
    }
    map.once("style.load", function () {
      state.styleReady = true;
      renderAllLayers();
    });
  }

  function layerById(id) {
    for (var i = 0; i < CFG.LAYERS.length; i++) {
      if (CFG.LAYERS[i].id === id) return CFG.LAYERS[i];
    }
    return null;
  }

  function removeLayerSafe(id) {
    var map = state.map;
    if (!map) return;
    try { if (map.getLayer(id)) map.removeLayer(id); } catch (e) {}
  }

  function removeSourceSafe(id) {
    var map = state.map;
    if (!map) return;
    var src = null;
    try { src = map.getSource(id); } catch (e) {}
    if (!src) return;
    var layers = map.getStyle().layers || [];
    layers.forEach(function (l) { if (l.source === id) removeLayerSafe(l.id); });
    try { map.removeSource(id); } catch (e) {}
  }

  /* ---------- yağış radarı ---------- */

  function stopRadarTimer() {
    if (state.radar.timer) {
      clearInterval(state.radar.timer);
      state.radar.timer = null;
    }
  }

  function radarTileUrl(frame) {
    var host = state.radar.host || "https://tilecache.rainviewer.com";
    return host + frame.path + "/256/{z}/{x}/{y}/2/1_1.png";
  }

  function radarBeforeId() {
    // Radarı zemin etiketlerinin altına koy; kendi işaretlerimiz üstte kalsın.
    var layers = state.map.getStyle().layers || [];
    for (var i = 0; i < layers.length; i++) {
      if (layers[i].type === "symbol") return layers[i].id;
    }
    return undefined;
  }

  function startRadarTimer() {
    var map = state.map;
    var source = map.getSource("src-radar");
    if (!source || typeof source.setTiles !== "function" || state.radar.frames.length < 2) return;
    stopRadarTimer();
    state.radar.timer = setInterval(function () {
      var live = map.getSource("src-radar");
      if (!live || !state.radar.frames.length) return;
      state.radar.index = (state.radar.index + 1) % state.radar.frames.length;
      try { live.setTiles([radarTileUrl(state.radar.frames[state.radar.index])]); } catch (e) {}
    }, 750);
  }

  function applyRadarLayer() {
    var map = state.map;
    if (!map || !state.styleReady) return;

    if (!state.enabled.radar || !state.radar.frames.length) {
      stopRadarTimer();
      removeSourceSafe("src-radar");
      return;
    }

    // Katman zaten duruyorsa animasyonu sıfırlama; kare listesi güncellenmiş olabilir.
    if (map.getSource("src-radar") && map.getLayer("radar-r")) {
      if (!state.radar.timer) startRadarTimer();
      return;
    }

    stopRadarTimer();
    removeSourceSafe("src-radar");
    if (state.radar.index >= state.radar.frames.length) state.radar.index = 0;
    try {
      map.addSource("src-radar", {
        type: "raster",
        tiles: [radarTileUrl(state.radar.frames[state.radar.index])],
        tileSize: 256,
        // RainViewer döşemeleri en fazla z7 üretir; üstünde MapLibre son kareyi büyütür.
        maxzoom: 7,
        attribution: "RainViewer"
      });
      map.addLayer({
        id: "radar-r", type: "raster", source: "src-radar",
        paint: { "raster-opacity": 0.55, "raster-fade-duration": 0 }
      }, radarBeforeId());
    } catch (e) {
      state.errors.__radar = String(e && e.message || e);
      return;
    }
    startRadarTimer();
  }

  function applyLayer(layer) {
    var map = state.map;
    if (!map || !state.styleReady) {
      state.errors.__skipStyle = (state.errors.__skipStyle || 0) + 1;
      return;
    }
    var on = !!state.enabled[layer.id];
    var data = state.data[layer.id];

    if (layer.kind === "radar") {
      applyRadarLayer();
      return;
    }

    removeSourceSafe("src-" + layer.id);
    if (!on || !data) {
      state.errors.__skipNoData = (state.errors.__skipNoData || 0) + 1;
      return;
    }
    if (layer.kind === "satellites" && !data.features) return; // yörünge hesabı gelene kadar bekle

    try {
      map.addSource("src-" + layer.id, { type: "geojson", data: data });
      var specs = layerSpecs(layer);
      specs.forEach(function (spec) {
        if (!map.getLayer(spec.id)) map.addLayer(spec);
      });
      state.errors.__added = (state.errors.__added || 0) + 1;
    } catch (e) {
      state.errors["__add_" + layer.id] = String(e && e.message || e);
      console.warn("katman eklenemedi:", layer.id, e && e.message);
    }
  }

  function layerSpecs(layer) {
    var src = "src-" + layer.id;
    var font = styleFont();
    var id = layer.id;

    if (layer.kind === "quakes") {
      return [{
        id: id + "-c", type: "circle", source: src, minzoom: 3.2,
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["coalesce", ["get", "magnitude"], 1],
            1, 3.2, 2, 5, 3, 7, 4, 10, 5, 13, 7, 19],
          "circle-color": ["step", ["coalesce", ["get", "magnitude"], 0],
            "#8b9bb4", 2, "#f2d64b", 3, "#ff9f43", 4, "#ff5a5a", 5, "#c0182f"],
          "circle-opacity": 0.86,
          "circle-stroke-width": 1,
          "circle-stroke-color": "rgba(5,10,20,0.85)"
        }
      }, {
        id: id + "-halo", type: "circle", source: src, minzoom: 3.2,
        filter: [">=", ["coalesce", ["get", "magnitude"], 0], 4],
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["coalesce", ["get", "magnitude"], 4], 4, 16, 7, 30],
          "circle-color": "rgba(255,90,90,0.10)",
          "circle-stroke-width": 1,
          "circle-stroke-color": "rgba(255,90,90,0.28)"
        }
      }];
    }

    if (layer.kind === "weather") {
      return [{
        id: id + "-c", type: "circle", source: src,
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 3, 3, 6, 5.5, 9, 9],
          "circle-color": ["interpolate", ["linear"], ["coalesce", ["get", "temperature"], 15],
            -10, "#4f8cff", 0, "#64b5ff", 10, "#6fd3b3", 20, "#ffd166", 30, "#ff8a5c", 40, "#ff5a5a"],
          "circle-opacity": 0.9,
          "circle-stroke-width": 1,
          "circle-stroke-color": "rgba(5,10,20,0.55)"
        }
      }, {
        id: id + "-t", type: "symbol", source: src, minzoom: 6.7,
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
        id: id + "-c", type: "circle", source: src, minzoom: 4.4,
        paint: {
          "circle-radius": 10,
          "circle-color": ["step", ["coalesce", ["get", "aqi"], 0],
            "#4ade80", 20, "#f2d64b", 40, "#ff9f43", 60, "#ff5a5a", 80, "#b06bff", 100, "#7f1d1d"],
          "circle-opacity": 0.82,
          "circle-stroke-width": 1,
          "circle-stroke-color": "rgba(5,10,20,0.6)"
        }
      }, {
        id: id + "-t", type: "symbol", source: src, minzoom: 5.2,
        layout: {
          "text-field": ["to-string", ["coalesce", ["get", "aqi"], 0]],
          "text-font": font,
          "text-size": 9,
          "text-allow-overlap": true
        },
        paint: { "text-color": "#08111f" }
      }];
    }

    if (layer.kind === "events") {
      return [{
        id: id + "-c", type: "circle", source: src, minzoom: 3.5,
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

    if (layer.kind === "sea") {
      return [{
        id: id + "-c", type: "circle", source: src, minzoom: 4.2,
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 4, 4, 7, 7],
          "circle-color": ["interpolate", ["linear"], ["coalesce", ["get", "wave_height"], 0],
            0, "#7dd3fc", 1, "#38bdf8", 2, "#0ea5e9", 4, "#1d4ed8"],
          "circle-opacity": 0.88,
          "circle-stroke-width": 1,
          "circle-stroke-color": "rgba(5,10,20,0.55)"
        }
      }, {
        id: id + "-t", type: "symbol", source: src, minzoom: 6.4,
        layout: {
          "text-field": ["concat", ["to-string", ["coalesce", ["get", "wave_height"], 0]], "m"],
          "text-font": font,
          "text-size": 10,
          "text-offset": [0, 1.1],
          "text-anchor": "top",
          "text-allow-overlap": false
        },
        paint: { "text-color": "#bfe3ff", "text-halo-color": "rgba(5,10,20,0.9)", "text-halo-width": 1 }
      }];
    }

    if (layer.kind === "flood") {
      return [{
        id: id + "-c", type: "circle", source: src, minzoom: 4.2,
        paint: {
          "circle-radius": 5,
          "circle-color": "#60a5fa",
          "circle-opacity": 0.85,
          "circle-stroke-width": 1,
          "circle-stroke-color": "rgba(96,165,250,0.35)"
        }
      }, {
        id: id + "-t", type: "symbol", source: src, minzoom: 6.4,
        layout: {
          "text-field": ["to-string", ["round", ["coalesce", ["get", "discharge"], 0]]],
          "text-font": font,
          "text-size": 9.5,
          "text-offset": [0, 1.1],
          "text-anchor": "top"
        },
        paint: { "text-color": "#c7e2ff", "text-halo-color": "rgba(5,10,20,0.9)", "text-halo-width": 1 }
      }];
    }

    if (layer.kind === "planes") {
      return [{
        id: id + "-i", type: "symbol", source: src,
        layout: {
          "icon-image": "plane-symbol",
          "icon-size": ["interpolate", ["linear"], ["zoom"], 4, 0.18, 7, 0.3, 10, 0.52],
          "icon-rotate": ["coalesce", ["get", "track"], 0],
          "icon-rotation-alignment": "map",
          "icon-allow-overlap": true,
          "icon-ignore-placement": true
        },
        paint: { "icon-color": "#8cc8ff", "icon-halo-width": 0.6, "icon-halo-color": "rgba(5,10,20,0.75)" }
      }, {
        id: id + "-t", type: "symbol", source: src, minzoom: 7.2,
        layout: {
          "text-field": ["coalesce", ["get", "callsign"], ""],
          "text-font": font,
          "text-size": 10,
          "text-offset": [0, 1.2],
          "text-anchor": "top",
          "text-allow-overlap": false
        },
        paint: { "text-color": "#b9d7f7", "text-halo-color": "rgba(5,10,20,0.9)", "text-halo-width": 1 }
      }];
    }

    if (layer.kind === "satellites") {
      return [{
        id: id + "-c", type: "circle", source: src,
        paint: {
          "circle-radius": ["case", ["==", ["get", "highlight"], true], 7, 5],
          "circle-color": ["case", ["==", ["get", "highlight"], true], "#ffd166", "#c9a227"],
          "circle-opacity": 0.95,
          "circle-stroke-width": 1,
          "circle-stroke-color": "rgba(5,10,20,0.6)"
        }
      }, {
        id: id + "-t", type: "symbol", source: src, minzoom: 4.2,
        layout: {
          "text-field": ["get", "label"],
          "text-font": font,
          "text-size": 10,
          "text-offset": [0, 1],
          "text-anchor": "top",
          "text-allow-overlap": true
        },
        paint: { "text-color": "#ffe2a1", "text-halo-color": "rgba(5,10,20,0.9)", "text-halo-width": 1.2 }
      }];
    }

    if (layer.kind === "traffic") {
      return [{
        id: id + "-c", type: "circle", source: src,
        paint: {
          "circle-radius": 14,
          "circle-color": "rgba(255,159,67,0.18)",
          "circle-stroke-width": 1.5,
          "circle-stroke-color": "#ff9f43"
        }
      }, {
        id: id + "-t", type: "symbol", source: src,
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
        id: id + "-c", type: "circle", source: src, minzoom: 5,
        paint: {
          "circle-radius": 3.4,
          "circle-color": "#c084fc",
          "circle-opacity": 0.8,
          "circle-stroke-width": 0.5,
          "circle-stroke-color": "rgba(5,10,20,0.6)"
        }
      }];
    }

    if (layer.kind === "poi") {
      return [{
        id: id + "-c", type: "circle", source: src, minzoom: 5,
        paint: {
          "circle-radius": 4,
          "circle-color": "rgba(148,163,184,0.75)",
          "circle-stroke-width": 0.5,
          "circle-stroke-color": "rgba(5,10,20,0.6)"
        }
      }];
    }

    if (layer.kind === "fire") {
      return [{
        id: id + "-c", type: "circle", source: src, minzoom: 3.5,
        paint: {
          "circle-radius": 5,
          "circle-color": "#ff7a45",
          "circle-opacity": 0.85,
          "circle-stroke-width": 1,
          "circle-stroke-color": "rgba(255,122,69,0.35)"
        }
      }];
    }

    if (layer.kind === "ships") {
      return [{
        id: id + "-c", type: "circle", source: src, minzoom: 4,
        paint: {
          "circle-radius": 3.2,
          "circle-color": "#38bdf8",
          "circle-opacity": 0.8
        }
      }];
    }

    return [];
  }

  function prepareIcons() {
    var map = state.map;
    if (!map) return;
    if (map.hasImage("plane-symbol")) return;
    var size = 64;
    var canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    var ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.translate(size / 2, size / 2);
    ctx.beginPath();
    // Basit uçak silueti, kuzeye bakar.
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
    var image = ctx.getImageData(0, 0, size, size);
    map.addImage("plane-symbol", image, { sdf: true });
  }

  function addBaseHitLayers() {
    // Tıklama için görünmez geniş alan yok; doğrudan çizim katmanları kullanılır.
  }

  function interactiveLayerIds() {
    var ids = [];
    CFG.LAYERS.forEach(function (layer) {
      if (!state.enabled[layer.id] || !state.data[layer.id]) return;
      layerSpecs(layer).forEach(function (spec) {
        if (state.map.getLayer(spec.id)) ids.push(spec.id);
      });
    });
    return ids;
  }

  var hoverAt = 0;
  function hoverCursor(e) {
    var now = Date.now();
    if (now - hoverAt < 80) return;
    hoverAt = now;
    var ids = interactiveLayerIds();
    if (!ids.length) return;
    var hits = state.map.queryRenderedFeatures(e.point, { layers: ids });
    state.map.getCanvas().style.cursor = hits.length ? "pointer" : "";
  }

  /* ---------- popup ---------- */

  function popupHtml(layer, props, coordinates) {
    var p = props || {};
    var rows = [];
    function row(k, v) { if (v != null && v !== "") rows.push("<dt>" + U.escapeHtml(k) + "</dt><dd>" + v + "</dd>"); }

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
      row("Güncelleme", U.fmtTime(p.updated_at));
    } else if (layer.kind === "air") {
      row("Avrupa AQI", fmtNum(p.aqi, 0));
      row("PM10", fmtNum(p.pm10, 1) + " µg/m³");
      row("PM2.5", fmtNum(p.pm2_5, 1) + " µg/m³");
      row("Güncelleme", U.fmtTime(p.updated_at));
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
      var hist = (state.data.traffic && state.data.traffic.history) || [];
      if (hist.length > 1) rows.push("<dt>Son 12 sa</dt><dd>" + sparkline(hist) + "</dd>");
    } else if (layer.kind === "transit") {
      row("Ad", U.escapeHtml(p.name || p.label || "—"));
      if (p.line) row("Hat", U.escapeHtml(p.line));
      row("Tür", U.escapeHtml(p.mode || p.direction || "—"));
      row("Güncelleme", U.fmtTime(p.updated_at));
    } else if (layer.kind === "poi") {
      row("Ad", U.escapeHtml(p.name || "—"));
      row("Tür", U.escapeHtml(p.category || p.kind || "—"));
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
    } else if (layer.kind === "fire") {
      row("Parlaklık", fmtNum(p.brightness, 1));
      row("Güven", U.escapeHtml(p.confidence || "—"));
      row("Zaman", U.fmtTime(p.time || p.updated_at));
    } else if (layer.kind === "ships") {
      row("Ad", U.escapeHtml(p.name || "anonim"));
      row("Hız", fmtNum(p.speed, 1) + " kn");
      row("Rota", fmtNum(p.course, 0) + "°");
      row("Zaman", U.fmtTime(p.updated_at));
    }

    var link = p.url
      ? '<a href="' + U.escapeHtml(p.url) + '" target="_blank" rel="noopener">kaynağa git</a>'
      : '<span></span>';

    return '<h4>' + U.escapeHtml(layer.name) + "</h4>" +
      "<dl>" + rows.join("") + "</dl>" +
      '<div class="popup-source"><span>' + U.escapeHtml(p.source || layer.sourceName) +
      " · " + U.fmtAge(p.updated_at) + " önce</span>" + link + "</div>";
  }

  function sparkline(history) {
    var vals = history.slice(-48).map(function (h) { return Number(h.index); })
      .filter(function (v) { return isFinite(v); });
    if (vals.length < 2) return "—";
    var w = 120, h = 28;
    var min = Math.min.apply(null, vals);
    var max = Math.max.apply(null, vals);
    var span = max - min || 1;
    var pts = vals.map(function (v, i) {
      var x = (i / (vals.length - 1)) * w;
      var y = h - ((v - min) / span) * (h - 4) - 2;
      return x.toFixed(1) + "," + y.toFixed(1);
    }).join(" ");
    return '<svg class="popup-spark" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + " " + h +
      '" aria-hidden="true"><polyline fill="none" stroke="#ff9f43" stroke-width="1.6" points="' + pts + '"/></svg>';
  }

  function onMapClick(e) {
    var ids = interactiveLayerIds();
    if (!ids.length) return;
    var hits = state.map.queryRenderedFeatures(e.point, { layers: ids })
      .filter(function (h) { return !/-halo$/.test(h.layer.id); }); // halo süs, tıklamayı çalmasın
    if (!hits.length) return;
    var hit = hits[0];
    var layerId = hit.layer.id.replace(/-(c|t|i|halo)$/, "");
    var layer = layerById(layerId);
    if (!layer) return;
    openPopup(layer, hit.feature || hit);
  }

  function openPopup(layer, feature) {
    if (state.popup) state.popup.remove();
    var coords = feature.geometry && feature.geometry.coordinates;
    if (!coords) return;
    var html = popupHtml(layer, feature.properties, coords);
    state.popup = new maplibregl.Popup({ closeButton: true, maxWidth: "320px", offset: 10 })
      .setLngLat(coords)
      .setHTML(html)
      .addTo(state.map);
  }

  /* ---------- veri yükleme ---------- */

  function loadManifest(isBoot) {
    return fetchJSON(DATA + "manifest.json?t=" + Date.now()).then(function (manifest) {
      state.manifest = manifest;
      state.manifestAt = Date.now();
      renderLayerPanel();
      updateHealth();
      updateTabHeaderAges();
      var pending = [];

      CFG.LAYERS.forEach(function (layer) {
        var src = srcEntry(layer.sourceId);
        if (!src || !src.active) {
          if (src && !src.active) {
            state.enabled[layer.id] = false;
          }
          return;
        }
        // Kapalı katmanın dosyası ilk açılışta indirilmez; panel sayısı manifestten gelir.
        // Böylece açılış yalnızca açık katmanları yükler (OSM 1 MB, İzmir, trafik vb. hariç).
        if (!state.enabled[layer.id]) return;
        if (state.sourceStamp[layer.sourceId] !== src.last_success || !state.data[layer.id]) {
          state.sourceStamp[layer.sourceId] = src.last_success;
          pending.push(loadLayer(layer, src));
        }
      });

      CFG.SIDE_SOURCES.forEach(function (side) {
        var src = srcEntry(side.id);
        if (!src || !src.active || !side.file) return;
        if (state.sourceStamp[side.id] !== src.last_success || !state.data[side.id]) {
          state.sourceStamp[side.id] = src.last_success;
          pending.push(loadLayer(side, src));
        }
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

  function loadLayer(layer, entry) {
    if (!layer.file) return Promise.resolve();
    return fetchJSON(DATA + layer.file + "?t=" + Date.now()).then(function (json) {
      if (!json) throw new Error("boş yanıt");
      state.data[layer.id] = json;
      state.layerMeta[layer.id] = {
        loadedAt: Date.now(),
        lastSuccess: entry ? entry.last_success : null,
        count: countOf(layer, json)
      };
      delete state.errors[layer.id];
      afterData(layer, json);
      requestRender();
      renderLayerPanel();
      updateTabData();
    }).catch(function (err) {
      state.errors[layer.id] = err.message;
      console.warn("katman okunamadı:", layer.id, err.message);
      renderLayerPanel();
    });
  }

  function countOf(layer, json) {
    if (!json) return 0;
    if (layer.id === "traffic") return (json.history || []).length || (json.features ? json.features.length : 0);
    if (layer.id === "radar") return (json.frames || []).length;
    if (json.features) return json.features.length;
    if (layer.id === "satellites" && json.satellites) return json.satellites.length;
    if (layer.id === "tcmb" && json.rates) return Object.keys(json.rates).length;
    if (layer.id === "izmir") return json.count || (json.datasets ? json.datasets.length : 0);
    if (layer.id === "gazete") {
      var n = 0;
      (json.sections || []).forEach(function (s) { n += (s.items || []).length; });
      return n;
    }
    return json.count || 0;
  }

  function afterData(layer, json) {
    if (layer.id === "weather") {
      fillProvinceList(json);
      updateStatusFromWeather();
    }
    if (layer.kind === "satellites") {
      loadSatellites(json);
    }
    if (layer.id === "radar") {
      loadRadarLive(json);
    }
    if (layer.id === "earthquakes" && !state.enabled.earthquakes) {
      // Varsayılan açık; kullanıcı kapattıysa dokunma.
    }
  }

  function loadRadarLive(archive) {
    var radar = state.radar;
    radar.host = (archive && archive.host) || radar.host;
    var frames = (archive && archive.frames) || [];
    if (frames.length) {
      radar.frames = frames;
      radar.mode = "arşiv";
      state.layerMeta.radar = {
        loadedAt: Date.now(), count: frames.length, mode: "arşiv",
        lastSuccess: (state.layerMeta.radar || {}).lastSuccess
      };
      requestRender();
      renderLayerPanel();
    }

    // Radar kapalıyken canlı uç noktayı yorma; katman açıldığında tazelenir.
    if (!state.enabled.radar) return;

    // Arşiv 15 dakikaya kadar eski olabilir; tarayıcı canlıyı doğrudan dener.
    var controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, 6000) : null;
    fetch("https://api.rainviewer.com/public/weather-maps.json",
      { cache: "no-store", signal: controller ? controller.signal : undefined })
      .then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      })
      .then(function (json) {
        var past = json && json.radar && json.radar.past;
        if (!Array.isArray(past) || !past.length) throw new Error("radar karesi yok");
        var list = [];
        past.slice(-13).forEach(function (f) {
          if (f && f.path && isFinite(f.time)) list.push({ time: f.time, path: f.path });
        });
        if (!list.length) throw new Error("geçerli kare yok");
        if (timer) clearTimeout(timer);
        radar.frames = list;
        radar.host = json.host || radar.host;
        radar.mode = "canlı";
        radar.index = 0;
        state.layerMeta.radar = {
          loadedAt: Date.now(), count: list.length, mode: "canlı",
          lastSuccess: new Date().toISOString()
        };
        if (state.enabled.radar) requestRender();
        renderLayerPanel();
      })
      .catch(function (err) {
        if (timer) clearTimeout(timer);
        console.warn("RainViewer canlı alınamadı, arşiv kalıyor:", err.message);
      });
  }

  /* ---------- uydu katmanı ---------- */

  function loadSatellites(archive) {
    // Önce CelesTrak'tan canlı TLE dene, olmazsa manifest arşivine düş.
    // CelesTrak bazen yanıt vermeden asılı kalıyor; 8 saniyede kes.
    var controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, 8000) : null;
    fetch("https://celestrak.org/NORAD/elements/gp.php?GROUP=stations&FORMAT=tle",
      { cache: "no-store", signal: controller ? controller.signal : undefined })
      .then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.text();
      })
      .then(function (text) {
        var parsed = parseTle(text);
        if (!parsed.length) throw new Error("TLE boş");
        if (timer) clearTimeout(timer);
        setSatellites(parsed, "canlı");
      })
      .catch(function (err) {
        if (timer) clearTimeout(timer);
        console.warn("CelesTrak TLE alınamadı, arşiv kullanılıyor:", err.message);
        if (archive && archive.satellites && archive.satellites.length) {
          setSatellites(archive.satellites, "arşiv");
        }
      });
  }

  function parseTle(text) {
    var lines = String(text || "").split(/\r?\n/);
    var out = [];
    for (var i = 1; i < lines.length; i++) {
      var l1 = lines[i];
      var l2 = lines[i + 1];
      if (l1 && l2 && l1.charAt(0) === "1" && l2.charAt(0) === "2") {
        out.push({ name: (lines[i - 1] || "").trim(), line1: l1.trim(), line2: l2.trim() });
        i++;
      }
    }
    return out;
  }

  function setSatellites(list, mode) {
    if (!window.satellite) {
      console.warn("satellite.js yüklenemedi; uydu katmanı devre dışı.");
      return;
    }
    var records = [];
    list.forEach(function (item) {
      try {
        var rec = window.satellite.twoline2satrec(item.line1, item.line2);
        if (rec && !rec.error) {
          records.push({ name: item.name, rec: rec, line1: item.line1, line2: item.line2 });
        }
      } catch (e) { /* bozuk TLE atlanır */ }
    });
    if (!records.length) return;
    state.sat.records = records;
    state.sat.mode = mode;
    state.sat.updated = new Date().toISOString();
    state.layerMeta.satellites = { loadedAt: Date.now(), count: records.length, mode: mode };
    updateSatellitePositions();
    if (state.sat.timer) clearInterval(state.sat.timer);
    state.sat.timer = setInterval(updateSatellitePositions, 1000);
    renderLayerPanel();
  }

  function tleEpochIso(line1) {
    // TLE 1. satır 19-32: YYDDD.DDDDDDDD, UTC.
    try {
      var raw = line1.slice(18, 32).trim();
      var yy = parseInt(raw.slice(0, 2), 10);
      var doy = parseFloat(raw.slice(2));
      if (!isFinite(yy) || !isFinite(doy)) return null;
      var year = yy < 57 ? 2000 + yy : 1900 + yy;
      var ms = Date.UTC(year, 0, 1) + (doy - 1) * 86400000;
      return new Date(ms).toISOString();
    } catch (e) { return null; }
  }

  function updateSatellitePositions() {
    var map = state.map;
    if (!map || !state.sat.records.length || !state.styleReady) return;
    if (!state.enabled.satellites) return;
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
        var vx = pv.velocity.x, vy = pv.velocity.y, vz = pv.velocity.z;
        var speed = Math.sqrt(vx * vx + vy * vy + vz * vz);
        var isIss = /ISS|ZARYA/i.test(item.name);
        features.push({
          type: "Feature",
          geometry: { type: "Point", coordinates: [lon, lat] },
          properties: {
            label: item.name || "uydu",
            name: item.name,
            height: Math.round(geo.height),
            velocity: Math.round(speed * 100) / 100,
            highlight: isIss,
            tle_epoch: tleEpochIso(item.line1),
            updated_at: now.toISOString(),
            source: "CelesTrak",
            url: "https://celestrak.org/NORAD/elements/gp.php?GROUP=stations&FORMAT=tle"
          }
        });
      } catch (e) { /* konum hesabı hatası o uyduyu atlar */ }
    });
    var fc = { type: "FeatureCollection", features: features };
    state.data.satellites = fc;
    var src = map.getSource("src-satellites");
    if (src) src.setData(fc);
    else requestRender();
  }

  /* ---------- panel ---------- */

  function radarLegendHtml() {
    // Radarı açan kişiye rengin ne anlama geldiğini söyler; kare saati sabittir,
    // animasyon ilerledikçe panelin yeniden çizilmesine gerek kalmaz.
    var frames = state.radar.frames || [];
    var last = frames.length ? frames[frames.length - 1] : null;
    var stamp = "";
    if (last && isFinite(last.time)) {
      var ms = last.time > 1e11 ? last.time : last.time * 1000;
      var d = new Date(ms);
      if (isFinite(d.getTime())) {
        stamp = d.toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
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

  function renderLayerPanel() {
    var list = el("layer-list");
    if (!list) return;
    var now = Date.now();
    // Yeniden çizim odağı gövdeye düşürmesin; aynı katman satırına geri verilir.
    var focusId = null;
    var act = document.activeElement;
    var actRow = act && act.closest ? act.closest(".layer-row") : null;
    if (actRow && list.contains(actRow)) focusId = actRow.getAttribute("data-layer");
    var buckets = {};
    var seenOrder = [];

    CFG.LAYERS.forEach(function (layer) {
      var src = srcEntry(layer.sourceId);
      var meta = state.layerMeta[layer.id] || {};
      var data = state.data[layer.id];
      // Anahtar gerektiren katmanlar veri yoksa listede hiç görünmez.
      if (layer.keyGated && !data) return;
      // Kapalı katmanın verisi indirilmemiş olabilir; sayı manifestten okunur.
      var count = data
        ? (meta.count != null ? meta.count : countOf(layer, data))
        : (src && src.active ? (Number(src.count) || 0) : 0);
      var active = !!(src && src.active);
      var hasData = !!data;
      var enabled = !!state.enabled[layer.id];
      var stale = false;
      var lastIso = (src && src.last_success) || meta.lastSuccess || null;

      if (lastIso) {
        var age = (now - Date.parse(lastIso)) / 1000;
        stale = isFinite(age) && age > layer.staleAfter;
      }
      if (!active) stale = false;

      var badges = "";
      if (layer.optional && !active) badges += '<span class="badge badge-off">' +
        (layer.keyGated ? "anahtar yok" : "katman kapalı") + "</span>";
      else if (!active && !hasData) badges += '<span class="badge badge-off">kapalı</span>';
      if (stale) badges += '<span class="badge badge-stale">eski</span>';
      if (layer.live) {
        // Uydu katmanı CelesTrak'a ulaşamazsa arşive düşer; rozet bunu söyler.
        if (meta.mode === "arşiv") badges += '<span class="badge badge-archive">arşiv</span>';
        else if (meta.mode === "canlı") badges += '<span class="badge badge-live">canlı</span>';
      }
      if (layer.archive && active) badges += '<span class="badge badge-archive">arşiv</span>';

      var metaText = count
        ? count + " kayıt · " + (lastIso ? U.fmtAge(lastIso, now) + " önce" : "saat bilinmiyor")
        : (hasData ? "0 kayıt" : (active ? "veri bekleniyor" : "veri yok"));

      var row = '<label class="layer-row ' + (enabled && active ? "is-on" : "is-off") +
        (stale ? " is-stale" : "") + (active ? "" : " is-disabled") + '"' +
        ' data-layer="' + layer.id + '">' +
        '<input type="checkbox" ' + (enabled && active ? "checked" : "") +
        (active ? "" : " disabled") + ' aria-label="' + U.escapeHtml(layer.name) + ' katmanı">' +
        '<span class="layer-icon" style="color:' + layer.color + '">' + CFG.ICONS[layer.icon] + "</span>" +
        '<span class="layer-main">' +
          '<span class="layer-name"><span class="layer-title">' + U.escapeHtml(layer.name) + "</span>" + badges + "</span>" +
          '<span class="layer-meta"><span class="layer-age">' + metaText + "</span></span>" +
        "</span>" +
        '<span class="layer-switch" aria-hidden="true"></span>' +
        "</label>";

      if (layer.id === "radar" && enabled && state.radar.frames.length) row += radarLegendHtml();

      var gid = layer.group || "diger";
      if (!buckets[gid]) { buckets[gid] = []; seenOrder.push(gid); }
      buckets[gid].push({ active: active, enabled: enabled, html: row });
    });

    // Gruplar sırayla çizilir; boş grup hiç görünmez.
    function groupHtml(id, name, items) {
      var on = 0;
      items.forEach(function (it) { if (it.enabled && it.active) on++; });
      var body = "";
      items.forEach(function (it) { body += it.html; });
      return '<div class="layer-group" role="group" aria-labelledby="grp-' + id + '">' +
        '<h3 class="layer-group-head" id="grp-' + id + '">' +
          "<span>" + U.escapeHtml(name) + "</span>" +
          '<span class="layer-group-count" aria-label="' + on + " / " + items.length + ' katman açık">' +
            on + "/" + items.length + "</span>" +
        "</h3>" + body + "</div>";
    }

    var html = "";
    var placed = {};
    (CFG.GROUPS || []).forEach(function (g) {
      placed[g.id] = true;
      var items = buckets[g.id];
      if (items && items.length) html += groupHtml(g.id, g.name, items);
    });
    seenOrder.forEach(function (id) {
      if (placed[id]) return;
      html += groupHtml(id, "Diğer", buckets[id]);
    });

    list.innerHTML = html;
    if (focusId) {
      var again = list.querySelector('.layer-row[data-layer="' + focusId + '"] input');
      if (again) again.focus({ preventScroll: true });
    }
    el("manifest-age").textContent = state.manifestAt ? "manifest " + U.fmtAge(new Date(state.manifestAt).toISOString()) + " önce" : "";
  }

  function bindLayerPanel() {
    el("layer-list").addEventListener("change", function (e) {
      var input = e.target;
      if (!input || input.type !== "checkbox") return;
      var row = input.closest(".layer-row");
      if (!row) return;
      var id = row.getAttribute("data-layer");
      var layer = layerById(id);
      if (!layer) return;
      var src = srcEntry(layer.sourceId);
      if (!src || !src.active) return;
      state.enabled[id] = input.checked;
      persistLayers();
      if (input.checked && !state.data[id] && layer.file) {
        loadLayer(layer, src);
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
      if (saved && typeof saved[layer.id] === "boolean") state.enabled[layer.id] = saved[layer.id];
      else state.enabled[layer.id] = !!layer.defaultOn;
    });
  }

  /* ---------- sağlık ---------- */

  function updateHealth() {
    var counts = HEALTH.render(state.manifest, el("health-body"));
    HEALTH.pill(counts, el("status-btn"), el("status-dot"), el("status-text"));
  }

  function bindHealthModal() {
    var modal = el("health-modal");
    var lastFocus = null;

    function focusables() {
      return Array.prototype.slice.call(
        modal.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')
      ).filter(function (node) { return !node.disabled && node.offsetParent !== null; });
    }

    function open() {
      lastFocus = document.activeElement;
      updateHealth();
      modal.hidden = false;
      var close = el("health-close");
      if (close) close.focus();
    }

    function close() {
      modal.hidden = true;
      if (lastFocus && typeof lastFocus.focus === "function") lastFocus.focus();
    }

    el("health-open").addEventListener("click", open);
    el("status-btn").addEventListener("click", open);
    el("health-close").addEventListener("click", close);
    modal.addEventListener("click", function (e) { if (e.target === modal) close(); });
    modal.addEventListener("keydown", function (e) {
      if (e.key !== "Tab") return;
      var items = focusables();
      if (!items.length) return;
      var first = items[0];
      var last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && !modal.hidden) close();
    });
  }

  /* ---------- alt panel ---------- */

  function bindTabs() {
    var tabs = Array.prototype.slice.call(document.querySelectorAll(".tab"));

    function activate(tab, focus) {
      tabs.forEach(function (t) {
        var on = t === tab;
        t.classList.toggle("is-active", on);
        t.setAttribute("aria-selected", on ? "true" : "false");
        t.tabIndex = on ? 0 : -1;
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
      tab.addEventListener("keydown", function (e) {
        var index = tabs.indexOf(tab);
        var next = -1;
        if (e.key === "ArrowRight") next = (index + 1) % tabs.length;
        else if (e.key === "ArrowLeft") next = (index - 1 + tabs.length) % tabs.length;
        else if (e.key === "Home") next = 0;
        else if (e.key === "End") next = tabs.length - 1;
        if (next < 0) return;
        e.preventDefault();
        activate(tabs[next], true);
        if (window.innerWidth <= 860) setSheet(true);
      });
    });

    activate(document.querySelector(".tab.is-active") || tabs[0], false);

    function setSheet(open) {
      el("bottom-panel").classList.toggle("is-open", open);
      var btn = el("sheet-toggle");
      if (btn) btn.setAttribute("aria-expanded", open ? "true" : "false");
    }

    el("sheet-toggle").addEventListener("click", function () {
      setSheet(!el("bottom-panel").classList.contains("is-open"));
    });
  }

  function updateTabHeaderAges() {
    // Alt panel başlıklarında yaş bilgisi gerekmiyor; manifest yaşı yeterli.
  }

  function updateTabData() {
    renderQuakeList();
    renderEconomy();
    renderGazette();
  }

  function renderQuakeList() {
    var pane = el("tab-quakes");
    if (!pane) return;
    var data = state.data.earthquakes;
    if (!data || !data.features) {
      pane.innerHTML = '<p class="empty">Deprem verisi bekleniyor…</p>';
      return;
    }
    var dayAgo = Date.now() - 24 * 3600 * 1000;
    var items = data.features.slice().filter(function (f) {
      var t = Date.parse(f.properties.time || f.properties.updated_at);
      return isFinite(t) && t >= dayAgo;
    }).sort(function (a, b) {
      return (b.properties.magnitude || 0) - (a.properties.magnitude || 0);
    }).slice(0, 40);

    if (!items.length) {
      pane.innerHTML = '<p class="empty">Son 24 saatte kayıtlı deprem yok.</p>';
      return;
    }

    var src = srcEntry("afad");
    var html = '<div class="quake-list">';
    items.forEach(function (f, i) {
      var p = f.properties;
      html += '<button class="quake-item" type="button" data-quake="' + i + '">' +
        '<span class="mag" style="background:' + magColor(p.magnitude) + '22;color:' + magColor(p.magnitude) + ';border:1px solid ' + magColor(p.magnitude) + '55">' +
          fmtNum(p.magnitude, 1) + "</span>" +
        '<span class="quake-place"><b>' + U.escapeHtml(p.label || p.place || "—") + "</b>" +
          "<span>" + fmtNum(p.depth, 1) + " km derinlik · " + U.escapeHtml(p.source || "AFAD") + "</span></span>" +
        '<span class="quake-time">' + U.fmtClock(p.time) + "</span>" +
      "</button>";
    });
    html += "</div>";
    html += '<p class="panel-note">AFAD son 24 saat, büyüklüğe göre sıralı. Kaynak yaşı: ' +
      U.fmtAge(src && src.last_success) + " önce.</p>";
    pane.innerHTML = html;

    pane.querySelectorAll(".quake-item").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var idx = Number(btn.getAttribute("data-quake"));
        var feature = items[idx];
        if (!feature) return;
        var c = feature.geometry.coordinates;
        state.map.flyTo({ center: c, zoom: 7.4, duration: 900 });
        if (window.innerWidth <= 860) el("bottom-panel").classList.remove("is-open");
        setTimeout(function () {
          openPopup(layerById("earthquakes"), feature);
        }, 950);
      });
    });
  }

  function renderEconomy() {
    var pane = el("tab-economy");
    if (!pane) return;
    var data = state.data.tcmb;
    if (!data || !data.rates) {
      pane.innerHTML = '<p class="empty">TCMB kurları bekleniyor…</p>';
      return;
    }
    var order = ["USD", "EUR", "GBP"];
    var html = '<div class="rate-grid">';
    order.forEach(function (code) {
      var r = data.rates[code];
      if (!r) return;
      html += '<div class="rate-card"><span class="code">' + code + "</span>" +
        '<span class="value">' + (r.buying != null ? fmtNum(r.buying, 4) : "—") + "</span>" +
        '<span class="sub">alış · satış ' + (r.selling != null ? fmtNum(r.selling, 4) : "—") + "</span></div>";
    });
    html += "</div>";
    html += '<p class="panel-note">TCMB gösterge kurları, kaynak tarihi ' + U.escapeHtml(data.date || "—") +
      " · çekildi " + U.fmtAge(data.fetched_at) + " önce. Bilgi amaçlıdır, işlem dayanağı değildir.</p>";
    pane.innerHTML = html;
  }

  function renderGazette() {
    var pane = el("tab-gazette");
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
        html += '<a class="gazette-item" href="' + U.escapeHtml(item.url) + '" target="_blank" rel="noopener">' +
          U.escapeHtml(item.title) + "</a>";
      });
      html += "</div>";
    });
    html += '<p class="panel-note">Günün Resmî Gazete fihristi. Tam metin ve ekler kaynak sitededir.</p>';
    pane.innerHTML = html;
  }

  /* ---------- arama ---------- */

  function fillProvinceList(weather) {
    var datalist = el("province-list");
    if (!datalist) return;
    var names = [];
    (weather.features || []).forEach(function (f) {
      var name = f.properties && (f.properties.place || f.properties.label);
      if (name) names.push(name);
    });
    if (!names.length) return;
    names.sort(function (a, b) { return a.localeCompare(b, "tr"); });
    datalist.innerHTML = names.map(function (n) {
      return '<option value="' + U.escapeHtml(n) + '"></option>';
    }).join("");
  }

  function findProvince(query) {
    var q = String(query || "").trim().toLocaleLowerCase("tr");
    if (!q) return null;
    var list = [];
    var weather = state.data.weather;
    if (weather && weather.features) {
      list = weather.features.map(function (f) {
        return {
          name: f.properties.place || f.properties.label,
          lon: f.geometry.coordinates[0],
          lat: f.geometry.coordinates[1]
        };
      });
    }
    if (!list.length) list = CFG.FALLBACK_PROVINCES;
    for (var i = 0; i < list.length; i++) {
      var name = String(list[i].name || "").toLocaleLowerCase("tr");
      if (name === q) return list[i];
    }
    for (var j = 0; j < list.length; j++) {
      var n2 = String(list[j].name || "").toLocaleLowerCase("tr");
      if (n2.indexOf(q) === 0 || n2.indexOf(q) >= 0) return list[j];
    }
    return null;
  }

  function bindSearch() {
    var input = el("search-input");
    if (!input) return;
    function go() {
      var hit = findProvince(input.value);
      if (!hit) {
        toast('"' + input.value + '" için il bulunamadı. Listeden seçmeyi deneyin.');
        return;
      }
      state.map.flyTo({ center: [hit.lon, hit.lat], zoom: 8, duration: 1000 });
      input.blur();
    }
    input.addEventListener("change", function () {
      if (findProvince(input.value)) go();
    });
    input.addEventListener("keydown", function (e) {
      if (e.key === "Enter") go();
    });
  }

  /* ---------- tema ---------- */

  function initTheme() {
    var saved = null;
    try { saved = localStorage.getItem(STORE_THEME); } catch (e) {}
    if (saved === "dark" || saved === "light") state.theme = saved;
    else if (window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches) state.theme = "light";
    document.documentElement.setAttribute("data-theme", state.theme);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", state.theme === "dark" ? "#080e1a" : "#eef2f8");
  }

  function toggleTheme() {
    state.theme = state.theme === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", state.theme);
    try { localStorage.setItem(STORE_THEME, state.theme); } catch (e) {}
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", state.theme === "dark" ? "#080e1a" : "#eef2f8");
    if (state.map) state.map.setStyle(CFG.MAP_STYLES[state.theme]);
  }

  /* ---------- mobil panel ---------- */

  function bindMobile() {
    var layersBtn = el("layers-btn");
    var panel = el("layers-panel");
    function close() {
      panel.classList.remove("is-open");
      layersBtn.setAttribute("aria-expanded", "false");
    }
    layersBtn.addEventListener("click", function () {
      var open = panel.classList.toggle("is-open");
      layersBtn.setAttribute("aria-expanded", open ? "true" : "false");
    });
    el("layers-close").addEventListener("click", close);
    state.map.on("click", function () {
      if (window.innerWidth <= 860) close();
    });
    window.addEventListener("resize", function () {
      if (window.innerWidth > 860) {
        panel.classList.remove("is-open");
        el("bottom-panel").classList.add("is-open");
      }
    });
  }

  /* ---------- hava durumu rozeti ---------- */

  function updateStatusFromWeather() {
    // Hava katmanı için ekstra rozet gerekmiyor; manifest yaşı yeterli.
  }

  /* ---------- başlangıç ---------- */

  function bindChrome() {
    el("theme-btn").addEventListener("click", toggleTheme);
    bindSearch();
    bindTabs();
    bindHealthModal();
    bindLayerPanel();
    bindMobile();
    if (window.innerWidth > 860) el("bottom-panel").classList.add("is-open");
  }

  function boot() {
    initTheme();
    loadSavedLayers();
    window.addEventListener("error", function (e) {
      state.errors.__window = String((e && e.message) || e);
    });
    window.addEventListener("unhandledrejection", function (e) {
      state.errors.__promise = String((e && e.reason && (e.reason.message || e.reason)) || e);
    });
    initMap();
    bindChrome();
    state.booted = true;

    // Statik dosyaların CDN önbelleği için küçük bir gecikmeyle tazele.
    loadManifest(true).then(function () {
      updateTabData();
    });

    setInterval(function () { loadManifest(false); }, 60000);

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
