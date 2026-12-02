/**
 * Yayındaki sürüm ve veritabanı şema sürümü (QA02-005). Yalnız yönetim panelinde gösterilir; gizli değer içermez.
 * Bilgi yoksa uydurulmaz: "doğrulanamadı" yazılır.
 */
import paket from '../../package.json';
import { supabaseIstemci } from './depo';
import { FINANS_SEMA_SURUMU } from './finans';

/** Bu uygulama sürümünün ihtiyaç duyduğu son migration */
export const GEREKLI_SEMA = 20261202105000;
/** Havale rezervasyonu bu migration ile gelir */
const HAVALE_SEMASI = 20261202102000;

export type SemaBilgisi = { surum: number; ad?: string; uyumlu: boolean; havale: boolean };
let onbellek: { zaman: number; veri: SemaBilgisi | undefined } | undefined;

/** Veritabanının bildirdiği şema sürümü. Fonksiyon yoksa (eski veritabanı) ya da okunamazsa undefined. */
export async function semaSurumu(): Promise<SemaBilgisi | undefined> {
  if (onbellek && Date.now() - onbellek.zaman < 60_000) return onbellek.veri;
  const sb = supabaseIstemci();
  if (!sb) return undefined;
  const { data, error } = await sb.rpc('sema_surumu');
  const ham = !error && data && typeof data === 'object' && !Array.isArray(data) ? data as { surum?: unknown; ad?: unknown } : undefined;
  const surum = Number(ham?.surum);
  const veri = ham && Number.isSafeInteger(surum)
    ? { surum, ad: typeof ham.ad === 'string' ? ham.ad : undefined, uyumlu: surum >= GEREKLI_SEMA, havale: surum >= HAVALE_SEMASI } : undefined;
  // Geçici okuma hatası önbelleğe alınmaz
  if (veri || error?.code === 'PGRST202') onbellek = { zaman: Date.now(), veri };
  return veri;
}

export type SurumBilgisi = {
  uygulama: string; commit?: string; dal?: string; derleme?: string; ortam: string; bolge?: string; finansSemasi: number;
};

declare const __DERLEME_ZAMANI__: string | undefined;
declare const __DERLEME_COMMIT__: string | undefined;

export function surumBilgisi(): SurumBilgisi {
  const commit = process.env.VERCEL_GIT_COMMIT_SHA ?? (typeof __DERLEME_COMMIT__ === 'string' ? __DERLEME_COMMIT__ : undefined);
  return {
    uygulama: paket.version,
    commit: commit && /^[0-9a-f]{7,40}$/.test(commit) ? commit.slice(0, 7) : undefined,
    dal: process.env.VERCEL_GIT_COMMIT_REF,
    derleme: typeof __DERLEME_ZAMANI__ === 'string' ? __DERLEME_ZAMANI__ : undefined,
    ortam: process.env.VERCEL_ENV ?? (process.env.VERCEL ? 'vercel' : 'yerel'),
    bolge: process.env.VERCEL_REGION,
    finansSemasi: FINANS_SEMA_SURUMU,
  };
}
