# Nirengi

Türkiye'nin açık verisini tek haritada toplayan, tamamen ücretsiz ve sunucusuz pano.

[Canlı site](https://memati8383.github.io/nirengi/) · [Kaynaklar ve lisanslar](SOURCES.md)

Nirengi; depremleri, hava ve deniz durumunu, uçakları, uyduları, İstanbul trafiğini, şehir içi ulaşımı ve resmî yayınları tek bir harita arayüzünde birleştirir. Veri GitHub Actions içinde toplanır, `docs/data/` altına JSON olarak commit edilir ve GitHub Pages üzerinden statik olarak sunulur. Çalışan bir sunucu, veritabanı, alan adı veya API anahtarı yoktur.

## Neler var

| Grup | Katman | Kaynak |
| --- | --- | --- |
| Deprem ve afet | Depremler, Depremler (EMSC) | AFAD, EMSC |
| Deprem ve afet | Doğa olayları | NASA EONET |
| Hava ve deniz | Hava, Hava kalitesi, Deniz durumu, Nehir debisi | Open-Meteo |
| Hava ve deniz | Yağış radarı | RainViewer |
| Ulaşım ve gökyüzü | Uçaklar | adsb.lol |
| Ulaşım ve gökyüzü | Uydular | CelesTrak |
| Ulaşım ve gökyüzü | İstanbul trafiği, İstanbul raylı sistem | İBB |
| Ulaşım ve gökyüzü | İzmir ulaşım | İzmir Açık Veri |
| Şehir ve acil | Hastaneler | OpenStreetMap |

Alt panelde ayrıca TCMB gösterge kurları ve günün Resmî Gazete fihristi yer alır. Toplam **14 harita katmanı** ve **16 izlenen kaynak** vardır.

Öne çıkanlar:

- Gruplu katman paneli, her grupta "açık / toplam" sayacı ve kaynak yaşı.
- Radar animasyonu, renk ölçeği ve son karenin saati.
- Tarayıcıda hesaplanan canlı uydu konumları (SGP4).
- 81 il için arama; hava verisi yoksa gömülü yedek liste.
- Tıklanabilir harita noktaları, kaynak bağlantılı popup'lar.
- Veri sağlığı modalı: her kaynağın son başarısı, son hatası ve kayıt sayısı.
- Depremler, Ekonomi ve Resmî Gazete sekmeleri.
- Koyu/açık tema, mobil çekmece ve alt sayfa, klavye ile tam kullanım.

## Nasıl çalışır

```text
GitHub Actions (*/15 dk)
        │
        ▼
collector/  ──►  docs/data/*.json + manifest.json  ──►  commit  ──►  GitHub Pages
                                                                    │
Tarayıcı  ◄─────────────────────────────────────────────────────────┘
        │
        ├── manifest.json  (60 sn'de bir yenilenir, sağlık için)
        ├── açık katmanların JSON dosyaları (tembel yüklenir)
        └── canlı uçlar: RainViewer kareleri, CelesTrak TLE
```

Toplayıcı yalnızca standart kütüphaneyi kullanır; `pip install` gerekmez. Her kaynağın kendi `min_interval` değeri vardır, böylece aynı uç nokta gereksiz yere yorulmaz. İsteklerde kibar bir `User-Agent`, 10 saniye zaman aşımı, üç deneme ve üstel geri çekilme uygulanır.

Site çerçevesiz (vanilla JS) çalışır; MapLibre ve satellite.js depodaki `vendor/` klasöründen yüklenir. Betik CDN'i veya harita anahtarı kullanılmaz.

## Veri sözleşmesi

Harita dosyaları GeoJSON `FeatureCollection`'dır. Her özellik en az şu alanları taşır:

```json
{
  "type": "Feature",
  "geometry": { "type": "Point", "coordinates": [29.06, 41.01] },
  "properties": {
    "source": "AFAD",
    "updated_at": "2026-12-12T00:42:39Z",
    "label": "Merkez (Bolu)"
  }
}
```

- Koordinatlar `[boylam, enlem]`, 5 ondalık basamak.
- Sayısal alanlar JSON `number`; boş veya bozuk değerler `null` olur.
- Tüm zamanlar ISO 8601 UTC ve `Z` sonludur.
- Katmana özel alanlar (`magnitude`, `temperature`, `callsign` vb.) popup'larda kullanılır.

`docs/data/manifest.json` sitenin sağlık sözleşmesidir:

| Alan | Anlam |
| --- | --- |
| `generated_at` | Manifestin üretildiği an |
| `sources[].id`, `name`, `file` | Kaynak kimliği, görünen ad, veri dosyası |
| `active` | Kaynak kullanımda mı |
| `last_success`, `last_error`, `last_error_at` | Son başarılı çekim ve son hata |
| `count` | Son başarılı kayıt sayısı |
| `stale_after_seconds` | Bu yaştan sonra "eski" sayılır |
| `stale`, `optional`, `note`, `url` | Hesaplanan durum, isteğe bağlılık, not, kaynak bağlantısı |

Bazı dosyalar GeoJSON dışında özel biçim kullanır:

- `satellites.json`: `{ "satellites": [{ "name", "line1", "line2" }] }` (TLE arşivi).
- `radar.json`: `{ "host", "frames": [{ "time", "path" }], "count" }`.
- `ibb_traffic.json`: GeoJSON + son ölçümleri taşıyan `history` dizisi.
- `tcmb.json`: `{ "date", "rates": { "USD": { "buying", "selling", ... } } }`.
- `gazete.json`: `{ "date", "issue_no", "sections": [{ "title", "items": [...] }] }`.

`eonet.json` boş `features` ile de geçerlidir; doğa olayı olmayan günlerde hata sayılmaz.

## Dayanıklılık

Her kaynak bağımsızdır. Bir kaynak çöktüğünde:

- o kaynağın **son iyi JSON dosyası silinmez** ve harita onu göstermeye devam eder;
- manifest `last_error` alanına hata yazılır, `last_success` korunur;
- diğer katmanlar, paneller ve arama etkilenmez;
- arayüz kaynağı "eski" veya "son hata" olarak işaretler.

Yazma işlemi atomiktir: dosya önce geçici ada yazılır, sonra yerine taşınır. İçerik değişmediyse dosyaya hiç dokunulmaz. Böylece yarım kalmış bir yazma hiçbir zaman geçerli bir JSON'u bozmaz.

Yedek zincirleri:

| Birincil | Yedek | Ne zaman |
| --- | --- | --- |
| AFAD | USGS | AFAD yanıt vermezse |
| adsb.lol | OpenSky | adsb.lol düşerse |
| CelesTrak | SatNOGS | TLE alınamazsa |
| RainViewer canlı kareler | `radar.json` arşivi | Tarayıcı canlı uca ulaşamazsa |
| CelesTrak canlı TLE | `satellites.json` arşivi | 8 saniyede yanıt gelmezse |

"Eski" eşikleri kaynağa göre değişir: deprem ve trafik için 1 saat, hava ve deniz için 3 saat, uydu TLE için 6 saat, OSM hastaneleri için 14 gün. Eşikler hem toplayıcıda hem arayüzde aynıdır.

## Yerel geliştirme

Gereksinim: Python 3.12+ ve modern bir tarayıcı. Node, paket yöneticisi veya derleme adımı yoktur.

```bash
# Neler var?
python -m collector.main --list

# Ağa çıkmadan mantığı dene
python -m collector.main --dry-run

# Tek kaynağı bekleme süresini yok sayarak çek
python -m collector.main --only afad,tcmb --force

# Siteyi sun (file:// çalışmaz; fetch gerekir)
python -m http.server 8765 -d docs
```

Ardından <http://127.0.0.1:8765/> adresini açın. Toplayıcıyı depo kökünden çalıştırın; veriyi `docs/data/` altına yazar.

Küçük doğrulamalar:

```bash
python -m json.tool docs/data/manifest.json > /dev/null
node --check docs/app.js
node --check docs/layers.js
node --check docs/health.js
```

## Otomasyon

`.github/workflows/collect.yml` her 15 dakikada bir çalışır ve elle de tetiklenebilir:

- `FORCE` girdisi bekleme sürelerini yok sayar.
- Tüm JSON dosyaları commit'ten önce doğrulanır.
- Değişiklik varsa `chore(data): ...` mesajıyla `[skip ci]` olarak commit edilir.
- Workflow içinde **hiçbir secret yoktur**; yalnızca `contents: write` izni kullanılır.

GitHub cron'u pratikte gecikebilir. Bu yüzden arayüz "eski" etiketini gösterir ama son iyi veriyi asla gizlemez.

## Depo yapısı

```text
collector/            veri toplayıcı (stdlib)
  main.py             kaynak kayıtları, min_interval, manifest
  schema.py           GeoJSON, ISO zaman, atomik yazma
  http.py             UA, retry, gzip, zaman aşımı
  sources/            kaynak başına bir modül
docs/                 GitHub Pages kökü (statik site)
  index.html          sayfa iskeleti
  style.css           tasarım token'ları ve yerleşim
  layers.js           katman kataloğu, gruplar, ikonlar
  health.js           sağlık paneli ve biçim yardımcıları
  app.js              harita, veri, radar, uydular, paneller
  data/               üretilen JSON veriler ve manifest
  vendor/             MapLibre ve satellite.js (yerel)
.github/workflows/    veri toplama ve yayınlama
```

## Tasarım

Arayüz tek bir vurgu rengi, sakin yüzeyler ve sıkı bir tipografi ölçeği kullanır. Tüm boşluklar 4 px tabanlı token'lardan, yazı boyutları tek bir ölçekten gelir. Paneller yarı saydamdır; harita arkadan hafifçe görünür. Harita "Operate" yüzeyi olarak ele alınır: kontroller kısa, durum bilgisi her zaman görünür, süsleme yerine okunabilirlik önce gelir.

Mobilde katman paneli soldan açılan bir çekmeceye, alt panel ise sürüklenebilir bir alt sayfaya dönüşür. `prefers-reduced-motion` desteklenir; odak halkaları, `aria-expanded`, sekme ok tuşları ve modal odak tuzağı korunur.

## Sınırlar

Nirengi bir gözetim aracı değildir. Bilinçli olarak şunları **yapmaz**:

- Kişi, plaka veya sahip takibi yapmaz; uçak verisi yalnızca çağrı adı, tescil ve tip gibi açık alanları taşır.
- Telsiz dinlemez, CCTV kamerası veya görüntü yayını göstermez.
- Askeri bölge, birlik veya harekât verisi toplamaz. OSM katmanı yalnızca `amenity=hospital` sorgular.
- Site kazımaz (scraping); yalnızca açık API'leri ve kamuya açık dosyaları kullanır.
- Kişisel veri toplamaz, çerez kullanmaz, analitik çalıştırmaz. Tema ve katman tercihleri yalnızca tarayıcıda saklanır.
- Uydular için yalnızca TLE yörünge elemanlarını kullanır; görüntü veya sinyal verisi yoktur.

Veriler bilgi amaçlıdır; resmî uyarı, afet müdahale veya yatırım kararı dayanağı değildir. Kaynakların doğruluğu ve gecikmesi kendi sağlayıcılarına bağlıdır.

## Maliyet

| Bileşen | Aylık |
| --- | --- |
| GitHub Actions (public repo) | 0 TL |
| GitHub Pages | 0 TL |
| OpenFreeMap harita stilleri | 0 TL |
| MapLibre + satellite.js (yerel) | 0 TL |
| AFAD, USGS, EMSC, NASA, CelesTrak, OSM, İBB, İzmir, TCMB | 0 TL |
| Open-Meteo, adsb.lol, RainViewer | 0 TL (atıf koşuluyla) |

Kredi kartı, abonelik, alan adı veya API anahtarı gerekmez. Ücretli bir kaynağa geçilmesi gerekirse katman eklenmez; anahtarsız ilke korunur.

## Katkı

Hata bildirimi ve öneri için GitHub Issues kullanın. Yeni bir kaynak önerirken şunları belirtin:

1. Anahtarsız ve ücretsiz erişim,
2. açık lisans veya atıf koşulu,
3. makul istek sıklığı,
4. verinin sayısal/GeoJSON karşılığı,
5. kaynak çöktüğünde kullanılacak yedek.

## Lisans

Kod MIT lisanslıdır ([LICENSE](LICENSE)). Veri dosyaları kaynaklarının lisanslarına tabidir; ayrıntılar ve atıf koşulları [SOURCES.md](SOURCES.md) içindedir.
