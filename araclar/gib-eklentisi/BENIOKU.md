# Al Lulu Home · GİB Fatura Aktarımı (tarayıcı eklentisi)

Panelde onayladığınız fatura taslağını, **sizin açtığınız** GİB e-Arşiv Portalı oturumunda **taslak** olarak oluşturur.
Böylece portalda alıcıyı, adresi, ürünleri, KDV'yi ve notu tek tek yazmanız gerekmez.

## Ne yapar, ne yapmaz

| Yapar | Yapmaz |
|---|---|
| Panelde onaylı taslağı alır, GİB portalını açar | GİB kullanıcı adınızı, şifrenizi, SMS kodunuzu görmez, saklamaz, siteye göndermez |
| Siz portala girdikten sonra, **siz tıklayınca** portalda taslak oluşturur | Faturayı imzalamaz (SMS onayı portalda sizde kalır) |
| Aynı sipariş için portalda belge varsa **yenisini oluşturmaz** | CAPTCHA, SMS ya da başka güvenlik adımını atlatmaz |
| Oluşan taslağın ETTN ve belge numarasını panele geri getirir | Kendiliğinden (siz tıklamadan) hiçbir istek yapmaz |
| Aktarmadan hemen önce panele "onay hâlâ geçerli mi, başka sekme/cihazdan gönderildi mi" diye sorar | Yalnız `alluluhome.com` panelinden paket alır (başka sayfadan almaz) |
| 2 saatten eski paketi aktarmaz (onay arada değişmiş olabilir) | Tarayıcıda yalnız "depolama" iznini kullanır (çerez, geçmiş, şifre izni yok) |
| Sonuç belirsizse "portalda kontrol edin" der, tekrar denemez | Resmî fatura kesmez |

**Önemli:** Eklenti GİB portalının kendi ekranının kullandığı iç istekleri kullanır. Bunlar GİB'in yayımladığı resmî bir API değildir. Portal değişirse eklenti hata verir ya da sonucu "belirsiz" sayar. Bu durumda paneldeki **"Elle kopyalayın"** bölümü her zaman çalışır.

## Kurulum (Brave, Chrome veya Edge)

1. Bu klasörü (`araclar/gib-eklentisi`) bilgisayarınızda bir yere kopyalayın.
2. Tarayıcıda eklentiler sayfasını açın:
   - Brave: `brave://extensions`
   - Chrome: `chrome://extensions`
   - Edge: `edge://extensions`
3. Sağ üstten **Geliştirici modu**nu açın.
4. **Paketlenmemiş öğe yükle** (Edge'de "Paketlenmemiş uzantı yükle") düğmesine basın ve bu klasörü seçin.
5. Panelde **Finans → Faturalar** sayfasını yenileyin. Onaylı bir taslakta "eklenti kurulu değil" uyarısı kaybolmalı.

## Kullanım

1. Panelde taslağı inceleyip **Taslağı Onayla**'ya basın.
2. **GİB'e Aktar**'a basın. GİB portalı yeni sekmede açılır.
3. Portala kendi kullanıcı adınız ve şifrenizle girin.
4. Sağ altta çıkan **Al Lulu Home** kutusunda **Portalda taslak oluştur**'a basın.
5. Portalda **Düzenlenen Belgeler**'den taslağı kontrol edin ve **imzalayın** (SMS).
6. Panele dönün. Üstte çıkan **Sonucu panele işle** düğmesine basın.
7. Fatura numarası kutuya hazır gelir. PDF'i ekleyip kaydedin. Trendyol / Hepsiburada / müşteri iletimi kendiliğinden başlar.

## Toplu aktarım (0.5.0)

1. Panelde **Finans → Faturalar** sayfasının üstündeki **Toplu GİB aktarımı** kutusunda **Hepsini GİB'e aktar**'a basın.
2. GİB sekmeniz açık ve girişliyse yeni sekme açılmaz (yeniden giriş istemez). Açık değilse portal bir kez açılır, bir kez giriş yaparsınız.
3. GİB sekmesinde sağ alttaki kutuda **Hepsini sırayla oluştur**'a basın. Taslaklar tek tek oluşturulur ve her biri portaldan geri okunup panelle karşılaştırılır. Bir taslakta fark çıkarsa (ör. KDV) aktarım **durur**, kalanlar bekler.
4. Panele dönüp **Tüm sonuçları panele işle**'ye basın, sonra portalda imzalayın.

## Sürüm

0.5.1 (07.12.2026): oluşturma sonrası geri okumada fark görülürse 3 sn arayla iki kez yeniden okunur (061 yanlış alarmı).
0.5.0 (07.12.2026): toplu aktarım; giriş yapılmış GİB sekmesi açıkken panel yeni sekme açmaz; bireysel alıcılarda (11111111111) mükerrer araması ad-soyadla daraltılır.
0.2.0 (04.12.2026): panelde sunucu tarafı aktarım kilidi, paket ömrü, yalnız gerçek panel adresi.
Yerel test kopyasında (127.0.0.1) eklenti çalışmaz; bu bilerek böyle (sahte sayfadan veri alınmasın).

## İlk deneme için öneri

Gerçek portalda denemeden önce paneldeki **"GİB test portalında dene"** düğmesini kullanın. GİB'in test portalı (earsivportaltest.efatura.gov.tr) kendi sayfasında deneme kullanıcısı verir. Test portalındaki sonuç panele işlenmez.

Gerçek portalda da oluşan **taslak**, imzalanmadıkça fatura değildir. Portalda "Düzenlenen Belgeler"den silinebilir.
