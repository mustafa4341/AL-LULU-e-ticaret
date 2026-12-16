/**
 * İndirim referansı denetimi (P0, 14.12.2026): üstü çizili fiyatın kayıtlı fiyat geçmişiyle uyuşup uyuşmadığı.
 * Kural tek yerde: lib/fiyat.ts gosterilenOncekiFiyat (vitrin de onu kullanır). Burası yalnız okur ve anlatır; hukuki onay yerine geçmez.
 */
import { formatTL, gosterilenOncekiFiyat, YASAL_INDIRIM_GUN } from './fiyat';
import type { Urun } from './sema';

export type IndirimSonucu = { durum: 'uygun' | 'incele' | 'gosterilmiyor'; ad: string; aciklama: string; gosterilen?: number; kayitli?: number; kaynak: 'gecmis' | 'elle' };

/** Kampanyası olmayan üründe undefined. */
export function indirimDenetimi(u: Pick<Urun, 'fiyat' | 'kampanya' | 'fiyatGecmisi'>): IndirimSonucu | undefined {
  if (!u.kampanya) return undefined;
  const { kayitli, elle, gosterilen } = gosterilenOncekiFiyat(u);
  if (!elle) {
    return kayitli
      ? { durum: 'uygun', ad: 'Geçmişle uyumlu', aciklama: `Son ${YASAL_INDIRIM_GUN} günün kayıtlı en düşük fiyatı kullanılıyor.`, gosterilen, kayitli, kaynak: 'gecmis' }
      : { durum: 'gosterilmiyor', ad: 'Üstü çizili fiyat yok', aciklama: `Kampanyadan önceki ${YASAL_INDIRIM_GUN} günün kaydı bir indirimi doğrulamıyor; müşteri indirim görmüyor.`, kaynak: 'gecmis' };
  }
  if (!kayitli) return { durum: 'incele', ad: 'Mağazada gizli', aciklama: `Girilen ${formatTL(elle)}, kampanyadan önceki ${YASAL_INDIRIM_GUN} günün kaydıyla doğrulanmıyor; müşteri görmüyor.`, kaynak: 'elle' };
  if (elle !== kayitli) return { durum: 'incele', ad: 'Kayıtlı fiyat gösteriliyor', aciklama: `Girilen ${formatTL(elle)} ile kayıtlı en düşük fiyat farklı. Mağazada ${formatTL(kayitli)} gösteriliyor.`, gosterilen, kayitli, kaynak: 'gecmis' };
  return { durum: 'uygun', ad: 'Elle girilmiş, uyumlu', aciklama: 'Girilen eski fiyat kayıtlı en düşük fiyatla aynı.', gosterilen, kayitli, kaynak: 'gecmis' };
}
