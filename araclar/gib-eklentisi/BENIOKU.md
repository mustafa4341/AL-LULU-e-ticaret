# Al Lulu Home · GİB Fatura Asistanı 0.8.0

## Brave veya Chrome’a kurulum

1. Yetkili bir Faturalar ekranından **GİB Fatura Asistanı’nı indir** bağlantısını kullanın veya sağlanan ZIP’i ayıklayın.
2. Brave’de `brave://extensions`, Chrome’da `chrome://extensions`, Edge’de `edge://extensions` sayfasını açın. **Geliştirici modu**nu açın.
3. Eski sürümü **Kaldır**ın. **Paketlenmemiş öğe yükle** ile `manifest.json` dosyasının bulunduğu `al-lulu-gib-eklentisi` klasörünü seçin. GİB ve Faturalar sekmelerini yenileyin.
4. Eski sürümü değiştirmeden önce bekleyen taslakları ve portal sonuçlarını tamamlayın. Yeni sürümde ortamı belirlenemeyen eski paketler Faturalar’dan yeniden sıraya alınır.

## Taslağı GİB’e aktarın

1. **Finans → Faturalar** bölümünde taslağı inceleyip onaylayın. Ardından **GİB’e Aktar** veya **Hepsini GİB’e aktar** deyin.
2. GİB’e kendi hesabınızla giriş yapın. Asistan kutusunda **Portalda taslak oluştur** veya **Hepsini sırayla oluştur** düğmesini kullanın.
3. GİB’de **Düzenlenen Belgeler** bölümünden taslağı kontrol edin ve SMS imzasını tamamlayın. Eklenti sıra dışı sonuç bildirdiğinde önce taslağı portalda inceleyin.

## İmzadan sonra (0.8.0)

1. **Kendiliğinden indirme:** Bu eklentiyle oluşturduğunuz bir taslağı portalda imzaladığınızda, GİB sekmesi açıkken en geç 45 saniye içinde (sekmeye döndüğünüzde hemen) eklenti bunu fark eder. Faturayı bilgisayarınıza indirir. Dosya adı `Ad_Soyad_Kanal_Tutar_SiparişNo_FaturaNo.zip` biçimindedir. Ayarı asistan kutusundaki **…kendiliğinden indir ve arşivle** kutusundan kapatabilirsiniz.
2. **Arşiv sırası:** İndirilen belgeler sıraya girer. Yönetici oturumu açık **Faturalar** sekmesi açıldığında sırayla arşive aktarılır. Sıra en fazla 15 belge tutar ve 24 saat bekler. Faturalar sekmesi kapalıyken düğmeyle indirdiğinizde eklenti Faturalar sekmesini bir kez açar.
3. **Toplu ve eski belgeler:** **İmzalananları kontrol et** seçtiğiniz bitiş gününe kadar yedi günü okur. **Yeni imzalananları indir ve arşivle (N)** listede henüz inmemiş bütün belgeleri sırayla indirir. Tek tek **İndir ve arşivle** de kullanılabilir. Daha önce inen belge ✓ ile gösterilir ve kendiliğinden yeniden inmez.
4. Chrome/Brave ilk kendiliğinden indirmede **birden çok dosya indirme** izni sorabilir. GİB sitesi için **İzin ver** deyin.

## Kanala otomatik gönderim

Eklentiyle oluşturulan, son 7 gün içinde düzenlenip imzalanan ve siparişle tutan fatura kendi satış kanalına gider. Bunun için iki ayar açık olmalı: Ayarlar → Otomasyon'daki **Doğrulanmış faturaları otomatik ilet** ve aynı yerdeki ilgili kanal kutusu (Trendyol / Hepsiburada / Web). Kanallar ilk kurulumda kapalıdır.

- GİB’in ZIP’i genelde fatura XML’i ile **HTML fatura görüntüsünü** içerir, PDF içermez. Panel bu görüntüyü arşivler. Trendyol’a ve Hepsiburada’ya bu görüntünün imzalı bağlantısını verir. ZIP’te PDF varsa PDF kullanılır.
- Eski, elle yüklenen ya da siparişle tutmayan belgeler kendiliğinden gönderilmez. Ayrıntıdaki **İlet** düğmesiyle gönderebilirsiniz.
- Acil durdurma için sunucu ayarı `FATURA_OTO_TRENDYOL=0`, `FATURA_OTO_HEPSIBURADA=0` ya da `FATURA_OTO_WEB=0` kullanılır. Bu ayar paneldeki seçimi ezer.
- Fatura bağlantısının imza anahtarı (`FATURA_BAGLANTI_ANAHTARI`) değiştirilirse daha önce verilen bağlantılar açılmaz. Trendyol bu bağlantıların 10 yıl açık kalmasını istiyor, bu yüzden anahtarı değiştirmeyin.

Elektronik imzanın geçerliliği GİB portalından kontrol edilir. Test portalı kendi kuyruğunu kullanır ve test sonuçları canlı Faturalar kaydına işlenmez. Portal oturum belirteci yalnız GİB kökenindeki istekte kullanılır. Faturalar tarafına yalnız belge baytları ve belge kimliği aktarılır.
