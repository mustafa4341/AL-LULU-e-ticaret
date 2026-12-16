/**
 * Siparişin tek zaman çizelgesi: durum, stok, belge, iade ve e-posta kayıtları (P1 birleşik işlem geçmişi).
 * Olaylar var olan kayıtlardan okunur; tarihi olmayan kayıt için tarih uydurulmaz, "tarihi kayıtlı değil" yazılır.
 */
import type { StokHareketi } from './depo';
import { faturaAsamasi } from './faturaAsama';
import type { Finans, FaturaKaydi } from './finans';
import { BELGE_TURLERI } from './finans';
import { stokSebebi } from './yonetimRapor';

export const OLAY_TURLERI = { durum: 'Durum', stok: 'Stok', belge: 'Belge', iade: 'İade', eposta: 'E-posta' } as const;
export type OlayTuru = keyof typeof OLAY_TURLERI;
export type SiparisOlayi = { tur: OlayTuru; tarih?: string; baslik: string; ayrinti?: string; href?: string; kaynak: string; sorun?: boolean };
type Iade = { tarih: string; adet: number; karar: string; paraDurumu?: string; not?: string; yapan?: string };

export function siparisOlaylari(g: {
  durumlar: { tarih: string; baslik: string; ayrinti?: string }[];
  kaynak: string;
  stok?: StokHareketi[];
  urunAdi: (id: string) => string;
  faturalar?: FaturaKaydi[];
  belgeler?: Finans['belgeler'];
  faturaAdresi?: string;
  iadeler?: { ad: string; kayitlar: Iade[] }[];
  epostalar?: { ad: string; durum: string; tarih?: string | null; sonHata?: string }[];
}): SiparisOlayi[] {
  const l: SiparisOlayi[] = g.durumlar.map((x) => ({ tur: 'durum', tarih: x.tarih, baslik: x.baslik, ayrinti: x.ayrinti, kaynak: g.kaynak }));
  for (const h of g.stok ?? []) {
    const fark = h.sonraki - h.onceki;
    l.push({ tur: 'stok', tarih: h.tarih, baslik: `${g.urunAdi(h.urunId)}: ${h.onceki} → ${h.sonraki}`, ayrinti: `${fark > 0 ? '+' : '−'}${Math.abs(fark)} adet · ${stokSebebi(h.sebep)}`, kaynak: h.yapan ?? 'Depo' });
  }
  for (const f of g.faturalar ?? []) {
    l.push({ tur: 'belge', tarih: f.olusturma, baslik: `Fatura kaydedildi: ${f.no}`, ayrinti: `Belge tarihi ${f.tarih}`, href: g.faturaAdresi, kaynak: 'Faturalar' });
    const a = faturaAsamasi(f);
    if (f.iletim.tarih) l.push({ tur: 'belge', tarih: f.iletim.tarih, baslik: `Fatura: ${a.ad}`, ayrinti: f.iletim.mesaj ?? a.aciklama, href: g.faturaAdresi, kaynak: g.kaynak, sorun: a.renk === 'kirmizi' });
    for (const x of f.duzeltmeler ?? []) l.push({ tur: 'belge', tarih: x.tarih, baslik: x.alan === 'iptal' ? 'Fatura iptal kaydı değişti' : `Fatura no düzeltildi: ${x.eski} → ${x.yeni}`, ayrinti: x.neden, kaynak: x.kaydeden ?? 'Panel' });
    for (const x of f.iadeIslemleri ?? []) l.push({ tur: 'iade', tarih: x.tarih, baslik: 'İade belgesi kaydedildi', ayrinti: [x.belgeNo, x.not].filter(Boolean).join(' · ') || undefined, kaynak: x.kaydeden ?? 'Panel' });
  }
  for (const b of g.belgeler ?? []) l.push({ tur: 'belge', tarih: b.olusturma, baslik: `${BELGE_TURLERI[b.tur] ?? 'Belge'} hazırlandı`, ayrinti: b.belgeNo, href: '#belgeler', kaynak: 'Koli belgeleri', sorun: b.durum === 'hata' });
  for (const k of g.iadeler ?? []) for (const x of k.kayitlar) l.push({ tur: 'iade', tarih: x.tarih, baslik: `${x.adet} adet iade alındı: ${k.ad}`, ayrinti: [x.karar === 'satilabilir' ? 'Satılabilir, stoğa eklendi' : 'Hasarlı, stoğa eklenmedi', x.paraDurumu === 'yapildi' ? 'para iadesi yapıldı' : 'para iadesi bekliyor', x.not].filter(Boolean).join(' · '), href: '#urunler', kaynak: x.yapan ?? 'Panel' });
  for (const e of g.epostalar ?? []) if (e.tarih) l.push({ tur: 'eposta', tarih: e.tarih, baslik: `${e.ad} e-postası`, ayrinti: e.sonHata ?? (e.durum === 'gonderildi' ? 'Posta sunucusu kabul etti' : e.durum), kaynak: 'E-posta', sorun: !!e.sonHata });
  const ms = (t?: string) => { const z = Date.parse(t ?? ''); return Number.isFinite(z) ? z : -Infinity; };
  return l.sort((a, b) => ms(b.tarih) - ms(a.tarih));
}
