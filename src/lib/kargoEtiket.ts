/**
 * AL LULU HOME — ortak kargo etiketi servisi (07.12.2026).
 *
 * Faturalar, Hazırlık ve sipariş ekranlarının hepsi etiketi buradan alır (tek etiket sistemi):
 *  • Trendyol: paket, alıcı, teslimat adresi, kargo firması ve kargo takip barkodu (cargoTrackingNumber) her basımda
 *    getShipmentPackages'tan anlık okunur. TEX ve Aras "Trendyol öder" gönderilerinde Trendyol'un orijinal ortak etiketi (ZPL)
 *    ayrıca indirilebilir; DHL eCommerce ve diğer firmalarda Trendyol API etiket vermez, 100×100 mm etiket bu barkodla üretilir.
 *  • Hepsiburada: sipariş detayındaki gerçek paket(ler), alıcı adresi ve paket kargo barkodu anlık okunur. Aras ve hepsiJET
 *    gönderilerinde HB'nin orijinal PDF etiketi ayrıca indirilebilir. Siparişin birden fazla paketi varsa her pakete ayrı etiket.
 *  • Web: teslimat adresi siparişten; kargo barkodu YALNIZ girilmiş gerçek takip numarasından. Takip numarası yoksa barkod
 *    alanı "kargo barkodu yok" olarak basılır; sipariş numarasından ya da başka bir şeyden sahte barkod üretilmez.
 *
 * Engellenenler (etiket basılmaz): iptal/iade/bölünmüş sipariş, deneme kaydı, canlı pakette bulunmayan ya da iptal edilmiş paket,
 * kanalın henüz barkod vermediği paket, sipariş numarası/paketi tutmayan canlı kayıt. Teslimat adresi sitede saklanmaz.
 */
import type { Siparis } from './sema';
import type { PazaryeriSiparisi } from './pazaryeri';
import { testKaydiMi } from './pazaryeri';
import { iadeEdildi } from './siparisAkisi';
import { tyEtiketBilgisi, type TyEtiketBilgisi } from './trendyolApi';
import { hbEtiketBilgisi, type HbEtiketBilgisi } from './hepsiburadaApi';
import { PazaryeriApiHatasi, pazaryeriApiDurumu } from './pazaryeriApi';

export type EtiketKanali = 'web' | 'trendyol' | 'hepsiburada';

export type KargoEtiketi = {
  /** Sipariş anahtarı: web için "web:AL…", pazaryeri için kayıt kimliği ("trendyol-…", "hepsiburada-…") */
  anahtar: string;
  kanal: EtiketKanali;
  siparisNo: string;
  paketNo?: string;
  kargoFirma?: string;
  /** Kanalın/kargonun verdiği gerçek gönderi barkodu. Yoksa etikete barkod basılmaz. */
  barkod?: string;
  alici: { ad: string; adres?: string; ilce?: string; il?: string; postaKodu?: string; tel?: string };
  urunler: { ad: string; adet: number }[];
  /** Pazaryerinin orijinal etiketi alınabiliyor mu (Trendyol ortak etiketi ZPL, Hepsiburada ortak barkod PDF) */
  orijinal?: 'ty-zpl' | 'hb-pdf';
  uyarilar: string[];
};
export type EtiketEngeli = { anahtar: string; kanal?: EtiketKanali; siparisNo: string; neden: string };
export type EtiketBasimKaydi = {
  ilk: string;
  son: string;
  sayi: number;
  barkodlar?: string[];
  kaydeden?: string;
  olusturuldu?: string;
  acildi?: string;
  baskiDogrulandi?: string;
  baskiDogrulayan?: string;
  paketHazir?: string;
};
export type EtiketAsamaKodu = 'olusturuldu' | 'acildi' | 'baski-dogrulandi' | 'paket-hazir' | 'teslim';
export type EtiketAsamasi = {
  kod: EtiketAsamaKodu;
  ad: string;
  ton: 'gri' | 'mavi' | 'turuncu' | 'yesil';
  aciklama: string;
  tarih?: string;
};

export const ETIKET_KANAL_ADLARI: Record<EtiketKanali, string> = { web: 'Web', trendyol: 'Trendyol', hepsiburada: 'Hepsiburada' };

/** Faturalar ("trendyol:trendyol-1"), Hazırlık ("trendyol-1", "web:AL…") ve sipariş ekranı anahtarlarını tek biçime çevirir. */
export function etiketAnahtari(ham: string): string | undefined {
  const a = ham.trim();
  const py = /^(?:(?:trendyol|hepsiburada):)?((?:trendyol|hepsiburada)-\d{1,20})$/.exec(a);
  if (py) return py[1];
  const web = /^web:([A-Za-z0-9_-]{4,40})$/.exec(a);
  return web ? 'web:' + web[1] : undefined;
}

const BARKOD = /^[\x21-\x7e]{4,40}$/;
const temizBarkod = (v?: string) => (v ?? '').replace(/\s+/g, '');
const kargoAdi = (ad?: string) => ad?.replace(/\s*Marketplace\s*/gi, ' ').replace(/\s+/g, ' ').trim() || undefined;

/** Trendyol ortak etiketi yalnız TEX ve Aras "Trendyol öder" gönderilerinde (createCommonLabel, 07.12.2026 doğrulandı) */
export const tyOrijinalEtiketVar = (kargo?: string) => {
  const ad = (kargo ?? '').toLocaleLowerCase('tr').replace(/[^a-z0-9ıüşöçğ]/g, '');
  return ad.includes('trendyolexpress') || ad.startsWith('tex') || ad.includes('aras');
};
/** Hepsiburada ortak barkodu (labels uç noktası) Aras ve hepsiJET'te */
export const hbOrijinalEtiketVar = (kargo?: string) => /aras|hepsi ?jet/i.test(kargo ?? '');

/* ───────────── Web ───────────── */

export function webEtiketi(s: Siparis | undefined, anahtar: string): KargoEtiketi | EtiketEngeli {
  const no = anahtar.slice(4);
  if (!s) return { anahtar, kanal: 'web', siparisNo: no, neden: 'Sipariş bulunamadı.' };
  if (s.paytr?.test) return { anahtar, kanal: 'web', siparisNo: s.no, neden: 'Deneme ödemesi; kargo etiketi basılmaz.' };
  if (s.durum === 'iptal' || iadeEdildi(s)) return { anahtar, kanal: 'web', siparisNo: s.no, neden: 'Sipariş iptal edilmiş ya da iade edilmiş; etiket basılmaz.' };
  if (s.durum === 'odeme-bekliyor') return { anahtar, kanal: 'web', siparisNo: s.no, neden: 'Ödeme henüz alınmadı; etiket ödeme onaylanınca basılır.' };
  const takip = temizBarkod(s.kargoTakip);
  const uyarilar: string[] = [];
  if (!takip) uyarilar.push('Kargo barkodu yok: kargo firması gönderi barkodunu şubede verir. Takip numarasını siparişe girince etikete basılır.');
  else if (!BARKOD.test(takip)) uyarilar.push('Kayıtlı takip numarası barkoda uygun değil (yalnız Latin harf/rakam, 4–40 karakter); barkodsuz basıldı.');
  if (s.durum === 'teslim-edildi') uyarilar.push('Sipariş teslim edilmiş görünüyor; bu basım yalnız kayıt içindir.');
  return {
    anahtar, kanal: 'web', siparisNo: s.no, kargoFirma: kargoAdi(s.kargoFirma),
    ...(takip && BARKOD.test(takip) ? { barkod: takip } : {}),
    alici: { ad: `${s.musteri.ad} ${s.musteri.soyad}`.trim(), adres: s.teslimat.adres, ilce: s.teslimat.ilce, il: s.teslimat.il, tel: s.musteri.tel },
    urunler: s.kalemler.map((k) => ({ ad: k.ad, adet: k.adet })),
    uyarilar,
  };
}

/* ───────────── Pazaryeri: saf denetimler (testlerle sınanır) ───────────── */

/** Kayıtlı pazaryeri siparişinin etiket basımına uygunluğu (canlı API'ye gitmeden). */
export function pazaryeriOnDenetim(p: PazaryeriSiparisi | undefined, anahtar: string): EtiketEngeli | undefined {
  const kanal = anahtar.startsWith('hepsiburada-') ? 'hepsiburada' : 'trendyol';
  if (!p) return { anahtar, kanal, siparisNo: anahtar.replace(/^\D+-/, ''), neden: 'Sipariş bulunamadı. Siparişleri eşitleyip yeniden deneyin.' };
  const e = (neden: string): EtiketEngeli => ({ anahtar, kanal: p.kanal, siparisNo: p.siparisNo, neden });
  if (testKaydiMi(p)) return e('Deneme ortamı siparişi; kargo etiketi basılmaz.');
  if (p.durum === 'iptal') return e('Sipariş iptal edilmiş; etiket basılmaz.');
  if (p.durum === 'iade') return e('Sipariş iade edilmiş; etiket basılmaz.');
  if (p.durum === 'bolundu') return e('Paket bölünmüş; yeni paketlerin etiketini o paketlerin satırından basın.');
  if (p.durum === 'teslim-edilemedi') return e('Paket teslim edilemedi olarak dönmüş; yeni gönderi için kanalın talimatını bekleyin.');
  if (p.kanal === 'trendyol' && !p.paketNo) return e('Trendyol paket numarası yok; siparişleri eşitleyin.');
  if (p.kalemler.length && p.kalemler.every((k) => k.durum === 'iptal')) return e('Paketteki bütün ürünler iptal edilmiş; etiket basılmaz.');
  return undefined;
}

const TY_ENGEL_DURUM = /^(cancel|unsupplied|unpacked|returned|undelivered)/i;

/** Trendyol canlı paket bilgisiyle kayıtlı siparişin karşılaştırması. */
export function tyEtiketiOlustur(p: PazaryeriSiparisi, b: TyEtiketBilgisi): KargoEtiketi | EtiketEngeli {
  const e = (neden: string): EtiketEngeli => ({ anahtar: p.id, kanal: 'trendyol', siparisNo: p.siparisNo, neden });
  if (b.siparisNo !== p.siparisNo || b.paketNo !== p.paketNo) return e('Trendyol’dan gelen paket bu siparişin paketi değil; etiket basılmadı.');
  if (TY_ENGEL_DURUM.test(b.durum ?? '')) return e(`Paket Trendyol’da “${b.durum}” durumunda (iptal, bölünmüş ya da iade); etiket basılmaz.`);
  const takip = temizBarkod(b.kargoTakip);
  if (!takip) return e('Kargo barkodu henüz yok: önce “Hazırlamaya başla”ya basın, barkod birkaç dakikada oluşur.');
  if (!BARKOD.test(takip)) return e('Trendyol’un verdiği kargo barkodu okunamadı; etiketi Trendyol satıcı panelinden alın.');
  const uyarilar: string[] = [];
  if (p.kargoTakip && temizBarkod(p.kargoTakip) !== takip) uyarilar.push(`Kayıtlı barkod (${p.kargoTakip}) Trendyol’da değişmiş; güncel barkod basıldı.`);
  if (/^(shipped|delivered)$/i.test(b.durum ?? '')) uyarilar.push('Paket kargoya verilmiş görünüyor; bu basım tekrar basımdır.');
  const ad = b.alici.ad ?? p.musteri ?? '';
  if (!b.alici.adres) uyarilar.push('Trendyol açık adresi göndermedi; etiketi koliye yapıştırmadan önce adresi kontrol edin.');
  return {
    anahtar: p.id, kanal: 'trendyol', siparisNo: p.siparisNo, paketNo: p.paketNo, kargoFirma: kargoAdi(b.kargoFirma ?? p.kargoFirma), barkod: takip,
    alici: {
      ad, adres: [b.alici.adres, b.alici.mahalle && !b.alici.adres?.toLocaleLowerCase('tr').includes(b.alici.mahalle.toLocaleLowerCase('tr')) ? b.alici.mahalle : undefined].filter(Boolean).join(' ') || undefined,
      ilce: b.alici.ilce ?? p.ilce, il: b.alici.il ?? p.il, postaKodu: b.alici.postaKodu,
    },
    urunler: b.kalemler.map((k) => ({ ad: k.ad, adet: k.adet })),
    ...(tyOrijinalEtiketVar(b.kargoFirma ?? p.kargoFirma) ? { orijinal: 'ty-zpl' as const } : {}),
    uyarilar,
  };
}

/**
 * Hepsiburada canlı sipariş detayından paket başına etiket. Kayıtlı paket numarası varsa yalnız o paket; yoksa iptal edilmemiş
 * bütün paketler (her biri kendi barkoduyla). Paketlenmemiş kalem varsa ya da kayıtlı paket HB'de yoksa basılmaz.
 */
export function hbEtiketleriOlustur(p: PazaryeriSiparisi, b: HbEtiketBilgisi): (KargoEtiketi | EtiketEngeli)[] {
  const e = (neden: string): EtiketEngeli => ({ anahtar: p.id, kanal: 'hepsiburada', siparisNo: p.siparisNo, neden });
  if (b.siparisNo !== p.siparisNo) return [e('Hepsiburada’dan gelen sipariş bu sipariş değil; etiket basılmadı.')];
  const paketli = b.paketler.filter((x) => x.paketNo);
  if (!paketli.length) return [e('Sipariş Hepsiburada’da henüz paketlenmedi: önce “Hazırlamaya başla”ya basın.')];
  let secilen = paketli;
  if (p.paketNo) {
    secilen = paketli.filter((x) => x.paketNo === p.paketNo);
    if (!secilen.length) return [e(`Kayıtlı paket (${p.paketNo}) Hepsiburada’da artık yok; paket bozulmuş ya da yeniden oluşturulmuş. Siparişleri eşitleyip yeniden deneyin.`)];
  } else if (b.paketler.some((x) => !x.paketNo)) {
    return [e('Siparişin bazı ürünleri henüz paketlenmedi; yanlış koliye etiket basılmaması için önce tüm ürünleri paketleyin.')];
  }
  return secilen.map((x): KargoEtiketi | EtiketEngeli => {
    const takip = temizBarkod(x.kargoTakip ?? (secilen.length === 1 ? p.kargoTakip : undefined));
    if (/^cancel/i.test(x.durum ?? '')) return e(`Paket ${x.paketNo} iptal edilmiş; etiket basılmaz.`);
    if (!takip) return e(`Paket ${x.paketNo} için kargo barkodu henüz yok; birkaç dakika sonra yeniden deneyin.`);
    if (!BARKOD.test(takip)) return e(`Paket ${x.paketNo} barkodu okunamadı; etiketi Hepsiburada satıcı panelinden alın.`);
    const uyarilar: string[] = [];
    if (secilen.length === 1 && p.kargoTakip && temizBarkod(p.kargoTakip) !== takip) uyarilar.push(`Kayıtlı barkod (${p.kargoTakip}) Hepsiburada’da değişmiş; güncel barkod basıldı.`);
    if (secilen.length > 1) uyarilar.push(`Sipariş ${secilen.length} pakete ayrılmış; her paket kendi etiketini alır.`);
    if (!b.alici.adres) uyarilar.push('Hepsiburada açık adresi göndermedi; adresi kontrol edin.');
    const kargo = x.kargoFirma ?? b.kargoFirma ?? p.kargoFirma;
    return {
      anahtar: p.id, kanal: 'hepsiburada', siparisNo: p.siparisNo, paketNo: x.paketNo, kargoFirma: kargoAdi(kargo), barkod: takip,
      alici: { ad: b.alici.ad ?? p.musteri ?? '', adres: b.alici.adres, ilce: b.alici.ilce ?? p.ilce, il: b.alici.il ?? p.il, postaKodu: b.alici.postaKodu },
      urunler: x.kalemler,
      ...(hbOrijinalEtiketVar(kargo) ? { orijinal: 'hb-pdf' as const } : {}),
      uyarilar,
    };
  });
}

/* ───────────── Toplama (canlı API okumaları buradan) ───────────── */

export type EtiketKaynaklari = {
  web: Siparis[];
  py: PazaryeriSiparisi[];
  /** Canlı Trendyol okuması; bağlantı yoksa verilmez (etiket basılmaz, canlı panel önerilir) */
  ty?: (siparisNo: string, paketNo: string) => Promise<TyEtiketBilgisi>;
  hb?: (siparisNo: string, paketNo?: string) => Promise<HbEtiketBilgisi>;
  /** Pazaryeri hata iletisi (PazaryeriApiHatasi) */
  hataMetni?: (e: unknown) => string | undefined;
};

export const ETIKET_SINIRI = 100;

/** Sunucunun canlı (ya da test) pazaryeri bağlantısıyla etiket kaynakları. Bağlantı yoksa o kanalın etiketi basılmaz. */
export function canliEtiketKaynaklari(web: Siparis[], py: PazaryeriSiparisi[]): EtiketKaynaklari {
  const acik = (k: 'trendyol' | 'hepsiburada') => ['canli', 'test'].includes(pazaryeriApiDurumu(k));
  return {
    web, py,
    ...(acik('trendyol') ? { ty: tyEtiketBilgisi } : {}),
    ...(acik('hepsiburada') ? { hb: (no: string, paket?: string) => hbEtiketBilgisi(no, paket) } : {}),
    hataMetni: (e) => (e instanceof PazaryeriApiHatasi ? e.message : undefined),
  };
}

export async function kargoEtiketleriHazirla(hamAnahtarlar: string[], k: EtiketKaynaklari): Promise<{ etiketler: KargoEtiketi[]; engeller: EtiketEngeli[] }> {
  const anahtarlar = [...new Set(hamAnahtarlar.map(etiketAnahtari).filter((x): x is string => !!x))].slice(0, ETIKET_SINIRI);
  const webMap = new Map(k.web.map((s) => [s.no, s]));
  const pyMap = new Map(k.py.map((s) => [s.id, s]));
  const sonuc: (KargoEtiketi | EtiketEngeli)[][] = new Array(anahtarlar.length);
  let sira = 0;
  const isle = async () => {
    while (sira < anahtarlar.length) {
      const i = sira++;
      const a = anahtarlar[i]!;
      if (a.startsWith('web:')) { sonuc[i] = [webEtiketi(webMap.get(a.slice(4)), a)]; continue; }
      const p = pyMap.get(a);
      const on = pazaryeriOnDenetim(p, a);
      if (on || !p) { sonuc[i] = [on!]; continue; }
      const kanalAd = ETIKET_KANAL_ADLARI[p.kanal];
      const oku = p.kanal === 'trendyol' ? k.ty : k.hb;
      if (!oku) { sonuc[i] = [{ anahtar: a, kanal: p.kanal, siparisNo: p.siparisNo, neden: `${kanalAd} bağlantısı bu sunucuda yok; etiket canlı panelden (alluluhome.com) basılır.` }]; continue; }
      try {
        sonuc[i] = p.kanal === 'trendyol' ? [tyEtiketiOlustur(p, await k.ty!(p.siparisNo, p.paketNo!))] : hbEtiketleriOlustur(p, await k.hb!(p.siparisNo, p.paketNo));
      } catch (e) {
        sonuc[i] = [{ anahtar: a, kanal: p.kanal, siparisNo: p.siparisNo, neden: k.hataMetni?.(e) ?? `${kanalAd} paket bilgisi okunamadı; biraz sonra yeniden deneyin.` }];
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, anahtarlar.length) }, isle));
  const etiketler: KargoEtiketi[] = []; const engeller: EtiketEngeli[] = [];
  for (const x of sonuc.flat()) ('neden' in x ? engeller : etiketler).push(x as never);
  // Aynı barkod iki farklı siparişte çıkarsa ikisi de basılmaz (yanlış paket eşleşmesi)
  const sayac = new Map<string, Set<string>>();
  for (const e of etiketler) if (e.barkod) sayac.set(e.barkod, (sayac.get(e.barkod) ?? new Set()).add(e.siparisNo));
  const cakisan = new Set([...sayac].filter(([, s]) => s.size > 1).map(([b]) => b));
  return {
    etiketler: etiketler.filter((e) => !e.barkod || !cakisan.has(e.barkod)),
    engeller: [...engeller, ...etiketler.filter((e) => e.barkod && cakisan.has(e.barkod)).map((e) => ({
      anahtar: e.anahtar, kanal: e.kanal, siparisNo: e.siparisNo, neden: `Aynı kargo barkodu (${e.barkod}) başka bir siparişte de var; yanlış paket eşleşmesi olabilir, basılmadı.`,
    }))],
  };
}

/**
 * Kargo etiketi 5 aşamalı yaşam döngüsü (Paket D · PD-01):
 * Oluşturuldu → Açıldı / indirildi → Baskı doğrulandı → Paket hazır → Kargoya teslim edildi.
 * PDF açılması veya indirilmesi fiziksel baskı kanıtı sayılmaz; eski kayıtlar (baskiDogrulandi yok) dürüstçe 'acildi' döner.
 */
export function etiketAsamasi(
  k?: EtiketBasimKaydi,
  durum?: { paketlendi?: boolean; kargoda?: boolean; etiketHazir?: boolean },
): EtiketAsamasi {
  if (durum?.kargoda) {
    return { kod: 'teslim', ad: 'Kargoya teslim edildi', ton: 'yesil', aciklama: 'Gönderi kargo firmasına teslim edilmiş görünüyor.', tarih: k?.son };
  }
  if (k?.paketHazir || durum?.paketlendi) {
    const baskiNot = k?.baskiDogrulandi ? 'Fiziksel baskı doğrulandı ve paket kapatıldı.' : 'Ürünler paketlendi; kargo teslimi ayrı durumdur.';
    return { kod: 'paket-hazir', ad: 'Paket hazır', ton: 'yesil', aciklama: baskiNot, tarih: k?.paketHazir ?? k?.baskiDogrulandi ?? k?.son };
  }
  if (k?.baskiDogrulandi) {
    return { kod: 'baski-dogrulandi', ad: 'Baskı doğrulandı', ton: 'yesil', aciklama: 'Fiziksel etiket çıktısı kullanıcı/paketleme adımında onaylandı.', tarih: k.baskiDogrulandi };
  }
  if (k && k.sayi >= 1) {
    return {
      kod: 'acildi',
      ad: 'Açıldı · baskı bekleniyor',
      ton: 'turuncu',
      aciklama: 'Etiket dosyası açıldı veya indirildi; fiziksel yazıcı çıktısı henüz doğrulanmadı.',
      tarih: k.acildi ?? k.son,
    };
  }
  if (durum?.etiketHazir) {
    return { kod: 'olusturuldu', ad: 'Etiket hazır', ton: 'mavi', aciklama: 'Gönderi barkodu/etiketi oluşturuldu; henüz açılmadı veya yazdırılmadı.', tarih: k?.olusturuldu };
  }
  return { kod: 'olusturuldu', ad: 'Etiket bekleniyor', ton: 'gri', aciklama: 'Kargo barkodu hazırlık başlatılınca oluşur.' };
}

/** Basım kaydı özeti: PDF açılması ile doğrulanmış fiziksel baskıyı ayırır (PD-01). */
export function etiketBasimNotu(k?: EtiketBasimKaydi): string | undefined {
  if (!k) return undefined;
  const f = (iso: string) => new Date(iso).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  if (k.baskiDogrulandi) {
    return k.sayi > 1 ? `Baskı doğrulandı (${k.sayi}. çıktı) · ${f(k.baskiDogrulandi)}` : `Baskı doğrulandı · ${f(k.baskiDogrulandi)}`;
  }
  const t = f(k.acildi ?? k.son);
  return k.sayi > 1 ? `PDF ${k.sayi} kez açıldı (baskı doğrulanmadı) · son ${t}` : `PDF açıldı (baskı doğrulanmadı) · ${t}`;
}
