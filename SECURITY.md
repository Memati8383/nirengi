# Güvenlik politikası

Nirengi statik bir açık veri panosudur. Sunucu tarafı uygulama, kullanıcı hesabı, oturum, form, veritabanı ve gizli anahtar yoktur. Buna rağmen site kodu, veri toplayıcı, GitHub Actions iş akışları ve yerel vendor dosyaları güvenlik açısından incelenir.

## Desteklenen sürüm

Yalnızca `main` dalındaki güncel kod ve https://memati8383.github.io/nirengi/ adresindeki canlı site desteklenir. Eski commit'ler ve çatallar (fork) için düzeltme taahhüdü verilmez.

## Açık bildirimi

Bir güvenlik açığı bulduysanız lütfen **herkese açık issue açmayın**. GitHub'ın özel güvenlik bildirimi akışını kullanın:

1. https://github.com/Memati8383/nirengi/security/advisories/new adresini açın.
2. Etkilenen dosya veya katmanı, yeniden üretme adımlarını ve olası etkiyi yazın.
3. Mümkünse en küçük kanıtı (istek/yanıt, tarayıcı konsolu çıktısı, commit) ekleyin.

Özel bildirim kapalıysa depo sahibine GitHub profili üzerinden ulaşıp güvenli bir kanal isteyin. Lütfen gerçek kullanıcı verisi, üçüncü taraf hizmetlere ait sırlar veya kişisel veri paylaşmayın.

## Kapsam

- `docs/` altındaki istemci kodu: CSP, HTML kaçışı, URL şema doğrulaması, üçüncü taraf istekler.
- `collector/` ve `scripts/` altındaki Python kodu: ağ istekleri, yönlendirme/boyut sınırları, dosya yazma, kaynak ayrıştırma.
- `.github/workflows/` ve `.github/dependabot.yml`: tetikleyiciler, izinler, Action sürümleri, secret kullanımı.
- `docs/vendor/` altındaki sabitlenmiş kütüphaneler ve `versions.json` bütünlük kayıtları.

## Kapsam dışı

- Üçüncü taraf hizmetlerin (OpenFreeMap, RainViewer, CelesTrak, AFAD, adsb.lol, Open-Meteo, TCMB, Resmî Gazete ve diğerleri) kendi altyapılarındaki açıklar.
- GitHub Pages'in veremediği yanıt başlıkları. `X-Frame-Options`/`frame-ancestors`, `X-Content-Type-Options` ve `Permissions-Policy` platform tarafından eklenemez; clickjacking bu projede **kabul edilen risk** olarak belgelenmiştir. Sitede durum değiştiren işlem olmadığı için etki sınırlıdır.
- Hizmet dışı bırakma (DoS), kaynak tüketimi ve otomatik tarama gürültüsü. Toplayıcı tarafında boyut, süre ve yeniden deneme sınırları vardır; yine de yoğun test için önce issue açın.
- Sosyal mühendislik, fiziksel erişim ve kullanıcı cihazındaki kötü amaçlı yazılım.

## Tasarım notları

- İstemci tarafında `script-src 'self'` CSP, `escapeHtml` ve `safeUrl` birlikte kullanılır. `style-src 'unsafe-inline'` yalnızca MapLibre'nin çalışma zamanı stilleri için gereklidir.
- Vendor dosyaları npm paketleriyle birebir aynıdır; SHA256/SHA384 değerleri `docs/vendor/versions.json`, SRI değerleri `docs/index.html` içinde tutulur. Aylık `guvenlik-denetimi` iş akışı hash, SRI, OSV ve npm kanal sürümünü denetler.
- Toplayıcı yalnızca HTTPS kullanır, özel/loopback/link-local adreslere yönlendirmeyi reddeder, yanıt ve açılmış sıkıştırma boyutunu sınırlar, TCMB XML'inde DTD/entity kabul etmez.
- Depoda secret tutulmaz. Actions izinleri iş bazında en aza indirilir ve Action'lar tam commit SHA'sına sabitlenir.
- Bilinen ve kabul edilen riskler README'nin "Güvenlik" ve "Sınırlar" bölümlerinde açıklanır.

## Yanıt

Bildirimler en iyi çabayla, gönüllü olarak incelenir. Ödül programı yoktur. Geçerli bir bildirim için düzeltme veya azaltma yayımlandıktan sonra, istenirse bildirim sahibi anılır.
