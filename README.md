<p align="center">
  <img src="docs/icon-192.png" width="88" height="88" alt="Nirengi ikonu">
</p>

<h1 align="center">Nirengi</h1>

<p align="center">
  Türkiye'nin açık verisini tek haritada toplayan, sunucusuz ve ücretsiz veri panosu.
</p>

<p align="center">
  <a href="https://memati8383.github.io/nirengi/"><b>Canlı site&nbsp;→</b></a>
  &nbsp;·&nbsp;
  <a href="DATA.md">Veri sözleşmesi</a>
  &nbsp;·&nbsp;
  <a href="SOURCES.md">Kaynaklar ve lisanslar</a>
  &nbsp;·&nbsp;
  <a href="SECURITY.md">Güvenlik</a>
</p>

<p align="center">
  <sub>19 katman · 18 kaynak · 81 il · 973 ilçe · 50.462 mahalle ve köy · 0 TL/ay</sub>
</p>

![Nirengi tanıtımı: Türkiye haritası üzerinde deprem, uçak ve hava noktaları; katman paneli ve altta 19 katman, 18 kaynak, 81 il, 973 ilçe ve 51.516 arama kaydı sayaçları](docs/demo.gif)

Nirengi; depremleri, hava ve deniz durumunu, uçakları, uyduları, İstanbul trafiğini, şehir içi ulaşımı, acil noktaları, il/ilçe/mahalle dizinini ve resmî yayınları tek arayüzde birleştirir. Veriyi GitHub Actions toplar, `docs/data/` altına JSON olarak commit eder, GitHub Pages statik olarak sunar. Çalışan sunucu, veritabanı, alan adı veya API anahtarı yoktur.

**İçindekiler:** [Neden](#neden-nirengi) · [Hızlı başlangıç](#hızlı-başlangıç) · [Katmanlar](#katmanlar) · [Nasıl çalışır](#nasıl-çalışır) · [Veri sözleşmesi](#veri-sözleşmesi) · [Dayanıklılık](#dayanıklılık) · [Sınırlar](#sınırlar) · [Geliştirme](#geliştirme) · [Otomasyon](#otomasyon) · [Güvenlik](#güvenlik) · [Maliyet](#maliyet) · [Katkı](#katkı) · [Lisans](#lisans)

## Neden Nirengi

- **Tek harita, tek arama.** Depremden mahalleye 19 katman aynı haritada; il, ilçe, mahalle ve köy için tek arama kutusu. Sonuç seçilince ilgili katman açılır ve harita kayda uçar.
- **Anahtarsız ve ücretsiz.** Hiçbir kaynak API anahtarı, hesap veya abonelik istemez. Aylık maliyet 0 TL'dir.
- **Dürüst veri.** Bir kaynak çöktüğünde son iyi dosya silinmez ama "taze" de gösterilmez: sağlık paneli her kaynağın son başarısını, son hatasını ve veri yaşını yazar.
- **Türkiye ölçeğinde.** 81 il, 973 ilçe, 50.462 mahalle/köy ve 51.516 kayıtlık arama dizini. Mahalle noktaları yalnızca görünen iller için, en fazla 12 il ve 15.000 nokta ile yüklenir.
- **Operate yüzeyi.** Paneller yarı saydam, durum bilgisi her zaman görünür. Mobilde katman paneli çekmeceye, alt panel sürüklenebilir sayfaya dönüşür; koyu/açık tema, klavye kullanımı ve `prefers-reduced-motion`, `prefers-contrast`, `forced-colors` tercihleri desteklenir.
- **Bağımlılıksız ön yüz.** Çerçeve, paket yöneticisi ve derleme adımı yok. MapLibre ve satellite.js depoda yerel durur; CDN betiği kullanılmaz.

## Hızlı başlangıç

Gereksinim: **Python 3.12+** ve modern bir tarayıcı. Node, paket yöneticisi veya derleme adımı gerekmez.

```bash
git clone https://github.com/Memati8383/nirengi.git
cd nirengi
python -m http.server 8765 -d docs
```

<http://127.0.0.1:8765/> adresini açın. Harita, katman paneli ve deprem listesi görünmelidir.

> `file://` ile açmayın: site veriyi `fetch` ile okur, bu yüzden basit bir HTTP sunucusu gerekir. Sunucu yalnızca yerel geliştirme içindir; yayında GitHub Pages kullanılır.

### Kendi kopyanızı yayınlayın

1. Depoyu çatallayın.
2. **Settings → Pages → Source: Deploy from a branch**, dal `main`, klasör `/docs`.
3. **Actions** sekmesinde iş akışlarını etkinleştirin.
4. **veri-toplama → Run workflow** ile ilk turu elle başlatın; GitHub zamanlamayı birkaç dakika içinde kaydeder.
5. Site `https://<kullanıcı>.github.io/nirengi/` adresinde yayına girer.

Çatalda da cron çalışır ve veri sizin deponuza commit edilir. Hiçbir secret, token veya ödeme bilgisi gerekmez.

## Katmanlar

| Grup | Katman | Kaynak | Yenileme |
| --- | --- | --- | --- |
| Deprem ve afet | Depremler | AFAD (yedek: USGS) | 20 dk |
| Deprem ve afet | Depremler (EMSC) | EMSC | 40 dk |
| Deprem ve afet | Doğa olayları | NASA EONET | 1 sa |
| Hava ve deniz | Hava | Open-Meteo | 1 sa |
| Hava ve deniz | Hava kalitesi | Open-Meteo Air Quality | 1 sa |
| Hava ve deniz | Deniz durumu | Open-Meteo Marine | 1 sa |
| Hava ve deniz | Nehir debisi | Open-Meteo Flood | 6 sa |
| Hava ve deniz | Yağış radarı | RainViewer (canlı kareler + arşiv) | 40 dk |
| Ulaşım ve gökyüzü | Uçaklar | adsb.lol (yedek: OpenSky) | 40 dk |
| Ulaşım ve gökyüzü | Uydular | CelesTrak (canlı TLE + arşiv) | 12 sa |
| Ulaşım ve gökyüzü | İstanbul trafiği | İBB | 40 dk |
| Ulaşım ve gökyüzü | İstanbul raylı sistem | İBB / Metro İstanbul | 24 sa |
| Ulaşım ve gökyüzü | İzmir ulaşım | İzmir Açık Veri | 6 sa |
| Ulaşım ve gökyüzü | Ulaşım tesisleri | OpenStreetMap | 7 gün |
| Şehir ve acil | Hastaneler | OpenStreetMap | 7 gün |
| Şehir ve acil | Acil noktalar | OpenStreetMap | 7 gün |
| Yerleşim | İller | TurkiyeAPI · OSM | Aylık |
| Yerleşim | İlçeler | TurkiyeAPI · OSM | Aylık |
| Yerleşim | Mahalleler ve köyler | TurkiyeAPI · TÜİK · OSM | Aylık |

Alt panelde TCMB gösterge kurları (6 sa) ve günün Resmî Gazete fihristi (3 sa) ayrıca izlenir. Toplam **19 harita katmanı** ve **18 izlenen kaynak** vardır.

"Yenileme", toplayıcının o kaynağı en sık çektiği aralıktır (`min_interval`); tur temposu 20 dakikadır. Eskime eşikleri, alan sözlüğü ve dosya biçimleri [DATA.md](DATA.md) içindedir.

## Nasıl çalışır

```text
GitHub Actions ──► collector ──► JSON + manifest ──► commit ──► GitHub Pages ──► tarayıcı
```

Bir turun ömrü:

1. Depo alınır, Python 3.12 kurulur.
2. Toplayıcı ve ön yüz testleri koşar (65 Python, 11 Node).
3. `python -m collector.main --jobs 6` çalışır; yalnızca `min_interval`'i dolan kaynaklar çekilir.
4. Tüm JSON dosyaları `json.tool` ile doğrulanır.
5. Değişiklik varsa `chore(data): ... [skip ci]` commit'i push edilir; çakışmada rebase ve üç deneme yapılır.
6. Pages yeni commit'i yayınlar.

Toplayıcı durumsuzdur ve yalnızca Python standart kütüphanesini kullanır. Kaynaklar 6 iş parçacığıyla paralel toplanır; aynı sunucuya giden OSM sorguları sırayla çalışır. İsteklerde tanımlı bir `User-Agent`, 10 saniye zaman aşımı, iki deneme ve üstel geri çekilme uygulanır. `400/401/403/404/429/503` yanıtları kalıcı ret sayılır ve yeniden denenmez; üst üste düşen kaynak 30 dakikadan başlayıp 2 saate kadar uzayan bir beklemenin ardından yeniden denenir.

Yazma atomiktir: dosya önce geçici ada yazılır, sonra yerine taşınır. İçerik değişmediyse dosyaya hiç dokunulmaz, böylece yarım kalmış bir yazma geçerli bir JSON'u bozamaz.

Yerleşim dizini yılda birkaç kez değiştiği için ayrı bir aylık iş akışıyla üretilir: `scripts/build_settlements.py` resmî adları ve nüfusları TurkiyeAPI'den, temsil noktalarını `topografya/veri` deposundan, ilçe merkezlerini AEKHer'den alır.

## Veri sözleşmesi

Harita dosyaları GeoJSON `FeatureCollection`'dır ve her özellik en az üç ortak alan taşır:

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
- Tüm zamanlar ISO 8601 UTC ve `Z` sonludur. Günlük tahminlerde tarih alanları (`flood.json` içindeki `time`, `peak_date`) yalnızca `YYYY-MM-DD` biçimindedir.
- Sağlık sözleşmesi `docs/data/manifest.json`'dır: `last_run_at`, kaynak başına `last_success`, `last_error`, `stale_after_seconds`, ayrıca zamanlama gecikmesini taşıyan `dispatch.lag_seconds`.

Katmana özel alanlar, özel dosya biçimleri, manifest şeması ve tüm eşikler **[DATA.md](DATA.md)** içindedir.

## Dayanıklılık

Her kaynak bağımsızdır. Bir kaynak çöktüğünde:

- o kaynağın **son iyi JSON dosyası silinmez** ve harita onu göstermeye devam eder;
- manifest `last_error` alanına hata yazılır, `last_success` korunur;
- diğer katmanlar, paneller ve arama etkilenmez;
- arayüz kaynağı "eski" veya "son hata" olarak işaretler.

Uçak ve OSM noktaları çok sayıda parça istekten oluşur. Birkaç merkez yanıt vermezse kalan veri yayınlanır ve manifest `note` alanına "N merkez alınamadı" gibi bir açıklama yazılır. adsb.lol merkezlerinin yarısından fazlası düşerse yedek OpenSky erken denenir; hiç veri gelmezse son iyi dosya korunur.

| Birincil | Yedek | Ne zaman |
| --- | --- | --- |
| AFAD | USGS | AFAD yanıt vermez veya boş dönerse |
| adsb.lol | OpenSky | adsb.lol istekleri başarısız olursa |
| CelesTrak | SATNOGS | CelesTrak TLE döndürmezse |
| RainViewer canlı kareler | `radar.json` arşivi | Tarayıcı canlı uca ulaşamazsa |
| CelesTrak canlı TLE | `satellites.json` arşivi | 8 saniyede yanıt gelmezse |

"Eski" eşiği kaynağa göre değişir: deprem ve trafik için 1 saat, hava, deniz ve hava kalitesi için 3 saat, uydu TLE için 18 saat, OSM hastane/acil/ulaşım noktaları için 14 gün. Arayüz ve toplayıcı aynı değerleri kullanır; ikisinin ayrışmaması bir testle denetlenir. Yerleşim dizini statik olduğu için yaş etiketi yerine "dizin" rozeti taşır.

## Sınırlar

Nirengi bir gözetim aracı değildir. Bilinçli olarak şunları **yapmaz**:

- Kişi, plaka veya sahip takibi yapmaz; uçak verisi yalnızca çağrı adı, tescil ve tip gibi açık alanları taşır. Yayınlanan `planes.json` yalnızca son anlık görüntüdür; uçak konum geçmişi tutulmaz ve zaman serisi oluşturulmaz. Askeri uçaklar için ayrı bir filtre yoktur; kaynak kamuya açık ADS-B yayınıdır.
- Telsiz dinlemez, kamera görüntüsü veya canlı yayın göstermez.
- Askeri bölge, birlik veya harekât verisi toplamaz. OSM katmanları yalnızca hastane, itfaiye, polis, ambulans, havalimanı, tren istasyonu, otogar ve iskele sorgular; `military=*` etiketli nesneler filtrelenir. Sorgular Türkiye'nin OSM idari sınırına (`ISO3166-1=TR`) kısıtlanır.
- Site kazımaz (scraping); yalnızca açık API'leri ve kamuya açık dosyaları kullanır.
- Kişisel veri toplamaz, çerez kullanmaz, analitik çalıştırmaz. Tema ve katman tercihleri yalnızca tarayıcıda saklanır. Harita döşemeleri, radar ve CelesTrak istekleri tarayıcıdan doğrudan ilgili sağlayıcıya gittiği için bu sağlayıcılar kullanıcının IP adresini görür; site bu istekleri proxy'lemez.
- Uydular için yalnızca TLE yörünge elemanlarını kullanır; görüntü veya sinyal verisi yoktur.

Veriler bilgi amaçlıdır; resmî uyarı, afet müdahale veya yatırım kararı dayanağı değildir. Kaynakların doğruluğu ve gecikmesi kendi sağlayıcılarına bağlıdır.

## Geliştirme

```bash
# Kaynakları listele
python -m collector.main --list

# Diske yazmadan dene (ağ istekleri yine yapılır)
python -m collector.main --dry-run

# Tek kaynağı bekleme süresini yok sayarak çek
python -m collector.main --only afad,tcmb --force

# Yerleşim dizinini yeniden üret (aylık iş akışının yerel karşılığı)
python scripts/build_settlements.py
```

Doğrulama:

```bash
python -m unittest discover -s tests -v
node --test tests/test_frontend.js
python scripts/check_vendor.py
node --check docs/app.js
node --check docs/layers.js
node --check docs/health.js
node --check docs/settlements.js
python -m json.tool docs/data/manifest.json > /dev/null
```

Depo yapısı:

```text
collector/            veri toplayıcı (yalnız stdlib)
  main.py             kaynak kayıtları, min_interval, manifest
  schedule.py         cron slotu ve zamanlama gecikmesi
  schema.py           GeoJSON, ISO zaman, atomik yazma
  http.py             UA, retry, gzip, SSRF ve boyut sınırları
  sources/            kaynak başına bir modül (18)
docs/                 GitHub Pages kökü (statik site)
  index.html          iskelet, CSP, SRI, JSON-LD
  app.js              harita, veri, radar, uydular, paneller
  layers.js           katman kataloğu ve eskime eşikleri
  settlements.js      il/ilçe/mahalle dizini ve arama
  health.js           sağlık paneli, kaçış ve URL doğrulama
  data/               üretilen JSON, manifest ve yerleşim dizini
  vendor/             MapLibre ve satellite.js (yerel, SRI)
scripts/              yerleşim üreticisi, vendor denetimi
tests/                toplayıcı, HTTP, kaynak ve ön yüz testleri
.github/workflows/    toplama, yerleşim, güvenlik denetimi
DATA.md               veri sözleşmesi ve eşikler
```

## Otomasyon

| İş akışı | Tetik | Ne yapar |
| --- | --- | --- |
| `veri-toplama` | `9,29,49 * * * *` + elle | Kaynakları toplar, JSON'ları doğrular, değişikliği commit eder |
| `yerlesim-dizini` | Ayın 1'i + elle | İl, ilçe, mahalle/köy dizinini yeniden üretir |
| `guvenlik-denetimi` | Ayın 1'i + elle | Testler, vendor hash/SRI denetimi, OSV zafiyet taraması |

`veri-toplama` içinde secret yoktur; yalnızca `contents: write` izni kullanılır ve `nirengi-collect` eşzamanlılık grubu ikinci bir veri push'una izin vermez. Tüm Action'lar tam commit SHA'sına sabitlenmiştir.

### Zamanlama gerçeği

GitHub'ın `schedule` tetikleyicisi "en iyi çaba" ile çalışır; bu depoda ölçülen tablo dürüstçe şu: kayıt tazelendikten sonra ilk zamanlanmış koşu **2026-12-13T01:59:39Z**'de geldi (01:17 slotu, **42 dakika gecikme**), ardından gelen **12 saatten fazla sürede hiçbir zamanlanmış koşu teslim edilmedi**. Yani cron burada aralıklı çalışıyor ve varsayılmıyor. Bu yüzden:

- her koşu, planlanan cron slotunu gerçek başlangıçla karşılaştırıp `manifest.json` içindeki `dispatch` alanına yazar (`slot`, `lag_seconds`, ayrıca önceki koşuya göre `gap_seconds`);
- arayüz veri yaşına göre "eski" etiketi gösterir ve `last_run_at` 90 dakikayı geçince "toplayıcı durmuş olabilir" uyarısı verir; son iyi veriyi asla gizlemez veya silmez;
- veri **Actions → veri-toplama → Run workflow** ile elle yenilenir; secret, PAT veya ücretli dış zamanlayıcı kullanılmaz.

Gecikme ölçüldüğü için `stale_after` eşikleri ve cron sıklığı, gerçek teslimata göre veriyle ayarlanabilir; eşikler ölçüm olmadan gevşetilmez.

## Güvenlik

Site statiktir: oturum, form, veritabanı, yazma uç noktası ve gizli anahtar yoktur. Savunma katmanları:

- **CSP** `index.html` içinde meta etiketiyle verilir: `default-src 'self'`, `script-src 'self'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`. `connect-src` ve `img-src` yalnızca gerçekten kullanılan dört host'a açıktır.
- **Kaçış ve bağlantı doğrulama:** tüm dinamik metinler `escapeHtml` ile basılır. Veriden gelen her `href` önce `safeUrl` ile yalnızca `http(s)` şemasına indirgenir; `javascript:`, `data:`, göreli ve kimlik bilgisi taşıyan URL'ler boş döner. Aynı kural toplayıcıda `schema.safe_url` ile uygulanır.
- **Vendor bütünlüğü:** `docs/vendor/versions.json` her dosyanın SHA256 ve SHA384 değerini, `index.html` ise `integrity` (SRI) niteliğini taşır. `scripts/check_vendor.py` hash'leri, SRI kayıtlarını, OSV zafiyetlerini ve npm kanal sürümünü denetler.
- **Toplayıcı:** yalnızca HTTPS hedeflerine istek atar; özel, loopback ve link-local adreslere yönlendirme reddedilir; yanıt gövdesi 32 MB, açılmış gzip/deflate çıktısı da aynı sınırla okunur; TCMB XML'inde DTD/entity kabul edilmez.
- **Depo:** secret scanning ve push protection, Dependabot alerts ve güvenlik güncellemeleri açıktır; depoda secret yoktur.

**Kabul edilen platform riski:** GitHub Pages yanıt başlığı gönderemediği için `frame-ancestors`/`X-Frame-Options`, `X-Content-Type-Options` ve `Permissions-Policy` eklenemez. Sitede oturum veya durum değiştiren işlem olmadığı için etki sınırlıdır. Ayrıntı ve bildirim yolu [SECURITY.md](SECURITY.md) içindedir.

## Maliyet

| Bileşen | Aylık |
| --- | --- |
| GitHub Actions (public repo) | 0 TL |
| GitHub Pages | 0 TL |
| OpenFreeMap harita stilleri | 0 TL |
| MapLibre + satellite.js (yerel) | 0 TL |
| AFAD, USGS, EMSC, NASA, CelesTrak, OSM, İBB, İzmir, TCMB, Resmî Gazete | 0 TL |
| TurkiyeAPI, topografya/veri, AEKHer | 0 TL |
| Open-Meteo, adsb.lol, RainViewer | 0 TL (atıf koşuluyla) |

Kredi kartı, abonelik, alan adı veya API anahtarı gerekmez. Ücretli bir kaynağa geçilmesi gerekirse katman eklenmez; anahtarsız ilke korunur.

## Katkı

Hata bildirimi ve öneri için GitHub Issues kullanın; küçük düzeltmeler doğrudan pull request olarak da gelebilir. Yeni bir kaynak önerirken şunları belirtin:

1. Anahtarsız ve ücretsiz erişim,
2. açık lisans veya atıf koşulu,
3. makul istek sıklığı,
4. verinin sayısal/GeoJSON karşılığı,
5. kaynak çöktüğünde kullanılacak yedek.

## Lisans

Kod MIT lisanslıdır ([LICENSE](LICENSE)). Veri dosyaları kaynaklarının lisanslarına tabidir; ayrıntılar ve atıf koşulları [SOURCES.md](SOURCES.md) içindedir.

Veri sağlayıcılarına teşekkürler: AFAD, USGS, EMSC, NASA EONET, Open-Meteo, adsb.lol, OpenSky, CelesTrak, SatNOGS, RainViewer, İBB, İzmir Açık Veri, OpenStreetMap katkıcıları, TCMB, Resmî Gazete, TurkiyeAPI, topografya/veri ve AEKHer.
