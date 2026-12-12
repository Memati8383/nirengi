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

  var DATA_DIR = "data/";
  var TZ = "Europe/Istanbul";
  var STORE_LAYERS = "nirengi-layers";
  var STORE_THEME = "nirengi-theme";
  var REFRESH_MS = 60000;

  // Alt panelin ilk sekmesi deprem listesidir; katman kapalı olsa da bu veri yüklenir.
  var DOCK_LAYERS = ["earthquakes"];

  var DRAW_ORDER = [
    "radar", "weather", "airquality", "sea", "flood", "poi", "transit", "izmir",
    "planes", "emsc", "events", "satellites", "traffic", "earthquakes"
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
    theme: "dark",
    popup: null,
    booted: false,
    styleReady: false,
    toastTimer: null,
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
    map.on("click", onMapClick);
    map.on("mousemove", onHover);
  }

  function onStyleReady() {
    state.styleReady = true;
    ensurePlaneIcon();
    renderAllLayers();
    updateSatellitePositions();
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

    if (layer.kind === "satellites") updateSatellitePositions();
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

    return [];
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
    if (!state.sat.timer) {
      state.sat.timer = setInterval(updateSatellitePositions, 1000);
    }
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
    if (layer.id === "weather") fillProvinceList(json);
    if (layer.id === "satellites") hydrateSatellites(json);
    if (layer.id === "radar") radarFromArchive(json);
    if (layer.id === "earthquakes" || layer.id === "tcmb" || layer.id === "gazete") renderTabs();
  }

  function loadLayer(layer) {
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
        if (!source || !source.active) {
          if (source) state.enabled[layer.id] = false;
          return;
        }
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
    if (!source || !source.active) {
      if (!hasData) badges += '<span class="badge badge-off">kapalı</span>';
      return badges;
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

    // Yeniden çizim odağı gövdeye düşürmesin; aynı satıra geri verilir.
    var activeEl = document.activeElement;
    var activeRow = activeEl && activeEl.closest ? activeEl.closest(".layer-row") : null;
    var focusLayer = activeRow && list.contains(activeRow) ? activeRow.getAttribute("data-layer") : null;

    var buckets = {};
    var order = [];

    CFG.LAYERS.forEach(function (layer) {
      var source = sourceOf(layer.sourceId);
      var meta = state.meta[layer.id] || {};
      var data = state.data[layer.id];
      var active = !!(source && source.active);
      var enabled = !!state.enabled[layer.id];
      var hasData = !!data;
      var lastIso = (source && source.last_success) || meta.lastSuccess || null;
      var count = hasData
        ? (meta.count != null ? meta.count : countOf(layer, data))
        : (active ? (Number(source.count) || 0) : 0);

      // Canlı kare/TLE alındıysa arşivin yaşı katmanı "eski" göstermemeli.
      var liveMode = !!(layer.live && meta.mode === "canlı");
      var stale = false;
      if (active && lastIso && !liveMode) {
        var age = (now - Date.parse(lastIso)) / 1000;
        stale = isFinite(age) && age > layer.staleAfter;
      }

      var metaText;
      if (liveMode) {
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
            badgesFor(layer, source, meta, hasData, stale) + "</span>" +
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
      var source = sourceOf(layer.sourceId);
      if (!source || !source.active) return;

      state.enabled[layer.id] = input.checked;
      persistLayers();

      if (input.checked && !state.data[layer.id] && layer.file) {
        loadLayer(layer);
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
      var history = (state.data.traffic && state.data.traffic.history) || [];
      if (history.length > 1) rows.push("<dt>Son 12 sa</dt><dd>" + sparkline(history) + "</dd>");
    } else if (layer.kind === "transit") {
      row("Ad", U.escapeHtml(p.name || p.label || "—"));
      if (p.line) row("Hat", U.escapeHtml(p.line));
      row("Tür", U.escapeHtml(p.mode || p.direction || "—"));
      row("Güncelleme", U.fmtTime(p.updated_at));
    } else if (layer.kind === "poi") {
      row("Ad", U.escapeHtml(p.name || "—"));
      row("Tür", U.escapeHtml(p.category || p.kind || "—"));
      row("Güncelleme", U.fmtTime(p.updated_at));
    }

    var link = p.url
      ? '<a href="' + U.escapeHtml(p.url) + '" target="_blank" rel="noopener">kaynağa git</a>'
      : "<span></span>";

    return "<h4>" + U.escapeHtml(layer.name) + "</h4>" +
      "<dl>" + rows.join("") + "</dl>" +
      '<div class="popup-source"><span>' +
        U.escapeHtml(p.source || layer.sourceName) + " · " +
        U.fmtAge(p.updated_at || p.time || p.seen_at) + " önce</span>" + link + "</div>";
  }

  function sparkline(history) {
    var values = history.slice(-48).map(function (item) { return Number(item.index); })
      .filter(function (value) { return isFinite(value); });
    if (values.length < 2) return "—";
    var width = 120;
    var height = 28;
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
    if (toggle) toggle.setAttribute("aria-expanded", open ? "true" : "false");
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
        state.map.flyTo({ center: feature.geometry.coordinates, zoom: 7.4, duration: 900 });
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
    html += '<p class="panel-note">TCMB gösterge kurları, kaynak tarihi ' +
      U.escapeHtml(data.date || "—") + " · çekildi " + U.fmtAge(data.fetched_at) +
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
        html += '<a class="gazette-item" href="' + U.escapeHtml(item.url) +
          '" target="_blank" rel="noopener">' + U.escapeHtml(item.title) + "</a>";
      });
      html += "</div>";
    });
    html += '<p class="panel-note">Günün Resmî Gazete fihristi. Tam metin ve ekler kaynak sitededir.</p>';
    pane.innerHTML = html;
  }

  /* ---------- arama ---------- */

  function fillProvinceList(weather) {
    var datalist = $("province-list");
    if (!datalist) return;
    var names = [];
    (weather.features || []).forEach(function (feature) {
      var name = feature.properties && (feature.properties.place || feature.properties.label);
      if (name) names.push(name);
    });
    if (!names.length) return;
    names.sort(function (a, b) { return a.localeCompare(b, "tr"); });
    datalist.innerHTML = names.map(function (name) {
      return '<option value="' + U.escapeHtml(name) + '"></option>';
    }).join("");
  }

  function findProvince(query) {
    var q = String(query || "").trim().toLocaleLowerCase("tr");
    if (!q) return null;

    var list = [];
    var weather = state.data.weather;
    if (weather && weather.features) {
      list = weather.features.map(function (feature) {
        return {
          name: feature.properties.place || feature.properties.label,
          lon: feature.geometry.coordinates[0],
          lat: feature.geometry.coordinates[1]
        };
      });
    }
    if (!list.length) list = CFG.FALLBACK_PROVINCES;

    var match = null;
    for (var i = 0; i < list.length && !match; i++) {
      if (String(list[i].name || "").toLocaleLowerCase("tr") === q) match = list[i];
    }
    for (var j = 0; j < list.length && !match; j++) {
      var name = String(list[j].name || "").toLocaleLowerCase("tr");
      if (name.indexOf(q) === 0) match = list[j];
    }
    for (var k = 0; k < list.length && !match; k++) {
      var inner = String(list[k].name || "").toLocaleLowerCase("tr");
      if (inner.indexOf(q) >= 0) match = list[k];
    }
    return match;
  }

  function bindSearch() {
    var input = $("search-input");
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
    input.addEventListener("keydown", function (event) {
      if (event.key === "Enter") go();
    });
  }

  /* ---------- tema ---------- */

  function applyTheme() {
    document.documentElement.setAttribute("data-theme", state.theme);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute("content", state.theme === "dark" ? "#070c16" : "#edf1f7");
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

    function close() {
      panel.classList.remove("is-open");
      button.setAttribute("aria-expanded", "false");
    }

    button.addEventListener("click", function () {
      var open = panel.classList.toggle("is-open");
      button.setAttribute("aria-expanded", open ? "true" : "false");
    });
    $("layers-close").addEventListener("click", close);
    state.map.on("click", function () {
      if (window.innerWidth <= 860) close();
    });
    window.addEventListener("resize", function () {
      if (window.innerWidth > 860) {
        close();
        setSheet(true);
      }
    });
  }

  /* ---------- başlangıç ---------- */

  function bindChrome() {
    $("theme-btn").addEventListener("click", toggleTheme);
    bindSearch();
    bindTabs();
    bindHealthModal();
    bindLayerPanel();
    bindMobile();
    if (window.innerWidth > 860) setSheet(true);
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
    state.booted = true;

    loadManifest(true).then(renderTabs);
    setInterval(function () { loadManifest(false); }, REFRESH_MS);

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
