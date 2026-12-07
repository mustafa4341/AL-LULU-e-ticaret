/**
 * Kaydedilmiş faturayı kanalına iletir: Trendyol'a yükler, web müşterisine e-postalar,
 * Hepsiburada'ya imzalı PDF bağlantısını gönderir (API bağlıysa; değilse elle).
 * Fatura sayfası ve zamanlayıcı (otomatik yeniden deneme) ortak kullanır.
 */
import { faturaGonder } from './bildirim';
import { faturaHerkeseAcikAdres } from './faturaBaglantisi';
import type { FaturaKaydi } from './finans';
import { faturaGuncelle } from './finansDepo';
import type { FaturaAdayi } from './faturaMerkezi';
import { hbFaturaLinki, hbSiparisPaketleri } from './hepsiburadaApi';
import { testKaydiMi } from './pazaryeri';
import { PazaryeriApiHatasi, pazaryeriApiDurumu } from './pazaryeriApi';
import { tyFaturaDosyasi } from './trendyolApi';

/**
 * Zamanlayıcının kendiliğinden iletebileceği fatura (OPT-02 güvenli otomasyon): dosyası var, iletilmedi, iptal değil, son 14 gün ve
 *  - GİB XML'i taslakla doğrulanmış (imza alanı var; alıcı, tutar, KDV tuttu — belge kaydı) YA DA
 *  - kullanıcı bu faturanın iletilmesini istemiş (istendi) ya da önceki deneme hata vermiş (tekrar deneme).
 * Elle girilmiş, doğrulanmamış numaralı fatura kullanıcı "İlet" demeden müşteriye/kanala gönderilmez.
 * Hepsiburada yalnız canlı API + PDF ile; aksi hâlde hiçbir zaman "gönderildi" yazılmaz (elle yüklenir).
 */
export function otomatikIletilebilir(x: FaturaKaydi, hbOtomatik: boolean, simdi = Date.now()): boolean {
  if (x.iptal || !x.ek) return false;
  if (!(x.kanal === 'trendyol' || x.kanal === 'web' || (x.kanal === 'hepsiburada' && hbOtomatik && x.ek.tur === 'application/pdf'))) return false;
  if (x.iletim.durum !== 'bekliyor' && x.iletim.durum !== 'hata') return false;
  if (!(x.belge?.imzali || x.iletim.istendi || x.iletim.durum === 'hata')) return false;
  return simdi - Date.parse(x.olusturma) < 14 * 86_400_000;
}

export async function faturaIlet(
  a: FaturaAdayi, k: FaturaKaydi, ek: { veri: Buffer; tur: string; ad: string } | undefined, origin: string, zorla: boolean,
  kullaniciIstedi = false,
): Promise<FaturaKaydi['iletim']> {
  const simdi = new Date().toISOString();
  const tyBagli = pazaryeriApiDurumu('trendyol') === 'canli' && !(a.py && testKaydiMi(a.py));
  let iletim: FaturaKaydi['iletim'];
  if (!ek) iletim = { durum: 'bekliyor', mesaj: 'Fatura PDF/görsel dosyası henüz yüklenmedi; dosya ekleyip gönderebilir veya kendi ilettiyseniz “İletildi işaretle”ye basabilirsiniz.', tarih: simdi };
  else if (a.kanal === 'trendyol') {
    if (!tyBagli || !a.paketNo) iletim = { durum: 'bekliyor', mesaj: 'Bu ortamda Trendyol API anahtarı yok; canlı siteden “Trendyol’a yükle” deyin veya satıcı panelinden yükleyip “İletildi işaretle”yin.', tarih: simdi };
    else {
      try {
        await tyFaturaDosyasi(a.paketNo, new File([new Uint8Array(ek.veri)], ek.ad, { type: ek.tur }));
        iletim = { durum: 'gonderildi', mesaj: 'Trendyol’a yüklendi.', tarih: simdi };
      } catch (e) {
        const m = e instanceof PazaryeriApiHatasi ? e.message : 'Trendyol’a yüklenemedi.';
        // 409: pakete fatura daha önce yüklenmiş (ör. satıcı panelinden elle) — iletim tamam sayılır
        iletim = (e instanceof PazaryeriApiHatasi && e.status === 409) || /önceden gönderilmiş|zaten/i.test(m)
          ? { durum: 'gonderildi', mesaj: 'Trendyol’da bu pakete fatura zaten yüklü.', tarih: simdi }
          : { durum: 'hata', mesaj: m.slice(0, 480), tarih: simdi };
      }
    }
  } else if (a.kanal === 'web') {
    if (!a.web?.musteri.eposta) iletim = { durum: 'bekliyor', mesaj: 'Müşterinin e-posta adresi yok; WhatsApp’tan iletip “İletildi işaretle”ye basın.', tarih: simdi };
    else {
      const r = await faturaGonder(a.web, k.no, { dosyaAdi: ek.ad, icerik: ek.veri, tur: ek.tur }, origin, zorla);
      iletim = r === 'gonderildi' || r === 'zaten-gonderildi' ? { durum: 'gonderildi', mesaj: `${a.web.musteri.eposta} adresine e-postayla gönderildi.`, tarih: simdi }
        : r === 'kapali' ? { durum: 'bekliyor', mesaj: 'Otomatik e-posta (SMTP) kapalı; PDF’i indirip WhatsApp/e-posta ile müşteriye gönderin ve “İletildi işaretle”ye basın.', tarih: simdi }
        : { durum: 'hata', mesaj: 'E-posta gönderilemedi. “Tekrar gönder”i deneyin veya elle iletip “İletildi işaretle”ye basın.', tarih: simdi };
    }
  } else {
    // Hepsiburada faturayı dosya değil bağlantı olarak alır: imzalı /fatura/{id} adresi pakete eklenir (yalnız PDF).
    const hbBagli = pazaryeriApiDurumu('hepsiburada') === 'canli' && !(a.py && testKaydiMi(a.py));
    const link = faturaHerkeseAcikAdres(origin, k.id);
    const elle = 'Hepsiburada satıcı panelinde siparişin “Fatura yükle” alanından yükleyin, sonra “Yükledim” deyin.';
    if (!hbBagli || !link) iletim = { durum: 'bekliyor', mesaj: elle, tarih: simdi };
    else if (ek.tur !== 'application/pdf') iletim = { durum: 'bekliyor', mesaj: 'Hepsiburada’ya otomatik gönderim için fatura PDF olmalı. PDF yükleyin ya da ' + elle.charAt(0).toLowerCase() + elle.slice(1), tarih: simdi };
    else {
      try {
        const paketler = await hbSiparisPaketleri(a.siparisNo);
        if (!paketler.length) iletim = { durum: 'bekliyor', mesaj: 'Sipariş henüz paketlenmedi; paketlenince fatura bağlantısı Hepsiburada’ya otomatik gönderilecek.', tarih: simdi };
        else {
          for (const p of paketler) await hbFaturaLinki(p, link);
          iletim = { durum: 'gonderildi', mesaj: `Hepsiburada’ya fatura bağlantısı gönderildi (${paketler.length} paket); müşteri siparişinde görür.`, tarih: simdi };
        }
      } catch (e) {
        iletim = { durum: 'hata', mesaj: (e instanceof PazaryeriApiHatasi ? e.message : 'Hepsiburada’ya gönderilemedi.').slice(0, 480), tarih: simdi };
      }
    }
  }
  // Kullanıcının iletme isteği kalıcıdır: sonraki otomatik denemeler (ör. HB paketlenince) bunu bilir
  if (kullaniciIstedi || k.iletim.istendi) iletim.istendi = true;
  await faturaGuncelle(k.id, (x) => { x.iletim = iletim; });
  return iletim;
}
