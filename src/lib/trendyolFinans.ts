/**
 * Trendyol cari hesap ekstresi (settlements + otherfinancials) → Finans › Trendyol satırları.
 * Elle yüklenen "hakediş dosyası" ile aynı tabloya yazılır; böylece özet, rapor ve muhasebeci Excel'i değişmeden çalışır.
 *
 * Eşleme (belgeye göre, ilk gerçek kayıtlarda satıcı panelindeki ekstreyle karşılaştırılmalı):
 *  - Sale → brüt satış (alacak), komisyon = commissionAmount
 *  - Return / ManualRefund → iade (borç), iade komisyonu brütten değil komisyondan düşülür
 *  - Discount / Coupon (satıcı bütçeli) → satıcı indirimi; *Cancel kayıtları geri alır
 *  - DeliveryFee → kargo; Provision → diğer
 *  - DeductionInvoices (kesinti faturaları) → açıklamasına göre kargo / hizmet bedeli / diğer
 *  - Stoppage (%1 e-ticaret stopajı) → ayrı "stopaj" alanı: hakedişten düşer ama gider değildir (vergiden mahsup)
 *  - PaymentOrder → bankaya ödenen (ayrı toplam; hakedişe eklenmez)
 *  - CommissionAgreementInvoice (komisyon mutabakat faturası) satış satırlarındaki komisyonun faturasıdır, tekrar sayılmaz.
 *  TyDiscount / TyCoupon (Trendyol bütçeli) bilerek çekilmez: satıcının hakedişini düşürmez.
 */
import { createHash } from 'node:crypto';
import { finansGunu, gecerliGun, type TrendyolParcasi, type TrendyolSatiri } from './finans';

type Ham = Record<string, unknown>;
const sayi = (v: unknown) => typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : 0;
const yazi = (v: unknown) => typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : undefined;
const kurus = (tl: number) => Math.round(tl * 100);

type Parca = TrendyolParcasi;

/**
 * Trendyol ekstre yanıtında işlem türü TÜRKÇE gelir ("Satış", "İade", "Ödeme"…; belge: Cari Hesap Ekstresi Entegrasyonu
 * örnek yanıtı ve tür tablosu). İstekte İngilizce ad gönderilir. Kod İngilizce adlarla çalıştığı için yanıt adı çevrilir.
 * 25.11.2026'ya kadar yalnız "Sale" arandığı için satışlar "diğer" (eksi), komisyon 0 yazılıyordu.
 */
const TR_TURLER: Record<string, string> = {
  'satış': 'Sale', 'iade': 'Return', 'indirim': 'Discount', 'indirim iptal': 'DiscountCancel',
  'kupon': 'Coupon', 'kupon iptal': 'CouponCancel', 'provizyon +': 'ProvisionPositive', 'provizyon -': 'ProvisionNegative',
  'kurumsal fatura - ty promosyon': 'TyDiscount', 'kurumsal fatura - ty promosyon iptali': 'TyDiscountCancel',
  'kurumsal fatura - ty kupon': 'TyCoupon', 'kurumsal fatura - ty kupon iptali': 'TyCouponCancel',
  'kısmi iade': 'ManualRefund', 'kısmi iade iptal': 'ManualRefundCancel',
  'hakediş pozitif düzeltme': 'SellerRevenuePositive', 'hakediş negatif düzeltme': 'SellerRevenueNegative',
  'komisyon pozitif düzeltme': 'CommissionPositive', 'komisyon negatif düzeltme': 'CommissionNegative',
  'komisyon pozitif düzeltme iptal': 'CommissionPositiveCancel', 'komisyon negatif düzeltme iptal': 'CommissionNegativeCancel',
  'hakediş pozitif düzeltme iptal': 'SellerRevenuePositiveCancel', 'hakediş negatif düzeltme iptal': 'SellerRevenueNegativeCancel',
  'stopaj iadesi': 'StoppageRefund',
  'teslimat ücreti': 'DeliveryFee', 'teslimat ücreti iptal': 'DeliveryFeeCancel',
  'ödeme': 'PaymentOrder', 'stopaj': 'Stoppage', 'kesinti faturası': 'DeductionInvoices', 'kesinti faturaları': 'DeductionInvoices',
  'kargo faturası': 'DeductionInvoices', 'kargo fatura': 'DeductionInvoices',
  'reklam faturası': 'DeductionInvoices', 'platform hizmet bedeli faturası': 'DeductionInvoices',
  'komisyon faturası': 'CommissionAgreementInvoice', 'komisyon mutabakat faturası': 'CommissionAgreementInvoice', 'iade faturası': 'ReturnInvoice',
};
/**
 * Ham işlem türü → İngilizce resmî kod adı ("Discount Cancel" → "DiscountCancel", "ManuelRefund" → "ManualRefund").
 * Yalnız resmî sözlük eşleşmeleri kullanılır; gevşek alt-dize benzerliğiyle muhasebe sınıfı belirlenmez (STAB-01 §2).
 */
export function tyIslemTuru(ham: string): string {
  const tr = ham.toLocaleLowerCase('tr').replace(/\s+/g, ' ').trim();
  const bulunan = TR_TURLER[tr];
  return (bulunan ?? ham.replace(/\s+/g, '')).replace(/^ManuelRefund/, 'ManualRefund');
}

/** GİB e-Fatura / e-Arşiv resmî 16 haneli belge seri-sıra biçimi (ör. DCA2026000582056) */
const GIB_BELGE_NO = /^[A-Z0-9]{3}20\d{11}$/;

/**
 * Trendyol `otherfinancials` servisinden gelen Komisyon Faturası / Komisyon Mutabakat Faturası kaydının
 * gerçekten siparişe bağlı olmayan dönemsel komisyon faturası özeti olduğunu doğrular (STAB-01 §2):
 *  1) API servisi `otherfinancials` olmalı (settlements satırı değil),
 *  2) İşlem türü tam olarak `CommissionAgreementInvoice` (`Komisyon Faturası` / `Komisyon Mutabakat Faturası`) olmalı,
 *  3) Siparişe bağlı düzeltme olmamalı (`!siparisNo`) ve resmî fatura/belge numarası (`faturaNo` ya da GİB serili `id`) taşımalı.
 */
export function dogrulanmisKomisyonFaturasiMi(k?: NonNullable<Parca['kaynak']>): boolean {
  if (!k || k.servis !== 'otherfinancials' || k.siparisNo) return false;
  if (tyIslemTuru(k.hamTur) !== 'CommissionAgreementInvoice') return false;
  const belgeNo = k.faturaNo ?? (GIB_BELGE_NO.test(k.id) ? k.id : undefined);
  return Boolean(belgeNo);
}
const bosParca = (tarih: number, tur?: string): Parca => ({ tarih, tur, odenen: true, brut: 0, indirim: 0, iade: 0, komisyon: 0, hizmet: 0, kargo: 0, diger: 0, banka: 0, stopaj: 0 });

export type TyEkstreOzeti = {
  satirlar: TrendyolSatiri[];
  /** Kâra/hakedişe katılmayan ama silinmeyen hareketler: ödeme emri, mutabakat faturası, sınıflandırılamayan tür (QA-01 P0-06) */
  bekleyen: Parca[];
  odenen: number; kayit: number; atlanan: number; turler: Record<string, number>;
};

/**
 * Parçalardan sipariş satırı. Tutarlar işaretlidir: bir siparişte yalnız iade varsa (satışı daha önceki bir dönemde)
 * komisyon iadesi eksi komisyon, bankaya geçen eksi tutar olarak görünür; böylece hakediş Trendyol ekstresiyle aynı kalır.
 */
export function parcalardanSatir(id: string, parcalar: Record<string, Parca>): TrendyolSatiri {
  const p = Object.values(parcalar);
  const top = (alan: 'brut' | 'indirim' | 'iade' | 'komisyon' | 'hizmet' | 'kargo' | 'diger' | 'banka' | 'stopaj') => p.reduce((t, x) => t + x[alan], 0);
  const stopaj = top('stopaj');
  return {
    id, tarih: finansGunu(Math.min(...p.map((x) => x.tarih))),
    brut: top('brut'), indirim: top('indirim'), iade: top('iade'), komisyon: top('komisyon'),
    hizmet: top('hizmet'), kargo: top('kargo'), diger: top('diger'),
    ...(stopaj ? { stopaj } : {}),
    // Bankaya geçen yalnız her işlemi için ödeme emri oluşmuş siparişte yazılır; diğerleri "beklenen" kalır.
    banka: p.length && p.every((x) => x.odenen) ? top('banka') : undefined,
    parcalar,
  };
}

/**
 * Yeni çekilen satırı kayıtlı satırla birleştirir (denetim AUD-003). Eskiden 15 günlük çekimde yalnız iade gelen bir sipariş
 * önceki satış kaydının üstüne yazılıyor, brüt satış ve tarih kayboluyordu.
 *  - İkisi de parçalı: işlem kimliğine göre birleşir (aynı işlem tekrar gelirse güncellenir, iki kez sayılmaz).
 *  - Kayıtlı satır eski biçimde (parçasız) ve yeni çekimde satış yok: eski toplamlar "_onceki" parçası olarak korunur.
 *  - Elle yüklenen hakediş dosyası (parçasız yeni satır): eskisi gibi üstüne yazar.
 */
export function trendyolBirlestir(eski: TrendyolSatiri | undefined, yeni: TrendyolSatiri): TrendyolSatiri {
  if (!eski || !yeni.parcalar) return yeni;
  const satisVar = Object.values(yeni.parcalar).some((x) => x.tur === 'Sale' || x.tur === 'PayByLink');
  const taban: Record<string, Parca> = eski.parcalar ?? (satisVar ? {} : {
    _onceki: {
      tarih: Date.parse(eski.tarih + 'T12:00:00+03:00') || Date.now(), tur: 'onceki', odenen: eski.banka !== undefined,
      brut: eski.brut, indirim: eski.indirim, iade: eski.iade, komisyon: eski.komisyon, hizmet: eski.hizmet,
      kargo: eski.kargo, diger: eski.diger, banka: eski.banka ?? 0, stopaj: eski.stopaj ?? 0,
    },
  });
  return parcalardanSatir(yeni.id, { ...taban, ...yeni.parcalar });
}

/**
 * Borç ve alacak işareti API sütunlarından gelir. Gruba alınmaması gereken banka emri,
 * mükerrer fatura özeti ve sınıflandırılmamış hareketlerin tutarı yalnız kaynakta saklanır.
 */
export function trendyolEkstreSatirlari(satislar: Ham[], diger: Ham[]): TyEkstreOzeti {
  const gruplar = new Map<string, Map<string, Parca>>();
  const bekleyen = new Map<string, Parca>();
  const odemeler = new Map<string, number>();
  const turler: Record<string, number> = Object.create(null);
  let atlanan = 0;
  const isle = (x: Ham, servis: 'settlements' | 'otherfinancials') => {
    const hamTur = (yazi(x.transactionType) ?? 'Bilinmiyor').slice(0, 120);
    const tur = tyIslemTuru(hamTur);
    turler[tur] = (turler[tur] ?? 0) + 1;
    const tarih = sayi(x.transactionDate);
    if (!Number.isSafeInteger(tarih) || tarih <= 0 || !Number.isFinite(new Date(tarih).getTime())) { atlanan++; return; }
    const siparisNo = yazi(x.orderNumber)?.slice(0, 100);
    const paketNo = yazi(x.shipmentPackageId)?.slice(0, 100);
    const acikFaturaNo = yazi(x.invoiceNumber ?? x.invoiceNo ?? x.commissionInvoiceSerialNumber ?? x.invoiceSerialNumber)?.slice(0, 100);
    const odemeEmriId = yazi(x.paymentOrderId)?.slice(0, 100);
    const paraBirimi = yazi(x.currency ?? x.currencyCode)?.slice(0, 12);
    const borc = kurus(sayi(x.debt));
    const alacak = kurus(sayi(x.credit));
    const net = borc - alacak;
    const id = (yazi(x.id) ?? yazi(x.receiptId) ?? 'kaynak-' + createHash('sha256')
      .update(JSON.stringify([hamTur, tarih, siparisNo, paketNo, acikFaturaNo, borc, alacak, x.description])).digest('hex')).slice(0, 120);
    const faturaNo = acikFaturaNo ?? (!siparisNo && GIB_BELGE_NO.test(id) ? id : undefined);
    const p = bosParca(tarih, tur.slice(0, 60));
    p.odenen = Boolean(odemeEmriId);
    const vadeMs = sayi(x.paymentDate);
    const vadeGunu = typeof x.paymentDate === 'string' && gecerliGun(x.paymentDate)
      ? x.paymentDate
      : vadeMs > 0 && Number.isFinite(new Date(vadeMs).getTime()) ? finansGunu(vadeMs) : undefined;
    if (vadeGunu) p.vade = vadeGunu;
    p.kaynak = {
      id, servis, hamTur, borc, alacak, paraBirimi, siparisNo, paketNo, faturaNo, odemeEmriId,
      vergi: x.vatAmount == null ? undefined : kurus(sayi(x.vatAmount)),
      duzeltmeId: yazi(x.originalTransactionId)?.slice(0, 120),
      kalemId: yazi(x.orderLineId ?? x.lineItemId)?.slice(0, 100),
      adet: Number.isSafeInteger(sayi(x.quantity)) && sayi(x.quantity) > 0 ? sayi(x.quantity) : undefined,
      durum: 'islendi',
    };
    if (paraBirimi && !['TRY', 'TL', '949'].includes(paraBirimi.toUpperCase())) {
      p.kaynak.durum = 'siniflandirilmadi';
    } else if (tur === 'PaymentOrder') {
      // Bankaya ödenen tutar (yön API'de borç ya da alacak gelebilir; ödeme tutarı mutlak değerdir). Aynı emir bir kez sayılır.
      odemeler.set(odemeEmriId ?? id, Math.abs(net));
      p.kaynak.durum = 'mutabakat';
    } else if (tur === 'Sale' || tur === 'PayByLink' || tur === 'Return') {
      const komisyon = kurus(sayi(x.commissionAmount));
      const hakedis = kurus(sayi(x.sellerRevenue));
      // API'nin eski pozitif komisyon biçimi ile işaretli biçimi aynı işlem yönünde saklanır.
      if (tur === 'Return') {
        p.iade = net;
        p.komisyon = komisyon <= 0 ? komisyon : -komisyon;
        p.banka = hakedis <= 0 ? hakedis : -hakedis;
      } else {
        p.brut = -net;
        p.komisyon = komisyon >= 0 ? komisyon : -komisyon;
        p.banka = hakedis;
      }
    } else if (tur === 'ManualRefund' || tur === 'ManualRefundCancel') {
      p.iade = net;
    } else if (['Discount', 'DiscountCancel', 'Coupon', 'CouponCancel'].includes(tur)) {
      p.indirim = net;
    } else if (tur.startsWith('Commission') && tur !== 'CommissionAgreementInvoice') {
      p.komisyon = net;
    } else if (tur === 'DeliveryFee' || tur === 'DeliveryFeeCancel') {
      p.kargo = net;
    } else if (tur === 'Stoppage' || tur === 'StoppageRefund') {
      p.stopaj = net;
    } else if (tur === 'DeductionInvoices') {
      const aciklama = [hamTur, yazi(x.description)].filter(Boolean).join(' ').toLocaleLowerCase('tr');
      if (/kargo|desi|gönderi|lojistik/.test(aciklama)) { p.kargo = net; p.kaynak.altTur = 'kargo'; }
      // Reklam ve ceza birbirine karıştırılmaz (STAB-01 §2 / §9): ikisi de sipariş başı platform hizmet bedeli değildir
      else if (/ceza|tazmin|gecikme|tedarik\s*edememe|kusurlu/.test(aciklama)) { p.diger = net; p.kaynak.altTur = 'ceza'; }
      else if (/reklam|sponsor|influencer|tanıtım|tanitim/.test(aciklama)) { p.diger = net; p.kaynak.altTur = 'reklam'; }
      else if (/hizmet|platform|işlem/.test(aciklama)) { p.hizmet = net; p.kaynak.altTur = 'hizmet'; }
      else { p.diger = net; p.kaynak.altTur = 'diger'; }
    } else if (/^(Provision|SellerRevenue)(Positive|Negative)(Cancel)?$/.test(tur)) {
      p.diger = net;
    } else if (tur === 'CommissionAgreementInvoice') {
      p.kaynak.durum = dogrulanmisKomisyonFaturasiMi(p.kaynak) ? 'mutabakat' : 'siniflandirilmadi';
    } else if (['ReturnInvoice', 'TyDiscount', 'TyDiscountCancel', 'TyCoupon', 'TyCouponCancel'].includes(tur)) {
      p.kaynak.durum = 'mutabakat';
    } else {
      p.kaynak.durum = 'siniflandirilmadi';
    }

    if (p.kaynak.durum !== 'islendi') {
      // Silinmez, tutarı kâra/hakedişe girmez; Finans › Trendyol'da "mutabakat / sınıflandırma bekleyen" olarak listelenir
      bekleyen.set(id, p);
      return;
    }
    // Sipariş numarası taşıyan geç kesinti (kargo/hizmet faturası, komisyon düzeltmesi) siparişin satırına bağlanır (QA-01 P1-01)
    const no = siparisNo ? 'TY-' + siparisNo : 'TY-K-' + id;
    const grupId = no.slice(0, 100);
    const parcalar = gruplar.get(grupId) ?? new Map<string, Parca>();
    const parcaId = servis === 'otherfinancials' ? ('diger:' + id).slice(0, 120) : id;
    parcalar.set(parcaId, p);
    gruplar.set(grupId, parcalar);
  };
  for (const x of satislar) isle(x, 'settlements');
  for (const x of diger) isle(x, 'otherfinancials');
  const satirlar = [...gruplar].map(([id, parcalar]) => parcalardanSatir(id, Object.fromEntries(parcalar)));
  return {
    satirlar, bekleyen: [...bekleyen.values()], odenen: [...odemeler.values()].reduce((toplam, tutar) => toplam + tutar, 0),
    kayit: satislar.length + diger.length, atlanan, turler,
  };
}
