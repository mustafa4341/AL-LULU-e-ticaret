# GİB Fatura Asistanı 0.8.0 ve kargo etiketi

Yerel geliştirme dalı `claude/fatura-etiket` (`codex/gib-fatura-asistani` + STAB-01 Paket 3-4 birleşik). Canlı mağaza, GİB hesabı ve pazaryeri yazma izinleri pilot aşamasında ayrıca sınanmalı.

| Alan | Sonuç |
| --- | --- |
| GİB taslak aktarımı | Eklenti mevcut tekil ve toplu akışı korur. Brave testi gerçek eklentiyi ayrı bir profilde, sentetik portal ve panel yanıtlarıyla çalıştırır. |
| İmzalı belge tespiti | 0.8.0: Eklentiyle oluşturulan taslaklar hatırlanır (10 gün). GİB sekmesi görünürken 45 sn’de bir, sekmeye dönülünce hemen, yalnız bekleyen taslak varsa portal listesi okunur. Onaylandı durumuna geçen belge kendiliğinden iner. Güncel gerçek portal oturumunda yanıt sözleşmesi görülmedi. |
| Orijinal alım | Belge GİB’in oturum içi indirme yoluyla `Ad_Soyad_Kanal_Tutar_Sipariş_FaturaNo.zip` adıyla iner. Arşiv sırası 15 belge / 24 saat tutar. Faturalar sekmesi açılınca sırayla yüklenir; ağ hatasında sıra korunur. Toplu “Yeni imzalananları indir” var. Gerçek GİB yanıt biçimi pilotta doğrulanmalı. |
| Eşleştirme | Kayıtlı ETTN veya açık sipariş/paket referansı ile bağlanır. Çelişkili, imzasız, mükerrer, yanlış alıcılı ve yanlış tutarlı belge reddedilir. İmza alanı ve kullanıcı portal teyidi kriptografik imza doğrulaması sağlamaz. |
| Arşiv | SHA-256 ile anahtarlanan özgün dosyalar, mevcut sunucuya özel Supabase finans deposunda tutulur. Tam yedek bu depoyu kapsar. Dosya adları işletme panelinde üretilir ve alıcı adı varsayılan olarak dışarıda kalır. |
| PDF / görüntü | ZIP’te PDF varsa PDF saklanır. PDF yoksa ZIP’teki tek HTML fatura görüntüsü (numara veya ETTN içeriyorsa) SHA-256 ile arşivlenir. İmzalı `/fatura/{id}` bağlantısı onu CSP sandbox içinde sunar (site çerezine ve ağa erişemez). Panel ve muhasebe ZIP’i de görüntüyü içerir. |
| Trendyol | PDF/JPEG/PNG varsa dosya yükleme (fatura no + tarih). Yalnız GİB görüntüsü varsa `seller-invoice-links` ile imzalı bağlantı. 201 kabul, 409 inceleme, 429 Retry-After. Bağlantı anahtarı değişirse eski linkler açılmaz (Trendyol 10 yıl erişim ister). |
| Hepsiburada | Tek doğrulanabilir pakete PUT hazırlanır. Birden fazla pakette işlem durur. Sonraki okumada ilgili kalemlerin hasInvoice değeri ile görünürlük kontrol edilir. Gerçek mağaza yazma yetkisi sınanmadı. |
| Web | Mevcut e-posta akışı kullanılır. SMTP kabulü alıcı teslimat kanıtı sayılmaz. Sipariş takip ekranına fatura ekleme ve teslimat bildirimi bekliyor. |
| Muhasebe | Mevcut dönem ZIP’i satış XML’lerini, kaynak ZIP’leri ve PDF/görselleri içerebilir. Excel’e ETTN, paket, ürün, arşiv ve iade bilgileri eklendi. Eksik dosyalar ayrı listelenir. |
| Otomatik iletim | Eklentiden gelen, son 7 günde düzenlenmiş, güncel GİB taslağına bağlı ve PDF ya da GİB görüntüsü olan belge kendi kanalına gider. Ana anahtar `otomatikFaturaIlet` + panelde kanal kanal (`faturaIletKanallari`) açılır; hepsi varsayılan kapalı. `FATURA_OTO_<KANAL>=0` acil durdurma, `=1` eski kurulum uyumu. Manuel arşiv ve geçmiş belgeler iletim başlatmaz. |

| Kargo etiketi | Tek servis (`lib/kargoEtiket.ts`): Faturalar (tekil + seçilenler), Hazırlık (toplu, faturası kesilmiş ve basılmamışlar önceden işaretli) ve sipariş etiket sayfası aynı kuralları kullanır. Etiket basılmaması hiçbir fatura işlemini engellemez. |

## Kargo etiketi (07.12.2026)

- Veri: Trendyol `getShipmentPackages` (adres, `cargoTrackingNumber`, `cargoProviderName`), Hepsiburada sipariş detayı (paket, paket barkodu, kargo firması). Adres sitede saklanmaz, her basımda okunur.
- Orijinal etiket: Trendyol ortak etiketi yalnız TEX ve Aras “Trendyol öder” gönderilerinde, yalnız ZPL ([createCommonLabel](https://developers.trendyol.com/docs/ortak-etiket-barkod-talebi-createcommonlabel), [getCommonLabel](https://developers.trendyol.com/docs/ortak-etiket-olu%C5%9Fan-barkodun-al%C4%B1nmas%C4%B1-getcommonlabel)). Hepsiburada ortak barkodu Aras ve hepsiJET’te PDF. DHL eCommerce ve diğer firmalarda API etiket vermez: 100×100 mm etiket kanalın verdiği gerçek barkodla üretilir.
- Çıktı: vektörel PDF, 100×100 (ve 100×150) mm gerçek sayfa. Code 128 modülü 203 dpi yazıcı noktasının katı (≥0,25 mm), sessiz bölge ≥10 modül, çubuk 22 mm. `tests/kargo-etiket.mjs` barkodu 203 ve 300 dpi rasterde, ±1 nokta baskı sapmasıyla bağımsız bir çözücüyle okur.
- Engeller: iptal/iade/bölünmüş sipariş, iptal edilmiş canlı paket, kayıtlı paketin HB’de artık olmaması, paketlenmemiş kalem, iki siparişte aynı barkod, deneme kaydı, bağlantısız sunucu. Web’de takip numarası yoksa barkod basılmaz.
- Basım izi `finans.kargoEtiketleri` (sayaç, son basım, barkodlar). Tekrar basım serbest. Muhasebeci erişemez.

## Resmî kaynaklar

- GİB teknik kılavuzundaki entegratör servisleri ile interaktif portalın tarayıcı işlemleri ayrı yöntemlerdir. [GİB e-Arşiv Teknik Kılavuzu](https://ebelge.gib.gov.tr/dosyalar/kilavuzlar/e-Arsiv_Teknik_Kilavuzu_V.1.18.pdf). Portal indirme yolu için topluluk gözlemi kullanıldı. [İndirme çağrısı](https://gist.github.com/OrhanYigitDurmaz/e1e23f472bf96276d3c89b490b38e90b#download-service)
- Trendyol dosya yüklemede PDF/JPEG/PNG ve ayrı gönderi paketi kimliği kabul eder. Kalıcı link kullanılırsa Trendyol 10 yıl erişim ister. Paket sorgusunda dokümante edilen adres v2’dir. [Dosya yükleme](https://developers.trendyol.com/reference/uploadinvoicefile) · [Link gönderme](https://developers.trendyol.com/reference/sendinvoicelink) · [Paket sorgusu](https://developers.trendyol.com/v3.0/docs/2-get-shipment-packages)
- HB canlı OMS için `oms-external.hepsiburada.com`, SIT için `oms-external-sit.hepsiburada.com` kullanır. Basic Auth ile paket bazlı `invoiceLink` ve kalem bazlı `invoices` seçenekleri bulunur. Bu sürüm tek pakette paket bazlı link kullanır. [Fatura Linki Gönderme](https://developers.hepsiburada.com/tr/companies/hepsiburada?category=siparis-yonetimi&op=Put__packages_merchantid_merchantId_packagenumber_packageNumber_invoice&product=siparis-olusturma-entegrasyonu&version=v1.0&view=endpoint) · [Sipariş entegrasyonu notları](https://developers.hepsiburada.com/tr/companies/hepsiburada?category=baslangic&guide=siparis-entegrasyonu-onemli-bilgiler&product=siparis-olusturma-entegrasyonu&version=v1.0&view=guide)
- Chromium indirme ve içerik betiği API’leri farklı erişim sağlar. Mevcut eklenti yalnız `storage` iznini kullanır ve servis çalışanına ihtiyaç duymaz. [Chrome Downloads](https://developer.chrome.com/docs/extensions/reference/api/downloads) · [Manifest içerik betikleri](https://developer.chrome.com/docs/extensions/reference/manifest/content-scripts)
- Erişim yetkisi, saklama süresi, yedek ve imha planı işletme ve muhasebe tarafından onaylanmalı. [KVKK Veri Güvenliği Yükümlülükleri](https://www.kvkk.gov.tr/Icerik/2040/Veri-Guvenligine-Iliskin-Yukumlulukler)

## Yerel doğrulama

- `node tests/gib-fatura-asistani.mjs` arşiv ve kanal sözleşmelerini yalıtılmış verilerle sınar.
- `node tests/gib-tarayici.mjs` Brave’de eklentiyi geçici profilde yükler. `QA_GIB_EKRAN` verilirse sentetik portal görünümünü kaydeder.
- 08.12 son durum: geniş QA koşusu 451 testten 447'sini geçti; kalan dördü kapatıldı:
  - `qa01-kabul` P0-06: test verisindeki komisyon faturası siparişli ve belge numarasızdı; STAB-01 Paket 2'deki belge doğrulaması bunu bilerek "inceleme bekler" sayıyor. Test gerçek biçime (siparişsiz, GİB serili) çekildi, doğrulanmayan durumlar için ayrı test eklendi (33/33).
  - `qa03-kabul`: Hepsiburada etiket bilgisi ortak etiket servisine (`kargoEtiket.ts`) taşındığı için yapı denetimi güncellendi (18/18).
  - `qa04-hiz-10bin`: yalnız paralel yük altında aşıldı; tek başına `siparisMerkeziOlustur` 1.123 ms (sınır 4.000 ms), 6/6.
  - `qa04-guvenlik`: derleme çıktısı yoktu (NOT-RUN). `--derle` ile 10/10; istemci paketinde sır/sunucu anahtarı yok.
- PostgreSQL fatura ve uçtan uca sipariş zinciri paketleri geçti; `kargo-etiket` 12/12 (barkod 203/300 dpi okunabilirlik dahil).

## Canlı pilot için gerekenler

Sıra önerisi (her adım kullanıcı onayıyla):
1. Yeni sürümü canlıya almadan önce bu dal `main`e birleştirilmeli ve Vercel’e yayınlanmalı (şema eklemeleri geriye uyumlu: `kargoEtiketleri`, `belge.portalHtmlSha256`, `otomasyon.faturaIletKanallari` varsayılanlı).
2. Eklenti 0.8.0 kurulmalı. Bir gerçek siparişte taslak → SMS imza → kendiliğinden indirme yapılmalı ve inen ZIP’in içi (XML + HTML mi, PDF var mı) kontrol edilmeli.
3. Ayarlar → Otomasyon’da önce yalnız bir kanal açılmalı. Trendyol’da bir pilot pakette faturanın müşteri siparişinde göründüğü, HB’de `hasInvoice` ve müşteri görünümü kontrol edilmeli. Ardından diğer kanal açılmalı.
4. Her kargo firmasında (DHL eCommerce, TEX, Aras, hepsiJET) ilk paketin 10×10 PDF etiketi şubede okutulup kabul edildiği görülmeli. Termal yazıcıda ölçek %100 ile basıldığı cetvelle ölçülmeli.


Onaylı GİB oturumunda bir örnek belgeyle **İndir ve arşivle** işlemini ve dönen ZIP içeriğini karşılaştırın. Portalın aynı cevabında XML ve PDF yoksa resmi PDF alım yolunu veya XML’den mevzuata uygun görüntü kopyası üretimini ayrıca doğrulayın. Hepsiburada hesabının PUT yazma yetkisini ve Trendyol dosya kabulünü ayrı pilot paketlerde ölçün. Geçmiş eksik belge sayısı ilk merkezi arşiv mutabakatında çıkarılabilir.

Hepsiburada desteğine iletilebilecek metin

> Merhaba, mağazamızın mevcut entegrasyon kullanıcısına OMS Fatura Linki Gönderme yetkisi tanımlı mı? GİB e-Arşiv faturalarımız için `PUT /packages/merchantid/{merchantId}/packagenumber/{packageNumber}/invoice` çağrısını tek paket üzerinden yapmak istiyoruz. SIT ve canlı ortam için gerekli kullanıcı yetkileri ile varsa etkinleştirme adımlarını paylaşabilir misiniz?
