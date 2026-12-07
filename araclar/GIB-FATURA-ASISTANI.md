# GİB Fatura Asistanı 0.7.0

Yerel geliştirme dalı `codex/gib-fatura-asistani`, taban `377d20b`. Canlı mağaza, GİB hesabı ve pazaryeri yazma izinleri pilot aşamasında ayrıca sınanmalı.

| Alan | Sonuç |
| --- | --- |
| GİB taslak aktarımı | Eklenti mevcut tekil ve toplu akışı korur. Brave testi gerçek eklentiyi ayrı bir profilde, sentetik portal ve panel yanıtlarıyla çalıştırır. |
| İmzalı belge tespiti | Kullanıcı tetiklediğinde portalın mevcut liste isteği kullanılır. Yalnız açıkça Onaylandı durumundaki ve geçerli kimlikleri bulunan belgeler listelenir. Güncel gerçek portal oturumunda yanıt sözleşmesi görülmedi. |
| Orijinal alım | **İndir ve arşivle** GİB’in oturum içi indirme yolunu çağırır. Tarayıcıya özgün dosya indirilir ve XML/ZIP açık yönetici sekmesi üzerinden arşive aday olarak aktarılır. Gerçek GİB oturumundaki yanıt biçimi pilotta doğrulanmalı. |
| Eşleştirme | Kayıtlı ETTN veya açık sipariş/paket referansı ile bağlanır. Çelişkili, imzasız, mükerrer, yanlış alıcılı ve yanlış tutarlı belge reddedilir. İmza alanı ve kullanıcı portal teyidi kriptografik imza doğrulaması sağlamaz. |
| Arşiv | SHA-256 ile anahtarlanan özgün dosyalar, mevcut sunucuya özel Supabase finans deposunda tutulur. Tam yedek bu depoyu kapsar. Dosya adları işletme panelinde üretilir ve alıcı adı varsayılan olarak dışarıda kalır. |
| PDF | Aynı portal ZIP’inde bir imzalı XML ve aynı fatura kimliğiyle adlandırılmış PDF varsa ikisi birlikte saklanır. XML var, PDF yoksa panelden PDF eklenir. Yalnız HTML dönen portal çıktısından otomatik PDF üretimi bekliyor. |
| Trendyol | Mevcut resmî dosya yükleme yöntemi fatura no ve tarihini de gönderir. Paket sorgusunda v2 kullanılır. 201 kanal kabulü, 409 manuel inceleme, 429 Retry-After ile ertelenir. Link yöntemi etkinleştirilirse 10 yıllık erişim şartı vardır. |
| Hepsiburada | Tek doğrulanabilir pakete PUT hazırlanır. Birden fazla pakette işlem durur. Sonraki okumada ilgili kalemlerin hasInvoice değeri ile görünürlük kontrol edilir. Gerçek mağaza yazma yetkisi sınanmadı. |
| Web | Mevcut e-posta akışı kullanılır. SMTP kabulü alıcı teslimat kanıtı sayılmaz. Sipariş takip ekranına fatura ekleme ve teslimat bildirimi bekliyor. |
| Muhasebe | Mevcut dönem ZIP’i satış XML’lerini, kaynak ZIP’leri ve PDF/görselleri içerebilir. Excel’e ETTN, paket, ürün, arşiv ve iade bilgileri eklendi. Eksik dosyalar ayrı listelenir. |
| Otomatik iletim | Eklentiden alınan, işlem gününe ve güncel GİB taslağına bağlı XML/PDF çifti kendi satış kanalına iletim başlatabilir. Zamanlayıcının kanal anahtarları varsayılan olarak kapalıdır. Manuel arşiv ve geçmiş belgeler iletim başlatmaz. |

## Resmî kaynaklar

- GİB teknik kılavuzundaki entegratör servisleri ile interaktif portalın tarayıcı işlemleri ayrı yöntemlerdir. [GİB e-Arşiv Teknik Kılavuzu](https://ebelge.gib.gov.tr/dosyalar/kilavuzlar/e-Arsiv_Teknik_Kilavuzu_V.1.18.pdf). Portal indirme yolu için topluluk gözlemi kullanıldı. [İndirme çağrısı](https://gist.github.com/OrhanYigitDurmaz/e1e23f472bf96276d3c89b490b38e90b#download-service)
- Trendyol dosya yüklemede PDF/JPEG/PNG ve ayrı gönderi paketi kimliği kabul eder. Kalıcı link kullanılırsa Trendyol 10 yıl erişim ister. Paket sorgusunda dokümante edilen adres v2’dir. [Dosya yükleme](https://developers.trendyol.com/reference/uploadinvoicefile) · [Link gönderme](https://developers.trendyol.com/reference/sendinvoicelink) · [Paket sorgusu](https://developers.trendyol.com/v3.0/docs/2-get-shipment-packages)
- HB canlı OMS için `oms-external.hepsiburada.com`, SIT için `oms-external-sit.hepsiburada.com` kullanır. Basic Auth ile paket bazlı `invoiceLink` ve kalem bazlı `invoices` seçenekleri bulunur. Bu sürüm tek pakette paket bazlı link kullanır. [Fatura Linki Gönderme](https://developers.hepsiburada.com/tr/companies/hepsiburada?category=siparis-yonetimi&op=Put__packages_merchantid_merchantId_packagenumber_packageNumber_invoice&product=siparis-olusturma-entegrasyonu&version=v1.0&view=endpoint) · [Sipariş entegrasyonu notları](https://developers.hepsiburada.com/tr/companies/hepsiburada?category=baslangic&guide=siparis-entegrasyonu-onemli-bilgiler&product=siparis-olusturma-entegrasyonu&version=v1.0&view=guide)
- Chromium indirme ve içerik betiği API’leri farklı erişim sağlar. Mevcut eklenti yalnız `storage` iznini kullanır ve servis çalışanına ihtiyaç duymaz. [Chrome Downloads](https://developer.chrome.com/docs/extensions/reference/api/downloads) · [Manifest içerik betikleri](https://developer.chrome.com/docs/extensions/reference/manifest/content-scripts)
- Erişim yetkisi, saklama süresi, yedek ve imha planı işletme ve muhasebe tarafından onaylanmalı. [KVKK Veri Güvenliği Yükümlülükleri](https://www.kvkk.gov.tr/Icerik/2040/Veri-Guvenligine-Iliskin-Yukumlulukler)

## Yerel doğrulama

- `node tests/gib-fatura-asistani.mjs` arşiv ve kanal sözleşmelerini yalıtılmış verilerle sınar.
- `node tests/gib-tarayici.mjs` Brave’de eklentiyi geçici profilde yükler. `QA_GIB_EKRAN` verilirse sentetik portal görünümünü kaydeder.
- Geliştirme sırasında mevcut QA-04 koşusunda 31 paket geçti, üç paket başarısız oldu. Hakediş sınıflandırma hatası ve 567 Astro tip hatası taban dalında da görüldü. Performans eşikleri her iki dalda ayrı ölçümlerde aşıldı. PostgreSQL fatura ve uçtan uca sipariş zinciri paketleri geçti.

## Canlı pilot için gerekenler

Onaylı GİB oturumunda bir örnek belgeyle **İndir ve arşivle** işlemini ve dönen ZIP içeriğini karşılaştırın. Portalın aynı cevabında XML ve PDF yoksa resmi PDF alım yolunu veya XML’den mevzuata uygun görüntü kopyası üretimini ayrıca doğrulayın. Hepsiburada hesabının PUT yazma yetkisini ve Trendyol dosya kabulünü ayrı pilot paketlerde ölçün. Geçmiş eksik belge sayısı ilk merkezi arşiv mutabakatında çıkarılabilir.

Hepsiburada desteğine iletilebilecek metin

> Merhaba, mağazamızın mevcut entegrasyon kullanıcısına OMS Fatura Linki Gönderme yetkisi tanımlı mı? GİB e-Arşiv faturalarımız için `PUT /packages/merchantid/{merchantId}/packagenumber/{packageNumber}/invoice` çağrısını tek paket üzerinden yapmak istiyoruz. SIT ve canlı ortam için gerekli kullanıcı yetkileri ile varsa etkinleştirme adımlarını paylaşabilir misiniz?
