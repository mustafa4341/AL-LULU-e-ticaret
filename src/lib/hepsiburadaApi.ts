/**
 * Hepsiburada sipariş işlemleri (OMS): paketleme, ortak kargo barkodu, fatura bağlantısı, paket bozma, kalem iptali.
 * Uç noktalar ve gövdeler developers.hepsiburada.com "Sipariş Entegrasyonu" belgesinden alındı ve
 * 24.11.2026'da HB test (SIT) ortamında gerçek test siparişiyle uçtan uca denendi (scratchpad hb/siparis2.mjs).
 *
 * Akış: ödemesi tamamlanmış kalem "Open" gelir → paketlenir (HB otomatik paketleme açıksa 15 dk içinde kendisi yapar)
 * → paket numarası + kargo barkodu oluşur → kargo firması alınca "Shipped/InTransit" → "Delivered".
 * Paketli kalem iptal edilemez: önce paket bozulur (unpack), sonra iptal gönderilir.
 */
import { PazaryeriApiHatasi, hepsiburadaCagir } from './pazaryeriApi';

type Ham = Record<string, unknown>;
const nesne = (v: unknown): Ham => v && typeof v === 'object' && !Array.isArray(v) ? v as Ham : {};
const yazi = (v: unknown) => typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : undefined;
const sinyal = (ms = 20_000) => AbortSignal.timeout(ms);
const kod = (v: string) => encodeURIComponent(v);

export type HbKalemDurumu = { id: string; adet: number; durum: string; paketNo?: string; kargo?: string; paketlenebilir: boolean; iptalEdilebilir: boolean; ad?: string };

/** Siparişin kalemleri anlık (paket numaraları dahil). Kayıtlı veride paket numarası yalnız ilk kalem için tutulur. */
export async function hbSiparisKalemleri(siparisNo: string): Promise<HbKalemDurumu[]> {
  const { govde } = await hepsiburadaCagir('oms', `/orders/merchantid/{M}/ordernumber/${kod(siparisNo)}`, 'Hepsiburada sipariş detayı', sinyal());
  const kalemler = nesne(govde).items;
  if (!Array.isArray(kalemler)) throw new PazaryeriApiHatasi('Hepsiburada sipariş detayı kalem listesi döndürmedi.');
  return kalemler.map(nesne).map((k) => ({
    id: yazi(k.id) ?? '', adet: Number(k.quantity) || 0, durum: yazi(k.status) ?? '',
    paketNo: yazi(k.packageNumber), kargo: yazi(k.cargoCompany) ?? yazi(nesne(k.cargoCompanyModel).name),
    paketlenebilir: k.canCreatePackage === true, iptalEdilebilir: k.isCancellable === true, ad: yazi(k.name),
  })).filter((k) => k.id && k.adet > 0);
}

/** Siparişin paket numaraları (fatura bağlantısı ve etiket için). */
export async function hbSiparisPaketleri(siparisNo: string): Promise<string[]> {
  return [...new Set((await hbSiparisKalemleri(siparisNo)).map((k) => k.paketNo).filter((x): x is string => !!x))];
}

/**
 * Siparişin paketlenmemiş ("Open"/"Unpacked") kalemlerini paketler. Aynı pakete girebilecek kalemler
 * HB'nin "packageablewith" yanıtına göre gruplanır (farklı kargo/depo ise ayrı paket). Oluşan paket numaralarını döndürür.
 */
export async function hbPaketle(siparisNo: string, desi?: number): Promise<{ paketNo: string; barkod?: string }[]> {
  const kalemler = (await hbSiparisKalemleri(siparisNo)).filter((k) => !k.paketNo && ['Open', 'Unpacked'].includes(k.durum) && k.paketlenebilir);
  if (!kalemler.length) throw new PazaryeriApiHatasi('Paketlenecek kalem yok: sipariş zaten paketlenmiş, iptal edilmiş ya da Hepsiburada otomatik paketlemiş olabilir.');
  const kalan = new Map(kalemler.map((k) => [k.id, k]));
  const sonuc: { paketNo: string; barkod?: string }[] = [];
  for (let tur = 0; kalan.size && tur < 20; tur++) {
    const ilk = kalan.values().next().value!;
    // 404 = bu kalemle aynı pakete girebilecek başka kalem yok (HB belgesi; tek kalemli siparişte de böyle döner)
    const govde = kalan.size === 1 ? {} : await hepsiburadaCagir('oms', `/lineitems/merchantid/{M}/packageablewith/lineitemid/${kod(ilk.id)}`, 'Hepsiburada paketlenebilir kalemler', sinyal())
      .then((r) => r.govde, (e) => { if (e instanceof PazaryeriApiHatasi && e.status === 404) return {}; throw e; });
    const birlikte = new Set((Array.isArray(nesne(govde).lineItems) ? nesne(govde).lineItems as unknown[] : []).map((x) => yazi(nesne(x).lineItemId)));
    const grup = [ilk, ...[...kalan.values()].filter((k) => k.id !== ilk.id && birlikte.has(k.id))];
    const istek: Ham = { lineItemRequests: grup.map((k) => ({ id: k.id, quantity: k.adet })), parcelQuantity: 1 };
    if (desi && desi > 0) istek.deci = Math.round(desi * 100) / 100;
    const r = nesne((await hepsiburadaCagir('oms', '/packages/merchantid/{M}', 'Hepsiburada paketleme', sinyal(), { json: istek })).govde);
    const paketNo = yazi(r.packageNumber);
    if (!paketNo) throw new PazaryeriApiHatasi('Hepsiburada paketleme yanıtında paket numarası yok.');
    sonuc.push({ paketNo, barkod: yazi(r.barcode) });
    for (const k of grup) kalan.delete(k.id);
  }
  return sonuc;
}

/** Ortak barkod yalnız Aras Kargo ve HepsiJet'te var (HB belgesi). Diğer firmalarda etiketi kargo firması verir. */
export const hbOrtakEtiketVar = (kargo?: string) => /aras|hepsi ?jet/i.test(kargo ?? '');

/** Paketin ortak kargo barkodu (PDF). HB base64 parçalar döndürür; birden çok koli varsa birleştirmeden ilkini veririz. */
export async function hbOrtakEtiket(paketNo: string): Promise<Buffer> {
  const { govde } = await hepsiburadaCagir('oms', `/packages/merchantid/{M}/packagenumber/${kod(paketNo)}/labels?format=pdf`, 'Hepsiburada kargo etiketi', sinyal(30_000));
  const veri = nesne(govde).data;
  const ilk = Array.isArray(veri) ? yazi(veri[0]) : undefined;
  if (!ilk) throw new PazaryeriApiHatasi('Hepsiburada etiket döndürmedi. Kargo firması ortak barkod vermiyor olabilir; etiketi Hepsiburada panelinden alın.');
  const pdf = Buffer.from(ilk, 'base64');
  if (pdf.subarray(0, 4).toString('latin1') !== '%PDF') throw new PazaryeriApiHatasi('Hepsiburada etiketi PDF olarak gelmedi.');
  return pdf;
}

/**
 * Faturanın bağlantısını pakete ekler. Bağlantı herkese açık olmalı ve "application/pdf" ya da "text/html" döndürmeli.
 * 409 = pakete zaten fatura eklenmiş (başarı sayılır).
 */
export async function hbFaturaLinki(paketNo: string, link: string): Promise<'gonderildi' | 'zaten-var'> {
  const url = new URL(link);
  if (url.protocol !== 'https:') throw new PazaryeriApiHatasi('Fatura bağlantısı https:// ile başlamalı.');
  try {
    await hepsiburadaCagir('oms', `/packages/merchantid/{M}/packagenumber/${kod(paketNo)}/invoice`, 'Hepsiburada fatura bağlantısı', sinyal(30_000),
      { yontem: 'PUT', json: { invoiceLink: url.toString() } });
    return 'gonderildi';
  } catch (e) {
    if (e instanceof PazaryeriApiHatasi && e.status === 409) return 'zaten-var';
    throw e;
  }
}

/** Paketi bozar (kalemler yeniden "Open/Unpacked" olur). */
export async function hbPaketBoz(paketNo: string) {
  await hepsiburadaCagir('oms', `/packages/merchantid/{M}/packagenumber/${kod(paketNo)}/unpack`, 'Hepsiburada paket bozma', sinyal(), { yontem: 'POST' });
}

/** İptal nedenleri (HB "Sipariş entegrasyonu önemli bilgiler"). İptal cezası uygulanabilir; günlük sınır 100. */
export const HB_IPTAL_NEDENLERI: Record<number, string> = {
  12: 'Stok yok', 80: 'Üründe fiyat hatası', 81: 'Yanlış barkod eşleşmesi', 82: 'Kargo çıkışı yapılamadı', 83: 'Ürün tedarik edilemedi',
};

/** Paketlenmemiş kalemi iptal eder. */
export async function hbKalemIptal(kalemId: string, nedenId: number) {
  if (!HB_IPTAL_NEDENLERI[nedenId]) throw new PazaryeriApiHatasi('Geçersiz iptal nedeni.');
  await hepsiburadaCagir('oms', `/lineitems/merchantid/{M}/id/${kod(kalemId)}/cancelbymerchant`, 'Hepsiburada kalem iptali', sinyal(), { json: { reasonId: nedenId } });
}

/** Fiyat kilidini (MinLock/MaxLock) kaldırır: satıcı fiyattan eminse ilan girilen fiyatla satışa açılır. */
export async function hbKilitKaldir(hbSkular: string[]) {
  if (!hbSkular.length) return;
  await hepsiburadaCagir('listing', '/listings/merchantid/{M}/bulk-unlock', 'Hepsiburada kilit kaldırma', sinyal(), { json: { hbSkuList: hbSkular.slice(0, 100) } });
}

/* ---------------- Katalog: ilanların adı, markası ve görseli ---------------- */

export type HbUrunBilgisi = { hbSku: string; merchantSku?: string; barkod?: string; ad?: string; marka?: string; gorseller: string[]; kategori?: string; durum?: string };

/**
 * Mağazanın Hepsiburada'daki ürün kartları (katalog servisi "Mağaza Bazlı Ürün Bilgisi Listeleme",
 * GET mpop…/product/api/products/all-products-of-merchant/{M}?page&size). Listing API ad/görsel vermediği için ilan ekranı bunu kullanır.
 * Yanıt (SIT'te doğrulandı, 29.11.2026): { data: [{ merchantSku, barcode, hbSku, productName, brand, images[], categoryName, status }], totalPages, last }.
 * Anahtar: HB SKU (büyük harf).
 */
export async function hbKatalogBilgileri(sureMs = 25_000): Promise<Map<string, HbUrunBilgisi>> {
  const s = sinyal(sureMs);
  const sonuc = new Map<string, HbUrunBilgisi>();
  for (let sayfa = 0; sayfa < 50; sayfa++) {
    const { govde } = await hepsiburadaCagir('mpop', `/product/api/products/all-products-of-merchant/{M}?page=${sayfa}&size=100`, 'Hepsiburada ürün bilgileri', s);
    const g = nesne(govde);
    const veri = Array.isArray(g.data) ? g.data.map(nesne) : [];
    for (const x of veri) {
      const hbSku = yazi(x.hbSku);
      if (!hbSku) continue;
      const gorseller = Array.isArray(x.images) ? x.images.map(yazi).filter((u): u is string => !!u && /^https:\/\//.test(u)).slice(0, 4) : [];
      sonuc.set(hbSku.toLocaleUpperCase('en-US'), {
        hbSku, merchantSku: yazi(x.merchantSku), barkod: yazi(x.barcode), ad: yazi(x.productName), marka: yazi(x.brand),
        gorseller, kategori: yazi(x.categoryName), durum: yazi(x.status),
      });
    }
    const toplamSayfa = Number(g.totalPages);
    if (!veri.length || g.last === true || (Number.isFinite(toplamSayfa) && sayfa + 1 >= toplamSayfa)) break;
  }
  return sonuc;
}

/* ---------------- Talepler (iade, eksik/hasarlı/yanlış ürün) ---------------- */

/**
 * Hepsiburada talebi (claim). Belge: developers.hepsiburada.com "Talep Listeleme" (oms-external…/claims), 29.11.2026.
 * Liste düz dizi döner; toplam X-Total-Count başlığındadır. Alan adları belgedeki büyük/küçük harf farkına karşı esnek okunur.
 */
export type HbTalep = {
  no: string; durum: string; tur: string; tarih: number; adet: number; aciklama?: string; sebep?: string;
  siparisNo?: string; siparisTarihi?: number; musteri?: string; sku?: string; merchantSku?: string; kalemId?: string; urun?: string;
  fiyat?: number; toplam?: number; iadeTutari?: number; sonTarih?: number; saticiAciklamasi?: string; sonuc?: string; gorsel?: string;
};

const al = (o: Ham, ...adlar: string[]) => {
  for (const ad of adlar) {
    const k = Object.keys(o).find((x) => x.toLowerCase() === ad.toLowerCase());
    if (k !== undefined && o[k] !== undefined && o[k] !== null && o[k] !== '') return o[k];
  }
  return undefined;
};
const tutarOku = (v: unknown) => {
  const n = Number(typeof v === 'object' && v ? (v as Ham).amount : v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : undefined;
};
const zamanOku = (v: unknown) => { const t = Date.parse(yazi(v) ?? ''); return Number.isFinite(t) ? t : undefined; };

export function hbTalepOku(ham: unknown): HbTalep | undefined {
  const x = nesne(ham);
  const satir = nesne(al(x, 'line', 'claimLine'));
  const no = yazi(al(x, 'number', 'claimNumber'));
  if (!no) return undefined;
  const gorsel = yazi(al(x, 'productImageUrlFormat', 'emaproductImageUrlFormat') ?? al(satir, 'productImageUrlFormat'))?.replace('{size}', '200');
  return {
    no, durum: yazi(al(x, 'status')) ?? '', tur: yazi(al(x, 'claimType', 'type')) ?? '',
    tarih: zamanOku(al(x, 'claimDate', 'createdDate')) ?? 0, adet: Number(al(x, 'quantity') ?? al(satir, 'quantity')) || 1,
    aciklama: yazi(al(x, 'explanation')), sebep: yazi(al(x, 'reason', 'claimReason')),
    siparisNo: yazi(al(x, 'orderNumber') ?? al(satir, 'orderNumber')), siparisTarihi: zamanOku(al(x, 'orderDate')),
    musteri: yazi(al(x, 'customerName')), sku: yazi(al(x, 'sku', 'hbSku') ?? al(satir, 'hbSku')),
    merchantSku: yazi(al(x, 'merchantSku') ?? al(satir, 'merchantSku')), kalemId: yazi(al(x, 'lineItemId') ?? al(satir, 'lineItemId')),
    urun: yazi(al(x, 'productName') ?? al(satir, 'productName')),
    fiyat: tutarOku(al(x, 'priceAmount', 'price') ?? al(satir, 'price')), toplam: tutarOku(al(x, 'totalPriceAmount', 'totalPrice')),
    iadeTutari: tutarOku(al(x, 'refundAmount')),
    sonTarih: zamanOku(al(x, 'awaitingActionExpireDate', 'awaitingPreApprovalExpireDate', 'expireDate')),
    saticiAciklamasi: yazi(al(x, 'merchantRejectionStatement')), sonuc: yazi(al(x, 'finalizedWith')),
    ...(gorsel && /^https:\/\//.test(gorsel) ? { gorsel } : {}),
  };
}

/** Bir uç noktanın tüm sayfaları (limit 100, en fazla 1.000 talep). */
async function hbTalepSayfalari(yol: string, s: AbortSignal): Promise<HbTalep[]> {
  const sonuc: HbTalep[] = [];
  for (let offset = 0; offset < 1000; offset += 100) {
    const ayrac = yol.includes('?') ? '&' : '?';
    const { govde } = await hepsiburadaCagir('oms', `${yol}${ayrac}offset=${offset}&limit=100`, 'Hepsiburada talep listesi', s);
    const dizi = Array.isArray(govde) ? govde : Array.isArray(nesne(govde).items) ? nesne(govde).items as unknown[] : Array.isArray(nesne(govde).claims) ? nesne(govde).claims as unknown[] : undefined;
    if (!dizi) throw new PazaryeriApiHatasi('Hepsiburada talep listesi beklenen biçimde gelmedi.');
    for (const t of dizi) { const c = hbTalepOku(t); if (c) sonuc.push(c); }
    if (dizi.length < 100) break;
  }
  return sonuc;
}

/** HB'nin istediği tarih biçimi: "yyyy-MM-dd HH:mm" (Türkiye saati). */
const hbTarih = (ms: number) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
};

/** Son `gun` günde açılan talepler + tarihten bağımsız olarak hâlâ yanıt bekleyenler (talep numarasına göre tekil, yeniden eskiye). */
export async function hbTalepler(gun = 30): Promise<HbTalep[]> {
  const s = sinyal(25_000);
  const simdi = Date.now();
  const aralik = `/claims/merchantId/{M}?beginDate=${encodeURIComponent(hbTarih(simdi - gun * 86_400_000))}&endDate=${encodeURIComponent(hbTarih(simdi + 60_000))}`;
  const [tum, bekleyen, onOnay] = await Promise.all([
    hbTalepSayfalari(aralik, s),
    hbTalepSayfalari('/claims/merchantId/{M}/status/AwaitingAction', s),
    hbTalepSayfalari('/claims/merchantId/{M}/status/AwaitingPreApproval', s),
  ]);
  const harita = new Map<string, HbTalep>();
  for (const t of [...tum, ...bekleyen, ...onOnay]) harita.set(t.no, t);
  return [...harita.values()].sort((a, b) => b.tarih - a.tarih);
}

/** Yanıtınızı bekleyen talep durumları (Hepsiburada süre dolunca kendisi sonuçlandırır). */
export const HB_TALEP_BEKLEYEN = ['AwaitingAction', 'AwaitingPreApproval'];
/** Müşterinin açtığı, ürün henüz size ulaşmamış ya da HB'nin incelediği talepler */
export const HB_TALEP_ACIK = ['NewRequest', 'InDispute'];

/** Talebi kabul eder. Değişim/yeni ürün taleplerinde "Refund" (para iadesi) ya da "Change" (yeni ürün) seçilir; düz iadede gövde boş. */
export async function hbTalepKabul(no: string, sonuc?: 'Refund' | 'Change') {
  if (!/^[A-Za-z0-9-]{3,40}$/.test(no)) throw new PazaryeriApiHatasi('Talep numarası geçersiz.');
  await hepsiburadaCagir('oms', `/claims/number/${kod(no)}/accept`, 'Hepsiburada talep onayı', sinyal(), { json: sonuc ? { FinalizedWith: sonuc } : {} });
}

/** Ön onay: "Ürün bana gelsin, inceleyip karar vereceğim" (yalnız AwaitingPreApproval talepleri). */
export async function hbTalepOnOnay(no: string) {
  if (!/^[A-Za-z0-9-]{3,40}$/.test(no)) throw new PazaryeriApiHatasi('Talep numarası geçersiz.');
  await hepsiburadaCagir('oms', `/claims/number/${kod(no)}/preapprovalconfirm`, 'Hepsiburada talep ön onayı', sinyal(), { json: { preApprovalReason: 'ProductInvestigation' } });
}

/**
 * Talep ret nedenleri (HB "Talep Önemli Bilgiler" › Talep Reddetme). Sol taraf ClaimRejectionReason alanına gider.
 * Ret talebi HB'de ihtilaflı sürece girer; HB fotoğraf/tutanak isteyebilir.
 */
export const HB_RET_IADE: Record<string, string> = {
  CustomerReturnedWrongItem: 'İade edilen ürün siparişteki ürün değil',
  ProductIsDamaged: 'İade edilen ürün kusurlu / hasarlı',
  MissingQuantity: 'İade edilen ürünün adedi eksik',
  NoSuchAccessory: 'İade edilen ürün kullanılmış, tekrar satılamaz',
  BoxIsEmptyWithReport: 'Paket boş geldi (tutanak var)',
  BoxIsEmptyWithoutReport: 'Paket boş geldi (tutanak yok)',
  SomePartsOrSomeAccessoriesOrSomePapersAreMissing: 'Ürünün parçası, aksesuarı veya faturası eksik',
  ReturnedProductIsNotDelivered: 'İade edilen ürün bana ulaşmadı',
  NewProductWillBeSent: 'Müşteriye yeni ürün gönderilecek',
  ExtraProductHasBeenReturned: 'Müşteri fazla gönderdiğim ürünü iade etti',
  ProductNotWrong: 'Gönderdiğim ürün yanlış değil',
  ProductNotDefective: 'Gönderdiğim ürün kusurlu değil',
  StockProblem: 'Stok sorunu nedeniyle değişim yapamıyorum',
  Other: 'Diğer',
};
export const HB_RET_EKSIK: Record<string, string> = {
  ProductSentComplete: 'Ürün eksiksiz gönderildi',
  MissingItemOrPartCannotBeSupplied: 'Eksik ürün / parça tedarik edilemiyor',
  ClaimedComponentIsNotPartOfTheProduct: 'İstenen parça paket içeriğine dahil değil',
  InvoiceReplacesWarranty: 'Fatura garanti belgesi yerine geçer',
  PartialShipmentMissingPackageWillBeDelivered: 'Parçalı gönderim, eksik paket teslim edilecek',
  CustomerProblemSolved: 'Müşterinin sorunu çözüldü',
  Other: 'Diğer',
};
export const hbRetNedenleri = (tur: string) => /^missing(item|part)$/i.test(tur) ? HB_RET_EKSIK : HB_RET_IADE;

/** Talebi reddeder (ihtilaflı süreç başlar). Açıklama HB'ye ve müşteriye görünür. */
export async function hbTalepRed(no: string, tur: string, neden: string, aciklama: string) {
  if (!/^[A-Za-z0-9-]{3,40}$/.test(no)) throw new PazaryeriApiHatasi('Talep numarası geçersiz.');
  if (!hbRetNedenleri(tur)[neden]) throw new PazaryeriApiHatasi('Listeden bir ret nedeni seçin.');
  const metin = aciklama.replace(/\s+/g, ' ').trim();
  if (metin.length < 10 || metin.length > 1000) throw new PazaryeriApiHatasi('Ret açıklaması 10–1000 karakter olmalı (ne gördüğünüzü kısaca yazın).');
  await hepsiburadaCagir('oms', `/claims/number/${kod(no)}/reject`, 'Hepsiburada talep reddi', sinyal(), { json: { ClaimRejectionReason: neden, MerchantStatement: metin } });
}

/* ---------------- Satıcıya Sor (müşteri soruları) ---------------- */

/**
 * Cevap bekleyen müşteri soruları (Satıcıya Sor servisi, GET /api/v1.0/issues?status=1). Belge: developers.hepsiburada.com
 * "Satıcıya Sor Entegrasyonu", 29.11.2026; SIT'te 200 ve { data: [], totalItemCount } döndüğü doğrulandı.
 */
export type HbSoru = {
  no: number; tarih: number; sonTarih?: number; konu?: string; metin: string; siparisNo?: string;
  urun?: string; sku?: string; stokKodu?: string; gorsel?: string;
};

export async function hbSorular(): Promise<HbSoru[]> {
  const s = sinyal(20_000);
  const sonuc: HbSoru[] = [];
  for (let sayfa = 1; sayfa <= 4; sayfa++) {
    const { govde } = await hepsiburadaCagir('asktoseller', `/api/v1.0/issues?status=1&page=${sayfa}&size=50&sortBy=CreatedAt&desc=false`, 'Hepsiburada müşteri soruları', s);
    const g = nesne(govde);
    const veri = Array.isArray(g.data) ? g.data.map(nesne) : [];
    for (const x of veri) {
      const no = Number(x.issueNumber);
      if (!Number.isSafeInteger(no) || no <= 0) continue;
      const konusmalar = Array.isArray(x.conversations) ? x.conversations.map(nesne) : [];
      const musteriMesaji = [...konusmalar].reverse().find((c) => !/sat[ıi]c[ıi]|merchant|seller/i.test(yazi(c.from) ?? ''));
      const urun = nesne(x.product);
      const gorsel = yazi(urun.imageUrl)?.replace('{size}', '200');
      sonuc.push({
        no, tarih: zamanOku(x.createdAt) ?? 0, sonTarih: zamanOku(x.expireDate), konu: yazi(nesne(x.subject).description),
        metin: yazi(musteriMesaji?.content) ?? yazi(x.lastContent) ?? '', siparisNo: yazi(x.orderNumber),
        urun: yazi(urun.name), sku: yazi(urun.sku), stokKodu: yazi(urun.stockCode),
        ...(gorsel && /^https:\/\//.test(gorsel) ? { gorsel } : {}),
      });
    }
    const toplam = Number(g.totalPageCount);
    if (veri.length < 50 || (Number.isFinite(toplam) && sayfa >= toplam)) break;
  }
  return sonuc;
}

/** Soruya cevap yazar (multipart/form-data "Answer", en fazla 2000 karakter). */
export async function hbSoruCevapla(no: number, cevap: string) {
  const metin = cevap.trim();
  if (!Number.isSafeInteger(no) || no <= 0) throw new PazaryeriApiHatasi('Soru bulunamadı.');
  if (metin.length < 10 || metin.length > 2000) throw new PazaryeriApiHatasi('Cevap 10–2000 karakter olmalı.');
  const form = new FormData();
  form.set('Answer', metin);
  await hepsiburadaCagir('asktoseller', `/api/v1.0/issues/${no}/answer`, 'Hepsiburada soru cevabı', sinyal(), { form });
}
