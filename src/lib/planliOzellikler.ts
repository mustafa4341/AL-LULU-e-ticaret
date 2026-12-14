/**
 * Panelde yeri hazırlanan ama HENÜZ ÇALIŞMAYAN özellikler (13.12.2026, kullanıcı isteği: "olmayan özellik varsa yerini aç, yapılacak yaz").
 * Kural: burada rakam, örnek veri ya da çalışıyormuş gibi görünen düğme olmaz. Özellik yapılınca satırı silinir.
 * Ekranlarda <PlanliOzellikler ekran="…" />, tamamı /yonetim/yapilacaklar.
 */
import type { PanelIkonAdi } from '../components/yonetim/panelIkon';

export type PlanliEkran = 'siparisler' | 'hazirlik' | 'musteriler' | 'iadeler' | 'sorular' | 'urunler' | 'stok' | 'setler' | 'kampanyalar' | 'buybox' | 'pazar' | 'kanallar' | 'senkron' | 'otomasyon' | 'finans' | 'karlilik' | 'hakedis' | 'alis' | 'faturalar';
export type PlanliOzellik = { ad: string; aciklama: string; ikon: PanelIkonAdi; oncelik: 'P0' | 'P1' | 'P2' | 'P3' };

export const PLANLI_EKRANLAR: Record<PlanliEkran, { ad: string; adres: string }> = {
  siparisler: { ad: 'Siparişler', adres: '/yonetim/siparisler' },
  hazirlik: { ad: 'Paketleme ve kargo', adres: '/yonetim/siparisler/hazirlik' },
  musteriler: { ad: 'Müşteriler', adres: '/yonetim/siparisler/musteriler' },
  iadeler: { ad: 'İade ve iptaller', adres: '/yonetim/siparisler/iadeler' },
  sorular: { ad: 'Müşteri soruları', adres: '/yonetim/siparisler/sorular' },
  urunler: { ad: 'Tüm ürünler', adres: '/yonetim/urunler' },
  stok: { ad: 'Depo stoğu', adres: '/yonetim/urunler/stok' },
  setler: { ad: 'Sanal setler', adres: '/yonetim/setler' },
  kampanyalar: { ad: 'Kampanya ve kupon', adres: '/yonetim/fiyatlar/kampanyalar' },
  buybox: { ad: 'Buybox', adres: '/yonetim/fiyatlar/buybox' },
  pazar: { ad: 'Pazar analizi', adres: '/yonetim/fiyatlar/pazar' },
  kanallar: { ad: 'Kanal durumu', adres: '/yonetim/kanallar' },
  senkron: { ad: 'Senkronizasyon ve hatalar', adres: '/yonetim/kanallar/senkron' },
  otomasyon: { ad: 'Otomasyon merkezi', adres: '/yonetim/kanallar/otomasyon' },
  finans: { ad: 'Finans özeti', adres: '/yonetim/finans' },
  karlilik: { ad: 'Satış ve kârlılık', adres: '/yonetim/finans/karlilik' },
  hakedis: { ad: 'Hakediş ve mutabakat', adres: '/yonetim/finans/hakedis' },
  alis: { ad: 'Alış ve tedarikçiler', adres: '/yonetim/finans/alis' },
  faturalar: { ad: 'Faturalar', adres: '/yonetim/finans/faturalar' },
};

export const PLANLI_OZELLIKLER: Record<PlanliEkran, readonly PlanliOzellik[]> = {
  siparisler: [
    { ad: 'Kayıtlı görünümler', aciklama: 'Sık kullandığınız süzgeç kendi sekmeniz olur.', ikon: 'liste', oncelik: 'P1' },
    { ad: 'Sütun seçimi', aciklama: 'Tablonun sütunlarını seçip sıralarsınız; tercih hatırlanır.', ikon: 'ayarlar-cubuk', oncelik: 'P1' },
    { ad: 'Süzülen siparişi Excel’e aktarma', aciklama: 'Ekranda ne görünüyorsa o dosyaya iner.', ikon: 'indir', oncelik: 'P1' },
    { ad: 'Elle yeni sipariş', aciklama: 'Telefon veya mağaza satışını panelden sipariş olarak girme.', ikon: 'arti', oncelik: 'P2' },
  ],
  hazirlik: [
    { ad: 'Paketleme şablonları', aciklama: 'Ürüne göre hazır koli, bant ve dolgu seçimi.', ikon: 'paket-tik', oncelik: 'P2' },
    { ad: 'Kargo firmasını toplu değiştirme', aciklama: 'Seçilen siparişlerin kargo firması tek seferde değişir.', ikon: 'kargo', oncelik: 'P2' },
    { ad: 'Ortalama kargolama süresi', aciklama: 'Sipariş geldikten kaç saat sonra kargoya verildiği.', ikon: 'saat', oncelik: 'P2' },
  ],
  musteriler: [
    { ad: 'Müşteri notu ve etiketi', aciklama: 'Müşteriye özel not, sık alan ya da dikkat etiketi.', ikon: 'kalem', oncelik: 'P2' },
    { ad: 'Müşteri listesini indirme', aciklama: 'Listeyi Excel dosyası olarak alma.', ikon: 'indir', oncelik: 'P2' },
  ],
  iadeler: [
    { ad: 'İade raporunu indirme', aciklama: 'Süzülen talepler Excel dosyasına iner.', ikon: 'indir', oncelik: 'P2' },
    { ad: 'Aşamalı iade takibi', aciklama: 'Talep, kargo dönüşü, kontrol, para iadesi ve stok ayrı adımlar.', ikon: 'degistir', oncelik: 'P1' },
    { ad: 'Hasarlı ürün rafı', aciklama: 'Satılamayan iade ayrı sayılır, satılabilir stoğa karışmaz.', ikon: 'katman', oncelik: 'P1' },
    { ad: 'Ürün bazlı iade oranı', aciklama: 'Hangi ürün neden geri geliyor, aylık görünür.', ikon: 'grafik', oncelik: 'P2' },
  ],
  sorular: [
    { ad: 'Kendi hazır cevaplarınız', aciklama: 'Hazır cevap listesine kendi metinlerinizi ekleme.', ikon: 'sohbet', oncelik: 'P1' },
    { ad: 'Trendyol cevap süresi ve cevaplama oranı', aciklama: 'Hepsiburada ölçülüyor; Trendyol ve oran için kayıt tutulacak.', ikon: 'saat', oncelik: 'P2' },
  ],
  urunler: [
    { ad: 'Seçilenlere toplu işlem', aciklama: 'Yayına al, gizle, kategori değiştir, SKU etiketi bas.', ikon: 'katman', oncelik: 'P1' },
    { ad: 'Satışa hazırlık denetimi', aciklama: 'Barkod, alış, KDV, görsel ve eşleşme eksikleri ürün başına puanlanır.', ikon: 'tik-daire', oncelik: 'P1' },
  ],
  stok: [
    { ad: 'Sayım farkı', aciklama: 'Raftaki sayımı girin, panelle farkı ve nedeni kayda geçsin.', ikon: 'barkod', oncelik: 'P1' },
    { ad: 'Yeniden sipariş önerisi', aciklama: 'Satış hızına göre ne zaman, kaç adet alınmalı.', ikon: 'sepet', oncelik: 'P1' },
    { ad: 'Stok yaşı', aciklama: 'Ürün kaç gündür rafta bekliyor, hangisi parayı bağlıyor.', ikon: 'takvim', oncelik: 'P2' },
    { ad: 'Tercih edilen tedarikçi', aciklama: 'Ürün başına ilk ve yedek tedarikçi, teslim süresi.', ikon: 'kargo', oncelik: 'P2' },
  ],
  setler: [
    { ad: 'Setin gerçek kazancı', aciklama: 'Set satışının ayrı satışa göre kâra etkisi.', ikon: 'yukselis', oncelik: 'P1' },
    { ad: 'Bileşen çakışma uyarısı', aciklama: 'Aynı ürünü kullanan setler birbirinin stoğunu bitirince haber verir.', ikon: 'uyari', oncelik: 'P1' },
  ],
  kampanyalar: [
    { ad: 'X al Y öde', aciklama: 'Adet koşullu indirim, web sitesinde.', ikon: 'hediye', oncelik: 'P2' },
    { ad: 'Tamamlayıcı ürün indirimi', aciklama: 'Tencere alana tava indirimi; kâr sınırı korunur.', ikon: 'set', oncelik: 'P2' },
    { ad: 'Kademeli indirim', aciklama: 'İki üründe daha yüksek indirim.', ikon: 'yuzde', oncelik: 'P2' },
    { ad: 'Kampanya sonucu', aciklama: 'Kaç sipariş getirdi, kâra ne kattı.', ikon: 'grafik', oncelik: 'P2' },
  ],
  buybox: [],
  pazar: [
    { ad: 'Eşdeğer ürün takibi', aciklama: 'Aynı ihtiyacı gören rakip ürünleri siz seçersiniz, fiyatı izlenir.', ikon: 'goz', oncelik: 'P2' },
    { ad: 'Ürün fırsat listesi', aciklama: 'Satmayı düşündüğünüz ürünleri not edip karşılaştırırsınız.', ikon: 'yildiz', oncelik: 'P2' },
    { ad: 'Görüntülenme ve tıklama', aciklama: 'Satıcı paneli raporu yüklenince dönüşüm oranı burada görünür.', ikon: 'grafik', oncelik: 'P2' },
  ],
  kanallar: [
    { ad: 'Servis bazında sağlık', aciklama: 'Sipariş, stok, fiyat, soru ve fatura bağlantısı ayrı ayrı görünür.', ikon: 'zincir', oncelik: 'P1' },
    { ad: 'İşi kanal bazında durdurma', aciklama: 'Yalnız Trendyol fiyat gönderimini durdurmak gibi.', ikon: 'anahtar', oncelik: 'P1' },
  ],
  senkron: [
    { ad: 'İşlem zinciri', aciklama: 'Kuyrukta, gönderildi, kabul edildi, doğrulandı: her kayıt nerede kaldı.', ikon: 'gecmis', oncelik: 'P1' },
    { ad: 'Tek kaydı yeniden deneme', aciklama: 'Hatalı ürün ya da sipariş tek başına tekrar gönderilir.', ikon: 'yenile', oncelik: 'P1' },
  ],
  otomasyon: [
    { ad: 'Kalıcı iş günlüğü', aciklama: 'Her işin tetikleyicisi, eski ve yeni değeri ve denemeleri süresiz saklanır.', ikon: 'gecmis', oncelik: 'P1' },
    { ad: 'Buybox değişince haber ver', aciklama: 'Sıra veya lider fiyat değişince bildirim; fiyat kendiliğinden değişmez.', ikon: 'zil', oncelik: 'P2' },
    { ad: 'Kuralı geçici durdurma', aciklama: 'Yeni çalışmayı durdurur, süren işi ve yarım kaydı açıklar.', ikon: 'anahtar', oncelik: 'P2' },
  ],
  finans: [
    { ad: '60 ve 90 günlük nakit tahmini', aciklama: 'İş Merkezi şimdi günü belli ödemelerle 4 haftayı gösteriyor; uzun vade ve banka bakiyesi eklenecek.', ikon: 'cuzdan', oncelik: 'P0' },
    { ad: 'Banka ve kasa bakiyesi', aciklama: 'Hesap bakiyeleriniz ve kart borcunuz tek satırda.', ikon: 'banka', oncelik: 'P0' },
    { ad: 'Aylık hedef', aciklama: 'Ciro ve kâr hedefinizi siz yazın, ilerleme burada görünsün.', ikon: 'hedef', oncelik: 'P2' },
  ],
  karlilik: [
    { ad: 'Stok devir hızı', aciklama: 'Ürüne bağlanan paranın kaç günde döndüğü.', ikon: 'degistir', oncelik: 'P2' },
    { ad: 'Görüntülenme ve dönüşüm', aciklama: 'Kaç kişi baktı, kaçı aldı (kanal veriyi verirse).', ikon: 'goz', oncelik: 'P2' },
  ],
  hakedis: [
    { ad: 'Takip zinciri', aciklama: 'Sipariş, hakediş, ödeme emri, banka, mutabakat: her adım tarihli.', ikon: 'zincir', oncelik: 'P0' },
  ],
  alis: [
    { ad: 'Satın alma siparişi', aciklama: 'Sipariş, mal kabul, fatura ve ödeme ayrı adımlar olur.', ikon: 'sepet', oncelik: 'P1' },
    { ad: 'Alış fiyatı geçmişi', aciklama: 'Aynı ürünün tedarikçi başına fiyat değişimi.', ikon: 'yukselis', oncelik: 'P1' },
    { ad: 'Teslim süresi', aciklama: 'Tedarikçi kaç günde getiriyor.', ikon: 'saat', oncelik: 'P2' },
  ],
  faturalar: [
  ],
};
export const PLANLI_SAYISI = Object.values(PLANLI_OZELLIKLER).reduce((n, l) => n + l.length, 0);
