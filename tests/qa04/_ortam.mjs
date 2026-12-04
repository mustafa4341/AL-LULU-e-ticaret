/**
 * QA-04 ortak test ortamı (04.12.2026).
 * - Canlı servis anahtarlarını süreçten SİLER (Supabase, Trendyol, Hepsiburada, PayTR, SMTP…): testler canlıya erişemez.
 * - Kayıtlar geçici klasöre yazılır (VERI_KLASORU), saat dilimi sabittir.
 * - Dış ağ isteği varsayılan olarak ENGELLENİR: global fetch yalnız 127.0.0.1/localhost'a izin verir; test kendi taklidini kurabilir.
 * - Rastgele testler için tohumlu üretici (QA04_TOHUM ile yeniden üretilir; tohum her çalıştırmada yazdırılır).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const CANLI_ANAHTAR = /^(SUPABASE|TRENDYOL|HEPSIBURADA|PAYTR|SMTP|CRON|ZAMANLAYICI|PAZARYERI|YONETIM|OTURUM|MUHASEBECI|VERCEL|DIS_SERVIS|ILK_KURULUM|GTM|GOOGLE|GA4|SIPARIS_BILDIRIM|EPOSTA)/;
for (const k of Object.keys(process.env)) if (CANLI_ANAHTAR.test(k)) delete process.env[k];
export const VERI = fs.mkdtempSync(path.join(os.tmpdir(), 'qa04-'));
process.env.VERI_KLASORU = VERI;
process.env.TZ = 'Europe/Istanbul';

/** Ağ kalkanı: yerel adresler dışındaki her istek hata verir ve kaydedilir (canlı API'ye yanlışlıkla çıkılamaz) */
export const disIstekler = [];
const asilFetch = globalThis.fetch;
globalThis.fetch = async (girdi, init) => {
  const url = new URL(typeof girdi === 'string' ? girdi : girdi instanceof URL ? girdi.href : girdi.url);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
    disIstekler.push(url.origin + url.pathname);
    throw new TypeError(`QA-04 ağ kalkanı: dış istek engellendi (${url.hostname})`);
  }
  return asilFetch(girdi, init);
};

export const KOK = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(pathToFileURL(path.join(KOK, 'package.json')).href);
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
export const vite = await createServer({ root: KOK, logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
export const yukle = (p) => vite.ssrLoadModule(p);

let gecen = 0; let kalan = 0;
const sonuclar = [];
export async function test(kimlik, ad, fn) {
  const t0 = Date.now();
  try { await fn(); gecen++; sonuclar.push({ kimlik, ad, durum: 'PASS', ms: Date.now() - t0 }); console.log(`  PASS  ${kimlik} ${ad}`); }
  catch (e) { kalan++; sonuclar.push({ kimlik, ad, durum: 'FAIL', ms: Date.now() - t0, hata: String(e?.message ?? e).slice(0, 400) }); console.error(`  FAIL  ${kimlik} ${ad}\n        → ${e?.stack ?? e}`); }
}

/** mulberry32: küçük, tohumlu, deterministik üretici */
export function uretici(tohum) {
  let a = tohum >>> 0;
  const r = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { r, tam: (min, max) => min + Math.floor(r() * (max - min + 1)), sec: (dizi) => dizi[Math.floor(r() * dizi.length)] };
}
export const TOHUM = Number(process.env.QA04_TOHUM ?? 20261204);

/** Sonuç: konsola özet + (QA04_SONUC_KLASORU varsa) JSON kanıt dosyası; başarısızlıkta çıkış kodu 1 */
export async function bitir(paket) {
  await vite.close();
  const ozet = { paket, tarih: new Date().toISOString(), tohum: TOHUM, gecen, kalan, disIstekEngellenen: disIstekler.length, sonuclar };
  if (process.env.QA04_SONUC_KLASORU) {
    fs.mkdirSync(process.env.QA04_SONUC_KLASORU, { recursive: true });
    fs.writeFileSync(path.join(process.env.QA04_SONUC_KLASORU, paket + '.json'), JSON.stringify(ozet, null, 2));
  }
  console.log(`\n${paket}: ${gecen} geçti, ${kalan} kaldı (tohum ${TOHUM}${disIstekler.length ? `, engellenen dış istek ${disIstekler.length}` : ''})`);
  process.exit(kalan ? 1 : 0);
}
export { assert };
