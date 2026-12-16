/**
 * Hakediş ↔ banka mutabakatının kalıcı dağıtım hesabı (bölüm 6.5 · PE-01, 15.12.2026).
 *  - Otomatik eşleşme (lib/bankaEslesme.ts, banka referansındaki ödeme kimliği) aynen çalışır.
 *  - Elle dağıtım: bir banka hareketi birden fazla bildirime, bir bildirim birden fazla harekete bölüştürülür (çoktan çoğa).
 *    Elle dağıtılan hareket otomatik eşleşmeden çıkar (aynı para iki kez sayılmaz).
 *  - Hiçbir kayıt silinmez: geri alma "ters" kayıttır; denetim izi kalır.
 *  - Sonradan kesinti (kargo farkı, ceza, iade kesintisi…) bildirilen tutardan bankaya beklenen tutarı düşürür; açık farkın kaynağıdır.
 *  - Fazla dağıtım engellenir: hareketin dağıtılmamış bakiyesi ve bildirimin açık tutarı aşılamaz.
 * Kâr ≠ hakediş ≠ banka tahsilatı: bu dosya yalnız nakit tarafını hesaplar, satış kârını değiştirmez.
 */
import { odemeEslesmeleri, type EslesmeDurumu, type OdemeBildirimi, type OdemeEslesmesi } from './bankaEslesme';
import type { Finans, HakedisDagitim, HakedisKesinti, Tahsilat } from './finans';

export const bildirimAnahtari = (b: Pick<OdemeBildirimi, 'kanal' | 'kimlik'>) => b.kanal + ':' + b.kimlik;

type Kaynak = Pick<Finans, 'tahsilatlar' | 'hakedisDagitimlari' | 'hakedisKesintileri'>;

/** Geri alınmamış (ters kaydı olmayan) dağıtımlar ve kesintiler */
export function aktifKayitlar(f: Pick<Finans, 'hakedisDagitimlari' | 'hakedisKesintileri'>) {
  const tersDagitim = new Map(f.hakedisDagitimlari.filter((x) => x.tur === 'ters' && x.tersId).map((x) => [x.tersId!, x]));
  const tersKesinti = new Map(f.hakedisKesintileri.filter((x) => x.tur === 'ters' && x.tersId).map((x) => [x.tersId!, x]));
  return {
    dagitimlar: f.hakedisDagitimlari.filter((x) => x.tur === 'dagitim' && !tersDagitim.has(x.id)),
    kesintiler: f.hakedisKesintileri.filter((x) => x.tur !== 'ters' && !tersKesinti.has(x.id)),
    tersDagitim, tersKesinti,
  };
}

export type BildirimMutabakati = OdemeEslesmesi & {
  anahtar: string;
  /** Otomatik (referansla) eşleşen tutar */
  otomatik: number;
  /** Elle dağıtılan tutar (aktif) */
  elle: number;
  /** Sonradan kesinti toplamı (aktif) */
  kesinti: number;
  /** Bankaya beklenen = bildirilen − sonradan kesinti */
  beklenen: number;
  dagitimlar: (HakedisDagitim & { geriAlma?: HakedisDagitim })[];
  kesintiKayitlari: (HakedisKesinti & { geriAlma?: HakedisKesinti })[];
};
export type HareketBakiyesi = { tahsilat: Tahsilat; elle: number; serbest: number; otomatikBildirim?: string };

/**
 * Bildirimlerin mutabakatı: otomatik eşleşme + elle dağıtım + sonradan kesinti. `ek` verilirse (henüz kaydedilmemiş aday dağıtım)
 * sonuç onu da içerir: kaydetmeden önce fazla dağıtım denetimi aynı hesapla yapılır.
 */
export function mutabakatOzeti(f: Kaynak, bildirimler: OdemeBildirimi[], tahsilatlar: Tahsilat[] = f.tahsilatlar, ek?: Pick<HakedisDagitim, 'bildirim' | 'tahsilatId' | 'tutar'>) {
  const a = aktifKayitlar(f);
  const dagitimlar = ek ? [...a.dagitimlar, { ...ek, id: 'aday', kanal: 'trendyol', tur: 'dagitim', olusturma: '' } as HakedisDagitim] : a.dagitimlar;
  const elleHareket = new Set(dagitimlar.map((d) => d.tahsilatId));
  const oto = odemeEslesmeleri(bildirimler, tahsilatlar.filter((t) => !elleHareket.has(t.id)));
  const tumDagitim = f.hakedisDagitimlari;
  const satirlar: BildirimMutabakati[] = oto.satirlar.map((o) => {
    const anahtar = bildirimAnahtari(o);
    const elle = dagitimlar.filter((d) => d.bildirim === anahtar).reduce((t, d) => t + d.tutar, 0);
    const kesinti = a.kesintiler.filter((k) => k.bildirim === anahtar).reduce((t, k) => t + k.tutar, 0);
    const beklenen = o.tutar - kesinti;
    const gelen = o.gelen + elle;
    const kalan = beklenen - gelen;
    const kanitli = o.hareketler.length > 0 || elle > 0;
    const durum: EslesmeDurumu = kanitli ? (kalan === 0 ? 'eslesti' : kalan > 0 ? 'kismi' : 'fazla') : o.durum;
    return {
      ...o, anahtar, otomatik: o.gelen, elle, kesinti, beklenen, gelen, kalan, durum,
      dagitimlar: tumDagitim.filter((d) => d.tur === 'dagitim' && d.bildirim === anahtar).map((d) => ({ ...d, geriAlma: a.tersDagitim.get(d.id) })),
      kesintiKayitlari: f.hakedisKesintileri.filter((k) => k.tur !== 'ters' && k.bildirim === anahtar).map((k) => ({ ...k, geriAlma: a.tersKesinti.get(k.id) })),
    };
  });
  const otomatikSahibi = new Map<string, string>();
  for (const s of satirlar) for (const t of s.hareketler) otomatikSahibi.set(t.id, s.anahtar);
  const hareketler: HareketBakiyesi[] = tahsilatlar.map((t) => {
    const elle = dagitimlar.filter((d) => d.tahsilatId === t.id).reduce((s, d) => s + d.tutar, 0);
    return { tahsilat: t, elle, serbest: t.tutar - elle, otomatikBildirim: otomatikSahibi.get(t.id) };
  });
  return { satirlar, sahipsiz: oto.sahipsiz, hareketler };
}

/**
 * Elle dağıtım denetimi. Hata metni döner; geçerliyse undefined.
 * Kural: tutar > 0 · hareket ve bildirim aynı kanalın (ya da hareket "Diğer") · hareketin dağıtılmamış bakiyesi aşılmaz ·
 * bildirimin açık tutarı aşılmaz (fazla ödeme elle yaratılmaz).
 */
export function dagitimHatasi(f: Kaynak, bildirimler: OdemeBildirimi[], aday: Pick<HakedisDagitim, 'bildirim' | 'tahsilatId' | 'tutar'>): string | undefined {
  if (!Number.isSafeInteger(aday.tutar) || aday.tutar <= 0) return 'Dağıtılacak tutar sıfırdan büyük olmalı.';
  const b = bildirimler.find((x) => bildirimAnahtari(x) === aday.bildirim);
  if (!b) return 'Ödeme bildirimi bulunamadı. Sayfayı yenileyin.';
  const t = f.tahsilatlar.find((x) => x.id === aday.tahsilatId);
  if (!t) return 'Banka hareketi bulunamadı. Sayfayı yenileyin.';
  if (t.kanal !== b.kanal && t.kanal !== 'diger') return 'Farklı kanalın banka hareketi bu bildirime dağıtılamaz.';
  if (bildirimler.filter((x) => bildirimAnahtari(x) === aday.bildirim).length !== 1)
    return 'Aynı kimliği taşıyan birden fazla bildirim var. Dağıtmadan önce kayıtları inceleyin.';
  const hareket = mutabakatOzeti(f, bildirimler).hareketler.find((h) => h.tahsilat.id === t.id);
  if (hareket?.otomatikBildirim) return 'Banka hareketi referansla eşleşmiş. Tekrar dağıtılamaz.';
  const sonra = mutabakatOzeti(f, bildirimler, f.tahsilatlar, aday);
  const h = sonra.hareketler.find((x) => x.tahsilat.id === t.id)!;
  if (h.serbest < 0) return `Banka hareketinin dağıtılmamış bakiyesi yetersiz: en fazla ${tl(t.tutar - (h.elle - aday.tutar))} dağıtılabilir.`;
  const s = sonra.satirlar.find((x) => x.anahtar === aday.bildirim)!;
  if (s.kalan < 0) return `Bildirimin açık tutarı aşılıyor: en fazla ${tl(aday.tutar + s.kalan)} dağıtılabilir. Fazla tutar bankada serbest kalır.`;
  return undefined;
}

const tl = (k: number) => (k / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' TL';
