/**
 * İndirim referansı denetimi (P0, 14.12.2026): üstü çizili fiyatın kayıtlı fiyat geçmişiyle uyuşup uyuşmadığı.
 * YALNIZ okur ve gösterir; vitrindeki fiyat kuralını (lib/katalog.ts fiyatBilgisi) değiştirmez, hukuki onay yerine geçmez.
 */
import { oncekiFiyat, YASAL_INDIRIM_GUN } from './fiyat';
import type { Urun } from './sema';

export type IndirimSonucu = { durum: 'uygun' | 'incele' | 'gosterilmiyor'; ad: string; aciklama: string; gosterilen?: number; kayitli?: number; kaynak: 'gecmis' | 'elle' };

/** Kampanyası olmayan üründe undefined. Doğrulanmamış kayıt, kendinden önceki geçmişi geçersiz kılar (katalogla aynı kural). */
export function indirimDenetimi(u: Pick<Urun, 'fiyat' | 'kampanya' | 'fiyatGecmisi'>): IndirimSonucu | undefined {
  if (!u.kampanya) return undefined;
  const gecmis: Urun['fiyatGecmisi'] = [];
  for (const k of u.fiyatGecmisi) { if (k.dogrulandi) gecmis.push(k); else gecmis.length = 0; }
  const kayitli = oncekiFiyat(gecmis, u.kampanya.baslangic, YASAL_INDIRIM_GUN, u.fiyat);
  const elle = u.kampanya.oncekiFiyat && u.kampanya.oncekiFiyat > u.fiyat ? u.kampanya.oncekiFiyat : undefined;
  if (!elle) {
    return kayitli
      ? { durum: 'uygun', ad: 'Geçmişle uyumlu', aciklama: `Son ${YASAL_INDIRIM_GUN} günün kayıtlı en düşük fiyatı kullanılıyor.`, gosterilen: kayitli, kayitli, kaynak: 'gecmis' }
      : { durum: 'gosterilmiyor', ad: 'Üstü çizili fiyat yok', aciklama: `Kampanyadan önceki ${YASAL_INDIRIM_GUN} günün kaydı yeterli değil; müşteri indirim görmüyor.`, kaynak: 'gecmis' };
  }
  if (!kayitli) return { durum: 'incele', ad: 'Geçmiş eksik', aciklama: 'Eski fiyat elle girilmiş, onu doğrulayan kayıt yok.', gosterilen: elle, kaynak: 'elle' };
  if (elle > kayitli) return { durum: 'incele', ad: 'Kayıttan yüksek', aciklama: 'Elle girilen eski fiyat, kayıtlı en düşük fiyattan yüksek.', gosterilen: elle, kayitli, kaynak: 'elle' };
  return { durum: 'uygun', ad: 'Elle girilmiş, uyumlu', aciklama: 'Girilen eski fiyat kayıtlı en düşük fiyatı aşmıyor.', gosterilen: elle, kayitli, kaynak: 'elle' };
}
