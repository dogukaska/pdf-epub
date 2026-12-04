# PDF → EPUB (Türkçe karakterlere duyarlı)

Taranmış ya da dijital PDF kitapları, Türkçe karakterleri (ı, İ, ş, ğ, ç, ö, ü, â) bozmadan e-okuyucularda (Onyx Boox, Kobo, Kindle, PocketBook…) rahat okunacak EPUB dosyalarına çeviren web uygulaması.

**Her şey tarayıcıda çalışır.** PDF dosyası hiçbir sunucuya yüklenmez.

[PDF → EPUB aracını aç](https://dogukaska.github.io/pdf-epub/)

## Nasıl çalışır?

**Sayfa düzeni** menüsündeki **PDF görünümünü koru** seçeneği, PDF sayfalarını sıraları ve boyut oranlarıyla sabit düzenli EPUB 3’e aktarır. Uygun metin sayfalarındaki yazı şekilleri çözünürlükten bağımsız SVG olarak aktarılır. Tam sayfayı kaplayan uygun JPEG taramaları özgün sıkıştırmalarıyla aktarılır. Saf siyah-beyaz taramalar özgün çözünürlükte 1 bit PNG olarak saklanır. Diğer sayfalarda kayıpsız PNG kullanılır ve özdeş görseller EPUB içinde paylaşılır. Çıktı boyutu PDF’nin içeriğine göre değişir. Yazı boyutu ayarlama ve metin seçimi için **Okumaya uygun** seçeneğini kullanabilirsin.

**PDF görünümü · BOOX Picco** seçeneği, sayfaları 480 × 800 ekrana oranlarını koruyarak sığdırır. Siyah-beyaz metni koyulaştırır, kapakları daha belirgin gri tonlara dönüştürür. Renkli iç sayfaların renkleri korunur. Dönüşümü başlatmadan önce hazırlanacak Picco sayfalarını önizleyebilirsin.

**Cihazda önizle** ile kaynak PDF’yi veya Picco için hazırlanacak sayfayı dönüşümden önce, hazırlanan EPUB’u dönüşüm sonrasında seçilen okuyucunun ekran ölçülerinde inceleyebilirsin. BOOX Picco, Kobo Clara BW, Kindle Paperwhite (2024), Kobo Libra Colour, PocketBook InkPad 4 ve BOOX Go 10.3 ekranları arasından seçim yapabilirsin. Okumaya uygun EPUB’da metin seçilen ölçülere göre akarken sabit düzende sayfanın oranları korunur. Yazı tipi, boşluklar ve görünüm cihazın okuma ayarlarına göre değişebilir.

### Okumaya uygun

1. **Sayfa başına metin seçimi.** Okunabilir PDF metni korunur. Taranmış veya bozuk metin katmanlı sayfalar Türkçe OCR ile okunur. Doğrudan açılan çok sayfalı PDF’lerin ilk sayfası otomatik kapak görseli olarak eklenir ve metni de işlenir. Belge Tarayıcı’nın Kitap sekmesinde seçilen ön ve arka kapaklar EPUB’a renkli görsel olarak aktarılır.
2. **OCR denetimi.** PDF metni, sayfanın OCR okuması ve Türkçe sözlük karşılaştırılır. Sağlam metindeki bozuk karakterler için ilgili satırlar yeniden okunur. Önerilen mod, eksik görünen taramaları farklı bir sayfa düzeniyle ve şüpheli satırları daha yüksek çözünürlükte yeniden okur. Kapak çizimlerinden çıkan düşük güvenli OCR okumaları elenir.
3. **Sayfa düzeni.** Çift sütunlar okuma sırasına alınır. Satıra sığmadığı için bölünen kelimeler ve devam eden cümleler birleştirilir. Paragraf, başlık, diyalog ve dipnot ayrımı korunur.
4. **Kontrol ekranı.** Şüpheli kelimeler işaretlenir ve kaynak PDF sayfası açılabilir. EPUB’u indirirken bu kelimeleri düzeltebilir veya olduğu gibi bırakabilirsin. Bir sayfanın metni bütünüyle okunamadıysa eksik EPUB’u indirmeden önce onay istenir. Tüm sayfaları aktarmak için **PDF görünümünü koru** seçeneğini kullanabilirsin.
5. **EPUB 3.** İçindekiler, tıklanabilir dipnotlar, Türkçe dil bilgisi ve yeniden akışa uygun metin üretilir.

## Lisanslar

Uygulama kodu MIT lisanslıdır. Kullanılan kütüphaneler: [PDF.js](https://github.com/mozilla/pdf.js) (Apache 2.0), [tesseract.js](https://github.com/naptha/tesseract.js) (Apache 2.0), [Tesseract tessdata](https://github.com/tesseract-ocr/tessdata) (Apache 2.0), [JSZip](https://github.com/Stuk/jszip) (MIT), [PDF-lib](https://github.com/Hopding/pdf-lib) (MIT). Türkçe sözlük, [FrequencyWords](https://github.com/hermitdave/FrequencyWords) (Hermit Dave, CC BY-SA 4.0, OpenSubtitles verisi) listesinden türetilmiştir. Lisans metinleri `vendor/` klasöründedir.

Türkçe PDF’den EPUB’a dönüştürücünün geliştirilmesine Claude, dönüştürme ve renkli kapak aktarımının geliştirme ve test çalışmalarına OpenAI Codex katkıda bulundu.

Türkçe metnin, paragrafların ve e-okuyucu satır akışının iyileştirilmesi ve doğrulaması OpenAI Codex desteğiyle yapıldı.

Kapak OCR’ının denetlenmesine, bozuk kaynak gliflerinin yerinde onarılmasına ve kaynak PDF ile regresyon testlerine OpenAI Codex katkıda bulundu.

EPUB indirme akışı OpenAI Codex desteğiyle düzeltildi ve Chromium ile mobil WebKit’te doğrulandı.
