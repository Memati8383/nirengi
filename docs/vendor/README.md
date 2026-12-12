# vendor

Siteyi üçüncü taraf CDN'e bağımlı bırakmamak için kütüphaneler burada tutulur.
Dosyalar sürüm numarasıyla sabitlenmiştir; yükseltirken `index.html` içindeki
`?v=` sorgusunu ve `integrity` (SRI) değerini de güncelleyin.

| Dosya | Sürüm | Lisans | Kaynak |
| --- | --- | --- | --- |
| `maplibre-gl.js`, `maplibre-gl.css` | 5.24.1 | BSD-3-Clause (`LICENSE.maplibre.txt`) | https://github.com/maplibre/maplibre-gl-js |
| `satellite.min.js` | 5.0.0 | MIT (`LICENSE.satellite.txt`) | https://github.com/shashwatak/satellite-js |

Kurulum: ilgili sürümün npm paketinden `dist/` dosyaları indirilip buraya
kopyalanır. Lisans metinleri aynı klasörde tutulur.

## Bütünlük kaydı

`versions.json` her dosyanın SHA256 ve SHA384 (SRI) değerini, kaynak npm
paketindeki `dist` yolunu ve izlenen sürüm kanalını (`latest` veya
`latest-5`) taşır. `docs/index.html` aynı SHA384 değerlerini `integrity`
niteliğinde kullanır.

```bash
python scripts/check_vendor.py
```

Bu betik hash'leri, `index.html` SRI kayıtlarını ve `?v=` sürümlerini
karşılaştırır; OSV'den bilinen zafiyetleri, npm'den kanal sürümünü sorgular.
Aylık `guvenlik-denetimi` iş akışı aynı denetimi çalıştırır.

## Yükseltme

1. npm paketini indirip `dist/` dosyalarını bu klasöre kopyalayın.
2. `python scripts/check_vendor.py` çalıştırın; betiğin bildirdiği yeni
   SHA256/SHA384 değerlerini `versions.json` içine yazın.
3. `docs/index.html` içindeki `?v=` ve `integrity` değerlerini güncelleyin.
4. Haritayı, popup'ları, radarı ve uydu katmanını tarayıcıda doğrulayın.

MapLibre 6.x, 5.x'e göre kırıcı API değişiklikleri içerir (ESM-only dağıtım ve
bazı kaldırılan API'ler). Site bilinçli olarak `latest-5` kanalında kalır;
6.x'e geçiş ayrı bir değişiklik ve tarayıcı testi gerektirir.
