# Nirengi

Türkiye açık veri panosu. Deprem, uçak, uydu, hava, trafik, ekonomi — tek haritada.

**https://memati8383.github.io/nirengi/**

Nirengi, Türkiye odaklı açık veri kaynaklarını tek bir tam ekran haritada toplar. Sunucusu, veritabanı,
üyelik sistemi ve zorunlu API anahtarı yoktur. Site GitHub Pages üzerinde saf statik dosyalardan çalışır,
veri toplama işi GitHub Actions içinde ücretsiz dakikalarla döner. Aylık maliyet: 0 TL.

## Durum

| Faz | Kapsam | Durum |
| --- | --- | --- |
| 0 | İskelet: harita, katman paneli, manifest, Actions hattı, Pages | tamam |
| 1 | P0: deprem, uçak, uydu, hava, hava kalitesi | tamam |
| 2 | P1: İBB trafik, İstanbul raylı sistem, İzmir ulaşım, TCMB, Resmî Gazete | tamam |
| 3 | Cila: mobil, tema, arama, popup, SOURCES.md, sınırlar | tamam |
| 4 | P2 ve ek anahtarsız kaynaklar: EMSC, EONET, RainViewer, deniz/sel modeli, OSM hastaneleri | tamam |

## Mimari

İki tür katman vardır:

- **Canlı katmanlar** doğrudan tarayıcıdan çekilir (CORS açıksa): yağış radarı (RainViewer kareleri),
  uydu yörüngeleri (CelesTrak TLE + tarayıcıda satellite.js). Uçak katmanı için CORS kapalıysa
  uygulama Actions arşivine düşer ve bunu arayüzde açıkça "arşiv" olarak etiketler.
- **Arşiv katmanları** GitHub Actions tarafından toplanır, `docs/data/*.json` olarak repoya yazılır,
  statik site bu dosyaları okur: deprem (AFAD + EMSC), doğa olayları (NASA EONET), hava, hava kalitesi,
  deniz durumu, nehir debisi, trafik, toplu taşıma, hastaneler, ekonomi, resmî yayın.

```
collect.yml (cron */15) -> collector/ (Python, sıfır bağımlılık) -> docs/data/*.json -> Pages -> tarayıcı
```

## Arayüz

- Katman paneli dört gruba ayrılır (deprem ve afet, hava ve deniz, ulaşım ve gökyüzü, şehir ve acil).
  Grup başlıkları kaydırma sırasında sabit kalır; her başlıkta "açık / toplam" sayacı vardır.
- Radar açıldığında rengin anlamını söyleyen bir ölçek ve son karenin saati görünür.
- Tema koyu/açık olarak değişir ve `localStorage` ile hatırlanır; harita stili de temayla birlikte değişir.
- Tipografi ve boşluklar `style.css` başındaki `--fs-*` ve `--space-*` değişkenlerinden gelir. Yeni ölçü
  uydurmak yerine bu ölçekten seçilir.
- Klavye: katman listesi onay kutularıyla gezilir; liste yenilense de odak aynı satırda kalır. Sekmeler
  ok tuşlarıyla dolaşılır, sağlık penceresi odağı içeride tutar ve `Esc` ile kapanır.
- Hareket tercihi `prefers-reduced-motion` ile kısıtlanır; tüm metinler klavye odağında belirgin halka alır.

## Kurulum (yerel)

```bash
python -m collector.main        # docs/data/*.json dosyalarını üretir
python -m http.server 8000 -d docs
# http://localhost:8000
```

Build adımı yok. Harita kütüphanesi ve yörünge hesabı `docs/vendor/` altında sabit sürümle tutulur; site üçüncü taraf CDN'e bağımlı değildir. Sürümler ve lisanslar `docs/vendor/README.md` içinde listelenir.

## Kaynaklar ve lisanslar

Tam liste, URL'ler, lisanslar, atıf metinleri ve yedek kaynaklar: [SOURCES.md](SOURCES.md).

## Sınırlar

Nirengi bir kişi arama, plaka sorgulama veya hedef takip aracı değildir. Bilerek dışarıda tutulanlar:

- Kişi, plaka, özel jet sahibi veya gemi sahibi eşleştirmesi/takibi (KVKK).
- Telsiz/polis telsizi canlı dinletme. Sadece istasyon dizini bağlantısı verilebilir.
- CCTV kamera yayını veya yeniden yayını.
- Yasaklı askerî bölge koordinatı/görüntüsü; OSM'de `military=*` nesneleri filtrelenir.
- Kazıma ile toplu veri çekme; yalnızca SOURCES.md'de listelenen uç noktalar, tanımlayıcı User-Agent,
  günde en fazla bir kez nazik istekler.
- Kişisel veri içeren alanların yayını. Uçak/gemi katmanları anonim hareket düzeyinde kalır.

## Notlar

- GitHub cron gecikir; `*/15` yazan iş pratikte 15-40 dakikada bir çalışır. Arayüz "son güncelleme"
  yaşını gösterir ve eşiği aşınca "eski veri" etiketi basar.
- API anahtarı gerektiren katmanlar (FIRMS, AIS) varsayılan olarak kapalıdır; anahtar yoksa katman
  listede görünmez, uygulama bozulmaz. Anahtarlar yalnızca GitHub Actions secret olarak kullanılır.
- İBB uç noktaları (trafik indeksi, raylı sistem) GitHub Actions IP'lerinden zaman zaman yanıt
  vermeyebiliyor. Bu durumda son iyi veri korunur, sağlık paneli "son hata" gösterir; site çalışmaya
  devam eder. Yerel çalıştırma veya sonraki cron denemesi veriyi tazeler.

## Lisans

MIT — Copyright (c) 2026 Memati8383. Veri kaynaklarının lisansları ayrıdır, SOURCES.md'ye bakın.
