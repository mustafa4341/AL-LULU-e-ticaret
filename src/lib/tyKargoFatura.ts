/**
 * Trendyol kargo faturalarının sipariş bazında detayını çeker (03.12.2026 maliyet denetimi).
 *
 * Cari ekstrede kargo faturası siparişe bağlı olmadan toplu gelir ("TY-K-<seri no>" satırı). Detay servisi her gönderinin
 * sipariş numarasını, gerçek desisini ve tutarını verir; böylece:
 *  - sipariş kârındaki tarife tahmini gerçek tutarla değişir (siparisMerkezi.tyKargoGercegi),
 *  - toplu fatura çetelede ikinci kez gider yazılmaz (onMuhasebe.tyTopluKesintiKarPayi),
 *  - ürünün gerçek gönderi desisi görünür (desi önerisi).
 * Aynı fatura bir kez çekilir (seri no anahtar); tekrar çekmek mükerrer gider üretmez, kaydın üzerine yazar.
 */
import { finansOku, tyKargoFaturasiKaydet } from './finansDepo';
import type { Finans } from './finans';
import { PazaryeriApiHatasi, pazaryeriApiDurumu } from './pazaryeriApi';
import { tyKargoFaturaKalemleri, type TyKargoFaturaKalemi } from './trendyolApi';

/** Kalem tutarlarının KDV durumu: fatura toplamına (KDV dahil, hakedişten düşen) eşitse dahil, toplam/1,2'ye eşitse hariç. */
export function kdvDurumuBul(kalemler: Pick<TyKargoFaturaKalemi, 'tutar'>[], faturaToplami: number): boolean | undefined {
  const toplam = Math.abs(kalemler.reduce((t, k) => t + k.tutar, 0));
  const fatura = Math.abs(faturaToplami);
  if (!toplam || !fatura) return undefined;
  const yakin = (a: number, b: number) => Math.abs(a - b) <= Math.max(100, b * 0.01);
  if (yakin(toplam, fatura)) return true;
  if (yakin(Math.round(toplam * 1.2), fatura)) return false;
  return undefined;
}

/** Detayı henüz çekilmemiş kargo faturaları (seri no + KDV dahil fatura toplamı) */
export function bekleyenKargoFaturalari(f: Pick<Finans, 'trendyol' | 'tyKargoFaturalari'>, yeniden = false) {
  return f.trendyol
    .filter((x) => x.id.startsWith('TY-K-') && x.kargo !== 0)
    .map((x) => ({ seriNo: x.id.slice('TY-K-'.length), toplam: x.kargo, tarih: x.tarih }))
    .filter((x) => {
      const k = f.tyKargoFaturalari[x.seriNo];
      // Hatalı çekim bir gün sonra yeniden denenir
      return yeniden || !k || (k.hata && Date.now() - Date.parse(k.cekim) > 86_400_000);
    });
}

export async function trendyolKargoFaturalariniCek(secenek: { enFazla?: number; sureMs?: number; yeniden?: boolean } = {}) {
  const sonuc = { cekilen: [] as { seriNo: string; kalem: number; kdvDahil?: boolean }[], hatalar: [] as string[] };
  if (pazaryeriApiDurumu('trendyol') !== 'canli') return sonuc;
  const bitis = Date.now() + (secenek.sureMs ?? 20_000);
  const f = await finansOku();
  for (const x of bekleyenKargoFaturalari(f, secenek.yeniden).slice(0, secenek.enFazla ?? 5)) {
    if (Date.now() > bitis - 3000) break;
    try {
      const kalemler = await tyKargoFaturaKalemleri(x.seriNo, AbortSignal.timeout(Math.max(3000, Math.min(15_000, bitis - Date.now()))));
      const kdvDahil = kdvDurumuBul(kalemler, x.toplam);
      await tyKargoFaturasiKaydet(x.seriNo, {
        cekim: new Date().toISOString(), faturaToplami: x.toplam, tarih: x.tarih, ...(kdvDahil !== undefined ? { kdvDahil } : {}), kalemler,
      });
      sonuc.cekilen.push({ seriNo: x.seriNo, kalem: kalemler.length, ...(kdvDahil !== undefined ? { kdvDahil } : {}) });
    } catch (e) {
      const m = e instanceof PazaryeriApiHatasi ? e.message : 'Trendyol okunamadı';
      sonuc.hatalar.push(`${x.seriNo}: ${m}`);
      await tyKargoFaturasiKaydet(x.seriNo, { cekim: new Date().toISOString(), faturaToplami: x.toplam, tarih: x.tarih, kalemler: [], hata: m.slice(0, 300) }).catch(() => undefined);
    }
  }
  return sonuc;
}

/**
 * Ürün başına gerçek gönderi desileri (Trendyol kargo faturası + Hepsiburada siparişinin bildirdiği birim desi).
 * Yalnız tek ürünlü (tek kalem) gönderilerden çıkarılır; desi önerisi olarak gösterilir, onaysız uygulanmaz.
 */
export function gercekDesiler(
  f: Pick<Finans, 'tyKargoFaturalari'>,
  siparisler: { kanal: string; siparisNo: string; kalemler: { urunId?: string; adet: number; desi?: number; durum: string }[] }[],
): Map<string, { desi: number; kaynak: 'trendyol-kargo-faturasi' | 'hepsiburada'; siparisNo: string }[]> {
  const harita = new Map<string, { desi: number; kaynak: 'trendyol-kargo-faturasi' | 'hepsiburada'; siparisNo: string }[]>();
  const ekle = (urunId: string, x: { desi: number; kaynak: 'trendyol-kargo-faturasi' | 'hepsiburada'; siparisNo: string }) => {
    const l = harita.get(urunId) ?? [];
    l.push(x);
    harita.set(urunId, l);
  };
  const tyDesi = new Map<string, number>();
  for (const fat of Object.values(f.tyKargoFaturalari ?? {})) {
    for (const k of fat.kalemler) if (k.tur === 'gonderi' && k.desi !== undefined) tyDesi.set(k.siparisNo, (tyDesi.get(k.siparisNo) ?? 0) + k.desi);
  }
  for (const s of siparisler) {
    const kalemler = s.kalemler.filter((k) => k.urunId);
    if (kalemler.length !== 1) continue;
    const k = kalemler[0]!;
    if (s.kanal === 'trendyol' && tyDesi.has(s.siparisNo)) ekle(k.urunId!, { desi: Math.round((tyDesi.get(s.siparisNo)! / k.adet) * 100) / 100, kaynak: 'trendyol-kargo-faturasi', siparisNo: s.siparisNo });
    if (s.kanal === 'hepsiburada' && k.desi !== undefined) ekle(k.urunId!, { desi: k.desi, kaynak: 'hepsiburada', siparisNo: s.siparisNo });
  }
  return harita;
}

/** Önerilen desi: gönderilerin en sık görülen (eşitlikte en büyük) değeri — tek bir hatalı ölçüm ortalamayı bozmasın */
export function onerilenDesi(liste: { desi: number }[] | undefined): number | undefined {
  if (!liste?.length) return undefined;
  const sayim = new Map<number, number>();
  for (const x of liste) sayim.set(x.desi, (sayim.get(x.desi) ?? 0) + 1);
  return [...sayim].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]![0];
}
