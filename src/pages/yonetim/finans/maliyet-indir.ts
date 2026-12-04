import type { APIRoute } from 'astro';
import { magazaOku, siparisleriOku } from '../../../lib/depo';
import { finansGunu } from '../../../lib/finans';
import { csvOlustur } from '../../../lib/finansArsiv';
import { finansOku } from '../../../lib/finansDepo';
import { dosyaYaniti, xlsxOlustur } from '../../../lib/finansDisari';
import { envanterAyarlariOku, pazaryeriSiparisleriOku } from '../../../lib/pazaryeriDepo';
import { satisDefteri } from '../../../lib/satisDefteri';
import { maliyetSablonu } from '../../../lib/topluMaliyet';

/** Toplu alış maliyeti ve maliyet geçmişi şablonu (.xlsx veya ?bicim=csv) */
export const GET: APIRoute = async ({ url }) => {
  const [magaza, finans, web, py, envanter] = await Promise.all([
    magazaOku(),
    finansOku(),
    siparisleriOku().catch(() => []),
    pazaryeriSiparisleriOku().catch(() => []),
    envanterAyarlariOku().catch(() => undefined),
  ]);
  const defter = satisDefteri({ webSiparisleri: web, pazaryeriSiparisleri: py, magaza, finans, envanter });
  const eksikIlkGun = new Map<string, string>();
  for (const r of defter) {
    if (r.tur !== 'satis' || r.maliyetKaynagi !== 'eksik' || !r.urunId) continue;
    const mevcut = eksikIlkGun.get(r.urunId);
    if (!mevcut || r.gun < mevcut) eksikIlkGun.set(r.urunId, r.gun);
  }
  const tablo = maliyetSablonu(magaza, finans, eksikIlkGun);
  const gun = finansGunu();
  if (url.searchParams.get('bicim') === 'csv') {
    return dosyaYaniti(csvOlustur(tablo), 'text/csv; charset=utf-8', `alis-maliyeti-sablonu-${gun}.csv`);
  }
  return dosyaYaniti(
    xlsxOlustur([{ ad: 'Alış Maliyetleri', satirlar: tablo }]),
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    `alis-maliyeti-sablonu-${gun}.xlsx`,
  );
};
