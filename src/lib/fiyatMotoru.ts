/**
 * Ortak fiyat motoru (OPT-01 / P0-1, 06.12.2026).
 *
 * Fiyatlandırma tablosu, kayıt öncesi zarar kilidi (tekil, toplu, Excel, eşleştirme, yeni ilan), HB hesaplayıcı ve otomatik
 * kanal fiyat gönderimi AYNI girdi ve AYNI hesapla çalışır:
 *   alış maliyeti (KDV hariç) · satış KDV'si · kanalın gerçek kargo firması + güncel tarifesi (TY baremi dahil) · paketleme ·
 *   komisyon (TY KDV dahil, HB +KDV) · PayTR · hizmet/işlem bedeli · web müşteri kargosu ve ücretsiz kargo sınırı ·
 *   web sepette indirimi.
 * Kâr eğrisi ücretsiz kargo sınırında ve barem bantlarında kırılır; başabaş tek formülle değil aralık çözücüsüyle bulunur
 * (hepsiburadaTarife.fiyatAraligiCoz). Maliyet / komisyon / kargo tarifesi eksikse sonuç "kesin" sayılmaz.
 */
import { finansPara, type Finans } from './finans';
import { gecerliSepetteIndirim, sepetteFiyat } from './fiyat';
import { satisHesabi, zararsizFiyat, marjFiyati, type FiyatAraligi } from './hepsiburadaTarife';
import { kanalGirdisi, type GirdiDegisikligi, type KargoFirmalari, type WebKargoKurali } from './kampanya';
import { kargoTahmini } from './kargoTarife';
import type { EnvanterAyarlari } from './pazaryeri';
import type { Urun } from './sema';

export type FiyatKanali = 'web' | 'trendyol' | 'hepsiburada';
export const FIYAT_KANAL_ADI: Record<FiyatKanali, string> = { web: 'Web', trendyol: 'Trendyol', hepsiburada: 'Hepsiburada' };

/** Hesabın bağlamı: finans kayıtları, kanal ayarları, kanalların son gerçek kargo firmaları ve web kargo kuralı (mağaza ayarı) */
export type FiyatBaglami = { finans: Finans; ayar: EnvanterAyarlari; firmalar: KargoFirmalari; webKargo: WebKargoKurali };

/** Otomatik çalışmada ve kayıtta kanal fiyatının yarısından fazla düşüşü onaya bırakılır (yazım hatası olabilir). */
export const EN_COK_DUSUS = 0.5;

export type UrunKanalHesabi = {
  kanal: FiyatKanali;
  /** Hesaplanan satış fiyatı (KDV dahil kuruş). Web'de ürün kartındaki sepette indirim düşülmüş, müşterinin ödediği ürün tutarı. */
  fiyat: number;
  hesap?: ReturnType<typeof satisHesabi>;
  netKar?: number;
  marj?: number;
  /** Zararsız fiyat aralığı: güvenli alt sınır, en düşük kârlı fiyat ve (varsa) ücretsiz kargo / barem sınırındaki zarar aralıkları */
  zararsiz: FiyatAraligi;
  /** Hedef marja ulaşan güvenli fiyat (kuruş) */
  hedef?: number;
  /** Hesabı "tahmini" yapan eksikler (boşsa hesap kesin girdilerle yapıldı) */
  eksikler: string[];
  kesin: boolean;
};

/** Web'de müşterinin ödediği ürün fiyatı (TL): ürün kartındaki geçerli sepette indirim düşülür (sepetHesapla ile aynı kural) */
export const webEtkinFiyat = (u: Pick<Urun, 'sepetteIndirim' | 'firsat'>, fiyatTL: number) =>
  sepetteFiyat(fiyatTL, gecerliSepetteIndirim({ sepetteIndirim: u.sepetteIndirim, firsatBitis: u.firsat?.bitis }));

/**
 * Ürünün bir kanaldaki kâr hesabı. `fiyatTL` verilmezse kanalın geçerli fiyatı (web: site fiyatı; pazaryeri: özel / kanal / kural).
 * `degisiklik`: kaydedilmek üzere olan maliyet/desi/oran (kayıttan önce kilit bunlarla hesaplar).
 */
export function urunKanalHesabi(
  b: FiyatBaglami, u: Urun, kanal: FiyatKanali,
  s: { fiyatTL?: number; degisiklik?: GirdiDegisikligi; hedefMarj?: number; sepetteIndirimUygula?: boolean } = {},
): UrunKanalHesabi {
  const { fiyat: kanalFiyati, girdi } = kanalGirdisi(u, kanal, b.finans, b.ayar, b.firmalar, b.webKargo, s.degisiklik);
  const hamTL = s.fiyatTL ?? (kanalFiyati === undefined ? undefined : kanalFiyati / 100);
  const etkinTL = hamTL === undefined ? undefined : kanal === 'web' && s.sepetteIndirimUygula !== false ? webEtkinFiyat(u, hamTL) : hamTL;
  const fiyat = etkinTL === undefined ? 0 : Math.round(etkinTL * 100);
  const eksikler: string[] = [];
  if (girdi.maliyet === undefined) eksikler.push('alış maliyeti girilmemiş');
  if (girdi.oranBp === undefined) eksikler.push(kanal === 'web' ? 'PayTR oranı girilmemiş' : 'komisyon oranı bilinmiyor');
  else if (kanal === 'web' && b.finans.onMuhasebe.posOranBp === undefined) eksikler.push('PayTR oranı girilmemiş (0 sayıldı)');
  if (girdi.kargoNet === undefined) eksikler.push('kargo tarifesinde bu desi yok');
  const tarife = kargoTahmini({ kanal, firma: girdi.kargoFirmasi, desi: girdi.desi });
  if (girdi.kargoNet !== undefined && !tarife.dogrulandi) eksikler.push(kanal === 'web' ? 'web kargo anlaşması yok (tahmini tarife)' : 'kargo tarifesi resmî belgeyle doğrulanmadı');
  if (b.finans.hbUrunler[u.id]?.paketleme === undefined) eksikler.push('paketleme maliyeti girilmemiş (0 sayıldı)');
  if (b.finans.hbUrunler[u.id]?.desi === undefined && s.degisiklik?.desi === undefined) eksikler.push('desi girilmemiş (3 desi varsayıldı)');
  const tamGirdi = girdi.oranBp === undefined ? undefined : { ...girdi, oranBp: girdi.oranBp };
  const hesap = tamGirdi && fiyat > 0 ? satisHesabi({ ...tamGirdi, fiyat }) : undefined;
  return {
    kanal, fiyat, hesap, netKar: hesap?.netKar, marj: hesap?.marj,
    zararsiz: tamGirdi ? zararsizFiyat(tamGirdi, 0) : { kayipAraliklari: [] },
    ...(tamGirdi && s.hedefMarj !== undefined ? { hedef: marjFiyati(tamGirdi, s.hedefMarj) } : {}),
    eksikler,
    kesin: girdi.maliyet !== undefined && girdi.oranBp !== undefined && girdi.kargoNet !== undefined && tarife.dogrulandi,
  };
}

export type FiyatRiskTuru = 'maliyet-alti' | 'zarar' | 'basabas-alti' | 'buyuk-dusus';
export type FiyatGuvenlikKontrolGirdisi = { hedefTL: number; mevcutTL?: number; maliyetKurus?: number; basaBasKurus?: number; netKarKurus?: number };
export type FiyatGuvenlikKontrolSonucu = { riskli: boolean; tur?: FiyatRiskTuru; mesaj?: string };

/**
 * Zararına / başabaş altı / >%50 düşen fiyatı tespit eder. `netKarKurus` verilirse karar O FİYATTAKİ gerçek kâra göre verilir
 * (ücretsiz kargo sınırı ve barem kırılmaları dahil); başabaş yalnız ek bilgi olarak kullanılır.
 */
export function fiyatGuvenlikKontrolu(g: FiyatGuvenlikKontrolGirdisi): FiyatGuvenlikKontrolSonucu {
  const hedefKurus = Math.round(g.hedefTL * 100);
  if (g.maliyetKurus !== undefined && g.maliyetKurus > 0 && hedefKurus < g.maliyetKurus) {
    return { riskli: true, tur: 'maliyet-alti', mesaj: 'alış maliyetinin altında' };
  }
  if (g.netKarKurus !== undefined && g.netKarKurus < 0) {
    return { riskli: true, tur: 'zarar', mesaj: `bu fiyatta tahmini net kâr ${finansPara(g.netKarKurus)} (zarar)` };
  }
  if (g.netKarKurus === undefined && g.basaBasKurus !== undefined && g.basaBasKurus > 0 && hedefKurus < g.basaBasKurus) {
    return { riskli: true, tur: 'basabas-alti', mesaj: 'zararsız alt sınırın (başabaş) altında' };
  }
  if (g.mevcutTL !== undefined && g.mevcutTL > 0 && g.hedefTL < g.mevcutTL * (1 - EN_COK_DUSUS)) {
    return { riskli: true, tur: 'buyuk-dusus', mesaj: 'büyük düşüş (>%50)' };
  }
  return { riskli: false };
}

export type ZararKontrolu = FiyatGuvenlikKontrolSonucu & {
  kanal: FiyatKanali;
  hedefTL: number;
  netKar?: number;
  /** Güvenli zararsız alt sınır (kuruş) */
  basaBas?: number;
  /** Kâr hesaplanamadı: kilit yalnız büyük düşüşü denetledi (neden) */
  dogrulanamadi?: string;
  hesap: UrunKanalHesabi;
};

/** Kayıttan / gönderimden önce tek fiyatın zarar kontrolü (ortak motorla). Web'de sepette indirim düşülmüş tutar denetlenir. */
export function zararKontrolu(
  b: FiyatBaglami, u: Urun, kanal: FiyatKanali, hedefTL: number,
  s: { mevcutTL?: number; degisiklik?: GirdiDegisikligi } = {},
): ZararKontrolu {
  const hesap = urunKanalHesabi(b, u, kanal, { fiyatTL: hedefTL, degisiklik: s.degisiklik });
  const maliyet = s.degisiklik && 'maliyet' in s.degisiklik ? s.degisiklik.maliyet : b.finans.hbUrunler[u.id]?.maliyet;
  const sonuc = fiyatGuvenlikKontrolu({ hedefTL: hesap.fiyat / 100, mevcutTL: s.mevcutTL, maliyetKurus: maliyet, netKarKurus: hesap.netKar, basaBasKurus: hesap.zararsiz.guvenliAlt });
  // Büyük düşüş kanalda görünen fiyata göre (sepette indirim değil, raf fiyatı) ölçülür
  const dusus = sonuc.riskli ? sonuc : fiyatGuvenlikKontrolu({ hedefTL, mevcutTL: s.mevcutTL });
  const dogrulanamadi = hesap.netKar === undefined ? (hesap.eksikler.find((e) => /maliyet|oran|tarifesinde/.test(e)) ?? 'kâr hesaplanamadı') : undefined;
  return { ...dusus, kanal, hedefTL, netKar: hesap.netKar, basaBas: hesap.zararsiz.guvenliAlt, ...(dogrulanamadi ? { dogrulanamadi } : {}), hesap };
}

/** Kilit mesajı: "Ürün (Web): 1.999 TL — … (zararsız alt sınır: …; 1.999–2.140 TL arası zarar: ücretsiz kargo sınırı)" */
export function zararMesaji(ad: string, k: ZararKontrolu): string {
  const ek: string[] = [];
  if (k.basaBas) ek.push(`zararsız alt sınır: ${finansPara(k.basaBas)}`);
  const kayip = k.hesap.zararsiz.kayipAraliklari;
  if (kayip.length) ek.push(`${kayip.map(([a, z]) => `${finansPara(a)}–${finansPara(z - 100)}`).join(', ')} arası zarar (${k.kanal === 'web' ? 'ücretsiz kargo sınırı' : 'kargo baremi'}); ${finansPara(k.hesap.zararsiz.enDusuk ?? 0)}–${finansPara(kayip[0]![0] - 100)} arası kârlı`);
  return `${ad} (${FIYAT_KANAL_ADI[k.kanal]}): ${k.hedefTL.toLocaleString('tr-TR')} TL — ${k.mesaj}${ek.length ? ` (${ek.join('; ')})` : ''}.`;
}

/**
 * Zararına satış istisnası: kilit yalnız açık onay + gerekçe ile aşılır (OPT-01). Kutu işaretli ama gerekçe yoksa hata verir.
 * Form alanları: `zararinaOnay=on`, `zararGerekce` (en az 10 karakter).
 */
export function zararOnayiOku(f: FormData): { onay: boolean; gerekce?: string; hata?: string } {
  const onay = f.get('zararinaOnay') === 'on';
  const gerekce = String(f.get('zararGerekce') ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
  if (!onay) return { onay: false };
  if (gerekce.length < 10) return { onay: false, hata: 'Zararına / büyük indirimli fiyatı onaylamak için gerekçe yazın (en az 10 karakter, ör. “stok eritme kampanyası, 2 hafta”).' };
  return { onay: true, gerekce };
}

/** Kilit metni: kullanıcıya onay yolunu anlatır */
export const ZARAR_KILIDI_NOTU = 'Yanlışlıkla zararına satışı önlemek için işlem durduruldu. Bu fiyatı bilerek uygulamak istiyorsanız “Zararına fiyatı bilerek onaylıyorum” kutusunu işaretleyip gerekçesini yazın ve tekrar kaydedin; onay, gerekçesiyle birlikte fiyat onay geçmişine yazılır.';

/** Onaylanan riskli fiyatların geçmiş kaydı (finansDepo.fiyatOnaylariniKaydet girdisi) */
export function onayKaydi(ad: string, u: Pick<Urun, 'id'>, k: ZararKontrolu, gerekce: string, kaynak: string, kaydeden?: string) {
  return {
    kanal: k.kanal, urunId: u.id, ad, fiyat: Math.round(k.hedefTL * 100),
    ...(k.netKar !== undefined ? { netKar: k.netKar } : {}), ...(k.basaBas ? { basaBas: k.basaBas } : {}),
    tur: k.tur ?? 'bilinmiyor', gerekce, kaynak, ...(kaydeden ? { kaydeden } : {}),
  };
}

export type RiskliFiyat = { ad: string; u: Pick<Urun, 'id'>; k: ZararKontrolu };
/**
 * Kayıt yollarının ortak kilit kararı: riskli fiyat yoksa geçer; onay yoksa kullanıcıya gösterilecek hata satırları döner;
 * onay + gerekçe varsa fiyat onay geçmişine yazılacak kayıtlar döner (çağıran kayıttan ÖNCE fiyatOnaylariniKaydet ile yazar).
 */
export function kilitKarari(riskliler: RiskliFiyat[], onay: { onay: boolean; gerekce?: string }, kaynak: string, kaydeden?: string):
  { hata?: string[]; kayitlar: ReturnType<typeof onayKaydi>[] } {
  if (!riskliler.length) return { kayitlar: [] };
  if (!onay.onay || !onay.gerekce) return { hata: [...riskliler.map((r) => zararMesaji(r.ad, r.k)), ZARAR_KILIDI_NOTU], kayitlar: [] };
  return { kayitlar: riskliler.map((r) => onayKaydi(r.ad, r.u, r.k, onay.gerekce!, kaynak, kaydeden)) };
}
