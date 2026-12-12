/**
 * Hepsiburada talepleri (iade, eksik/hasarlı/yanlış ürün) ve müşteri soruları — listeleme, yanıt ve yanıtın doğrulanması.
 *
 * Uç noktalar developers.hepsiburada.com "Talep Listeleme & Aksiyonları" ve "Satıcıya Sor Entegrasyonu" belgelerinden (29.11.2026);
 * liste uçları test (SIT) hesabında denendi. Kabul/ret/cevap uçları canlıda henüz denenmedi: sonuç her zaman yeniden sorularak
 * doğrulanır, doğrulanamayan işlem "tamamlandı" gösterilmez (QA02-002).
 * Yanıt yalnız listede gerçekten bekleyen talebe/soruya gönderilir: form üzerinde değiştirilen numara kabul edilmez.
 */
import { PazaryeriApiHatasi, hepsiburadaCagir } from './pazaryeriApi';

type Ham = Record<string, unknown>;
const nesne = (v: unknown): Ham => v && typeof v === 'object' && !Array.isArray(v) ? v as Ham : {};
const yazi = (v: unknown) => typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : undefined;
const sinyal = (ms = 20_000) => AbortSignal.timeout(ms);
const kod = (v: string) => encodeURIComponent(v);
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

/* ---------------- Talepler ---------------- */

export type HbTalepKaydi = {
  no: string; durum: string; tur: string; tarih: number; adet: number; aciklama?: string; sebep?: string;
  siparisNo?: string; siparisTarihi?: number; musteri?: string; sku?: string; merchantSku?: string; kalemId?: string; urun?: string;
  fiyat?: number; toplam?: number; iadeTutari?: number; sonTarih?: number; saticiAciklamasi?: string; sonuc?: string; gorsel?: string;
};

export function hbTalepOku(ham: unknown): HbTalepKaydi | undefined {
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

/** Bir uç noktanın tüm sayfaları (100'lük). Eksik/tekrarlayan liste "tam" sayılmaz. */
async function talepSayfalari(yol: string, s: AbortSignal): Promise<HbTalepKaydi[]> {
  const sonuc = new Map<string, HbTalepKaydi>();
  for (let offset = 0; offset < 5000; offset += 100) {
    const { govde } = await hepsiburadaCagir('oms', `${yol}${yol.includes('?') ? '&' : '?'}offset=${offset}&limit=100`, 'Hepsiburada talep listesi', s);
    const g = nesne(govde);
    const dizi = Array.isArray(govde) ? govde : Array.isArray(g.items) ? g.items as unknown[] : Array.isArray(g.claims) ? g.claims as unknown[] : undefined;
    if (!dizi) throw new PazaryeriApiHatasi('Hepsiburada talep listesi beklenen biçimde gelmedi.');
    const once = sonuc.size;
    for (const t of dizi) { const c = hbTalepOku(t); if (c) sonuc.set(c.no, c); }
    if (dizi.length < 100) return [...sonuc.values()];
    if (sonuc.size === once) throw new PazaryeriApiHatasi('Hepsiburada talep listesi aynı sayfayı tekrarladı; liste eksik olduğu için kullanılmadı.');
  }
  throw new PazaryeriApiHatasi('Hepsiburada talep listesi 5.000 kayıt sınırına ulaştı; liste eksik olduğu için kullanılmadı.');
}

/** HB'nin istediği tarih biçimi: "yyyy-MM-dd HH:mm" (Türkiye saati). */
const hbTarih = (ms: number) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
};

/** Yanıtınızı bekleyen talep durumları (süre dolunca Hepsiburada kendisi sonuçlandırır). */
export const HB_TALEP_BEKLEYEN = ['AwaitingAction', 'AwaitingPreApproval'];
/** Müşterinin açtığı, ürün henüz size ulaşmamış ya da HB'nin incelediği talepler */
export const HB_TALEP_SURUYOR = ['NewRequest', 'InDispute'];

/** Yanıt bekleyen talepler (tarihten bağımsız, tamamı). */
async function bekleyenTalepler(s: AbortSignal): Promise<HbTalepKaydi[]> {
  return (await Promise.all(HB_TALEP_BEKLEYEN.map((d) => talepSayfalari(`/claims/merchantId/{M}/status/${d}`, s)))).flat();
}

/** Son `gun` günde açılan talepler + tarihten bağımsız olarak hâlâ yanıt bekleyenler (tekil, yeniden eskiye). */
export async function hbTalepler(gun = 30): Promise<HbTalepKaydi[]> {
  const s = sinyal(25_000);
  const simdi = Date.now();
  const aralik = `/claims/merchantId/{M}?beginDate=${kod(hbTarih(simdi - gun * 86_400_000))}&endDate=${kod(hbTarih(simdi + 60_000))}`;
  const [tum, bekleyen] = await Promise.all([talepSayfalari(aralik, s), bekleyenTalepler(s)]);
  const harita = new Map<string, HbTalepKaydi>();
  for (const t of [...tum, ...bekleyen]) harita.set(t.no, t);
  return [...harita.values()].sort((a, b) => b.tarih - a.tarih);
}

/** İşlem sonucu: dogrulandi = yeniden sorulduğunda talep/soru artık bekleyenler arasında değil · isleniyor = HB henüz yansıtmadı */
export type HbIslemSonucu = 'dogrulandi' | 'isleniyor';

/** Yanıt verilecek talep gerçekten bekliyor mu? Sipariş numarası formdakiyle aynı mı? (yanlış talebe/siparişe işlem yapılmaz) */
async function bekleyenTalebiBul(no: string, siparisNo: string | undefined): Promise<HbTalepKaydi> {
  if (!/^[A-Za-z0-9-]{3,40}$/.test(no)) throw new PazaryeriApiHatasi('Talep numarası geçersiz.');
  const t = (await bekleyenTalepler(sinyal(25_000))).find((x) => x.no === no);
  if (!t) throw new PazaryeriApiHatasi('Bu talep artık yanıt beklemiyor (başka yerden yanıtlanmış ya da süresi dolmuş olabilir). Sayfayı yenileyin.');
  if ((t.siparisNo ?? '') !== (siparisNo ?? '')) throw new PazaryeriApiHatasi('Talep bu siparişe ait değil. Sayfayı yenileyip yeniden deneyin.');
  return t;
}
async function talepSonucu(no: string): Promise<HbIslemSonucu> {
  for (const bekleme of [0, 1500, 3000]) {
    if (bekleme) await new Promise((r) => setTimeout(r, bekleme));
    try {
      if (!(await bekleyenTalepler(sinyal(15_000))).some((x) => x.no === no)) return 'dogrulandi';
    } catch { /* doğrulama okunamadı: işlem gönderildi, sonucu bilinmiyor */ }
  }
  return 'isleniyor';
}

/** Talebi kabul eder. Değişim/yeni ürün taleplerinde "Refund" (para iadesi) ya da "Change" (yeni ürün) seçilir; düz iadede gövde boş. */
export async function hbTalepKabul(no: string, siparisNo: string | undefined, sonuc?: 'Refund' | 'Change'): Promise<HbIslemSonucu> {
  await bekleyenTalebiBul(no, siparisNo);
  await hepsiburadaCagir('oms', `/claims/number/${kod(no)}/accept`, 'Hepsiburada talep onayı', sinyal(), { json: sonuc ? { FinalizedWith: sonuc } : {} });
  return talepSonucu(no);
}

/** Ön onay: "Ürün bana gelsin, inceleyip karar vereceğim" (yalnız AwaitingPreApproval talepleri). */
export async function hbTalepOnOnay(no: string, siparisNo: string | undefined): Promise<HbIslemSonucu> {
  const t = await bekleyenTalebiBul(no, siparisNo);
  if (t.durum !== 'AwaitingPreApproval') throw new PazaryeriApiHatasi('Ön onay yalnız ön onay bekleyen talepte verilir.');
  await hepsiburadaCagir('oms', `/claims/number/${kod(no)}/preapprovalconfirm`, 'Hepsiburada talep ön onayı', sinyal(), { json: { preApprovalReason: 'ProductInvestigation' } });
  return talepSonucu(no);
}

/** Talep ret nedenleri (HB "Talep Önemli Bilgiler" › Talep Reddetme). Sol taraf ClaimRejectionReason alanına gider; ret ihtilaflı süreci başlatır. */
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

/** Talebi reddeder (ihtilaflı süreç başlar). Açıklama HB'ye ve müşteriye görünür. Ret nedeni talebin kendi türüne göre denetlenir. */
export async function hbTalepRed(no: string, siparisNo: string | undefined, neden: string, aciklama: string): Promise<HbIslemSonucu> {
  const metin = aciklama.replace(/\s+/g, ' ').trim();
  if (metin.length < 10 || metin.length > 1000) throw new PazaryeriApiHatasi('Ret açıklaması 10–1000 karakter olmalı (ne gördüğünüzü kısaca yazın).');
  const t = await bekleyenTalebiBul(no, siparisNo);
  if (!hbRetNedenleri(t.tur)[neden]) throw new PazaryeriApiHatasi('Listeden bir ret nedeni seçin.');
  await hepsiburadaCagir('oms', `/claims/number/${kod(no)}/reject`, 'Hepsiburada talep reddi', sinyal(), { json: { ClaimRejectionReason: neden, MerchantStatement: metin } });
  return talepSonucu(no);
}

/* ---------------- Satıcıya Sor (müşteri soruları) ---------------- */

export type HbSoru = {
  no: number; tarih: number; sonTarih?: number; konu?: string; metin: string; siparisNo?: string;
  urun?: string; sku?: string; stokKodu?: string; gorsel?: string;
  /** Yanıt geçmişi (müşteri/satıcı mesajları, eskiden yeniye) */
  gecmis: { kimden: 'musteri' | 'satici'; metin: string; tarih?: number }[];
};

function soruOku(x: Ham): HbSoru | undefined {
  const no = Number(x.issueNumber);
  if (!Number.isSafeInteger(no) || no <= 0) return undefined;
  const gecmis = (Array.isArray(x.conversations) ? x.conversations.map(nesne) : []).map((c) => ({
    kimden: /sat[ıi]c[ıi]|merchant|seller/i.test(yazi(c.from) ?? '') ? 'satici' as const : 'musteri' as const,
    metin: (yazi(c.content) ?? '').slice(0, 2000), tarih: zamanOku(c.createdAt ?? c.date),
  })).filter((c) => c.metin);
  const urun = nesne(x.product);
  const gorsel = yazi(urun.imageUrl)?.replace('{size}', '200');
  return {
    no, tarih: zamanOku(x.createdAt) ?? 0, sonTarih: zamanOku(x.expireDate), konu: yazi(nesne(x.subject).description),
    metin: [...gecmis].reverse().find((c) => c.kimden === 'musteri')?.metin ?? yazi(x.lastContent) ?? '', siparisNo: yazi(x.orderNumber),
    urun: yazi(urun.name), sku: yazi(urun.sku), stokKodu: yazi(urun.stockCode), gecmis,
    ...(gorsel && /^https:\/\//.test(gorsel) ? { gorsel } : {}),
  };
}

/** Bekleyenler (1) eksiksiz okunur. Cevaplananlar (2) ve tüm durumların geçmişi son sayfalarla sınırlanabilir. */
export async function hbSorular(status: 1 | 2 | 'gecmis' = 1, enFazlaSayfa = 80): Promise<HbSoru[]> {
  const s = sinyal(25_000);
  const boyut = 25;
  // Canlıda virgüllü status=1,2,3,4 boş döndü. Aynı parametreyi tekrarlayınca yanıtlanan kayıt geldi.
  const sorgu = new URLSearchParams();
  for (const kod of status === 'gecmis' ? [1, 2, 3, 4] : [status]) sorgu.append('status', String(kod));
  if (status !== 1) {
    sorgu.set('sortBy', 'CreatedAt');
    sorgu.set('desc', 'true');
  }
  const sonuc = new Map<number, HbSoru>();
  for (let sayfa = 1; ; sayfa++) {
    if (sayfa > enFazlaSayfa) {
      if (status !== 1) return [...sonuc.values()];
      throw new PazaryeriApiHatasi('Hepsiburada soru listesi sayfa sınırını aştı; liste eksik olduğu için kullanılmadı.');
    }
    sorgu.set('page', String(sayfa));
    sorgu.set('size', String(boyut));
    const { govde } = await hepsiburadaCagir('soru', `/api/v1.0/issues?${sorgu}`, 'Hepsiburada müşteri soruları', s);
    const g = nesne(govde);
    if (!Array.isArray(g.data)) throw new PazaryeriApiHatasi('Hepsiburada soru listesi beklenen biçimde gelmedi.');
    const once = sonuc.size;
    for (const x of g.data.map(nesne)) {
      const q = soruOku(x);
      if (!q) throw new PazaryeriApiHatasi('Hepsiburada soru numarası okunamadı.');
      sonuc.set(q.no, q);
    }
    const toplam = Number(g.totalPageCount);
    if (g.data.length && sonuc.size === once) throw new PazaryeriApiHatasi('Hepsiburada soru listesi aynı sayfayı tekrarladı; liste eksik olduğu için kullanılmadı.');
    if (Number.isSafeInteger(toplam) && toplam > 0 ? sayfa >= toplam : g.data.length < boyut) return [...sonuc.values()];
    if (!g.data.length) throw new PazaryeriApiHatasi('Hepsiburada soru listesi eksik geldi.');
  }
}

/** Soruya cevap yazar (multipart/form-data "Answer"). Soru cevap bekleyenler arasında değilse ya da metni formdakinden farklıysa gönderilmez. */
export async function hbSoruCevapla(no: number, cevap: string, gorulenMetin: string): Promise<HbIslemSonucu> {
  const metin = cevap.trim();
  if (!Number.isSafeInteger(no) || no <= 0) throw new PazaryeriApiHatasi('Soru bulunamadı.');
  if (metin.length < 10 || metin.length > 2000) throw new PazaryeriApiHatasi('Cevap 10–2000 karakter olmalı.');
  const soru = (await hbSorular()).find((x) => x.no === no);
  if (!soru) throw new PazaryeriApiHatasi('Bu soru artık cevap beklemiyor. Sayfayı yenileyin.');
  const sade = (v: string) => v.replace(/\s+/g, ' ').trim();
  if (sade(soru.metin) !== sade(gorulenMetin)) throw new PazaryeriApiHatasi('Soru bu sırada değişti (müşteri yeni mesaj yazmış olabilir). Sayfayı yenileyip yeniden okuyun.');
  const form = new FormData();
  form.set('Answer', metin);
  await hepsiburadaCagir('soru', `/api/v1.0/issues/${no}/answer`, 'Hepsiburada soru cevabı', sinyal(), { form });
  try { return (await hbSorular()).some((x) => x.no === no) ? 'isleniyor' : 'dogrulandi'; } catch { return 'isleniyor'; }
}
