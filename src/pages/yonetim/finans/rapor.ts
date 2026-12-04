import type { APIRoute } from 'astro';
import { magazaOku, siparisleriOku } from '../../../lib/depo';
import { GIDER_KATEGORILERI, finansPara, finansRaporSecimi, raporla, type Gider } from '../../../lib/finans';
import { ARSIV_SINIRI, ekDosyasiOku, ekUzantisi, finansOku, saticiBilgisi } from '../../../lib/finansDepo';
import { aylar, csvYaniti, dosyaYaniti, muhasebeTablolari, urunNetKarTablolari, xlsxOlustur } from '../../../lib/finansDisari';
import { gelirVergisiTahmini } from '../../../lib/gelirVergisi';
import { csvOlustur, zipOlustur } from '../../../lib/finansArsiv';
import { A4, donemOzetiSvg, type OzetSatiri } from '../../../lib/belgeSablon';
import { logoDataUri, svgdenPdf } from '../../../lib/finansPdf';
import { TRENDYOL_BASLIK } from '../../../lib/trendyolDosya';
import { envanterAyarlariOku, pazaryeriSiparisleriOku } from '../../../lib/pazaryeriDepo';
import { tyBilinenSiparisler, tySiparisDisiKesinti } from '../../../lib/onMuhasebe';
import { DEFTER_KANAL_ADLARI, FAALIYET_GIDERLERI, faaliyetOzeti, karGosterilebilir, satisDefteri } from '../../../lib/satisDefteri';

const gun = (s: string) => s.split('-').reverse().join('.');
/** Düşülen tutar: sıfırsa "−0 TL" yerine "0 TL" (QA-01 P3-01) */
const eksi = (n: number) => (n > 0 ? '−' : '') + finansPara(n);

export const GET: APIRoute = async ({ url }) => {
  const tur = url.searchParams.get('tur');
  if (tur === 'sablon') return csvYaniti([TRENDYOL_BASLIK], 'trendyol-hakedis-sablonu');
  const { bas, son, kanal: kanalSec, hatalar } = finansRaporSecimi(url.searchParams);
  if (tur === 'zip' && kanalSec) hatalar.push('Muhasebe ZIP arşivi tüm kanalları kapsar. Tek kanal için Excel, PDF veya CSV indirin.');
  if (hatalar.length) {
    return new Response(hatalar.join(' '), { status: 400, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
  }
  // Eksik veriyle rapor/muhasebe dosyası üretilmez (QA02-003): okunamazsa 503
  const okunan = await Promise.all([
    finansOku(), siparisleriOku(true), pazaryeriSiparisleriOku(), magazaOku(true), envanterAyarlariOku(),
  ]).catch((e) => { console.error('[rapor] veri okunamadı:', (e as Error).message); return undefined; });
  if (!okunan) return new Response('Rapor hazırlanamadı: kayıtların bir bölümü okunamadı. Eksik rakamla dosya üretilmedi; birazdan tekrar deneyin.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
  const [f, siparisler, pazaryeri, magaza, envanter] = okunan;
  const r = raporla(f, siparisler, bas, son, pazaryeri);
  // Tek hesap kaynağı: panel, Excel ve PDF aynı satış defterinden beslenir
  const defter = satisDefteri({ webSiparisleri: siparisler, pazaryeriSiparisleri: pazaryeri, magaza, finans: f, envanter, bas, son, kanal: kanalSec });
  // Genel giderler kanala dağıtılmaz: kanal dosyasında faaliyet kârı hesaplanmaz
  const tyBilinen = tyBilinenSiparisler(pazaryeri);
  const kar = faaliyetOzeti(defter, kanalSec ? [] : f.giderler, bas, son, kanalSec ? 0 : tySiparisDisiKesinti(f, bas, son, tyBilinen));
  const ad = bas + '_' + son + (kanalSec ? '_' + kanalSec : '');
  if (tur === 'pdf') {
    const karVar = karGosterilebilir(kar);
    // Kâr bölümü satış defterinden (panel ve Excel ile aynı). Eski 'Kalan nakit' formülü kaldırıldı (denetim F-01).
    // Gider satırları KDV hariç: faaliyet kârındaki tutarla toplamı birebir tutar
    const giderSatirlari = kanalSec ? [] : FAALIYET_GIDERLERI.map((k) => [k, f.giderler.filter((g) => g.kategori === k && g.tarih >= bas && g.tarih <= son).reduce((t, g) => t + g.tutar - (g.kdv ?? 0), 0)] as const)
      .filter(([, n]) => n !== 0).map(([k, n]) => ({ ad: GIDER_KATEGORILERI[k as Gider['kategori']] + ' (KDV hariç)', tutar: eksi(n), tur: 'alt' }) as OzetSatiri);
    const satirlar: OzetSatiri[] = [
      { ad: 'Kâr (KDV hariç, ' + (kanalSec ? DEFTER_KANAL_ADLARI[kanalSec] : '3 kanal') + ' — ' + kar.siparis + ' sipariş, ' + kar.adet + ' adet)', tur: 'baslik' },
      { ad: 'Satışlar (müşterinin ödediği, KDV dahil)', tutar: finansPara(kar.musteriOdedigi), tur: 'alt' },
      { ad: 'KDV hariç satış geliri', tutar: finansPara(kar.kdvHaricGelir) },
      // Döküm toplamı tutsun (denetim F-04): eksik bilgili satışların geliri ayrı, maliyet ve kesinti yalnız kârı hesaplananlardan
      ...(kar.eksikSatir ? [{ ad: 'Maliyeti/komisyonu eksik satışlar (' + kar.eksikSatir + ' satır, kâra katılmadı)', tutar: eksi(kar.eksikGelir), tur: 'alt' } as OzetSatiri] : []),
      { ad: 'Satılan ürün maliyeti (satış anındaki maliyet)', tutar: eksi(kar.karliMaliyet), tur: 'alt' },
      { ad: 'Komisyon, kargo, hizmet (KDV hariç)', tutar: eksi(kar.karliKesinti), tur: 'alt' },
      { ad: 'Ürün satış kârı', tutar: karVar ? finansPara(kar.netKar) : '—', tur: 'ara' },
      ...giderSatirlari,
      kanalSec
        ? { ad: 'Faaliyet kârı: kanal bazında hesaplanmaz (genel giderler kanallara dağıtılmaz)', tur: 'sonuc' }
        : { ad: 'Net kâr (faaliyet kârı)', tutar: karVar ? finansPara(kar.faaliyetKari) : '—', tur: 'sonuc' },
      // Para akışı tüm kanalları kapsar; kanal dosyasında gösterilmez
      ...(kanalSec ? [] : [
        { ad: 'Para akışı (kâr değildir)', tur: 'baslik' },
        { ad: 'Onaylı web satışları (' + r.satislar.length + ' sipariş)', tutar: finansPara(r.webSatis) },
        // Ödenmemiş (geri ödemesiz) iptaller iade sayısına katılmaz (denetim AUD-024)
        { ad: 'İade ve iptal geri ödemeleri (' + r.iadeler.filter((x) => x.tutar > 0).length + ' kayıt)', tutar: eksi(r.webIade) },
        { ad: 'Web tahsilatı (iadeler düşülmüş)', tutar: finansPara(r.webSatis - r.webIade), tur: 'ara' },
        { ad: 'Satışa dahil kargo tahsilatı', tutar: finansPara(r.kargo), tur: 'alt' },
        { ad: 'Fiyatlara yansıyan indirimler', tutar: finansPara(r.webIndirim), tur: 'alt' },
        ...(r.trendyol.length ? [{ ad: 'Trendyol beklenen hakediş (' + r.trendyol.length + ' kayıt)', tutar: finansPara(r.trendyolBeklenen) } as OzetSatiri] : []),
        ...(r.hepsiburada.length ? [{ ad: 'Hepsiburada hakediş (' + r.hepsiburada.length + ' kayıt)', tutar: finansPara(r.hepsiburadaBeklenen) } as OzetSatiri] : []),
      ] as OzetSatiri[]),
    ];
    const ayTablosu = aylar(bas, son);
    const svgler = donemOzetiSvg({
      baslik: 'Satış ve Gider Özeti', donem: gun(bas) + ' – ' + gun(son), olusturma: new Date(),
      logo: f.ayarlar.logo ? await logoDataUri() : '', satici: await saticiBilgisi(), satirlar,
      tablo: ayTablosu.length > 1 ? {
        baslik: 'Aylara göre (' + (kanalSec ? DEFTER_KANAL_ADLARI[kanalSec] : '3 kanal') + ', KDV hariç)', kolonlar: ['Ay', 'Satış (KDV dahil)', 'KDV hariç gelir', 'Ürün satış kârı', 'Diğer giderler', 'Faaliyet kârı'],
        satirlar: ayTablosu.map((a) => {
          const x = faaliyetOzeti(defter.filter((d) => d.gun >= a.bas && d.gun <= a.son), kanalSec ? [] : f.giderler, a.bas, a.son, kanalSec ? 0 : tySiparisDisiKesinti(f, a.bas, a.son, tyBilinen));
          const ayKariVar = karGosterilebilir(x);
          return [a.ad, finansPara(x.musteriOdedigi), finansPara(x.kdvHaricGelir), ayKariVar ? finansPara(x.netKar) : '—',
            kanalSec ? '—' : finansPara(x.faaliyetGideri), kanalSec || !ayKariVar ? '—' : finansPara(x.faaliyetKari)];
        }),
      } : undefined,
      notlar: [
        ...(kar.eksikSatir ? [`Dikkat: ${kar.eksikSatir} satış satırında alış maliyeti veya komisyon eksik; bu satırlar kâra katılmadı (Excel › Satış defteri).`] : []),
        ...(kar.tahminiSatir ? [`${kar.tahminiSatir} satırın komisyon/kargo tutarı ekstre gelene kadar tahminidir.`] : []),
        'Stopaj kârdan düşülmez (vergiden mahsup edilir). Ürün alım faturaları stok sayılır; maliyet ürün satılınca düşülür.',
        'Satışlar ödeme tarihine, iade ve iptaller geri ödeme tarihine göre sayılır. Tutarlara KDV dahildir; KDV, banka tahsilatı ve muhasebe kârı ayrıca hesaplanır.',
        'Ayrıntılar için Finans ve Belgeler → Satış ve Kârlılık → Rapor indir.',
      ],
    });
    return dosyaYaniti(await svgdenPdf(svgler, A4.w, A4.h, 150), 'application/pdf', 'finans-ozeti-' + ad + '.pdf');
  }
  if (tur === 'urun-net-kar') {
    // Vergi payı yıl başından kümülatif hesaplanır; kanal dosyasında ve yıl değişen aralıkta gösterilmez
    const vergi = kanalSec || bas.slice(0, 4) !== son.slice(0, 4) ? undefined
      : gelirVergisiTahmini(f, satisDefteri({ webSiparisleri: siparisler, pazaryeriSiparisleri: pazaryeri, magaza, finans: f, envanter, bas: son.slice(0, 4) + '-01-01', son }), bas, son);
    return dosyaYaniti(xlsxOlustur(urunNetKarTablolari(f, defter, bas, son, magaza, kanalSec, vergi, tyBilinen)), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'urun-net-kar-' + ad + '.xlsx');
  }
  const tablolar = muhasebeTablolari(f, siparisler, bas, son, pazaryeri, defter, magaza, kanalSec);
  if (tur === 'excel') return dosyaYaniti(xlsxOlustur(tablolar), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'muhasebe-' + ad + '.xlsx');
  if (tur === 'zip') {
    const dosyalar: { ad: string; veri: Buffer }[] = [];
    let boyut = 0;
    const sinirMb = Math.round(ARSIV_SINIRI / 1048576);
    const asildi = () => new Response(`Arşiv ${sinirMb} MB sınırını aştı. Tarih aralığını daraltın (ör. tek ay).`, { status: 413 });
    const temiz = (s: string) => s.replace(/[^A-Za-z0-9._-]/g, '_');
    // Resmî satış faturaları (GİB e-Arşiv'den kesilip yüklenenler) — eskiden muhasebeci arşivinde hiç yoktu (denetim AUD-021)
    for (const k of f.faturalar.filter((x) => x.ek && x.tarih >= bas && x.tarih <= son)) {
      const veri = await ekDosyasiOku('fatura', k.id);
      if (!veri) continue;
      dosyalar.push({ ad: 'faturalar/' + temiz(`${k.tarih}_${k.no}_${k.kanal}_${k.siparisNo}${k.iptal ? '_IPTAL' : ''}`) + '.' + ekUzantisi(k.ek!.tur), veri });
      if ((boyut += veri.length) > ARSIV_SINIRI) return asildi();
    }
    for (const b of r.belge.filter((x) => ['duzenlendi', 'gonderildi', 'iptal'].includes(x.durum))) {
      const veri = await ekDosyasiOku('belge', b.id);
      if (!veri) continue;
      dosyalar.push({ ad: 'siparis-belgeleri/' + temiz((b.belgeNo ?? b.tur) + '_' + b.siparisNo + (b.durum === 'iptal' ? '_IPTAL' : '')) + '.pdf', veri });
      if ((boyut += veri.length) > ARSIV_SINIRI) return asildi();
    }
    for (const g of r.giderler.filter((x) => x.ek)) {
      const veri = await ekDosyasiOku('gider', g.id);
      if (!veri) continue;
      dosyalar.push({ ad: 'gider-fisleri/' + g.tarih + '_' + g.kategori + '_' + g.id.slice(0, 8) + '.' + ekUzantisi(g.ek!.tur), veri });
      if ((boyut += veri.length) > ARSIV_SINIRI) return asildi();
    }
    // Alış faturaları (onaylı; PDF/görsel/XML)
    const tedarikci = new Map(f.tedarikciler.map((t) => [t.id, t.ad]));
    for (const x of f.alisFaturalari.filter((a) => a.ek && a.durum === 'onayli' && a.tarih >= bas && a.tarih <= son)) {
      const veri = await ekDosyasiOku('alis', x.id);
      if (!veri) continue;
      dosyalar.push({ ad: 'alis-faturalari/' + temiz(`${x.tarih}_${tedarikci.get(x.tedarikciId) ?? 'tedarikci'}_${x.no}`) + '.' + ekUzantisi(x.ek!.tur), veri });
      if ((boyut += veri.length) > ARSIV_SINIRI) return asildi();
    }
    // Eksik belge listesi: belgesiz giderler, dosyasız alış faturaları, faturası kaydedilmemiş satışlar
    const faturali = new Set(f.faturalar.filter((x) => !x.iptal).map((x) => x.kanal + ':' + x.siparisNo));
    const eksikler: (string | number)[][] = [
      ['Tür', 'Tarih', 'Kayıt', 'Tutar (TL)', 'Eksik'],
      ...r.giderler.filter((g) => !g.ek).map((g) => ['Gider', g.tarih, GIDER_KATEGORILERI[g.kategori] + ' · ' + g.not, g.tutar / 100, 'Fiş/fatura dosyası yok']),
      ...f.alisFaturalari.filter((a) => a.durum === 'onayli' && !a.ek && a.tarih >= bas && a.tarih <= son).map((a) => ['Alış faturası', a.tarih, (tedarikci.get(a.tedarikciId) ?? '') + ' · ' + a.no, a.toplam / 100, 'Fatura dosyası yok']),
      ...[...new Map(defter.filter((d) => d.tur === 'satis' && !faturali.has(d.kanal + ':' + d.siparisNo)).map((d) => [d.kanal + d.siparisNo, d] as const)).values()]
        .map((d) => ['Satış', d.gun, d.kanal + ' · ' + d.siparisNo, '', 'Satış faturası sisteme kaydedilmedi']),
    ];
    dosyalar.push({ ad: 'eksik-belgeler.csv', veri: Buffer.from(csvOlustur(eksikler)) });
    // Arşivin içine Excel özeti de konur: muhasebeci tek dosyayla her şeyi alır
    dosyalar.push({ ad: 'muhasebe-' + ad + '.xlsx', veri: xlsxOlustur(tablolar) });
    return dosyaYaniti(zipOlustur(dosyalar), 'application/zip', 'muhasebe-arsivi-' + ad + '.zip');
  }
  const secim = tablolar.find((t) => t.kod === tur);
  return secim ? csvYaniti(secim.satirlar, secim.kod + '-' + ad) : new Response('Rapor bulunamadı.', { status: 404 });
};
