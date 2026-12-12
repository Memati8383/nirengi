# Veri kaynakları, lisanslar ve atıflar

Nirengi'de kullanılan tüm kaynaklar anahtarsız, ücretsiz ve kamuya açık uç noktalardır.
Hiçbir anahtar tarayıcıya veya repoya yazılmaz. Anahtar gerektiren katmanlar (FIRMS, AIS)
varsayılan olarak yoktur; anahtar tanımlanmadıkça listede görünmez.

## Canlı katmanlar (tarayıcıdan)

| Katman | Kaynak | Uç nokta | Lisans / atıf | Not |
| --- | --- | --- | --- | --- |
| Harita | OpenFreeMap | `https://tiles.openfreemap.org/styles/*` | OpenStreetMap verisi ODbL, OpenFreeMap ücretsiz | Anahtarsız vektör döşemeler |
| Harita motoru | MapLibre GL JS | `docs/vendor/maplibre-gl.js` (sürüm 4.7.1) | BSD-3-Clause | Üçüncü taraf CDN yok; lisans `docs/vendor/LICENSE.maplibre.txt`. |
| Uydular | CelesTrak | `https://celestrak.org/NORAD/elements/gp.php?GROUP=stations&FORMAT=tle` | CelesTrak, serbest kullanım; atıf: CelesTrak | Tarayıcı TLE'yi çeker, yörünge `satellite.js` (MIT) ile hesaplanır. CelesTrak erişilemezse arşivdeki TLE kullanılır. |
| Yağış radarı | RainViewer | `https://api.rainviewer.com/public/weather-maps.json`, `https://tilecache.rainviewer.com/v2/radar/*` | RainViewer ücretsiz API; atıf: RainViewer | Tarayıcı son 2 saatin karelerini doğrudan çeker ve animasyon oynatır; arşiv yalnızca yedek ve sağlık içindir. |

## Arşiv katmanları (GitHub Actions)

| Kaynak | Uç nokta | Lisans / atıf | Tazelik | Yedek |
| --- | --- | --- | --- | --- |
| AFAD depremleri | `https://deprem.afad.gov.tr/apiv2/event/filter` | AFAD açık veri; atıf: AFAD | 15 dk | USGS |
| USGS depremleri | `https://earthquake.usgs.gov/fdsnws/event/1/query` | ABD kamu malı (public domain) | 15 dk | AFAD'ın yedeği |
| Hava durumu | `https://api.open-meteo.com/v1/forecast` | CC BY 4.0; atıf: Open-Meteo | 1 saat | Son iyi dosya korunur |
| Hava kalitesi | `https://air-quality-api.open-meteo.com/v1/air-quality` | CC BY 4.0; atıf: Open-Meteo | 1 saat | Son iyi dosya korunur |
| Uçaklar | `https://api.adsb.lol/v2/point/{lat}/{lon}/{radius}` | ODbL 1.0; atıf: adsb.lol | 15 dk | OpenSky |
| Uçak yedeği | `https://opensky-network.org/api/states/all` | CC BY-NC 4.0; atıf: OpenSky Network | 15 dk | Yalnızca adsb.lol boşsa |
| Uydu TLE yedeği | `https://db.satnogs.org/api/tle/?format=json` | CC BY-SA 4.0; atıf: SatNOGS | 6 saat | Yalnızca CelesTrak boşsa |
| EMSC depremleri | `https://www.seismicportal.eu/fdsnws/event/1/query` | EMSC açık veri; atıf: EMSC | 10 dk | Son 7 gün, M≥2.0; AFAD'ın bölgesel tamamlayıcısı |
| Doğa olayları | `https://eonet.gsfc.nasa.gov/api/v3/events` | NASA açık veri; atıf: NASA EONET | 30 dk | Türkiye kutusu, son 30 gün; olay bazlı (yangın, fırtına, volkan) |
| Deniz durumu | `https://marine-api.open-meteo.com/v1/marine` | CC BY 4.0; atıf: Open-Meteo Marine | 30 dk | 17 kıyı noktası, dalga ve deniz suyu; model verisidir |
| Nehir debisi | `https://flood-api.open-meteo.com/v1/flood` | CC BY 4.0; atıf: Open-Meteo Flood | 6 saat | 12 nehir noktası, 7 günlük model debisi; resmî uyarı değildir |
| Hastaneler | `https://overpass-api.de/api/interpreter` (Overpass) | ODbL 1.0; atıf: OpenStreetMap | 7 gün | Türkiye geneli `amenity=hospital`; sorgu ağırdır, tek sunucu denenir |
| İstanbul trafik indeksi | `https://api.ibb.gov.tr/tkmservices/api/TrafficData/v1/TrafficIndexHistory/1/5M` | İBB açık veri lisansı; atıf: İBB | 5 dk | Son iyi dosya korunur |
| İstanbul raylı sistem | `https://data.ibb.gov.tr/dataset/rayli-sistem-istasyon-noktalari-verisi` | İBB açık veri lisansı; atıf: İBB / Metro İstanbul | 1 gün | Son iyi dosya korunur |
| İzmir ulaşım | `https://acikveri.bizizmir.com/` (metro, İZBAN, tramvay, vapur veri setleri) | İzmir Büyükşehir Belediyesi açık veri; atıf: İzmir Açık Veri | 6 saat | Veri seti bazında bağımsız; biri düşerse diğerleri yayınlanır |
| TCMB kurları | `https://www.tcmb.gov.tr/kurlar/today.xml` | TCMB, kamuya açık; atıf: TCMB | 1 saat | Son iyi dosya korunur |
| Resmî Gazete fihristi | `https://www.resmigazete.gov.tr/` | Kamuya açık resmî yayın; atıf: Resmî Gazete | 30 dk | Son iyi dosya korunur |

> Not: İBB uç noktaları (trafik ve raylı sistem) GitHub Actions IP'lerinden zaman zaman yanıt
> vermeyebiliyor. Bu durumda son iyi dosya korunur, `manifest.json` içinde `last_error` görünür ve
> sağlık paneli "son hata" etiketi basar; diğer katmanlar etkilenmez.

## Kullanılmayan / anahtar gerektiren kaynaklar

| Katman | Durum | Neden |
| --- | --- | --- |
| NASA FIRMS yangınlar | Kapalı | `MAP_KEY` zorunlu; anahtar yoksa katman gizlenir |
| AISStream gemiler | Kapalı | API anahtarı zorunlu; anahtar yoksa katman gizlenir |
| İETT canlı araç konumu | Kullanılmıyor | İBB servisi 2026-12 itibarıyla anahtar/abonelik istiyor ("Policy Falsified"); anahtarsız ilke gereği canlı araç konumu alınmaz. Yerine anahtarsız raylı sistem istasyon noktaları kullanılır. |
| NASA GIBS termal döşemeler | Kullanılmıyor | Döşemeler EPSG:4326 üretiliyor; MapLibre vektör/raster akışında Türkiye için hizalı kullanılamıyor |
| EFFIS yangın alanları | Kullanılmıyor | GeoJSON özellikleri boş dönüyor; güvenilir alan/şiddet bilgisi yok |
| MGM uyarıları | Kullanılmıyor | Uç nokta WAF ile "Request Rejected" döndürüyor; anahtarsız ve istikrarlı erişim yok |
| MeteoAlarm uyarıları | Kullanılmıyor | SSL zinciri ve anahtar gereksinimi; ücretsiz istemci akışı yok |
| AirNow hava kalitesi | Kullanılmıyor | 401, API anahtarı zorunlu |
| GDACS olayları | Kullanılmıyor | Şu an Türkiye için eşleşen olay yok; boş katman yayınlanmaz. EONET zaten GDACS kaynaklarını içeriyor |

## Veri sözleşmesi

- Tüm dosyalar `docs/data/*.json` altında GeoJSON `FeatureCollection`'dır (TCMB ve Resmî Gazete
  gibi harita dışı kaynaklar kendi açık şemalarını kullanır).
- Özelliklerde `source`, `updated_at` (ISO 8601 UTC, `Z` sonlu) ve `label` bulunur; sayısal alanlar
  JSON number'dır.
- `manifest.json` her kaynak için `id`, `name`, `last_success`, `last_error`, `count`, `stale`, `url`
  alanlarını taşır. Kaynak düşerse son iyi dosya silinmez; arayüz "eski" etiketi basar.

## Atıf metni

Haritanın sağ alt köşesinde şu atıf görünür:

> © OpenStreetMap katkıcıları · OpenFreeMap · MapLibre · AFAD · USGS · EMSC · adsb.lol · OpenSky ·
> CelesTrak · SatNOGS · NASA EONET · RainViewer · Open-Meteo · İBB · TCMB · Resmî Gazete · İzmir Açık Veri

Kaynakları yeniden yayınlarken ilgili lisansların atıf koşullarına uyun. OpenSky yedeği yalnızca
ticari olmayan kullanım içindir; Nirengi ücretsiz ve reklamsızdır.
