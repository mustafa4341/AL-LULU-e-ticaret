# Al Lulu Home · GİB Fatura Asistanı 0.9.0

## Brave veya Chrome’a kurulum

1. Yetkili bir Faturalar ekranından **GİB Fatura Asistanı’nı indir** bağlantısını kullanın veya sağlanan ZIP’i ayıklayın.
2. Brave’de `brave://extensions`, Chrome’da `chrome://extensions`, Edge’de `edge://extensions` sayfasını açın. **Geliştirici modu**nu açın.
3. Eski sürümü **Kaldır**ın. **Paketlenmemiş öğe yükle** ile `manifest.json` dosyasının bulunduğu `al-lulu-gib-eklentisi` klasörünü seçin. GİB ve Faturalar sekmelerini yenileyin.
4. Eski sürümü değiştirmeden önce bekleyen taslakları ve portal sonuçlarını tamamlayın. Yeni sürümde ortamı belirlenemeyen eski paketler Faturalar’dan yeniden sıraya alınır.

## Taslağı GİB’e aktarın

1. **Finans → Faturalar** bölümünde taslağı inceleyip onaylayın. Ardından **GİB’e Aktar** veya **Hepsini GİB’e aktar** deyin.
2. GİB’e kendi hesabınızla giriş yapın. Asistan kutusunda **Portalda taslak oluştur** veya **Hepsini sırayla oluştur** düğmesini kullanın.
3. GİB’de **Düzenlenen Belgeler** bölümünden taslağı kontrol edin ve SMS imzasını tamamlayın. Eklenti sıra dışı sonuç bildirdiğinde önce taslağı portalda inceleyin.

## İmzadan sonra ve tarih aralığıyla indirme

1. **Kendiliğinden indirme:** Bu eklentiyle oluşturduğunuz bir taslağı portalda imzaladığınızda, GİB sekmesi açıkken en geç 45 saniye içinde (sekmeye döndüğünüzde hemen) eklenti bunu fark eder ve faturayı bilgisayarınıza indirir. Dosya adı `Ad_Soyad_Kanal_Tutar_TL.zip` (içindeki dosyalar `.xml` ve `.html`/`.pdf`) biçimindedir. Ayarı **Panel taslağı imzalanınca otomatik indir ve arşivle** kutusundan kapatabilirsiniz.
2. **Tarih aralığı ve toplu ZIP:** **Başlangıç** ve **Bitiş** tarihlerini seçin veya **Bugün / Son 7 gün / Bu ay** kısayollarını kullanın. **Listele** seçili aralıktaki tüm sonuçları gösterir. **Aralığı ZIP indir** bu sonuçları `Faturalar_YYYY-MM-DD_YYYY-MM-DD.zip` içine `Ad_Soyad_Kanal_Tutar_TL` adıyla toplar. Alınamayan belgeler için **Alınamayanları yeniden dene** yalnız eksik belgeleri indirir.
3. **Asıl belge bütünlüğü ve merkezi arşiv:** Yeniden adlandırılan ZIP’lerde XML, HTML ve PDF içeriklerinin baytları değiştirilmez. Alıcı, kanal veya tutar XML’den kesin doğrulanamazsa uydurulmaz; eksik alan etiketlenir ve fatura numarası dosya adına eklenir, uyumsuz/bozuk ZIP’ler ham GİB dosyası (`GIB2026….zip`) olarak korunur. Tekil veya otomatik indirmelerde **Faturalar** arşivine her zaman GİB’in ham paketi aktarılır (sıra en fazla 15 belge tutar ve 24 saat bekler).
4. Chrome/Brave ilk toplu indirmede **birden çok dosya indirme** izni sorabilir. GİB sitesi için **İzin ver** deyin.

## Kanala otomatik gönderim

Eklentiyle oluşturulan, son 7 gün içinde düzenlenip imzalanan ve siparişle tutan fatura kendi satış kanalına gider. Bunun için iki ayar açık olmalı: Ayarlar → Otomasyon'daki **Doğrulanmış faturaları otomatik ilet** ve aynı yerdeki ilgili kanal kutusu (Trendyol / Hepsiburada / Web). Kanallar ilk kurulumda kapalıdır.

- GİB’in ZIP’i genelde fatura XML’i ile **HTML fatura görüntüsünü** içerir, PDF içermez. Panel bu görüntüyü arşivler. Trendyol’a ve Hepsiburada’ya bu görüntünün imzalı bağlantısını verir. ZIP’te PDF varsa PDF kullanılır.
- Eski, elle yüklenen ya da siparişle tutmayan belgeler kendiliğinden gönderilmez. Ayrıntıdaki **İlet** düğmesiyle gönderebilirsiniz.
- Acil durdurma için sunucu ayarı `FATURA_OTO_TRENDYOL=0`, `FATURA_OTO_HEPSIBURADA=0` ya da `FATURA_OTO_WEB=0` kullanılır. Bu ayar paneldeki seçimi ezer.
- Fatura bağlantısının imza anahtarı (`FATURA_BAGLANTI_ANAHTARI`) değiştirilirse daha önce verilen bağlantılar açılmaz. Trendyol bu bağlantıların 10 yıl açık kalmasını istiyor, bu yüzden anahtarı değiştirmeyin.

Elektronik imzanın geçerliliği GİB portalından kontrol edilir. Test portalı kendi kuyruğunu kullanır ve test sonuçları canlı Faturalar kaydına işlenmez. Portal oturum belirteci yalnız GİB kökenindeki istekte kullanılır. Faturalar tarafına yalnız belge baytları ve belge kimliği aktarılır.
