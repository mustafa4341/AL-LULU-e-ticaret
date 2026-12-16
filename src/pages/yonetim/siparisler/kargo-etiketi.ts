/**
 * Ortak kargo etiketi çıktısı (07.12.2026) — Faturalar, Hazırlık ve sipariş ekranlarının hepsi buraya bağlanır.
 *   ?id=…&id=…            sipariş anahtarları (web:AL…, trendyol-…, hepsiburada-…, trendyol:trendyol-…); en fazla ETIKET_SINIRI (100)
 *   &bicim=pdf (varsayılan) → gerçek 100×100 mm vektörel PDF, her etiket ayrı sayfa (&boy=10x15 → 100×150 mm)
 *   &bicim=zpl            → Trendyol'un orijinal ortak etiketi (TEX / Aras "Trendyol öder"), termal yazıcıya doğrudan
 *   &bicim=hb             → Hepsiburada'nın orijinal PDF etiketi (Aras / hepsiJET); birden çok koli ZIP
 * Etiket basılabilen her sipariş "basıldı" olarak işaretlenir (tekrar basım serbest, sayaç artar). Muhasebeci erişemez
 * (adres içerir; /yonetim/siparisler muhasebeci izni dışında). İptal ve yanlış paket eşleşmeleri lib/kargoEtiket.ts'de engellenir.
 */
import type { APIRoute } from 'astro';
import { magazaOku, siparisleriOku } from '../../../lib/depo';
import { etiketCiz, etiketPdf, gondericiBilgisi } from '../../../lib/etiketPdf';
import { ETIKET_SINIRI, canliEtiketKaynaklari, etiketAnahtari, kargoEtiketleriHazirla, type EtiketEngeli, type KargoEtiketi } from '../../../lib/kargoEtiket';
import { finansOku, kargoEtiketiBasildi } from '../../../lib/finansDepo';
import { dosyaYaniti } from '../../../lib/finansDisari';
import { zipOlustur } from '../../../lib/finansArsiv';
import { pazaryeriSiparisleriOku } from '../../../lib/pazaryeriDepo';
import { tyKargoEtiketi } from '../../../lib/trendyolApi';
import { HB_KOLI_NOTU, hbOrtakEtiketler } from '../../../lib/hepsiburadaApi';
import { PazaryeriApiHatasi } from '../../../lib/pazaryeriApi';

const metinYaniti = (durum: number, satirlar: string[]) => new Response(satirlar.join('\n'), {
  status: durum, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' },
});
const engelSatirlari = (e: EtiketEngeli[]) => e.map((x) => `• ${x.siparisNo}: ${x.neden}`);
const guvenli = (v: string) => v.replace(/[^A-Za-z0-9_-]/g, '_');

export const GET: APIRoute = async ({ url, locals }) => {
  const hamIdler = url.searchParams.getAll('id');
  const idler = [...new Set(hamIdler.map(etiketAnahtari).filter((x): x is string => !!x))];
  const bicim = url.searchParams.get('bicim') ?? 'pdf';
  const boy = url.searchParams.get('boy') === '10x15' ? '10x15' : '10x10';
  if (!idler.length) return metinYaniti(400, ['Etiket için sipariş seçin.']);
  if (idler.length > ETIKET_SINIRI) return metinYaniti(400, [`Tek seferde en fazla ${ETIKET_SINIRI} sipariş etiketi üretilir (${idler.length} seçildi). Seçimi bölerek yazdırın.`]);
  if (!['pdf', 'zpl', 'hb'].includes(bicim)) return metinYaniti(400, ['Geçersiz etiket biçimi.']);
  let veri;
  try { veri = await Promise.all([magazaOku(), siparisleriOku(true), pazaryeriSiparisleriOku()]); } catch {
    return metinYaniti(503, ['Siparişler okunamadı (veritabanı bağlantısı). Bu “sipariş yok” anlamına gelmez; birkaç dakika sonra yeniden deneyin.']);
  }
  const [magaza, web, py] = veri;
  const { etiketler, engeller } = await kargoEtiketleriHazirla(idler, canliEtiketKaynaklari(web, py));
  const basildi = (liste: KargoEtiketi[]) => kargoEtiketiBasildi(liste.map((e) => ({ anahtar: e.anahtar, barkod: e.barkod })), locals.rol)
    .catch((e) => console.error('[Etiket] basım kaydı yazılamadı', e));

  if (bicim === 'pdf') {
    if (!etiketler.length) return metinYaniti(409, ['Basılabilecek etiket yok:', ...engelSatirlari(engeller)]);
    const kayitlar = await finansOku().then((f) => f.kargoEtiketleri, () => ({} as Record<string, { sayi: number }>));
    const gonderici = gondericiBilgisi(magaza);
    let pdf: Buffer;
    try { pdf = etiketPdf(etiketler.map((e) => etiketCiz(e, gonderici, { boy, basimNo: (kayitlar[e.anahtar]?.sayi ?? 0) + 1 })), `Kargo etiketleri (${etiketler.length})`); }
    catch (e) { return metinYaniti(422, [e instanceof Error ? e.message : 'Etiket çizilemedi.']); }
    await basildi(etiketler);
    const ad = etiketler.length === 1 ? `kargo-etiketi-${guvenli(etiketler[0]!.siparisNo)}.pdf` : `kargo-etiketleri-${etiketler.length}.pdf`;
    const yanit = dosyaYaniti(pdf, 'application/pdf', ad, true);
    if (engeller.length) yanit.headers.set('X-Etiket-Engel', String(engeller.length));
    return yanit;
  }

  if (bicim === 'zpl') {
    const uygun = etiketler.filter((e) => e.orijinal === 'ty-zpl' && e.barkod);
    if (!uygun.length) return metinYaniti(409, ['Seçilenlerde Trendyol orijinal etiketi (TEX / Aras) yok. 100×100 PDF etiketini kullanın.', ...engelSatirlari(engeller)]);
    const zpl: string[] = []; const hata: string[] = []; const alinan: KargoEtiketi[] = [];
    for (const e of uygun) {
      try { zpl.push(...await tyKargoEtiketi(e.barkod!, e.kargoFirma)); alinan.push(e); }
      catch (x) { hata.push(`${e.siparisNo}: ${x instanceof PazaryeriApiHatasi ? x.message : 'Trendyol etiketi alınamadı.'}`); }
    }
    if (!zpl.length) return metinYaniti(502, ['Trendyol orijinal etiket vermedi:', ...hata]);
    await basildi(alinan);
    return new Response(zpl.join('\n'), { headers: {
      'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': `attachment; filename="trendyol-etiket-${alinan.length === 1 ? guvenli(alinan[0]!.barkod!) : alinan.length + '-paket'}.zpl"`,
      ...(hata.length ? { 'X-Etiket-Engel': String(hata.length) } : {}),
    } });
  }

  const uygun = etiketler.filter((e) => e.orijinal === 'hb-pdf' && e.paketNo);
  if (!uygun.length) return metinYaniti(409, ['Seçilenlerde Hepsiburada orijinal etiketi (Aras / hepsiJET) yok. 100×100 PDF etiketini kullanın.', ...engelSatirlari(engeller)]);
  const dosyalar: { ad: string; veri: Buffer }[] = []; const notlar: string[] = []; const alinan: KargoEtiketi[] = [];
  let cokKoli = false;
  for (const e of uygun) {
    try {
      const k = await hbOrtakEtiketler(e.paketNo!);
      for (const x of k) {
        if (x.veri) dosyalar.push({ ad: `hepsiburada-${guvenli(e.siparisNo)}-paket-${guvenli(x.paketNo)}-etiket-${x.sira}.pdf`, veri: x.veri });
        else notlar.push(`${e.siparisNo} paket ${x.paketNo}: ${x.hata}`);
      }
      if (k.length > 1) cokKoli = true;
      if (k.some((x) => x.veri)) alinan.push(e);
    } catch (x) { notlar.push(`${e.siparisNo}: ${x instanceof PazaryeriApiHatasi ? x.message : 'Hepsiburada etiketi alınamadı.'}`); }
  }
  if (!dosyalar.length) return metinYaniti(502, ['Hepsiburada orijinal etiket vermedi:', ...notlar]);
  await basildi(alinan);
  if (dosyalar.length === 1 && !notlar.length) return dosyaYaniti(dosyalar[0]!.veri, 'application/pdf', dosyalar[0]!.ad, true);
  const zip = zipOlustur([...dosyalar, { ad: 'NOTLAR.txt', veri: Buffer.from('﻿' + [`${dosyalar.length} koli etiketi alındı.`, ...(cokKoli ? [HB_KOLI_NOTU] : []), ...notlar].join('\r\n'), 'utf8') }], true);
  return dosyaYaniti(zip, 'application/zip', `hepsiburada-etiketleri-${alinan.length}.zip`);
};
