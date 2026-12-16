/**
 * Fiyat hesapları — hem sunucuda hem tarayıcıda AYNI kod çalışır,
 * böylece sepette gördüğünüz tutar ile siparişe yazılan tutar asla ayrışmaz.
 */
import type { FiyatKaydi, Kupon } from './sema';

const GUN = 24 * 60 * 60 * 1000;

/**
 * İndirimli satışta "önceki fiyat" penceresi: indirimin başlangıcından önceki 10 gün.
 * Ticari Reklam ve Haksız Ticari Uygulamalar Yönetmeliği m.14/3 (RG 01.07.2026/33297, yürürlük 01.08.2026).
 * Aynı yönetmelik m.14/5: başka bir satış kanalındaki (pazar yeri, mağaza, sosyal medya) fiyat bu sitedeki
 * indirim için esas alınamaz — fiyat geçmişine yalnız bu sitede gerçekten uygulanan fiyatlar girer.
 */
export const YASAL_INDIRIM_GUN = 10;

export function formatTL(n: number): string {
  return new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 0 }).format(Math.round(n)) + ' TL';
}

/** Panel tutarı (TL): tam tutarda kuruş yazılmaz, kuruş varsa iki hane yazılır ("1.628,20", "1.628,2" değil). */
export const tutarYaz = (tl: number): string => tl.toLocaleString('tr-TR', {
  minimumFractionDigits: Math.round(tl * 100) % 100 ? 2 : 0, maximumFractionDigits: 2,
});

/** [bas, son) aralığında yürürlükte olan fiyatlar (aralığın başında geçerli olan fiyat dahil).
 *  tamKapsam: ürün aralığın tamamında satıştaysa (ilk kayıt aralık başından önceyse) fiyatları, değilse null döner. */
export function pencereFiyatlari(gecmis: FiyatKaydi[], bas: number, son: number, tamKapsam: true): number[] | null;
export function pencereFiyatlari(gecmis: FiyatKaydi[], bas: number, son: number, tamKapsam?: false): number[];
export function pencereFiyatlari(gecmis: FiyatKaydi[], bas: number, son: number, tamKapsam = false): number[] | null {
  const sirali = [...gecmis].sort((a, b) => Date.parse(a.tarih) - Date.parse(b.tarih));
  const sonuc: number[] = [];
  let baslangictaGecerli: number | undefined;
  for (const k of sirali) {
    const t = Date.parse(k.tarih);
    if (t <= bas) baslangictaGecerli = k.fiyat;
    else if (t < son) sonuc.push(k.fiyat);
  }
  if (baslangictaGecerli !== undefined) sonuc.unshift(baslangictaGecerli);
  else if (tamKapsam) return null;
  return sonuc;
}

/**
 * İndirimde gösterilecek "önceki fiyat":
 * kampanya başlangıcından önceki `gun` gün içinde uygulanan EN DÜŞÜK fiyat.
 * Mevzuata uygun hesap budur; elle "eski fiyat" girilemez.
 */
export function oncekiFiyat(gecmis: FiyatKaydi[], kampanyaBaslangic: string, gun: number, guncelFiyat: number): number | undefined {
  const bas = Date.parse(kampanyaBaslangic);
  if (Number.isNaN(bas)) return undefined;
  // Ürün referans süresinin tamamında satışta değilse (yeni ürün) indirim gösterilmez.
  const fiyatlar = pencereFiyatlari(gecmis, bas - gun * GUN, bas, true);
  if (!fiyatlar?.length) return undefined;
  const enDusuk = Math.min(...fiyatlar);
  return enDusuk > guncelFiyat ? enDusuk : undefined;
}

/**
 * Mağazada GERÇEKTEN gösterilecek önceki fiyat — vitrin, kart, sepet, ürün akışı ve paneldeki denetim yalnız bunu kullanır (V2 P0-2, 14.12.2026).
 * Elle girilen tutar yalnız karşılaştırma içindir. Eksiksiz geçmiş varsa kayıtlı en düşük fiyat esas alınır.
 */
export function gosterilenOncekiFiyat(u: { fiyat: number; kampanya?: { baslangic: string; oncekiFiyat?: number } | null; fiyatGecmisi: FiyatKaydi[] }): { kayitli?: number; elle?: number; gosterilen?: number } {
  if (!u.kampanya) return {};
  // Doğrulanmamış kayıt (taslak/gizli dönem), kendinden önceki geçmişi geçersiz kılar
  const gecmis: FiyatKaydi[] = [];
  for (const k of u.fiyatGecmisi) { if (k.dogrulandi) gecmis.push(k); else gecmis.length = 0; }
  const kayitli = oncekiFiyat(gecmis, u.kampanya.baslangic, YASAL_INDIRIM_GUN, u.fiyat);
  const elle = u.kampanya.oncekiFiyat && u.kampanya.oncekiFiyat > u.fiyat ? u.kampanya.oncekiFiyat : undefined;
  return { kayitli, elle, gosterilen: kayitli };
}

/** "Son N günün en düşük fiyatı": şu anki fiyat son N gündeki en düşük VE arada daha yüksek bir fiyat uygulanmış. */
export function sonGunlerinEnDusugu(gecmis: FiyatKaydi[], gun: number, guncelFiyat: number, simdi = Date.now()): boolean {
  const fiyatlar = pencereFiyatlari(gecmis, simdi - gun * GUN, simdi + 1, true);
  if (!fiyatlar || fiyatlar.length < 2) return false;
  return guncelFiyat <= Math.min(...fiyatlar) && Math.max(...fiyatlar) > guncelFiyat;
}

/**
 * Web müşteri kargo ücreti — TEK MERKEZİ KURAL (OPT-01, 06.12.2026). Sepet, ödeme (sunucu), ürün sayfası, Merchant akışı ve
 * fiyat/kâr hesabı yalnız bunu kullanır. Ara toplam (sepette indirim düşülmüş, kargo hariç) sınır ve üstündeyse ücretsiz, altındaysa
 * ayardaki ücret; boş sepet 0. Birim bağımsızdır (TL ya da kuruş, iki tarafta aynı birim). Sınır mağaza ayarıdır (işletme kararı 1.999 TL).
 */
export function musteriKargoUcreti(araToplam: number, kargo: { ucret: number; ucretsizEsik: number }): number {
  return araToplam <= 0 || araToplam >= kargo.ucretsizEsik ? 0 : kargo.ucret;
}

export function sepetteFiyat(fiyat: number, yuzde: number): number {
  return yuzde > 0 ? fiyat - Math.round((fiyat * yuzde) / 100) : fiyat;
}

/* ------------------------------------------------------------------
   Sepet hesabı (tarayıcı + sunucu ortak)
   ------------------------------------------------------------------ */
export interface IstemciUrun {
  id: string;
  marka: string;
  kisaAd: string;
  fiyat: number;
  /** Fiyat geçmişinden doğrulanmış önceki fiyat (yalnız gerçek indirimde; sepette "X TL avantaj" bilgisi için) */
  onceki?: number;
  sepetteIndirim: number;
  /** Fırsat bitişi (ISO). Geçince sepette indirim tarayıcıda da sunucuda da 0 olur. */
  firsatBitis?: string;
  maxAdet: number;
  sku: string;
  gorsel?: string;
  ikon: string;
  birlikte: string[];
  /** Arama paneli için sadeleştirilmiş metin (bkz. lib/arama.ts) */
  ara: string;
}
export interface IstemciSet {
  id: string;
  ad: string;
  kalemler: { urunId: string; adet: number }[];
  fiyat: number;
  ayriAyri: number;
  gorsel?: string;
}
export interface IstemciKatalog {
  urunler: Record<string, IstemciUrun>;
  setler: Record<string, IstemciSet>;
  heroId: string;
  kargo: { ucret: number; ucretsizEsik: number; kesimSaati: number; teslimGun: [number, number] };
  whatsapp: string;
}

export type KalemTipi = 'urun' | 'set';
export interface SepetKalemi { tip: KalemTipi; id: string; adet: number }

export interface HesapSatiri extends SepetKalemi {
  kuponIndirimi?: number;
  kuponKodu?: string;
  ad: string;
  sku?: string;
  gorsel?: string;
  ikon: string;
  href: string;
  icerik?: string;
  parcalar: { urunId: string; adet: number }[];
  birimFiyat: number;
  /** Set için ayrı ayrı birim toplam */
  birimAyriAyri?: number;
  /** Sepette indirim yüzdesi (yalnız ürün) */
  sepetteYuzde: number;
  /** Satırdaki toplam indirim (sepette indirim) */
  indirim: number;
  toplam: number;
}

/** Fırsat süresi dolduysa sepette indirim geçersizdir */
export function gecerliSepetteIndirim(u: { sepetteIndirim: number; firsatBitis?: string }, simdi = Date.now()): number {
  if (u.firsatBitis && simdi >= Date.parse(u.firsatBitis)) return 0;
  return u.sepetteIndirim;
}

export function satirCozumle(k: SepetKalemi, ik: IstemciKatalog): HesapSatiri | null {
  if (k.tip === 'urun') {
    const u = ik.urunler[k.id];
    if (!u) return null;
    const yuzde = gecerliSepetteIndirim(u);
    const birimIndirim = u.fiyat - sepetteFiyat(u.fiyat, yuzde);
    return {
      ...k, ad: `${u.marka} ${u.kisaAd}`, sku: u.sku || undefined, gorsel: u.gorsel, ikon: u.ikon, href: `/urun/${u.id}`,
      parcalar: [{ urunId: u.id, adet: 1 }], birimFiyat: u.fiyat, sepetteYuzde: yuzde,
      indirim: birimIndirim * k.adet, toplam: (u.fiyat - birimIndirim) * k.adet,
    };
  }
  const s = ik.setler[k.id];
  if (!s) return null;
  return {
    ...k, ad: s.ad, gorsel: s.gorsel, ikon: 'etiket', href: `/setler#set-${s.id}`,
    icerik: s.kalemler.map((x) => `${x.adet > 1 ? x.adet + '× ' : ''}${ik.urunler[x.urunId]?.kisaAd ?? ''}`).join(' + '),
    parcalar: s.kalemler, birimFiyat: s.fiyat, birimAyriAyri: s.ayriAyri, sepetteYuzde: 0,
    indirim: 0, toplam: s.fiyat * k.adet,
  };
}

/**
 * Karttan elle yazılan kupon kodu. Türkçe klavye "vita45" yazarken "VİTA45" üretir; boşluk ve tire de eklenebilir.
 * Kodlar yalnız A-Z ve 0-9 içerdiği için harf işaretleri ve ayraçlar atılır.
 */
export const kuponKoduTemizle = (v: string) =>
  v.normalize('NFKD').replace(/\p{M}/gu, '').toUpperCase().replace(/[^A-Z0-9]/g, '');

export function sepetHesapla(kalemler: readonly SepetKalemi[], ik: IstemciKatalog, kupon?: Kupon) {
  const satirlar = kalemler.map((k) => satirCozumle(k, ik)).filter((x): x is HesapSatiri => !!x);
  // Tek ürün kuponu mevcut sepet indiriminin ardından, setlere dokunmadan uygulanır.
  // Sipariş, iade ve PayTR aynı tam TL birim tutarını kullanır.
  let kuponIndirimi = 0;
  if (kupon?.aktif) for (const s of satirlar) {
    if (s.tip !== 'urun' || s.id !== kupon.urunId) continue;
    const birim = s.toplam / s.adet;
    const fark = (birim - sepetteFiyat(birim, kupon.oran)) * s.adet;
    if (fark <= 0) continue;
    s.kuponKodu = kupon.kod;
    s.kuponIndirimi = fark;
    s.indirim += fark;
    s.toplam -= fark;
    kuponIndirimi += fark;
  }
  /** İndirimsiz liste fiyatları toplamı (setler ayrı ayrı fiyatla) */
  const urunlerToplami = satirlar.reduce((t, s) => t + (s.birimAyriAyri ?? s.birimFiyat) * s.adet, 0);
  const setIndirimi = satirlar.reduce((t, s) => t + (s.birimAyriAyri ? (s.birimAyriAyri - s.birimFiyat) * s.adet : 0), 0);
  const sepetIndirimi = satirlar.reduce((t, s) => t + s.indirim, 0);
  const araToplam = urunlerToplami - setIndirimi - sepetIndirimi;
  // Kupon, daha önce kazanılan ücretsiz kargoyu geri almamalı.
  const kargoMatrahi = araToplam + kuponIndirimi;
  const kargo = musteriKargoUcreti(kargoMatrahi, ik.kargo);
  return {
    satirlar,
    adet: satirlar.reduce((t, s) => t + s.adet, 0),
    urunlerToplami, setIndirimi, sepetIndirimi, araToplam, kargo, kuponIndirimi,
    kuponKodu: kuponIndirimi ? kupon?.kod : undefined,
    toplam: araToplam + kargo,
    kargoyaKalan: Math.max(0, ik.kargo.ucretsizEsik - kargoMatrahi),
  };
}

/** Kampanya indirimi: fiyat geçmişinden doğrulanmış önceki fiyat ile satış fiyatı arasındaki fark (her ürün için).
 *  Ödenecek tutarı değiştirmez (satış fiyatı zaten indirimli); sepette ve siparişte "indirim" satırı olarak gösterilir. */
export function satirKampanyaIndirimi(s: HesapSatiri, ik: IstemciKatalog): number {
  if (s.tip !== 'urun') return 0;
  const onceki = ik.urunler[s.id]?.onceki;
  return onceki && onceki > s.birimFiyat ? (onceki - s.birimFiyat) * s.adet : 0;
}
export function kampanyaIndirimi(satirlar: readonly HesapSatiri[], ik: IstemciKatalog): number {
  return satirlar.reduce((t, s) => t + satirKampanyaIndirimi(s, ik), 0);
}

/** Sepetteki her ürünün toplam kullanımı (setlerin içindekiler dahil) */
export function urunKullanimi(kalemler: readonly SepetKalemi[], ik: IstemciKatalog): Map<string, number> {
  const m = new Map<string, number>();
  for (const k of kalemler) {
    if (k.tip === 'urun') m.set(k.id, (m.get(k.id) ?? 0) + k.adet);
    else ik.setler[k.id]?.kalemler.forEach((s) => m.set(s.urunId, (m.get(s.urunId) ?? 0) + s.adet * k.adet));
  }
  return m;
}
export function setToplamlari(
  satirlar: { adet: number; birim: number; tekilSepetFiyati?: number; indirimliBirim?: number }[],
  fiyatlama: { tip: 'yuzde'; oran: number } | { tip: 'sabit'; fiyat: number } | { tip: 'kalem' },
) {
  // Setin satış kuralı liste fiyatına, tasarruf ise tek tek sepete eklenen ürünlerin bugünkü bedeline dayanır.
  const listeToplami = satirlar.reduce((t, d) => t + d.birim * d.adet, 0);
  const ayriAyri = satirlar.reduce((t, d) => t + (d.tekilSepetFiyati ?? d.birim) * d.adet, 0);
  const fiyat = fiyatlama.tip === 'yuzde' ? Math.floor(listeToplami * (100 - fiyatlama.oran) / 1000) * 10
    : fiyatlama.tip === 'sabit' ? fiyatlama.fiyat
    : satirlar.reduce((t, d) => t + (d.indirimliBirim ?? d.birim) * d.adet, 0);
  const kazanc = Math.max(0, ayriAyri - fiyat);
  return { listeToplami, ayriAyri, fiyat, kazanc, yuzde: ayriAyri ? Math.round(kazanc * 100 / ayriAyri) : 0 };
}
