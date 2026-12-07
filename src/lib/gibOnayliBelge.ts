import { belgeArsivKontrolu, belgeArsivHedefi, belgeKaynaklari, satisBelgesiOku, xmlMetni } from './faturaBelge';
import type { FaturaAdayi } from './faturaMerkezi';
import { ettnGecerli, gibBelgeNoGecerli } from './gibPortal';
import { finansGunu } from './finans';
import { testKaydiMi } from './pazaryeri';

export function gibOnayliBelgeDogrula(dosya: { ad: string; veri: Buffer }, kimlik: { ettn: string; no: string }, adaylar: FaturaAdayi[], saticiVkn?: string, bugun = finansGunu(), sonuc?: { anahtar: string; ozet: string }) {
  if (!ettnGecerli(kimlik.ettn) || !gibBelgeNoGecerli(kimlik.no)) throw new Error('GİB fatura kimliği okunamadı.');
  const { xmller, zip, pdfler = [], htmller = [] } = belgeKaynaklari(dosya.ad, dosya.veri);
  if (xmller.length !== 1) throw new Error('Otomatik arşiv için tek bir imzalı GİB XML’i gerekir. İndirilen dosyayı GİB ekranından inceleyin.');
  const xml = xmller[0]!;
  const b = satisBelgesiOku(xmlMetni(xml));
  if (b.no !== kimlik.no || b.ettn !== kimlik.ettn.toLowerCase()) throw new Error('İndirilen belgenin numarası veya ETTN bilgisi GİB listesiyle uyuşmuyor.');
  const a = belgeArsivHedefi(b, adaylar);
  const engeller = belgeArsivKontrolu(b, a, saticiVkn);
  if (engeller.length) throw new Error(engeller.join(' '));

  const portal = a.taslak.kayit?.gib;
  const ozetUyuyor = portal && portal.ozet === a.taslak.ozet;
  const portalTaslagi = ozetUyuyor && (portal.durum === 'taslak' && portal.ettn?.toLowerCase() === b.ettn
    || portal.durum === 'gonderiliyor' && sonuc?.anahtar === a.anahtar && sonuc.ozet === portal.ozet);
  const pdfDosyasi = pdfler.length === 1 ? pdfler[0] : undefined;
  const pdfKimligi = pdfDosyasi?.ad.split(/[\\/]/).at(-1)?.slice(0, -4).toUpperCase();
  const pdf = pdfDosyasi && (pdfKimligi === b.no || pdfKimligi === b.ettn?.toUpperCase()) && pdfDosyasi.veri.length <= 4 * 1024 * 1024
    && pdfDosyasi.veri.subarray(0, 5).toString('ascii') === '%PDF-' && /%%EOF\s*$/.test(pdfDosyasi.veri.subarray(-1024).toString('latin1')) ? pdfDosyasi.veri : undefined;
  // GİB "İndir" ZIP'i genelde XML + HTML görüntüsü verir (PDF yok). Görüntü yalnız tek ise, bu belgenin numarası ya da ETTN'si
  // dosya adında ya da içeriğinde geçiyorsa ve 2 MB'ı aşmıyorsa alınır; çalıştırılmaz, yalnız imzalı bağlantıyla sandbox içinde sunulur.
  const htmlDosyasi = htmller.length === 1 ? htmller[0] : undefined;
  const htmlMetni = htmlDosyasi && htmlDosyasi.veri.length <= 2 * 1024 * 1024 ? htmlDosyasi.veri.toString('utf8') : undefined;
  const html = htmlMetni && /<html[\s>]/i.test(htmlMetni) && (htmlMetni.includes(b.no!) || htmlMetni.toLowerCase().includes(b.ettn!)
    || [b.no, b.ettn?.toUpperCase()].includes(htmlDosyasi!.ad.split(/[\\/]/).at(-1)?.replace(/\.html?$/i, '').toUpperCase() ?? '')) ? htmlDosyasi!.veri : undefined;
  // Panelden oluşturulmuş taslak son 7 gün içinde düzenlendiyse (dün oluşturulup bugün imzalanan dahil) iletime hazırdır; daha eski
  // belge yalnız arşivlenir. Kanalda zaten fatura varsa Trendyol 409 → inceleme, Hepsiburada hasInvoice → inceleme (çift gönderim yok).
  const gunFarki = (Date.parse(bugun + 'T12:00:00Z') - Date.parse((b.tarih ?? '') + 'T12:00:00Z')) / 86_400_000;
  const hemenIletilebilir = !!(pdf || html) && portalTaslagi && !!saticiVkn && gunFarki >= 0 && gunFarki <= 7 && !a.iade && !(a.py && testKaydiMi(a.py))
    && (a.kanal === 'hepsiburada' || (a.kanal === 'trendyol' && !!a.paketNo));

  return { a, girdi: {
    kanal: a.kanal, kayit: a.kayit, siparisNo: a.siparisNo, paketNo: a.paketNo, alici: (a.alici.firma || a.alici.ad).slice(0, 200),
    matrah: b.matrah ?? a.toplam.matrah, kdv: b.kdv!, toplam: b.toplam!, no: b.no!, ettn: b.ettn!, tarih: b.tarih!,
    profil: b.profil, xml, zip, portalPdf: pdf, portalHtml: html, arsivle: !hemenIletilebilir, zipBelgeSayisi: zip ? 1 : undefined,
    urun: a.satirlar[0]?.ad, ekUrunSayisi: Math.max(0, a.satirlar.length - 1),
  } };
}
