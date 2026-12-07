import { createHmac, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { TAKSIT_ACIK } from './taksit';
import type { Siparis } from './sema';

const ayar = (ad: string) => process.env[ad] ?? (import.meta.env as Record<string, string | undefined>)[ad];
export const PAYTR_BILDIRIM = '/api/odeme/paytr';
export const PAYTR_ORIGIN = 'https://www.paytr.com';
export const PAYTR_SURE_DK = 15;

export function paytrAyari() {
  const mod = ayar('PAYTR_MOD');
  if (mod !== 'test' && mod !== 'canli') return null;
  if (ayar('DIS_SERVISLER_KAPALI') === '1') return null; // geri yükleme/test kopyası ödeme başlatmaz
  // Önizleme/geliştirme dağıtımı gerçek kart tahsilatı başlatamaz (QA02-006)
  if (mod === 'canli' && process.env.VERCEL_ENV && process.env.VERCEL_ENV !== 'production') return null;
  const id = ayar('PAYTR_MERCHANT_ID');
  const key = ayar('PAYTR_MERCHANT_KEY');
  const salt = ayar('PAYTR_MERCHANT_SALT');
  const adres = URL.parse(ayar('PAYTR_SITE_URL') ?? '');
  if (!id || !/^\d+$/.test(id) || !key || !salt || adres?.protocol !== 'https:' ||
    adres.username || adres.password || adres.pathname !== '/' || adres.search || adres.hash) return null;
  return { id, key, salt, origin: adres.origin, test: mod === 'test' };
}

export function paytrIstendi(): boolean {
  const mod = ayar('PAYTR_MOD');
  return !!mod && mod !== 'kapali';
}

type PaytrAyari = NonNullable<ReturnType<typeof paytrAyari>>;
const imza = (key: string, veri: string) => createHmac('sha256', key).update(veri).digest('base64');

export async function paytrFormUrl(a: PaytrAyari, siparis: Siparis, ip: string): Promise<string> {
  const odeme = siparis.paytr!;
  const eposta = siparis.musteri.eposta!;
  const kullaniciIp = ip.replace(/^::ffff:/, '');
  if (!isIP(kullaniciIp)) throw new Error('Ödeme için geçerli istemci adresi gerekli.');
  const sepet: [string, string, number][] = siparis.kalemler.map((k) => [k.ad, (k.toplam / k.adet).toFixed(2), k.adet]);
  if (siparis.kargo) sepet.push(['Kargo', siparis.kargo.toFixed(2), 1]);
  const sepetKod = Buffer.from(JSON.stringify(sepet)).toString('base64');
  const kurus = String(Math.round(siparis.toplam * 100)); // 19.99*100 = 1998.9999… olmasın
  const test = odeme.test ? '1' : '0';
  const taksitYok = TAKSIT_ACIK ? '0' : '1';
  const enCokTaksit = '0';
  const donus = new URL('/odeme/sonuc', a.origin);
  donus.searchParams.set('ref', odeme.ref);
  const teslimat = siparis.teslimat;
  const govde = new URLSearchParams({
    merchant_id: a.id, user_ip: kullaniciIp, merchant_oid: odeme.ref, email: eposta,
    payment_amount: kurus, user_basket: sepetKod, no_installment: taksitYok, max_installment: enCokTaksit,
    currency: 'TL', test_mode: test, debug_on: '0', timeout_limit: String(PAYTR_SURE_DK), lang: 'tr',
    user_name: Array.from(`${siparis.musteri.ad} ${siparis.musteri.soyad}`).slice(0, 60).join(''),
    user_address: Array.from(`${teslimat.il} / ${teslimat.ilce}, ${teslimat.adres}`).slice(0, 400).join(''),
    user_phone: siparis.musteri.tel, merchant_ok_url: donus.href, merchant_fail_url: donus.href,
    paytr_token: imza(a.key, a.id + kullaniciIp + odeme.ref + eposta + kurus + sepetKod + taksitYok + enCokTaksit + 'TL' + test + a.salt),
  });
  const yanit = await fetch(`${PAYTR_ORIGIN}/odeme/api/get-token`, {
    method: 'POST', body: govde, redirect: 'error', signal: AbortSignal.timeout(10_000),
  });
  if (!yanit.ok) throw new Error(`PayTR API HTTP ${yanit.status}`);
  const veri = await yanit.json();
  if (veri?.status !== 'success' || typeof veri.token !== 'string' || !/^[a-zA-Z0-9_-]{8,256}$/.test(veri.token)) {
    throw new Error('PayTR ödeme formu oluşturulamadı.');
  }
  return `${PAYTR_ORIGIN}/odeme/guvenli/${veri.token}`;
}

/** PayTR tutarı (TL metni) → kuruş. Belgede hem "10,8" hem "9.76" yazımı var; anlaşılmayan tutar undefined döner. */
export function paytrTutar(v: unknown): number | undefined {
  let s = String(v ?? '').trim();
  if (!/^\d[\d.,]*$/.test(s)) return undefined;
  const son = Math.max(s.lastIndexOf('.'), s.lastIndexOf(','));
  if (son >= 0 && s.length - son - 1 <= 2) s = s.slice(0, son).replace(/[.,]/g, '') + '.' + s.slice(son + 1);
  else s = s.replace(/[.,]/g, '');
  const k = Math.round(Number(s) * 100);
  return Number.isSafeInteger(k) ? k : undefined;
}

async function paytrIstek(yol: string, alanlar: Record<string, string>, sure: number): Promise<Record<string, unknown>> {
  const yanit = await fetch(PAYTR_ORIGIN + yol, { method: 'POST', body: new URLSearchParams(alanlar), redirect: 'error', signal: AbortSignal.timeout(sure) });
  if (!yanit.ok) throw new Error(`PayTR HTTP ${yanit.status}`);
  const veri: unknown = await yanit.json();
  if (!veri || typeof veri !== 'object' || Array.isArray(veri)) throw new Error('PayTR yanıtı okunamadı.');
  return veri as Record<string, unknown>;
}

export type PaytrDurum = {
  tutar: number; tahsilat: number; kesinti: number; net?: number; taksit: number; test: boolean; tur: string; paraBirimi: string;
  odemeTarihi?: string; kart?: string; iadeler: { tutar: number; referansNo: string; tarih?: string }[];
};
/** Mağaza durum sorgusu (dev.paytr.com/durum-sorgu): tahsilat, kesinti, taksit ve yapılmış iadeler. Eksik/bozuk yanıt hata verir. */
export async function paytrDurumSorgu(a: PaytrAyari, ref: string): Promise<PaytrDurum> {
  const v = await paytrIstek('/odeme/durum-sorgu', { merchant_id: a.id, merchant_oid: ref, paytr_token: imza(a.key, a.id + ref + a.salt) }, 20_000);
  if (v.status !== 'success') throw new Error('PayTR: ' + String(v.err_msg ?? 'işlem bulunamadı').slice(0, 200));
  const tutar = paytrTutar(v.payment_amount);
  const tahsilat = paytrTutar(v.payment_total);
  const kesinti = paytrTutar(v.kesinti_tutari);
  const taksit = Number(v.taksit ?? 0);
  // Boş iade listesi dizi, boş metin ya da null gelebilir; dolu ama okunamayan liste "iade yok" sayılmaz
  let ham: unknown = v.returns;
  if (typeof ham === 'string' && ham.trim()) { try { ham = JSON.parse(ham); } catch { throw new Error('PayTR iade listesi okunamadı.'); } }
  if (ham && !Array.isArray(ham) && typeof ham === 'object') ham = Object.values(ham);
  const iadeler = (Array.isArray(ham) ? ham : []).map((x: Record<string, unknown>) => {
    const t = paytrTutar(x?.return_amount);
    if (t === undefined) throw new Error('PayTR iade tutarı okunamadı.');
    return { tutar: t, referansNo: String(x.reference_no ?? ''), ...(x.return_date ? { tarih: String(x.return_date).slice(0, 40) } : {}) };
  });
  if (tutar === undefined || tahsilat === undefined || kesinti === undefined || !Number.isInteger(taksit) || taksit < 0 || taksit > 36) {
    throw new Error('PayTR durum yanıtında tutar bilgisi eksik.');
  }
  return {
    tutar, tahsilat, kesinti, net: paytrTutar(v.net_tutar), taksit, test: String(v.test_mode ?? '0') === '1',
    tur: String(v.odeme_tipi ?? ''), paraBirimi: String(v.currency ?? ''), iadeler,
    ...(v.payment_date ? { odemeTarihi: String(v.payment_date).slice(0, 40) } : {}), ...(v.kart_marka ? { kart: String(v.kart_marka).slice(0, 40) } : {}),
  };
}

/**
 * Karta tam/kısmi iade (dev.paytr.com/iade-api). Kesin ret `{ tamam: false }` döner; ağ/zaman aşımı/okunamayan yanıt HATA FIRLATIR:
 * para gitmiş olabilir, çağıran "belirsiz" sayıp durum sorgusuyla doğrular (tekrar iade isteği göndermez).
 */
export async function paytrIade(a: PaytrAyari, ref: string, kurus: number, referansNo: string): Promise<{ tamam: boolean; hata?: string }> {
  const tutar = (kurus / 100).toFixed(2);
  const v = await paytrIstek('/odeme/iade', {
    merchant_id: a.id, merchant_oid: ref, return_amount: tutar, reference_no: referansNo, paytr_token: imza(a.key, a.id + ref + tutar + a.salt),
  }, 90_000);
  if (v.status === 'success') {
    if (String(v.merchant_oid ?? ref) !== ref || paytrTutar(v.return_amount ?? tutar) !== kurus) throw new Error('PayTR iade yanıtı siparişle eşleşmedi.');
    return { tamam: true };
  }
  if (v.status === 'error' || v.status === 'failed') return { tamam: false, hata: [v.err_no, v.err_msg].filter(Boolean).join(' · ').slice(0, 280) || 'PayTR iadeyi reddetti.' };
  throw new Error('PayTR iade yanıtı okunamadı.');
}

export function paytrBildirimDogrula(a: PaytrAyari, form: FormData) {
  const alan = (ad: string) => {
    const deger = form.get(ad);
    return typeof deger === 'string' && form.getAll(ad).length === 1 ? deger : '';
  };
  const ref = alan('merchant_oid');
  const durum = alan('status');
  const tutar = alan('total_amount');
  const hash = alan('hash');
  if (!/^AL[a-f0-9]{32}$/.test(ref) || (durum !== 'success' && durum !== 'failed') ||
    !/^\d{1,15}$/.test(tutar) || !/^[a-zA-Z0-9+/]{43}=$/.test(hash)) return null;
  const beklenen = imza(a.key, ref + a.salt + durum + tutar);
  if (!timingSafeEqual(Buffer.from(hash), Buffer.from(beklenen))) return null;
  const test = alan('test_mode');
  if (form.has('test_mode') && test !== '0' && test !== '1') return null;
  // Başarısızlık nedeni hash'e dahil değildir (PayTR belgesi): yalnız tanı amaçlı, biçimi sıkı süzülerek saklanır.
  // Kod: PayTR tablosundaki 0-99 arası sayı. Mesaj: kontrol karakteri ve HTML açısı ayıklanır, 200 karakterle sınırlanır.
  const kodHam = alan('failed_reason_code');
  const hataKodu = durum === 'failed' && /^[0-9]{1,3}$/.test(kodHam) ? kodHam : undefined;
  const hataMesaji = durum === 'failed'
    ? alan('failed_reason_msg').replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/[ \t]+/g, ' ').trim().slice(0, 200) || undefined
    : undefined;
  return { ref, basarili: durum === 'success', kurus: Number(tutar), test: test === '1',
    siparisTutari: alan('payment_amount'), tur: alan('payment_type'), paraBirimi: alan('currency'),
    ...(hataKodu ? { hataKodu } : {}), ...(hataMesaji ? { hataMesaji } : {}) };
}
