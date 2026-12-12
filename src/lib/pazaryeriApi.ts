import { createHash, createHmac } from 'node:crypto';
import { KANALLAR, hbPaketlerFaturaliMi, hepsiburadaSatirlari, tarihOku, trendyolPaketi, trendyolPaketiHenuzYok, type GelenSiparis, type Kanal } from './pazaryeri';

export const pazaryeriOrtam = (ad: string) =>
  (process.env[ad] ?? (import.meta.env as Record<string, string | undefined> | undefined)?.[ad])?.trim() || undefined;

type ApiDurumu = 'kapali' | 'eksik' | 'test' | 'canli';
type ApiAyari = { kanal: Kanal; durum: ApiDurumu; neden?: string } & Partial<Baglanti>;
type Baglanti = { kimlik: string; kullanici: string; sifre: string; temsilci: string; canli: boolean };
type Ham = Record<string, unknown>;

/** Canlı mağazanın Supabase projesi: test (SIT/stage) bağlantısı bu veritabanına hiçbir koşulda yazamaz. */
const CANLI_VERITABANI = 'yrbvywobqnrqqvkndvqj';
/** Hepsiburada SIT (test) mağazasının herkese açık test kimliği: canlı ortamda kullanılamaz. */
const HB_SIT_KIMLIGI = '1865ba81-3f82-4db9-b77e-f68924e97641';

/**
 * Test (SIT/stage) bağlantısı neden açılamaz? (undefined = açılabilir) — QA02-006.
 * Test siparişi gerçek sipariş tablosuna, stoğa ve ciroya karışmasın diye test bağlantısı yalnız
 * (a) veritabanı hiç bağlı değilken (yerel dosya) ya da (b) ayrı bir test veritabanı olduğu PAZARYERI_TEST_VERITABANI=1 ile
 * açıkça bildirilmişken çalışır. Yalnız VERCEL_ENV'e bakılmaz: önizleme dağıtımı ve başka sunucular da canlı veritabanını taşıyabilir.
 */
function testOrtamiEngeli(): string | undefined {
  if (process.env.VERCEL_ENV === 'production') return 'Canlı yayında test (SIT) bağlantısı kullanılamaz.';
  const veritabani = pazaryeriOrtam('SUPABASE_URL');
  if (!veritabani) return process.env.VERCEL ? 'Test (SIT) bağlantısı için ayrı test veritabanı gerekli.' : undefined;
  if (veritabani.includes(CANLI_VERITABANI)) return 'Bu ortam canlı veritabanına bağlı; test (SIT) bağlantısı açılamaz.';
  if (pazaryeriOrtam('PAZARYERI_TEST_VERITABANI') !== '1') return 'Test (SIT) bağlantısı için veritabanının test veritabanı olduğu PAZARYERI_TEST_VERITABANI=1 ile bildirilmeli.';
  return undefined;
}

/** Canlı kanal bağlantısı neden açılamaz? Önizleme/geliştirme dağıtımı gerçek mağazaya kendiliğinden yazamaz. */
function canliOrtamEngeli(): string | undefined {
  const dagitim = process.env.VERCEL_ENV;
  if (dagitim && dagitim !== 'production' && pazaryeriOrtam('PAZARYERI_ONIZLEME_CANLI') !== '1') {
    return 'Önizleme dağıtımı canlı mağazaya bağlanamaz.';
  }
  // Geri yüklenen/kopyalanan ortamda dış kanallar kilitlidir (bkz. scripts/tam-yedek.mjs)
  if (disServislerKapali()) return 'Bu ortamda dış servisler kapalı (geri yükleme/test kopyası).';
  return undefined;
}
/** Geri yüklenen/kopyalanan ortam: pazaryeri, ödeme, e-posta ve fatura iletimi kapalı (DIS_SERVISLER_KAPALI=1). */
export const disServislerKapali = () => pazaryeriOrtam('DIS_SERVISLER_KAPALI') === '1';

function apiAyari(kanal: Kanal): ApiAyari {
  const trendyol = kanal === 'trendyol';
  const kimlik = pazaryeriOrtam(trendyol ? 'TRENDYOL_SATICI_ID' : 'HEPSIBURADA_MERCHANT_ID');
  const kullanici = pazaryeriOrtam(trendyol ? 'TRENDYOL_API_KEY' : 'HEPSIBURADA_KULLANICI');
  const sifre = pazaryeriOrtam(trendyol ? 'TRENDYOL_API_SECRET' : 'HEPSIBURADA_PAROLA');
  const temsilci = trendyol ? (kimlik && `${kimlik} - SelfIntegration`) : pazaryeriOrtam('HEPSIBURADA_USER_AGENT');
  const ortam = pazaryeriOrtam(trendyol ? 'TRENDYOL_ORTAM' : 'HEPSIBURADA_ORTAM');
  if (!kimlik && !kullanici && !sifre && !temsilci) return { kanal, durum: 'kapali' };
  const kimlikGecerli = trendyol ? /^\d+$/.test(kimlik ?? '') : /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(kimlik ?? '');
  if (!kimlik || !kimlikGecerli || !kullanici || !sifre || !temsilci || /[^\x20-\x7E]/.test(temsilci)) {
    return { kanal, durum: 'eksik', neden: 'API bağlantı anahtarları eksik veya hatalı biçimde.' };
  }
  // Ortam açıkça yazılır: boş ya da tanınmayan değer hiçbir zaman kendiliğinden test ya da canlı sayılmaz.
  const testAdi = trendyol ? 'stage' : 'test';
  if (ortam !== 'canli' && ortam !== testAdi) {
    return { kanal, durum: 'eksik', neden: `${trendyol ? 'TRENDYOL_ORTAM' : 'HEPSIBURADA_ORTAM'} “canli” ya da “${testAdi}” olarak açıkça girilmeli.` };
  }
  const canli = ortam === 'canli';
  if (canli && !trendyol && kimlik.toLowerCase() === HB_SIT_KIMLIGI) {
    return { kanal, durum: 'eksik', neden: 'Canlı ortamda Hepsiburada test (SIT) mağaza kimliği kullanılamaz.' };
  }
  const neden = canli ? canliOrtamEngeli() : testOrtamiEngeli();
  if (neden) return { kanal, durum: 'eksik', neden };
  return { kanal, durum: canli ? 'canli' : 'test', kimlik, kullanici, sifre, temsilci, canli };
}

export const pazaryeriApiDurumu = (kanal: Kanal) => apiAyari(kanal).durum;
/** Bağlantı "eksik" ise nedeni (panelde gösterilir; gizli değer içermez). */
export const pazaryeriApiNedeni = (kanal: Kanal) => apiAyari(kanal).neden;
/** Siparişin hangi satıcı hesabından geldiğini ayırt eden kısa parmak izi (kimliğin kendisi kayda yazılmaz). */
export function pazaryeriHesabi(kanal: Kanal): string | undefined {
  const a = apiAyari(kanal);
  return a.kimlik ? createHash('sha256').update(`${kanal}:${a.kimlik.toLowerCase()}`).digest('hex').slice(0, 12) : undefined;
}
/** Kanala yazan işlemler neden kapalı? (undefined = açık). Test (SIT) hesabında okuma çalışır, yazma kapalıdır. */
export function kanalYazmaKapaliNedeni(kanal: Kanal): string | undefined {
  const a = apiAyari(kanal);
  if (a.durum === 'canli') return undefined;
  if (a.durum === 'test') return `${KANALLAR[kanal]} şu an test hesabıyla bağlı. Bu işlem yalnız canlı bağlantıda yapılır; test kayıtları gerçek ürün ve siparişlere yazılmaz.`;
  return `Bu sunucuda ${KANALLAR[kanal]} canlı API bağlantısı yok.${a.neden ? ' ' + a.neden : ''}`;
}
/** Hepsiburada satıcı (merchant) kimliği — ürün yükleme dosyasında her ürüne yazılır. Ayar yoksa hata. */
export const hbSaticiKimligi = () => baglanti('hepsiburada').kimlik;
export const otomatikStokYazmaAcik = () => pazaryeriOrtam('PAZARYERI_STOK_YAZ') === '1';

/**
 * Anlık sipariş bildirimi (webhook) anahtarı: kanal "x-api-key" başlığında geri yollar.
 * Ayrı bir ortam değişkeni gerekmez; sunucudaki zamanlayıcı sırrından kanal adına türetilir (HMAC-SHA256).
 * Sır yoksa bildirim kapalıdır.
 */
export function bildirimAnahtari(kanal: Kanal): string | undefined {
  const sir = [pazaryeriOrtam('PAZARYERI_BILDIRIM_ANAHTARI'), pazaryeriOrtam('ZAMANLAYICI_ANAHTARI'), pazaryeriOrtam('CRON_SECRET')]
    .find((x): x is string => !!x && x.length >= 32);
  if (!sir) return undefined;
  return createHmac('sha256', sir).update('kanal-bildirim:' + kanal).digest('base64url').slice(0, 40);
}
/** Kanalın bildirim göndereceği adres. Trendyol kuralı: adres "trendyol", "dolap", "localhost" içeremez. */
export const BILDIRIM_YOLU: Record<Kanal, string> = { trendyol: '/api/kanal-bildirim/ty', hepsiburada: '/api/kanal-bildirim/hb' };

export class PazaryeriApiHatasi extends Error {
  /** `bekleMs`: kanalın "Retry-After" ile istediği bekleme. İstek bütçesini aşıyorsa işlem sonraki tura bırakılır. */
  constructor(mesaj: string, readonly status?: number, readonly bekleMs?: number) { super(mesaj); }
}

/** Retry-After başlığı: saniye ("5") ya da HTTP tarihi. Anlaşılmazsa undefined. */
export function retryAfterMs(baslik: string | null | undefined, simdi = Date.now()): number | undefined {
  const v = baslik?.trim();
  if (!v) return undefined;
  if (/^\d{1,7}$/.test(v)) return Number(v) * 1000;
  const t = Date.parse(v);
  return Number.isFinite(t) ? Math.max(0, t - simdi) : undefined;
}
const YENIDEN_DENE = new Set([408, 429, 500, 502, 503, 504]);
const EN_COK_DENEME = 3;
/** Tek istekte en çok bu kadar beklenir; kanal daha uzun süre istiyorsa erken denenmez, işlem sonraki tura kalır. */
const EN_COK_BEKLEME_MS = 12_000;
/** Okuma (GET) isteği için bekleme süresi; undefined = bu turda yeniden denenmez. */
function tekrarBeklemesi(deneme: number, status: number | undefined, istenen: number | undefined): number | undefined {
  if (deneme + 1 >= EN_COK_DENEME || (status !== undefined && !YENIDEN_DENE.has(status))) return undefined;
  if (istenen !== undefined) return istenen <= EN_COK_BEKLEME_MS ? istenen + Math.floor(Math.random() * 250) : undefined;
  return Math.round(700 * 2 ** deneme * (0.75 + Math.random() * 0.5));
}
const beklemeNotu = (ms?: number) => ms !== undefined && ms > EN_COK_BEKLEME_MS ? ` ${Math.ceil(ms / 1000)} sn sonra yeniden denenebilir.` : '';

/** Uç noktanın beklenen yanıt türü. Okumada JSON: HTTP 200 + HTML/bozuk gövde başarı sayılmaz (QA02-008). */
export type YanitTuru = 'json' | 'bos-olabilir' | 'metin';
function govdeCoz(metinGovde: string, tur: YanitTuru, islem: string, status: number): unknown {
  if (!metinGovde.trim()) {
    if (tur !== 'json' || status === 204) return {};
    throw new PazaryeriApiHatasi(`${islem} boş yanıt döndürdü; sonuç doğrulanamadı.`, status);
  }
  try {
    return JSON.parse(metinGovde);
  } catch {
    // Etiket gibi metin uçları düz metin döndürür; yazma uçlarında yalnız kısa onay sözcükleri ("OK") kabul edilir. HTML hiçbir zaman başarı değildir.
    const html = /^\s*<(?:!doctype|html|head|body|\?xml)/i.test(metinGovde);
    if (!html && (tur === 'metin' || (tur === 'bos-olabilir' && /^\s*(?:ok|success(?:ful)?|created|accepted)\.?\s*$/i.test(metinGovde)))) return { metin: metinGovde.slice(0, 2000) };
    throw new PazaryeriApiHatasi(`${islem} beklenmeyen yanıt döndürdü (bakım ya da güvenlik sayfası olabilir). İşlem tamamlanmış sayılmadı.`, status);
  }
}
/** HTTP 200 içinde bildirilen ret: { success: false } ya da dolu errors. Kalem kalem sonuç (batch) çağıranda okunur. */
function govdeReddi(govde: unknown): string | undefined {
  const g = nesne(govde);
  const metinler = (v: unknown): string[] => Array.isArray(v)
    ? v.map((x) => metin(nesne(x).message) ?? metin(nesne(x).errorMessage) ?? metin(nesne(x).description) ?? metin(x)).filter((x): x is string => !!x) : [];
  const durum = alan(g, 'status');
  const basarisiz = alan(g, 'success') === false || alan(g, 'isSuccess') === false
    || (typeof durum === 'string' && /^(fail(ed|ure)?|error)$/i.test(durum));
  const hatalar = metinler(alan(g, 'errors'));
  if (!basarisiz && !hatalar.length) return undefined;
  return (hatalar.join(' ') || metin(alan(g, 'messageTR')) || metin(alan(g, 'message')) || metin(alan(g, 'defaultMessage')) || 'işlem reddedildi').slice(0, 400);
}

function baglanti(kanal: Kanal): Baglanti {
  const a = apiAyari(kanal);
  if (!a.kimlik || !a.kullanici || !a.sifre || !a.temsilci || a.canli === undefined) {
    throw new PazaryeriApiHatasi(`${KANALLAR[kanal]} API bağlantı ayarları eksik.${a.neden ? ' ' + a.neden : ''}`);
  }
  return { kimlik: a.kimlik, kullanici: a.kullanici, sifre: a.sifre, temsilci: a.temsilci, canli: a.canli };
}

const trendyolAdres = (a: Baglanti) => a.canli ? 'https://apigw.trendyol.com' : 'https://stageapigw.trendyol.com';
const hbAdres = (a: Baglanti, servis: 'oms' | 'listing' | 'mpfinance') =>
  `https://${servis}-external${a.canli ? '' : '-sit'}.hepsiburada.com`;
const nesne = (v: unknown): Ham => v && typeof v === 'object' && !Array.isArray(v) ? v as Ham : {};
const alan = (o: Ham, ad: string) => o[ad] ?? o[Object.keys(o).find((k) => k.toLowerCase() === ad.toLowerCase()) ?? ''];
const metin = (v: unknown) => typeof v === 'string' && v.trim() ? v.trim()
  : typeof v === 'number' && Number.isSafeInteger(v) ? String(v) : undefined;
const tamsayi = (v: unknown) => {
  const deger = metin(v);
  const n = deger && /^\d+$/.test(deger) ? Number(deger) : NaN;
  return Number.isSafeInteger(n) ? n : undefined;
};
const bekle = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function istek(a: Baglanti, url: URL, islem: string, sinyal: AbortSignal, govde?: unknown): Promise<unknown> {
  const headers = {
    Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': a.temsilci,
    Authorization: `Basic ${Buffer.from(`${a.kullanici}:${a.sifre}`).toString('base64')}`,
  };
  for (let deneme = 0; ; deneme++) {
    if (sinyal.aborted) throw new PazaryeriApiHatasi(`${islem} zaman sınırını aştı.`);
    try {
      const yanit = await fetch(url, {
        method: govde === undefined ? 'GET' : 'POST', headers, redirect: 'error',
        body: govde === undefined ? undefined : JSON.stringify(govde),
        cache: 'no-store', signal: AbortSignal.any([sinyal, AbortSignal.timeout(8000)]),
      });
      if (!yanit.ok) {
        const istenen = retryAfterMs(yanit.headers.get('retry-after'));
        await yanit.body?.cancel().catch(() => undefined);
        throw new PazaryeriApiHatasi(`${islem} HTTP ${yanit.status} döndürdü.${beklemeNotu(istenen)}`, yanit.status, istenen);
      }
      const sonuc = govdeCoz(await yanit.text(), 'json', islem, yanit.status);
      const ret = govde !== undefined ? govdeReddi(sonuc) : undefined;
      if (ret) throw new PazaryeriApiHatasi(`${islem} reddedildi: ${ret}`, 422);
      return sonuc;
    } catch (e) {
      const hata = e instanceof PazaryeriApiHatasi ? e : new PazaryeriApiHatasi(`${islem} tamamlanamadı.`);
      // Yazma isteği (POST) kendiliğinden tekrarlanmaz: karşıda uygulanmış, yalnız cevabı kaybolmuş olabilir.
      const sure = govde !== undefined || sinyal.aborted || (hata.status !== undefined && hata.status < 300)
        ? undefined : tekrarBeklemesi(deneme, hata.status, hata.bekleMs);
      if (sure === undefined) throw hata;
      await bekle(sure);
    }
  }
}

function liste(v: unknown, islem: string, ...alanlar: string[]): Ham[] {
  const govde = nesne(v);
  // Hepsiburada boş listede diziyi null döndürür: {"totalCount":0,"items":null} (SIT ortamında doğrulandı, 24.11.2026)
  const toplam = alan(govde, 'totalCount');
  const bos = (toplam === undefined || toplam === 0) && alanlar.some((k) => alan(govde, k) === null);
  const dizi = Array.isArray(v) ? v : bos ? [] : alanlar.map((k) => alan(govde, k)).find(Array.isArray);
  if (!Array.isArray(dizi) || dizi.some((x) => !x || typeof x !== 'object' || Array.isArray(x))) {
    throw new PazaryeriApiHatasi(`${islem} beklenen listeyi döndürmedi.`);
  }
  return dizi as Ham[];
}

async function trendyolSiparisleri(a: Baglanti, baslangic: number, bitis: number, sinyal: AbortSignal) {
  const islem = 'Trendyol sipariş akışı';
  const url = new URL(`/integration/order/sellers/${a.kimlik}/orders/stream`, trendyolAdres(a));
  url.searchParams.set('size', '200');
  url.searchParams.set('lastModifiedStartDate', String(baslangic));
  url.searchParams.set('lastModifiedEndDate', String(bitis));
  const paketler = new Map<string, GelenSiparis>();
  const imlecler = new Set<string>();
  while (true) {
    const yanit = nesne(await istek(a, url, islem, sinyal));
    for (const ham of liste(yanit, islem, 'content')) {
      // Paketi henüz oluşmamış sipariş (shipmentPackageId = 0): sipariş sayılmaz, gerçek paket sonraki çekimde gelir
      if (trendyolPaketiHenuzYok(ham)) continue;
      const paket = trendyolPaketi(ham);
      if (!paket) throw new PazaryeriApiHatasi('Trendyol sipariş paketinde kimlik, tarih veya adet geçersiz.');
      // Akış sabit şekilde güncelden eskiye sıralıdır; aynı paket iki sayfada görünürse ilki geçerlidir.
      if (!paketler.has(paket.anahtar)) paketler.set(paket.anahtar, paket);
    }
    if (yanit.hasMore === false) return [...paketler.values()];
    const imlec = metin(yanit.nextCursor);
    if (yanit.hasMore !== true || !imlec || imlecler.has(imlec) || paketler.size >= 5000) {
      throw new PazaryeriApiHatasi('Trendyol sipariş akışı tamamlanamadı. Veri aralığını kontrol edin.');
    }
    imlecler.add(imlec);
    url.searchParams.set('nextCursor', imlec);
    await bekle(5000); // Trendyol akış servisi için önerilen istek aralığı.
  }
}

function hbYol(a: Baglanti, kaynak: 'orders' | 'packages' | 'listings', ek = '') {
  return `/${kaynak}/merchantid/${encodeURIComponent(a.kimlik)}${ek}`;
}

async function hbSayfalari(a: Baglanti, yol: string, alanlar: string[], sinyal: AbortSignal) {
  const islem = 'Hepsiburada sipariş listesi';
  const url = new URL(yol, hbAdres(a, 'oms'));
  const limit = 50;
  const tumu: Ham[] = [];
  for (let offset = 0; offset < 5000; offset += limit) {
    url.searchParams.set('offset', String(offset));
    url.searchParams.set('limit', String(limit));
    const yanit = await istek(a, url, islem, sinyal);
    const sayfa = liste(yanit, islem, ...alanlar);
    const toplam = tamsayi(alan(nesne(yanit), 'totalCount'));
    if (toplam !== undefined && toplam > 5000) break;
    tumu.push(...sayfa);
    if (toplam !== undefined ? tumu.length >= toplam : sayfa.length < limit) return tumu;
    if (!sayfa.length) break;
  }
  throw new PazaryeriApiHatasi('Hepsiburada sipariş listesi tamamlanamadı. Satıcı panelinden siparişleri kontrol edin.');
}

function hbAcikSatir(satir: Ham, durum: string): Ham {
  const o = nesne(alan(satir, 'order'));
  const adres = nesne(alan(satir, 'shippingAddress') ?? alan(satir, 'deliveryAddress'));
  const kargo = nesne(alan(satir, 'cargoCompanyModel'));
  const para = (v: unknown) => alan(nesne(v), 'amount') ?? v;
  return {
    orderNumber: alan(satir, 'orderNumber') ?? alan(o, 'orderNumber'),
    orderDate: alan(satir, 'orderDate') ?? alan(o, 'orderDate'),
    lastStatusUpdateDate: alan(satir, 'lastStatusUpdateDate'),
    lineItemId: alan(satir, 'lineItemId') ?? alan(satir, 'id'),
    dueDate: alan(satir, 'dueDate'), sku: alan(satir, 'sku'), merchantSku: alan(satir, 'merchantSku'),
    productName: alan(satir, 'productName') ?? alan(satir, 'name'), productBarcode: alan(satir, 'productBarcode'),
    quantity: alan(satir, 'quantity'), unitPrice: para(alan(satir, 'unitPrice') ?? alan(satir, 'price')), totalPrice: para(alan(satir, 'totalPrice')),
    customerName: alan(satir, 'customerName'),
    shippingAddress: { city: alan(adres, 'city'), town: alan(adres, 'town'), district: alan(adres, 'district'), name: alan(adres, 'name') },
    cargoCompanyModel: { name: alan(kargo, 'name'), shortName: alan(kargo, 'shortName') }, cargoCompany: alan(satir, 'cargoCompany'),
    packageNumber: alan(satir, 'packageNumber'), barcode: alan(satir, 'barcode'),
    trackingNumber: alan(satir, 'trackingNumber'), status: metin(alan(satir, 'status')) ?? durum,
    // İndirimi kimin karşıladığı ve satış anı oranları (QA02-007): hbDiscount = Hepsiburada, merchantDiscount = satıcı bütçesi
    hbDiscount: alan(satir, 'hbDiscount'), merchantDiscount: alan(satir, 'merchantDiscount'),
    commission: alan(satir, 'commission'), commissionRate: alan(satir, 'commissionRate'), vatRate: alan(satir, 'vatRate'),
    // Sipariş detayında (03.12.2026 canlıda görüldü): deci = ürünün HB'deki birim desisi, hasInvoice = satıcı faturayı HB'ye yükledi.
    // HB fatura dosyasının bağlantısını vermiyor; yalnız yüklü olduğunu söylüyor.
    deci: alan(satir, 'deci'), hasInvoice: alan(satir, 'hasInvoice'),
    // Fatura kesmek için alıcı bilgisi (alan adları ilk gerçek bağlantıda doğrulanacak)
    invoice: alan(satir, 'invoice'), invoiceAddress: alan(satir, 'invoiceAddress') ?? alan(satir, 'billingAddress'),
    customer: alan(satir, 'customer'),
  };
}

async function hbSiparisleri(a: Baglanti, baslangic: number, sinyal: AbortSignal) {
  const akislar = [
    { yol: hbYol(a, 'orders', '/paymentawaiting'), durum: 'Awaiting' },
    { yol: hbYol(a, 'orders'), durum: 'Open' },
    { yol: hbYol(a, 'packages'), durum: 'Packaged' },
    { yol: hbYol(a, 'packages', '/shipped'), durum: 'Shipped', tarih: 'shippedDate' },
    { yol: hbYol(a, 'packages', '/delivered'), durum: 'Delivered', tarih: 'deliveredDate' },
    { yol: hbYol(a, 'packages', '/undelivered'), durum: 'UnDelivered', tarih: 'unDeliveredDate' },
    { yol: hbYol(a, 'orders', '/cancelled'), durum: 'Cancelled', tarih: 'cancelDate' },
  ];
  const sayfalar = await Promise.all(akislar.map(({ yol }) => hbSayfalari(a, yol, ['items', 'packages', 'orders'], sinyal)));
  const bekleyen = new Map<string, Ham>();
  const detaylar = new Map<string, string>();
  for (const [i, akis] of akislar.entries()) {
    for (const kayit of sayfalar[i]!) {
      const olay = tarihOku(akis.tarih ? alan(kayit, akis.tarih) : undefined);
      if (olay && Date.parse(olay) < baslangic) continue;
      const alt = alan(kayit, 'items') ?? alan(kayit, 'orders') ?? alan(kayit, 'lineItems');
      const satirlar = Array.isArray(alt) && alt.length ? alt.map(nesne) : [kayit];
      for (const satir of satirlar) {
        const no = metin(alan(satir, 'orderNumber') ?? alan(kayit, 'orderNumber'));
        if (!no) throw new PazaryeriApiHatasi('Hepsiburada sipariş listesinde sipariş numarası eksik.');
        if (akis.durum === 'Awaiting') {
          const kalem = hbAcikSatir({ ...kayit, ...satir, orderNumber: no }, 'Awaiting');
          kalem.status = 'Awaiting';
          const satirId = metin(kalem.lineItemId);
          if (!satirId) throw new PazaryeriApiHatasi('Hepsiburada bekleyen siparişinde kalem kimliği eksik.');
          bekleyen.set(`${no}:${satirId}`, kalem);
        } else detaylar.set(no, akis.durum);
      }
    }
  }
  const siparisler: Ham[] = [...bekleyen.values()].filter((s) => !detaylar.has(String(s.orderNumber)));
  if (detaylar.size > 500) {
    throw new PazaryeriApiHatasi('Hepsiburada sipariş sayısı bir aktarımın kapasitesini aştı. Satıcı panelinden siparişleri kontrol edin.');
  }
  const sirali = [...detaylar];
  for (let i = 0; i < sirali.length; i += 8) {
    const grup = await Promise.all(sirali.slice(i, i + 8).map(async ([no, durum]) => {
      const islem = 'Hepsiburada sipariş detayı';
      const yol = hbYol(a, 'orders', `/ordernumber/${encodeURIComponent(no)}`);
      const detay = nesne(await istek(a, new URL(yol, hbAdres(a, 'oms')), islem, sinyal));
      const kalemler = liste(detay, islem, 'items', 'lineItems');
      if (!kalemler.length) throw new PazaryeriApiHatasi('Hepsiburada sipariş detayı kalem içermiyor.');
      return kalemler.map((k) => {
        // Sipariş genelindeki iptal durumunu diğer satırlara yayma. Kalem durumu detaydan gelmeli.
        const kimlik = alan(k, 'lineItemId') ?? alan(k, 'id');
        const kalemDurumu = metin(alan(k, 'status') ?? alan(k, 'lineItemStatus'));
        if (!metin(kimlik) || (!kalemDurumu && kalemler.length > 1)) {
          throw new PazaryeriApiHatasi('Hepsiburada sipariş detayında kalem durumu veya kimliği eksik.');
        }
        return hbAcikSatir({
          ...k, lineItemId: kimlik, status: kalemDurumu ?? durum, orderNumber: no,
          orderDate: alan(k, 'orderDate') ?? alan(detay, 'orderDate'),
          customerName: alan(k, 'customerName') ?? alan(nesne(alan(detay, 'customer')), 'name'),
          shippingAddress: alan(k, 'shippingAddress') ?? alan(detay, 'shippingAddress'),
          invoice: alan(k, 'invoice') ?? alan(detay, 'invoice'),
          invoiceAddress: alan(k, 'invoiceAddress') ?? alan(detay, 'invoiceAddress') ?? alan(detay, 'billingAddress'),
          customer: alan(k, 'customer') ?? alan(detay, 'customer'),
        }, durum);
      });
    }));
    siparisler.push(...grup.flat());
  }
  return hepsiburadaSatirlari(siparisler);
}

/**
 * Hepsiburada sipariş detayına bakıp faturanın HB'ye yüklenip yüklenmediğini söyler (kalemde `hasInvoice: true`). Yalnız okur.
 * 06.12.2026: sipariş eşitlemesi yalnız son değişen paketleri okuduğu için, teslimden SONRA HB satıcı panelinden yüklenen
 * fatura hiç görülmüyordu; sipariş panelde "Fatura kesilecek" kalıyordu. Sipariş detayı kalemsizse undefined (bilinmiyor).
 */
export async function hbFaturaYukluMu(siparisNo: string, sinyal: AbortSignal): Promise<boolean | undefined> {
  const a = baglanti('hepsiburada');
  const islem = 'Hepsiburada sipariş detayı';
  const yol = hbYol(a, 'orders', `/ordernumber/${encodeURIComponent(siparisNo)}`);
  const kalemler = liste(nesne(await istek(a, new URL(yol, hbAdres(a, 'oms')), islem, sinyal)), islem, 'items', 'lineItems');
  if (!kalemler.length) return undefined;
  return hbPaketlerFaturaliMi(kalemler.map((k) => ({
    packageNumber: alan(k, 'packageNumber'), status: alan(k, 'status') ?? alan(k, 'lineItemStatus'), hasInvoice: alan(k, 'hasInvoice'),
  })));
}

export function kanalSiparisAl(kanal: Kanal, baslangic: number, bitis: number, sinyal: AbortSignal) {
  const a = baglanti(kanal);
  return kanal === 'trendyol' ? trendyolSiparisleri(a, baslangic, bitis, sinyal) : hbSiparisleri(a, baslangic, sinyal);
}

export type StokKalemi = { urunId: string; kod: string; stok: number };
/** Kanaldaki ilanın anlık hali. fiyat = satış fiyatı, listeFiyati = üstü çizili fiyat (TL, KDV dahil). */
/**
 * `merchantSkuHam`: satıcı stok kodunun Hepsiburada'da kayıtlı HAM hali (kırpılmamış). Eşleştirme kırpılmış kodla yapılır,
 * ama yazma isteklerinde (stok/fiyat) HB kodu birebir ister: sonunda boşluk olan bir kodu ("602-410-06-000/0 ") kırpıp
 * göndermek "MismatchingSkusSpecified" ile reddedilir ve stok hiç güncellenmez (04.12.2026 canlıda görüldü).
 */
export type KanalIlani = { stok: number; hbSku?: string; merchantSku?: string; merchantSkuHam?: string; fiyat?: number; listeFiyati?: number };

/** HB'ye yazarken kullanılacak satıcı stok kodu: HB'deki ham kod, yoksa kırpılmış kod, o da yoksa sitedeki kod. */
export const hbYazmaKodu = (ilan: { merchantSku?: string; merchantSkuHam?: string } | undefined, yedek: string) =>
  ilan?.merchantSkuHam ?? ilan?.merchantSku ?? yedek;

/** HB yanıtındaki satıcı kodunun ham hali; kırpılmış haliyle aynıysa ayrıca saklanmaz. */
const hamKod = (v: unknown) => (typeof v === 'string' && v.trim() && v !== v.trim() ? v : undefined);
const tutar = (v: unknown) => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v.replace(',', '.')) : NaN;
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : undefined;
};
const pozitifTutar = (v: unknown) => {
  const t = tutar(v);
  return t !== undefined && t > 0 ? t : undefined;
};

export async function kanalStokOku(kanal: Kanal, kodlar: string[], sinyal: AbortSignal): Promise<Map<string, KanalIlani>> {
  const a = baglanti(kanal);
  const sonuc = new Map<string, KanalIlani>();
  if (kanal === 'trendyol') {
    const islem = 'Trendyol stok sorgusu';
    for (let i = 0; i < kodlar.length; i += 50) {
      const url = new URL(`/integration/product/sellers/${a.kimlik}/products/approved/inventory-and-price`, trendyolAdres(a));
      url.searchParams.set('barcodes', kodlar.slice(i, i + 50).join(','));
      url.searchParams.set('size', '100');
      for (const urun of liste(await istek(a, url, islem, sinyal), islem, 'content')) {
        for (const varyant of liste(urun, islem, 'variants')) {
          const kod = metin(varyant.barcode);
          const stok = tamsayi(varyant.quantity);
          // Belge (filterApprovedProductsInventoryAndPrice): salePrice/listPrice varyantta; eski yanıtta price nesnesinde.
          const fiyat = nesne(varyant.price);
          if (kod && stok !== undefined) sonuc.set(kod, {
            stok, fiyat: pozitifTutar(varyant.salePrice) ?? pozitifTutar(fiyat.salePrice), listeFiyati: pozitifTutar(varyant.listPrice) ?? pozitifTutar(fiyat.listPrice),
          });
        }
      }
    }
    return sonuc;
  }
  const islem = 'Hepsiburada stok sorgusu';
  // Filtre parametresi "merchantSkuList" (virgülle ayrılmış). Bazı ürünler satıcı tarafından HBCV... (hepsiburadaSku)
  // koduyla eşleştirilmiş olabileceği için merchantSkuList'te bulunmayanlar tam ilan listesinden (hbSku/merchantSku) tamamlanır.
  const sorgulanabilir = [...new Set(kodlar.filter((k) => k && !k.includes(',')))];
  const dogrudanMerchant = sorgulanabilir.filter((k) => !/^HB[A-Z0-9]{8,}$/i.test(k));
  for (let i = 0; i < dogrudanMerchant.length; i += 20) {
    const parca = dogrudanMerchant.slice(i, i + 20);
    const url = new URL(hbYol(a, 'listings'), hbAdres(a, 'listing'));
    url.searchParams.set('merchantSkuList', parca.join(','));
    url.searchParams.set('limit', '50');
    url.searchParams.set('offset', '0');
    let kayitlar: Ham[] = [];
    try {
      kayitlar = liste(await istek(a, url, islem, sinyal), islem, 'listings', 'items');
    } catch (e) {
      // Filtredeki kodların hiçbiri bulunamazsa HB 404 (ListingNotFoundException) döndürür (04.12.2026 canlıda; ör. kod
      // HB'de sonunda boşlukla kayıtlı). Bu hata bütün stok eşitlemesini durdurmamalı: kodlar tam ilan listesinden tamamlanır.
      if (!(e instanceof PazaryeriApiHatasi && e.status === 404)) throw e;
    }
    for (const kod of parca) {
      const kayit = kayitlar.filter((u) => metin(alan(u, 'merchantSku'))?.toLocaleUpperCase('en-US') === kod.toLocaleUpperCase('en-US'));
      if (kayit.length !== 1) continue;
      const stok = tamsayi(alan(kayit[0]!, 'availableStock'));
      const hbSku = metin(alan(kayit[0]!, 'hepsiburadaSku'));
      const merchantSku = metin(alan(kayit[0]!, 'merchantSku'));
      const merchantSkuHam = hamKod(alan(kayit[0]!, 'merchantSku'));
      if (stok !== undefined && hbSku) sonuc.set(kod, { stok, hbSku, merchantSku, ...(merchantSkuHam ? { merchantSkuHam } : {}), fiyat: tutar(alan(kayit[0]!, 'price')) });
    }
  }
  const kalanKodlar = sorgulanabilir.filter((k) => !sonuc.has(k));
  if (kalanKodlar.length) {
    const tumu = await hbTumIlanlar(sinyal);
    for (const kod of kalanKodlar) {
      const ust = kod.toLocaleUpperCase('en-US');
      const eslesen = tumu.filter((x) => x.hbSku.toLocaleUpperCase('en-US') === ust || x.merchantSku.toLocaleUpperCase('en-US') === ust);
      if (eslesen.length === 1 && eslesen[0]!.stok !== undefined) {
        const b = eslesen[0]!;
        sonuc.set(kod, { stok: b.stok!, hbSku: b.hbSku, merchantSku: b.merchantSku, ...(b.merchantSkuHam ? { merchantSkuHam: b.merchantSkuHam } : {}), fiyat: b.fiyat });
      }
    }
  }
  return sonuc;
}

export type HbIlani = { hbSku: string; merchantSku: string; merchantSkuHam?: string; fiyat?: number; stok?: number; satista: boolean };

/** Hepsiburada'daki tüm ilanlar (listing API, sayfa başına 100, en fazla 5.000). */
export async function hbTumIlanlar(sinyal: AbortSignal): Promise<HbIlani[]> {
  const a = baglanti('hepsiburada');
  const islem = 'Hepsiburada ilan listesi';
  const sonuc: HbIlani[] = [];
  for (let offset = 0; offset < 5000; offset += 100) {
    const url = new URL(hbYol(a, 'listings'), hbAdres(a, 'listing'));
    url.searchParams.set('limit', '100');
    url.searchParams.set('offset', String(offset));
    const yanit = await istek(a, url, islem, sinyal);
    const sayfa = liste(yanit, islem, 'listings', 'items');
    for (const x of sayfa) {
      const hbSku = metin(alan(x, 'hepsiburadaSku'));
      const merchantSku = metin(alan(x, 'merchantSku'));
      if (!hbSku || !merchantSku) continue;
      const merchantSkuHam = hamKod(alan(x, 'merchantSku'));
      sonuc.push({ hbSku, merchantSku, ...(merchantSkuHam ? { merchantSkuHam } : {}), fiyat: tutar(alan(x, 'price')), stok: tamsayi(alan(x, 'availableStock')), satista: alan(x, 'isSalable') !== false });
    }
    const toplam = tamsayi(alan(nesne(yanit), 'totalCount'));
    if (sayfa.length < 100 || (toplam !== undefined && offset + 100 >= toplam)) return sonuc;
  }
  throw new PazaryeriApiHatasi('Hepsiburada ilan listesi 5.000 ilan sınırına ulaştı; liste eksik olduğu için kullanılmadı.');
}

/**
 * Hepsiburada Komisyon Bilgisi Sorgulama (listing API, GET /commissions/merchantid/{id}?skuList=…, en fazla 50 HB SKU).
 * Yanıt (SIT ortamında doğrulandı, 25.11.2026): { commissions: [{ listingId, hepsiburadaSku, merchantSku, rate (% olarak, ör. 9),
 * paymentTermInDays, price, pricings }] }. Komisyon, KDV dahil satış fiyatı üzerinden + KDV hesaplanır.
 */
export async function hbKomisyonlari(hbSkular: string[], sinyal: AbortSignal): Promise<Map<string, { oranBp: number; vadeGun?: number; merchantSku?: string; fiyat?: number }>> {
  const a = baglanti('hepsiburada');
  const islem = 'Hepsiburada komisyon sorgusu';
  const sonuc = new Map<string, { oranBp: number; vadeGun?: number; merchantSku?: string; fiyat?: number }>();
  const skular = [...new Set(hbSkular.filter((s) => /^[A-Za-z0-9-]{3,40}$/.test(s)))];
  for (let i = 0; i < skular.length; i += 50) {
    const url = new URL(`/commissions/merchantid/${encodeURIComponent(a.kimlik)}`, hbAdres(a, 'listing'));
    url.searchParams.set('skuList', skular.slice(i, i + 50).join(','));
    for (const x of liste(await istek(a, url, islem, sinyal), islem, 'commissions')) {
      const hbSku = metin(alan(x, 'hepsiburadaSku'));
      const oranHam = alan(x, 'rate');
      const oran = typeof oranHam === 'number' ? oranHam : typeof oranHam === 'string' ? Number(oranHam.replace(',', '.')) : NaN;
      if (!hbSku || !Number.isFinite(oran) || oran < 0 || oran > 50) continue;
      sonuc.set(hbSku, {
        oranBp: Math.round(oran * 100), vadeGun: tamsayi(alan(x, 'paymentTermInDays')),
        merchantSku: metin(alan(x, 'merchantSku')), fiyat: tutar(alan(x, 'price')),
      });
    }
  }
  return sonuc;
}

export async function kanalStokGonder(
  kanal: Kanal, kalemler: StokKalemi[], ilanlar: Map<string, KanalIlani>, sinyal: AbortSignal,
): Promise<string> {
  const a = baglanti(kanal);
  const islem = `${KANALLAR[kanal]} stok gönderimi`;
  let id: string | undefined;
  if (kanal === 'trendyol') {
    const url = new URL(`/integration/inventory/sellers/${a.kimlik}/products/price-and-inventory`, trendyolAdres(a));
    const items = kalemler.map((k) => ({ barcode: k.kod, quantity: k.stok }));
    id = metin(nesne(await istek(a, url, islem, sinyal, { items })).batchRequestId);
  } else {
    const url = new URL(hbYol(a, 'listings', '/stock-uploads'), hbAdres(a, 'listing'));
    const govde = kalemler.map((k) => {
      const ilan = ilanlar.get(k.kod);
      return { merchantSku: hbYazmaKodu(ilan, k.kod), hepsiburadaSku: ilan?.hbSku, availableStock: k.stok };
    });
    id = metin(alan(nesne(await istek(a, url, islem, sinyal, govde)), 'id'));
  }
  if (!id) throw new PazaryeriApiHatasi(`${islem} takip kimliği döndürmedi.`);
  return id;
}

export type FiyatKalemi = { urunId: string; kod: string; fiyat: number };

/**
 * Yalnız fiyat gönderir (adet gönderilmez; stok eşitlemesi ayrı çalışır).
 * Trendyol updatePriceAndInventory: { items: [{ barcode, salePrice, listPrice }] } — yalnız barcode zorunlu, en fazla 1000;
 *   aynı istek 15 dk içinde tekrarlanamaz. Liste fiyatı = satış fiyatı (üstü çizili fiyat yok).
 * Hepsiburada listing price-uploads: [{ merchantSku, hepsiburadaSku, price }] (developers.hepsiburada.com, 23.11.2026).
 */
export async function kanalFiyatGonder(
  kanal: Kanal, kalemler: FiyatKalemi[], ilanlar: Map<string, KanalIlani>, sinyal: AbortSignal,
): Promise<string> {
  if (!kalemler.length || kalemler.length > 1000) throw new PazaryeriApiHatasi('Bir seferde 1–1000 fiyat gönderilebilir.');
  if (kalemler.some((k) => !(k.fiyat > 0))) throw new PazaryeriApiHatasi('Sıfır veya geçersiz fiyat gönderilemez.');
  const a = baglanti(kanal);
  const islem = `${KANALLAR[kanal]} fiyat gönderimi`;
  let id: string | undefined;
  if (kanal === 'trendyol') {
    const url = new URL(`/integration/inventory/sellers/${a.kimlik}/products/price-and-inventory`, trendyolAdres(a));
    const items = kalemler.map((k) => ({ barcode: k.kod, salePrice: k.fiyat, listPrice: k.fiyat }));
    id = metin(nesne(await istek(a, url, islem, sinyal, { items })).batchRequestId);
  } else {
    const url = new URL(hbYol(a, 'listings', '/price-uploads'), hbAdres(a, 'listing'));
    const govde = kalemler.map((k) => {
      const ilan = ilanlar.get(k.kod);
      return { merchantSku: hbYazmaKodu(ilan, k.kod), hepsiburadaSku: ilan?.hbSku, price: k.fiyat };
    });
    id = metin(alan(nesne(await istek(a, url, islem, sinyal, govde)), 'id'));
  }
  if (!id) throw new PazaryeriApiHatasi(`${islem} takip kimliği döndürmedi.`);
  return id;
}

/**
 * Fiyat gönderiminin sonucu. Reddedilen ilanlar sebebiyle döner.
 * Trendyol: toplu istek sonucu. Hepsiburada: price-uploads/id/{id} → status (Ready → Done), errors[] ve priceValidations[].
 * HB fiyatı platform aralığı dışında bulursa yüklemeyi yine "Done" yapar ama ilanı MinLock/MaxLock ile kilitler
 * ve satışa kapatır (SIT ortamında doğrulandı, 24.11.2026) — bu da ret sayılır.
 */
export async function kanalFiyatSonucu(
  kanal: Kanal, id: string, sinyal: AbortSignal,
): Promise<{ bekliyor: boolean; reddedilen: { kod: string; sebep: string }[]; basarili: string[] }> {
  const a = baglanti(kanal);
  const islem = `${KANALLAR[kanal]} fiyat gönderim sonucu`;
  if (kanal === 'hepsiburada') {
    const url = new URL(hbYol(a, 'listings', `/price-uploads/id/${encodeURIComponent(id)}`), hbAdres(a, 'listing'));
    const yanit = nesne(await istek(a, url, islem, sinyal));
    const durum = metin(alan(yanit, 'status'))?.toLowerCase();
    if (durum !== 'done') return { bekliyor: !(durum && ['failed', 'error', 'cancelled'].includes(durum)), reddedilen: [], basarili: [] };
    const dizi = (v: unknown) => Array.isArray(v) ? v.map(nesne) : [];
    const reddedilen: { kod: string; sebep: string }[] = [];
    for (const h of dizi(alan(yanit, 'errors'))) {
      const kod = metin(alan(h, 'merchantSku')) ?? metin(alan(h, 'hepsiburadaSku'));
      const sebep = dizi(alan(h, 'errors')).map((x) => metin(alan(x, 'message')) ?? metin(alan(x, 'description'))).filter(Boolean).join('; ')
        || (Array.isArray(alan(h, 'errors')) ? (alan(h, 'errors') as unknown[]).map(String).join('; ') : '');
      if (kod) reddedilen.push({ kod, sebep: (sebep || 'Hepsiburada fiyatı kabul etmedi.').slice(0, 300) });
    }
    for (const v of dizi(alan(yanit, 'priceValidations'))) {
      const kod = metin(alan(v, 'merchantSku')) ?? metin(alan(v, 'hepsiburadaSku'));
      const tur = metin(alan(v, 'type'));
      if (!kod || reddedilen.some((r) => r.kod === kod)) continue;
      const sebep = tur === 'MinLock' ? 'Hepsiburada fiyatı platformdaki fiyat aralığının altında bulup ilanı kilitledi (satışa kapalı).'
        : tur === 'MaxLock' ? 'Hepsiburada fiyatı platformdaki fiyat aralığının üstünde bulup ilanı kilitledi (satışa kapalı).'
        : metin(alan(v, 'description')) ?? 'Hepsiburada fiyat denetimine takıldı.';
      reddedilen.push({ kod, sebep: (sebep + ' Fiyattan eminseniz Hepsiburada satıcı panelinde Envanter ekranından kilidi kaldırın.').slice(0, 300) });
    }
    return { bekliyor: false, reddedilen, basarili: [] };
  }
  const yol = `/integration/product/sellers/${a.kimlik}/products/batch-requests/${encodeURIComponent(id)}`;
  const yanit = nesne(await istek(a, new URL(yol, trendyolAdres(a)), islem, sinyal));
  if (yanit.status === 'IN_PROGRESS') return { bekliyor: true, reddedilen: [], basarili: [] };
  const reddedilen: { kod: string; sebep: string }[] = [];
  const basarili: string[] = [];
  for (const x of liste(yanit, islem, 'items')) {
    const kod = metin(nesne(x.requestItem).barcode);
    if (!kod) continue;
    if (x.status === 'SUCCESS') basarili.push(kod);
    else if (x.status === 'FAILED') {
      const sebepler = Array.isArray(x.failureReasons) ? x.failureReasons.map((r) => String(r)).join('; ') : '';
      reddedilen.push({ kod, sebep: (sebepler || 'Trendyol fiyatı kabul etmedi.').slice(0, 300) });
    } else return { bekliyor: true, reddedilen: [], basarili: [] };
  }
  return { bekliyor: false, reddedilen, basarili };
}

export type TrendyolIlanOzeti = { barkod: string; stokKodu?: string; anaKod?: string; fiyat?: number; listeFiyati?: number; stok?: number };

/** Trendyol'daki tüm onaylı ilanlar (barkod, stok kodu, fiyat, stok). Sayfa başına 100; en fazla 10.000 ilan. */
export async function trendyolTumIlanlar(sinyal: AbortSignal): Promise<TrendyolIlanOzeti[]> {
  const a = baglanti('trendyol');
  const islem = 'Trendyol ilan listesi';
  const sonuc = new Map<string, TrendyolIlanOzeti>();
  for (let sayfa = 0; sayfa < 100; sayfa++) {
    const url = new URL(`/integration/product/sellers/${a.kimlik}/products/approved/inventory-and-price`, trendyolAdres(a));
    url.searchParams.set('page', String(sayfa));
    url.searchParams.set('size', '100');
    const yanit = nesne(await istek(a, url, islem, sinyal));
    const icerik = liste(yanit, islem, 'content');
    for (const urun of icerik) {
      for (const v of liste(urun, islem, 'variants')) {
        const barkod = metin(v.barcode);
        if (!barkod) continue;
        const fiyat = nesne(v.price);
        sonuc.set(barkod, {
          barkod, stokKodu: metin(v.stockCode), anaKod: metin(urun.productMainId),
          fiyat: pozitifTutar(v.salePrice) ?? pozitifTutar(fiyat.salePrice), listeFiyati: pozitifTutar(v.listPrice) ?? pozitifTutar(fiyat.listPrice), stok: tamsayi(v.quantity),
        });
      }
    }
    const toplamSayfa = tamsayi(yanit.totalPages) ?? 0;
    if (!icerik.length && sayfa + 1 < toplamSayfa) throw new PazaryeriApiHatasi('Trendyol ilan listesi eksik geldi; birkaç dakika sonra yeniden denenecek.');
    if (!icerik.length || sayfa + 1 >= toplamSayfa) return [...sonuc.values()];
  }
  throw new PazaryeriApiHatasi('Trendyol ilan listesi 10.000 ilan sınırına ulaştı; liste eksik olduğu için kullanılmadı.');
}

export async function kanalStokSonucu(
  kanal: Kanal, id: string, kalemler: StokKalemi[], sinyal: AbortSignal,
): Promise<{ bekliyor: boolean; basarili: Set<string>; hatalar?: string[] }> {
  const a = baglanti(kanal);
  const islem = `${KANALLAR[kanal]} stok gönderim sonucu`;
  if (kanal === 'trendyol') {
    const yol = `/integration/product/sellers/${a.kimlik}/products/batch-requests/${encodeURIComponent(id)}`;
    const yanit = nesne(await istek(a, new URL(yol, trendyolAdres(a)), islem, sinyal));
    const kalem = liste(yanit, islem, 'items');
    const islenen = kalem.filter((k) => ['SUCCESS', 'FAILED'].includes(String(k.status)));
    if (islenen.length < kalemler.length || yanit.status === 'IN_PROGRESS') return { bekliyor: true, basarili: new Set() };
    const basarili = new Set<string>();
    // Ret sebebi (failureReasons) saklanır: 13.12'de Stanley'nin 1 adedi günlerce reddedildi, panel yalnız "doğrulanamadı" yazıyordu
    const hatalar: string[] = [];
    for (const x of islenen) {
      const istekKalemi = nesne(x.requestItem);
      const kod = metin(istekKalemi.barcode);
      const adet = tamsayi(istekKalemi.quantity);
      if (x.status === 'SUCCESS' && kod && kalemler.some((k) => k.kod === kod && k.stok === adet)) basarili.add(kod);
      else if (x.status === 'FAILED') {
        const sebep = (Array.isArray(x.failureReasons) ? x.failureReasons : []).map((r) => metin(r) ?? metin(nesne(r).message)).filter(Boolean).join('; ');
        hatalar.push(`${kod ?? 'barkodsuz satır'}: ${sebep || 'istek reddedildi, sebep bildirilmedi'}`.slice(0, 300));
      }
    }
    return { bekliyor: false, basarili, ...(hatalar.length ? { hatalar } : {}) };
  }
  const url = new URL(hbYol(a, 'listings', `/stock-uploads/id/${encodeURIComponent(id)}`), hbAdres(a, 'listing'));
  const yanit = nesne(await istek(a, url, islem, sinyal));
  const durum = metin(alan(yanit, 'status'))?.toLowerCase();
  if (durum !== 'done') {
    if (durum && ['failed', 'error', 'cancelled'].includes(durum)) return { bekliyor: false, basarili: new Set() };
    return { bekliyor: true, basarili: new Set() };
  }
  // HB yüklemeyi "Done" yapıp satır hatalarını errors[] içinde döndürür (ör. MismatchingSkusSpecified, 04.12.2026 canlıda).
  // Hatalı satırın sebebi panelde gösterilir; hatasız satırlar ilan adedi okunarak doğrulanır (kuyruğun tamamlanması
  // tek başına satırların uygulandığını göstermez). Eskiden tek bir satır hatası bütün satırları başarısız sayıyordu.
  const hatalar = hbYuklemeHatalari(alan(yanit, 'errors'));
  const ilanlar = await kanalStokOku(kanal, kalemler.map((k) => k.kod), sinyal);
  return {
    bekliyor: false,
    basarili: new Set(kalemler.filter((k) => ilanlar.get(k.kod)?.stok === k.stok).map((k) => k.kod)),
    ...(hatalar.length ? { hatalar } : {}),
  };
}

/**
 * HB yükleme sonucundaki satır hataları → "602-410-06-000/0: MismatchingSkusSpecified – …" biçiminde kısa metinler.
 * Biçim (canlı, 04.12.2026): errors: [{ elementNo, hepsiburadaSku, merchantSku, errors: ["Kod - açıklama"] }].
 */
export function hbYuklemeHatalari(v: unknown): string[] {
  const satirlar = Array.isArray(v) ? v : Object.keys(nesne(v)).length ? [v] : [];
  return satirlar.slice(0, 20).map((x) => {
    const h = nesne(x);
    const kod = metin(alan(h, 'merchantSku')) ?? metin(alan(h, 'hepsiburadaSku')) ?? `satır ${metin(String(alan(h, 'elementNo') ?? '')) ?? '?'}`;
    const ic = alan(h, 'errors');
    const sebep = (Array.isArray(ic) ? ic.map((e) => metin(e) ?? metin(alan(nesne(e), 'message')) ?? metin(alan(nesne(e), 'description'))).filter(Boolean).join('; ') : '')
      || metin(alan(h, 'message')) || metin(x) || 'Hepsiburada satırı kabul etmedi';
    return `${kod}: ${sebep}`.slice(0, 300);
  });
}

/**
 * Trendyol'a tek bir istek (ürün, fiyat, paket, fatura, finans servisleri için; bkz. trendyolApi.ts).
 * `yol` /integration sonrasını içerir. Hata gövdesindeki Trendyol mesajı (errors[].message) okunur.
 * Yazma istekleri (POST/PUT) otomatik tekrar edilmez.
 */
export async function trendyolCagir(
  yol: (saticiId: string) => string, islem: string, sinyal: AbortSignal,
  secenek: {
    yontem?: 'GET' | 'POST' | 'PUT' | 'DELETE'; json?: unknown; form?: FormData;
    sorgu?: Record<string, string | number | undefined> | ((saticiId: string) => Record<string, string | number | undefined>);
    /** Beklenen yanıt. Okumada varsayılan JSON; yazma uçları belgede boş 200 döndürebildiği için varsayılan "bos-olabilir". */
    yanit?: YanitTuru;
  } = {},
): Promise<unknown> {
  const a = baglanti('trendyol');
  const url = new URL('/integration' + yol(a.kimlik), trendyolAdres(a));
  const sorgu = typeof secenek.sorgu === 'function' ? secenek.sorgu(a.kimlik) : secenek.sorgu;
  for (const [k, v] of Object.entries(sorgu ?? {})) if (v !== undefined && v !== '') url.searchParams.set(k, String(v));
  const yontem = secenek.yontem ?? (secenek.json !== undefined || secenek.form ? 'POST' : 'GET');
  const headers: Record<string, string> = {
    Accept: 'application/json', 'User-Agent': a.temsilci,
    Authorization: `Basic ${Buffer.from(`${a.kullanici}:${a.sifre}`).toString('base64')}`,
  };
  if (secenek.json !== undefined) headers['Content-Type'] = 'application/json';
  for (let deneme = 0; ; deneme++) {
    if (sinyal.aborted) throw new PazaryeriApiHatasi(`${islem} zaman sınırını aştı.`);
    let yanit: Response;
    try {
      yanit = await fetch(url, {
        method: yontem, headers, redirect: 'error', cache: 'no-store',
        body: secenek.form ?? (secenek.json === undefined ? undefined : JSON.stringify(secenek.json)),
        signal: AbortSignal.any([sinyal, AbortSignal.timeout(15_000)]),
      });
    } catch {
      const sure = yontem === 'GET' && !sinyal.aborted ? tekrarBeklemesi(deneme, undefined, undefined) : undefined;
      if (sure !== undefined) { await bekle(sure); continue; }
      throw new PazaryeriApiHatasi(`${islem} tamamlanamadı. Bağlantıyı kontrol edin.`);
    }
    const govde = await yanit.text().catch(() => undefined);
    if (govde === undefined) throw new PazaryeriApiHatasi(`${islem} yanıtı okunamadı; sonuç doğrulanamadı.`, yanit.status);
    if (!yanit.ok) {
      const istenen = retryAfterMs(yanit.headers.get('retry-after'));
      const sure = yontem === 'GET' && !sinyal.aborted ? tekrarBeklemesi(deneme, yanit.status, istenen) : undefined;
      if (sure !== undefined) { await bekle(sure); continue; }
      let ayrinti = '';
      try {
        const h = nesne(JSON.parse(govde));
        // Trendyol hata gövdesi: { errors: [{ key, message, errorCode }] } ya da { message | detail | title | exception }
        const hatalar = Array.isArray(h.errors)
          ? h.errors.map((x) => { const o = nesne(x); return metin(o.message) ?? metin(o.errorMessage) ?? metin(o.key) ?? metin(o.errorCode); }).filter(Boolean) : [];
        ayrinti = (hatalar.length ? hatalar.join(' ')
          : metin(h.message) ?? metin(h.errorMessage) ?? metin(h.detail) ?? metin(h.title) ?? metin(h.error) ?? metin(h.exception) ?? '').slice(0, 400);
      } catch { /* gövde JSON değil */ }
      const genel = yanit.status === 401 || yanit.status === 403 ? ' API bilgilerini ve yetkisini kontrol edin.'
        : yanit.status === 429 ? ' Trendyol istek sınırına ulaşıldı, biraz sonra tekrar deneyin.' : '';
      throw new PazaryeriApiHatasi(`${islem} HTTP ${yanit.status} döndürdü.${ayrinti ? ' Trendyol: ' + ayrinti : ''}${genel}${beklemeNotu(istenen)}`, yanit.status, istenen);
    }
    const sonuc = govdeCoz(govde, secenek.yanit ?? (yontem === 'GET' ? 'json' : 'bos-olabilir'), islem, yanit.status);
    const ret = yontem === 'GET' ? undefined : govdeReddi(sonuc);
    if (ret) throw new PazaryeriApiHatasi(`${islem} reddedildi. Trendyol: ${ret}`, 422);
    return sonuc;
  }
}

/**
 * Trendyol'un kendi sunucusundaki dosyayı (ör. paketteki invoiceLink: https://apigw.trendyol.com/sapigw/customer-invoices/…)
 * API kimliğiyle indirir. Bu bağlantılar tarayıcıda giriş istediği için doğrudan açılınca hata verir (25.11.2026).
 * Yanıt dosyanın kendisi (PDF/JPEG/PNG) ya da dosya adresini taşıyan JSON olabilir; ikisi de işlenir. En fazla 8 MB.
 */
export async function trendyolDosyaIndir(link: string, sinyal: AbortSignal): Promise<{ veri: Buffer; tur: 'application/pdf' | 'image/jpeg' | 'image/png' }> {
  const a = baglanti('trendyol');
  const izinli = (u: URL) => u.protocol === 'https:' && ['apigw.trendyol.com', 'stageapigw.trendyol.com'].includes(u.hostname);
  let url: URL;
  try { url = new URL(link); } catch { throw new PazaryeriApiHatasi('Trendyol fatura bağlantısı geçersiz.'); }
  if (!izinli(url)) throw new PazaryeriApiHatasi('Bağlantı Trendyol sunucusuna ait değil.');
  const turBul = (b: Buffer) => b.subarray(0, 5).toString() === '%PDF-' ? 'application/pdf' as const
    : b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' as const : b.subarray(1, 4).toString() === 'PNG' ? 'image/png' as const : undefined;
  for (let adim = 0; adim < 3; adim++) {
    const kimlikli = izinli(url);
    const y = await fetch(url, {
      headers: {
        Accept: 'application/pdf,image/jpeg,image/png,application/json;q=0.9,*/*;q=0.5', 'User-Agent': a.temsilci,
        ...(kimlikli ? { Authorization: `Basic ${Buffer.from(`${a.kullanici}:${a.sifre}`).toString('base64')}` } : {}),
      },
      redirect: 'follow', cache: 'no-store', signal: AbortSignal.any([sinyal, AbortSignal.timeout(15_000)]),
    }).catch(() => { throw new PazaryeriApiHatasi('Trendyol fatura dosyasına bağlanılamadı.'); });
    if (!y.ok) {
      await y.body?.cancel().catch(() => undefined);
      // Eski ağ geçidi yolu (/sapigw/) entegrasyon kimliğine 403 verebiliyor: aynı dosya yeni yolda (/integration/) bir kez denenir
      if (adim === 0 && [403, 404].includes(y.status) && kimlikli && url.pathname.startsWith('/sapigw/')) {
        url = new URL(url.href.replace('/sapigw/', '/integration/'));
        continue;
      }
      throw new PazaryeriApiHatasi(`Trendyol fatura dosyası HTTP ${y.status} döndürdü.`, y.status);
    }
    if (Number(y.headers.get('content-length') ?? 0) > 8 * 1024 * 1024) throw new PazaryeriApiHatasi('Trendyol fatura dosyası 8 MB’tan büyük.');
    const veri = Buffer.from(await y.arrayBuffer());
    const tur = turBul(veri);
    if (tur && veri.length <= 8 * 1024 * 1024) return { veri, tur };
    // JSON yanıtta dosya adresi aranır (url/link/fileUrl/invoiceUrl…); yalnız https
    let sonraki: string | undefined;
    try {
      const j = JSON.parse(veri.toString('utf8')) as unknown;
      const ara = (v: unknown, derinlik = 0): string | undefined => {
        if (derinlik > 3 || !v || typeof v !== 'object') return undefined;
        for (const [k, d] of Object.entries(v as Record<string, unknown>)) {
          if (typeof d === 'string' && /^https:\/\//.test(d) && /url|link|file|invoice|path/i.test(k)) return d;
          const ic = ara(d, derinlik + 1);
          if (ic) return ic;
        }
        return undefined;
      };
      sonraki = ara(j);
    } catch { /* JSON değil */ }
    if (!sonraki) throw new PazaryeriApiHatasi(`Trendyol fatura bağlantısı dosya döndürmedi (${(y.headers.get('content-type') ?? 'bilinmeyen tür').split(';')[0]}).`);
    url = new URL(sonraki);
    const host = url.hostname.toLowerCase();
    if (url.protocol !== 'https:' || !host.includes('.') || host.startsWith('[') || /^\d+(\.\d+){3}$/.test(host) || /(^|\.)(local|internal|localhost)$/.test(host)) {
      throw new PazaryeriApiHatasi('Trendyol fatura dosyası güvenli bir adreste değil.');
    }
  }
  throw new PazaryeriApiHatasi('Trendyol fatura dosyası indirilemedi.');
}

/**
 * Hepsiburada'ya tek bir istek (paketleme, etiket, fatura bağlantısı, iptal; bkz. hepsiburadaApi.ts).
 * `yol` içindeki {M} satıcı kimliğiyle değiştirilir. Yazma istekleri otomatik tekrar edilmez.
 * Hata gövdesi: { message | defaultMessage | messageTR | errors } (SIT ortamında görüldü).
 */
export async function hepsiburadaCagir(
  servis: 'oms' | 'listing' | 'mpop' | 'soru', yol: string, islem: string, sinyal: AbortSignal,
  secenek: { yontem?: 'GET' | 'POST' | 'PUT' | 'DELETE'; json?: unknown; form?: FormData; yanit?: YanitTuru } = {},
): Promise<{ status: number; govde: unknown }> {
  const a = baglanti('hepsiburada');
  const yolTam = yol.replaceAll('{M}', encodeURIComponent(a.kimlik));
  // Katalog (ürün yükleme) servisi: https://mpop[-sit].hepsiburada.com/product/api/... (24.11.2026 SIT'te denendi)
  // Satıcıya sor (müşteri soruları): https://api-asktoseller-merchant[-sit].hepsiburada.com/api/v1.0/... (belge, 01.12.2026)
  const url = servis === 'mpop'
    ? new URL('/product' + yolTam, `https://mpop${a.canli ? '' : '-sit'}.hepsiburada.com`)
    : servis === 'soru'
      ? new URL(yolTam, `https://api-asktoseller-merchant${a.canli ? '' : '-sit'}.hepsiburada.com`)
      : new URL(yolTam, hbAdres(a, servis));
  const yontem = secenek.yontem ?? (secenek.json !== undefined || secenek.form ? 'POST' : 'GET');
  // Satıcıya Sor, mağaza kimliğini hem Basic Auth kullanıcı adında hem de ayrı başlıkta ister.
  const kullanici = servis === 'soru' ? a.kimlik : a.kullanici;
  const headers: Record<string, string> = {
    Accept: 'application/json', 'User-Agent': a.temsilci,
    Authorization: `Basic ${Buffer.from(`${kullanici}:${a.sifre}`).toString('base64')}`,
  };
  if (servis === 'soru') headers.merchantId = a.kimlik;
  if (secenek.json !== undefined) headers['Content-Type'] = 'application/json';
  for (let deneme = 0; ; deneme++) {
    if (sinyal.aborted) throw new PazaryeriApiHatasi(`${islem} zaman sınırını aştı.`);
    let yanit: Response;
    try {
      yanit = await fetch(url, {
        method: yontem, headers, redirect: 'error', cache: 'no-store',
        body: secenek.form ?? (secenek.json === undefined ? undefined : JSON.stringify(secenek.json)),
        signal: AbortSignal.any([sinyal, AbortSignal.timeout(15_000)]),
      });
    } catch {
      const sure = yontem === 'GET' && !sinyal.aborted ? tekrarBeklemesi(deneme, undefined, undefined) : undefined;
      if (sure !== undefined) { await bekle(sure); continue; }
      throw new PazaryeriApiHatasi(`${islem} tamamlanamadı. Bağlantıyı kontrol edin.`);
    }
    const metinGovde = await yanit.text().catch(() => undefined);
    if (metinGovde === undefined) throw new PazaryeriApiHatasi(`${islem} yanıtı okunamadı; sonuç doğrulanamadı.`, yanit.status);
    if (yanit.ok) {
      const sonuc = govdeCoz(metinGovde, secenek.yanit ?? (yontem === 'GET' ? 'json' : 'bos-olabilir'), islem, yanit.status);
      const ret = yontem === 'GET' ? undefined : govdeReddi(sonuc);
      if (ret) throw new PazaryeriApiHatasi(`${islem} reddedildi. Hepsiburada: ${ret}`, 422);
      return { status: yanit.status, govde: sonuc };
    }
    const istenen = retryAfterMs(yanit.headers.get('retry-after'));
    const sure = yontem === 'GET' && !sinyal.aborted ? tekrarBeklemesi(deneme, yanit.status, istenen) : undefined;
    if (sure !== undefined) { await bekle(sure); continue; }
    let govde: unknown = {};
    try { govde = JSON.parse(metinGovde); } catch { govde = { metin: metinGovde.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300) }; }
    const h = nesne(govde);
    // 4040 yalnız soru okumalarında "kayıt yok" demektir. Diğer 404'leri ve cevap hatalarını gizleme.
    if (servis === 'soru' && yontem === 'GET' && yanit.status === 404) {
      const hatalar = [govde, h.error, ...(Array.isArray(h.errors) ? h.errors : [])];
      const bos = hatalar.some((e) => metin(e) === '4040' || metin(alan(nesne(e), 'errorCode') ?? alan(nesne(e), 'code')) === '4040');
      if (bos && url.pathname === '/api/v1.0/issues/count') return { status: 404, govde: { waitingForAnswer: 0 } };
      if (bos && url.pathname === '/api/v1.0/issues') return { status: 404, govde: { data: [], totalPageCount: 0 } };
    }
    if (servis === 'soru' && (yanit.status === 401 || yanit.status === 403)) {
      throw new PazaryeriApiHatasi(`Satıcıya Sor isteği reddedildi (HTTP ${yanit.status}). Mağaza ID’sini, merchantId başlığını, servis anahtarını ve User-Agent değerini kontrol edin.`, yanit.status);
    }
    const hatalar = Array.isArray(h.errors) ? h.errors.map((x) => metin(nesne(x).message) ?? metin(x)).filter(Boolean).join(' ') : '';
    const ayrinti = (metin(h.messageTR) ?? metin(h.message) ?? metin(h.defaultMessage) ?? (hatalar || metin(h.metin)) ?? '').slice(0, 400);
    const genel = yanit.status === 401 || yanit.status === 403 ? ' API bilgilerini ve yetkisini kontrol edin.'
      : yanit.status === 429 ? ' Hepsiburada istek sınırına ulaşıldı, biraz sonra tekrar deneyin.' : '';
    throw new PazaryeriApiHatasi(`${islem} HTTP ${yanit.status} döndürdü.${ayrinti ? ' Hepsiburada: ' + ayrinti : ''}${genel}${beklemeNotu(istenen)}`, yanit.status, istenen);
  }
}

/** Hepsiburada muhasebe servisi (mpfinance): sayfalı GET. Limit en fazla 100 (resmi belge). */
async function hbFinansSayfalari(a: Baglanti, yol: string, parametre: Record<string, string>, islem: string, sinyal: AbortSignal) {
  const url = new URL(yol, hbAdres(a, 'mpfinance'));
  for (const [k, v] of Object.entries(parametre)) url.searchParams.set(k, v);
  const limit = 100;
  const tumu: Ham[] = [];
  for (let offset = 0; offset < 20_000; offset += limit) {
    url.searchParams.set('Offset', String(offset));
    url.searchParams.set('Limit', String(limit));
    const yanit = await istek(a, url, islem, sinyal);
    const sayfa = liste(yanit, islem, 'items');
    const govde = nesne(yanit);
    const toplam = tamsayi(alan(govde, 'count') ?? alan(govde, 'totalCount'));
    tumu.push(...sayfa);
    if (toplam !== undefined ? tumu.length >= toplam : sayfa.length < limit) return tumu;
    if (!sayfa.length) break;
  }
  throw new PazaryeriApiHatasi(`${islem} tamamlanamadı. Daha kısa bir tarih aralığı seçin.`);
}

/** Hepsiburada finans kayıtları (kayıt tarihine göre) ve sipariş bazlı performans (sipariş tarihine göre).
 *  Aralık 31 günlük parçalara bölünür; her parça ayrı sorgulanır. */
export async function hepsiburadaFinansCek(baslangic: number, bitis: number, sinyal: AbortSignal) {
  const a = baglanti('hepsiburada');
  const kayitlar: Ham[] = [];
  const performans: Ham[] = [];
  const parca = 31 * 86_400_000;
  for (let bas = baslangic; bas < bitis; bas += parca) {
    const son = Math.min(bitis, bas + parca);
    const iso = (t: number) => new Date(t).toISOString();
    kayitlar.push(...await hbFinansSayfalari(a, `/transactions/merchantid/${encodeURIComponent(a.kimlik)}`,
      { RecordDateStart: iso(bas), RecordDateEnd: iso(son) }, 'Hepsiburada muhasebe kayıtları', sinyal));
    performans.push(...await hbFinansSayfalari(a, `/orders/merchantid/${encodeURIComponent(a.kimlik)}`,
      { OrderDateStart: iso(bas), OrderDateEnd: iso(son) }, 'Hepsiburada sipariş performansı', sinyal));
  }
  return { kayitlar, performans };
}
