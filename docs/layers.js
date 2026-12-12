/* Nirengi katman kataloğu.
 *
 * Bu dosya yalnızca veri ve görsel tanım taşır; davranış app.js içindedir.
 * Bir katmanın "kimliği" id alanıdır ve localStorage'da bu id saklanır.
 */
(function () {
  "use strict";

  // Harita stilleri OpenFreeMap üzerinden gelir: anahtarsız, ücretsiz, vektör.
  var MAP_STYLES = {
    dark: "https://tiles.openfreemap.org/styles/dark",
    light: "https://tiles.openfreemap.org/styles/positron"
  };

  // Panelde ve haritada kullanılan çizgi simgeleri. Renk CSS tarafından verilir.
  var ICONS = {
    quake: '<svg viewBox="0 0 24 24"><path d="M2 12h4l2-5 3 10 2.5-7 2 4h6.5"/></svg>',
    plane: '<svg viewBox="0 0 24 24"><path d="M21 12 3 19l4-7-4-7 18 7Z"/></svg>',
    satellite: '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="6" height="6" rx="1"/><path d="m4 4 3 3m13-3-3 3M4 20l3-3m13 3-3-3"/></svg>',
    weather: '<svg viewBox="0 0 24 24"><path d="M7 17a4 4 0 1 1 1-7.9A5 5 0 0 1 17.5 11 3 3 0 0 1 17 17H7Z"/><path d="M12 3v2M4.5 6.5 6 8M19.5 6.5 18 8"/></svg>',
    air: '<svg viewBox="0 0 24 24"><path d="M3 8h11a3 3 0 1 0-3-3M3 12h15a3 3 0 1 1-3 3M3 16h7"/></svg>',
    traffic: '<svg viewBox="0 0 24 24"><rect x="7" y="3" width="10" height="18" rx="3"/><circle cx="12" cy="8" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="12" cy="16" r="1.4"/></svg>',
    transit: '<svg viewBox="0 0 24 24"><rect x="5" y="3" width="14" height="14" rx="3"/><path d="M5 10h14M9 21l1.5-4M15 21l-1.5-4"/><circle cx="9" cy="14" r=".6"/><circle cx="15" cy="14" r=".6"/></svg>',
    poi: '<svg viewBox="0 0 24 24"><path d="M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11Z"/><circle cx="12" cy="10" r="2.4"/></svg>',
    radar: '<svg viewBox="0 0 24 24"><path d="M12 12 4 6"/><path d="M12 12a8 8 0 1 0 8 8"/><path d="M12 12a4 4 0 1 1-4 4"/><circle cx="12" cy="12" r="1"/></svg>',
    alert: '<svg viewBox="0 0 24 24"><path d="M12 3 2 20h20L12 3Z"/><path d="M12 9v5M12 17h.01"/></svg>',
    wave: '<svg viewBox="0 0 24 24"><path d="M2 8c2 0 2 2 4 2s2-2 4-2 2 2 4 2 2-2 4-2 2 2 4 2M2 14c2 0 2 2 4 2s2-2 4-2 2 2 4 2 2-2 4-2 2 2 4 2"/></svg>',
    drop: '<svg viewBox="0 0 24 24"><path d="M12 3s6 6.6 6 11a6 6 0 0 1-12 0c0-4.4 6-11 6-11Z"/></svg>',
    province: '<svg viewBox="0 0 24 24"><path d="M4 20V5l5 2 6-2 5 2v15l-5-2-6 2-5-2Z"/><path d="M9 7v13M15 5v13"/></svg>',
    district: '<svg viewBox="0 0 24 24"><path d="M4 6h7v5H4zM13 6h7v5h-7zM8 13h8v5H8z"/></svg>',
    unit: '<svg viewBox="0 0 24 24"><path d="M4 11 12 4l8 7v9H4v-9Z"/><path d="M10 20v-5h4v5"/></svg>',
    siren: '<svg viewBox="0 0 24 24"><path d="M7 17v-4a5 5 0 0 1 10 0v4"/><path d="M4 17h16v3H4zM12 3v2M5 6l1.5 1.5M19 6l-1.5 1.5"/></svg>',
    transport: '<svg viewBox="0 0 24 24"><path d="M4 16V8a2 2 0 0 1 2-2h9l4 4v6"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="18" r="2"/><path d="M4 12h13"/></svg>'
  };

  // Panelde görünen sıra bu dizidir; grup başlıkları GROUPS sırasına göre çizilir.
  var LAYERS = [
    {
      id: "earthquakes", name: "Depremler", sourceId: "afad", file: "afad.json",
      group: "afet", kind: "quakes", icon: "quake", color: "#ff6b6b",
      defaultOn: true, staleAfter: 3600, sourceName: "AFAD", archive: true
    },
    {
      id: "events", name: "Doğa olayları", sourceId: "eonet", file: "eonet.json",
      group: "afet", kind: "events", icon: "alert", color: "#ff9f43",
      defaultOn: true, staleAfter: 10800, sourceName: "NASA EONET", archive: true
    },
    {
      id: "emsc", name: "Depremler (EMSC)", sourceId: "emsc", file: "emsc.json",
      group: "afet", kind: "quakes", icon: "quake", color: "#f0a35e",
      defaultOn: false, staleAfter: 3600, sourceName: "EMSC", archive: true
    },
    {
      id: "weather", name: "Hava", sourceId: "weather", file: "weather.json",
      group: "hava", kind: "weather", icon: "weather", color: "#6ea8ff",
      defaultOn: true, staleAfter: 10800, sourceName: "Open-Meteo", archive: true
    },
    {
      id: "airquality", name: "Hava kalitesi", sourceId: "airquality", file: "airquality.json",
      group: "hava", kind: "air", icon: "air", color: "#4ade80",
      defaultOn: false, staleAfter: 10800, sourceName: "Open-Meteo Air Quality", archive: true
    },
    {
      id: "radar", name: "Yağış radarı", sourceId: "radar", file: "radar.json",
      group: "hava", kind: "radar", icon: "radar", color: "#60a5fa",
      defaultOn: false, staleAfter: 3600, sourceName: "RainViewer", live: true
    },
    {
      id: "sea", name: "Deniz durumu", sourceId: "sea", file: "sea.json",
      group: "hava", kind: "sea", icon: "wave", color: "#38bdf8",
      defaultOn: false, staleAfter: 10800, sourceName: "Open-Meteo Marine", archive: true
    },
    {
      id: "flood", name: "Nehir debisi", sourceId: "flood", file: "flood.json",
      group: "hava", kind: "flood", icon: "drop", color: "#60a5fa",
      defaultOn: false, staleAfter: 43200, sourceName: "Open-Meteo Flood", archive: true
    },
    {
      id: "planes", name: "Uçaklar", sourceId: "planes", file: "planes.json",
      group: "ulasim", kind: "planes", icon: "plane", color: "#7cc4ff",
      defaultOn: true, staleAfter: 3600, sourceName: "adsb.lol", archive: true
    },
    {
      id: "satellites", name: "Uydular", sourceId: "satellites", file: "satellites.json",
      group: "ulasim", kind: "satellites", icon: "satellite", color: "#ffd166",
      defaultOn: true, staleAfter: 21600, sourceName: "CelesTrak", live: true
    },
    {
      id: "traffic", name: "İstanbul trafiği", sourceId: "ibb_traffic", file: "ibb_traffic.json",
      group: "ulasim", kind: "traffic", icon: "traffic", color: "#ff9f43",
      defaultOn: false, staleAfter: 3600, sourceName: "İBB", archive: true
    },
    {
      id: "transit", name: "İstanbul raylı sistem", sourceId: "istanbul_transit", file: "istanbul_transit.json",
      group: "ulasim", kind: "transit", icon: "transit", color: "#c084fc",
      defaultOn: false, staleAfter: 259200, sourceName: "İBB / Metro İstanbul", archive: true
    },
    {
      id: "izmir", name: "İzmir ulaşım", sourceId: "izmir", file: "izmir.json",
      group: "ulasim", kind: "transit", icon: "transit", color: "#a78bfa",
      defaultOn: false, staleAfter: 172800, sourceName: "İzmir Açık Veri", archive: true
    },
    {
      id: "poi", name: "Hastaneler (OSM)", sourceId: "osm", file: "osm.json",
      group: "sehir", kind: "poi", icon: "poi", color: "#fca5a5",
      defaultOn: false, staleAfter: 1209600, sourceName: "OpenStreetMap", archive: true
    },
    {
      id: "emergency", name: "Acil noktalar (OSM)", sourceId: "osm_emergency", file: "osm_emergency.json",
      group: "sehir", kind: "facility", icon: "siren", color: "#fb7185",
      defaultOn: false, staleAfter: 1209600, sourceName: "OpenStreetMap", archive: true,
      colors: { fire_station: "#fb7185", police: "#60a5fa", ambulance: "#f472b6" }
    },
    {
      id: "transport", name: "Ulaşım tesisleri (OSM)", sourceId: "osm_transport", file: "osm_transport.json",
      group: "ulasim", kind: "facility", icon: "transport", color: "#38bdf8",
      defaultOn: false, staleAfter: 1209600, sourceName: "OpenStreetMap", archive: true,
      colors: { airport: "#38bdf8", rail: "#c084fc", bus: "#fbbf24", ferry: "#22d3ee", port: "#34d399" }
    },
    {
      id: "provinces", name: "İller", group: "yerlesim", kind: "admin", level: "province",
      icon: "province", color: "#93c5fd", defaultOn: true, static: true,
      sourceName: "TurkiyeAPI · OSM (ODbL)"
    },
    {
      id: "districts", name: "İlçeler", group: "yerlesim", kind: "admin", level: "district",
      icon: "district", color: "#7dd3fc", defaultOn: true, static: true,
      sourceName: "TurkiyeAPI · OSM (ODbL)"
    },
    {
      id: "units", name: "Mahalleler ve köyler", group: "yerlesim", kind: "admin", level: "unit",
      icon: "unit", color: "#fbbf24", defaultOn: false, static: true,
      sourceName: "TurkiyeAPI · TÜİK · OSM (ODbL)"
    }
  ];

  // Katman panelinin bölümleri. Boş grup çizilmez.
  var GROUPS = [
    { id: "afet", name: "Deprem ve afet" },
    { id: "hava", name: "Hava ve deniz" },
    { id: "ulasim", name: "Ulaşım ve gökyüzü" },
    { id: "sehir", name: "Şehir ve acil" },
    { id: "yerlesim", name: "Yerleşim" }
  ];

  // Manifest'te izlenen ama haritaya çizilmeyen kaynaklar (alt panel ve sağlık).
  // USGS ayrı bir kaynak değildir; AFAD çöktüğünde toplayıcı içinde devreye girer.
  var SIDE_SOURCES = [
    { id: "tcmb", file: "tcmb.json", staleAfter: 93600, sourceName: "TCMB" },
    { id: "gazete", file: "gazete.json", staleAfter: 43200, sourceName: "Resmî Gazete" }
  ];

  // Hava katmanı yüklenemezse arama yine çalışsın diye küçük yedek liste.
  var FALLBACK_PROVINCES = [
    { name: "İstanbul", lat: 41.01, lon: 28.98 },
    { name: "Ankara", lat: 39.93, lon: 32.86 },
    { name: "İzmir", lat: 38.42, lon: 27.14 },
    { name: "Adana", lat: 37.0, lon: 35.32 },
    { name: "Antalya", lat: 36.9, lon: 30.71 },
    { name: "Bursa", lat: 40.19, lon: 29.06 },
    { name: "Diyarbakır", lat: 37.91, lon: 40.24 },
    { name: "Erzurum", lat: 39.9, lon: 41.27 },
    { name: "Gaziantep", lat: 37.07, lon: 37.38 },
    { name: "Trabzon", lat: 41.0, lon: 39.72 },
    { name: "Van", lat: 38.49, lon: 43.38 },
    { name: "Samsun", lat: 41.29, lon: 36.33 }
  ];

  window.NIRENGI = {
    MAP_STYLES: MAP_STYLES,
    ICONS: ICONS,
    LAYERS: LAYERS,
    GROUPS: GROUPS,
    SIDE_SOURCES: SIDE_SOURCES,
    FALLBACK_PROVINCES: FALLBACK_PROVINCES,
    MAP_CENTER: [35.0, 39.0],
    MAP_ZOOM: 5.5
  };
})();
