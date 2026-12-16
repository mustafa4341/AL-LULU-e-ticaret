import type { APIRoute } from 'astro';
import { magazaOku } from '../../../lib/depo';
import { BOS_URUN, urunKodCakismasi } from '../../../lib/yonetimUrun';

/**
 * Ürün formunda SKU / barkod çakışmasını yazarken denetler (4.3). Kaydetme yine sunucuda aynı kuralla (urunKodCakismasi) denetlenir;
 * bu uç yalnız okur, hiçbir şey yazmaz. ?sku=…&barkod=…&haric=<ürün kimliği>
 */
export const GET: APIRoute = async ({ url }) => {
  const sku = (url.searchParams.get('sku') ?? '').trim().slice(0, 80);
  const barkod = (url.searchParams.get('barkod') ?? '').trim().slice(0, 40);
  const haric = url.searchParams.get('haric') ?? '';
  const m = await magazaOku();
  const onceki = haric ? m.urunler.find((u) => u.id === haric) : undefined;
  const aday = { ...structuredClone(BOS_URUN), durum: onceki?.durum ?? BOS_URUN.durum, sku, teknik: barkod ? [['Barkod (EAN)', barkod]] as [string, string][] : [] };
  const cakisan = urunKodCakismasi(aday, m.urunler, onceki);
  return new Response(JSON.stringify(cakisan ? { cakisma: { id: cakisan.id, ad: `${cakisan.marka} ${cakisan.kisaAd}`.trim(), sku: cakisan.sku } } : { cakisma: null }), {
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
};
