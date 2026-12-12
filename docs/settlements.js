/* Nirengi yerleşim dizini.
 *
 * 81 il, 973 ilçe, mahalle ve köylerin adlarını, nüfuslarını ve temsil
 * noktalarını taşır. Veri statiktir; aylık `yerlesim` iş akışıyla yenilenir.
 * Harita katmanları ile arama aynı dosyaları paylaşır; il bazlı birim dosyaları
 * yalnızca görünen alan için indirilir.
 */
(function () {
  "use strict";

  var BASE = "data/settlements/";
  var core = null;
  var corePromise = null;
  var index = null;
  var foldedIndex = null;
  var indexPromise = null;
  var units = {};
  var unitPromises = {};
  var generatedAt = null;

  function fetchJSON(url) {
    // Yerleşim dizini ayda bir değişir; tarayıcı önbelleği ETag ile doğrulanır.
    return fetch(url, { cache: "no-cache" }).then(function (response) {
      if (!response.ok) throw new Error("HTTP " + response.status);
      return response.json();
    });
  }

  // Türkçe arama için aksan ve büyük/küçük harf farkını yok say.
  function fold(value) {
    return String(value || "")
      .toLocaleLowerCase("tr")
      .replace(/ı/g, "i")
      .replace(/ş/g, "s")
      .replace(/ğ/g, "g")
      .replace(/ü/g, "u")
      .replace(/ö/g, "o")
      .replace(/ç/g, "c")
      .replace(/â/g, "a")
      .replace(/î/g, "i")
      .replace(/û/g, "u")
      .replace(/\s+/g, " ")
      .trim();
  }

  function typeLabel(type) {
    if (type === "p") return "İl";
    if (type === "d") return "İlçe";
    if (type === "m") return "Mahalle";
    if (type === "k") return "Köy";
    return "Yerleşim";
  }

  function ensureCore() {
    if (core) return Promise.resolve(core);
    if (corePromise) return corePromise;
    corePromise = Promise.all([
      fetchJSON(BASE + "provinces.json"),
      fetchJSON(BASE + "districts.json")
    ]).then(function (result) {
      var provinces = (result[0] && result[0].provinces) || [];
      var districts = (result[1] && result[1].districts) || [];
      if (provinces.length !== 81 || districts.length !== 973) {
        throw new Error("yerleşim dizini eksik");
      }
      var pById = {};
      var byPlate = {};
      provinces.forEach(function (item) {
        pById[item.id] = item;
        byPlate[item.plate] = item;
      });
      var dById = {};
      districts.forEach(function (item) { dById[item.id] = item; });
      generatedAt = result[0].generated_at || null;
      core = {
        provinces: provinces,
        districts: districts,
        pById: pById,
        pByPlate: byPlate,
        dById: dById,
        generatedAt: generatedAt
      };
      return core;
    }).catch(function (err) {
      corePromise = null;
      throw err;
    });
    return corePromise;
  }

  function ensureIndex() {
    if (index) return Promise.resolve(index);
    if (indexPromise) return indexPromise;
    indexPromise = fetchJSON(BASE + "search.json").then(function (payload) {
      if (!payload || !Array.isArray(payload.items)) throw new Error("arama dizini eksik");
      var items = payload.items;
      // Her tuş vuruşunda 50 binden fazla adı yeniden katlamamak için bir kez
      // hazırla. Katlanmış adlar ayrı tutulur; ham dizin mutasyona uğratılmaz.
      foldedIndex = items.map(function (row) { return fold(row[0]); });
      index = items;
      if (payload.generated_at) generatedAt = payload.generated_at;
      return index;
    }).catch(function (err) {
      indexPromise = null;
      throw err;
    });
    return indexPromise;
  }

  // Arama dizini 2 MB'ı aşar; ilk tuş vuruşunda indirmeye başlamak yerine
  // sayfa boşta kaldığında önceden yüklenir. Kullanıcı tasarruf modundaysa
  // veya bağlantı 2G ise istek yapılmaz.
  function prefetchIndex() {
    if (index || indexPromise) return;
    var conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    if (conn) {
      if (conn.saveData) return;
      var type = String(conn.effectiveType || "");
      if (type === "slow-2g" || type === "2g") return;
    }
    function run() { ensureIndex().catch(function () {}); }
    if (window.requestIdleCallback) window.requestIdleCallback(run, { timeout: 5000 });
    else setTimeout(run, 2000);
  }

  function provinceFeature(item) {
    return {
      type: "Feature",
      geometry: { type: "Point", coordinates: [item.lon, item.lat] },
      properties: {
        level: "province",
        name: item.name,
        label: item.name,
        source: "TurkiyeAPI · OSM (ODbL)",
        updated_at: core ? core.generatedAt : null,
        plate: item.plate,
        population: item.population,
        area: item.area,
        region: item.region || "",
        coastal: !!item.coastal,
        metropolitan: !!item.metropolitan,
        areaCodes: (item.areaCodes || []).join(", "),
        districtCount: item.districtCount,
        mahalleCount: item.mahalleCount,
        villageCount: item.villageCount,
        unitCount: item.unitCount
      }
    };
  }

  function districtFeature(item, province) {
    return {
      type: "Feature",
      geometry: { type: "Point", coordinates: [item.lon, item.lat] },
      properties: {
        level: "district",
        name: item.name,
        label: item.name,
        source: "TurkiyeAPI · OSM (ODbL)",
        updated_at: core ? core.generatedAt : null,
        province: province ? province.name : "",
        population: item.population,
        area: item.area,
        mahalleCount: item.mahalleCount,
        villageCount: item.villageCount
      }
    };
  }

  function featuresFor(level) {
    return ensureCore().then(function (data) {
      var features;
      if (level === "province") {
        features = data.provinces.map(provinceFeature);
      } else if (level === "district") {
        features = data.districts.map(function (item) {
          return districtFeature(item, data.pById[item.provinceId]);
        });
      } else {
        features = [];
      }
      return {
        type: "FeatureCollection",
        updated_at: data.generatedAt,
        features: features
      };
    });
  }

  function unitFeature(row, data) {
    var district = data.dById[row[4]];
    var province = data.pById[district ? district.provinceId : 0];
    var osm = row[6] || "";
    var url = /^(node|way|relation)\//.test(osm) ? "https://www.openstreetmap.org/" + osm : "";
    return {
      type: "Feature",
      geometry: { type: "Point", coordinates: [row[2], row[3]] },
      properties: {
        level: "unit",
        name: row[0],
        label: row[0],
        source: "TurkiyeAPI · TÜİK 2025 · OSM (ODbL)",
        updated_at: data.generatedAt,
        kind: row[1],
        typeLabel: row[1] === "m" ? "Mahalle" : "Köy",
        district: district ? district.name : "",
        province: province ? province.name : "",
        population: row[5],
        postal: row[7] || "",
        osm: osm,
        url: url
      }
    };
  }

  function unitsFor(plate) {
    // Dosya adları plaka kadar iki haneli: 01.json … 81.json.
    var key = ("0" + plate).slice(-2);
    if (units[key]) return Promise.resolve(units[key]);
    if (unitPromises[key]) return unitPromises[key];
    unitPromises[key] = ensureCore().then(function (data) {
      return fetchJSON(BASE + "units/" + key + ".json").then(function (payload) {
        var collection = {
          type: "FeatureCollection",
          updated_at: payload.generated_at,
          features: (payload.units || []).map(function (row) { return unitFeature(row, data); })
        };
        units[key] = collection;
        return collection;
      });
    }).catch(function (err) {
      delete unitPromises[key];
      throw err;
    });
    return unitPromises[key];
  }

  function resultFor(entry) {
    var name = entry[0];
    var type = entry[1];
    var lon = entry[2];
    var lat = entry[3];
    var parentId = entry[4];
    var provinceId = entry[5];
    var population = entry[6];
    var data = core;
    var province = data.pById[provinceId];
    var district = type === "m" || type === "k" ? data.dById[parentId] : null;
    var districtRow = type === "d" ? data.dById[parentId] : null;
    var props = {
      level: type === "p" ? "province" : type === "d" ? "district" : "unit",
      name: name,
      population: population
    };
    var sub;
    if (type === "p") {
      props.plate = provinceId;
      props.area = province ? province.area : null;
      props.region = province ? province.region : "";
      props.districtCount = province ? province.districtCount : null;
      props.mahalleCount = province ? province.mahalleCount : null;
      props.villageCount = province ? province.villageCount : null;
      props.unitCount = province ? province.unitCount : null;
      props.areaCodes = province ? (province.areaCodes || []).join(", ") : "";
      props.coastal = province ? !!province.coastal : false;
      props.metropolitan = province ? !!province.metropolitan : false;
      sub = "İl · " + (province ? province.region : "");
    } else if (type === "d") {
      props.province = province ? province.name : "";
      props.area = districtRow ? districtRow.area : null;
      props.mahalleCount = districtRow ? districtRow.mahalleCount : null;
      props.villageCount = districtRow ? districtRow.villageCount : null;
      sub = (province ? province.name : "") + " ilçesi";
    } else {
      props.kind = type;
      props.typeLabel = type === "m" ? "Mahalle" : "Köy";
      props.district = district ? district.name : "";
      props.province = province ? province.name : "";
      props.provinceId = provinceId;
      sub = (district ? district.name : "") + " · " + (province ? province.name : "");
    }
    var hasCoords = lon != null && lat != null;
    if (!hasCoords) sub += " · konumsuz";
    return {
      name: name,
      type: type,
      lon: lon,
      lat: lat,
      coordless: !hasCoords,
      population: population,
      sub: sub,
      props: props
    };
  }

  function scoreOf(name, query, folded) {
    var text = folded || fold(name);
    if (!text) return 0;
    if (text === query) return 100;
    if (text.indexOf(query) === 0) return 64;
    if (text.indexOf(" " + query) >= 0) return 44;
    if (text.indexOf(query) >= 0) return 22;
    return 0;
  }

  function rankOf(type) {
    if (type === "p") return 3;
    if (type === "d") return 2;
    return 1;
  }

  function compare(a, b) {
    if (b.score !== a.score) return b.score - a.score;
    var rank = rankOf(b.entry[1]) - rankOf(a.entry[1]);
    if (rank) return rank;
    if ((b.entry[6] || 0) !== (a.entry[6] || 0)) return (b.entry[6] || 0) - (a.entry[6] || 0);
    return String(a.entry[0]).localeCompare(String(b.entry[0]), "tr");
  }

  function consider(best, entry, query, folded) {
    var score = scoreOf(entry[0], query, folded);
    if (!score) return;
    if (entry[1] === "p") score += 10;
    else if (entry[1] === "d") score += 6;
    var item = { score: score, entry: entry };
    if (best.length < 40) {
      best.push(item);
      best.sort(compare);
    } else if (score > best[best.length - 1].score) {
      best[best.length - 1] = item;
      best.sort(compare);
    }
  }

  function search(query, limit) {
    if (!core) return [];
    var text = fold(query);
    if (text.length < 2) return [];
    var best = [];
    if (index) {
      for (var i = 0; i < index.length; i++) consider(best, index[i], text, foldedIndex[i]);
    } else {
      core.provinces.forEach(function (item) {
        consider(best, [item.name, "p", item.lon, item.lat, 0, item.id, item.population], text);
      });
      core.districts.forEach(function (item) {
        consider(best, [item.name, "d", item.lon, item.lat, item.id, item.provinceId, item.population], text);
      });
    }
    return best.slice(0, limit || 10).map(function (item) { return resultFor(item.entry); });
  }

  function totalUnits() {
    if (!core) return 0;
    var total = 0;
    core.provinces.forEach(function (item) { total += item.unitCount || 0; });
    return total;
  }

  window.NIRENGI_SETTLEMENTS = {
    ensureCore: ensureCore,
    ensureIndex: ensureIndex,
    prefetchIndex: prefetchIndex,
    featuresFor: featuresFor,
    unitsFor: unitsFor,
    search: search,
    totalUnits: totalUnits,
    typeLabel: typeLabel,
    fold: fold,
    generatedAt: function () { return generatedAt; },
    isIndexReady: function () { return !!index; }
  };
})();
