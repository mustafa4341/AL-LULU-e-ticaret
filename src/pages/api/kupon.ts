import type { APIRoute } from 'astro';
import { istemciIp, sinirAsildi } from '../../lib/guvenlik';
import { magazaOku } from '../../lib/depo';
import { kuponKoduTemizle } from '../../lib/fiyat';
import { KuponSema } from '../../lib/sema';

const yanit = (veri: unknown, status = 200) =>
  Response.json(veri, { status, headers: { 'Cache-Control': 'no-store' } });

export const POST: APIRoute = async ({ request, clientAddress }) => {
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') {
    return yanit({ hata: 'Geçersiz istek.' }, 415);
  }
  if (await sinirAsildi('kupon', istemciIp(request, clientAddress))) {
    return yanit({ hata: 'Çok fazla deneme yaptınız. Biraz sonra tekrar deneyin.' }, 429);
  }
  const metin = await request.text().catch(() => '');
  if (metin.length > 256) return yanit({ hata: 'Geçersiz istek.' }, 413);
  let girdi: unknown;
  try { girdi = JSON.parse(metin)?.kod; } catch { return yanit({ hata: 'Geçersiz istek.' }, 400); }
  const kod = KuponSema.shape.kod.safeParse(typeof girdi === 'string' ? kuponKoduTemizle(girdi) : undefined);
  const kupon = kod.success && (await magazaOku(true)).site.kuponlar?.find(k => k.aktif && k.kod === kod.data);
  return kupon ? yanit(kupon) : yanit({ hata: 'Kupon kodu geçersiz veya kullanıma kapalı.' }, 400);
};
