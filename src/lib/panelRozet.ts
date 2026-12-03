/**
 * Yan menü rozetleri:
 * - "Siparişler": hazırlanacak / kargolanacak web ve pazaryeri siparişleri
 * - "Ürünler ve Stok": yayındaki ürünlerden tükenen veya uyarı eşiğine inenler (İş Merkezi'ndeki stok uyarısıyla aynı kural)
 * - Bildirim zili: ayrıca Trendyol/Hepsiburada'daki açık iade talepleri (yolda + işleminizi bekleyen)
 * Ara katman bu okumayı sayfa verisiyle aynı anda başlatır; menü çizilirken sonuç hazır olur.
 * Hata vermez (okunamazsa 0).
 */
import { magazaOku, siparisleriOku } from './depo';
import { envanterAyarlariOku, pazaryeriBekleyenSayisi } from './pazaryeriDepo';
import { KANAL_LISTESI, rutinStokUyarisiVarMi } from './pazaryeri';
import { gonderilecek } from './yonetimRapor';

export interface PanelRozeti { web: number; pazar: number; stok: number; iade: number }

export async function panelRozetiOku(): Promise<PanelRozeti> {
  const envanterSozu = envanterAyarlariOku();
  const [web, pazar, stok, iade] = await Promise.all([
    siparisleriOku().then((l) => l.filter((x) => !x.paytr?.test && gonderilecek(x)).length).catch(() => 0),
    pazaryeriBekleyenSayisi().catch(() => 0),
    Promise.all([magazaOku(), envanterSozu])
      .then(([m, envanter]) => m.urunler.filter((u) => rutinStokUyarisiVarMi(u, envanter)).length)
      .catch(() => 0),
    envanterSozu.then((e) => KANAL_LISTESI.reduce((t, k) => t + (e.kanallar[k].iade?.acik ?? 0) + (e.kanallar[k].iade?.bekleyen ?? 0), 0)).catch(() => 0),
  ]);
  return { web, pazar, stok, iade };
}
