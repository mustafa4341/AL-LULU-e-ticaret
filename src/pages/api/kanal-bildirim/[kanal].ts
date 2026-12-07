import { timingSafeEqual } from 'node:crypto';
import type { APIRoute } from 'astro';
import { arkaPlanda } from '../../../lib/arkaPlan';
import { bildirimAnahtari } from '../../../lib/pazaryeriApi';
import { envanterAyarlariGuncelle } from '../../../lib/pazaryeriDepo';
import { bildirimEkle, bildirimOlayi, govdeOku } from '../../../lib/kanalBildirim';
import { bildirimSenkronTetikle } from '../../../lib/pazaryeriSenkron';

export const prerender = false;
const headers = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' };
const KANAL = { ty: 'trendyol' } as const;

/**
 * Anlık sipariş bildirimi (webhook). Trendyol sipariş paketi oluştuğunda/durumu değiştiğinde bu adrese POST atar
 * ("x-api-key" başlığıyla). Gövdeye güvenilmez ve saklanmaz (kişisel veri içerir): bildirim yalnız tetikleyicidir,
 * sipariş resmî API'den (aynı 5 dakikalık eşitleme yoluyla) çekilir. Yalnız paket numarası ve durum, iş takibi için kaydedilir
 * (kanalBildirim.ts): olay ancak ondan sonra başlayan başarılı bir çekimle kapanır, kilit doluysa kaybolmaz. Aynı bildirim birden
 * çok kez gelebilir; tek olay sayılır. Olay kaydedilemezse 503 dönülür, kanal bildirimi yeniden gönderir.
 */
export const POST: APIRoute = async ({ request, params }) => {
  const kanal = KANAL[params.kanal as keyof typeof KANAL];
  const beklenen = kanal ? bildirimAnahtari(kanal) : undefined;
  if (!kanal || !beklenen) return new Response(null, { status: 404, headers });
  const gelen = Buffer.from(request.headers.get('x-api-key') ?? '');
  const anahtar = Buffer.from(beklenen);
  if (gelen.length !== anahtar.length || !timingSafeEqual(gelen, anahtar)) return new Response(null, { status: 401, headers });
  const govde = await govdeOku(request).catch(() => '');
  if (govde === undefined) return new Response(null, { status: 413, headers });
  const olay = bildirimOlayi(govde);
  try {
    await envanterAyarlariGuncelle((a) => bildirimEkle(a.kanallar[kanal].bildirim, olay));
  } catch {
    console.error('[kanal bildirimi] olay kaydedilemedi');
    return Response.json({ durum: 'tekrar' }, { status: 503, headers: { ...headers, 'Retry-After': '30' } });
  }

  arkaPlanda(bildirimSenkronTetikle(), 'kanal bildirimi');
  return Response.json({ durum: 'alindi' }, { headers });
};

export const ALL: APIRoute = () => new Response(null, { status: 405, headers: { ...headers, Allow: 'POST' } });
