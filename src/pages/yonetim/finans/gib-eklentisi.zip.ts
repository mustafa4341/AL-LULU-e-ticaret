/**
 * GİB aktarım eklentisinin (araclar/gib-eklentisi) kurulum ZIP'i — panelde "eklenti kurulu değil" uyarısındaki indirme bağlantısı (QA-05).
 * Dosyalar derlemede pakete gömülür; yalnız mağaza yöneticisi indirebilir. Eklenti GİB şifresi ya da çerez izni istemez
 * (manifest: yalnız GİB portalı ve panelin Faturalar sayfası).
 */
import type { APIRoute } from 'astro';
import { zipOlustur } from '../../../lib/finansArsiv';

const dosyalar = import.meta.glob('../../../../araclar/gib-eklentisi/*', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const surum = (() => { try { return String(JSON.parse(Object.entries(dosyalar).find(([y]) => y.endsWith('manifest.json'))?.[1] ?? '{}').version ?? ''); } catch { return ''; } })();

export const GET: APIRoute = ({ locals }) => {
  if (locals.rol !== 'yonetici') return new Response('Bu dosyayı yalnız mağaza yöneticisi indirebilir.', { status: 403 });
  const liste = Object.entries(dosyalar)
    .map(([yol, metin]) => ({ ad: 'al-lulu-gib-eklentisi/' + yol.split('/').pop(), veri: Buffer.from(metin, 'utf8') }))
    .sort((a, b) => a.ad.localeCompare(b.ad));
  if (!liste.some((x) => x.ad.endsWith('/manifest.json'))) return new Response('Eklenti dosyaları pakette bulunamadı.', { status: 500 });
  return new Response(new Uint8Array(zipOlustur(liste, true)), {
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="al-lulu-gib-eklentisi${surum ? '-' + surum : ''}.zip"`,
      'Cache-Control': 'no-store',
    },
  });
};
