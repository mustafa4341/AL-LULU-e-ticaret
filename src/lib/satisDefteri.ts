/**
 * SATIŞ DEFTERİ — üç kanalın (Web, Trendyol, Hepsiburada) bugüne kadarki bütün satışları tek çetelede.
 *
 * Tek hesap kaynağı: sipariş başına kâr `siparisMerkezi` içindeki webKazancHesapla / pazaryeriKazancHesapla ile
 * (sipariş ekranında görünenle aynı formül) hesaplanır; burada yalnız ürün satırlarına paylaştırılır.
 *
 *  • Satış fiyatı siparişin kendi kaydından gelir (ürünün bugünkü fiyatı değil) — fiyat değişse geçmiş satış değişmez.
 *  • Alış maliyeti satış anındaki maliyettir (finans.maliyetGecmisi) — maliyet değişse geçmiş kâr değişmez.
 *  • Net kâr KDV hariçtir: KDV hariç satış geliri − satılan ürün maliyeti − komisyon/kargo/hizmet (KDV hariç).
 *  • %1 stopaj kârdan DÜŞÜLMEZ (vergiden mahsup edilir); yalnız hakedişi azaltır, ayrı sütunda gösterilir.
 *  • Maliyeti veya kesintisi bilinmeyen satırda kâr uydurulmaz: durum "eksik", kâr boş kalır.
 *  • Tutarlar kuruş (tam sayı). Sipariş toplamları satırlara kalan-kuruş yöntemiyle dağıtılır; satırların toplamı siparişe eşittir.
 */
import { finansGunu, maliyetBul, type Finans, type MaliyetSonucu } from './finans';
import { kdvBulucu } from './faturaMerkezi';
import { KANALLAR, SATIS_DURUMLARI, satisMi, type Kanal, type PazaryeriSiparisi } from './pazaryeri';
import type { EnvanterAyarlari } from './pazaryeri';
import { pazaryeriApiDurumu } from './pazaryeriApi';
import type { Magaza, Siparis } from './sema';
import { iadeEdildi } from './siparisAkisi';
import { pazaryeriKazancHesapla, webKazancHesapla, type SiparisKazancOzeti } from './siparisMerkezi';

export type DefterKanali = 'web' | Kanal;
export const DEFTER_KANAL_ADLARI: Record<DefterKanali, string> = { web: 'Web sitesi', ...KANALLAR };
export type DefterDurumu = 'kesin' | 'tahmini' | 'eksik';
export const DEFTER_DURUM_ADLARI: Record<DefterDurumu, string> = {
  kesin: 'Kesinleşti (ekstre)', tahmini: 'Tahmini', eksik: 'Eksik bilgi',
};

export type DefterSatiri = {
  /** Sipariş + satır sırası; aynı satır iki kez sayılmaz */
  anahtar: string;
  tur: 'satis' | 'iade-kaybi';
  kanal: DefterKanali;
  siparisNo: string;
  /** Satışın Türkiye günü (web: ödeme günü, pazaryeri: sipariş günü) */
  gun: string;
  zamanMs: number;
  urunId?: string;
  urunAdi: string;
  adet: number;
  /** Müşterinin bu satır için ödediği (KDV dahil, kuruş; web'de kargo payı dahil) */
  musteriOdedigi: number;
  /** Satıcıya ait satış bedeli (müşterinin ödediği + pazaryerinin karşıladığı indirim) */
  saticiGeliri: number;
  kanalIndirimi: number;
  kdvOrani: number;
  kdvHaricGelir: number;
  birimMaliyet?: number;
  maliyet?: number;
  maliyetKaynagi: MaliyetSonucu['kaynak'] | 'iade';
  /** KDV dahil kesintiler (pazaryerinin kestiği / web'de tahmini kargo) */
  komisyon: number;
  kargo: number;
  hizmet: number;
  kesintiKdvHaric?: number;
  stopaj: number;
  hakedis?: number;
  netKar?: number;
  marj?: number;
  durum: DefterDurumu;
  not?: string;
};

export type UrunKarlilik = {
  anahtar: string; urunId?: string; urunAdi: string;
  adet: number; siparis: number; musteriOdedigi: number; saticiGeliri: number; kdvHaricGelir: number;
  maliyet: number; kesintiKdvHaric: number; komisyon: number; kargo: number; hizmet: number; stopaj: number;
  /** Yalnız kârı hesaplanabilen satırların toplamı */
  netKar: number;
  /** Kârı hesaplanabilen satırların KDV hariç geliri (marj paydası) */
  karliGelir: number;
  eksikSatir: number; tahminiSatir: number;
  kanallar: Partial<Record<DefterKanali, number>>;
  marj?: number; ortalamaFiyat: number; adetBasiKar?: number;
};

export type DefterToplami = Omit<UrunKarlilik, 'anahtar' | 'urunId' | 'urunAdi' | 'kanallar' | 'ortalamaFiyat' | 'adetBasiKar'> & {
  satir: number; kesinKar: number; tahminiKar: number;
  // Adım adım döküm (denetim F-04): kdvHaricGelir − eksikGelir − karliMaliyet − karliKesinti = netKar.
  // `maliyet` / `kesintiKdvHaric` sütun toplamıdır (eksik satırlar dahil); kâr dökümünde aşağıdaki üçü kullanılır.
  /** Maliyeti/komisyonu eksik satırların KDV hariç geliri (kâra katılmaz) */
  eksikGelir: number;
  /** Yalnız kârı hesaplanan satırların maliyeti ve kesintisi */
  karliMaliyet: number;
  karliKesinti: number;
};

export type DefterGirdisi = {
  webSiparisleri: Siparis[];
  pazaryeriSiparisleri: PazaryeriSiparisi[];
  magaza: Magaza;
  finans: Finans;
  envanter?: EnvanterAyarlari;
  bas?: string;
  son?: string;
  kanal?: DefterKanali;
  kanalDurumuBul?: (k: Kanal) => string;
};

/** Toplamı ağırlıklara göre kuruş kaybetmeden dağıtır (en büyük kalan yöntemi); işaretli tutarı da destekler. */
export function paylastir(toplam: number, agirliklar: number[]): number[] {
  if (!agirliklar.length) return [];
  const t = agirliklar.reduce((a, b) => a + Math.max(0, b), 0);
  const w = t > 0 ? agirliklar.map((x) => Math.max(0, x) / t) : agirliklar.map(() => 1 / agirliklar.length);
  const mutlak = Math.abs(toplam);
  const ham = w.map((x) => x * mutlak);
  const taban = ham.map(Math.floor);
  let kalan = mutlak - taban.reduce((a, b) => a + b, 0);
  const sira = ham.map((x, i) => [x - taban[i]!, i] as const).sort((a, b) => b[0] - a[0]);
  for (let j = 0; kalan > 0; j = (j + 1) % sira.length, kalan--) taban[sira[j]![1]]!++;
  return toplam < 0 ? taban.map((x) => -x) : taban;
}

const durumBelirle = (k: SiparisKazancOzeti, maliyetEksik: boolean): DefterDurumu =>
  maliyetEksik || k.kesintiKdvHaric === undefined || k.kdvHaricGelir === undefined ? 'eksik'
    : k.kaynak === 'kesinlesen-ekstre' ? 'kesin' : 'tahmini';

type HamKalem = { urunId?: string; ad: string; adet: number; musteri: number; satici: number; kanalIndirimi: number; parcalar?: { urunId: string; adet: number }[] };

function satirlaraBol(
  kanal: DefterKanali, siparisNo: string, zamanMs: number, kalemler: HamKalem[], kz: SiparisKazancOzeti,
  f: Finans, kdvBul: (id?: string) => number, ekMusteri = 0,
): DefterSatiri[] {
  const agirlik = kalemler.map((k) => k.satici);
  const gelir = paylastir(kz.kdvHaricGelir ?? 0, agirlik);
  const kesinti = kz.kesintiKdvHaric === undefined ? undefined : paylastir(kz.kesintiKdvHaric, agirlik);
  const komisyon = paylastir(kz.komisyon ?? 0, agirlik);
  const kargo = paylastir(kz.kargoKesintisi ?? 0, agirlik);
  const hizmet = paylastir(kz.hizmetKesintisi ?? 0, agirlik);
  const stopaj = paylastir(kz.stopaj ?? 0, agirlik);
  const hakedis = kz.beklenenHakedis === undefined ? undefined : paylastir(kz.beklenenHakedis, agirlik);
  const ekMusteriPay = paylastir(ekMusteri, agirlik);
  const gun = finansGunu(zamanMs);
  return kalemler.map((k, i) => {
    // Set ise içindeki ürünlerin satış anındaki maliyetleri toplanır
    let maliyet: number | undefined = 0;
    let kaynak: MaliyetSonucu['kaynak'] = 'satis-ani';
    const parcalar = k.parcalar?.length ? k.parcalar.map((p) => ({ urunId: p.urunId, adet: p.adet * k.adet })) : [{ urunId: k.urunId, adet: k.adet }];
    for (const p of parcalar) {
      const m = maliyetBul(f, p.urunId, zamanMs);
      if (m.maliyet === undefined) { maliyet = undefined; kaynak = 'eksik'; break; }
      maliyet += m.maliyet * p.adet;
      if (m.kaynak === 'guncel') kaynak = 'guncel';
    }
    const durum = durumBelirle(kz, maliyet === undefined);
    const kesintiH = kesinti?.[i];
    const netKar = durum === 'eksik' ? undefined : gelir[i]! - (kesintiH ?? 0) - maliyet!;
    return {
      anahtar: `${kanal}:${siparisNo}:${i}`, tur: 'satis', kanal, siparisNo, gun, zamanMs,
      urunId: k.urunId, urunAdi: k.ad, adet: k.adet,
      musteriOdedigi: k.musteri + ekMusteriPay[i]!, saticiGeliri: k.satici + ekMusteriPay[i]!, kanalIndirimi: k.kanalIndirimi,
      kdvOrani: kdvBul(k.urunId ?? k.parcalar?.[0]?.urunId), kdvHaricGelir: gelir[i]!,
      birimMaliyet: maliyet === undefined ? undefined : Math.round(maliyet / k.adet), maliyet, maliyetKaynagi: kaynak,
      komisyon: komisyon[i]!, kargo: kargo[i]!, hizmet: hizmet[i]!, kesintiKdvHaric: kesintiH, stopaj: stopaj[i]!,
      hakedis: hakedis?.[i], netKar, marj: netKar !== undefined && gelir[i]! > 0 ? netKar / gelir[i]! : undefined,
      durum,
      not: [durum === 'eksik' ? (kz.eksikNeden ?? 'Eksik bilgi') : undefined, kaynak === 'guncel' ? 'Maliyet geçmişi yok; kayıtlı maliyet kullanıldı' : undefined, kz.kaynak === 'tahmini-tarife' ? 'Ekstre gelene kadar tarife ile tahmini' : undefined, kz.kaynak === 'web-hesabi' ? kz.not : undefined]
        .filter(Boolean).join(' · ') || undefined,
    } satisfies DefterSatiri;
  });
}

/** Sipariş geneli kesinleşen tutarları bir paketin payına indirir */
function olcekle(kz: SiparisKazancOzeti, oran: number): SiparisKazancOzeti {
  const o = (x?: number) => (x === undefined ? undefined : Math.round(x * oran));
  return { ...kz, kdvHaricGelir: o(kz.kdvHaricGelir), kesintiKdvHaric: o(kz.kesintiKdvHaric), komisyon: o(kz.komisyon), kargoKesintisi: o(kz.kargoKesintisi),
    hizmetKesintisi: o(kz.hizmetKesintisi), stopaj: o(kz.stopaj), beklenenHakedis: o(kz.beklenenHakedis), kesinlesenHakedis: o(kz.kesinlesenHakedis) };
}

/** Bütün kanalların satış satırları (seçilen tarih aralığı ve kanal; satış gününe göre). En yeni üstte. */
export function satisDefteri(g: DefterGirdisi): DefterSatiri[] {
  const { finans: f, envanter, magaza } = g;
  const kdvBul = kdvBulucu(f, envanter);
  const durumBul = g.kanalDurumuBul ?? pazaryeriApiDurumu;
  const kargoFirmasi = f.hbAyar.kargoFirmasi || 'aras';
  const aralikta = (gun: string) => (!g.bas || gun >= g.bas) && (!g.son || gun <= g.son);
  const satirlar: DefterSatiri[] = [];
  // Aynı sipariş listede birden çok kez gelse de (tekrar eşitleme, çift kayıt) bir kez yazılır
  const gorulen = new Set<string>();
  const ilkKez = (anahtar: string) => !gorulen.has(anahtar) && Boolean(gorulen.add(anahtar));

  if (!g.kanal || g.kanal === 'web') {
    for (const s of g.webSiparisleri) {
      if (s.paytr?.test || s.durum === 'iptal' || iadeEdildi(s) || !ilkKez('web:' + s.no)) continue;
      const odeme = s.gecmis.find((x) => x.durum === 'odendi');
      const odendi = s.paytr ? s.paytr.sonuc === 'odendi' : Boolean(odeme || s.durum !== 'odeme-bekliyor');
      if (!odendi) continue;
      const zaman = Date.parse(odeme?.tarih ?? s.tarih);
      if (Number.isNaN(zaman) || !aralikta(finansGunu(zaman))) continue;
      const kz = webKazancHesapla(s, f, kdvBul, kargoFirmasi, false);
      const kalemler: HamKalem[] = s.kalemler.map((k) => ({
        urunId: k.tip === 'urun' ? k.id : undefined, ad: k.ad, adet: k.adet,
        musteri: Math.round(k.toplam * 100), satici: Math.round(k.toplam * 100), kanalIndirimi: 0,
        parcalar: k.tip === 'set' ? k.parcalar : undefined,
      }));
      // Müşteriden alınan kargo ücreti satırlara satış payına göre eklenir (gelir tarafı zaten kz.kdvHaricGelir içinde)
      satirlar.push(...satirlaraBol('web', s.no, zaman, kalemler, kz, f, kdvBul, Math.round(s.kargo * 100)));
    }
  }

  // Bir sipariş birden çok pakete bölündüyse ekstre (sipariş geneli) paketlere satış payıyla bölünür; iki kez yazılmaz
  const paketToplami = new Map<string, number>();
  const paketler = new Set<string>();
  for (const s of g.pazaryeriSiparisleri) {
    const a = `${s.kanal}:${s.siparisNo}:${s.paketNo ?? s.id}`;
    if (!satisMi(s) || paketler.has(a)) continue;
    paketler.add(a);
    const tutar = s.kalemler.filter((k) => SATIS_DURUMLARI.has(k.durum)).reduce((t, k) => t + k.tutar + (k.kanalIndirimi ?? 0), 0);
    paketToplami.set(s.kanal + ':' + s.siparisNo, (paketToplami.get(s.kanal + ':' + s.siparisNo) ?? 0) + tutar);
  }

  for (const s of g.pazaryeriSiparisleri) {
    if (g.kanal && g.kanal !== s.kanal) continue;
    if (s.stokDisi || durumBul(s.kanal) === 'test' || !ilkKez(`${s.kanal}:${s.siparisNo}:${s.paketNo ?? s.id}`)) continue;
    const zaman = Date.parse(s.tarih);
    if (Number.isNaN(zaman) || !aralikta(finansGunu(zaman))) continue;
    if (satisMi(s)) {
      let kz = pazaryeriKazancHesapla(s, magaza, f, envanter, kdvBul, false);
      const buPaket = s.kalemler.filter((k) => SATIS_DURUMLARI.has(k.durum)).reduce((t, k) => t + k.tutar + (k.kanalIndirimi ?? 0), 0);
      const tumPaketler = paketToplami.get(s.kanal + ':' + s.siparisNo) ?? buPaket;
      if (kz.kaynak === 'kesinlesen-ekstre' && tumPaketler > buPaket && tumPaketler > 0) kz = olcekle(kz, buPaket / tumPaketler);
      const kalemler: HamKalem[] = s.kalemler.filter((k) => SATIS_DURUMLARI.has(k.durum)).map((k) => {
        const u = k.urunId ? magaza.urunler.find((x) => x.id === k.urunId) : undefined;
        return {
          urunId: k.urunId, ad: u ? `${u.marka} ${u.kisaAd}` : k.ad, adet: k.adet,
          musteri: k.tutar, satici: k.tutar + (k.kanalIndirimi ?? 0), kanalIndirimi: k.kanalIndirimi ?? 0,
        };
      });
      if (kalemler.length) satirlar.push(...satirlaraBol(s.kanal, s.siparisNo, zaman, kalemler, kz, f, kdvBul));
      continue;
    }
    // İade/iptal edilen Trendyol siparişi: ekstrede kalan kesintiler (iade kargosu, geri verilmeyen komisyon) gerçek kayıptır
    if (s.kanal === 'trendyol') {
      const e = f.trendyol.find((x) => x.id === 'TY-' + s.siparisNo);
      // Yalnız iadesi ekstreye işlenmiş kayıt: iade düşülmemişse ürün maliyeti olmadan sahte gelir yazılırdı
      if (!e || e.iade <= 0) continue;
      const kdv = kdvBul(s.kalemler[0]?.urunId);
      const gelir = Math.round(((e.brut - e.indirim - e.iade) * 100) / (100 + kdv));
      const kesintiDahil = e.komisyon + e.kargo + e.hizmet + e.diger;
      const kesinti = Math.round(kesintiDahil / 1.2);
      if (gelir === 0 && kesinti === 0) continue;
      const netKar = gelir - kesinti;
      satirlar.push({
        anahtar: `trendyol:${s.siparisNo}:iade`, tur: 'iade-kaybi', kanal: 'trendyol', siparisNo: s.siparisNo, gun: finansGunu(zaman), zamanMs: zaman,
        urunId: s.kalemler[0]?.urunId, urunAdi: s.kalemler.map((k) => k.ad).join(', '), adet: 0,
        musteriOdedigi: 0, saticiGeliri: e.brut - e.indirim - e.iade, kanalIndirimi: 0, kdvOrani: kdv, kdvHaricGelir: gelir,
        maliyet: 0, maliyetKaynagi: 'iade', komisyon: e.komisyon, kargo: e.kargo, hizmet: e.hizmet + e.diger, kesintiKdvHaric: kesinti,
        stopaj: e.stopaj ?? 0, hakedis: e.brut - e.indirim - e.iade - kesintiDahil - (e.stopaj ?? 0), netKar, durum: 'kesin',
        not: 'İade/iptal: ürün stoğa döndü sayıldı; geri alınmayan kargo ve kesintiler zarar olarak yazıldı',
      });
    }
  }
  return satirlar.sort((a, b) => b.zamanMs - a.zamanMs);
}

const bosUrun = (anahtar: string, urunId: string | undefined, urunAdi: string): UrunKarlilik => ({
  anahtar, urunId, urunAdi, adet: 0, siparis: 0, musteriOdedigi: 0, saticiGeliri: 0, kdvHaricGelir: 0, maliyet: 0, kesintiKdvHaric: 0,
  komisyon: 0, kargo: 0, hizmet: 0, stopaj: 0, netKar: 0, karliGelir: 0, eksikSatir: 0, tahminiSatir: 0, kanallar: {}, ortalamaFiyat: 0,
});

/** Ürün bazlı kârlılık: satış adedi, ortalama satış fiyatı, net kâr, marj, adet başı kâr. En çok kazandıran üstte. */
export function urunKarliligi(satirlar: DefterSatiri[]): UrunKarlilik[] {
  const tablo = new Map<string, UrunKarlilik & { _siparis: Set<string> }>();
  for (const r of satirlar) {
    const anahtar = r.urunId ?? 'ad:' + r.urunAdi;
    const u = tablo.get(anahtar) ?? { ...bosUrun(anahtar, r.urunId, r.urunAdi), _siparis: new Set<string>() };
    if (r.tur === 'satis') u._siparis.add(r.kanal + r.siparisNo);
    u.adet += r.adet; u.musteriOdedigi += r.musteriOdedigi; u.saticiGeliri += r.saticiGeliri; u.kdvHaricGelir += r.kdvHaricGelir;
    u.maliyet += r.maliyet ?? 0; u.kesintiKdvHaric += r.kesintiKdvHaric ?? 0;
    u.komisyon += r.komisyon; u.kargo += r.kargo; u.hizmet += r.hizmet; u.stopaj += r.stopaj;
    if (r.netKar !== undefined) { u.netKar += r.netKar; u.karliGelir += r.kdvHaricGelir; }
    if (r.durum === 'eksik') u.eksikSatir++;
    if (r.durum === 'tahmini') u.tahminiSatir++;
    u.kanallar[r.kanal] = (u.kanallar[r.kanal] ?? 0) + r.adet;
    tablo.set(anahtar, u);
  }
  return [...tablo.values()].map(({ _siparis, ...u }) => ({
    ...u, siparis: _siparis.size,
    ortalamaFiyat: u.adet ? Math.round(u.musteriOdedigi / u.adet) : 0,
    marj: u.karliGelir > 0 ? u.netKar / u.karliGelir : undefined,
    adetBasiKar: u.adet && u.eksikSatir === 0 ? Math.round(u.netKar / u.adet) : undefined,
  })).sort((a, b) => b.netKar - a.netKar || b.adet - a.adet);
}

export function defterToplami(satirlar: DefterSatiri[]): DefterToplami {
  const t: DefterToplami = {
    satir: satirlar.length, adet: 0, siparis: new Set(satirlar.filter((r) => r.tur === 'satis').map((r) => r.kanal + r.siparisNo)).size,
    musteriOdedigi: 0, saticiGeliri: 0, kdvHaricGelir: 0, maliyet: 0, kesintiKdvHaric: 0, komisyon: 0, kargo: 0, hizmet: 0, stopaj: 0,
    netKar: 0, karliGelir: 0, eksikSatir: 0, tahminiSatir: 0, kesinKar: 0, tahminiKar: 0,
    eksikGelir: 0, karliMaliyet: 0, karliKesinti: 0,
  };
  for (const r of satirlar) {
    t.adet += r.adet; t.musteriOdedigi += r.musteriOdedigi; t.saticiGeliri += r.saticiGeliri; t.kdvHaricGelir += r.kdvHaricGelir;
    t.maliyet += r.maliyet ?? 0; t.kesintiKdvHaric += r.kesintiKdvHaric ?? 0;
    t.komisyon += r.komisyon; t.kargo += r.kargo; t.hizmet += r.hizmet; t.stopaj += r.stopaj;
    if (r.netKar !== undefined) {
      t.netKar += r.netKar; t.karliGelir += r.kdvHaricGelir;
      t.karliMaliyet += r.maliyet ?? 0; t.karliKesinti += r.kesintiKdvHaric ?? 0;
      if (r.durum === 'kesin') t.kesinKar += r.netKar; else t.tahminiKar += r.netKar;
    } else {
      t.eksikGelir += r.kdvHaricGelir;
    }
    if (r.durum === 'eksik') t.eksikSatir++;
    if (r.durum === 'tahmini') t.tahminiSatir++;
  }
  return { ...t, marj: t.karliGelir > 0 ? t.netKar / t.karliGelir : undefined } as DefterToplami;
}

/** Ürün satış kârından düşülen dönem giderleri. Ürün alımı (stok), komisyon/hizmet (ekstreden satırlarda),
 *  web kargo faturası (satırlarda tahmini kargo olarak) zaten satış defterinde olduğundan burada ikinci kez düşülmez.
 *  Reklam bakiyesi yüklemesi ön ödemedir: yalnız "Reklam (harcanan)" kâr düşürür. */
export const FAALIYET_GIDERLERI = ['reklam', 'paket', 'iade', 'diger'] as const;
export function faaliyetOzeti(satirlar: DefterSatiri[], giderler: Finans['giderler'], bas: string, son: string) {
  const toplam = defterToplami(satirlar);
  const donemGider = giderler.filter((x) => x.tarih >= bas && x.tarih <= son);
  // Gider belgesinde indirilebilir KDV girildiyse KDV hariç tutar; KDV girilmediyse tutarın tamamı (KDV kendiliğinden ayrıştırılmaz)
  const faaliyetGideri = donemGider.filter((x) => (FAALIYET_GIDERLERI as readonly string[]).includes(x.kategori)).reduce((t, x) => t + x.tutar - (x.kdv ?? 0), 0);
  const haricGider = donemGider.filter((x) => !(FAALIYET_GIDERLERI as readonly string[]).includes(x.kategori)).reduce((t, x) => t + x.tutar, 0);
  return { ...toplam, faaliyetGideri, haricGider, faaliyetKari: toplam.netKar - faaliyetGideri };
}
