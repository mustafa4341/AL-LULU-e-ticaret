import type { KanalPanelVerisi } from './kanalPanel';
import { KANALLAR, KANAL_LISTESI, ilanBulunamadi, stokOnayiBekliyor, type Kanal } from './pazaryeri';
import { urunGtin } from './urunKimlik';
import type { Urun } from './sema';

export const KAYNAK = { web: 'Web sitesi', ...KANALLAR };
export const DURUM = {
  bagli: ['Eşleşti', 'yesil'], web: ['Yayında', 'yesil'], kapali: ['Kapalı', 'gri'],
  bekliyor: ['Onay bekliyor', 'mavi'], sorun: ['İncele', 'kirmizi'], fark: ['Stok farkı', 'turuncu'],
} as const;
export type IlanKaynagi = Kanal | 'web';
export interface Ilan {
  u: Urun; kanal: IlanKaynagi; kod: string; ek?: boolean;
  stok?: number; hedef?: number; fiyat?: number; fiyatNotu?: string;
  tarih?: string; durum: keyof typeof DURUM; not: string;
}
/** Kanal API'sine istek atmaz. Eşleşme, kanalın yayını onayladığı anlamına gelmez. */
export function ilanListesi(v: KanalPanelVerisi) {
  const satirlar: Ilan[] = [];
  for (const u of v.urunler) {
    if (u.durum === 'yayinda') {
      const bakim = v.magaza.site.tadilat.aktif;
      satirlar.push({ u, kanal: 'web', kod: u.sku || u.id, stok: u.stok, fiyat: u.fiyat, fiyatNotu: 'Liste fiyatı',
        durum: bakim ? 'kapali' : 'web', not: bakim ? 'Mağaza bakımda' : 'Ortak depo' });
    }
    if (!v.depoHazir) continue;
    for (const kanal of KANAL_LISTESI) {
      const k = v.ayar.kanallar[kanal];
      const e = k.urunler[u.id];
      if (!e?.kod) continue;
      const hedef = v.hedefStok(kanal, u.id);
      for (const ilan of [e, ...(e.ekIlanlar ?? [])]) {
        const ek = ilan !== e;
        const stok = ek ? ilan.bildirilen : e.disStok?.stok ?? e.bildirilen;
        const satir: Ilan = { u, kanal, ek, kod: ilan.kod!, stok, hedef: ilan.satista ? hedef : 0, tarih: ilan.tarih,
          fiyat: ek ? undefined : e.kanalFiyat ?? e.fiyat,
          fiyatNotu: ek ? undefined : e.kanalFiyat !== undefined ? 'Son okuma' : e.fiyat !== undefined ? 'Gönderilen' : undefined,
          durum: 'bagli', not: ek ? 'Ek ilan' : 'Ortak stok' };
        if (!ek && e.fiyatHata) Object.assign(satir, { durum: 'sorun', not: 'Fiyat reddedildi' });
        else if (e.kaldir || stokOnayiBekliyor(k, u.id, ilan.kod) || (!ek && e.fiyatIstek))
          Object.assign(satir, { durum: 'bekliyor', not: e.kaldir ? 'Kaldırılıyor' : !ek && e.fiyatIstek ? 'Fiyat onayı' : 'Stok onayı' });
        else if (!ilan.satista) Object.assign(satir, { durum: 'kapali', not: 'Satışa kapalı' });
        else if (ilanBulunamadi(k, ilan)) Object.assign(satir, { durum: 'sorun', not: 'İlan bulunamadı' });
        else if (!ek && e.disStok) Object.assign(satir, { durum: 'fark', not: 'Kanalda değişti' });
        else if (stok !== undefined && hedef !== undefined && hedef !== stok)
          Object.assign(satir, { durum: 'fark', not: 'Hedef ' + hedef + ' adet' });
        else if (stok === undefined || hedef === undefined) satir.not = 'Stok doğrulanamadı';
        satirlar.push(satir);
      }
    }
  }
  return satirlar;
}

import { aramaMetni } from './kanalArama';
export function ilanFiltrele(liste: Ilan[], q: URLSearchParams) {
  const ara = aramaMetni((q.get('ara') ?? '').slice(0, 120));
  const marka = q.get('marka');
  const kategori = q.get('kategori');
  const kanal = q.get('kanal');
  const durum = q.get('durum');
  const bulunan = liste.filter(({u, kod}) => (!marka || marka === u.marka) && (!kategori || u.kategoriler.includes(kategori))
    && (!ara || aramaMetni([u.ad, u.kisaAd, u.sku, u.marka, urunGtin(u), kod].join(' ')).includes(ara)));
  const alt = bulunan.filter(s => !kanal || kanal === s.kanal);
  const sonuc = alt.filter(s => !durum || s.durum === durum);
  const boyut = [10, 20, 50].find(n => n === Number(q.get('boyut'))) ?? 20;
  const sayfa = Math.max(1, Math.min(Math.ceil(sonuc.length / boyut), Math.trunc(Number(q.get('sayfa'))) || 1));
  const say = (d: string) => alt.filter(s => s.durum === d).length;
  const satirlar = sonuc.slice((sayfa - 1) * boyut, sayfa * boyut);
  return { bulunan, alt, sonuc, boyut, sayfa, say, satirlar };
}
