# Al Lulu Home · GİB Fatura Asistanı 0.7.0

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
2. Yönetici oturumu açık **Faturalar** sekmesini açık tutun. GİB’de onaylı belgenin yanındaki **İndir ve arşivle** düğmesine basın. Tarayıcı GİB dosyasını fatura numarasıyla indirir. XML veya ZIP, Faturalar ekranına da aktarılır. Eski eklentide veya portal indirmesi çalışmazsa GİB’in **Düzenlenen Belgeler** ekranından dosyayı indirip Faturalar’da yükleyebilirsiniz.
3. Eklenti yalnız GİB listesiyle ve siparişle eşleşen imzalı XML’i arşivler. Aynı ZIP’te doğrulanabilir fatura PDF’i varsa onu da ekler. **Fatura arşivini indir** bölümünden gün, hafta, aralık veya seçtiğiniz faturaları ayrıntılı adlarıyla indirebilirsiniz.

Eski faturaların arşive alınması müşteri iletimi başlatmaz. Elektronik imzanın geçerliliği GİB portalından kontrol edilir. Test portalı kendi kuyruğunu kullanır. Test sonuçları canlı Faturalar kaydına işlenmez.

Yeni ve eşleşen faturanın kendi kanalına otomatik iletilmesi için işletmenin satıcı VKN’si ve kanal API ayarları doğrulanmalı, Fatura yeniden deneme ayarı ve ilgili kanalın otomatik iletim anahtarı açılmalıdır. Bu ayarlar ilk kurulumda kapalıdır. Portal oturum belirteci, GİB kökenindeki indirme isteğinde kullanılır. Faturalar tarafına yalnız belge baytları ve belge kimliği aktarılır.
