/**
 * Müşteri iade/talep ve soru işlemleri (Trendyol + Hepsiburada). İade ve iptaller ile Müşteri soruları ekranları aynı
 * doğrulamayı kullanır. Pazaryeri çağrıları kendi kütüphanelerinde (trendyolApi, hepsiburadaTalep); burada yalnız form okunur.
 */
import { liste, metin } from './form';
import { hbSoruCevapla, hbTalepKabul, hbTalepOnOnay, hbTalepRed, type HbIslemSonucu } from './hepsiburadaTalep';
import { YOL } from './panelNavigasyon';
import type { Kanal } from './pazaryeri';
import { PazaryeriApiHatasi, kanalYazmaKapaliNedeni, pazaryeriApiDurumu } from './pazaryeriApi';
import { envanterAyarlariGuncelle } from './pazaryeriDepo';
import { tyIadeOnayla, tySoruCevapla } from './trendyolApi';

/** Doğrulanmayan işlem "tamamlandı" gösterilmez */
const sonucYazisi = (r: HbIslemSonucu, tamam: string) => r === 'dogrulandi' ? tamam
  : tamam.replace(/\.$/, '') + ' (gönderildi; Hepsiburada’da sonucu henüz görünmüyor, birkaç dakika sonra bu ekranı yenileyip doğrulayın).';

const hbYazma = () => { const n = kanalYazmaKapaliNedeni('hepsiburada'); if (n) throw new PazaryeriApiHatasi(n); };
const tyAcik = () => { if (!['canli', 'test'].includes(pazaryeriApiDurumu('trendyol'))) throw new PazaryeriApiHatasi('Bu sunucuda Trendyol bağlantısı kapalı.'); };

/** Depo bağlantısı kurulurken de hata çıkabilir. Sayaç hatası, gönderilen yanıtı başarısız göstermemeli. */
async function soruSayisiniAzalt(kanal: Kanal) {
  try {
    await envanterAyarlariGuncelle((a) => {
      const s = a.kanallar[kanal].soru;
      s.bekleyen = Math.max(0, s.bekleyen - 1);
    });
  } catch { /* Sonraki liste okuması sayacı yeniler. */ }
}

/** İşler ve dönülecek adresi verir. `kanal` yalnız eski ekranlardan gelen (kanal alanı olmayan) formlar için varsayılandır. */
export async function iadeSoruIslemi(f: FormData, kanalVarsayilan?: Kanal): Promise<string> {
  const eylem = metin(f, 'eylem');
  const kanalHam = metin(f, 'kanal') || kanalVarsayilan;
  const kanal: Kanal | undefined = kanalHam === 'trendyol' || kanalHam === 'hepsiburada' ? kanalHam : undefined;
  const don = (yol: string, ok: string) => yol + '?' + new URLSearchParams({ ...(metin(f, 'suzKanal') ? { kanal: metin(f, 'suzKanal') } : {}), ok });

  if (eylem === 'iade-onayla') {
    tyAcik();
    const kalemler = liste(f, 'kalem').filter(Boolean);
    if (!kalemler.length) throw new PazaryeriApiHatasi('Onaylanacak ürünü işaretleyin.');
    if (f.get('kontrol') !== 'on') throw new PazaryeriApiHatasi('Önce ürünün depoya ulaştığını ve kontrol edildiğini onaylayın.');
    await tyIadeOnayla(metin(f, 'claim'), kalemler);
    return don(YOL.iadeler, 'İade onaylandı. Trendyol müşteriye ödemeyi yapar; ürünü stoğa eklemek için siparişin sayfasında “satılabilir / satılamaz” seçin.');
  }
  if (eylem === 'talep-kabul' || eylem === 'talep-onon' || eylem === 'talep-red') {
    hbYazma();
    const no = metin(f, 'talep');
    const siparisNo = metin(f, 'siparis') || undefined;
    if (eylem === 'talep-kabul') {
      if (f.get('kontrol') !== 'on') throw new PazaryeriApiHatasi('Önce ürünü kontrol ettiğinizi onaylayın.');
      const sonuc = metin(f, 'sonuc');
      const r = await hbTalepKabul(no, siparisNo, sonuc === 'Refund' || sonuc === 'Change' ? sonuc : undefined);
      return don(YOL.iadeler, sonucYazisi(r, sonuc === 'Change'
        ? 'Talep kabul edildi: müşteriye yeni ürün göndereceksiniz. Hepsiburada gönderim paketini birkaç dakika içinde oluşturur.'
        : 'Talep kabul edildi. Hepsiburada müşteriye ödemeyi yapar; ürünü stoğa eklemek için siparişin sayfasında “satılabilir / satılamaz” seçin.'));
    }
    if (eylem === 'talep-onon') {
      const r = await hbTalepOnOnay(no, siparisNo);
      return don(YOL.iadeler, sonucYazisi(r, 'Ön onay verildi: ürün size gönderilecek, inceledikten sonra değişim ya da iadeye karar verebilirsiniz.'));
    }
    const r = await hbTalepRed(no, siparisNo, metin(f, 'neden'), metin(f, 'aciklama'));
    return don(YOL.iadeler, sonucYazisi(r, 'Talep reddedildi. Hepsiburada ihtilaflı süreci başlatır ve gerekirse fotoğraf/tutanak ister; sonucu bu ekranda görürsünüz.'));
  }
  if (eylem === 'soru-cevapla') {
    if (kanal === 'trendyol') {
      tyAcik();
      const soruId = Number(metin(f, 'soru'));
      if (!Number.isSafeInteger(soruId) || soruId <= 0) throw new PazaryeriApiHatasi('Soru bulunamadı.');
      await tySoruCevapla(soruId, metin(f, 'cevap'));
      await soruSayisiniAzalt(kanal);
      return don(YOL.sorular, 'Cevap Trendyol’a gönderildi. Trendyol kontrol ettikten sonra ürün sayfasında yayınlar.');
    }
    if (kanal === 'hepsiburada') {
      hbYazma();
      const r = await hbSoruCevapla(Number(metin(f, 'soru')), metin(f, 'cevap'), metin(f, 'gorulen'));
      if (r === 'dogrulandi') await soruSayisiniAzalt(kanal);
      return don(YOL.sorular, sonucYazisi(r, 'Cevap Hepsiburada’ya gönderildi. Hepsiburada kontrol ettikten sonra müşteriye iletir.'));
    }
  }
  throw new PazaryeriApiHatasi('Geçersiz işlem.');
}

export const iadeSoruHatasi = (e: unknown, kanalAdi = 'Pazaryeri') => e instanceof PazaryeriApiHatasi ? e.message : `${kanalAdi} servisine ulaşılamadı. Biraz sonra tekrar deneyin.`;

/* Not: "<" karşılaştırması ile şablon metni (backtick) aynı ifadede Astro derleyicisini bozuyor; bu yüzden burada */
export const saatOnce = (ms: number): string => {
  const saat = Math.floor((Date.now() - ms) / 3600_000);
  if (saat <= 0) return 'az önce';
  return saat >= 24 ? Math.floor(saat / 24) + ' gün önce' : saat + ' saat önce';
};
export const kalanSure = (ms?: number): string => {
  if (!ms) return '';
  const saat = Math.floor((ms - Date.now()) / 3600_000);
  if (saat < 0) return 'süre doldu';
  return saat >= 24 ? 'son ' + Math.floor(saat / 24) + ' gün' : 'son ' + Math.max(1, saat) + ' saat';
};

/** Ürüne özel iddia içermeyen hazır cevaplar (ürün bilgisi gerekiyorsa siz eklersiniz) */
/** CEVAP_SABLONLARI ile aynı sırada: düğmede sayı yerine konusu yazar */
export const CEVAP_SABLON_ADLARI = ['Orijinal ve faturalı', 'Stokta var', 'Teknik özellikler'];
export const CEVAP_SABLONLARI = [
  'Merhaba, ilginiz için teşekkür ederiz. Ürünümüz orijinal ve faturalı olarak gönderilir. İyi alışverişler dileriz.',
  'Merhaba, ürün stoklarımızda mevcuttur; siparişiniz en kısa sürede özenle paketlenip kargoya verilir. İyi alışverişler dileriz.',
  'Merhaba, ürünün tüm teknik özellikleri ürün sayfasındaki “Ürün Özellikleri” bölümünde yer almaktadır. Başka sorunuz olursa memnuniyetle yardımcı oluruz.',
];
