# Kaynaklar ve lisanslar

Nirengi'deki her veri anahtarsız ve ücretsiz erişilebilen bir kaynaktan gelir. API anahtarı, hesap, abonelik veya özel izin gerektiren hiçbir kaynak projede yoktur. Bu dosya, verinin nereden geldiğini, hangi lisans/atıf koşuluyla kullanıldığını ve ne sıklıkla yenilendiğini açıklar.

## Harita katmanları

| Katman | Kaynak | Uç nokta | Lisans / koşul | Toplama | Eski eşiği |
| --- | --- | --- | --- | --- | --- |
| Depremler | AFAD | `servisnet.afad.gov.tr/apigateway/deprem/apiv2/event/filter` | AFAD kamuya açık deprem kataloğu; atıf | 20 dk | 1 sa |
| Depremler (EMSC) | EMSC | `seismicportal.eu/fdsnws/event/1/query` | EMSC açık veri; atıf | 40 dk | 1 sa |
| Doğa olayları | NASA EONET | `eonet.gsfc.nasa.gov/api/v3/events` | NASA açık veri (public domain) | 1 sa | 3 sa |
| Hava | Open-Meteo | `api.open-meteo.com/v1/forecast` | CC BY 4.0; ticari olmayan ücretsiz kullanım | 1 sa | 3 sa |
| Hava kalitesi | Open-Meteo | `air-quality-api.open-meteo.com/v1/air-quality` | CC BY 4.0; ticari olmayan ücretsiz kullanım | 1 sa | 3 sa |
| Deniz durumu | Open-Meteo | `marine-api.open-meteo.com/v1/marine` | CC BY 4.0; ticari olmayan ücretsiz kullanım | 1 sa | 3 sa |
| Nehir debisi | Open-Meteo | `flood-api.open-meteo.com/v1/flood` | CC BY 4.0; ticari olmayan ücretsiz kullanım | 6 sa | 12 sa |
| Yağış radarı | RainViewer | `api.rainviewer.com/public/weather-maps.json` | Ücretsiz genel API; atıf: RainViewer | 40 dk (arşiv) | 1 sa |
| Uçaklar | adsb.lol | `api.adsb.lol/v2/point/...` | Açık veri, ODbL; atıf: adsb.lol | 40 dk | 1 sa |
| Uydular | CelesTrak | `celestrak.org/NORAD/elements/gp.php` | Serbest kullanım; garanti yok | 12 sa | 18 sa |
| İstanbul trafiği | İBB | `api.ibb.gov.tr/tkmservices/...` | İBB Açık Veri; atıf | 40 dk | 1 sa |
| İstanbul raylı sistem | İBB | `data.ibb.gov.tr` | İBB Açık Veri; atıf | 24 sa | 3 gün |
| İzmir ulaşım | İzmir Açık Veri | `acikveri.bizizmir.com` | İzmir Açık Veri; atıf | 6 sa | 2 gün |
| Hastaneler | OpenStreetMap | `overpass-api.de/api/interpreter` | ODbL 1.0; © OpenStreetMap katkıcıları; Türkiye sınırı | 7 gün | 14 gün |
| Acil noktalar | OpenStreetMap | `overpass-api.de/api/interpreter` | ODbL 1.0; itfaiye, polis, ambulans; Türkiye sınırı | 7 gün | 14 gün |
| Ulaşım tesisleri | OpenStreetMap | `overpass-api.de/api/interpreter` | ODbL 1.0; havalimanı, tren, otogar, iskele; Türkiye sınırı | 7 gün | 14 gün |

Uçak konumları tarayıcıda doğrudan çekilemediği için (CORS) GitHub Actions içinde toplanır ve arşiv olarak sunulur. Uydu TLE'leri hem arşivden hem de tarayıcıdan canlı olarak alınabilir; konumlar `satellite.js` ile istemcide hesaplanır.

Overpass sorguları önce `overpass-api.de` üzerinde denenir; 502 veya boş yanıt durumunda `overpass.kumi.systems` ve `overpass.private.coffee` yedeklerine geçilir. Ağır sorgular parçalara bölünür ve kaynak 7 günde birden sık çağrılmaz.

## Yerleşim dizini

Yerleşim verisi 20 dakikalık toplayıcıdan ayrı, aylık `geo.yml` iş akışıyla üretilir. Çıktı `docs/data/settlements/` altındadır ve site tarafından doğrudan okunur.

| Veri | Kaynak | Uç nokta / dosya | Lisans / koşul | Güncelleme |
| --- | --- | --- | --- | --- |
| İl ve ilçe adları, nüfuslar | TurkiyeAPI v2 | `api.turkiyeapi.dev/v2/datasets/` | MIT; atıf: TurkiyeAPI | Aylık |
| Mahalle ve köy adları, nüfuslar | TurkiyeAPI v2 (TÜİK ADNKS 2025) | `neighborhoods.json`, `villages.json` | MIT; veri TÜİK ADNKS 2025 | Aylık |
| Mahalle/köy temsil noktaları | topografya/veri | `github.com/topografya/veri` `yayin` dalı | Veri ODbL 1.0; betikler MIT | Aylık |
| İlçe merkez koordinatları | AEKHer/il-ilce-koordinat | `cities.json` | MIT | Aylık |

`topografya/veri` temsil noktaları OpenStreetMap verisinden üretilir; bu nedenle yerleşim noktalarında © OpenStreetMap katkıcıları atfı ve ODbL koşulları geçerlidir. Nüfuslar TÜİK ADNKS 2025 verisini yansıtır. 2.716 mahalle/köy kaynağında temsil noktası yoktur; bunlar haritada çizilmez, aramada adla görünür.

## Alt panel kaynakları

| Veri | Kaynak | Uç nokta | Lisans / koşul | Toplama | Eski eşiği |
| --- | --- | --- | --- | --- | --- |
| Gösterge kurları | TCMB | `tcmb.gov.tr/kurlar/today.xml` | Kamuya açık resmî veri | 6 sa | 26 sa |
| Resmî Gazete fihristi | Resmî Gazete | `resmigazete.gov.tr` | Kamuya açık resmî yayın | 3 sa | 12 sa |

Resmî Gazete için yalnızca günün başlıkları ve bağlantıları saklanır; tam metin ve ekler kaynak sitede kalır.

## Yedekler

| Birincil | Yedek | Devreye girme koşulu |
| --- | --- | --- |
| AFAD | USGS (`earthquake.usgs.gov/fdsnws/event/1/query`) | AFAD yanıt vermez veya boş dönerse |
| adsb.lol | OpenSky (`opensky-network.org/api/states/all`) | adsb.lol istekleri başarısız olursa |
| CelesTrak | SatNOGS (`db.satnogs.org/api/tle/`) | CelesTrak TLE döndürmezse |
| RainViewer canlı kareler | `docs/data/radar.json` | Tarayıcı canlı uca ulaşamazsa |
| CelesTrak canlı TLE | `docs/data/satellites.json` | 8 saniyede yanıt gelmezse |

USGS verisi ABD hükümeti çalışması olarak public domain'dir. OpenSky anonim uç noktası ücretsizdir; hız sınırlarına uyulur ve yalnızca yedek olarak, seyrek kullanılır. SatNOGS verisi CC BY-SA 4.0 kapsamındadır; yedek yalnızca CelesTrak çöktüğünde devreye girer.

## Harita altyapısı

| Bileşen | Sürüm | Lisans | Not |
| --- | --- | --- | --- |
| MapLibre GL JS | 5.24.1 | BSD-3-Clause | `docs/vendor/` içinde yerel; SHA256/SHA384 ve SRI kaydı |
| satellite.js | 5.0.0 | MIT | `docs/vendor/` içinde yerel; SHA256/SHA384 |
| OpenFreeMap — `dark` / `positron` | güncel | Stil: açık; veri: OSM ODbL | Anahtarsız vektör döşemeler |
| OpenStreetMap verisi | — | ODbL 1.0 | Harita zemini, hastane/acil/ulaşım noktaları ve yerleşim temsil noktaları |
| TurkiyeAPI v2 | — | MIT | İl, ilçe, mahalle ve köy adları/nüfusları |
| topografya/veri | — | Veri ODbL 1.0, betik MIT | Mahalle/köy temsil noktaları |
| AEKHer/il-ilce-koordinat | — | MIT | İlçe merkez koordinatları |
| RainViewer döşemeleri | güncel | RainViewer koşulları | `tilecache.rainviewer.com` |
| Noto Sans glifleri | — | SIL OFL 1.1 | OpenFreeMap üzerinden |

Harita stilleri ve glifler CDN'den değil, doğrudan OpenFreeMap'ten gelir. MapLibre ve satellite.js depoya kopyalandığı için sürüm sabittir ve site üçüncü taraf bir betik CDN'ine bağımlı değildir.

## Atıf

Sitenin alt sağ köşesindeki atıf satırı şu kaynakları gösterir:

> © OpenStreetMap katkıcıları · OpenFreeMap · MapLibre · AFAD · USGS · EMSC · adsb.lol · OpenSky · CelesTrak · SatNOGS · NASA EONET · RainViewer · Open-Meteo · İBB / Metro İstanbul · TCMB · Resmî Gazete · İzmir Açık Veri · TurkiyeAPI · TÜİK · topografya/veri · AEKHer

Her popup, ilgili kaynağın adını ve mümkünse kaynak bağlantısını taşır. `manifest.json` içindeki `license` ve `url` alanları da kaynak koşullarını makine okunur biçimde korur.

## İstek politikası

- Tüm isteklerde tanımlı bir `User-Agent` ve iletişim bilgisi bulunur.
- Varsayılan zaman aşımı 10 saniye; başarısız istekte iki deneme ve üstel geri çekilme uygulanır.
- Yalnızca HTTPS kullanılır; özel, loopback ve link-local adreslere yönlendirme reddedilir. Yanıt gövdesi ve açılmış gzip/deflate çıktısı 32 MB ile sınırlıdır; bu, bozuk veya ele geçirilmiş bir yanıtın runner'ı tüketmesini engeller.
- `400/401/403/404/429/503` yanıtları kalıcı ret veya kota sayılır ve **yeniden denenmez**; CelesTrak gibi servisler limit aşan IP'yi firewall'a aldığı için bu kural korunur.
- Her kaynağın `min_interval` değeri vardır; aynı uç nokta gereğinden sık çağrılmaz. Aralıklar 20 dakikanın katıdır, bu yüzden iş akışı her 20 dakikada bir çalışsa da günde ~335 kaynak çekimi (~650 HTTP isteği) üretilir.
- Toplu ve ağır sorgular (OSM Overpass, uçak taraması) seyrek çalışır; aynı gruptaki Overpass sorguları paralel değil sırayla gönderilir.
- Kaynak çöktüğünde tekrar tekrar zorlanmaz; 30 dakikadan başlayıp 2 saate kadar uzayan hata beklemesi uygulanır, son iyi veri korunur ve manifest'e hata yazılır.

## Kapsam dışı

Anahtar, ücretli plan veya özel sözleşme gerektiren kaynaklar (örn. yangın uydu görüntüleri, AIS gemi akışı) projeye eklenmez. Kişi/plaka takibi, CCTV, telsiz dinleme ve askeri tesis verisi hiçbir koşulda toplanmaz. Ayrıntılar için [README](README.md#sınırlar) dosyasındaki "Sınırlar" bölümüne bakın.

Veri dosyaları, kaynaklarının lisanslarına tabi türev çalışmalardır. Bu depodaki kod MIT lisanslıdır; verinin yeniden kullanımında yukarıdaki atıf ve lisans koşulları geçerlidir.
