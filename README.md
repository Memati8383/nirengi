# Nirengi

Türkiye'nin açık verisini tek haritada toplayan, sunucusuz ve tamamen ücretsiz bir veri panosu.

[Canlı site](https://memati8383.github.io/nirengi/) · [Kaynaklar ve lisanslar](SOURCES.md) · [Sınırlar](#sınırlar)

![Nirengi tanıtımı: Türkiye haritası üzerinde deprem, uçak ve hava noktaları; altında 19 katman, 18 kaynak, 81 il, 973 ilçe ve 51.516 arama kaydı sayaçları](docs/demo.gif)

![Nirengi arayüzü: solda katman paneli, haritada deprem ve uçak noktaları, altta deprem listesi](docs/preview.png)

Nirengi; depremleri, hava ve deniz durumunu, uçakları, uyduları, İstanbul trafiğini, şehir içi ulaşımı, acil noktaları, il/ilçe/mahalle dizinini ve resmî yayınları tek arayüzde birleştirir. Veri GitHub Actions içinde toplanır, `docs/data/` altına JSON olarak commit edilir ve GitHub Pages üzerinden statik olarak sunulur. Çalışan bir sunucu, veritabanı, alan adı veya API anahtarı yoktur.

## Neden Nirengi

- **Tek harita, tek arama.** 19 katman aynı haritada; il, ilçe, mahalle ve köy için tek arama kutusu. Sonuç seçilince ilgili katman açılır ve harita kayda uçar.
- **Anahtarsız ve ücretsiz.** Hiçbir kaynak API anahtarı, hesap veya abonelik istemez. Aylık maliyet 0 TL'dir.
- **Dayanıklı.** Her kaynak bağımsızdır; biri çöktüğünde son iyi dosya silinmez, diğer katmanlar çalışmaya devam eder. AFAD→USGS, adsb.lol→OpenSky, CelesTrak→SatNOGS gibi yedek zincirleri vardır.
- **Türkiye'ye ölçekli.** 81 il, 973 ilçe ve 50.462 mahalle/köy kaydı. Mahalle noktaları yalnızca görünen il ve yeterli yakınlaştırmada indirilir.
- **Hafif.** Çerçeve, paket yöneticisi ve derleme adımı yok. MapLibre ve satellite.js depoda yerel olarak durur; betik CDN'i kullanılmaz.

## Katmanlar

| Grup | Katman | Kaynak | Yenileme |
| --- | --- | --- | --- |
| Deprem ve afet | Depremler | AFAD (yedek: USGS) | 20 dk |
| Deprem ve afet | Depremler (EMSC) | EMSC | 40 dk |
| Deprem ve afet | Doğa olayları | NASA EONET | 1 sa |
| Hava ve deniz | Hava | Open-Meteo | 1 sa |
| Hava ve deniz | Hava kalitesi | Open-Meteo | 1 sa |
| Hava ve deniz | Deniz durumu | Open-Meteo Marine | 1 sa |
| Hava ve deniz | Nehir debisi | Open-Meteo Flood | 6 sa |
| Hava ve deniz | Yağış radarı | RainViewer | 40 dk (arşiv) |
| Ulaşım ve gökyüzü | Uçaklar | adsb.lol (yedek: OpenSky) | 40 dk |
| Ulaşım ve gökyüzü | Uydular | CelesTrak (yedek: SatNOGS) | 12 sa |
| Ulaşım ve gökyüzü | İstanbul trafiği | İBB | 40 dk |
| Ulaşım ve gökyüzü | İstanbul raylı sistem | İBB / Metro İstanbul | 24 sa |
| Ulaşım ve gökyüzü | İzmir ulaşım | İzmir Açık Veri | 6 sa |
| Ulaşım ve gökyüzü | Ulaşım tesisleri | OpenStreetMap | 7 gün |
| Şehir ve acil | Hastaneler | OpenStreetMap | 7 gün |
| Şehir ve acil | Acil noktalar | OpenStreetMap | 7 gün |
| Yerleşim | İller | TurkiyeAPI · OSM | Aylık |
| Yerleşim | İlçeler | TurkiyeAPI · OSM | Aylık |
| Yerleşim | Mahalleler ve köyler | TurkiyeAPI · TÜİK · OSM | Aylık |

Alt panelde ayrıca TCMB gösterge kurları ve günün Resmî Gazete fihristi bulunur. Toplam **19 harita katmanı** ve **18 izlenen kaynak** vardır.

### Yerleşim dizini

`docs/data/settlements/` altındaki statik dizin, 20 dakikalık toplayıcıdan ayrı üretilir:

- **81 il**, **973 ilçe**, **50.462 mahalle/köy** kaydı.
- Bunların **47.746'sı konumlu**; **2.716'sı** kaynakta temsil noktası olmadığı için yalnızca aramada görünür.
- Toplam **51.516 arama kaydı**, **85 JSON dosyası**, yaklaşık **5,8 MB**.
- Mahalle katmanı, görünen illere göre isteğe bağlı yüklenir; en fazla 12 il ve 15.000 nokta ile sınırlıdır.

Öne çıkanlar:

- Gruplu katman paneli, her grupta "açık / toplam" sayacı ve kaynak yaşı.
- Radar animasyonu, renk ölçeği ve son karenin saati.
- Tarayıcıda SGP4 ile hesaplanan canlı uydu konumları.
- Yerleşim popup'larında nüfus, yüzölçümü, bağlı ilçe/il ve posta kodu.
- Kaynak bağlantılı popup'lar ve tıklanabilir harita noktaları.
- Veri sağlığı modalı: her kaynağın son başarısı, son hatası ve kayıt sayısı.
- Koyu/açık tema, mobil çekmece, klavye ile tam kullanım.

## Hızlı başlangıç

Gereksinim: **Python 3.12+** ve modern bir tarayıcı. Node, paket yöneticisi veya derleme adımı yoktur.

```bash
git clone https://github.com/Memati8383/nirengi.git
cd nirengi
python -m http.server 8765 -d docs
```

Ardından <http://127.0.0.1:8765/> adresini açın. Harita, katman paneli ve deprem listesi görünmelidir.

> `file://` ile açmayın: site veriyi `fetch` ile okur, bu yüzden basit bir HTTP sunucusu gerekir. Sunucu yalnızca yerel geliştirme içindir; yayında GitHub Pages kullanılır.

## Nasıl çalışır

```text
GitHub Actions (20 dakikada bir)
        │
        ▼
collector/  ──►  docs/data/*.json + manifest.json  ──►  commit  ──►  GitHub Pages
                                                                    │
Tarayıcı  ◄────────────────────────────────────────────────────────┘
        │
        ├── manifest.json (her toplama koşusunda yenilenir, sağlık için)
        ├── açık katmanların JSON dosyaları (tembel yüklenir)
        ├── yerleşim dizini (il/ilçe hemen, mahalle görünen il için)
        └── canlı uçlar: RainViewer kareleri, CelesTrak TLE
```

Toplayıcı yalnızca Python standart kütüphanesini kullanır. Kaynaklar paralel toplanır (varsayılan 6 iş parçacığı), aynı sunucuya giden OSM sorguları ise sırayla çalışır. Her kaynağın kendi `min_interval` değeri vardır; aynı uç nokta gereğinden sık yorulmaz. İsteklerde tanımlı bir `User-Agent`, 10 saniye zaman aşımı, iki deneme ve üstel geri çekilme uygulanır. `400/401/403/404/429/503` yanıtları kalıcı ret veya kota sayılır ve yeniden denenmez. Üst üste düşen kaynaklar 30 dakikadan başlayıp 2 saate kadar uzayan bir beklemenin ardından yeniden denenir, böylece her turda dakikalarca boşa beklenmez.

Yerleşim dizini yılda birkaç kez değiştiği için ayrı bir aylık iş akışıyla üretilir. `scripts/build_settlements.py` resmî adları ve nüfusları TurkiyeAPI'den, temsil noktalarını `topografya/veri` deposundan, ilçe merkezlerini AEKHer'den alır.

## Veri sözleşmesi

Harita dosyaları GeoJSON `FeatureCollection`'dır. Her özellik en az şu alanları taşır:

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

- Koordinatlar `[boylam, enlem]` sırasındadır ve 5 ondalık basamağa yuvarlanır.
- Sayısal alanlar JSON `number`; boş veya bozuk değerler `null` olur.
- Tüm zamanlar ISO 8601 UTC ve `Z` sonludur. Günlük tahminlerde tarih alanları (`flood.json` içindeki `time`, `peak_date`) yalnızca `YYYY-MM-DD` biçimindedir; bunlar saat taşımaz.
- Katmana özel alanlar (`magnitude`, `temperature`, `callsign` vb.) popup'larda kullanılır.

### Yerleşim dosyaları

| Dosya | İçerik |
| --- | --- |
| `provinces.json` | 81 il: plaka, nüfus, yüzölçümü, bölge, koordinat, ilçe/mahalle/köy sayıları, sınır kutusu |
| `districts.json` | 973 ilçe: bağlı il, nüfus, yüzölçümü, koordinat, mahalle/köy sayıları |
| `units/{plaka}.json` | İle bağlı mahalle ve köyler: ad, tür, temsil noktası, ilçe kimliği, nüfus, OSM kimliği, posta kodu |
| `search.json` | İl, ilçe, mahalle ve köylerin düz arama dizini |
| `meta.json` | Üretim zamanı, sayımlar ve kaynak/lisans listesi |

Dosyalar boyut için dizi biçiminde sıkıştırılmıştır; tarayıcı bunları `settlements.js` içinde GeoJSON'a çevirir. Konumsuz birimlerde koordinat `null` olur, haritada nokta çizilmez, ancak ad aramada bulunur.

### Sağlık manifesti

`docs/data/manifest.json` sitenin sağlık sözleşmesidir:

| Alan | Anlam |
| --- | --- |
| `generated_at` | Kaynak durumu son değiştiğinde manifestin üretildiği an |
| `last_run_at` | Son toplama koşusunun anı; her koşuda yenilenir (kalp atışı) |
| `sources[].id`, `name`, `file` | Kaynak kimliği, görünen ad, veri dosyası |
| `active` | Kaynak kullanımda mı |
| `last_success`, `last_error`, `last_error_at` | Son başarılı çekim ve son hata |
| `count` | Son başarılı kayıt sayısı |
| `failures`, `duration_ms` | Üst üste hata sayısı ve son çekimin süresi |
| `stale_after_seconds` | Bu yaştan sonra "eski" sayılır |
| `stale`, `optional`, `note`, `url` | Hesaplanan durum, isteğe bağlılık, not, kaynak bağlantısı |
| `dispatch.event`, `dispatch.cron` | Koşuyu tetikleyen olay ve varsa cron ifadesi |
| `dispatch.slot`, `dispatch.lag_seconds` | Planlanan slot ve koşunun kaç saniye gecikmeyle başladığı |
| `dispatch.previous_run_at`, `dispatch.gap_seconds` | Önceki koşu ve iki koşu arasındaki gerçek süre |

`dispatch` alanı yalnızca iş akışından gelen koşularda yazılır; elle tetiklemede `slot` ve `lag_seconds` boş kalır, `gap_seconds` yine ölçülür. `lag_seconds` GitHub zamanlayıcısının gecikmesidir (cron slotu → gerçek başlangıç), veri yaşı değildir.

`generated_at` yalnızca kaynak durumu değiştiğinde ilerler; `last_run_at` her koşuda yenilenir. Sağlık paneli `last_run_at` 90 dakikadan eskiyse "toplayıcı durmuş olabilir" uyarısı verir, böylece "çalıştı ama yeni veri yok" ile "hiç çalışmadı" ayrılır.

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

Uçak ve OSM noktaları çok sayıda parça istekten oluşur. Birkaç merkez veya parça yanıt vermezse kalan veri yayınlanır ve manifest `note` alanına "N merkez alınamadı" gibi bir açıklama yazılır. adsb.lol merkezlerinin yarısından fazlası düşerse yedek OpenSky erken denenir; hiç veri gelmezse son iyi dosya korunur. Parça isteklerin toplam süresi bütçelenir, böylece yavaş bir kaynak 20 dakikalık iş akışını tıkamaz.

| Birincil | Yedek | Ne zaman |
| --- | --- | --- |
| AFAD | USGS | AFAD yanıt vermez veya boş dönerse |
| adsb.lol | OpenSky | adsb.lol istekleri başarısız olursa |
| CelesTrak | SATNOGS | CelesTrak TLE döndürmezse |
| RainViewer canlı kareler | `radar.json` arşivi | Tarayıcı canlı uca ulaşamazsa |
| CelesTrak canlı TLE | `satellites.json` arşivi | 8 saniyede yanıt gelmezse |

"Eski" eşikleri kaynağa göre değişir: deprem ve trafik için 1 saat, hava ve deniz için 3 saat, uydu TLE için 6 saat, OSM hastane/acil/ulaşım noktaları için 14 gün. Eşikler hem toplayıcıda hem arayüzde aynıdır. Yerleşim dizini statik olduğu için yaş etiketi yerine "dizin" rozeti taşır.

## Yerel geliştirme

```bash
# Kaynakları listele
python -m collector.main --list

# Diske yazmadan çalıştır (ağ istekleri yine yapılır)
python -m collector.main --dry-run

# Tek kaynağı bekleme süresini yok sayarak çek
python -m collector.main --only afad,tcmb --force

# Yerleşim dizinini yeniden üret (aylık iş akışının yerel karşılığı)
python scripts/build_settlements.py
python scripts/build_settlements.py --cache C:\Temp\nirengi-yerlesim
```

Toplayıcıyı ve yerleşim üreticisini depo kökünden çalıştırın; veriyi `docs/data/` altına yazar.

Küçük doğrulamalar:

```bash
python -m json.tool docs/data/manifest.json > /dev/null
python -m unittest discover -s tests -v
node --test tests/test_frontend.js
python scripts/check_vendor.py
node --check docs/app.js
node --check docs/layers.js
node --check docs/health.js
node --check docs/settlements.js
```

## Otomasyon

`.github/workflows/veri-toplama.yml` her 20 dakikada bir çalışır ve elle de tetiklenebilir. Tek tetikleyici zinciri GitHub Actions'tır: `schedule` cron'u ve `workflow_dispatch`. Dış zamanlayıcı, PAT veya `repository_dispatch` yoktur.

- `FORCE` girdisi bekleme sürelerini yok sayar.
- Koşu, planlanan cron slotuna göre gecikmesini manifestteki `dispatch.lag_seconds` alanına yazar.
- Kaynaklar 6 iş parçacığıyla paralel toplanır; her kaynağın süresi manifestteki `duration_ms` alanına yazılır.
- Tüm JSON dosyaları commit'ten önce doğrulanır.
- Değişiklik varsa `chore(data): ...` mesajıyla `[skip ci]` olarak commit edilir.
- Push reddedilirse iş akışı `origin/main` üzerine rebase edip üç kez yeniden dener.
- Workflow içinde **hiçbir secret yoktur**; yalnızca `contents: write` izni kullanılır.
- `nirengi-collect` eşzamanlılık grubunu kullanır; aynı anda ikinci bir veri push'u olmaz.

### Zamanlama

`schedule` tetikleyicisi bu depoda uzun süre hiç ateşlenmedi. Kayıt tazelendikten (yeni dosya adı, cron dakikası, varsayılan dala push) sonra ilk zamanlanmış koşu **2026-12-13T01:59:39Z**'de başarıyla tamamlandı (1 dk 34 s). Tur 14 kaynağı tazeledi ve `e634bc5` veri commit'ini üretti.

Kalan sınır GitHub'ın kendi zamanlayıcısı: doküman `schedule` olayını "en iyi çaba" olarak tanımlıyor, yoğun saatlerde gecikme ve düşen slot normal. İlk koşuda bu ölçüldü — tanı iş akışı `zamanlama-testi` (saatlik, `17 * * * *`) aynı dakikada 01:59:16Z'de çalıştı, yani 01:17 slotu **42 dakika gecikmeyle** geldi.

Bu yüzden arayüz veri yaşına göre "eski" etiketi gösterir; son iyi veri asla gizlenmez, silinmez. Slot düşerse veri `Actions → veri-toplama → Run workflow` ile elle yenilenir.

Gecikme artık tahminle değil ölçümle izlenir: her koşu planlanan cron slotunu gerçek başlangıçla karşılaştırıp `manifest.json` içindeki `dispatch` alanına yazar (`slot`, `lag_seconds`, ayrıca önceki koşuya göre `gap_seconds`). Birkaç slot sonra gecikme dağılımı ölçülüp `stale_after` eşikleri ve cron sıklığı gerçek teslimata göre ayarlanabilir; eşikler ölçüm olmadan gevşetilmez.

`.github/workflows/geo.yml` her ayın 1'inde yerleşim dizinini yeniler:

- TurkiyeAPI, `topografya/veri` ve AEKHer verilerini indirir.
- 81 il, 973 ilçe ve mahalle/köy dosyalarını `docs/data/settlements/` altına atomik yazar.
- Değişiklik varsa `chore(data): yerleşim dizini güncellemesi [skip ci]` mesajıyla commit eder.
- Aynı `nirengi-collect` kuyruğunu kullanır ve secret gerektirmez.

`.github/workflows/security.yml` her ayın 1'inde ve elle çalışır: Python ve ön yüz testlerini koşar, vendor dosyalarının SHA256/SHA384 değerlerini `versions.json` ve `index.html` SRI kayıtlarıyla karşılaştırır, OSV'den bilinen zafiyetleri ve npm kanal sürümünü sorgular. Yalnızca `contents: read` izni kullanır; bir hash uyuşmazlığı veya bilinen zafiyet varsa iş akışı başarısız olur.

## Depo yapısı

```text
collector/               veri toplayıcı (stdlib)
  main.py                kaynak kayıtları, min_interval, manifest
  schema.py              GeoJSON, ISO zaman, atomik yazma
  http.py                UA, retry, gzip, zaman aşımı, boyut ve yönlendirme sınırı
  sources/               kaynak başına bir modül
docs/                    GitHub Pages kökü (statik site)
  index.html             sayfa iskeleti, CSP ve SRI
  style.css              tasarım token'ları ve yerleşim
  layers.js              katman kataloğu, gruplar, ikonlar
  settlements.js         yerleşim dizini, arama ve il bazlı birim yükleme
  health.js              sağlık paneli, kaçış ve URL doğrulama yardımcıları
  app.js                 harita, veri, radar, uydular, paneller
  robots.txt             arama motoru kuralları
  sitemap.xml            tek sayfalık site haritası
  preview.png            README görseli
  data/                  üretilen JSON veriler ve manifest
  data/settlements/      il, ilçe, mahalle/köy dizini ve arama
  vendor/                MapLibre ve satellite.js (yerel, SRI ve hash kaydı)
scripts/
  build_settlements.py   yerleşim dizini üreticisi
  check_vendor.py        vendor hash, SRI, OSV ve npm sürüm denetimi
tests/                   toplayıcı, HTTP, kaynak ve ön yüz testleri
.github/workflows/       veri toplama, yerleşim, güvenlik denetimi
```

## Tasarım

Arayüz tek bir vurgu rengi, sakin yüzeyler ve sıkı bir tipografi ölçeği kullanır. Tüm boşluklar 4 px tabanlı token'lardan, yazı boyutları tek bir ölçekten gelir. Paneller yarı saydamdır; harita arkadan hafifçe görünür. Harita "Operate" yüzeyi olarak ele alınır: kontroller kısa, durum bilgisi her zaman görünür, süsleme yerine okunabilirlik önce gelir.

Mobilde katman paneli soldan açılan bir çekmeceye, alt panel sürüklenebilir bir alt sayfaya dönüşür. `prefers-reduced-motion`, `prefers-contrast: more`, `prefers-reduced-transparency` ve Windows yüksek karşıtlık (`forced-colors`) tercihleri desteklenir; odak halkaları, `aria-expanded`, sekme ok tuşları ve modal odak tuzağı korunur. Sekme gizlenince radar ve uydu zamanlayıcıları durur, geri dönüldüğünde tazelenir. Sayfa ayrıca schema.org `WebSite` ve `Dataset` JSON-LD, `robots.txt` ve `sitemap.xml` taşır.

## Güvenlik

Site statiktir: oturum, form, veritabanı, yazma uç noktası ve gizli anahtar yoktur. Buna rağmen savunma katmanları açıkça tanımlıdır:

- **CSP** `index.html` içinde meta etiketiyle verilir: `default-src 'self'`, `script-src 'self'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`. `connect-src` ve `img-src` yalnızca gerçekten kullanılan dört host'a açıktır. `style-src 'unsafe-inline'` MapLibre'nin çalışma zamanında ürettiği stil özellikleri için gereklidir. `frame-ancestors`, `report-uri` ve `sandbox` meta etiketinde çalışmadığı için kullanılmaz.
- **Referrer** politikası `strict-origin-when-cross-origin` olarak meta etiketiyle sınırlanır.
- **Kaçış ve bağlantı doğrulama:** tüm dinamik metinler `escapeHtml` ile basılır. Veriden gelen her `href` önce `safeUrl` ile yalnızca `http(s)` şemasına indirgenir; `javascript:`, `data:`, göreli ve kimlik bilgisi taşıyan URL'ler boş döner. Aynı kural toplayıcıda `schema.safe_url` ile uygulanır.
- **Vendor bütünlüğü:** `docs/vendor/versions.json` her dosyanın SHA256 ve SHA384 değerini, `index.html` ise `integrity` (SRI) niteliğini taşır. `scripts/check_vendor.py` hash'leri, SRI kayıtlarını, OSV zafiyetlerini ve npm kanal sürümünü denetler; aylık `guvenlik-denetimi` iş akışı bunu ve testleri çalıştırır.
- **CI/CD:** Action'lar tam commit SHA'sına sabitlenmiştir, izinler `contents: write` (toplama) veya `contents: read` (denetim) ile sınırlıdır, `pull_request`/`pull_request_target` tetikleyicisi ve depoda secret yoktur. GitHub secret scanning ve push protection açıktır; Dependabot alerts ve güvenlik güncellemeleri açılır.
- **Toplayıcı:** yalnızca HTTPS hedeflerine istek atar; özel, loopback ve link-local adreslere yönlendirme reddedilir; yanıt gövdesi 32 MB, açılmış gzip/deflate çıktısı da aynı sınırla okunur; TCMB XML'inde DTD/entity kabul edilmez. Yazma atomiktir.

**Kabul edilen platform riski:** GitHub Pages yanıt başlığı gönderemediği için `frame-ancestors`/`X-Frame-Options`, `X-Content-Type-Options` ve `Permissions-Policy` eklenemez. Site bir iframe içine alınabilir (clickjacking). Sitede oturum, form veya durum değiştiren işlem olmadığı için etki, kullanıcıyı bir harita veya gazete bağlantısına tıklatmaktan ibarettir. Ücretsiz bir proxy katmanı bu başlıkları ekleyebilir, ancak "sunucusuz ve alan adı yok" ilkesini bozduğu için tercih edilmemiştir. Ayrıntı ve bildirim yolu `SECURITY.md` içindedir.

## Sınırlar

Nirengi bir gözetim aracı değildir. Bilinçli olarak şunları **yapmaz**:

- Kişi, plaka veya sahip takibi yapmaz; uçak verisi yalnızca çağrı adı, tescil ve tip gibi açık alanları taşır. Yayınlanan `planes.json` yalnızca son anlık görüntüdür; uçak konum geçmişi ayrı bir dosyada tutulmaz ve zaman serisi oluşturulmaz. Askeri uçaklar için ayrı bir filtre yoktur; kaynak kamuya açık ADS-B yayınıdır.
- Telsiz dinlemez, CCTV kamerası veya görüntü yayını göstermez.
- Askeri bölge, birlik veya harekât verisi toplamaz. OSM katmanları yalnızca hastane, itfaiye, polis, ambulans, havalimanı, tren istasyonu, otogar ve iskele sorgular; `military=*` etiketli nesneler filtrelenir. Sorgular Türkiye'nin OSM idari sınırına (`ISO3166-1=TR`) kısıtlanır, böylece sınır komşularının tesisleri katmana girmez.
- Site kazımaz (scraping); yalnızca açık API'leri ve kamuya açık dosyaları kullanır.
- Kişisel veri toplamaz, çerez kullanmaz, analitik çalıştırmaz. Tema ve katman tercihleri yalnızca tarayıcıda saklanır. Harita döşemeleri, radar ve CelesTrak istekleri tarayıcıdan doğrudan ilgili sağlayıcıya gittiği için bu sağlayıcılar kullanıcının IP adresini görür; site bu istekleri kendi sunucusundan proxy'lemez.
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
| TurkiyeAPI, topografya/veri, AEKHer | 0 TL |
| Open-Meteo, adsb.lol, RainViewer | 0 TL (atıf koşuluyla) |

Kredi kartı, abonelik, alan adı veya API anahtarı gerekmez. Ücretli bir kaynağa geçilmesi gerekirse katman eklenmez; anahtarsız ilke korunur.

### Depo büyümesi

Veri dosyaları her turda commit edildiği için git geçmişi yavaşça büyür. 20 dakikalık döngüde yılda kabaca **0,5–0,8 GB** birikir (10 dakikalık döngüde bu 1–1,5 GB'a çıkar); GitHub'ın Pages deposu için önerdiği 1 GB sınırına yaklaşır. Eski veri sürümlerine ihtiyaç yoktur, bu yüzden yılda bir kez geçmiş tek commit'e indirilebilir:

```bash
git checkout --orphan temiz
git add -A
git commit -m "chore: veri geçmişini sıkıştır"
git branch -M main
git push --force origin main
```

Bu işlem yalnızca geçmişi kısaltır; çalışma ağacı ve son veri değişmez. Daha da seyrek bir döngü istenirse `veri-toplama.yml` içindeki cron satırı `8,38 * * * *` yapılarak 30 dakikaya çıkarılabilir; büyüme yaklaşık üçte bir azalır.

## Katkı

Hata bildirimi ve öneri için GitHub Issues kullanın. Yeni bir kaynak önerirken şunları belirtin:

1. Anahtarsız ve ücretsiz erişim,
2. açık lisans veya atıf koşulu,
3. makul istek sıklığı,
4. verinin sayısal/GeoJSON karşılığı,
5. kaynak çöktüğünde kullanılacak yedek.

## Lisans

Kod MIT lisanslıdır ([LICENSE](LICENSE)). Veri dosyaları kaynaklarının lisanslarına tabidir; ayrıntılar ve atıf koşulları [SOURCES.md](SOURCES.md) içindedir.
