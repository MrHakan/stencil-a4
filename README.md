# Stencil Maker

Bir yazıyı gerçek ölçüsünde, kesilmeye hazır şablona çevirir ve sıradan bir A4 yazıcıyla basılacak sayfalara böler. Tarayıcıda çalışır; kurulum, derleme ve sunucu gerekmez. Yazın ve fontların bilgisayarından çıkmaz.

![Birleşik görünüm: parçalar kesim altlığında, gerçek ölçüleriyle](docs/birlesik.png)

## Ne yapar

- **Verimli yerleşim.** Uzun bir adı üç ayrı sayfaya yaymak yerine şeritlere böler ve alt alta tek sayfaya dizer. Yön, sütun ve satır seçeneklerini karşılaştırır; kâğıt kazandırmıyorsa tam sayfa basar.
- **Akıllı ek yerleri.** Parçaların birleşme çizgisini mümkün olduğunca harflerin arasından geçirir.
- **Köprüler.** O, A, B gibi harflerin kesilince düşecek ortasını bulur ve köprüyle tutturur. Böylece stencil olmayan bir font da kullanılabilir.
- **Gerçek ölçü.** Dış ölçüyü (60 × 12 cm) veya doğrudan harf boyunu (10 cm) verirsin. PDF tam A4'tür ve görüntüleyiciden ölçeklememesini ister.
- **Tek geometri.** Ekran, PDF, baskı ve SVG aynı harf çizgilerinden üretilir. SVG yalnızca çizgi içerir; plotter, lazer ve vinil kesiciler font aramadan açar.
- **Türkçe.** Fontta Ğ, Ş, İ gibi harfler yoksa fontun kendi harf ve işaretlerinden üretir ve bunu söyler.
- **Toner tasarrufu.** Harfler dolu, açık gri veya yalnız çizgi basılabilir.
- **Çevrimdışı.** Site bir kez açıldıktan sonra internetsiz çalışır; telefona uygulama gibi eklenebilir.

## Kullanım

`index.html` dosyasını tarayıcıda aç ya da yayınlanan siteyi kullan. Güncel bir Chrome, Edge, Firefox veya Safari (16.4+) gerekir.

1. Yazını gir, harfi ve ölçüyü seç.
2. **Sayfalar** görünümünde yazıcıdan ne çıkacağına bak. Bir sayfayı açıp yalnız onu yeniden yazdırabilirsin.
3. **PDF indir** ve %100 ölçekle (gerçek boyut) yazdır.

Doğrudan **Yazdır** dersen pencerede kenar boşluğunu *Yok*, ölçeği *%100* seç, üstbilgi ve altbilgiyi kapat.

### Kesme ve birleştirme

![Sayfa görünümü: üç şerit tek A4 üzerinde, kesim çizgileri ve hedefleriyle](docs/sayfalar.png)

1. Kâğıttaki **100 mm** çizgisini cetvelle ölç. Tutmuyorsa yazdırma ölçeği %100 değildir.
2. **Kırmızı düz çizgiden** kes. Verimli yerleşimde her parça çepeçevre kesilir; tam sayfada yalnız sol ve üstteki taralı şerit atılır.
3. Her parça soldakinin (ve üsttekinin) **üstüne** gelir. Kesik kenarı alttaki **mavi kesikli çizgiye** oturt; iki parçadaki hedefler üst üste gelmeli. Hangi parçanın nereye geleceği kenarında yazar.
4. Önce satırları soldan sağa, sonra satırları yukarıdan aşağıya bantla.
5. Harflerin içini kes. Köprülere dokunma.

Kesim çizgisi düz, hizalama çizgisi kesikli olduğundan siyah-beyaz yazıcıda da ayırt edilirler. Birleştirme planı, yer varsa sayfanın boş kısmına, yoksa kapak sayfasına basılır.

## Fontlar

Altı stencil font gömülüdür. Hepsi SIL Open Font License 1.1 ile lisanslıdır; metinler `assets/licenses/` içindedir.

| Font | Tarz | Kalın |
|---|---|---|
| Black Ops One | Askeri, USAAF Stencil'e en yakın | – |
| Big Shoulders Stencil | Dar, uzun metinlere uygun | ✓ |
| Saira Stencil One | Geniş ve modern | – |
| Stick No Bills | Sokak ve afiş | ✓ |
| Emblema One | Eğik, dekoratif | – |
| Stardos Stencil | Klasik, tırnaklı | ✓ |

Kendi fontunu **Font dosyası ekle** ile veya dosyayı pencereye bırakarak kullan: TTF, OTF ve WOFF okunur, WOFF2 okunmaz. Chrome ve Edge'de **Bilgisayardakilerden seç** kurulu fontları listeler. Eklenen font yalnız o tarayıcıda saklanır.

USAAF Stencil yalnız kişisel kullanıma izin verdiği için gömülü değildir. [DaFont'tan](https://www.dafont.com/usaaf-stencil.font) indirip dosyasını ekleyebilirsin.

## Geliştirme

```
npm install
npm test                          # geometri, font okuma, yerleşim, PDF/SVG
npx playwright install chromium   # yalnız ilk seferde
npm run test:e2e                  # tarayıcı testleri
```

Sistemdeki Chromium için: `CHROMIUM_PATH=/usr/bin/chromium npm run test:e2e`

| Dosya | Görevi |
|---|---|
| `js/path.js` | Bézier çizgileri: okuma, sınır, bölme, dikdörtgen çıkarma |
| `js/plate.js` | Düşecek parçaları bulma, köprü ekleme |
| `js/face.js`, `js/fontfile.js` | Gömülü fontlar; TTF, OTF, WOFF okuyucu |
| `js/layout.js` | Ayarlar, yazıyı sığdırma, parçalara bölme ve kâğıda dizme |
| `js/sheets.js` | Sayfada ne çizileceği: harfler, çizgiler, hedefler, plan |
| `js/output.js` | Aynı çizimi SVG veya PDF olarak yazma |
| `js/mat.js`, `js/app.js`, `js/store.js` | Kesim altlığı, denetimler, tarayıcıda saklama |

`js/output.js` ve öncesi DOM kullanmaz, Node'da test edilir. Dosyalar modül değil klasik betiktir, çünkü `file://` altında modüller yüklenmez.

`fonts/*.js` ve `css/type.css`, `tools/build-fonts.py` ile; test fontları `tools/build-fixtures.py` ile üretilir:

```
pip install fonttools brotli skia-pathops uharfbuzz
python3 tools/build-fonts.py
```

### Yayın

`main` dalına her push, testler geçerse GitHub Pages'e yayınlanır. İlk kurulumda **Settings → Pages → Source: GitHub Actions** seçilmelidir.
