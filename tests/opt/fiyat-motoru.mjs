/**
 * OPT-01 / P0-1 — Ortak fiyat motoru, web ücretsiz kargo sınırı ve zarar kilidi (06.12.2026).
 *
 * Beklenen değerler kütüphaneden DEĞİL, bu dosyadaki bağımsız tam sayı hesabından ve kaba kuvvet taramasından gelir
 * (kural metni: KDV hariç gelir = (fiyat + müşteri kargosu) / (1 + KDV); PayTR, satıcının kargosu, paketleme ve alış düşülür;
 * Trendyol komisyonu KDV dahil, HB komisyonu +KDV; TY baremi 200/350 TL bantları, 10 desiye kadar).
 * Dış ağa çıkmaz, canlı veriye dokunmaz. Çalıştırma: node tests/opt/fiyat-motoru.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { test, bitir, yukle, assert, KOK } from '../qa04/_ortam.mjs';

const H = await yukle('/src/lib/hepsiburadaTarife.ts');
const M = await yukle('/src/lib/fiyatMotoru.ts');
const F = await yukle('/src/lib/finans.ts');
const K = await yukle('/src/lib/kampanya.ts');
const Kokpit = await yukle('/src/lib/fiyatKokpiti.ts');
const P = await yukle('/src/lib/pazaryeri.ts');
const FY = await yukle('/src/lib/fiyat.ts');
const KF = await yukle('/src/lib/kanalFiyat.ts');
const FD = await yukle('/src/lib/finansDepo.ts');
const { BOS_URUN } = await yukle('/src/lib/yonetimUrun.ts');

/* ───────── Bağımsız hesap (kütüphane kullanılmaz) ───────── */
const R = Math.round;
// Tarifeler: HB belgesi Aras 3 desi = 100,55 TL, hepsiJET 3 desi = 99,99 TL; TY resmî DHL 3 desi = 110,99 TL; TY DHL standart barem 89,58 / 94,99 TL
const ARAS_3 = 10055, HEPSIJET_3 = 9999, TY_DHL_3 = 11099, TY_BAREM_0 = 8958, TY_BAREM_1 = 9499;
const ESIK = 1999, MUSTERI_KARGO = 99;
/** Web: fiyat TL → net kâr kuruş. PayTR KDV dahil oran (posBp), paketleme KDV dahil (paketDahil), satıcının kargosu net. */
function webKar({ fiyat, kdv = 20, posBp = 300, kargoNet = ARAS_3, paketDahil = 6000, maliyet }) {
  const tahsilat = fiyat * 100 + (fiyat < ESIK ? MUSTERI_KARGO * 100 : 0);
  const kdvHaric = R((tahsilat * 100) / (100 + kdv));
  const posNet = R((R((tahsilat * posBp) / 10000) * 100) / 120);
  const paketNet = R((paketDahil * 100) / 120);
  return kdvHaric - posNet - kargoNet - paketNet - maliyet;
}
/** Trendyol: KDV dahil komisyon, hizmet bedeli (KDV hariç), baremli DHL kargosu */
function tyKar({ fiyat, kdv = 20, oranBp, hizmet, desi = 3, paketDahil = 6000, maliyet }) {
  const f = fiyat * 100;
  const kargo = desi <= 10 && f < 20000 ? TY_BAREM_0 : desi <= 10 && f < 35000 ? TY_BAREM_1 : TY_DHL_3;
  const kdvHaric = R((f * 100) / (100 + kdv));
  const komNet = R((R((f * oranBp) / 10000) * 100) / 120);
  return kdvHaric - komNet - kargo - hizmet - R((paketDahil * 100) / 120) - maliyet;
}
/** Hepsiburada: +KDV komisyon, KDV hariç satış üzerinden %0,80 ödeme hizmet bedeli, işlem + hizmet bedeli, kargo net */
function hbKar({ fiyat, kdv = 20, oranBp, kargoNet, islem = 0, hizmet = 0, odemeBp = 80, paketDahil = 6000, maliyet }) {
  const f = fiyat * 100;
  const kdvHaric = R((f * 100) / (100 + kdv));
  const odemeNet = R((kdvHaric * odemeBp) / 10000);
  return kdvHaric - R((f * oranBp) / 10000) - kargoNet - islem - hizmet - odemeNet - R((paketDahil * 100) / 120) - maliyet;
}
/** Kaba kuvvet: [alt, üst] tam lira aralığında kâr ≥ 0 olan en düşük fiyat ve "bu fiyattan sonra hep kârlı" sınırı (TL) */
function tara(kar, alt = 1, ust = 6000) {
  let enDusuk, guvenli;
  for (let p = alt; p <= ust; p++) if (enDusuk === undefined && kar(p) >= 0) enDusuk = p;
  for (let p = ust; p >= alt; p--) { if (kar(p) < 0) break; guvenli = p; }
  return { enDusuk, guvenli };
}

/* ───────── Test bağlamı ───────── */
const urun = (ek = {}) => ({ ...structuredClone(BOS_URUN), id: 'u1', durum: 'yayinda', marka: 'QA', ad: 'Tencere', kisaAd: 'Tencere', kategoriler: ['tencere'], fiyat: 2100, ...ek });
function baglam({ maliyet = 150000, desi = 3, kdv = 20, hbOran = 1200, tyOran = 1500, posBp = 300, posVergi = 'kdv-dahil', paketleme = 6000, firmalar = {}, hbFirma = 'aras' } = {}) {
  const finans = F.FinansSema.parse({
    belgeler: [], giderler: [], trendyol: [], olaylar: [],
    hbUrunler: { u1: { kategori: 'elle', oranBp: hbOran, ...(desi != null ? { desi } : {}), kdv, ...(maliyet != null ? { maliyet } : {}), ...(paketleme != null ? { paketleme } : {}) } },
  });
  finans.onMuhasebe.posOranBp = posBp;
  finans.onMuhasebe.posVergi = posVergi;
  finans.onMuhasebe.posSabit = 0;
  finans.onMuhasebe.webKargoFirmasi = 'aras';
  finans.onMuhasebe.tyKargoFirmasi = 'dhl';
  finans.hbAyar.kargoFirmasi = hbFirma;
  finans.hbAyar.islemBedeli = 0;
  finans.hbAyar.hizmetBedeli = 0;
  const ayar = P.bosAyarlar();
  ayar.kanallar.trendyol.urunler.u1 = { kod: 'TY-QA-1', satista: true, fiyatTakip: false, komisyonBp: tyOran };
  ayar.kanallar.hepsiburada.urunler.u1 = { kod: 'HB-QA-1', satista: true, fiyatTakip: false };
  return { finans, ayar, firmalar, webKargo: { ucret: MUSTERI_KARGO, ucretsizEsik: ESIK } };
}
const tyHizmet = (await yukle('/src/lib/kargoTarife.ts')).tyHizmetBedeli();

await test('QA07-KOKPIT-01', 'Kokpit: platform kuponu müşterinin ödediğini azaltır ve hakedişte ayrı görünür', () => {
  const kampanyalar = [{ ad: 'Örnek kupon', tur: 'kupon', indirimTur: 'tutar', deger: 5_000, saticiPayiBp: 4_000 }];
  const girdi = { oranBp: 1_500, urunKdv: 20, kargoNet: 4_000, maliyet: 40_000, islemBedeli: 0, hizmetBedeli: 0, stopajBp: 100 };
  const sonuc = K.kampanyaHesabi(100_000, kampanyalar, girdi);
  const ozet = Kokpit.fiyatKokpitiOzet({ fiyat: 100_000, kampanya: { fiyat: 100_000, kampanyalar, sonuc } });
  assert.equal(ozet.musteri, 95_000);
  assert.equal(sonuc.platformIndirimi, 3_000);
  assert.equal(ozet.yatan, sonuc.saticiGeliri - ozet.kesinti);
  assert.equal(ozet.hesap.netKar, sonuc.netKar);
  const dokum = Kokpit.fiyatKokpitiDokum(100_000, 40_000, sonuc, ozet.hesap, false);
  assert.equal(dokum.find(x => x.ad === 'Örnek kupon')?.tutar, -5_000);
  assert.equal(dokum.find(x => x.ad === 'Satıcının karşıladığı indirim')?.tutar, -2_000);
  assert.equal(dokum.find(x => x.ad === 'Pazaryerinin karşıladığı indirim')?.tutar, 3_000);
  assert.equal(dokum.find(x => x.ad === 'Hesaba yatan')?.tutar, ozet.yatan);
  assert.equal(dokum.find(x => x.ad === 'Satıcı geliri (KDV dahil)')?.tutar, 98_000);
  assert.equal(dokum.find(x => x.ad === 'Satış geliri (KDV hariç)')?.tutar, ozet.hesap.kdvHaricSatis);
  assert.equal(dokum.find(x => x.ad === 'Kesintilerin KDV’si')?.tutar, ozet.hesap.kesintiKdv);
});

await test('QA07-KOKPIT-02', 'Kokpit son 30 günün kesin ve tahmini kârını ayrı toplar', () => {
  const satis = { tur: 'satis', urunId: 'u1', kanal: 'trendyol', adet: 1, zamanMs: 1, birimSatisFiyati: 200000, saticiIndirimi: 0, kanalIndirimi: 0, kargo: 10000 };
  const gorunum = Kokpit.fiyatKokpitiSatislari([
    { ...satis, durum: 'kesin', netKar: 3000 },
    { ...satis, adet: 2, durum: 'tahmini', netKar: 5000 },
    { ...satis, durum: 'kesin', paketlemeEksik: true, netKar: 2000 },
    { ...satis, durum: 'eksik' },
    { ...satis, tur: 'iade', durum: 'kesin', netKar: -3000 },
  ]).get('u1').trendyol;
  assert.equal(gorunum.adet, 5);
  assert.deepEqual([gorunum.kesinAdet, gorunum.kesinKar, gorunum.tahminiAdet, gorunum.tahminiKar], [1, 3000, 3, 7000]);
});

await test('OPT01-WEB-01', 'Web kârı eşiğin hemen altı / tam eşik / hemen üstü (1.998 · 1.999 · 2.000 TL) bağımsız hesapla aynı', async () => {
  const b = baglam();
  for (const fiyat of [1, 1000, 1998, 1999, 2000, 2041, 2042, 5000]) {
    const h = M.urunKanalHesabi(b, urun({ fiyat }), 'web', { fiyatTL: fiyat });
    assert.equal(h.netKar, webKar({ fiyat, maliyet: 150000 }), `${fiyat} TL`);
    assert.equal(h.hesap.musteriKargo, fiyat < ESIK ? 9900 : 0, `${fiyat} TL müşteri kargosu`);
  }
  // Eşikte kâr DÜŞER (müşteri kargosu kalkar): 1.998 TL, 1.999 TL'den kârlı
  assert.ok(webKar({ fiyat: 1998, maliyet: 150000 }) > webKar({ fiyat: 1999, maliyet: 150000 }));
});

await test('OPT01-WEB-02', 'Web başabaşı ücretsiz kargo sınırında kırılır: en düşük kârlı fiyat, zarar aralığı ve güvenli alt sınır kaba kuvvetle aynı', async () => {
  const b = baglam();
  const beklenen = tara((p) => webKar({ fiyat: p, maliyet: 150000 }));
  const h = M.urunKanalHesabi(b, urun(), 'web', { fiyatTL: 2100 });
  assert.equal(h.zararsiz.enDusuk, beklenen.enDusuk * 100, 'en düşük kârlı');
  assert.equal(h.zararsiz.guvenliAlt, beklenen.guvenli * 100, 'güvenli alt sınır');
  assert.ok(beklenen.enDusuk < ESIK && beklenen.guvenli > ESIK, `senaryo gerçekten kırık olmalı: ${beklenen.enDusuk} / ${beklenen.guvenli}`);
  assert.deepEqual(h.zararsiz.kayipAraliklari, [[ESIK * 100, beklenen.guvenli * 100]]);
  for (let p = ESIK; p < beklenen.guvenli; p++) assert.ok(webKar({ fiyat: p, maliyet: 150000 }) < 0, `${p} TL zarar aralığında olmalı`);
});

await test('OPT01-WEB-03', 'ÖNCE/SONRA: eski başabaş müşteri kargosunu bilmiyordu (tek formül) — yeni hesap aynı ürün için farklı ve doğru', async () => {
  const b = baglam();
  const { girdi } = K.kanalGirdisi(urun(), 'web', b.finans, b.ayar, {});
  const eski = H.hedefFiyat(girdi, 0); // webKargo verilmeden: eski davranış (müşteri kargosu yok)
  const yeni = M.urunKanalHesabi(b, urun(), 'web').zararsiz;
  const beklenen = tara((p) => webKar({ fiyat: p, maliyet: 150000 }));
  console.log(`        önce: zararsız alt sınır ${eski / 100} TL (müşteri kargosu yok sayılıyordu) · sonra: en düşük kârlı ${yeni.enDusuk / 100} TL, ${ESIK}–${yeni.guvenliAlt / 100 - 1} TL zarar, güvenli ${yeni.guvenliAlt / 100} TL`);
  assert.equal(eski, beklenen.guvenli * 100, 'eski formül eşik üstünü doğru bulur ama eşik altındaki kârlı bölgeyi görmez');
  assert.equal(yeni.enDusuk, beklenen.enDusuk * 100);
});

await test('OPT01-WEB-04', 'Zarar kilidi: zarar aralığındaki fiyat (alış maliyetinin üstünde olsa da) kilitlenir; aralığın altı ve güvenli sınır geçer', async () => {
  const b = baglam();
  const { enDusuk, guvenli } = tara((p) => webKar({ fiyat: p, maliyet: 150000 }));
  const kilit = M.zararKontrolu(b, urun(), 'web', ESIK, { mevcutTL: 2100 });
  assert.equal(kilit.riskli, true);
  assert.equal(kilit.tur, 'zarar');
  assert.ok(ESIK * 100 > 150000, 'fiyat alış maliyetinin üstünde: eski kilit (yalnız maliyet) bunu geçiriyordu');
  assert.match(M.zararMesaji('QA Tencere', kilit), /arası zarar \(ücretsiz kargo sınırı/);
  assert.equal(M.zararKontrolu(b, urun(), 'web', enDusuk, { mevcutTL: 2100 }).riskli, false, 'eşik altındaki kârlı fiyat');
  assert.equal(M.zararKontrolu(b, urun(), 'web', guvenli, { mevcutTL: 2100 }).riskli, false, 'güvenli sınır');
  assert.equal(M.zararKontrolu(b, urun(), 'web', guvenli - 1, { mevcutTL: 2100 }).riskli, true, 'güvenli sınırın 1 TL altı');
});

await test('OPT01-WEB-05', 'Sepette indirim öncesi/sonrası: kilit müşterinin ödeyeceği tutarı denetler (2.100 TL %10 → 1.890 TL + 99 TL kargo)', async () => {
  const b = baglam({ maliyet: 140000 });
  const u = urun({ fiyat: 2100, sepetteIndirim: 10 });
  const h = M.urunKanalHesabi(b, u, 'web', { fiyatTL: 2100 });
  assert.equal(h.fiyat, 189000);
  assert.equal(h.netKar, webKar({ fiyat: 1890, maliyet: 140000 }));
  const indirimsiz = M.urunKanalHesabi(b, u, 'web', { fiyatTL: 2100, sepetteIndirimUygula: false });
  assert.equal(indirimsiz.netKar, webKar({ fiyat: 2100, maliyet: 140000 }));
  // %30 sepette indirim: 1.470 TL → zarar → kilit
  const k = M.zararKontrolu(b, { ...u, sepetteIndirim: 30 }, 'web', 2100, { mevcutTL: 2100 });
  assert.equal(k.netKar, webKar({ fiyat: 1470, maliyet: 140000 }));
  assert.equal(k.riskli, webKar({ fiyat: 1470, maliyet: 140000 }) < 0);
});

await test('OPT01-WEB-06', 'Tek ve çok ürünlü sepet: müşteri kargosu her yerde aynı merkezi kuraldan (musteriKargoUcreti)', async () => {
  const ik = { urunler: { a: { id: 'a', marka: 'Q', kisaAd: 'A', fiyat: 1200, sku: 'A', sepetteIndirim: 0 }, b: { id: 'b', marka: 'Q', kisaAd: 'B', fiyat: 900, sku: 'B', sepetteIndirim: 0 } }, setler: {}, heroId: '', kargo: { ucret: MUSTERI_KARGO, ucretsizEsik: ESIK, kesimSaati: 14, teslimGun: [1, 3] }, whatsapp: '' };
  assert.equal(FY.sepetHesapla([{ tip: 'urun', id: 'a', adet: 1 }], ik).kargo, 99, 'tek ürün 1.200 TL');
  assert.equal(FY.sepetHesapla([{ tip: 'urun', id: 'a', adet: 1 }, { tip: 'urun', id: 'b', adet: 1 }], ik).kargo, 0, 'iki ürün 2.100 TL');
  assert.equal(FY.sepetHesapla([{ tip: 'urun', id: 'a', adet: 2 }], ik).kargo, 0, '2 × 1.200 TL');
  for (const t of [0, 1, 1998, 1998.99, 1999, 1999.01]) assert.equal(FY.musteriKargoUcreti(t, ik.kargo), t > 0 && t < ESIK ? 99 : 0, `${t}`);
  // Kodda eşik karşılaştırması yalnız merkezi kuralda kalmalı
  for (const d of ['src/lib/katalog.ts', 'src/components/UrunSayfasi.astro', 'src/components/KargoSayaci.astro', 'src/pages/urun-akisi.xml.ts', 'src/pages/llms.txt.ts', 'src/pages/yonetim/fiyatlar.astro']) {
    const k = fs.readFileSync(path.join(KOK, d), 'utf8');
    assert.ok(!/[<>]=?\s*[\w.?]*ucretsizEsik/.test(k), `${d}: eşik karşılaştırması merkezi kural dışında`);
  }
});

await test('OPT01-WEB-07', 'PayTR (kart) ve havale: kart kesintisi farkı bağımsız hesapla; oran girilmemişse hesap "kesin" değildir', async () => {
  const kart = M.urunKanalHesabi(baglam({ posBp: 300 }), urun(), 'web', { fiyatTL: 2500 });
  const havale = M.urunKanalHesabi(baglam({ posBp: 0 }), urun(), 'web', { fiyatTL: 2500 });
  assert.equal(kart.netKar, webKar({ fiyat: 2500, maliyet: 150000 }));
  assert.equal(havale.netKar, webKar({ fiyat: 2500, maliyet: 150000, posBp: 0 }));
  assert.equal(havale.netKar - kart.netKar, R((R((250000 * 300) / 10000) * 100) / 120));
  const b = baglam(); delete b.finans.onMuhasebe.posOranBp;
  const oransiz = M.urunKanalHesabi(b, urun(), 'web', { fiyatTL: 2500 });
  assert.ok(oransiz.eksikler.some((e) => /PayTR/.test(e)));
  assert.equal(oransiz.kesin, false);
});

await test('OPT01-WEB-08', 'Farklı KDV oranları (%20 / %10 / %1): KDV hariç gelir ve kâr bağımsız hesapla aynı', async () => {
  for (const kdv of [20, 10, 1]) {
    const h = M.urunKanalHesabi(baglam({ kdv }), urun(), 'web', { fiyatTL: 1800 });
    assert.equal(h.netKar, webKar({ fiyat: 1800, kdv, maliyet: 150000 }), `KDV %${kdv}`);
  }
});

await test('OPT01-WEB-09', 'Kupon sonrası zarar: 300 TL satıcı kuponu kârı zarara çevirir; kampanya hesabı müşteri kargosunu da bilir', async () => {
  const b = baglam({ maliyet: 140000 });
  const kupon = { ad: 'QA kupon', tur: 'kupon', indirimTur: 'tutar', deger: 30000, saticiPayiBp: 10000 };
  const { girdi } = K.kanalGirdisi(urun({ fiyat: 2100 }), 'web', b.finans, b.ayar, {}, b.webKargo);
  const once = K.kampanyaHesabi(210000, [], girdi);
  const sonra = K.kampanyaHesabi(210000, [kupon], girdi);
  assert.equal(once.netKar, webKar({ fiyat: 2100, maliyet: 140000 }));
  assert.equal(sonra.musteri, 180000);
  assert.equal(sonra.netKar, webKar({ fiyat: 1800, maliyet: 140000 }), 'kupon sonrası 1.800 TL: eşik altı, müşteri kargo öder');
  assert.ok(sonra.netKar < 0 && once.netKar > 0, `önce ${once.netKar}, sonra ${sonra.netKar}`);
});

await test('OPT01-TY-01', 'Trendyol baremi: 199 / 200 / 349 / 350 TL kargo ve kâr bağımsız hesapla aynı; başabaş bantlarla çözülür', async () => {
  const b = baglam({ maliyet: 12000, paketleme: 1200 });
  for (const fiyat of [150, 199, 200, 349, 350, 400]) {
    const h = M.urunKanalHesabi(b, urun(), 'trendyol', { fiyatTL: fiyat });
    assert.equal(h.netKar, tyKar({ fiyat, oranBp: 1500, hizmet: tyHizmet, paketDahil: 1200, maliyet: 12000 }), `${fiyat} TL`);
  }
  const beklenen = tara((p) => tyKar({ fiyat: p, oranBp: 1500, hizmet: tyHizmet, paketDahil: 1200, maliyet: 12000 }), 1, 3000);
  const h = M.urunKanalHesabi(b, urun(), 'trendyol', { fiyatTL: 400 });
  assert.equal(h.zararsiz.enDusuk, beklenen.enDusuk * 100);
  assert.equal(h.zararsiz.guvenliAlt, beklenen.guvenli * 100);
});

await test('OPT01-TY-02', 'Tarayıcıdaki canlı kâr sunucuyla aynı: paketlenen girdi (barem bant tablosu) her fiyatta aynı sonucu verir', async () => {
  const b = baglam({ maliyet: 12000, paketleme: 1200 });
  const { girdi } = K.kanalGirdisi(urun(), 'trendyol', b.finans, b.ayar, {});
  const paket = JSON.parse(JSON.stringify(H.girdiPaketle(girdi)));
  const acik = H.girdiAc(paket);
  for (let tl = 50; tl <= 1200; tl += 7) {
    const s = H.satisHesabi({ ...girdi, fiyat: tl * 100 });
    const i = H.satisHesabi({ ...acik, fiyat: tl * 100 });
    assert.equal(i.netKar, s.netKar, `${tl} TL`);
    assert.equal(i.hesabaYatan, s.hesabaYatan, `${tl} TL yatan`);
  }
  const web = K.kanalGirdisi(urun(), 'web', b.finans, b.ayar, {}, b.webKargo).girdi;
  const webAcik = H.girdiAc(JSON.parse(JSON.stringify(H.girdiPaketle(web))));
  for (const tl of [1000, 1998, 1999, 2500]) assert.equal(H.satisHesabi({ ...webAcik, fiyat: tl * 100 }).netKar, H.satisHesabi({ ...web, fiyat: tl * 100 }).netKar);
});

await test('OPT01-HB-01', 'Hepsiburada: eski/yeni komisyon ve kargo firması değişimi (Aras ↔ hepsiJET) kâra bağımsız hesapla aynı yansır', async () => {
  const aras = M.urunKanalHesabi(baglam({ hbFirma: 'aras' }), urun(), 'hepsiburada', { fiyatTL: 2400 });
  assert.equal(aras.netKar, hbKar({ fiyat: 2400, oranBp: 1200, kargoNet: ARAS_3, maliyet: 150000 }));
  const jet = M.urunKanalHesabi(baglam({ firmalar: { hepsiburada: 'hepsiJET' } }), urun(), 'hepsiburada', { fiyatTL: 2400 });
  assert.equal(jet.netKar, hbKar({ fiyat: 2400, oranBp: 1200, kargoNet: HEPSIJET_3, maliyet: 150000 }), 'son gerçek gönderinin firması esas');
  const yeniOran = M.urunKanalHesabi(baglam(), urun(), 'hepsiburada', { fiyatTL: 2400, degisiklik: { oranBp: 1800 } });
  assert.equal(yeniOran.netKar, hbKar({ fiyat: 2400, oranBp: 1800, kargoNet: ARAS_3, maliyet: 150000 }), 'kaydedilmek üzere olan oran');
  const yeniMaliyet = M.zararKontrolu(baglam(), urun(), 'hepsiburada', 2400, { degisiklik: { maliyet: 190000 } });
  assert.equal(yeniMaliyet.netKar, hbKar({ fiyat: 2400, oranBp: 1200, kargoNet: ARAS_3, maliyet: 190000 }));
  assert.equal(yeniMaliyet.riskli, true, 'yeni maliyetle zarar: kayıttan önce yakalanır');
});

await test('OPT01-EKSIK-01', 'Eksik alış maliyeti / tarifede olmayan desi: kâr "kesin" sayılmaz, kilit yalnız büyük düşüşü denetler', async () => {
  const b = baglam({ maliyet: null }); // null = alış maliyeti girilmemiş
  const h = M.urunKanalHesabi(b, urun(), 'web', { fiyatTL: 100 });
  assert.equal(h.netKar, undefined);
  assert.equal(h.kesin, false);
  assert.ok(h.eksikler.includes('alış maliyeti girilmemiş'));
  const k = M.zararKontrolu(b, urun(), 'web', 100, { mevcutTL: 2100 });
  assert.equal(k.tur, 'buyuk-dusus');
  assert.ok(k.dogrulanamadi);
  const k2 = M.zararKontrolu(b, urun(), 'web', 2000, { mevcutTL: 2100 });
  assert.equal(k2.riskli, false);
  assert.match(k2.dogrulanamadi, /maliyet/);
  const buyuk = M.urunKanalHesabi(baglam({ desi: 100, firmalar: { hepsiburada: 'hepsiJET' } }), urun(), 'hepsiburada', { fiyatTL: 2400 });
  assert.equal(buyuk.netKar, undefined, 'hepsiJET 60 desi üstünü taşımaz: sahte 0 TL kargo yok');
  assert.ok(buyuk.eksikler.some((e) => /tarifesinde/.test(e)));
  assert.equal(buyuk.zararsiz.guvenliAlt, undefined);
  const paketsiz = M.urunKanalHesabi(baglam({ paketleme: null }), urun(), 'web', { fiyatTL: 2500 });
  assert.ok(paketsiz.eksikler.some((e) => /paketleme/.test(e)));
});

await test('OPT01-KILIT-01', 'İstisna yalnız onay + gerekçe ile: gerekçesiz onay hata, gerekçeli onay geçmiş kaydı üretir', async () => {
  const fd = (o) => { const f = new FormData(); for (const [a, d] of Object.entries(o)) f.set(a, d); return f; };
  assert.deepEqual(M.zararOnayiOku(fd({})), { onay: false });
  assert.match(M.zararOnayiOku(fd({ zararinaOnay: 'on', zararGerekce: 'kısa' })).hata, /gerekçe/);
  assert.equal(M.zararOnayiOku(fd({ zararinaOnay: 'on', zararGerekce: '  stok eritme kampanyası  ' })).gerekce, 'stok eritme kampanyası');
  const b = baglam();
  const k = M.zararKontrolu(b, urun(), 'web', ESIK, { mevcutTL: 2100 });
  const riskli = [{ ad: 'QA Tencere', u: urun(), k }];
  assert.ok(M.kilitKarari(riskli, { onay: false }, 'test').hata.at(-1).includes('gerekçe'));
  const karar = M.kilitKarari(riskli, { onay: true, gerekce: 'stok eritme kampanyası' }, 'test', 'yonetici');
  assert.equal(karar.hata, undefined);
  assert.equal(karar.kayitlar[0].fiyat, ESIK * 100);
  assert.equal(karar.kayitlar[0].tur, 'zarar');
  assert.equal(karar.kayitlar[0].netKar, webKar({ fiyat: ESIK, maliyet: 150000 }));
  // Geçmişe yazılır ve okunur (yerel geçici kayıt; canlıya dokunmaz)
  await FD.fiyatOnaylariniKaydet(karar.kayitlar);
  const f = await FD.finansOku();
  assert.equal(f.fiyatOnaylari.length, 1);
  assert.equal(f.fiyatOnaylari[0].gerekce, 'stok eritme kampanyası');
  assert.equal(f.fiyatOnaylari[0].kaydeden, 'yonetici');
  assert.ok(f.fiyatOnaylari[0].an);
});

await test('OPT01-KILIT-02', 'Güvenlik kontrolü: net kâr verilirse karar o fiyattaki kâra göre; eski içe aktarma (kanalFiyat) aynı işlevi verir', async () => {
  assert.equal(KF.fiyatGuvenlikKontrolu, M.fiyatGuvenlikKontrolu);
  assert.equal(M.fiyatGuvenlikKontrolu({ hedefTL: 2000, maliyetKurus: 150000, netKarKurus: -500 }).tur, 'zarar');
  assert.equal(M.fiyatGuvenlikKontrolu({ hedefTL: 2000, maliyetKurus: 150000, basaBasKurus: 210000, netKarKurus: 100 }).riskli, false, 'kâr varsa başabaş bilgisi kilitlemez');
  assert.equal(M.fiyatGuvenlikKontrolu({ hedefTL: 1400, maliyetKurus: 150000 }).tur, 'maliyet-alti');
  assert.equal(M.fiyatGuvenlikKontrolu({ hedefTL: 900, mevcutTL: 2000 }).tur, 'buyuk-dusus');
});

await test('OPT01-YOL-01', 'Tüm sunucu fiyat kayıt yolları ortak kilidi kullanır; fiyat ekranının tarayıcı hesabı kendi formülünü taşımaz', async () => {
  const yollar = {
    'src/pages/yonetim/fiyatlar.astro': /zararKontrolu\(/,
    'src/pages/yonetim/urunler/index.astro': /zararKontrolu\(/,
    'src/pages/yonetim/urunler/[id].astro': /zararKontrolu\(/,
    'src/pages/yonetim/urunler/toplu.astro': /zararKontrolu\(/,
    'src/pages/yonetim/kanallar/ilanlar/yeni/trendyol.astro': /zararKontrolu\(/,
    'src/pages/yonetim/kanallar/ilanlar/yeni/hepsiburada.astro': /zararKontrolu\(/,
    'src/lib/kanalPanel.ts': /zararKontrolu\(/,
    'src/lib/kanalFiyat.ts': /zararKontrolu\(/,
  };
  for (const [d, re] of Object.entries(yollar)) assert.match(fs.readFileSync(path.join(KOK, d), 'utf8'), re, d);
  const fiyatlar = fs.readFileSync(path.join(KOK, 'src/pages/yonetim/fiyatlar.astro'), 'utf8');
  assert.ok(!/zararinaOnay = f\.get\('zararinaOnay'\) === 'on'/.test(fiyatlar), 'gerekçesiz onay kutusu kalmamalı');
  assert.match(fiyatlar, /kampanyaHesabi\(fiyat, kampanyalar/, 'tarayıcı ortak kampanya hesabını çağırır');
  assert.match(fs.readFileSync(path.join(KOK, 'src/lib/kampanyaHesabi.ts'), 'utf8'), /\bsatisHesabi\(/, 'kampanya hesabı ortak satisHesabi kullanır');
  assert.ok(!/const musteriKargo = webTL >=/.test(fiyatlar), 'tarayıcıda ayrı web formülü kalmamalı');
  const hesaplayici = fs.readFileSync(path.join(KOK, 'src/pages/yonetim/fiyatlar/hepsiburada/hesaplayici.astro'), 'utf8');
  assert.match(hesaplayici, /kanalGirdisi\(secili, 'hepsiburada'/, 'HB hesaplayıcı ortak girdiyle (paketleme dahil)');
  assert.match(hesaplayici, /kanalKargoFirmasi\('hepsiburada', sonFirmalar/, 'HB hesaplayıcı son gerçek kargo firmasıyla');
});

await test('OPT01-HB-02', 'HB hesaplayıcı girdisi fiyat tablosuyla aynı: paketleme ve son kargo firması dahil', async () => {
  const b = baglam({ firmalar: { hepsiburada: 'hepsiJET' } });
  const g = K.kanalGirdisi(urun(), 'hepsiburada', b.finans, b.ayar, b.firmalar, undefined, { maliyet: 150000, desi: 3, oranBp: 1200, kdv: 20 }).girdi;
  assert.equal(g.kargoFirmasi, 'hepsijet');
  assert.equal(g.paketleme, 5000);
  assert.equal(H.satisHesabi({ ...g, fiyat: 240000 }).netKar, hbKar({ fiyat: 2400, oranBp: 1200, kargoNet: HEPSIJET_3, maliyet: 150000 }));
});

await test('OPT01-HIZ-01', 'Hız: 1.000 ürün × 3 kanal (kâr + başabaş aralıkları + hedef fiyat) 4 sn altında (Fiyatlandırma tablosu)', async () => {
  const b = baglam({ maliyet: 12000, paketleme: 1200 });
  const t0 = performance.now();
  for (let i = 0; i < 1000; i++) for (const kanal of ['web', 'trendyol', 'hepsiburada']) M.urunKanalHesabi(b, urun({ fiyat: 300 + i }), kanal, { fiyatTL: 300 + i, hedefMarj: 0.1 });
  const ms = performance.now() - t0;
  console.log(`        1.000 ürün × 3 kanal: ${Math.round(ms)} ms`);
  assert.ok(ms < 4000, `${Math.round(ms)} ms`);
});

await test('STAB01-KOM-01', 'Trendyol eski/yeni komisyon kâr farkı ortak motorla hesaplanır; geçmiş siparişe yeni komisyon geriye dönük basılmaz', async () => {
  const b = baglam({ maliyet: 800000, desi: 10, tyOran: 1200, paketleme: 6000 });
  const u = urun({ fiyat: 12999 });
  b.ayar.kanallar.trendyol.urunler.u1.ozelFiyat = 12999;
  b.ayar.kanallar.trendyol.urunler.u1.komisyonOncekiBp = 360;
  b.ayar.kanallar.trendyol.urunler.u1.komisyonDegisim = '2026-12-06T08:01:13.805Z';
  const yeni = M.urunKanalHesabi(b, u, 'trendyol', { hedefMarj: 0.10 });
  const eski = M.urunKanalHesabi(b, u, 'trendyol', { degisiklik: { oranBp: 360 }, hedefMarj: 0.10 });
  assert.ok(eski.netKar > yeni.netKar, `eski kâr (${eski.netKar}) > yeni kâr (${yeni.netKar}) olmalı`);
  const dhl10 = (await yukle('/src/lib/kargoTarife.ts')).kargoTahmini({ kanal: 'trendyol', firma: 'dhl', desi: 10, tutar: 1299900 }).net;
  const beklenenKayip = R((R((1299900 * 1200) / 10000) * 100) / 120) - R((R((1299900 * 360) / 10000) * 100) / 120);
  assert.ok(dhl10 > 0);
  assert.equal(eski.netKar - yeni.netKar, beklenenKayip, 'kâr kaybı bağımsız KDV hariç komisyon farkına eşit');

  // Geçmiş sipariş koruması: komisyonDegisim'den ÖNCE verilmiş siparişe (kalemde komisyon gelmese bile) yeni %12 oran basılmaz
  const magaza = { urunler: [{ ...u, id: 'u1', sku: 'TY-QA-1' }] };
  b.ayar.eslesmeler['TYQA1'] = 'u1';
  const gecmisSiparis = {
    kanal: 'trendyol', anahtar: 'pkt-eski', siparisNo: '11910834961', paketNo: 'pkt-eski',
    tarih: '2026-12-05T22:07:36.992Z', durum: 'yeni', hamDurum: 'Created', toplam: 1299900,
    kalemler: [{ satirId: '1', stokKodu: 'TY-QA-1', ad: 'QA Tencere', adet: 1, tutar: 1299900, durum: 'yeni' }],
  };
  const r1 = P.birlestir([gecmisSiparis], new Map(), magaza, b.ayar, 'excel', '2026-12-06T10:00:00.000Z');
  assert.equal(r1.kayitlar[0].kalemler[0].komisyonBp, undefined, 'komisyon değişiminden önceki siparişe yeni komisyon basılamaz');

  // Zaten satış anında %3,60 ile kaydedilmiş sipariş sonraki senkronlarda asla %12 ile ezilmez
  const kayitliEski = {
    ...gecmisSiparis,
    kalemler: [{ ...gecmisSiparis.kalemler[0], komisyonBp: 360 }],
  };
  const r2 = P.birlestir([kayitliEski], new Map(), magaza, b.ayar, 'api', '2026-12-05T22:08:00.000Z');
  assert.equal(r2.kayitlar[0].kalemler[0].komisyonBp, 360);
  const mevcutMap = new Map(r2.kayitlar.map((x) => [x.id, x]));
  const r3 = P.birlestir([{ ...gecmisSiparis, durum: 'teslim-edildi', hamDurum: 'Delivered', kalemler: [{ ...gecmisSiparis.kalemler[0], durum: 'teslim-edildi', komisyonBp: 1200 }] }], mevcutMap, magaza, b.ayar, 'api', '2026-12-07T09:00:00.000Z');
  assert.equal(r3.kayitlar[0].kalemler[0].komisyonBp, 360, 'kanal kaynağındaki satış anı komisyonu teslimde değişmez');
});

await test('STAB01-KOM-02', 'HB hesaplayıcı varsayılan fiyatı kanal özel/okunan fiyatından alır; Fiyatlandırma zarar ile hedef altı süzgecini ayırır', async () => {
  const hesaplayici = fs.readFileSync(path.join(KOK, 'src/pages/yonetim/fiyatlar/hepsiburada/hesaplayici.astro'), 'utf8');
  assert.ok(!/const varsayilanHedefTL = secili \? kanalHedefFiyati\(secili, hbKanal\)\.hedef/.test(hesaplayici), 'HB hesaplayıcı ozelFiyat/kanalFiyatı atlayıp web hedef fiyatına düşmemeli');
  const fiyatlar = fs.readFileSync(path.join(KOK, 'src/pages/yonetim/fiyatlar.astro'), 'utf8');
  assert.match(fiyatlar, /hedef-alti/, 'hedef altı süzgeci bulunmalı');
  assert.match(fiyatlar, /'komisyon'/, 'komisyonu değişen süzgeci bulunmalı');
});

await bitir('opt01-fiyat-motoru');
