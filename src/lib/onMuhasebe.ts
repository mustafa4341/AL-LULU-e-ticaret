/**
 * ÖN MUHASEBE — alış faturası, tedarikçi cari hesabı, hakediş/tahsilat, günlük çetele, gün kapanışı, KDV takibi ve görevler.
 * Saf hesap fonksiyonları (veritabanına dokunmaz; kayıt işlemleri finansDepo.ts'de). Tutarlar kuruş, tam sayı.
 *
 * Temel ayrımlar (karıştırılmaz):
 *  • Ürün alış faturası = stok + borç + indirilecek KDV. Gider DEĞİLDİR; ürün satılınca maliyeti satış defterinde düşülür.
 *  • Tedarikçiye ödeme = nakit çıkışı + borç azalışı. İkinci kez maliyet/gider YAZILMAZ.
 *  • Pazaryeri/banka tahsilatı = nakit girişi. Satış geliri DEĞİLDİR (gelir satış anında yazıldı).
 *  • Reklam bakiyesi yükleme = nakit çıkışı (ön ödeme). Kâr yalnız "Reklam (harcanan)" ile azalır.
 *  • Stopaj = vergi mahsubu; kârı değil hakedişi azaltır.
 */
import {
  AlisKalemiSema, finansGunu, gecerliGun, hakEdis, hbIsaretli, hbKayitGunu, hbKayitlariBul, tyEkstreBul,
  type AlisFaturasi, type AlisKalemi, type Finans, type GunKapanisi, type Gider, type TrendyolSatiri,
} from './finans';
import { hbFinansGunu, hbGrubu, odendi } from './hepsiburadaFinans';
import { dogrulanmisKomisyonFaturasiMi } from './trendyolFinans';
import { defterToplami, FAALIYET_GIDERLERI, paylastir, urunKarliligi, type DefterSatiri } from './satisDefteri';
import type { Magaza } from './sema';

const GUN_MS = 86_400_000;

/* ─────────────────────────── Alış faturası ─────────────────────────── */

/** Kalemlerin KDV'sini ve toplamlarını yeniden hesaplar (formdan / XML'den gelen tutara körü körüne güvenilmez). */
export function alisToplamla(kalemler: Omit<AlisKalemi, 'kdv' | 'toplamNet'>[], ekMaliyet = 0, ekMaliyetKdv = 0) {
  const satirlar: AlisKalemi[] = kalemler.map((k) => {
    const toplamNet = k.birimNet * k.adet;
    return { ...k, toplamNet, kdv: Math.round((toplamNet * k.kdvOrani) / 100) };
  });
  const matrah = satirlar.reduce((t, k) => t + k.toplamNet, 0) + ekMaliyet;
  const kdv = satirlar.reduce((t, k) => t + k.kdv, 0) + ekMaliyetKdv;
  return { kalemler: satirlar, matrah, kdv, toplam: matrah + kdv };
}

/**
 * Faturadaki her ürün kaleminin KDV hariç birim maliyeti. Tedarik kargosu gibi ek maliyet kalemlere
 * tutar payına göre dağıtılır (kuruş kaybolmaz). Ürünle eşleşmeyen kalem dağıtıma girer ama maliyete işlenmez.
 */
export function birimMaliyetler(f: Pick<AlisFaturasi, 'kalemler' | 'ekMaliyet'>) {
  const pay = paylastir(f.ekMaliyet, f.kalemler.map((k) => k.toplamNet));
  return f.kalemler.map((k, i) => ({ urunId: k.urunId, ad: k.ad, adet: k.adet, birim: Math.round((k.toplamNet + pay[i]!) / k.adet) }));
}

/** Hareketli ağırlıklı ortalama: elde kalan stoğun maliyeti ile yeni partinin maliyeti birleşir. */
export function ortalamaMaliyet(eldekiAdet: number, eldekiBirim: number | undefined, yeniAdet: number, yeniBirim: number) {
  const eski = Math.max(0, eldekiAdet);
  if (eldekiBirim === undefined || eski === 0) return yeniBirim;
  return Math.round((eski * eldekiBirim + yeniAdet * yeniBirim) / (eski + yeniAdet));
}

/** Aynı tedarikçiden aynı numaralı ya da aynı ETTN'li fatura ikinci kez kaydedilmez. */
export function mukerrerAlis(f: Pick<Finans, 'alisFaturalari'>, aday: { tedarikciId: string; no: string; ettn?: string; id?: string }) {
  const no = aday.no.trim().toUpperCase();
  return f.alisFaturalari.find((x) => x.id !== aday.id && x.durum !== 'iptal'
    && ((aday.ettn && x.ettn && x.ettn.toLowerCase() === aday.ettn.toLowerCase()) || (x.tedarikciId === aday.tedarikciId && x.no.trim().toUpperCase() === no)));
}

/* UBL-TR (e-Fatura XML) okuyucu: yalnız ihtiyaç duyulan alanlar; ad alanı önekleri (cbc:, cac:) isteğe bağlı. */
const etiket = (ad: string) => new RegExp(`<(?:[\\w-]+:)?${ad}\\b[^>]*>([\\s\\S]*?)</(?:[\\w-]+:)?${ad}>`, 'i');
const tumu = (xml: string, ad: string) => [...xml.matchAll(new RegExp(`<(?:[\\w-]+:)?${ad}\\b[^>]*>([\\s\\S]*?)</(?:[\\w-]+:)?${ad}>`, 'gi'))].map((m) => m[1]!);
const ilk = (xml: string | undefined, ad: string) => (xml ? etiket(ad).exec(xml)?.[1] : undefined);
const metinCoz = (s?: string) => s?.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").trim() || undefined;
const kurusCoz = (s?: string) => { const n = Number(metinCoz(s)); return Number.isFinite(n) ? Math.round(n * 100) : undefined; };

export type UblTaslak = {
  no?: string; ettn?: string; tarih?: string; vade?: string; tedarikciAdi?: string; vkn?: string;
  kalemler: { ad: string; adet: number; birimNet: number; kdvOrani: number; kod?: string }[];
  matrah?: number; kdv?: number; toplam?: number;
};

/** UBL-TR e-Fatura/e-Arşiv XML'inden alış faturası taslağı çıkarır. Okunamazsa hata fırlatır. */
export function ublOku(xml: string): UblTaslak {
  if (!/<(?:[\w-]+:)?Invoice\b/i.test(xml)) throw new Error('Dosya bir e-Fatura (UBL-TR) XML’i değil.');
  // Yalnız faturanın kendi alanları: ek belge / imza bloklarını at
  const govde = xml.replace(/<(?:[\w-]+:)?(AdditionalDocumentReference|Signature|UBLExtensions)\b[\s\S]*?<\/(?:[\w-]+:)?\1>/gi, '');
  const tedarikci = ilk(govde, 'AccountingSupplierParty');
  const vkn = tedarikci ? [...tedarikci.matchAll(/<(?:[\w-]+:)?ID\b[^>]*schemeID="(VKN|TCKN)"[^>]*>([^<]+)</gi)].map((m) => m[2]!.trim())[0] : undefined;
  const tedarikciAdi = metinCoz(ilk(ilk(tedarikci, 'PartyName'), 'Name'))
    ?? ([metinCoz(ilk(tedarikci, 'FirstName')), metinCoz(ilk(tedarikci, 'FamilyName'))].filter(Boolean).join(' ') || undefined);
  const kalemler = tumu(govde, 'InvoiceLine').map((s, i) => {
    const miktar = Number(metinCoz(ilk(s, 'InvoicedQuantity')) ?? '0');
    const tutar = kurusCoz(ilk(s, 'LineExtensionAmount')) ?? 0;
    const birim = kurusCoz(ilk(ilk(s, 'Price'), 'PriceAmount'));
    const vergiler = tumu(s, 'TaxTotal').flatMap((toplam) => tumu(toplam, 'TaxSubtotal')).map((alt) => ({
      oran: metinCoz(ilk(alt, 'Percent')),
      kod: metinCoz(ilk(alt, 'TaxTypeCode')),
    }));
    const kdvler = vergiler.filter((v) => v.kod === '0015');
    // Vergi türü içermeyen eski XML'lerde yalnız tek, açık oranlı vergi satırı okunabilir.
    const kdv = kdvler.length === 1 ? kdvler[0] : vergiler.length === 1 && !vergiler[0]?.kod ? vergiler[0] : undefined;
    const oran = AlisKalemiSema.shape.kdvOrani.safeParse(Number(kdv?.oran ?? NaN));
    if (!oran.success) {
      throw new Error(`XML’de ${i + 1}. kalemin KDV oranı doğrulanamadı. Faturadaki oranı kontrol edip dosyayı elle alış formuna ekleyin.`);
    }
    const item = ilk(s, 'Item');
    const kod = metinCoz(ilk(ilk(item, 'SellersItemIdentification'), 'ID')) ?? metinCoz(ilk(ilk(item, 'StandardItemIdentification'), 'ID'))
      ?? metinCoz(ilk(ilk(item, 'BuyersItemIdentification'), 'ID'));
    const adet = Math.max(1, Math.round(miktar || 1));
    return {
      ad: (metinCoz(ilk(item, 'Name')) ?? metinCoz(ilk(item, 'Description')) ?? 'Kalem').slice(0, 200), adet,
      birimNet: adet ? Math.round(tutar / adet) : birim ?? 0, kdvOrani: oran.data, kod,
    };
  });
  if (!kalemler.length) throw new Error('XML’de fatura kalemi bulunamadı.');
  const toplamlar = ilk(govde, 'LegalMonetaryTotal');
  const tarih = metinCoz(ilk(govde, 'IssueDate'));
  const vade = metinCoz(ilk(ilk(govde, 'PaymentMeans'), 'PaymentDueDate')) ?? metinCoz(ilk(govde, 'DueDate'));
  return {
    no: metinCoz(ilk(govde, 'ID'))?.slice(0, 40), ettn: metinCoz(ilk(govde, 'UUID'))?.slice(0, 40),
    tarih: tarih && /^\d{4}-\d{2}-\d{2}$/.test(tarih) ? tarih : undefined, vade: vade && /^\d{4}-\d{2}-\d{2}$/.test(vade) ? vade : undefined,
    tedarikciAdi: tedarikciAdi?.slice(0, 160), vkn,
    kalemler,
    matrah: kurusCoz(ilk(toplamlar, 'TaxExclusiveAmount')),
    kdv: kurusCoz(ilk(ilk(govde, 'TaxTotal'), 'TaxAmount')),
    toplam: kurusCoz(ilk(toplamlar, 'PayableAmount')) ?? kurusCoz(ilk(toplamlar, 'TaxInclusiveAmount')),
  };
}

/**
 * Faturadaki kalem adını/kodunu katalog ürünüyle eşleştirir (SKU / kanal barkodu, sonra ad). Emin değilse boş bırakır.
 * `barkodlar`: barkod → ürün kimliği (pazaryeri ilanlarından).
 */
export function urunEslestir(m: Pick<Magaza, 'urunler'>, kalem: { ad: string; kod?: string }, barkodlar: Map<string, string> = new Map()) {
  const kod = kalem.kod?.trim().toLowerCase();
  if (kod) {
    const b = barkodlar.get(kod);
    if (b) return b;
    const u = m.urunler.find((x) => [x.sku, x.id].some((v) => typeof v === 'string' && v.trim().toLowerCase() === kod));
    if (u) return u.id;
  }
  const sade = (s: string) => s.toLocaleLowerCase('tr').replace(/[^a-z0-9çğıöşü]+/g, ' ').trim();
  const ad = sade(kalem.ad);
  const adaylar = m.urunler.filter((u) => {
    const kisa = sade(`${u.marka} ${u.kisaAd}`);
    return kisa.length > 4 && (ad.includes(kisa) || kisa.includes(ad));
  });
  return adaylar.length === 1 ? adaylar[0]!.id : undefined;
}

/**
 * Tedarikçi hafızası (OPT-02): aynı tedarikçinin ONAYLI önceki faturalarında aynı ürün koduyla (kod yoksa birebir aynı kalem adıyla)
 * eşleştirilmiş ürün. Geçmişte aynı kod iki farklı ürüne bağlandıysa öneri yapılmaz (rastgele eşleşme yok). Yalnız ön seçimdir:
 * fatura taslak kalır, maliyet ve stok kullanıcı onaylayınca işlenir.
 */
export function tedarikciEslesmesi(f: Pick<Finans, 'alisFaturalari'>, tedarikciId: string, kalem: { ad: string; kod?: string }): string | undefined {
  const onayli = f.alisFaturalari.filter((x) => x.tedarikciId === tedarikciId && x.durum === 'onayli');
  const tek = (uyar: (k: Finans['alisFaturalari'][number]['kalemler'][number]) => boolean) => {
    const idler = new Set(onayli.flatMap((x) => x.kalemler.filter((k) => k.urunId && uyar(k)).map((k) => k.urunId!)));
    return idler.size === 1 ? [...idler][0] : undefined;
  };
  const kod = kalem.kod?.trim().toLocaleLowerCase('tr');
  if (kod) {
    const kodla = tek((k) => k.kod?.trim().toLocaleLowerCase('tr') === kod);
    if (kodla) return kodla;
  }
  const ad = kalem.ad.trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr');
  return ad.length > 3 ? tek((k) => k.ad.trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr') === ad) : undefined;
}

/* ─────────────────────────── Tedarikçi cari hesabı ─────────────────────────── */

export type CariSatiri = {
  tedarikciId: string; ad: string; alis: number; odenen: number; kalan: number;
  vadesiGecen: number; yaklasan?: { tarih: string; tutar: number }; faturaSayisi: number;
  /** Açık kalan en eski geçmiş vade (İş Merkezi son tarihi) */
  ilkGecikme?: string;
};

/** Onaylı faturalar borç, ödemeler alacak. Vadesi geçen borç: ödemeler önce eski faturaları kapatır (FIFO). */
export function cariHesaplar(f: Pick<Finans, 'tedarikciler' | 'alisFaturalari' | 'tedarikciOdemeleri'>, bugun = finansGunu()): CariSatiri[] {
  return f.tedarikciler.map((t) => {
    const faturalar = f.alisFaturalari.filter((x) => x.tedarikciId === t.id && x.durum === 'onayli').sort((a, b) => (a.vade ?? a.tarih).localeCompare(b.vade ?? b.tarih));
    const odenen = f.tedarikciOdemeleri.filter((x) => x.tedarikciId === t.id).reduce((s, x) => s + x.tutar, 0);
    const alis = faturalar.reduce((s, x) => s + x.toplam, 0);
    let kalanOdeme = odenen;
    let vadesiGecen = 0;
    let ilkGecikme: string | undefined;
    let yaklasan: CariSatiri['yaklasan'];
    for (const x of faturalar) {
      const kapanan = Math.min(kalanOdeme, x.toplam);
      kalanOdeme -= kapanan;
      const acik = x.toplam - kapanan;
      if (!acik) continue;
      const vade = x.vade ?? x.tarih;
      if (vade < bugun) { vadesiGecen += acik; if (!ilkGecikme || vade < ilkGecikme) ilkGecikme = vade; }
      else if (!yaklasan || vade < yaklasan.tarih) yaklasan = { tarih: vade, tutar: acik };
      else if (vade === yaklasan.tarih) yaklasan.tutar += acik;
    }
    return { tedarikciId: t.id, ad: t.ad, alis, odenen, kalan: alis - odenen, vadesiGecen, yaklasan, faturaSayisi: faturalar.length, ilkGecikme };
  }).sort((a, b) => b.kalan - a.kalan);
}

/* ─────────────────────────── Hakediş ve tahsilat ─────────────────────────── */

export type HakedisKanali = 'trendyol' | 'hepsiburada' | 'web';
export type HakedisOzeti = {
  kanal: HakedisKanali;
  /** Pazaryerinin "ödendi" dediği tutar (dönem) */
  platformOdenen: number;
  /** Henüz ödenmemiş, kesinleşmiş hakediş (ekstre/muhasebe kaydı var) */
  bekleyenKesin: number;
  /** Ekstresi gelmemiş satışların tahmini hakedişi */
  bekleyenTahmini: number;
  /** Bankaya geçtiği elle/CSV ile girilen tahsilat (dönem) */
  tahsilat: number;
  /** Tahsilat − platformun ödendi dediği (dönem). Sıfırdan farklıysa mutabakat gerekir. */
  fark: number;
  takvim: { tarih: string; tutar: number }[];
};

export function kanalOdemeBildirimleri(f: Pick<Finans, 'hepsiburada' | 'trendyolBekleyen'>, bas: string, son: string) {
  const bildirimler = new Map<string, { kanal: 'trendyol' | 'hepsiburada'; tarih: string; tutar: number; kimlik: string }>();
  for (const p of Object.values(f.trendyolBekleyen)) {
    const k = p.kaynak;
    if (p.tur !== 'PaymentOrder' || k?.servis !== 'otherfinancials' || k.durum !== 'mutabakat') continue;
    const tarih = finansGunu(p.tarih);
    const id = 'trendyol:' + (k.odemeEmriId ?? k.id);
    const onceki = bildirimler.get(id);
    if (!onceki || tarih >= onceki.tarih) bildirimler.set(id, { kanal: 'trendyol', tarih, tutar: Math.abs(k.borc - k.alacak), kimlik: k.odemeEmriId ?? k.id });
  }
  for (const x of f.hepsiburada) {
    if (hbGrubu(x.tur) !== 'aktarim' || !odendi(x) || !x.odeme || !Number.isFinite(Date.parse(x.odeme))) continue;
    bildirimler.set('hepsiburada:' + x.id, { kanal: 'hepsiburada', tarih: finansGunu(Date.parse(x.odeme)), tutar: x.tutar, kimlik: x.fatura ?? x.id });
  }
  return [...bildirimler.values()].filter(o => o.tarih >= bas && o.tarih <= son)
    .sort((a,b) => b.tarih.localeCompare(a.tarih));
}

/**
 * Kanal bazlı hakediş. Tahsilat geliri ARTIRMAZ: yalnız nakit tarafını gösterir.
 * Trendyol: cari ekstrede ödeme emri (banka) tamamlanmış satır "ödendi"; HB: muhasebe kaydı durumu Paid.
 */
export function tyEkstreVadesi(x: Pick<TrendyolSatiri, 'parcalar'>): string | undefined {
  const bekleyen = Object.values(x.parcalar ?? {}).filter((p) => !p.odenen);
  const vade = bekleyen[0]?.vade;
  return vade && bekleyen.every((p) => p.vade === vade) ? vade : undefined;
}

export function hakedisler(f: Finans, defter: DefterSatiri[], bas: string, son: string, bugun = finansGunu()): HakedisOzeti[] {
  const aralikta = (g: string) => g >= bas && g <= son;
  const tahsilat = (k: HakedisKanali) => f.tahsilatlar.filter((x) => x.kanal === k && aralikta(x.tarih)).reduce((t, x) => t + x.tutar, 0);
  // Platform kaydı (Trendyol ekstresi / Hepsiburada muhasebe kaydı) olan siparişin hakedişi aşağıda o kayıttan sayılır. Defter satırı
  // ekstreye rağmen "tahmini" kalabilir (ör. kargo faturası henüz gelmedi); o satır burada ikinci kez sayılmaz (06.12.2026:
  // Trendyol beklenen tahsilatı ekstredeki 35 siparişi iki kez sayıyordu).
  const platformKayitli = (r: DefterSatiri) => r.kanal === 'trendyol' ? !!tyEkstreBul(f, r.siparisNo)
    : r.kanal === 'hepsiburada' ? hbKayitlariBul(f, r.siparisNo).length > 0 : false;
  const tahmini = (k: HakedisKanali) => defter.filter((r) => r.kanal === k && r.durum !== 'kesin' && (r.tur === 'satis' || r.tur === 'iade') && !platformKayitli(r))
    .reduce((t, r) => t + (r.hakedis ?? 0), 0);

  // Trendyol. Siparişin ekstre satırında kargo yoksa (Trendyol kargoyu ayrı kargo faturasıyla keser, henüz gelmedi) ekstre tutarı
  // kargo kadar fazladır: o siparişin defter hakedişi (kargo faturası ya da tarife tahmini düşülmüş) esas alınır (06.12.2026).
  const tyDefter = new Map<string, number>();
  // iade-kaybi: iade/teslim edilemeyen gönderinin giden + dönüş kargosu da hakedişten kesilir (06.12.2026)
  const hakedisSatiri = (r: DefterSatiri) => r.tur === 'satis' || r.tur === 'iade' || r.tur === 'iade-kaybi';
  for (const r of defter) if (r.kanal === 'trendyol' && hakedisSatiri(r) && r.hakedis !== undefined) tyDefter.set(r.siparisNo, (tyDefter.get(r.siparisNo) ?? 0) + r.hakedis);
  let tyOdenen = 0, tyBekleyen = 0;
  const tyTakvim = new Map<string, number>();
  for (const x of f.trendyol) {
    if (x.banka !== undefined) { if (aralikta(x.tarih)) tyOdenen += x.banka; continue; }
    const sip = x.id.startsWith('TY-') ? x.id.slice(3) : undefined;
    const defterli = sip !== undefined && x.kargo === 0 ? tyDefter.get(sip) : undefined;
    const bekleyen = defterli ?? hakEdis(x);
    tyBekleyen += bekleyen;
    const vade = tyEkstreVadesi(x);
    if (vade && bekleyen) tyTakvim.set(vade, (tyTakvim.get(vade) ?? 0) + bekleyen);
  }
  // Hepsiburada. HB satış (Payment) ve stopaj kaydını hemen, komisyon ve kargo kaydını sonra gönderir: o kayıtlar gelmemiş
  // siparişte kayıt toplamı komisyon + kargo kadar fazladır. Böyle siparişte defter hakedişi (komisyon siparişten, kargo
  // tarifeden tahmin edilmiş) esas alınır; tutar siparişin satış kaydının vadesine yazılır (06.12.2026).
  const hbDefter = new Map<string, number>();
  for (const r of defter) if (r.kanal === 'hepsiburada' && hakedisSatiri(r) && r.hakedis !== undefined) hbDefter.set(r.siparisNo, (hbDefter.get(r.siparisNo) ?? 0) + r.hakedis);
  const hbEksikKesinti = new Set<string>();
  const hbSiparisKayitlari = new Map<string, typeof f.hepsiburada>();
  for (const x of f.hepsiburada) if (x.siparisNo) { const l = hbSiparisKayitlari.get(x.siparisNo); if (l) l.push(x); else hbSiparisKayitlari.set(x.siparisNo, [x]); }
  for (const [sip, grup] of hbSiparisKayitlari) {
    const gruplar = new Set(grup.map((x) => hbGrubu(x.tur)));
    if (gruplar.has('satis') && (!gruplar.has('komisyon') || !gruplar.has('kargo')) && hbDefter.has(sip) && grup.every((x) => !odendi(x))) hbEksikKesinti.add(sip);
  }
  let hbOdenen = 0, hbBekleyen = 0, hbTahmini = 0;
  const hbYazilan = new Set<string>();
  const hbTakvim = new Map<string, number>();
  for (const x of f.hepsiburada) {
    let etki = hbIsaretli(x);
    if (odendi(x)) { if (aralikta(hbFinansGunu(x.odeme) ?? hbKayitGunu(x))) hbOdenen += etki; continue; }
    if (x.siparisNo && hbEksikKesinti.has(x.siparisNo)) {
      // Siparişin bütün kayıtları yerine tek tutar: defter hakedişi, yalnız ilk satış kaydında sayılır (diğer kayıtları atlanır)
      if (hbGrubu(x.tur) !== 'satis' || hbYazilan.has(x.siparisNo)) continue;
      etki = hbDefter.get(x.siparisNo)!;
      hbYazilan.add(x.siparisNo);
    }
    if (x.siparisNo && hbEksikKesinti.has(x.siparisNo)) hbTahmini += etki;
    else hbBekleyen += etki;
    const v = hbFinansGunu(x.vade);
    if (v && /^\d{4}-\d{2}-\d{2}$/.test(v)) hbTakvim.set(v < bugun ? bugun : v, (hbTakvim.get(v < bugun ? bugun : v) ?? 0) + etki);
  }
  // Web (PayTR): satıcı hakedişi = müşterinin ödediği − POS komisyonu; ayrı ekstre yok, tahsilat elle/CSV
  const webBeklenen = defter.filter((r) => r.kanal === 'web' && aralikta(r.gun)).reduce((t, r) => t + (r.hakedis ?? r.musteriOdedigi), 0);
  const webTahsilat = tahsilat('web');

  return [
    { kanal: 'trendyol', platformOdenen: tyOdenen, bekleyenKesin: tyBekleyen, bekleyenTahmini: tahmini('trendyol'), tahsilat: tahsilat('trendyol'), fark: tahsilat('trendyol') - tyOdenen,
      takvim: [...tyTakvim].sort(([a], [b]) => a.localeCompare(b)).map(([tarih, tutar]) => ({ tarih, tutar })) },
    { kanal: 'hepsiburada', platformOdenen: hbOdenen, bekleyenKesin: hbBekleyen, bekleyenTahmini: hbTahmini + tahmini('hepsiburada'), tahsilat: tahsilat('hepsiburada'), fark: tahsilat('hepsiburada') - hbOdenen,
      takvim: [...hbTakvim].sort(([a], [b]) => a.localeCompare(b)).map(([tarih, tutar]) => ({ tarih, tutar })) },
    { kanal: 'web', platformOdenen: webTahsilat, bekleyenKesin: Math.max(0, webBeklenen - webTahsilat), bekleyenTahmini: 0, tahsilat: webTahsilat, fark: 0, takvim: [] },
  ];
}

/** Bankaya geçmesi beklenen hakediş (kesin + tahmini). İş Merkezi ve Finans Özeti aynı sayıyı gösterir (denetim T-A1). */
export function bekleyenHakedis(f: Finans, defter: DefterSatiri[], bas: string, son: string, bugun = finansGunu()) {
  const kanallar = hakedisler(f, defter, bas, son, bugun).map((k) => ({ kanal: k.kanal, tutar: k.bekleyenKesin + k.bekleyenTahmini }));
  return { toplam: kanallar.reduce((t, k) => t + k.tutar, 0), kanallar };
}

/** Banka CSV satırını (tarih;açıklama;tutar) tahsilat adayına çevirir. Açıklamadan kanal tahmin edilir; eksi tutarlar alınmaz. */
export function bankaCsvOku(satirlar: string[][]) {
  const sonuc: { tarih: string; tutar: number; aciklama: string; kanal: 'trendyol' | 'hepsiburada' | 'web' | 'diger' }[] = [];
  for (const r of satirlar) {
    if (r.length < 2) continue;
    const tarihHam = r.find((h) => /^\d{1,2}[./-]\d{1,2}[./-]\d{4}$|^\d{4}-\d{2}-\d{2}$/.test(h.trim()))?.trim();
    if (!tarihHam) continue;
    const tarih = /^\d{4}/.test(tarihHam) ? tarihHam : tarihHam.split(/[./-]/).reverse().map((x) => x.padStart(2, '0')).join('-');
    const tutarHam = [...r].reverse().find((h) => /^-?[\d.]+(,\d{1,2})?$|^-?[\d,]+(\.\d{1,2})?$/.test(h.trim().replace(/\s|TL|₺/g, '')));
    if (!tutarHam) continue;
    const t = tutarHam.trim().replace(/\s|TL|₺/g, '');
    const sayi = t.includes(',') && (!t.includes('.') || t.lastIndexOf(',') > t.lastIndexOf('.')) ? Number(t.replace(/\./g, '').replace(',', '.')) : Number(t.replace(/,/g, ''));
    if (!Number.isFinite(sayi) || sayi <= 0) continue;
    const aciklama = r.filter((h) => h !== tarihHam && h !== tutarHam).join(' ').trim().slice(0, 300);
    const a = aciklama.toLocaleLowerCase('tr');
    const kanal = /trendyol|dsm grup/.test(a) ? 'trendyol' : /hepsiburada|d-market|d market/.test(a) ? 'hepsiburada' : /paytr/.test(a) ? 'web' : 'diger';
    sonuc.push({ tarih, tutar: Math.round(sayi * 100), aciklama, kanal });
  }
  return sonuc;
}

/**
 * Reklam avansı (QA-01 P0-08): yüklenen reklam bakiyesi nakit çıkışıdır ama gider değildir; bakiyeden harcanan kısım
 * "Reklam" gideri olur. Kalan = kullanılmamış avans (KDV dahil tutarlar; `son` gününe kadar).
 */
export function reklamAvansi(giderler: Pick<Gider, 'kategori' | 'tutar' | 'tarih' | 'odeme'>[], son?: string) {
  const dahil = (g: { tarih: string }) => !son || g.tarih <= son;
  const yuklenen = giderler.filter((g) => g.kategori === 'reklam-bakiye' && dahil(g)).reduce((t, g) => t + g.tutar, 0);
  const harcanan = giderler.filter((g) => g.kategori === 'reklam' && g.odeme === 'reklam-bakiyesi' && dahil(g)).reduce((t, g) => t + g.tutar, 0);
  return { yuklenen, harcanan, kalan: yuklenen - harcanan };
}

/* ─────────────────────────── Günlük çetele ─────────────────────────── */

export type CeteleTuru =
  | 'satis' | 'iade' | 'iade-kaybi' | 'gider' | 'reklam-bakiye' | 'alis-faturasi' | 'tedarikci-odemesi' | 'kart-ekstre-odemesi' | 'tahsilat' | 'pazaryeri-kesinti';
export const CETELE_TUR_ADLARI: Record<CeteleTuru, string> = {
  satis: 'Satış', iade: 'İade (satışın ters kaydı)', 'iade-kaybi': 'İade/iptal kaybı', gider: 'Gider', 'reklam-bakiye': 'Reklam bakiyesi yükleme',
  'alis-faturasi': 'Ürün alış faturası', 'tedarikci-odemesi': 'Tedarikçiye ödeme', tahsilat: 'Tahsilat (bankaya geçen)',
  'kart-ekstre-odemesi': 'Kart ekstresi ödemesi',
  'pazaryeri-kesinti': 'Sipariş dışı pazaryeri kesintisi',
};
export type CeteleHareketi = {
  anahtar: string; gun: string; zamanMs: number; tur: CeteleTuru; kanal?: string; aciklama: string; siparisNo?: string;
  /** Kâra etkisi (KDV hariç, işaretli). Yoksa kârı etkilemez. */
  kar?: number;
  /** Nakde etkisi (işaretli). Yoksa nakit hareketi yok (ör. vadeli alış). */
  nakit?: number;
  /** Tedarikçi borcuna etkisi (+ borç artar) */
  borc?: number;
  /** Panelde takip edilen tedarikçi alışlarının kredi kartı borcuna etkisi. */
  kartBorc?: number;
  kdv?: number;
  durum?: string;
  belge?: string;
  href?: string;
};

const gunZamani = (g: string) => Date.parse(g + 'T12:00:00+03:00');
const giderNet = (g: Pick<Gider, 'tutar' | 'kdv'>) => g.tutar - (g.kdv ?? 0);

/** Panelde kaydedilmiş tedarikçi kart hareketleri. Bankanın tam kart ekstresi ayrıca karşılaştırılır. */
export function tedarikciKartHesabi(f: Pick<Finans, 'tedarikciOdemeleri' | 'kartEkstreOdemeleri'>, son: string) {
  const alis = f.tedarikciOdemeleri.reduce((t, o) => t + (o.yontem === 'kart' && o.tarih <= son ? o.tutar : 0), 0);
  const odenen = f.kartEkstreOdemeleri.reduce((t, o) => t + (o.tarih <= son ? o.tutar : 0), 0);
  return { alis, odenen, kalan: alis - odenen };
}

/** Bütün finans hareketleri tek listede (en yeni üstte). Satışlar satış defterinden gelir; kâr/nakit/borç etkileri ayrı sütunlarda. */
/**
 * Siparişe bağlanmamış Trendyol kesinti satırının (TY-K-…) kâra AYRICA yazılacak kısmı, KDV dahil kuruş.
 * Kargo faturası ve platform hizmet bedeli sipariş kârında olduğundan düşülmez; kargo faturasının detayı çekildiyse
 * iade kargosu ve sistemde satışı olmayan siparişlerin gönderileri (dağıtılamayan kısım) yine gider yazılır.
 */
export function tyTopluKesintiKarPayi(
  f: Pick<Finans, 'tyKargoFaturalari'>, x: Pick<TrendyolSatiri, 'id' | 'komisyon' | 'diger' | 'kargo'>, tySiparisleri: ReadonlySet<string>,
  iadeZarariYazilan: ReadonlySet<string> = new Set(),
): number {
  let dagitilamayan = 0;
  const detay = f.tyKargoFaturalari?.[x.id.replace(/^TY-K-/, '')];
  if (detay && x.kargo) {
    for (const k of detay.kalemler) {
      if (k.tur === 'gonderi' && tySiparisleri.has(k.siparisNo)) continue;
      // Siparişin iade zararı satırı (tam/kısmi iade) giden ve dönüş kargosunu içerir: burada tekrar düşülmez
      if (iadeZarariYazilan.has(k.siparisNo)) continue;
      dagitilamayan += detay.kdvDahil === false ? k.tutar + Math.round(k.tutar / 5) : k.tutar;
    }
  }
  return x.komisyon + x.diger + dagitilamayan;
}

/**
 * Dönemdeki Trendyol sipariş dışı kesintilerinin (TY-K) kâra yazılan kısmı, KDV HARİÇ kuruş — Günlük çetele'deki "Trendyol sipariş dışı
 * kesinti" satırlarının toplamıyla aynı (denetim F-05, muhasebe kararı 04.12.2026: faaliyet kârından düşülür).
 */
export function tySiparisDisiKesinti(f: Pick<Finans, 'trendyol' | 'tyKargoFaturalari'>, bas: string, son: string, tyBilinen: ReadonlySet<string>): number {
  let t = 0;
  for (const x of f.trendyol) {
    if (!x.id.startsWith('TY-K-') || x.tarih < bas || x.tarih > son) continue;
    const dahil = tyTopluKesintiKarPayi(f, x, tyBilinen, tyBilinen);
    if (dahil) t += Math.round(dahil / 1.2);
  }
  return t;
}
/**
 * Dönemdeki Trendyol reklam kesintisi (KDV dahil kuruş): sipariş dışı kesinti faturalarından açıklaması reklam/sponsorlu olan
 * parçalar (STAB-01 Paket 2 sınıflandırması). Ürüne dağıtılmaz (ürün bazlı reklam verisi yok); yalnız toplam olarak gösterilir.
 */
export function tyReklamKesintisi(f: Pick<Finans, 'trendyol'>, bas: string, son: string): number {
  let t = 0;
  for (const x of f.trendyol) {
    if (!x.id.startsWith('TY-K-')) continue;
    for (const p of Object.values(x.parcalar ?? {})) {
      if (p.kaynak?.altTur !== 'reklam') continue;
      const gun = finansGunu(p.tarih);
      if (gun >= bas && gun <= son) t += p.diger;
    }
  }
  return t;
}
/** Satış defterindeki Trendyol sipariş numaraları (pazaryeri listesi elde yokken; defter tüm dönemi kapsamalı) */
export const tyBilinenDefterden = (defter: readonly Pick<DefterSatiri, 'kanal' | 'siparisNo'>[]) =>
  new Set(defter.filter((r) => r.kanal === 'trendyol').map((r) => r.siparisNo));

/** Sistemdeki (test olmayan) Trendyol siparişlerinin numaraları: toplu kargo faturasının siparişlere dağıtılan kalemleri bunlardır */
export const tyBilinenSiparisler = (py: { kanal: string; siparisNo: string; stokDisi?: boolean; ortam?: string }[]) =>
  new Set(py.filter((x) => x.kanal === 'trendyol' && !x.stokDisi && x.ortam !== 'test').map((x) => x.siparisNo));

/**
 * `tyBilinen`: sistemdeki tüm Trendyol sipariş numaraları (dönemden bağımsız). Verilmezse dönemin satış defterinden çıkarılır;
 * tek günlük çetelede o gün satışı olmayan siparişin kargo faturası yanlışlıkla "sipariş dışı" sayılmasın diye çağıranlar verir.
 */
export function ceteleHareketleri(f: Finans, defter: DefterSatiri[], bas: string, son: string, tyBilinen?: ReadonlySet<string>): CeteleHareketi[] {
  const aralikta = (g: string) => g >= bas && g <= son;
  const h: CeteleHareketi[] = [];
  for (const r of defter) {
    if (!aralikta(r.gun)) continue;
    h.push({
      anahtar: 'd:' + r.anahtar, gun: r.gun, zamanMs: r.zamanMs, tur: r.tur, kanal: r.kanal, siparisNo: r.siparisNo,
      aciklama: r.tur !== 'iade-kaybi' ? `${r.adet} × ${r.urunAdi}` : r.urunAdi, kar: r.netKar, kdv: r.saticiGeliri - r.kdvHaricGelir,
      durum: r.durum, href: '/yonetim/finans/karlilik?gorunum=defter&baslangic=' + r.gun + '&bitis=' + r.gun,
    });
  }
  const tedarikciAdi = new Map(f.tedarikciler.map((t) => [t.id, t.ad]));
  for (const g of f.giderler) {
    if (!aralikta(g.tarih)) continue;
    const bakiye = g.kategori === 'reklam-bakiye';
    // Ürün alım gideri (eski usul toplu kayıt), komisyon/hizmet ve web kargosu satış defterinde zaten var: kâra ikinci kez yazılmaz
    const kara = (FAALIYET_GIDERLERI as readonly string[]).includes(g.kategori);
    h.push({
      anahtar: 'g:' + g.id, gun: g.tarih, zamanMs: gunZamani(g.tarih), tur: bakiye ? 'reklam-bakiye' : 'gider', aciklama: g.not || g.kategori,
      // Bakiyeden düşen reklam harcaması gider olur ama nakit çıkışı değildir (para yüklemede çıktı; QA-01 P0-08)
      kar: kara ? -giderNet(g) : undefined, nakit: g.odeme === 'reklam-bakiyesi' ? undefined : -g.tutar, kdv: g.kdv, belge: g.ek?.ad, href: '/yonetim/finans/giderler?ay=' + g.tarih.slice(0, 7),
    });
  }
  for (const x of f.alisFaturalari) {
    if (x.durum !== 'onayli' || !aralikta(x.tarih)) continue;
    h.push({
      anahtar: 'a:' + x.id, gun: x.tarih, zamanMs: gunZamani(x.tarih), tur: 'alis-faturasi',
      aciklama: `${tedarikciAdi.get(x.tedarikciId) ?? 'Tedarikçi'} · ${x.no} · ${x.kalemler.reduce((t, k) => t + k.adet, 0)} adet (stok)`,
      borc: x.toplam, kdv: x.kdv, belge: x.ek?.ad, href: '/yonetim/finans/alis?fatura=' + x.id,
    });
  }
  for (const o of f.tedarikciOdemeleri) {
    if (!aralikta(o.tarih)) continue;
    const kart = o.yontem === 'kart';
    h.push({ anahtar: 'o:' + o.id, gun: o.tarih, zamanMs: gunZamani(o.tarih), tur: 'tedarikci-odemesi', aciklama: `${tedarikciAdi.get(o.tedarikciId) ?? 'Tedarikçi'}${kart ? ' · Kredi kartı' : ''}${o.not ? ' · ' + o.not : ''}`,
      ...(kart ? { kartBorc: o.tutar } : { nakit: -o.tutar }), borc: -o.tutar, href: '/yonetim/finans/alis?sekme=cari' });
  }
  for (const o of f.kartEkstreOdemeleri) {
    if (!aralikta(o.tarih)) continue;
    h.push({ anahtar: 'ko:' + o.id, gun: o.tarih, zamanMs: gunZamani(o.tarih), tur: 'kart-ekstre-odemesi',
      aciklama: 'Tedarikçi alışlarının kart ekstresi ödemesi', belge: o.referans, nakit: -o.tutar, kartBorc: -o.tutar,
      href: '/yonetim/finans/alis?sekme=cari#kart-ekstresi' });
  }
  for (const t of f.tahsilatlar) {
    if (!aralikta(t.tarih)) continue;
    h.push({ anahtar: 't:' + t.id, gun: t.tarih, zamanMs: gunZamani(t.tarih), tur: 'tahsilat', kanal: t.kanal, aciklama: t.aciklama || 'Tahsilat', nakit: t.tutar, href: '/yonetim/finans/hakedis' });
  }
  // Siparişe bağlı olmayan Trendyol kesintileri (reklam, ceza…): kâra gider olarak yazılır. Toplu kargo faturası ve platform
  // hizmet bedeli siparişlerin kârında zaten var (tarife tahmini ya da kargo faturası detayı): ikinci kez düşülmez (03.12.2026).
  const tySiparisleri = tyBilinen ?? new Set(defter.filter((r) => r.kanal === 'trendyol' && r.tur === 'satis').map((r) => r.siparisNo));
  const tyIadeZarari = tyBilinen ?? new Set(defter.filter((r) => r.kanal === 'trendyol' && r.tur === 'iade-kaybi').map((r) => r.siparisNo));
  for (const x of f.trendyol) {
    if (!x.id.startsWith('TY-K-') || !aralikta(x.tarih)) continue;
    const dahil = tyTopluKesintiKarPayi(f, x, tySiparisleri, tyIadeZarari);
    if (!dahil) continue;
    h.push({ anahtar: 'k:' + x.id, gun: x.tarih, zamanMs: gunZamani(x.tarih), tur: 'pazaryeri-kesinti', kanal: 'trendyol', aciklama: 'Trendyol sipariş dışı kesinti', kar: -Math.round(dahil / 1.2), kdv: dahil - Math.round(dahil / 1.2) });
  }
  return h.sort((a, b) => b.zamanMs - a.zamanMs || a.anahtar.localeCompare(b.anahtar));
}

/** Gün sonu özeti (bir ya da birden çok gün). Kapanışta bu rakamlar saklanır, sonra karşılaştırılır. */
export function gunSonu(hareketler: CeteleHareketi[], defter: DefterSatiri[]) {
  const satis = defterToplami(defter.filter((r) => r.tur === 'satis'));
  const sum = (fn: (x: CeteleHareketi) => number | undefined) => hareketler.reduce((t, x) => t + (fn(x) ?? 0), 0);
  return {
    siparis: satis.siparis,
    adet: satis.adet,
    satis: satis.musteriOdedigi,
    urunKari: defterToplami(defter).netKar,
    gider: -sum((x) => (x.tur === 'gider' || x.tur === 'pazaryeri-kesinti') && x.kar !== undefined ? x.kar : 0),
    faaliyetKari: sum((x) => x.kar),
    nakitGiris: sum((x) => (x.nakit ?? 0) > 0 ? x.nakit : 0),
    nakitCikis: 0 - sum((x) => (x.nakit ?? 0) < 0 ? x.nakit : 0),
    alis: sum((x) => x.tur === 'alis-faturasi' ? x.borc : 0),
    eksikSatir: satis.eksikSatir,
    belgesizGider: hareketler.filter((x) => x.tur === 'gider' && !x.belge).length,
  };
}
export type GunSonu = ReturnType<typeof gunSonu>;

/** Kapalı bir günün kapanıştaki rakamlarıyla bugünkü hesap farkı (geç gelen kayıt). Fark yoksa boş dizi. */
export function revizyon(k: GunKapanisi, simdi: GunSonu) {
  return (Object.keys(simdi) as (keyof GunSonu)[])
    .filter((a) => k.ozet[a] !== undefined && k.ozet[a] !== simdi[a])
    .map((a) => ({ alan: a, kapanis: k.ozet[a]!, simdi: simdi[a] }));
}

/* ─────────────────────────── KDV ve stopaj (tahmini takip) ─────────────────────────── */

export type KdvAyi = {
  ay: string;
  /** Satış defterinden: satıcı satış bedelinin KDV'si (tahmini) */
  hesaplananDefter: number;
  /** Satış faturaları ve bilgisi tam iade/iptallerin kendi belge dönemlerindeki net KDV'si. */
  hesaplananFatura: number;
  /** Fatura kapsamına girmeyen satış defteri tutarları dahil çalışma tahmini. */
  hesaplanan: number;
  faturaSayisi: number;
  eksikFatura: number;
  eksikDuzeltme: number;
  indirilecekAlis: number;
  bekleyenAlisKdv: number;
  /** Belge numarası ve KDV tutarı olan kanal kayıtları. Defter kaydı ayrıca mutabakat gerektirir. */
  indirilecekKesinti: number;
  /** Satış hesabındaki kesinti KDV'si. Belgeyle eşleşmeyen tahminler indirime girmez. */
  tahminiKesintiKdv: number;
  indirilecekGider: number;
  bekleyenGiderKdv: number;
  stopaj: number;
  devreden: number;
  odenecek: number;
  sonrakineDevir: number;
};

const siparisKdvAnahtari = (x: { kanal: string; siparisNo: string }) => x.kanal + ':' + x.siparisNo;
const gercekFaturaNo = (x: Finans['faturalar'][number]) => !/^(TY|HB)-/i.test(x.no);
const toplaKdv = (harita: Map<string, number>, gun: string, tutar: number) => {
  const ay = gun.slice(0, 7);
  harita.set(ay, (harita.get(ay) ?? 0) + tutar);
};

/** Aynı iade hem sipariş defterinde hem fatura kaydında varsa vergiye yalnız belge döneminde yansır. */
function faturaKdvDonemleri(faturalar: Finans['faturalar']) {
  const kdv = new Map<string, number>();
  const sayi = new Map<string, number>();
  const eksik = new Map<string, number>();
  for (const x of faturalar) {
    if (!gercekFaturaNo(x)) continue;
    const iptalGunu = x.iptal && x.iptalTarihi && gecerliGun(x.iptalTarihi) && x.iptalTarihi >= x.tarih ? x.iptalTarihi : undefined;
    if (x.iptal && !iptalGunu) {
      toplaKdv(eksik, x.tarih, 1);
      continue;
    }
    toplaKdv(kdv, x.tarih, x.kdv);
    toplaKdv(sayi, x.tarih, 1);
    let kalan = x.kdv;
    const belgeler = new Set<string>();
    for (const i of x.iadeIslemleri.slice().sort((a, b) => (a.belgeTarihi ?? '').localeCompare(b.belgeTarihi ?? ''))) {
      const no = i.belgeNo?.trim().normalize('NFKC').toUpperCase();
      if (no && belgeler.has(no)) continue;
      if (!no || !i.belgeTarihi || !gecerliGun(i.belgeTarihi) || i.belgeTarihi < x.tarih
        || (iptalGunu && i.belgeTarihi >= iptalGunu) || i.kdv === undefined || i.kdv > kalan) {
        toplaKdv(eksik, i.belgeTarihi || x.tarih, 1);
        continue;
      }
      belgeler.add(no);
      toplaKdv(kdv, i.belgeTarihi, -i.kdv);
      kalan -= i.kdv;
    }
    if (iptalGunu) toplaKdv(kdv, iptalGunu, -kalan);
  }
  return { kdv, sayi, eksik };
}

function belgeliKesintiKdv(f: Finans) {
  const sonuc = new Map<string, number>();
  const hbIslemleri = new Set<string>();
  for (const x of f.hepsiburada) {
    if (!x.fatura || !x.faturaTarihi || !x.kdv || hbIslemleri.has(x.id)) continue;
    if (!['komisyon', 'kargo', 'islem', 'hizmet', 'odemeServisi', 'reklam'].includes(hbGrubu(x.tur))) continue;
    const an = Date.parse(x.faturaTarihi);
    if (!Number.isFinite(an)) continue;
    hbIslemleri.add(x.id);
    toplaKdv(sonuc, finansGunu(an), x.gelir ? -x.kdv : x.kdv);
  }
  const tyIslemleri = new Set<string>();
  const tyHareketleri = [...Object.values(f.trendyolBekleyen), ...f.trendyol.flatMap((r) => Object.values(r.parcalar ?? {}))];
  for (const p of tyHareketleri) {
    const k = p.kaynak;
    if (!k?.vergi || k.servis !== 'otherfinancials' || k.durum === 'siniflandirilmadi' || tyIslemleri.has(k.id)) continue;
    const giderBelgesi = k.faturaNo && p.tur === 'DeductionInvoices'
      && (k.altTur === 'kargo' || k.altTur === 'hizmet' || k.altTur === 'reklam');
    if (!giderBelgesi && !dogrulanmisKomisyonFaturasiMi(k)) continue;
    if (!Number.isFinite(new Date(p.tarih).getTime()) || k.borc === k.alacak) continue;
    tyIslemleri.add(k.id);
    toplaKdv(sonuc, finansGunu(p.tarih), Math.sign(k.borc - k.alacak) * Math.abs(k.vergi));
  }
  return sonuc;
}

/** Panel ve dışa aktarımın ortak çalışma hesabı. Bir ayda tek fatura bulunması tüm tahmini satışları gizlemez. */
export function kdvTablosu(f: Finans, defter: DefterSatiri[], aylar: string[]): KdvAyi[] {
  const faturaDonemleri = faturaKdvDonemleri(f.faturalar);
  const kesintiler = belgeliKesintiKdv(f);
  const faturalar = new Map<string, Finans['faturalar']>();
  for (const x of f.faturalar.filter(gercekFaturaNo)) {
    const anahtar = siparisKdvAnahtari(x);
    const kayitlar = faturalar.get(anahtar) ?? [];
    kayitlar.push(x);
    faturalar.set(anahtar, kayitlar);
  }
  const paketler = new Map<string, Set<string>>();
  for (const r of defter) {
    const anahtar = siparisKdvAnahtari(r);
    const numaralar = paketler.get(anahtar) ?? new Set<string>();
    numaralar.add(r.paketNo ?? '');
    paketler.set(anahtar, numaralar);
  }
  const faturasiVar = (r: DefterSatiri) => {
    const anahtar = siparisKdvAnahtari(r);
    const adaylar = faturalar.get(anahtar);
    return adaylar?.some((x) => x.paketNo === r.paketNo)
      || (adaylar?.length === 1 && paketler.get(anahtar)?.size === 1 && !adaylar[0]?.paketNo);
  };
  const istenen = new Set(aylar);
  const sonAy = [...istenen].sort().at(-1);
  const hesapAylari = [...new Set([
    ...istenen, ...faturaDonemleri.kdv.keys(), ...faturaDonemleri.eksik.keys(), ...kesintiler.keys(),
    ...defter.map((r) => r.gun.slice(0, 7)), ...f.giderler.map((g) => g.tarih.slice(0, 7)),
    ...f.alisFaturalari.map((x) => (x.kdvKayitTarihi ?? x.tarih).slice(0, 7)),
  ])].sort();
  let devir = f.onMuhasebe.devredenKdvBaslangic ?? 0;
  return hesapAylari.filter((ay) => sonAy && ay <= sonAy).map((ay) => {
    const ayda = (g: string) => g.slice(0, 7) === ay;
    const satirlar = defter.filter((r) => ayda(r.gun));
    const satislar = satirlar.filter((r) => r.tur === 'satis' || r.tur === 'iade');
    const belgesiz = satislar.filter((r) => !faturasiVar(r));
    const satisKdv = (satirlar: DefterSatiri[]) => satirlar.reduce((t, r) => t + r.saticiGeliri - r.kdvHaricGelir, 0);
    const hesaplananDefter = satisKdv(satislar);
    const hesaplananFatura = faturaDonemleri.kdv.get(ay) ?? 0;
    const hesaplanan = hesaplananFatura + satisKdv(belgesiz);
    const eksikFatura = new Set(belgesiz.filter((r) => r.tur === 'satis').map(siparisKdvAnahtari)).size;
    // İndirim için deftere kayıt günü yeterlidir; belge dosyasını panele yüklemek isteğe bağlıdır (kullanıcı kararı 13.12)
    const alislar = f.alisFaturalari.filter((x) => x.durum === 'onayli' && ayda(x.kdvKayitTarihi ?? x.tarih));
    const indirilecekAlis = alislar.reduce((t, x) => t + (x.kdvKayitTarihi ? x.kdv : 0), 0);
    const bekleyenAlisKdv = alislar.reduce((t, x) => t + (x.kdvKayitTarihi ? 0 : x.kdv), 0);
    const indirilecekKesinti = kesintiler.get(ay) ?? 0;
    let defterKesintiKdv = 0;
    for (const r of satirlar) {
      if (r.kesintiKdvHaric === undefined) continue;
      defterKesintiKdv += r.komisyon + r.kargo + r.hizmet - (r.kesintiKdvHaric - (r.paketlemeKdvHaric ?? 0));
    }
    const giderler = f.giderler.filter((g) => g.kategori !== 'reklam-bakiye' && ayda(g.tarih));
    const indirilecekGider = giderler.reduce((t, g) => t + (giderBelgeli(g) ? g.kdv ?? 0 : 0), 0);
    const bekleyenGiderKdv = giderler.reduce((t, g) => t + (giderBelgeli(g) ? 0 : g.kdv ?? 0), 0);
    const stopaj = satirlar.reduce((t, r) => t + r.stopaj, 0);
    const net = hesaplanan - indirilecekAlis - indirilecekKesinti - indirilecekGider - devir;
    const sonuc = { ay, hesaplanan, hesaplananDefter, hesaplananFatura, faturaSayisi: faturaDonemleri.sayi.get(ay) ?? 0,
      eksikFatura, eksikDuzeltme: faturaDonemleri.eksik.get(ay) ?? 0, indirilecekAlis, bekleyenAlisKdv,
      indirilecekKesinti, tahminiKesintiKdv: defterKesintiKdv, indirilecekGider, bekleyenGiderKdv, stopaj,
      devreden: devir, odenecek: Math.max(0, net), sonrakineDevir: Math.max(0, -net) };
    devir = sonuc.sonrakineDevir;
    return sonuc;
  }).filter((x) => istenen.has(x.ay));
}

/** Giderin KDV'si: fiş/fatura dosyası yüklenmiş ya da "faturası bende" denmiş olmalı */
const giderBelgeli = (g: Finans['giderler'][number]) => Boolean(g.ek || g.belgeElde);

/**
 * "Bekleyen alış ve gider belgeleri tamamlanırsa" hesabı. Aynı tabloyu, defter kayıt günü girilmemiş alışları fatura
 * tarihinde indirilmiş sayarak çalıştırır. Yalnız bilgi içindir: kayıtlara yazılmaz, resmî tutarın yerine geçmez.
 * Bekleyen belge yoksa `undefined` döner.
 */
export function kdvBelgelerTamamsa(f: Finans, defter: DefterSatiri[], aylar: string[], ay: string): KdvAyi | undefined {
  const bekleyenAlis = f.alisFaturalari.some((x) => x.durum === 'onayli' && x.kdv > 0 && !x.kdvKayitTarihi);
  const bekleyenGider = f.giderler.some((g) => g.kategori !== 'reklam-bakiye' && !giderBelgeli(g) && (g.kdv ?? 0) > 0);
  if (!bekleyenAlis && !bekleyenGider) return undefined;
  return kdvTablosu({
    ...f,
    alisFaturalari: f.alisFaturalari.map((x) => ({ ...x, kdvKayitTarihi: x.kdvKayitTarihi ?? x.tarih })),
    giderler: f.giderler.map((g) => ({ ...g, belgeElde: true })),
  } as Finans, defter, aylar).find((x) => x.ay === ay);
}

/* ─────────────────────────── Yapılacak işler ─────────────────────────── */

export type Gorev = { kod: string; seviye: 'kirmizi' | 'turuncu' | 'bilgi'; metin: string; href: string; /** Sayılabilir işte kayıt sayısı (İş Merkezi rozeti) */ sayi?: number; /** Son gün (YYYY-AA-GG; vade) */ sonTarih?: string };

/** Son Trendyol finans (ekstre) aktarımının zamanı; hiç ekstre yoksa undefined (görevde "veri eski" uyarısı için) */
export const sonTrendyolEkstresi = (f: Finans) =>
  f.trendyol.length ? f.olaylar.filter((x) => x.islem.startsWith('trendyol-ice-aktar')).at(-1)?.tarih ?? '2000-01-01' : undefined;

/**
 * Panelin sabah gösterdiği finans yapılacakları. Çözülünce kendiliğinden kaybolur (kayıtlı görev yok, her açılışta hesaplanır).
 * Tek görev kaynağı (denetim T-A1): Finans Özeti "Bugün yapılacaklar" ve İş Merkezi aynı listeyi gösterir.
 * `kesilecekFatura`: Fatura Merkezi'nin saydığı faturası kesilecek satış sayısı (`faturaAdaylari(...).filter(!fatura)`);
 * fatura sayımı yalnız oradan yapılır, burada ikinci bir yöntemle sayılmaz.
 */
export function gorevler(f: Finans, defter: DefterSatiri[], m: Pick<Magaza, 'urunler'>, bugun = finansGunu(), sonEkstre?: string, kesilecekFatura = 0, komisyonsuz?: string[]): Gorev[] {
  const g: Gorev[] = [];
  const satistaMaliyetsiz = m.urunler.filter((u) => u.durum === 'yayinda' && f.hbUrunler[u.id]?.maliyet === undefined);
  if (satistaMaliyetsiz.length) g.push({ kod: 'maliyet', seviye: 'kirmizi', metin: `${satistaMaliyetsiz.length} yayındaki ürünün alış maliyeti girilmemiş`, href: '/yonetim/fiyatlar', sayi: satistaMaliyetsiz.length });
  const eksik = defter.filter((r) => r.durum === 'eksik' && r.tur === 'satis');
  // Maliyeti olan ama satış anında kayıtlı olmayan ürünler: gerekçeli geçerlilik kaydıyla tamamlanır (QA-01 P0-01)
  const maliyetGecmisiEksik = eksik.filter((r) => r.maliyetKaynagi === 'eksik' && r.urunId && f.hbUrunler[r.urunId]?.maliyet !== undefined);
  if (maliyetGecmisiEksik.length) g.push({ kod: 'maliyet-gecmisi', seviye: 'turuncu', metin: `${maliyetGecmisiEksik.length} satışta satış anı maliyeti kayıtlı değil; maliyetin geçerli olduğu günü kaydedin`, href: '/yonetim/finans/maliyet-gecmisi', sayi: maliyetGecmisiEksik.length });
  const digerEksik = eksik.length - maliyetGecmisiEksik.length;
  if (digerEksik > 0) g.push({ kod: 'eksik-satis', seviye: 'turuncu', metin: `${digerEksik} satışta maliyet/komisyon eksik; kârı hesaplanamadı`, href: '/yonetim/finans/karlilik?gorunum=defter', sayi: digerEksik });
  const zarar = urunKarliligi(defter.filter((r) => r.gun >= finansGunu(Date.now() - 30 * GUN_MS))).filter((u) => u.netKar < 0 && u.eksikSatir === 0);
  if (zarar.length) g.push({ kod: 'zarar', seviye: 'kirmizi', metin: `Son 30 günde zararına satılan ürün: ${zarar.slice(0, 3).map((u) => u.urunAdi).join(', ')}${zarar.length > 3 ? '…' : ''}`, href: '/yonetim/finans/karlilik?baslangic=' + finansGunu(Date.now() - 29 * GUN_MS) + '&bitis=' + bugun, sayi: zarar.length });
  const hedef = (f.onMuhasebe.hedefMarjBp ?? 1000) / 10_000;
  const dusuk = urunKarliligi(defter.filter((r) => r.gun >= finansGunu(Date.now() - 30 * GUN_MS))).filter((u) => u.netKar >= 0 && u.marj !== undefined && u.marj < hedef);
  if (dusuk.length) g.push({ kod: 'hedef', seviye: 'turuncu', metin: `${dusuk.length} ürün hedef kâr marjının (%${(hedef * 100).toLocaleString('tr-TR')}) altında satıldı`, href: '/yonetim/finans/karlilik', sayi: dusuk.length });
  if (kesilecekFatura > 0) g.push({ kod: 'fatura', seviye: 'turuncu', metin: `Faturası kesilecek ${kesilecekFatura} satış`, href: '/yonetim/finans/faturalar', sayi: kesilecekFatura });
  // Kargo ve paketleme (03.12.2026 maliyet denetimi): eksik gider 0 TL sayılıp kesin kâr gösterilmez
  const paketlemesiz = m.urunler.filter((u) => u.durum === 'yayinda' && f.hbUrunler[u.id]?.paketleme === undefined);
  if (paketlemesiz.length) g.push({ kod: 'paketleme', seviye: 'turuncu', metin: `${paketlemesiz.length} yayındaki ürünün paketleme maliyeti girilmemiş (kâr kesin sayılmıyor)`, href: '/yonetim/finans/paketleme', sayi: paketlemesiz.length });
  const desisiz = m.urunler.filter((u) => u.durum === 'yayinda' && f.hbUrunler[u.id]?.desi === undefined);
  if (komisyonsuz?.length) g.push({ kod: 'komisyon', seviye: 'turuncu', metin: `${komisyonsuz.length} pazaryeri ilanında komisyon oranı kayıtlı değil (kâr hesaplanamaz)`, href: '/yonetim/fiyatlar', sayi: komisyonsuz.length });
  if (desisiz.length) g.push({ kod: 'desi', seviye: 'turuncu', metin: `${desisiz.length} yayındaki ürünün desisi girilmemiş (kargo tahmin edilemiyor)`, href: '/yonetim/urunler/' + encodeURIComponent(desisiz[0]!.id) + '?bolum=fiyat#bolum-kargo', sayi: desisiz.length });
  const kargoHatali = Object.entries(f.tyKargoFaturalari ?? {}).filter(([, x]) => x.hata);
  if (kargoHatali.length) g.push({ kod: 'kargo-faturasi', seviye: 'bilgi', metin: `${kargoHatali.length} Trendyol kargo faturasının gönderi detayı alınamadı; siparişlerde tahmini kargo kullanılıyor`, href: '/yonetim/finans/hakedis?kanal=trendyol', sayi: kargoHatali.length });
  const kdvBelirsiz = Object.values(f.tyKargoFaturalari ?? {}).filter((x) => !x.hata && x.kalemler.length && x.kdvDahil === undefined);
  if (kdvBelirsiz.length) g.push({ kod: 'kargo-kdv', seviye: 'bilgi', metin: `${kdvBelirsiz.length} Trendyol kargo faturasında kalem toplamı fatura tutarıyla tutmadı (KDV dahil kabul edildi); faturayla karşılaştırın`, href: '/yonetim/finans/hakedis?kanal=trendyol', sayi: kdvBelirsiz.length });
  const taslak = f.alisFaturalari.filter((x) => x.durum === 'taslak');
  if (taslak.length) g.push({ kod: 'alis-taslak', seviye: 'turuncu', metin: `${taslak.length} alış faturası onay bekliyor (stok maliyetine işlenmedi)`, href: '/yonetim/finans/alis', sayi: taslak.length });
  const yedi = finansGunu(Date.now() + 7 * GUN_MS);
  for (const c of cariHesaplar(f, bugun)) {
    if (c.vadesiGecen > 0) g.push({ kod: 'vade-gecti:' + c.tedarikciId, seviye: 'kirmizi', metin: `${c.ad}: vadesi geçmiş borç`, href: '/yonetim/finans/alis?sekme=cari', sonTarih: c.ilkGecikme });
    else if (c.yaklasan && c.yaklasan.tarih <= yedi) g.push({ kod: 'vade:' + c.tedarikciId, seviye: 'turuncu', metin: `${c.ad}: ${c.yaklasan.tarih.split('-').reverse().join('.')} vadeli ödeme`, href: '/yonetim/finans/alis?sekme=cari', sonTarih: c.yaklasan.tarih });
  }
  const belirsizIade = f.kartIadeleri.filter((x) => x.durum === 'bekliyor' || x.durum === 'belirsiz');
  if (belirsizIade.length) g.push({ kod: 'kart-iade', seviye: 'kirmizi', metin: `${belirsizIade.length} karta para iadesinin sonucu belirsiz; PayTR’den sorgulayın`, href: '/yonetim/siparisler/' + encodeURIComponent(belirsizIade[0]!.siparisNo) + '#kart-iadesi', sayi: belirsizIade.length });
  if (f.onMuhasebe.posOranBp === undefined && defter.some((r) => r.kanal === 'web' && r.durum === 'eksik')) g.push({ kod: 'pos', seviye: 'bilgi', metin: 'Kartlı web satışlarında PayTR komisyon oranını doğrulayın; eksik kesintiyle kâr gösterilmez', href: '/yonetim/fiyatlar/kurallar#kesintiler' });
  const dun = finansGunu(Date.now() - GUN_MS);
  // Gün kapatma isteğe bağlıdır (STAB-01 §8): hiç gün kapatmamış işletmeye her sabah hatırlatma gösterilmez (canlıda 14 günde 0 kullanım).
  // Özellik Günlük çetele ekranında aynen durur; bir kez kullanılınca hatırlatma kendiliğinden açılır.
  if (f.kapaliGunler.length > 0 && !f.kapaliGunler.some((k) => k.gun === dun) && defter.some((r) => r.gun === dun)) g.push({ kod: 'gun', seviye: 'bilgi', metin: 'Dünün günü kapatılmadı', href: '/yonetim/finans/cetele?gun=' + dun });
  if (sonEkstre && Date.parse(sonEkstre) < Date.now() - 3 * GUN_MS) g.push({ kod: 'ekstre', seviye: 'turuncu', metin: 'Trendyol finans verisi 3 günden eski; hakedişler güncel olmayabilir', href: '/yonetim/finans/hakedis?kanal=trendyol' });
  return g;
}
