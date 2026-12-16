import { urunListeFiltresi } from '../../../lib/urunListeFiltresi';
import type { APIRoute } from 'astro';
import { magazaOku } from '../../../lib/depo';
import { csvOlustur } from '../../../lib/finansArsiv';
import { dosyaYaniti, xlsxOlustur } from '../../../lib/finansDisari';
import { finansOku } from '../../../lib/finansDepo';
import { envanterAyarlariOku, sonKargoFirmalari } from '../../../lib/pazaryeriDepo';
import { topluSablon } from '../../../lib/topluGuncelleme';

/** Toplu fiyat/stok şablonu: tüm ürünler güncel değerleriyle (?bicim=csv → CSV, varsayılan Excel; ?urun=a,b → yalnız bu ürünler) */
export const GET: APIRoute = async ({ url }) => {
  const [m, a, f, firmalar] = await Promise.all([magazaOku(), envanterAyarlariOku(), finansOku(), sonKargoFirmalari().catch(() => ({}))]);
  const secili = new Set((url.searchParams.get('urun') ?? '').split(',').filter(Boolean));
  const urunler = secili.size ? m.urunler.filter(u => secili.has(u.id))
    : url.searchParams.get('kapsam') === 'filtre' ? m.urunler.filter(urunListeFiltresi(url.searchParams, a)) : m.urunler;
  const tablo = topluSablon({ ...m, urunler }, a, f, firmalar);
  const gun = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' });
  if (url.searchParams.get('bicim') === 'csv') return dosyaYaniti(csvOlustur(tablo), 'text/csv; charset=utf-8', `urunler-fiyat-stok-${gun}.csv`);
  return dosyaYaniti(xlsxOlustur([{ ad: 'Ürünler', satirlar: tablo }]), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', `urunler-fiyat-stok-${gun}.xlsx`);
};
