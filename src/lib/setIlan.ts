/** Set ilanının panelden bağlanması / durdurulması (ayar kopyasını düzenler). Sipariş ve stok mantığı: lib/setKalem.ts */
import { DogrulamaHatasi } from './depo';
import { ilanKodlari, kodNormal, stokOnayiBekliyor, type EnvanterAyarlari, type Kanal } from './pazaryeri';
import type { Magaza } from './sema';
import { setAnahtari } from './setKalem';
import { urunGtin } from './urunKimlik';

/** Kanalda bu kodu kullanan ürün ilanı ya da başka set var mı */
export function kodSahibi(a: EnvanterAyarlari, kanal: Kanal, kod: string, haricSet?: string): string | undefined {
  const n = kodNormal(kod);
  const k = a.kanallar[kanal];
  const urun = Object.entries(k.urunler).find(([, e]) => ilanKodlari(e).some((x) => kodNormal(x) === n));
  if (urun) return urun[0];
  const set = Object.entries(k.setIlanlari ?? {}).find(([id, e]) => id !== haricSet && kodNormal(e.kod) === n);
  return set ? 'set ' + set[0] : undefined;
}

/** Var olan set ilanını sete bağlar (ayar kopyasını düzenler). Fiyata ve ilana dokunmaz; stok bir sonraki eşitlemede gider. */
export function setIlanBagla(a: EnvanterAyarlari, kanal: Kanal, setId: string, kodHam: string, m: Pick<Magaza, 'urunler' | 'setler'>): void {
  const kod = kodHam.trim();
  const set = m.setler.find((x) => x.id === setId);
  if (!set) throw new DogrulamaHatasi(['Set bulunamadı.']);
  if (!kod || kod.length > 120 || (kanal === 'trendyol' && /[,\s]/.test(kod))) throw new DogrulamaHatasi(['İlan kodu geçersiz.']);
  if (set.kalemler.some((k) => !m.urunler.some((u) => u.id === k.urunId))) throw new DogrulamaHatasi(['Setin parçalarından biri katalogda yok. Önce seti düzeltin.']);
  const k = a.kanallar[kanal];
  if (stokOnayiBekliyor(k, setAnahtari(setId), kod)) throw new DogrulamaHatasi(['Önceki stok işlemi onaylanınca tekrar deneyin (birkaç dakika).']);
  const n = kodNormal(kod);
  const parca = m.urunler.find((u) => urunGtin(u) === n || (u.sku && kodNormal(u.sku) === n));
  if (parca) throw new DogrulamaHatasi([`Bu kod ${parca.marka} ${parca.kisaAd} ürününe ait. Pazaryerinde setin kendi barkodu/stok kodu olmalı; parçanın kodu kullanılamaz.`]);
  const sahip = kodSahibi(a, kanal, kod, setId);
  if (sahip) throw new DogrulamaHatasi([`Bu ilan ${sahip} kaydına bağlı. Önce o bağlantıyı kaldırın.`]);
  const elle = a.eslesmeler[n];
  if (elle) throw new DogrulamaHatasi([`Bu kodla gelen siparişler ${elle} ürününe eşlenmiş. Ürün eşleştirmeden kaldırın.`]);
  const onceki = k.setIlanlari[setId];
  if (onceki && kodNormal(onceki.kod) !== n && (onceki.bildirilen ?? 0) > 0) throw new DogrulamaHatasi(['Önce mevcut set ilanının satışını durdurun ve stoğun 0 olmasını bekleyin.']);
  k.setIlanlari[setId] = onceki && kodNormal(onceki.kod) === n ? { ...onceki, satista: true } : { kod, satista: true };
}
/** Satışı durdurur: bir sonraki eşitlemede ilana 0 adet yazılır. */
export function setIlanSatis(a: EnvanterAyarlari, kanal: Kanal, setId: string, satista: boolean): void {
  const e = a.kanallar[kanal].setIlanlari[setId];
  if (!e) throw new DogrulamaHatasi(['Bu setin bağlı ilanı yok.']);
  e.satista = satista;
}
/** Bağlantıyı kaldırır; kanalda stok kalmış olabilecekken kaldırılmaz (kontrolsüz satış olur). */
export function setIlanKaldir(a: EnvanterAyarlari, kanal: Kanal, setId: string): void {
  const k = a.kanallar[kanal];
  const e = k.setIlanlari[setId];
  if (!e) throw new DogrulamaHatasi(['Bu setin bağlı ilanı yok.']);
  if (stokOnayiBekliyor(k, setAnahtari(setId), e.kod)) throw new DogrulamaHatasi(['Önceki stok işlemi onaylanınca tekrar deneyin (birkaç dakika).']);
  if (e.satista || (e.bildirilen ?? 0) > 0) throw new DogrulamaHatasi(['Önce satışı durdurun ve kanaldaki adedin 0 olmasını bekleyin, sonra bağlantıyı kaldırın.']);
  delete k.setIlanlari[setId];
}
