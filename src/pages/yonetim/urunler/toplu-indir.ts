import type { APIRoute } from 'astro';
import { magazaOku } from '../../../lib/depo';
import { csvOlustur } from '../../../lib/finansArsiv';
import { dosyaYaniti, xlsxOlustur } from '../../../lib/finansDisari';
import { finansOku } from '../../../lib/finansDepo';
import { envanterAyarlariOku, sonKargoFirmalari } from '../../../lib/pazaryeriDepo';
import { topluSablon } from '../../../lib/topluGuncelleme';

/** Toplu fiyat/stok şablonu: tüm ürünler güncel değerleriyle (?bicim=csv → CSV, varsayılan Excel) */
export const GET: APIRoute = async ({ url }) => {
  const [m, a, f, firmalar] = await Promise.all([magazaOku(), envanterAyarlariOku(), finansOku(), sonKargoFirmalari().catch(() => ({}))]);
  const tablo = topluSablon(m, a, f, firmalar);
  const gun = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' });
  if (url.searchParams.get('bicim') === 'csv') return dosyaYaniti(csvOlustur(tablo), 'text/csv; charset=utf-8', `urunler-fiyat-stok-${gun}.csv`);
  return dosyaYaniti(xlsxOlustur([{ ad: 'Ürünler', satirlar: tablo }]), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', `urunler-fiyat-stok-${gun}.xlsx`);
};
