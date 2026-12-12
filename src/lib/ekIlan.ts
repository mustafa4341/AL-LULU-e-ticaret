/**
 * Bir fiziksel ürünün aynı kanaldaki ek ilanları (QA02 EK-01). Saf fonksiyonlar: ayar kopyasını düzenler, ağ/veritabanı yok.
 * Fiziksel stok tektir; kanal başına bir "ana ilan" ve isteğe bağlı ek ilanlar aynı stok hedefini alır. Fiyat ilanın kendisinde kalır.
 */
import { DogrulamaHatasi } from './depo';
import { setKoduMu } from './setKalem';
import { ilanKodlari, kodNormal, stokOnayiBekliyor, type EnvanterAyarlari, type Kanal } from './pazaryeri';

export function ekIlanEkle(a: EnvanterAyarlari, kanal: Kanal, urunId: string, kod: string, esKodlar: string[] = []): void {
  const k = a.kanallar[kanal];
  const u = k.urunler[urunId];
  const temiz = kod.trim();
  if (!u?.kod) throw new DogrulamaHatasi(['Önce bu ürünün ana ilanını bağlayın; ek ilan ana ilanın yanına eklenir.']);
  if (!temiz || temiz.length > 120 || (kanal === 'trendyol' && /[,\s]/.test(temiz))) throw new DogrulamaHatasi(['İlan kodu geçersiz.']);
  if (stokOnayiBekliyor(k, urunId, temiz)) throw new DogrulamaHatasi(['Önceki stok işlemi onaylanınca tekrar deneyin (birkaç dakika).']);
  if (setKoduMu(k, temiz)) throw new DogrulamaHatasi(['Bu kod sitedeki bir setin ilanına bağlı; tekil ürüne bağlanamaz (Sanal setler ekranı).']);
  const normal = kodNormal(temiz);
  const sahip = Object.entries(k.urunler).find(([, e]) => ilanKodlari(e).some((x) => kodNormal(x) === normal));
  if (sahip) throw new DogrulamaHatasi([sahip[0] === urunId ? 'Bu ilan zaten ürüne bağlı.' : `Bu ilan başka bir site ürününe (${sahip[0]}) bağlı.`]);
  if ((u.ekIlanlar?.length ?? 0) >= 10) throw new DogrulamaHatasi(['Bir ürüne en fazla 10 ek ilan bağlanabilir.']);
  u.ekIlanlar = [...(u.ekIlanlar ?? []), { kod: temiz, satista: true }];
  for (const x of [temiz, ...esKodlar]) if (kodNormal(x)) a.eslesmeler[kodNormal(x)] = urunId;
  // Artık ortak stoklu: çift ilan uyarısından ve "kapatılan fazla ilan" listesinden düşer
  k.kapatilanFazlaBarkodlar = (k.kapatilanFazlaBarkodlar ?? []).filter((b) => kodNormal(b) !== normal);
  k.ciftIlanlar = (k.ciftIlanlar ?? []).map((c) => c.urunId === urunId ? { ...c, barkodlar: c.barkodlar.filter((b) => kodNormal(b) !== normal) } : c).filter((c) => c.barkodlar.length > 1);
}

/** Ek ilan bağlantısını kaldırır. Eşleşme kaydı korunur: o ilandan gelmiş/gelecek siparişler yine bu ürüne düşer. */
export function ekIlanKaldir(a: EnvanterAyarlari, kanal: Kanal, urunId: string, kod: string): void {
  const u = a.kanallar[kanal].urunler[urunId];
  if (!u?.ekIlanlar?.some((e) => e.kod === kod)) throw new DogrulamaHatasi(['Bu kodla bağlı ek ilan yok.']);
  if (stokOnayiBekliyor(a.kanallar[kanal], urunId, kod)) throw new DogrulamaHatasi(['Önceki stok işlemi onaylanınca tekrar deneyin (birkaç dakika).']);
  u.ekIlanlar = u.ekIlanlar.filter((e) => e.kod !== kod);
  if (!u.ekIlanlar.length) delete u.ekIlanlar;
}
