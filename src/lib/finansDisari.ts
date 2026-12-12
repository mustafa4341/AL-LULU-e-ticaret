import { aralikta, belgeGecerli, finansGunu, hakEdis, hbIsaretli, hbKayitGunu, raporla, type Finans, type Gider } from './finans';
import { KANALLAR, PY_DURUM_ADLARI, satisMi, satisTutari, testKaydiMi, type PazaryeriSiparisi } from './pazaryeri';
import { HB_GRUPLAR, hbFinansGunu, hbGrubu, odendi } from './hepsiburadaFinans';
import { BELGE_DURUMLARI, BELGE_TURLERI, GIDER_KATEGORILERI } from './finans';
import { SIPARIS_DURUM_ADLARI } from './sema';
import { csvOlustur, zipOlustur } from './finansArsiv';
import { htmlKacis } from './finansPdf';
import type { Siparis } from './sema';
import { iadeEdildi } from './siparisAkisi';
import { odemeEtiketi } from './yonetimRapor';
import { TRENDYOL_BASLIK } from './trendyolDosya';
import { DEFTER_DURUM_ADLARI, DEFTER_KANAL_ADLARI, FAALIYET_GIDERLERI, defterToplami, faaliyetOzeti, karGosterilebilir, paylastir, urunKarliligi, type DefterKanali, type DefterSatiri } from './satisDefteri';
import { CETELE_TUR_ADLARI, cariHesaplar, ceteleHareketleri, kdvTablosu, tyBilinenDefterden, tyBilinenSiparisler, tySiparisDisiKesinti } from './onMuhasebe';
import { TAHSILAT_KANALLARI } from './finans';
import type { Magaza } from './sema';

type Satirlar = (string | number)[][];
const tl = (kurus: number) => kurus / 100;
const yuzde = (x?: number) => x === undefined ? '' : Math.round(x * 1000) / 10;
const saat = new Intl.DateTimeFormat('tr-TR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Istanbul' });
const AY = new Intl.DateTimeFormat('tr-TR', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/** Dönemi ay ay böler: [{ ad: 'Kasım 2026', bas: '2026-11-01', son: '2026-11-30' }] */
export function aylar(bas: string, son: string) {
  const sonuc: { ad: string; bas: string; son: string }[] = [];
  let d = new Date(bas.slice(0, 7) + '-01T00:00:00Z');
  while (d.toISOString().slice(0, 10) <= son) {
    const ayBas = d.toISOString().slice(0, 10);
    const sonraki = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
    const aySon = new Date(sonraki.getTime() - 864e5).toISOString().slice(0, 10);
    sonuc.push({ ad: AY.format(d), bas: ayBas < bas ? bas : ayBas, son: aySon > son ? son : aySon });
    d = sonraki;
  }
  return sonuc;
}

function satisDefteriSayfasiOlustur(defter: DefterSatiri[]): Satirlar {
  const sirali = defter.slice().sort((a, b) => a.zamanMs - b.zamanMs);
  const t = defterToplami(sirali);
  const baslik: (string | number)[] = [
    'Satış günü',
    'Kanal',
    'Sipariş no',
    'Tür',
    'Ürün',
    'Adet',
    'Birim satış fiyatı (TL)',
    'Ürün tutarı (TL)',
    'Kargo tahsilatı (TL)',
    'Müşterinin ödediği (TL)',
    'Satıcı indirimi (TL)',
    'Pazaryeri indirimi (TL, platform karşılar)',
    'Satıcı satış bedeli (TL)',
    'KDV %',
    'KDV hariç gelir (TL)',
    'Birim alış maliyeti (TL, satış anı)',
    'Ürün maliyeti (TL)',
    'Komisyon (TL, KDV dahil)',
    'Kargo (TL, KDV dahil)',
    'Hizmet/diğer (TL, KDV dahil)',
    'Paketleme (TL, KDV dahil; pazaryeri kesmez)',
    'Kesintiler + paketleme KDV hariç (TL)',
    'Net kâr (TL, KDV hariç)',
    'Kâr marjı (%)',
    'Satışa göre kâr (%)',
    'Stopaj (TL)',
    'Beklenen hakediş (TL)',
    'İlk tahmini kâr (TL)',
    'Ekstre kâr farkı (TL)',
    'Durum',
    'Not',
  ];
  const veri: Satirlar = sirali.map((r) => [
    r.gun,
    DEFTER_KANAL_ADLARI[r.kanal],
    r.siparisNo,
    r.tur === 'satis' ? 'Satış' : r.tur === 'iade' ? 'İade (satışın ters kaydı)' : 'İade/iptal kaybı',
    r.urunAdi,
    r.adet,
    r.adet > 0 ? tl(r.birimSatisFiyati) : '',
    tl(r.urunSatisTutari),
    tl(r.kargoTahsilati),
    tl(r.musteriOdedigi),
    tl(r.saticiIndirimi),
    tl(r.kanalIndirimi),
    tl(r.saticiGeliri),
    r.kdvOrani,
    tl(r.kdvHaricGelir),
    r.birimMaliyet === undefined ? '' : tl(r.birimMaliyet),
    r.maliyet === undefined ? '' : tl(r.maliyet),
    tl(r.komisyon),
    tl(r.kargo),
    tl(r.hizmet),
    tl(r.paketleme ?? 0),
    r.kesintiKdvHaric === undefined ? '' : tl(r.kesintiKdvHaric),
    r.netKar === undefined ? '' : tl(r.netKar),
    yuzde(r.marj),
    yuzde(r.ciroMarji),
    tl(r.stopaj),
    r.hakedis === undefined ? '' : tl(r.hakedis),
    r.ilkTahminiKar === undefined ? '' : tl(r.ilkTahminiKar),
    r.karFarki === undefined ? '' : tl(r.karFarki),
    DEFTER_DURUM_ADLARI[r.durum],
    r.not ?? '',
  ]);
  if (sirali.length > 0) {
    const hakedisToplam = sirali.reduce((acc, r) => acc + (r.hakedis ?? 0), 0);
    const tumuEksik = t.karliSatir === 0 && t.eksikSatir > 0;
    veri.push([
      'TOPLAM',
      `${t.siparis} sipariş`,
      '',
      '',
      `${sirali.length} satır`,
      t.adet,
      t.adet > 0 ? tl(Math.round(t.urunSatisTutari / t.adet)) : '',
      tl(t.urunSatisTutari),
      tl(t.musteriOdedigi - t.urunSatisTutari),
      tl(t.musteriOdedigi),
      tl(sirali.reduce((acc, r) => acc + r.saticiIndirimi, 0)),
      tl(sirali.reduce((acc, r) => acc + r.kanalIndirimi, 0)),
      tl(t.saticiGeliri),
      '',
      tl(t.kdvHaricGelir),
      '',
      tumuEksik ? '' : tl(t.maliyet),
      tl(t.komisyon),
      tl(t.kargo),
      tl(t.hizmet),
      tl(t.paketleme),
      tumuEksik && t.kesintiKdvHaric === 0 ? '' : tl(t.kesintiKdvHaric),
      tumuEksik ? '' : tl(t.netKar),
      yuzde(t.marj),
      yuzde(t.ciroMarji),
      tl(t.stopaj),
      sirali.some((r) => r.hakedis !== undefined) ? tl(hakedisToplam) : '',
      '',
      '',
      t.eksikSatir > 0 ? `${t.eksikSatir} eksik` : t.tahminiSatir > 0 ? `${t.tahminiSatir} tahmini` : 'Tam',
      t.eksikSatir > 0 ? `${t.eksikSatir} satırda maliyet/komisyon eksik olduğu için kâr toplamına katılmadı` : '',
    ]);
  }
  return [baslik, ...veri];
}

function urunKarliligiSayfasiOlustur(defter: DefterSatiri[]): Satirlar {
  const urunler = urunKarliligi(defter);
  const t = defterToplami(defter);
  const baslik: (string | number)[] = [
    'Ürün',
    'Satılan adet',
    'Sipariş',
    'Web adet',
    'Trendyol adet',
    'Hepsiburada adet',
    'Ortalama birim satış fiyatı (TL)',
    'Ürün satış toplamı (TL)',
    'Müşterinin ödediği (TL)',
    'KDV hariç gelir (TL)',
    'Ürün maliyeti (TL)',
    'Komisyon (TL, KDV dahil)',
    'Kargo + hizmet (TL, KDV dahil)',
    'Paketleme (TL, KDV dahil)',
    'Komisyon + kargo + hizmet + paketleme KDV hariç (TL)',
    'Net kâr (TL)',
    'Kâr marjı (%)',
    'Satışa göre kâr (%)',
    'Adet başı kâr (TL)',
    'Eksik bilgili satır',
    'Tahmini satır',
    'Durum / Not',
  ];
  const veri: Satirlar = urunler.map((u) => [
    u.urunAdi,
    u.adet,
    u.siparis,
    u.kanallar.web ?? 0,
    u.kanallar.trendyol ?? 0,
    u.kanallar.hepsiburada ?? 0,
    u.adet > 0 ? tl(u.ortalamaFiyat) : '',
    tl(u.urunSatisTutari),
    tl(u.musteriOdedigi),
    tl(u.kdvHaricGelir),
    // Eksik maliyetli üründe asla sahte 0 TL maliyet veya 0 TL net kâr gösterilmez (Test 11)
    u.tumSatirlarEksik ? '' : tl(u.maliyet),
    tl(u.komisyon),
    tl(u.kargo + u.hizmet),
    tl(u.paketleme),
    u.tumSatirlarEksik && u.kesintiKdvHaric === 0 ? '' : tl(u.kesintiKdvHaric),
    u.tumSatirlarEksik ? '' : tl(u.netKar),
    yuzde(u.marj),
    yuzde(u.ciroMarji),
    u.adetBasiKar === undefined ? '' : tl(u.adetBasiKar),
    u.eksikSatir,
    u.tahminiSatir,
    u.tumSatirlarEksik
      ? 'Maliyet veya komisyon eksik; sahte kâr hesaplanmadı'
      : u.eksikSatir > 0
        ? `${u.eksikSatir} satırda bilgi eksik (net kâra yalnız ${u.karliAdet} adet dahil)`
        : u.tahminiSatir > 0
          ? `${u.tahminiSatir} satır ekstre gelene kadar tahmini`
          : 'Kesinleşti',
  ]);
  if (urunler.length > 0) {
    const tumuEksik = t.karliSatir === 0 && t.eksikSatir > 0;
    const webTop = urunler.reduce((acc, u) => acc + (u.kanallar.web ?? 0), 0);
    const tyTop = urunler.reduce((acc, u) => acc + (u.kanallar.trendyol ?? 0), 0);
    const hbTop = urunler.reduce((acc, u) => acc + (u.kanallar.hepsiburada ?? 0), 0);
    veri.push([
      'TOPLAM',
      t.adet,
      t.siparis,
      webTop,
      tyTop,
      hbTop,
      t.adet > 0 ? tl(Math.round(t.urunSatisTutari / t.adet)) : '',
      tl(t.urunSatisTutari),
      tl(t.musteriOdedigi),
      tl(t.kdvHaricGelir),
      tumuEksik ? '' : tl(t.maliyet),
      tl(t.komisyon),
      tl(t.kargo + t.hizmet),
      tl(t.paketleme),
      tumuEksik && t.kesintiKdvHaric === 0 ? '' : tl(t.kesintiKdvHaric),
      tumuEksik ? '' : tl(t.netKar),
      yuzde(t.marj),
      yuzde(t.ciroMarji),
      t.karliAdet > 0 && t.eksikSatir === 0 ? tl(Math.round(t.netKar / t.karliAdet)) : '',
      t.eksikSatir,
      t.tahminiSatir,
      t.eksikSatir > 0 ? `${t.eksikSatir} eksik satır toplama katılmadı` : '',
    ]);
  }
  return [baslik, ...veri];
}

/**
 * Muhasebeci tabloları. Satışlar ÖDEME tarihine, iade/iptaller GERİ ÖDEME tarihine göre listelenir;
 * böylece "Satışlar − İadeler" panelde görünen net satışla aynı çıkar.
 */
export const muhasebeTablolari = (
  f: Finans, siparisler: Siparis[], bas: string, son: string, pazaryeri: PazaryeriSiparisi[] = [], defter: DefterSatiri[] = [],
  magaza?: Pick<Magaza, 'urunler'>,
  /** Kanal seçiliyse (QA-01 P1-03) yalnız o kanalın sayfaları üretilir; genel giderler kanala dağıtılmaz. `defter` aynı kanalla süzülmüş olmalı. */
  kanal?: DefterKanali,
) => {
  const r = raporla(f, siparisler, bas, son, pazaryeri);
  const pySatirlari = pazaryeri
    .filter((s) => !testKaydiMi(s) && !Number.isNaN(Date.parse(s.tarih)) && aralikta(finansGunu(Date.parse(s.tarih)), bas, son))
    .sort((a, b) => a.tarih.localeCompare(b.tarih))
    .map((s) => [KANALLAR[s.kanal], s.siparisNo, s.paketNo ?? '', saat.format(new Date(s.tarih)), PY_DURUM_ADLARI[s.durum],
      s.kalemler.map((k) => `${k.adet} × ${k.ad}`).join('; '), s.kalemler.reduce((t, k) => t + k.adet, 0),
      tl(s.toplam), tl(satisMi(s) ? satisTutari(s) : 0), satisMi(s) ? '' : 'Satış sayılmaz (iptal/iade/bekleyen)']);
  const belgeNo = (no: string) => f.belgeler.filter((b) => b.siparisNo === no && belgeGecerli(b)).map((b) => b.belgeNo ?? '').filter(Boolean).join(' ');
  const durum = (s: Siparis) => iadeEdildi(s) ? 'İade tamamlandı' : SIPARIS_DURUM_ADLARI[s.durum];
  const odemeTarihi = (s: Siparis) => s.gecmis.find((e) => e.durum === 'odendi')?.tarih;
  const aylik = aylar(bas, son).map((a) => {
    const x = faaliyetOzeti(defter.filter((r) => r.gun >= a.bas && r.gun <= a.son), kanal ? [] : f.giderler, a.bas, a.son, kanal ? 0 : tySiparisDisiKesinti(f, a.bas, a.son, tyBilinenSiparisler(pazaryeri)));
    const karVar = karGosterilebilir(x);
    // Döküm satırda tutsun (denetim F-04): KDV hariç gelir − eksik bilgili satışlar − maliyet − kesinti = ürün satış kârı
    return [a.ad, a.bas, a.son, x.siparis, x.adet, tl(x.musteriOdedigi), tl(x.kdvHaricGelir), tl(x.eksikGelir), tl(x.karliMaliyet), tl(x.karliKesinti), karVar ? tl(x.netKar) : '', yuzde(x.marj),
      kanal ? '' : tl(x.faaliyetGideri), kanal || !karVar ? '' : tl(x.faaliyetKari), tl(x.stopaj), x.eksikSatir, x.tahminiSatir,
      [kanal ? 'Yalnız ' + DEFTER_KANAL_ADLARI[kanal] + '; genel giderler kanala dağıtılmaz' : '',
        x.eksikSatir ? x.eksikSatir + ' satırda maliyet/komisyon eksik: kâr bu satırlar olmadan' : x.tahminiSatir ? 'Ekstresi gelmeyen satışlar tahmini' : ''].filter(Boolean).join(' · ')];
  });
  const tablolar = [
    { ad: 'Aylık özet', kod: 'aylik', satirlar: [
      ['Ay', 'Başlangıç', 'Bitiş', 'Sipariş', 'Satılan adet', 'Müşterinin ödediği (TL, KDV dahil)', 'KDV hariç satış geliri (TL)',
        'Maliyeti/komisyonu eksik satışların geliri (TL, kâra katılmadı)', 'Satılan ürün maliyeti (TL, KDV hariç, eksik satırlar hariç)',
        'Komisyon + kargo + hizmet + paketleme (TL, KDV hariç, eksik satırlar hariç)', 'Ürün satış kârı (TL)', 'Kâr marjı (%)', 'Reklam, hasar ve diğer giderler (TL)', 'Faaliyet kârı (TL)',
        'Stopaj (TL, kârdan düşülmez, vergiden mahsup)', 'Eksik bilgili satır', 'Tahmini satır', 'Not'],
      ...aylik,
    ] },
    { ad: 'Satış defteri', kod: 'satis-defteri', satirlar: satisDefteriSayfasiOlustur(defter) },
    { ad: 'Ürün kârlılığı', kod: 'urun-karliligi', satirlar: urunKarliligiSayfasiOlustur(defter) },
    { ad: 'Satışlar', kod: 'satislar', satirlar: [
      ['Sipariş no', 'Kanal', 'Sipariş tarihi', 'Ödeme tarihi', 'Satış günü', 'Müşteri', 'Fatura tipi', 'Firma / VKN', 'Ödeme yöntemi', 'Güncel durum',
        'Ürünler liste (TL)', 'Set indirimi (TL)', 'Sepet indirimi (TL)', 'Kargo (TL)', 'Tahsil edilen toplam (TL)', 'Belge no'],
      ...r.satislar.map(({ siparis: s, gun }) => [s.no, 'Web', saat.format(new Date(s.tarih)), odemeTarihi(s) ? saat.format(new Date(odemeTarihi(s)!)) : '', gun,
        s.musteri.ad + ' ' + s.musteri.soyad, s.fatura.tip === 'kurumsal' ? 'Kurumsal' : 'Bireysel',
        s.fatura.tip === 'kurumsal' ? [s.fatura.firma, s.fatura.vd, s.fatura.vno].filter(Boolean).join(' / ') : '',
        odemeEtiketi(s), durum(s), s.urunlerToplami, s.setIndirimi, s.sepetIndirimi, s.kargo, s.toplam, belgeNo(s.no)]),
    ] },
    { ad: 'İade ve iptal', kod: 'iade-iptal', satirlar: [
      ['Sipariş no', 'Kanal', 'İşlem günü', 'Durum', 'Sipariş toplamı (TL)', 'Geri ödeme (TL)', 'Not'],
      ...r.iadeler.map(({ siparis: s, gun, tutar }) => [s.no, 'Web', gun, durum(s), s.toplam, tl(tutar), tutar ? '' : 'Ödeme alınmamıştı']),
    ] },
    { ad: 'Faturalar', kod: 'faturalar', satirlar: [
      ['Fatura no', 'Fatura tarihi', 'Kanal', 'Sipariş no', 'Alıcı', 'KDV hariç (TL)', 'KDV (TL)', 'Toplam (TL)', 'Durum', 'Müşteriye iletim', 'Paket', 'Ürün', 'ETTN', 'GİB XML', 'Orijinal ZIP', 'İade veya iptal belgesi'],
      ...f.faturalar.filter((x) => aralikta(x.tarih, bas, son)).sort((a, b) => a.tarih.localeCompare(b.tarih) || a.no.localeCompare(b.no))
        .map((x) => [x.no, x.tarih, x.kanal === 'web' ? 'Web' : KANALLAR[x.kanal], x.siparisNo, x.alici, tl(x.matrah), tl(x.kdv), tl(x.toplam),
          x.iptal ? 'İptal' : 'Geçerli', ({ bekliyor: 'Bekliyor', hata: 'Hata', gonderildi: 'İletildi', elle: 'Elle iletildi', yok: '' })[x.iletim.durum], x.paketNo ?? '', x.belge?.urun ?? '', x.ettn ?? '', x.belge ? 'Arşivde' : '',
          x.belge?.zipSha256 ? 'Arşivde' : '', x.iadeIslemleri.map((i) => [i.yontem, i.belgeNo].filter(Boolean).join(' ')).join(', ')]),
    ] },
    { ad: 'Pazaryeri satışları', kod: 'pazaryeri', satirlar: [
      ['Kanal', 'Sipariş no', 'Paket no', 'Sipariş tarihi', 'Güncel durum', 'Ürünler', 'Adet', 'Paket tutarı (TL, müşterinin ödediği)', 'Satış sayılan (TL)', 'Not'],
      ...pySatirlari,
    ] },
    { ad: 'Giderler', kod: 'giderler', satirlar: [
      ['Tarih', 'Kategori', 'Açıklama', 'Tutar (TL, KDV dahil)', 'İçindeki KDV (TL)', 'KDV hariç (TL)', 'Kâra etkisi', 'Fiş/fatura eki', 'Kayıt no'],
      ...r.giderler.slice().sort((a, b) => a.tarih.localeCompare(b.tarih)).map((x: Gider) => [x.tarih, GIDER_KATEGORILERI[x.kategori], x.not, tl(x.tutar),
        x.kdv === undefined ? '' : tl(x.kdv), tl(x.tutar - (x.kdv ?? 0)), (FAALIYET_GIDERLERI as readonly string[]).includes(x.kategori) ? 'Faaliyet gideri' : 'Kârdan düşülmez (stok/ön ödeme/satış defterinde)',
        x.ek?.ad ?? 'Yok', x.id.slice(0, 8)]),
    ] },
    { ad: 'Trendyol kesintileri', kod: 'trendyol', satirlar: [
      [...TRENDYOL_BASLIK, 'Stopaj (%1, vergiden mahsup)', 'Beklenen hakediş', 'Ödeme farkı'],
      ...r.trendyol.map((x) => [x.id, x.tarih, tl(x.brut), tl(x.indirim), tl(x.iade), tl(x.komisyon), tl(x.hizmet), tl(x.kargo), tl(x.diger), x.banka === undefined ? '' : tl(x.banka), tl(x.stopaj ?? 0), tl(hakEdis(x)), x.banka === undefined ? '' : tl(x.banka - hakEdis(x))]),
    ] },
    { ad: 'Hepsiburada kayıtları', kod: 'hepsiburada', satirlar: [
      ['Kayıt no', 'Gün', 'Sipariş no', 'Paket no', 'Ürün', 'Kayıt türü', 'Grup', 'Tutar (TL, KDV dahil)', 'KDV (TL)', 'KDV hariç (TL)', 'Hakedişe etkisi (TL)', 'Durum', 'Vade', 'Ödeme tarihi', 'Fatura no'],
      ...r.hepsiburada.map((x) => [x.id, hbKayitGunu(x), x.siparisNo ?? '', x.paketNo ?? '', x.urun ?? '', x.tur, HB_GRUPLAR[hbGrubu(x.tur)], tl(x.tutar), tl(x.kdv), tl(x.net),
        tl(hbIsaretli(x)), odendi(x) ? 'Ödendi' : 'Ödenecek', hbFinansGunu(x.vade) ?? '', hbFinansGunu(x.odeme) ?? '', x.fatura ?? '']),
    ] },
    { ad: 'Belge listesi', kod: 'belgeler', satirlar: [
      ['Belge no', 'Sipariş no', 'Kanal', 'Belge tarihi', 'Tür', 'Durum', 'Belge niteliği'],
      ...r.belge.map((x) => [x.belgeNo ?? '—', x.siparisNo, 'Web', saat.format(new Date(x.olusturma)), BELGE_TURLERI[x.tur], BELGE_DURUMLARI[x.durum], 'Mağaza belgesi (resmî fatura değildir)']),
    ] },
    ...onMuhasebeTablolari(f, defter, bas, son, magaza, tyBilinenSiparisler(pazaryeri)),
  ];
  if (!kanal) return tablolar;
  // Kanal dosyası: yalnız o kanalın satış/kâr sayfaları ve kanala ait ham kayıtlar. Üç kanalın toplamı yer almaz.
  const kanalKodlari = new Set(['aylik', 'satis-defteri', 'urun-karliligi',
    ...(kanal === 'web' ? ['satislar', 'iade-iptal'] : kanal === 'trendyol' ? ['trendyol'] : ['hepsiburada'])]);
  return [
    { ad: 'Kapsam', kod: 'kapsam', satirlar: [
      ['Alan', 'Değer'],
      ['Kanal', DEFTER_KANAL_ADLARI[kanal]],
      ['Dönem', bas + ' – ' + son],
      ['Not', 'Bu dosya yalnız seçilen kanalın satışlarını içerir. Reklam ve diğer genel giderler kanallara dağıtılmadığı için faaliyet kârı bu dosyada hesaplanmaz; “Tüm kanallar” dosyasında düşülür.'],
    ] as Satirlar },
    ...tablolar.filter((t) => kanalKodlari.has(t.kod)),
  ];
};

/**
 * Ürün net kâr belgesi: her ürün tek satırda satış adedinden net kâra kadar (kupon, KDV, maliyet, komisyon, kargo, hizmet, genel gider payı).
 * Hesap satış defteri + faaliyetOzeti'dir: "Net kâr" toplamı ekrandaki faaliyet kârıyla kuruşu kuruşuna aynıdır. Bilgisi eksik satışlar
 * kâra katılmaz, geliri ayrı sütunda görünür. Genel giderler (reklam, iade, diğer) ürünlere gelir payına göre dağıtılır;
 * kanal seçiliyken dağıtılmaz (genel giderler kanala ait değildir).
 */
export function urunNetKarTablolari(
  f: Finans, defter: DefterSatiri[], bas: string, son: string, magaza: Pick<Magaza, 'urunler'>, kanal?: DefterKanali,
  vergi?: { donemVergisi?: number },
  /** Sistemdeki Trendyol sipariş numaraları (toplu kargo faturasının dağıtılamayan kısmı için); yoksa defterden */
  tyBilinen: ReadonlySet<string> = tyBilinenDefterden(defter),
): { ad: string; satirlar: Satirlar }[] {
  const ozet = faaliyetOzeti(defter, kanal ? [] : f.giderler, bas, son, kanal ? 0 : tySiparisDisiKesinti(f, bas, son, tyBilinen));
  const gruplar = new Map<string, DefterSatiri[]>();
  for (const x of defter) { const k = x.urunId ?? 'ad:' + x.urunAdi; gruplar.set(k, [...(gruplar.get(k) ?? []), x]); }
  const katalog = new Map(magaza.urunler.map((u) => [u.id, u]));
  const topla = (l: DefterSatiri[], fn: (x: DefterSatiri) => number) => l.reduce((t, x) => t + fn(x), 0);
  const urunler = [...gruplar].map(([id, l]) => ({
    id, l, t: defterToplami(l), ad: katalog.has(id) ? `${katalog.get(id)!.marka} ${katalog.get(id)!.kisaAd}` : l[0]!.urunAdi, sku: katalog.get(id)?.sku ?? '',
    kanal: (k: DefterKanali) => topla(l.filter((x) => x.kanal === k), (x) => x.adet),
  }));
  const pay = paylastir(ozet.faaliyetGideri, urunler.map((u) => u.t.kdvHaricGelir - u.t.eksikGelir));
  const sirali = urunler.map((u, i) => ({ ...u, pay: pay[i] ?? 0 })).sort((a, b) => (b.t.netKar - b.pay) - (a.t.netKar - a.pay));
  type Toplam = ReturnType<typeof defterToplami>;
  const satir = (ad: string, sku: string, k: [number, number, number], l: DefterSatiri[], t: Toplam, genelGider: number, durum: string): (string | number)[] => {
    const karVar = t.karliSatir > 0;
    const net = t.netKar - genelGider;
    const gelir = t.kdvHaricGelir - t.eksikGelir;
    return [
      ad, sku, t.adet, ...k, t.adet > 0 ? tl(Math.round(t.urunSatisTutari / t.adet)) : '',
      tl(t.musteriOdedigi), tl(topla(l, (x) => x.saticiIndirimi)), tl(topla(l, (x) => x.kanalIndirimi)), tl(t.saticiGeliri - t.kdvHaricGelir), tl(t.kdvHaricGelir), tl(t.eksikGelir),
      karVar ? tl(t.karliMaliyet) : '', karVar ? tl(t.karliKomisyon) : '', karVar ? tl(t.karliKargo) : '', karVar ? tl(t.karliHizmet) : '', karVar ? tl(t.karliPaketleme) : '',
      karVar ? tl(t.netKar) : '', tl(genelGider), karVar ? tl(net) : '', karVar && gelir > 0 ? yuzde(net / gelir) : '',
      karVar && t.karliAdet > 0 ? tl(Math.round(net / t.karliAdet)) : '', tl(t.stopaj), durum,
    ];
  };
  const baslik = [
    'Ürün', 'SKU', 'Satılan adet', 'Web adet', 'Trendyol adet', 'Hepsiburada adet', 'Ortalama satış fiyatı (TL, KDV dahil)',
    'Müşterinin ödediği (TL, KDV dahil)', 'Sizin kuponunuz / indiriminiz (TL)', 'Pazaryeri kuponu (TL, kanal karşılar)', 'Satış KDV’si (TL)', 'KDV hariç gelir (TL)', 'Bilgisi eksik gelir (TL, kâra katılmadı)',
    'Alış maliyeti (TL, KDV hariç)', 'Komisyon (TL, KDV hariç)', 'Kargo (TL, KDV hariç)', 'Hizmet ve işlem bedeli (TL, KDV hariç)', 'Paketleme (TL, KDV hariç)',
    'Ürün kârı (TL)', 'Genel gider payı (TL)', 'NET KÂR (TL)', 'Net kâr marjı (%)', 'Adet başı net kâr (TL)', 'Stopaj (TL, vergiden düşülür)', 'Durum',
  ];
  const durumu = (t: Toplam) => t.karliSatir === 0 && t.eksikSatir > 0 ? 'Maliyet/komisyon eksik; kâr hesaplanmadı'
    : t.eksikSatir > 0 ? `${t.eksikSatir} satırda bilgi eksik` : t.tahminiSatir > 0 ? `${t.tahminiSatir} satır tahmini` : 'Kesinleşti';
  const kanalAdedi = (k: DefterKanali) => topla(defter.filter((x) => x.kanal === k), (x) => x.adet);
  const giderKalemi = (k: (typeof FAALIYET_GIDERLERI)[number]) => kanal ? 0 : f.giderler.filter((g) => g.kategori === k && g.tarih >= bas && g.tarih <= son).reduce((t, g) => t + g.tutar - (g.kdv ?? 0), 0);
  const eksi = (n: number) => n === 0 ? 0 : -tl(n);
  const gunYaz = (g: string) => g.split('-').reverse().join('.');
  const satirlar: Satirlar = [
    baslik,
    ...sirali.map((u) => satir(u.ad, u.sku, [u.kanal('web'), u.kanal('trendyol'), u.kanal('hepsiburada')], u.l, u.t, u.pay, durumu(u.t))),
    satir('TOPLAM', '', [kanalAdedi('web'), kanalAdedi('trendyol'), kanalAdedi('hepsiburada')], defter, ozet, ozet.faaliyetGideri, durumu(ozet)),
  ];
  // Ambalaj alımı burada yok: kullanılan ambalaj sipariş başına "− Paketleme" satırında düşülür (iki kez gider yazılmaz)
  const giderAdlari = [['reklam', '− Reklam'], ['iade', '− İade ve hasar'], ['diger', '− Muhasebe, yazılım ve diğer']] as const;
  const ozetSatirlari: Satirlar = [
    ['Net kâra giden yol', 'Tutar (TL)', 'Açıklama'],
    ['Dönem', `${gunYaz(bas)} – ${gunYaz(son)}`, kanal ? DEFTER_KANAL_ADLARI[kanal] + ' (genel giderler kanala dağıtılmaz)' : 'Tüm kanallar'],
    ['Müşterinin ödediği (KDV dahil)', tl(ozet.musteriOdedigi), `${ozet.siparis} sipariş · ${ozet.adet} adet; sizin kuponunuz düşülmüş tutardır`],
    ['+ Pazaryerinin karşıladığı kupon', tl(ozet.saticiGeliri - ozet.musteriOdedigi), 'Size ödenir'],
    ['− Satış KDV’si', eksi(ozet.saticiGeliri - ozet.kdvHaricGelir), 'Devlete ödenir (alış ve kesinti KDV’si indirilir)'],
    ['= KDV hariç gelir', tl(ozet.kdvHaricGelir), ''],
    ['− Bilgisi eksik satışlar', eksi(ozet.eksikGelir), ozet.eksikSatir ? `${ozet.eksikSatir} satırda maliyet veya komisyon girilmemiş` : 'Yok'],
    ['− Ürün alış maliyeti', eksi(ozet.karliMaliyet), 'Satış anındaki maliyet, KDV hariç'],
    ['− Komisyon', eksi(ozet.karliKomisyon), 'KDV hariç'],
    ['− Kargo', eksi(ozet.karliKargo), 'KDV hariç'],
    ['− Hizmet ve işlem bedeli', eksi(ozet.karliHizmet), 'KDV hariç'],
    ['− Paketleme', eksi(ozet.karliPaketleme), 'Gönderi başına kullanılan ambalaj, KDV hariç'],
    ['= Ürün kârı', tl(ozet.netKar), ''],
    ...(kanal ? [] : giderAdlari.map(([k, ad]): (string | number)[] => [ad, eksi(giderKalemi(k)), 'KDV hariç'])),
    ['TOPLAM NET KÂR', tl(ozet.faaliyetKari), kanal ? 'Genel giderler düşülmedi' : 'Ekrandaki faaliyet kârıyla aynı'],
    ...(vergi?.donemVergisi === undefined ? [] : [
      ['− Tahmini gelir vergisi (bu döneme düşen)', eksi(vergi.donemVergisi), 'Tahmindir; beyannamede muhasebeciniz hesaplar'],
      ['= Vergi sonrası tahmini kalan', tl(ozet.faaliyetKari - vergi.donemVergisi), `Kesilen stopaj ${tl(ozet.stopaj).toLocaleString('tr-TR')} TL vergiden düşülür`],
    ] as Satirlar),
  ];
  return [
    { ad: 'Ürün net kâr', satirlar },
    { ad: 'Net kâra giden yol', satirlar: ozetSatirlari },
    { ad: 'Satış satırları', satirlar: satisDefteriSayfasiOlustur(defter) },
    ...(kanal ? [] : [{ ad: 'Giderler', satirlar: [
      ['Tarih', 'Kategori', 'Açıklama', 'Tutar (TL, KDV dahil)', 'İçindeki KDV (TL)', 'KDV hariç (TL)', 'Net kâra etkisi'],
      ...f.giderler.filter((x) => x.tarih >= bas && x.tarih <= son).sort((a, b) => a.tarih.localeCompare(b.tarih)).map((x) => [x.tarih, GIDER_KATEGORILERI[x.kategori], x.not, tl(x.tutar), x.kdv === undefined ? '' : tl(x.kdv), tl(x.tutar - (x.kdv ?? 0)),
        (FAALIYET_GIDERLERI as readonly string[]).includes(x.kategori) ? 'Düşüldü' : 'Düşülmedi (ürün maliyeti/kesintilerde zaten var)']),
    ] as Satirlar }]),
  ];
}

/** 0 → A, 25 → Z, 26 → AA (eskiden 26. sütundan sonra bozuk hücre adresi üretiyordu) */
const sutunAdi = (j: number): string => (j >= 26 ? sutunAdi(Math.floor(j / 26) - 1) : '') + String.fromCharCode(65 + (j % 26));

const STYLES_XML =
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<numFmts count="4">' +
  '<numFmt numFmtId="164" formatCode="#,##0.00"/>' +
  '<numFmt numFmtId="165" formatCode="#,##0.0"/>' +
  '<numFmt numFmtId="166" formatCode="0.0%"/>' +
  '<numFmt numFmtId="167" formatCode="dd.mm.yyyy"/>' +
  '</numFmts>' +
  '<fonts count="3">' +
  '<font><sz val="11"/><color rgb="FF1F1D1A"/><name val="Calibri"/></font>' +
  '<font><b/><sz val="11"/><color rgb="FF241A11"/><name val="Calibri"/></font>' +
  '<font><b/><sz val="11"/><color rgb="FF155E34"/><name val="Calibri"/></font>' +
  '</fonts>' +
  '<fills count="4">' +
  '<fill><patternFill patternType="none"/></fill>' +
  '<fill><patternFill patternType="gray125"/></fill>' +
  '<fill><patternFill patternType="solid"><fgColor rgb="FFF4EFE6"/></patternFill></fill>' +
  '<fill><patternFill patternType="solid"><fgColor rgb="FFEAF6EE"/></patternFill></fill>' +
  '</fills>' +
  '<borders count="3">' +
  '<border><left/><right/><top/><bottom/><diagonal/></border>' +
  '<border><left/><right/><top/><bottom style="thin"><color rgb="FFD8CBB8"/></bottom><diagonal/></border>' +
  '<border><left/><right/><top style="thin"><color rgb="FF8CB89C"/></top><bottom style="double"><color rgb="FF155E34"/></bottom><diagonal/></border>' +
  '</borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="10">' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>' +
  '<xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="0" fontId="2" fillId="3" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>' +
  '<xf numFmtId="3" fontId="2" fillId="3" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>' +
  '<xf numFmtId="164" fontId="2" fillId="3" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>' +
  // 8: oran (%, gerçek yüzde veri türü) · 9: tarih (Excel tarih seri numarası) — QA-01 P2-01
  '<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="167" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '</cellXfs>' +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
  '</styleSheet>';

export function xlsxOlustur(tablolar: { ad: string; satirlar: Satirlar }[]) {
  const xmlns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const ns = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const rels = 'http://schemas.openxmlformats.org/package/2006/relationships';
  const dosyalar: { ad: string; veri: Buffer }[] = [];
  const ekle = (ad: string, xml: string) => dosyalar.push({ ad, veri: Buffer.from('<?xml version="1.0" encoding="UTF-8"?>' + xml) });
  const sayfalar = tablolar.map((t, i) => ({ ...t, ad: t.ad.slice(0, 31), no: i + 1, yol: 'worksheets/sheet' + (i + 1) + '.xml' }));
  ekle(
    '[Content_Types].xml',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      sayfalar.map((s) => '<Override PartName="/xl/' + s.yol + '" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('') +
      '</Types>',
  );
  ekle('_rels/.rels', '<Relationships xmlns="' + rels + '"><Relationship Id="rId1" Type="' + ns + '/officeDocument" Target="xl/workbook.xml"/></Relationships>');
  ekle(
    'xl/_rels/workbook.xml.rels',
    '<Relationships xmlns="' + rels + '">' +
      '<Relationship Id="rIdStyles" Type="' + ns + '/styles" Target="styles.xml"/>' +
      sayfalar.map((s) => '<Relationship Id="rId' + s.no + '" Type="' + ns + '/worksheet" Target="' + s.yol + '"/>').join('') +
      '</Relationships>',
  );
  ekle('xl/styles.xml', STYLES_XML);
  ekle(
    'xl/workbook.xml',
    '<workbook xmlns="' + xmlns + '" xmlns:r="' + ns + '"><sheets>' +
      sayfalar.map((s) => '<sheet name="' + htmlKacis(s.ad) + '" sheetId="' + s.no + '" r:id="rId' + s.no + '"/>').join('') +
      '</sheets></workbook>',
  );
  sayfalar.forEach((s) => {
    const baslikSatiri = s.satirlar[0] ?? [];
    const sutunSayisi = s.satirlar.reduce((m, r) => Math.max(m, r.length), 0);
    const yuzdeSutunu = (j: number) => String(baslikSatiri[j] ?? '').includes('(%)');
    const adetSutunu = (j: number) => /^(Adet|Satılan adet|Sipariş|Web adet|Trendyol adet|Hepsiburada adet|KDV %|Eksik bilgili satır|Tahmini satır)$/.test(String(baslikSatiri[j] ?? ''));
    const genislikler = Array.from({ length: sutunSayisi }, (_, j) => {
      let enUzun = 10;
      for (const r of s.satirlar.slice(0, 200)) {
        const h = r[j];
        const boy = typeof h === 'number' ? 12 : String(h ?? '').length;
        if (boy > enUzun) enUzun = boy;
      }
      return Math.min(48, Math.max(11, enUzun + 3));
    });
    const gorunumXml = s.satirlar.length > 1
      ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
      : '';
    const sutunXml = sutunSayisi > 0
      ? '<cols>' + genislikler.map((w, j) => `<col min="${j + 1}" max="${j + 1}" width="${w}" customWidth="1"/>`).join('') + '</cols>'
      : '';
    const veriXml =
      '<sheetData>' +
      s.satirlar
        .map((r, i) => {
          const baslikMi = i === 0 && s.satirlar.length > 1 && r.every((x) => typeof x === 'string');
          const toplamMi = i > 0 && typeof r[0] === 'string' && r[0].startsWith('TOPLAM');
          return (
            '<row r="' +
            (i + 1) +
            '">' +
            r
              .map((v, j) => {
                const a = sutunAdi(j) + (i + 1);
                if (typeof v === 'number') {
                  // Yüzde sütunları tabloda yüzde puanıdır (46,6); Excel'de oran (0,466) + "%" biçimiyle yazılır: %46,6 görünür ve hesaplanabilir
                  if (yuzdeSutunu(j)) return '<c r="' + a + '" s="8"><v>' + Math.round(v * 10_000) / 1_000_000 + '</v></c>';
                  const stil = toplamMi
                    ? (adetSutunu(j) && Number.isInteger(v) ? 6 : 7)
                    : adetSutunu(j) && Number.isInteger(v)
                      ? 2
                      : 3;
                  return '<c r="' + a + '" s="' + stil + '"><v>' + v + '</v></c>';
                }
                // ISO gün (2026-12-01) gerçek Excel tarihi olarak yazılır (sıralanır, süzülür; QA-01 P2-01)
                const gunEsles = !baslikMi && /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
                if (gunEsles) {
                  const seri = (Date.UTC(+gunEsles[1]!, +gunEsles[2]! - 1, +gunEsles[3]!) - Date.UTC(1899, 11, 30)) / 86_400_000;
                  if (Number.isFinite(seri) && seri > 0) return '<c r="' + a + '" s="9"><v>' + seri + '</v></c>';
                }
                const stil = baslikMi ? 1 : toplamMi ? 5 : 0;
                const temiz = v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
                return '<c r="' + a + '" s="' + stil + '" t="inlineStr"><is><t xml:space="preserve">' + htmlKacis(temiz) + '</t></is></c>';
              })
              .join('') +
            '</row>'
          );
        })
        .join('') +
      '</sheetData>';
    ekle('xl/' + s.yol, '<worksheet xmlns="' + xmlns + '">' + gorunumXml + sutunXml + veriXml + '</worksheet>');
  });
  return zipOlustur(dosyalar);
}

export function dosyaYaniti(veri: Uint8Array, tur: string, ad: string, onizle = false) {
  return new Response(new Uint8Array(veri), {
    headers: {
      'Content-Type': tur,
      'Content-Disposition': (onizle ? 'inline' : 'attachment') + "; filename*=UTF-8''" + encodeURIComponent(ad),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...(onizle && tur.startsWith('image/')
        ? { 'Content-Security-Policy': "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'" }
        : {}),
    },
  });
}
export const csvYaniti = (satirlar: Satirlar, ad: string) => dosyaYaniti(csvOlustur(satirlar), 'text/csv; charset=utf-8', ad + '.csv');

function onMuhasebeTablolari(f: Finans, defter: DefterSatiri[], bas: string, son: string, magaza?: Pick<Magaza, 'urunler'>, tyBilinen?: ReadonlySet<string>) {
  const ted = new Map(f.tedarikciler.map((t) => [t.id, t.ad]));
  const ara = (g: string) => aralikta(g, bas, son);
  const aylarListe = aylar(bas, son).map((a) => a.bas.slice(0, 7));
  const tumAylar = [...new Set([...defter.map((r) => r.gun.slice(0, 7)), ...f.alisFaturalari.map((x) => x.tarih.slice(0, 7)), ...aylarListe])].sort();
  const kdv = kdvTablosu(f, defter, tumAylar).filter((x) => aylarListe.includes(x.ay));
  const DURUM = { taslak: 'Onay bekliyor (işlenmedi)', onayli: 'Onaylı', iptal: 'İptal' } as const;
  return [
    { ad: 'Alış faturaları', kod: 'alis-faturalari', satirlar: [
      ['Fatura tarihi', 'Tedarikçi', 'Fatura no', 'ETTN', 'Vade', 'Kalem', 'Ürün', 'Adet', 'Birim (TL, KDV hariç)', 'KDV %', 'KDV (TL)', 'Tutar (TL, KDV hariç)', 'Durum'],
      ...f.alisFaturalari.filter((x) => ara(x.tarih)).sort((a, b) => a.tarih.localeCompare(b.tarih)).flatMap((x) => [
        ...x.kalemler.map((k) => [x.tarih, ted.get(x.tedarikciId) ?? '', x.no, x.ettn ?? '', x.vade ?? '', k.ad, k.urunId ?? 'Eşleşmedi', k.adet, tl(k.birimNet), k.kdvOrani, tl(k.kdv), tl(k.toplamNet), DURUM[x.durum]]),
        ...(x.ekMaliyet ? [[x.tarih, ted.get(x.tedarikciId) ?? '', x.no, x.ettn ?? '', x.vade ?? '', 'Ek maliyet (ürünlere dağıtıldı)', '', '', '', '', tl(x.ekMaliyetKdv), tl(x.ekMaliyet), DURUM[x.durum]]] : []),
        [x.tarih, ted.get(x.tedarikciId) ?? '', x.no, x.ettn ?? '', x.vade ?? '', 'FATURA TOPLAMI (KDV dahil ' + tl(x.toplam).toFixed(2) + ' TL)', '', '', '', '', tl(x.kdv), tl(x.matrah), DURUM[x.durum]],
      ]),
    ] },
    { ad: 'Cari hesaplar', kod: 'cari', satirlar: [
      ['Tedarikçi', 'Fatura sayısı', 'Toplam alış (TL)', 'Ödenen (TL)', 'Kalan borç (TL)', 'Vadesi geçen (TL)', 'Sıradaki vade', 'Sıradaki vade tutarı (TL)'],
      ...cariHesaplar(f, son).map((c) => [c.ad, c.faturaSayisi, tl(c.alis), tl(c.odenen), tl(c.kalan), tl(c.vadesiGecen), c.yaklasan?.tarih ?? '', c.yaklasan ? tl(c.yaklasan.tutar) : '']),
    ] },
    { ad: 'Tedarikçi ödemeleri', kod: 'tedarikci-odemeleri', satirlar: [
      ['Tarih', 'Tedarikçi', 'Yöntem', 'Tutar (TL)', 'Not'],
      ...f.tedarikciOdemeleri.filter((o) => ara(o.tarih)).sort((a, b) => a.tarih.localeCompare(b.tarih)).map((o) => [o.tarih, ted.get(o.tedarikciId) ?? '', o.yontem, tl(o.tutar), o.not]),
    ] },
    { ad: 'Tahsilatlar', kod: 'tahsilatlar', satirlar: [
      ['Tarih', 'Kanal', 'Tutar (TL)', 'Açıklama', 'Referans', 'Kaynak'],
      ...f.tahsilatlar.filter((t) => ara(t.tarih)).sort((a, b) => a.tarih.localeCompare(b.tarih)).map((t) => [t.tarih, TAHSILAT_KANALLARI[t.kanal], tl(t.tutar), t.aciklama, t.referans ?? '', t.kaynak === 'csv' ? 'Banka dosyası' : 'Elle']),
    ] },
    { ad: 'KDV çalışma tablosu', kod: 'kdv', satirlar: [
      ['Ay', 'Hesaplanan KDV (fatura ve düzeltmeler, TL)', 'Kesilen fatura sayısı', 'Hesaplanan KDV (satış defteri, TL)', 'İndirilecek: alış faturaları (TL)', 'İndirilecek: kanal belge KDV’si (TL)', 'İndirilecek: belgeli giderler (TL)', 'Önceki aydan tahmini devir (TL)', 'Ödenecek (tahmini, TL)', 'Sonraki aya tahmini devir (TL)', 'Stopaj (TL, mahsup)', 'Sipariş hesabındaki kesinti KDV’si (TL)', 'Hesaplanan çalışma tahmini (TL)', 'Alış KDV’si belge/tarih bekliyor (TL)', 'Gider KDV’si belge bekliyor (TL)', 'Faturası eşleşmeyen sipariş', 'Eksik iade/iptal belgesi'],
      ...kdv.map((x) => [x.ay, tl(x.hesaplananFatura), x.faturaSayisi, tl(x.hesaplananDefter), tl(x.indirilecekAlis), tl(x.indirilecekKesinti), tl(x.indirilecekGider), tl(x.devreden), tl(x.odenecek), tl(x.sonrakineDevir), tl(x.stopaj), tl(x.tahminiKesintiKdv), tl(x.hesaplanan), tl(x.bekleyenAlisKdv), tl(x.bekleyenGiderKdv), x.eksikFatura, x.eksikDuzeltme]),
    ] },
    ...(magaza ? [{ ad: 'Stok maliyeti', kod: 'stok', satirlar: [
      ['Ürün', 'Stok adedi', 'Birim maliyet (TL, KDV hariç)', 'Stok maliyeti (TL)', 'Not'],
      ...magaza.urunler.filter((u) => u.stok > 0).map((u) => {
        const m = f.hbUrunler[u.id]?.maliyet;
        return [`${u.marka} ${u.kisaAd}`, u.stok, m === undefined ? '' : tl(m), m === undefined ? '' : tl(m * u.stok), m === undefined ? 'Maliyet girilmedi' : ''];
      }),
    ] }] : []),
    { ad: 'Günlük çetele', kod: 'cetele', satirlar: [
      ['Gün', 'Tür', 'Kanal', 'Sipariş no', 'Açıklama', 'Kâra etkisi (TL, KDV hariç)', 'Nakit (TL)', 'Tedarikçi borcu (TL)', 'KDV (TL)', 'Durum', 'Kart borcu (TL)', 'Belge/referans'],
      ...ceteleHareketleri(f, defter, bas, son, tyBilinen).slice().reverse().map((h) => [h.gun, CETELE_TUR_ADLARI[h.tur], h.kanal ?? '', h.siparisNo ?? '', h.aciklama,
        h.kar === undefined ? '' : tl(h.kar), h.nakit === undefined ? '' : tl(h.nakit), h.borc === undefined ? '' : tl(h.borc), h.kdv === undefined ? '' : tl(h.kdv), h.durum ?? '', h.kartBorc === undefined ? '' : tl(h.kartBorc), h.belge ?? '']),
    ] },
  ];
}
