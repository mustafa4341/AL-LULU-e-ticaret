import { aralikta, belgeGecerli, finansGunu, hakEdis, hbIsaretli, hbKayitGunu, raporla, type Finans, type Gider } from './finans';
import { KANALLAR, PY_DURUM_ADLARI, satisMi, satisTutari, type PazaryeriSiparisi } from './pazaryeri';
import { HB_GRUPLAR, hbGrubu, odendi } from './hepsiburadaFinans';
import { BELGE_DURUMLARI, BELGE_TURLERI, GIDER_KATEGORILERI } from './finans';
import { SIPARIS_DURUM_ADLARI } from './sema';
import { csvOlustur, zipOlustur } from './finansArsiv';
import { htmlKacis } from './finansPdf';
import type { Siparis } from './sema';
import { iadeEdildi } from './siparisAkisi';
import { odemeEtiketi } from './yonetimRapor';
import { TRENDYOL_BASLIK } from './trendyolDosya';
import { DEFTER_DURUM_ADLARI, DEFTER_KANAL_ADLARI, FAALIYET_GIDERLERI, faaliyetOzeti, urunKarliligi, type DefterSatiri } from './satisDefteri';
import { CETELE_TUR_ADLARI, cariHesaplar, ceteleHareketleri, kdvTablosu } from './onMuhasebe';
import { TAHSILAT_KANALLARI } from './finans';
import type { Magaza } from './sema';

type Satirlar = (string | number)[][];
const tl = (kurus: number) => kurus / 100;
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

/**
 * Muhasebeci tabloları. Satışlar ÖDEME tarihine, iade/iptaller GERİ ÖDEME tarihine göre listelenir;
 * böylece "Satışlar − İadeler" panelde görünen net satışla aynı çıkar.
 */
export const muhasebeTablolari = (f: Finans, siparisler: Siparis[], bas: string, son: string, pazaryeri: PazaryeriSiparisi[] = [], defter: DefterSatiri[] = [], magaza?: Pick<Magaza, 'urunler'>) => {
  const r = raporla(f, siparisler, bas, son, pazaryeri);
  const pySatirlari = pazaryeri
    .filter((s) => !Number.isNaN(Date.parse(s.tarih)) && aralikta(finansGunu(Date.parse(s.tarih)), bas, son))
    .sort((a, b) => a.tarih.localeCompare(b.tarih))
    .map((s) => [KANALLAR[s.kanal], s.siparisNo, s.paketNo ?? '', saat.format(new Date(s.tarih)), PY_DURUM_ADLARI[s.durum],
      s.kalemler.map((k) => `${k.adet} × ${k.ad}`).join('; '), s.kalemler.reduce((t, k) => t + k.adet, 0),
      tl(s.toplam), tl(satisMi(s) ? satisTutari(s) : 0), satisMi(s) ? '' : 'Satış sayılmaz (iptal/iade/bekleyen)']);
  const belgeNo = (no: string) => f.belgeler.filter((b) => b.siparisNo === no && belgeGecerli(b)).map((b) => b.belgeNo ?? '').filter(Boolean).join(' ');
  const durum = (s: Siparis) => iadeEdildi(s) ? 'İade tamamlandı' : SIPARIS_DURUM_ADLARI[s.durum];
  const odemeTarihi = (s: Siparis) => s.gecmis.find((e) => e.durum === 'odendi')?.tarih;
  const yuzde = (x?: number) => x === undefined ? '' : Math.round(x * 1000) / 10;
  const aylik = aylar(bas, son).map((a) => {
    const x = faaliyetOzeti(defter.filter((r) => r.gun >= a.bas && r.gun <= a.son), f.giderler, a.bas, a.son);
    // Döküm satırda tutsun (denetim F-04): KDV hariç gelir − eksik bilgili satışlar − maliyet − kesinti = ürün satış kârı
    return [a.ad, a.bas, a.son, x.siparis, x.adet, tl(x.musteriOdedigi), tl(x.kdvHaricGelir), tl(x.eksikGelir), tl(x.karliMaliyet), tl(x.karliKesinti), tl(x.netKar), yuzde(x.marj),
      tl(x.faaliyetGideri), tl(x.faaliyetKari), tl(x.stopaj), x.eksikSatir, x.tahminiSatir,
      x.eksikSatir ? x.eksikSatir + ' satırda maliyet/komisyon eksik: kâr bu satırlar olmadan' : x.tahminiSatir ? 'Ekstresi gelmeyen satışlar tahmini' : ''];
  });
  const urunler = urunKarliligi(defter);
  return [
    { ad: 'Aylık özet', kod: 'aylik', satirlar: [
      ['Ay', 'Başlangıç', 'Bitiş', 'Sipariş', 'Satılan adet', 'Müşterinin ödediği (TL, KDV dahil)', 'KDV hariç satış geliri (TL)',
        'Maliyeti/komisyonu eksik satışların geliri (TL, kâra katılmadı)', 'Satılan ürün maliyeti (TL, KDV hariç, eksik satırlar hariç)',
        'Komisyon + kargo + hizmet (TL, KDV hariç, eksik satırlar hariç)', 'Ürün satış kârı (TL)', 'Kâr marjı (%)', 'Reklam, paketleme ve diğer giderler (TL)', 'Faaliyet kârı (TL)',
        'Stopaj (TL, kârdan düşülmez, vergiden mahsup)', 'Eksik bilgili satır', 'Tahmini satır', 'Not'],
      ...aylik,
    ] },
    { ad: 'Satış defteri', kod: 'satis-defteri', satirlar: [
      ['Satış günü', 'Kanal', 'Sipariş no', 'Tür', 'Ürün', 'Adet', 'Müşterinin ödediği (TL)', 'Pazaryeri indirimi (TL, platform karşılar)', 'Satıcı satış bedeli (TL)',
        'KDV %', 'KDV hariç gelir (TL)', 'Birim alış maliyeti (TL, satış anı)', 'Ürün maliyeti (TL)', 'Komisyon (TL, KDV dahil)', 'Kargo (TL, KDV dahil)', 'Hizmet/diğer (TL, KDV dahil)',
        'Kesintiler KDV hariç (TL)', 'Net kâr (TL, KDV hariç)', 'Kâr marjı (%)', 'Stopaj (TL)', 'Beklenen hakediş (TL)', 'Durum', 'Not'],
      ...defter.slice().sort((a, b) => a.zamanMs - b.zamanMs).map((r) => [r.gun, DEFTER_KANAL_ADLARI[r.kanal], r.siparisNo, r.tur === 'satis' ? 'Satış' : 'İade/iptal kaybı',
        r.urunAdi, r.adet, tl(r.musteriOdedigi), tl(r.kanalIndirimi), tl(r.saticiGeliri), r.kdvOrani, tl(r.kdvHaricGelir),
        r.birimMaliyet === undefined ? '' : tl(r.birimMaliyet), r.maliyet === undefined ? '' : tl(r.maliyet), tl(r.komisyon), tl(r.kargo), tl(r.hizmet),
        r.kesintiKdvHaric === undefined ? '' : tl(r.kesintiKdvHaric), r.netKar === undefined ? '' : tl(r.netKar), yuzde(r.marj), tl(r.stopaj),
        r.hakedis === undefined ? '' : tl(r.hakedis), DEFTER_DURUM_ADLARI[r.durum], r.not ?? '']),
    ] },
    { ad: 'Ürün kârlılığı', kod: 'urun-karliligi', satirlar: [
      ['Ürün', 'Satılan adet', 'Sipariş', 'Web adet', 'Trendyol adet', 'Hepsiburada adet', 'Ortalama satış fiyatı (TL)', 'Müşterinin ödediği (TL)', 'KDV hariç gelir (TL)',
        'Ürün maliyeti (TL)', 'Komisyon + kargo + hizmet KDV hariç (TL)', 'Net kâr (TL)', 'Kâr marjı (%)', 'Adet başı kâr (TL)', 'Eksik bilgili satır', 'Tahmini satır'],
      ...urunler.map((u) => [u.urunAdi, u.adet, u.siparis, u.kanallar.web ?? 0, u.kanallar.trendyol ?? 0, u.kanallar.hepsiburada ?? 0, tl(u.ortalamaFiyat), tl(u.musteriOdedigi),
        tl(u.kdvHaricGelir), tl(u.maliyet), tl(u.kesintiKdvHaric), tl(u.netKar), yuzde(u.marj), u.adetBasiKar === undefined ? '' : tl(u.adetBasiKar), u.eksikSatir, u.tahminiSatir]),
    ] },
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
      ['Fatura no', 'Fatura tarihi', 'Kanal', 'Sipariş no', 'Alıcı', 'KDV hariç (TL)', 'KDV (TL)', 'Toplam (TL)', 'Durum', 'Müşteriye iletim'],
      ...f.faturalar.filter((x) => aralikta(x.tarih, bas, son)).sort((a, b) => a.tarih.localeCompare(b.tarih) || a.no.localeCompare(b.no))
        .map((x) => [x.no, x.tarih, x.kanal === 'web' ? 'Web' : KANALLAR[x.kanal], x.siparisNo, x.alici, tl(x.matrah), tl(x.kdv), tl(x.toplam),
          x.iptal ? 'İptal' : 'Geçerli', ({ bekliyor: 'Bekliyor', hata: 'Hata', gonderildi: 'İletildi', elle: 'Elle iletildi', yok: '' })[x.iletim.durum]]),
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
        tl(hbIsaretli(x)), odendi(x) ? 'Ödendi' : 'Ödenecek', x.vade?.slice(0, 10) ?? '', x.odeme?.slice(0, 10) ?? '', x.fatura ?? '']),
    ] },
    { ad: 'Belge listesi', kod: 'belgeler', satirlar: [
      ['Belge no', 'Sipariş no', 'Kanal', 'Belge tarihi', 'Tür', 'Durum', 'Belge niteliği'],
      ...r.belge.map((x) => [x.belgeNo ?? '—', x.siparisNo, 'Web', saat.format(new Date(x.olusturma)), BELGE_TURLERI[x.tur], BELGE_DURUMLARI[x.durum], 'Mağaza belgesi (resmî fatura değildir)']),
    ] },
    ...onMuhasebeTablolari(f, defter, bas, son, magaza),
  ];
};

/** 0 → A, 25 → Z, 26 → AA (eskiden 26. sütundan sonra bozuk hücre adresi üretiyordu) */
const sutunAdi = (j: number): string => (j >= 26 ? sutunAdi(Math.floor(j / 26) - 1) : '') + String.fromCharCode(65 + (j % 26));

export function xlsxOlustur(tablolar: { ad: string; satirlar: Satirlar }[]) {
  const xmlns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const ns = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const rels = 'http://schemas.openxmlformats.org/package/2006/relationships';
  const dosyalar: { ad: string; veri: Buffer }[] = [];
  const ekle = (ad: string, xml: string) => dosyalar.push({ ad, veri: Buffer.from('<?xml version="1.0" encoding="UTF-8"?>' + xml) });
  const sayfalar = tablolar.map((t, i) => ({ ...t, no: i + 1, yol: 'worksheets/sheet' + (i + 1) + '.xml' }));
  ekle('[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    sayfalar.map((s) => '<Override PartName="/xl/' + s.yol + '" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('') + '</Types>');
  ekle('_rels/.rels', '<Relationships xmlns="' + rels + '"><Relationship Id="rId1" Type="' + ns + '/officeDocument" Target="xl/workbook.xml"/></Relationships>');
  ekle('xl/_rels/workbook.xml.rels', '<Relationships xmlns="' + rels + '">' + sayfalar.map((s) => '<Relationship Id="rId' + s.no + '" Type="' + ns + '/worksheet" Target="' + s.yol + '"/>').join('') + '</Relationships>');
  ekle('xl/workbook.xml', '<workbook xmlns="' + xmlns + '" xmlns:r="' + ns + '"><sheets>' + sayfalar.map((s) => '<sheet name="' + htmlKacis(s.ad) + '" sheetId="' + s.no + '" r:id="rId' + s.no + '"/>').join('') + '</sheets></workbook>');
  sayfalar.forEach((s) => ekle('xl/' + s.yol, '<worksheet xmlns="' + xmlns + '"><sheetData>' + s.satirlar.map((r, i) =>
    '<row r="' + (i + 1) + '">' + r.map((v, j) => {
      const a = sutunAdi(j) + (i + 1);
      if (typeof v === 'number') return '<c r="' + a + '"><v>' + v + '</v></c>';
      const temiz = v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
      return '<c r="' + a + '" t="inlineStr"><is><t xml:space="preserve">' + htmlKacis(temiz) + '</t></is></c>';
    }).join('') + '</row>').join('') + '</sheetData></worksheet>'));
  return zipOlustur(dosyalar);
}

export function dosyaYaniti(veri: Uint8Array, tur: string, ad: string, onizle = false) {
  return new Response(new Uint8Array(veri), { headers: {
    'Content-Type': tur,
    'Content-Disposition': (onizle ? 'inline' : 'attachment') + "; filename*=UTF-8''" + encodeURIComponent(ad),
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    // Tarayıcıda açılan yüklenmiş görseller yalıtılmış (sandbox) çalışır; PDF'te tarayıcının PDF görüntüleyicisi bozulmasın diye uygulanmaz
    ...(onizle && tur.startsWith('image/') ? { 'Content-Security-Policy': "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'" } : {}),
  } });
}
export const csvYaniti = (satirlar: Satirlar, ad: string) => dosyaYaniti(csvOlustur(satirlar), 'text/csv; charset=utf-8', ad + '.csv');

/** Ön muhasebe sayfaları: alış faturaları, cari, ödemeler, tahsilatlar, KDV, stok maliyeti, günlük çetele (panelle aynı hesap). */
function onMuhasebeTablolari(f: Finans, defter: DefterSatiri[], bas: string, son: string, magaza?: Pick<Magaza, 'urunler'>) {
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
      ['Ay', 'Hesaplanan KDV (faturalardan, TL)', 'Kesilen fatura sayısı', 'Hesaplanan KDV (satış defterinden tahmini, TL)', 'İndirilecek: alış faturaları (TL)', 'İndirilecek: pazaryeri kesintileri (TL)', 'İndirilecek: giderler (TL)', 'Önceki aydan devir (TL)', 'Ödenecek (tahmini, TL)', 'Sonraki aya devir (TL)', 'Stopaj (TL, mahsup)'],
      ...kdv.map((x) => [x.ay, tl(x.hesaplananFatura), x.faturaSayisi, tl(x.hesaplananDefter), tl(x.indirilecekAlis), tl(x.indirilecekKesinti), tl(x.indirilecekGider), tl(x.devreden), tl(x.odenecek), tl(x.sonrakineDevir), tl(x.stopaj)]),
    ] },
    ...(magaza ? [{ ad: 'Stok maliyeti', kod: 'stok', satirlar: [
      ['Ürün', 'Stok adedi', 'Birim maliyet (TL, KDV hariç)', 'Stok maliyeti (TL)', 'Not'],
      ...magaza.urunler.filter((u) => u.stok > 0).map((u) => {
        const m = f.hbUrunler[u.id]?.maliyet;
        return [`${u.marka} ${u.kisaAd}`, u.stok, m === undefined ? '' : tl(m), m === undefined ? '' : tl(m * u.stok), m === undefined ? 'Maliyet girilmedi' : ''];
      }),
    ] }] : []),
    { ad: 'Günlük çetele', kod: 'cetele', satirlar: [
      ['Gün', 'Tür', 'Kanal', 'Sipariş no', 'Açıklama', 'Kâra etkisi (TL, KDV hariç)', 'Nakit (TL)', 'Borç (TL)', 'KDV (TL)', 'Durum'],
      ...ceteleHareketleri(f, defter, bas, son).slice().reverse().map((h) => [h.gun, CETELE_TUR_ADLARI[h.tur], h.kanal ?? '', h.siparisNo ?? '', h.aciklama,
        h.kar === undefined ? '' : tl(h.kar), h.nakit === undefined ? '' : tl(h.nakit), h.borc === undefined ? '' : tl(h.borc), h.kdv === undefined ? '' : tl(h.kdv), h.durum ?? '']),
    ] },
  ];
}
