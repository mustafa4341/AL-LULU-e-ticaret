/**
 * İstek kapsamlı okuma önbelleği (OPT-05 / P0-3, 07.12.2026).
 *
 * Aynı panel sayfası açılırken menü rozeti ve sayfa gövdesi aynı kaydı (kanal ayarları ~584 KB, finans ~131 KB) iki kez okuyordu.
 * Bu önbellek YALNIZ TEK İSTEK boyunca yaşar (AsyncLocalStorage): istek bitince yok olur, başka isteğe/kullanıcıya geçmez.
 *  - Yalnız panelin GET isteklerinde açılır (middleware); POST ve zamanlayıcı her zaman taze okur.
 *  - Her çağırana ayrı kopya verilir (structuredClone): bir yerin değiştirdiği nesne diğerini etkilemez.
 *  - Aynı istekte yazma olursa ilgili kayıt hemen silinir (sonraki okuma taze).
 * Eski stok/fiyat gösterme riski: istek içindeki birkaç milisaniyelik aralıkla sınırlı; vitrin ve ödeme bunu kullanmaz.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

type Depo = Map<string, Promise<unknown>>;
const als = new AsyncLocalStorage<Depo>();

/** İstek kapsamını açar (middleware) */
export function istekKapsami<T>(fn: () => T): T {
  return als.run(new Map(), fn);
}

/** Kapsam açıksa aynı anahtar bir kez okunur; her çağırana `kopya` ile ayrı nesne döner. Kapsam yoksa doğrudan okur. */
export function istekIcinde<T>(anahtar: string, oku: () => Promise<T>, kopya: (x: T) => T = (x) => structuredClone(x)): Promise<T> {
  const depo = als.getStore();
  if (!depo) return oku();
  let p = depo.get(anahtar) as Promise<T> | undefined;
  if (!p) {
    p = oku();
    depo.set(anahtar, p);
    // Hata önbellekte kalmaz: sonraki okuma yeniden dener
    p.catch(() => { if (depo.get(anahtar) === p) depo.delete(anahtar); });
  }
  return p.then(kopya);
}

/** Yazmadan sonra (ya da yazma işleminin içinde okumadan önce) ilgili kaydı siler */
export function istekOnbellegiSil(anahtar: string): void {
  als.getStore()?.delete(anahtar);
}

/** Test/ölçüm: açık kapsamda kaç kayıt var */
export const istekOnbellegiBoyutu = () => als.getStore()?.size;
