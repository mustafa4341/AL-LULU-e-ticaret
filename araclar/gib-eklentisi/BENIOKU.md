# Al Lulu Home · GİB Fatura Asistanı 0.6.0

## Brave veya Chrome’a kurulum

1. Yetkili bir Faturalar ekranından **GİB Fatura Asistanı’nı indir** bağlantısını kullanın veya sağlanan ZIP’i ayıklayın.
2. Brave’de `brave://extensions`, Chrome’da `chrome://extensions`, Edge’de `edge://extensions` sayfasını açın. **Geliştirici modu**nu açın.
3. **Paketlenmemiş öğe yükle** ile `manifest.json` dosyasının bulunduğu `al-lulu-gib-eklentisi` klasörünü seçin. GİB ve Faturalar sekmelerini yenileyin.
4. Eski sürümü değiştirmeden önce bekleyen taslakları ve portal sonuçlarını tamamlayın. Yeni sürümde ortamı belirlenemeyen eski paketler Faturalar’dan yeniden sıraya alınır.

## Taslağı GİB’e aktarın

1. **Finans → Faturalar** bölümünde taslağı inceleyip onaylayın. Ardından **GİB’e Aktar** veya **Hepsini GİB’e aktar** deyin.
2. GİB’e kendi hesabınızla giriş yapın. Asistan kutusunda **Portalda taslak oluştur** veya **Hepsini sırayla oluştur** düğmesini kullanın.
3. Faturalar sayfasına dönüp oluşan sonuçları panele işleyin. GİB’de **Düzenlenen Belgeler** bölümünden taslağı kontrol edin ve SMS imzasını tamamlayın. Eklenti sıra dışı sonuç bildirdiğinde önce taslağı portalda inceleyin.

## İmzadan sonra

1. GİB sekmesindeki **İmzalananları kontrol et** düğmesi seçtiğiniz bitiş gününe kadar yedi günlük durumu okur. Eski belgeler için bitiş gününü değiştirin.
2. GİB’in **Düzenlenen Belgeler** ekranından onaylı faturanın XML veya ZIP dosyasını indirin. **Belgeleri Faturalar’da arşivle** bağlantısından belgeleri seçin veya alana bırakın. Onay durumunu gördüğünüzü işaretleyin ve **Arşivle** deyin.
3. Ayrıntı ekranından XML ve kaynak ZIP’i açabilirsiniz. PDF veya görüntü kopyası ayrı eklenir. **Fatura arşivini indir** bölümünde gün, hafta, tarih aralığı veya tablodan seçtiğiniz faturaları indirebilirsiniz.

Eski faturaların arşive alınması müşteri iletimi başlatmaz. Elektronik imzanın geçerliliği GİB portalından kontrol edilir. Test portalı kendi kuyruğunu kullanır. Test sonuçları canlı Faturalar kaydına işlenmez.

Chrome/Brave indirme API’si dosyayı indirebilir ve adlandırabilir. GİB’in oturum içi özgün belge indirme işleminin yanıtı doğrulanana kadar 0.6.0, resmi portal indirme düğmesini ve ardından Faturalar’ın dosya yükleme alanını kullanır. Portal hesabı veya tarayıcı oturum belirteci AL LULU HOME sunucusuna aktarılmaz.
