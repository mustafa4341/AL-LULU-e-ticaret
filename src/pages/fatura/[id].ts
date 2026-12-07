import type { APIRoute } from 'astro';
import { faturaImzasiGecerli } from '../../lib/faturaBaglantisi';
import { faturaEki, faturaGibHtmlOku, finansOku } from '../../lib/finansDepo';

/*
 * İmzalı fatura bağlantısı (bkz. lib/faturaBaglantisi.ts). Hepsiburada ve Trendyol müşteriye faturayı bu adresten gösterir.
 * İptal edilmemiş faturanın PDF'i; PDF yoksa GİB portalının kendi fatura görüntüsü (HTML, 07.12.2026). HTML, sitenin kökeninden
 * yalıtılmış (CSP sandbox, allow-same-origin yok) ve dışarı bağlantı kuramaz biçimde sunulur. Arama motorlarına kapalı, önbelleğe alınmaz.
 */
const bulunamadi = () => new Response('Bulunamadı', { status: 404, headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });
const ortak = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };

export const GET: APIRoute = async ({ params, url }) => {
  const id = params.id ?? '';
  const imza = url.searchParams.get('i') ?? '';
  if (!faturaImzasiGecerli(id, imza)) return bulunamadi();
  const ek = await faturaEki(id).catch(() => undefined);
  if (ek && !ek.kayit.iptal && ek.kayit.ek?.tur === 'application/pdf') {
    const ad = ('fatura-' + ek.kayit.no).replace(/[^A-Za-z0-9_-]/g, '_');
    return new Response(new Uint8Array(ek.veri), { headers: { ...ortak, 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${ad}.pdf"` } });
  }
  const k = ek?.kayit ?? (await finansOku().catch(() => undefined))?.faturalar.find((x) => x.id === id);
  if (!k || k.iptal || !k.belge?.portalHtmlSha256) return bulunamadi();
  const html = await faturaGibHtmlOku(k).catch(() => undefined);
  if (!html) return bulunamadi();
  return new Response(new Uint8Array(html), { headers: {
    ...ortak, 'Content-Type': 'text/html; charset=utf-8',
    // GİB görüntüsündeki karekod betiği çalışabilir ama sayfa sitenin kökeninde değildir; çerez, depolama ve ağ erişimi yoktur
    'Content-Security-Policy': "sandbox allow-scripts allow-modals; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'",
  } });
};

export const HEAD: APIRoute = async (ctx) => {
  const r = await GET(ctx);
  return new Response(null, { status: r.status, headers: r.headers });
};
