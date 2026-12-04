/**
 * QA-04 §9.3 — Finans hesaplarının özellik tabanlı (çok girdili) sınanması. Beklenen değerler test edilen fonksiyonla ÜRETİLMEZ:
 * her özellik iki çalıştırma arasındaki FARKI bağımsız kurala göre kontrol eder (ör. maliyet Δ artarsa kâr tam Δ·adet azalır).
 * Tohum: QA04_TOHUM (varsayılan 20261204). Sentetik veri; canlıya dokunmaz.  Çalıştırma: node tests/qa04/finans-ozellik.mjs
 */
import { test, bitir, yukle, assert, uretici, TOHUM } from './_ortam.mjs';

const finansMod = await yukle('/src/lib/finans.ts');
const { satisDefteri, defterToplami, faaliyetOzeti } = await yukle('/src/lib/satisDefteri.ts');
const TUR = 400; // her özellik için rastgele örnek sayısı

const magaza = { urunler: [{ id: 'u1', marka: 'QA', kisaAd: 'Ürün 1', kategoriler: [] }, { id: 'u2', marka: 'QA', kisaAd: 'Ürün 2', kategoriler: [] }], setler: [] };
const finansYap = ({ m1 = 100000, m2 = 50000, kdv = 20, ekstre = [], giderler = [] } = {}) => finansMod.FinansSema.parse({
  belgeler: [], giderler, trendyol: ekstre, olaylar: [],
  maliyetGecmisi: { u1: [{ an: '2026-01-01T00:00:00Z', maliyet: m1 }], u2: [{ an: '2026-01-01T00:00:00Z', maliyet: m2 }] },
  hbUrunler: { u1: { kategori: 'elle', desi: 3, kdv, maliyet: m1, paketleme: 4000 }, u2: { kategori: 'elle', desi: 2, kdv, maliyet: m2, paketleme: 2000 } },
});
const tySiparis = (no, kalemler, kdv) => ({
  id: 'ty-' + no, kanal: 'trendyol', siparisNo: no, tarih: '2026-11-10T09:00:00Z', durum: 'teslim-edildi', hamDurum: '',
  toplam: kalemler.reduce((t, k) => t + k.tutar, 0),
  kalemler: kalemler.map((k, i) => ({ anahtar: no + '-' + i, stok: 'dusuldu', dusulen: k.adet, eksik: 0, durum: 'teslim-edildi', kdvOrani: kdv, ...k })),
  kaynak: 'api', stokDisi: false, ilkAktarim: '2026-11-10', sonAktarim: '2026-11-10', gecmis: [],
});
const ekstreSatiri = (no, brut, { komisyon, hizmet, kargo, stopaj, indirim = 0 }) => ({ id: 'TY-' + no, tarih: '2026-11-10', brut, indirim, iade: 0, komisyon, hizmet, kargo, diger: 0, stopaj });
const defter = (finans, siparisler) => satisDefteri({ webSiparisleri: [], pazaryeriSiparisleri: siparisler, magaza, kanalDurumuBul: () => 'canli', finans });
/** Rastgele tek kalemli, ekstresi gelmiş (kesin) Trendyol satışı */
function senaryo(g) {
  const adet = g.tam(1, 4);
  const kdv = g.sec([10, 20]);
  const tutar = g.tam(20_000, 3_000_000) * adet;
  const kesinti = { komisyon: Math.round(tutar * g.tam(30, 250) / 1000), hizmet: g.sec([0, 1319]), kargo: g.tam(0, 60_000), stopaj: Math.round(tutar / (1 + kdv / 100) / 100) };
  return { adet, kdv, tutar, kesinti, maliyet: g.tam(1_000, 2_000_000) };
}
const tekSatir = (s, ek = {}) => {
  const x = { ...s, ...ek, kesinti: { ...s.kesinti, ...(ek.kesinti ?? {}) } };
  const d = defter(finansYap({ m1: x.maliyet, kdv: x.kdv, ekstre: [ekstreSatiri('9001', x.tutar, x.kesinti)] }), [tySiparis('9001', [{ urunId: 'u1', ad: 'Ürün 1', adet: x.adet, tutar: x.tutar }], x.kdv)]);
  assert.equal(d.length, 1, 'tek satır');
  return d[0];
};

await test('QA04-FIN-PROP-01', `Maliyet Δ artarsa (diğerleri sabit) net kâr TAM Δ×adet azalır; hiçbir zaman artmaz (tohum ${TOHUM}, ${TUR} örnek)`, async () => {
  const g = uretici(TOHUM);
  for (let i = 0; i < TUR; i++) {
    const s = senaryo(g); const delta = g.tam(1, 500_000);
    const a = tekSatir(s); const b = tekSatir(s, { maliyet: s.maliyet + delta });
    assert.equal(a.durum, 'kesin', `#${i} ekstreli satış kesin`);
    assert.equal(a.netKar - b.netKar, delta * s.adet, `#${i}`);
    assert.equal(b.hakedis, a.hakedis, `#${i} maliyet hakedişi değiştirmez`);
  }
});

await test('QA04-FIN-PROP-02', 'Stopaj tek başına ürün satış kârını DEĞİŞTİRMEZ; hakediş tam stopaj farkı kadar değişir', async () => {
  const g = uretici(TOHUM + 1);
  for (let i = 0; i < TUR; i++) {
    const s = senaryo(g); const yeni = s.kesinti.stopaj + g.tam(1, 50_000);
    const a = tekSatir(s); const b = tekSatir(s, { kesinti: { stopaj: yeni } });
    assert.equal(b.netKar, a.netKar, `#${i} kâr`);
    assert.equal(a.hakedis - b.hakedis, yeni - s.kesinti.stopaj, `#${i} hakediş`);
  }
});

await test('QA04-FIN-PROP-03', 'Komisyon/kargo kesintisi artarsa kâr artmaz; azalış KDV hariç kesinti kadardır (±1 kuruş yuvarlama)', async () => {
  const g = uretici(TOHUM + 2);
  for (let i = 0; i < TUR; i++) {
    const s = senaryo(g); const alan = g.sec(['komisyon', 'kargo']); const delta = g.tam(1, 100_000);
    const a = tekSatir(s); const b = tekSatir(s, { kesinti: { [alan]: s.kesinti[alan] + delta } });
    assert.ok(b.netKar <= a.netKar, `#${i} kâr artmamalı`);
    assert.ok(Math.abs((a.netKar - b.netKar) - delta / 1.2) <= 1, `#${i} ${alan}: ${a.netKar - b.netKar} ≈ ${delta / 1.2}`);
    assert.equal(a.hakedis - b.hakedis, delta, `#${i} hakediş kesintinin KDV dahil tutarı kadar azalır`);
  }
});

await test('QA04-FIN-PROP-04', 'Satıcı indirimi artarsa (müşteri daha az öder, kesintiler sabit) kâr ARTMAZ', async () => {
  const g = uretici(TOHUM + 3);
  for (let i = 0; i < TUR; i++) {
    const s = senaryo(g); const ind = Math.min(s.tutar - 100, g.tam(1, 500_000));
    const a = tekSatir(s); const b = tekSatir(s, { tutar: s.tutar - ind });
    assert.ok(b.netKar <= a.netKar, `#${i}: ${b.netKar} > ${a.netKar}`);
  }
});

await test('QA04-FIN-PROP-05', 'Çok siparişli, çok kalemli rastgele defterde: toplam kâr = satır kârları toplamı; kesinti dağıtımı sipariş kesintisine eşit', async () => {
  const g = uretici(TOHUM + 4);
  for (let tur = 0; tur < 40; tur++) {
    const kdv = g.sec([10, 20]); const siparisler = []; const ekstre = [];
    for (let j = 0; j < g.tam(1, 12); j++) {
      const no = String(10_000 + j);
      const kalemler = [{ urunId: 'u1', ad: 'Ürün 1', adet: g.tam(1, 3), tutar: g.tam(10_000, 900_000) }];
      if (g.r() < 0.5) kalemler.push({ urunId: 'u2', ad: 'Ürün 2', adet: g.tam(1, 2), tutar: g.tam(5_000, 300_000) });
      const brut = kalemler.reduce((t, k) => t + k.tutar, 0);
      const k = { komisyon: g.tam(0, Math.round(brut / 5)), hizmet: g.sec([0, 1319]), kargo: g.tam(0, 50_000), stopaj: Math.round(brut / 120) };
      siparisler.push(tySiparis(no, kalemler, kdv)); ekstre.push(ekstreSatiri(no, brut, k));
    }
    const d = defter(finansYap({ kdv, ekstre }), siparisler);
    const t = defterToplami(d);
    assert.equal(t.netKar, d.reduce((s, r) => s + (r.netKar ?? 0), 0), `tur ${tur} kâr toplamı`);
    for (const e of ekstre) {
      const satirlar = d.filter((r) => 'TY-' + r.siparisNo === e.id);
      assert.equal(satirlar.reduce((s, r) => s + r.komisyon, 0), e.komisyon, `tur ${tur} ${e.id} komisyon bir kez dağıtılır`);
      assert.equal(satirlar.reduce((s, r) => s + r.kargo, 0), e.kargo, `tur ${tur} ${e.id} kargo bir kez dağıtılır`);
      assert.equal(satirlar.reduce((s, r) => s + r.stopaj, 0), e.stopaj, `tur ${tur} ${e.id} stopaj bir kez dağıtılır`);
    }
  }
});

await test('QA04-FIN-PROP-06', 'Faaliyet kârı: reklam gideri tam KDV hariç tutarı kadar düşer; ürün alımı ve stopaj faaliyet gideri DEĞİLDİR (iki kez düşülmez)', async () => {
  const g = uretici(TOHUM + 5);
  for (let i = 0; i < 100; i++) {
    const s = senaryo(g);
    const d = defter(finansYap({ m1: s.maliyet, kdv: s.kdv, ekstre: [ekstreSatiri('9001', s.tutar, s.kesinti)] }), [tySiparis('9001', [{ urunId: 'u1', ad: 'Ürün 1', adet: s.adet, tutar: s.tutar }], s.kdv)]);
    const reklam = g.tam(100, 200_000); const kdv = Math.round(reklam / 6);
    const temel = faaliyetOzeti(d, [], '2026-11-01', '2026-11-30');
    const ozet = faaliyetOzeti(d, [
      { id: 'g1', tarih: '2026-11-12', kategori: 'reklam', tutar: reklam, kdv, not: 'r' },
      { id: 'g2', tarih: '2026-11-12', kategori: 'stok', tutar: g.tam(1, 900_000), not: 'ürün alımı' },
    ], '2026-11-01', '2026-11-30');
    assert.equal(temel.faaliyetKari - ozet.faaliyetKari, reklam - kdv, `#${i} reklam`);
    assert.equal(ozet.netKar, temel.netKar, `#${i} ürün satış kârı giderden etkilenmez`);
  }
});

await bitir('finans-ozellik');
