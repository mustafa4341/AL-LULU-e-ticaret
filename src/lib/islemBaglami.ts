/**
 * İşlemi kim başlattı? (stok hareket defteri için — QA02-014). Panel isteği, zamanlayıcı, webhook ve ödeme bildirimi kendi adını
 * taşır; veritabanı istemcisi bunu "x-islem-yapan" başlığıyla gönderir, stok tetikleyicisi deftere yazar. Kişisel veri taşımaz.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

const baglam = new AsyncLocalStorage<{ yapan: string }>();

/** Verilen işi "yapan" adıyla çalıştırır (yalnız ASCII harf, rakam, iki nokta, tire). */
export const islemOlarak = <T>(yapan: string, is: () => T): T => baglam.run({ yapan: yapan.replace(/[^A-Za-z0-9:._-]/g, '').slice(0, 60) }, is);

export function islemBasliklari(): Record<string, string> {
  return {
    'x-islem-yapan': baglam.getStore()?.yapan ?? 'sistem',
    'x-islem-ortam': process.env.VERCEL_ENV ?? (process.env.VERCEL ? 'vercel' : 'yerel'),
  };
}
