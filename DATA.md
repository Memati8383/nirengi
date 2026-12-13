# Nirengi veri sözleşmesi

Bu belge `docs/data/` altındaki dosyaların biçimini, alanlarını, sağlık manifestini ve yenileme/eskime eşiklerini tanımlar. [README](README.md) bu sözleşmenin özetini verir; ayrıntı buradadır.

## Ortak GeoJSON alanları

Harita dosyaları GeoJSON `FeatureCollection`'dır. Toplayıcının ürettiği her özellik en az şu üç alanı taşır:

```json
{
  "type": "Feature",
  "geometry": { "type": "Point", "coordinates": [29.06194, 41.00823] },
  "properties": {
    "source": "AFAD",
    "updated_at": "2026-12-12T00:42:39Z",
    "label": "Merkez (Bolu)"
  }
}
```

- `coordinates` sırası `[boylam, enlem]`; değerler 5 ondalık basamağa yuvarlanır.
- `source` insan okur kaynak adı, `updated_at` çekim anı, `label` popup başlığıdır.
- Sayısal alanlar JSON `number`'dır. Boş, bozuk veya `NaN` değerler `null` olur; dizeye çevrilmez.
- Tüm zamanlar ISO 8601 UTC ve `Z` sonludur. Günlük tahminlerde tarih alanları (`flood.json` içindeki `time`, `peak_date`) yalnızca `YYYY-MM-DD` biçimindedir.
- Özellik bazında `time`, `measured_at` veya `seen_at` ölçüm anını taşır; `updated_at` verinin çekildiği anı taşır. İkisi farklı olabilir.

## Katmana özel alanlar

| Dosya | Öne çıkan `properties` alanları |
| --- | --- |
| `afad.json` | `id`, `magnitude`, `depth`, `place`, `province`, `district`, `type`, `time`, `url` |
| `emsc.json` | `id`, `magnitude`, `depth`, `place`, `type`, `time`, `url` |
| `eonet.json` | Olay kategorisi, kaynak bağlantısı; olay yoksa `features` boş olabilir |
| `weather.json` | `temperature`, `apparent`, `wind_speed`, `wind_direction`, `precipitation`, `weather_code` |
| `airquality.json` | `aqi`, `pm10`, `pm2_5` |
| `sea.json` | `wave_height`, `wave_period`, `wave_direction`, `sea_temp`, `time` |
| `flood.json` | `discharge`, `peak`, `peak_date`, `time` |
| `planes.json` | `hex`, `callsign`, `registration`, `type`, `altitude`, `speed`, `track`, `squawk`, `seen_at` |
| `ibb_traffic.json` | `index`, `level`, `measured_at`; üst düzeyde `history` dizisi |
| `istanbul_transit.json` | `name`, `mode`, `line` |
| `izmir.json` | `name`, `mode` |
| `osm.json`, `osm_emergency.json`, `osm_transport.json` | `osm_id`, `name`, `kind`, `category`, `operator` |
| `radar.json` | Üst düzey `host`, `frames[]` (`time`, `path`), `count` |
| `satellites.json` | Üst düzey `satellites[]` (`name`, `line1`, `line2`) |
| `tcmb.json` | Üst düzey `date`, `bulletin`, `rates[KOD]` (`buying`, `selling`, `unit`) |
| `gazete.json` | Üst düzey `date`, `issue_no`, `sections[]` (`title`, `items[]`) |

## Özel dosya biçimleri

Beş dosya GeoJSON değildir; biçimleri sabittir:

- **`satellites.json`** — `{ "updated_at", "source", "note", "satellites": [{ "name", "line1", "line2" }] }`. Tarayıcı TLE'yi SGP4 ile çözer.
- **`radar.json`** — `{ "host", "frames": [{ "time", "path" }], "count", "updated_at" }`. Kareler RainViewer'dan tarayıcıya doğrudan yüklenir; arşiv yalnızca canlı uç düşerse kullanılır.
- **`ibb_traffic.json`** — GeoJSON + son ölçümleri taşıyan `history` dizisi. Geçmiş, arayüzde yaklaşık 24 saatlik (288 nokta) bir eğri çizer; kalıcı zaman serisi değildir.
- **`planes.json`** — GeoJSON + `cached_at`, `stale_seconds` ve varsa `note`. Yalnızca son anlık görüntüdür; uçak konum geçmişi tutulmaz.
- **`eonet.json`** — boş `features` ile de geçerlidir; doğa olayı olmayan günlerde hata sayılmaz.

## Sağlık manifesti

`docs/data/manifest.json` sitenin sağlık sözleşmesidir:

| Alan | Anlam |
| --- | --- |
| `site` | Sabit değer: `nirengi` |
| `generated_at` | Kaynak durumu son değiştiğinde manifestin üretildiği an |
| `last_run_at` | Son toplama koşusunun anı; her koşuda yenilenir (kalp atışı) |
| `sources[].id`, `name`, `file`, `layer` | Kaynak kimliği, görünen ad, veri dosyası, harita katmanı |
| `sources[].active` | Kaynak kullanımda mı |
| `sources[].last_success`, `last_error`, `last_error_at` | Son başarılı çekim ve son hata |
| `sources[].count` | Son başarılı kayıt sayısı |
| `sources[].failures`, `duration_ms` | Üst üste hata sayısı ve son çekimin süresi |
| `sources[].stale_after_seconds` | Bu yaştan sonra "eski" sayılır |
| `sources[].stale`, `optional`, `note`, `url`, `license` | Hesaplanan durum, isteğe bağlılık, not, kaynak ve lisans bağlantısı |
| `dispatch.event`, `dispatch.cron` | Koşuyu tetikleyen olay ve varsa cron ifadesi |
| `dispatch.slot`, `dispatch.lag_seconds` | Planlanan slot ve koşunun kaç saniye gecikmeyle başladığı |
| `dispatch.previous_run_at`, `dispatch.gap_seconds` | Önceki koşu ve iki koşu arasındaki gerçek süre |

`generated_at` yalnızca kaynak durumu değiştiğinde ilerler; `last_run_at` her koşuda yenilenir. Sağlık paneli `last_run_at` 90 dakikadan eskiyse "toplayıcı durmuş olabilir" uyarısı verir, böylece "çalıştı ama yeni veri yok" ile "hiç çalışmadı" ayrılır.

`dispatch` yalnızca iş akışından gelen koşularda yazılır. Elle tetiklemede `slot` ve `lag_seconds` boş kalır; `gap_seconds` yine ölçülür. `lag_seconds`, koşu başlangıcından önceki **en son** cron slotuna göre hesaplanır; birden fazla slot üst üste düşerse gerçek gecikmeyi olduğundan küçük gösterebilir. Bu yüzden iki koşu arasındaki gerçek süre ayrıca `gap_seconds` olarak yazılır.

`stale` alanı manifest yazılırken hesaplanan bir anlık görüntüdür; arayüz yaşı `last_success` üzerinden yeniden hesaplar. Arayüzdeki katman eşikleri (`docs/layers.js`) ile manifestteki `stale_after_seconds` değerlerinin ayrışmaması `tests/test_frontend.js` içinde denetlenir.

## Yenileme ve eskime eşikleri

| Kaynak | `min_interval` | `stale_after` | Hata beklemesi |
| --- | --- | --- | --- |
| `afad` | 20 dk | 1 sa | 30 dk |
| `weather` | 1 sa | 3 sa | 30 dk |
| `airquality` | 1 sa | 3 sa | 30 dk |
| `planes` | 40 dk | 1 sa | 30 dk |
| `satellites` | 12 sa | 18 sa | 30 dk |
| `ibb_traffic` | 40 dk | 1 sa | 30 dk |
| `istanbul_transit` | 24 sa | 72 sa | 30 dk |
| `izmir` | 6 sa | 48 sa | 30 dk |
| `tcmb` | 6 sa | 26 sa | 30 dk |
| `radar` | 40 dk | 1 sa | 30 dk |
| `eonet` | 1 sa | 3 sa | 30 dk |
| `emsc` | 40 dk | 1 sa | 30 dk |
| `sea` | 1 sa | 3 sa | 30 dk |
| `flood` | 6 sa | 12 sa | 30 dk |
| `gazete` | 3 sa | 12 sa | 30 dk |
| `osm` | 7 gün | 14 gün | 30 dk |
| `osm_emergency` | 7 gün | 14 gün | 30 dk |
| `osm_transport` | 7 gün | 14 gün | 30 dk |

Hata beklemesi (`failure_cooldown`) her üst üste hatada bir kat artar, en fazla dört katına çıkar; yani bir kaynak sürekli düşerse en fazla 2 saatte bir yeniden denenir. Böylece her turda dakikalarca boşa beklenmez ve kaynak gereksiz yorulmaz.

Eşiklerin iki kuralı vardır: `stale_after` her zaman `min_interval`'den büyüktür (test bunu doğrular) ve eşikler ölçüm olmadan gevşetilmez. GitHub cron'u gecikebildiği için "eski" etiketi bazen taze veriye de basılabilir; bu durumda veri gizlenmez, yalnızca yaşı görünür olur.

## Yerleşim dizini

`docs/data/settlements/` altındaki statik dizin, 20 dakikalık toplayıcıdan ayrı üretilir:

| Dosya | İçerik |
| --- | --- |
| `provinces.json` | 81 il: plaka, nüfus, yüzölçümü, bölge, koordinat, ilçe/mahalle/köy sayıları, sınır kutusu |
| `districts.json` | 973 ilçe: bağlı il, nüfus, yüzölçümü, koordinat, mahalle/köy sayıları |
| `units/{plaka}.json` | İle bağlı mahalle ve köyler: ad, tür, temsil noktası, ilçe kimliği, nüfus, OSM kimliği, posta kodu |
| `search.json` | İl, ilçe, mahalle ve köylerin düz arama dizini |
| `meta.json` | Üretim zamanı, sayımlar ve kaynak/lisans listesi |

Sayımlar (2026-12-12 üretimi):

- **81 il**, **973 ilçe**, **50.462 mahalle/köy**.
- Bunların **47.746'sı konumlu**; **2.716'sı** kaynakta temsil noktası olmadığı için yalnızca aramada görünür.
- Toplam **51.516 arama kaydı**.
- Mahalle katmanı görünen illere göre isteğe bağlı yüklenir; en fazla **12 il** ve **15.000 nokta** ile sınırlıdır.

Dosyalar boyut için dizi biçiminde sıkıştırılmıştır; tarayıcı bunları `settlements.js` içinde GeoJSON'a çevirir. Konumsuz birimlerde koordinat `null` olur, haritada nokta çizilmez, ancak ad aramada bulunur.

## Yazma ve doğrulama davranışı

- Her kaynak bağımsızdır. Bir kaynak düşerse yalnızca manifestteki durumu bozulur; son iyi JSON dosyası korunur, diğer katmanlar etkilenmez.
- Yazma atomiktir: geçici dosya + yerine taşıma. İçerik değişmediyse dosyaya dokunulmaz.
- İş akışı commit'ten önce tüm `docs/data/*.json` dosyalarını `json.tool` ile doğrular; bozuk bir dosya commit edilmez.
- Parça isteklerden oluşan kaynaklarda (uçak, OSM) eksik parça varsa kalan veri yayınlanır ve `note` alanına eksik sayısı yazılır.
- Veri asla "düzeltmek" için uydurulmaz: eksik alan `null` olur, kaynak düşerse eski dosya yaşıyla birlikte kalır.

## Depo büyümesi ve bakım

Veri dosyaları her turda commit edildiği için git geçmişi yavaşça büyür. 20 dakikalık döngüde kabaca yılda **0,5–0,8 GB** birikir; GitHub'ın depo boyutu için önerdiği 1 GB sınırına yaklaşır. Eski veri sürümlerine ihtiyaç yoktur, bu yüzden yılda bir kez geçmiş tek commit'e indirilebilir:

```bash
git checkout --orphan temiz
git add -A
git commit -m "chore: veri geçmişini sıkıştır"
git branch -M main
git push --force origin main
```

Bu işlem yalnızca geçmişi kısaltır; çalışma ağacı ve son veri değişmez. Daha seyrek bir döngü istenirse `veri-toplama.yml` içindeki cron satırı `8,38 * * * *` yapılarak 30 dakikaya çıkarılabilir; büyüme yaklaşık üçte bir azalır.

`.github/workflows/zamanlama-testi.yml` yalnızca GitHub'ın `schedule` kaydını sınayan tanı iş akışıdır; veri toplamaz ve artık gecikme manifestten ölçüldüğü için silinebilir.
