/**
 * Yan menü rozetleri:
 * - "Siparişler": hazırlanacak / kargolanacak web ve pazaryeri siparişleri
 * - "Ürünler ve Stok": yayındaki ürünlerden tükenen veya uyarı eşiğine inenler (İş Merkezi'ndeki stok uyarısıyla aynı kural)
 * - Bildirim zili: ayrıca Trendyol/Hepsiburada'daki açık iade talepleri (yolda + işleminizi bekleyen)
 * - 06.12.2026 (mağaza sahibinin isteği "önemli bildirim olunca menüde işaret olsun"): cevap bekleyen müşteri soruları
 *   (Trendyol + Hepsiburada), geri dönüşü kontrol bekleyen siparişler (iade + teslim alınmayan kargo) ve kanal eşitleme hataları.
 * Ara katman bu okumayı sayfa verisiyle aynı anda başlatır; menü çizilirken sonuç hazır olur.
 * Hata vermez (okunamazsa 0).
 */
import { magazaOku, siparisleriOku } from './depo';
import { envanterAyarlariOku, pazaryeriBekleyenSayisi, pazaryeriDonusBekleyenSayisi } from './pazaryeriDepo';
import { KANAL_LISTESI, rutinStokUyarisiVarMi } from './pazaryeri';
import { gonderilecek } from './yonetimRapor';

export interface PanelRozeti {
  web: number; pazar: number; stok: number; iade: number;
  /** Cevap bekleyen müşteri sorusu (tüm kanallar) */
  soru?: number;
  /** Depoya dönünce kontrol bekleyen sipariş (iade + teslim alınmayan) */
  donus?: number;
  /** Son eşitlemesi ya da stok gönderimi hatalı kanal sayısı */
  kanalHata?: number;
}

export async function panelRozetiOku(): Promise<PanelRozeti> {
  const envanterSozu = envanterAyarlariOku();
  const [web, pazar, stok, iade, donus] = await Promise.all([
    siparisleriOku().then((l) => l.filter((x) => !x.paytr?.test && gonderilecek(x)).length).catch(() => 0),
    pazaryeriBekleyenSayisi().catch(() => 0),
    Promise.all([magazaOku(), envanterSozu])
      .then(([m, envanter]) => m.urunler.filter((u) => rutinStokUyarisiVarMi(u, envanter)).length)
      .catch(() => 0),
    envanterSozu.then((e) => KANAL_LISTESI.reduce((t, k) => t + (e.kanallar[k].iade?.acik ?? 0) + (e.kanallar[k].iade?.bekleyen ?? 0), 0)).catch(() => 0),
    pazaryeriDonusBekleyenSayisi().catch(() => 0),
  ]);
  const [soru, kanalHata] = await envanterSozu.then((e) => [
    KANAL_LISTESI.reduce((t, k) => t + (e.kanallar[k].soru?.bekleyen ?? 0), 0),
    KANAL_LISTESI.filter((k) => e.kanallar[k].sonApiHata || e.kanallar[k].sonStokHata).length,
  ]).catch(() => [0, 0]);
  return { web, pazar, stok, iade, soru, donus, kanalHata };
}
