import { magazaOku } from './depo';
import { paraOku, type HbUrunAyar } from './finans';
import { hbUrunKaydet } from './finansDepo';
import { metin } from './form';
import { hbKategori } from './hepsiburadaTarife';

/** "3,5" → 3.5 ; boşsa undefined */
export const ondalik = (v: string | null) => {
  const s = (v ?? '').trim().replace(/\s/g, '').replace(',', '.');
  if (!s) return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
};
export const yuzdeBp = (v: string | null) => { const n = ondalik(v); return n === undefined || Number.isNaN(n) ? undefined : Math.round(n * 100); };
export const tlKurus = (v: string | null) => { const s = (v ?? '').trim(); return s ? paraOku(s) : undefined; };

export const hbHesapAlanlari = ['urun', 'fiyat', 'kategori', 'oran', 'desi', 'kdv', 'maliyet', 'hedef'] as const;
export const hbHesapParametreleri = (f: FormData) => new URLSearchParams(hbHesapAlanlari.flatMap((k) => {
  const deger = metin(f, k);
  return deger ? [[k, deger]] : [];
}));

export async function hbUrunHesapAyariniKaydet(f: FormData): Promise<void> {
  const urunId = metin(f, 'urun');
  const m = await magazaOku();
  if (!m.urunler.some((u) => u.id === urunId)) throw new Error('Kaydetmek için listeden bir ürün seçin.');
  const desi = ondalik(metin(f, 'desi'));
  if (desi === undefined || Number.isNaN(desi) || desi < 0 || desi > 4500) throw new Error('Desi 0 ile 4500 arasında olmalı.');
  const kategori = metin(f, 'kategori');
  const oran = yuzdeBp(metin(f, 'oran'));
  if (kategori !== 'elle' && !hbKategori(kategori)) throw new Error('Hepsiburada kategorisini seçin.');
  if (kategori === 'elle' && (oran === undefined || Number.isNaN(oran) || oran <= 0 || oran > 5000)) throw new Error('Komisyon oranını % olarak girin.');
  const kdv = Number(metin(f, 'kdv'));
  if (![0, 1, 10, 20].includes(kdv)) throw new Error('Ürün KDV oranını seçin.');
  const ayar: HbUrunAyar = { kategori, desi, kdv, maliyet: tlKurus(metin(f, 'maliyet')), oranBp: kategori === 'elle' ? oran : undefined };
  await hbUrunKaydet(urunId, ayar);
}
