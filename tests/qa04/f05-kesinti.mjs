/**
 * Denetim F-05 — Trendyol'un siparişe bağlı olmayan kesintileri (TY-K: reklam, ceza…) faaliyet kârından düşülür
 * (muhasebe kararı 04.12.2026). Finans Özeti / Kârlılık / Excel / vergi tahmini ile Günlük çetele AYNI tutarı kullanır.
 * Çalıştırma: node tests/qa04/f05-kesinti.mjs
 */
import { test, bitir, yukle, assert } from './_ortam.mjs';

const F = await yukle('/src/lib/finans.ts');
const D = await yukle('/src/lib/satisDefteri.ts');
const O = await yukle('/src/lib/onMuhasebe.ts');
const G = await yukle('/src/lib/gelirVergisi.ts');
const P = await yukle('/src/lib/finansPanel.ts');

const magaza = { urunler: [{ id: 'z1', marka: 'Genel', kisaAd: 'Zigon', kategoriler: [], sku: 'ALH-ZIG-5234-CVZ' }], setler: [] };
const finansYap = (ek = {}) => F.FinansSema.parse({
  belgeler: [], giderler: [], trendyol: [], olaylar: [],
  maliyetGecmisi: { z1: [{ an: '2026-01-01T00:00:00Z', maliyet: 68182 }] },
  hbUrunler: { z1: { kategori: 'elle', desi: 24, kdv: 10, maliyet: 68182, paketleme: 8000 } },
  ...ek,
});
const ty = (siparisNo, tarih, tutar) => ({
  id: 'trendyol-' + siparisNo, kanal: 'trendyol', siparisNo, tarih, durum: 'teslim-edildi', hamDurum: '', toplam: tutar, kargoFirma: 'DHL eCommerce Marketplace',
  kalemler: [{ anahtar: 'k0', urunId: 'z1', ad: 'Zigon', adet: 1, tutar, komisyonBp: 440, kdvOrani: 10, stok: 'dusuldu', dusulen: 1, eksik: 0, durum: 'teslim-edildi' }],
  kaynak: 'api', stokDisi: false, ilkAktarim: tarih, sonAktarim: tarih, gecmis: [],
});
// 12.12'de 1.200 TL (KDV dahil) reklam kesintisi = 1.000 TL KDV hariç
const kesintili = () => finansYap({ trendyol: [{ id: 'TY-K-REKLAM1', tarih: '2026-12-12', brut: 0, indirim: 0, iade: 0, komisyon: 0, hizmet: 0, kargo: 0, diger: 120000, stopaj: 0 }] });
const py = [ty('2700', '2026-12-02T12:00:00Z', 270000)];
const defter = (f) => D.satisDefteri({ webSiparisleri: [], pazaryeriSiparisleri: py, magaza, finans: f, kanalDurumuBul: () => 'canli' });

await test('QA04-F05-01', 'Sipariş dışı kesinti faaliyet kârından KDV hariç düşülür; ürün satış kârı değişmez', async () => {
  const f = kesintili(); const d = defter(f);
  const k = O.tySiparisDisiKesinti(f, '2026-12-01', '2026-12-31', O.tyBilinenSiparisler(py));
  assert.equal(k, 100000);
  const o = D.faaliyetOzeti(d, f.giderler, '2026-12-01', '2026-12-31', k);
  assert.equal(o.netKar, 115808, 'ürün satış kârı aynı');
  assert.equal(o.faaliyetGideri, 100000, 'Giderler satırında görünür');
  assert.equal(o.faaliyetKari, 115808 - 100000);
  const disari = D.faaliyetOzeti(d, f.giderler, '2026-11-01', '2026-11-30', O.tySiparisDisiKesinti(f, '2026-11-01', '2026-11-30', O.tyBilinenSiparisler(py)));
  assert.equal(disari.siparisDisiKesinti, 0, 'dönem dışındaki kesinti düşülmez');
});
await test('QA04-F05-02', 'Çetele ile aynı tutar: çetelenin "Trendyol sipariş dışı kesinti" satırları toplamı = faaliyet özetindeki kesinti', async () => {
  const f = kesintili(); const d = defter(f);
  const cetele = O.ceteleHareketleri(f, d, '2026-12-01', '2026-12-31', O.tyBilinenSiparisler(py)).filter((x) => x.tur === 'pazaryeri-kesinti').reduce((t, x) => t - x.kar, 0);
  assert.equal(cetele, O.tySiparisDisiKesinti(f, '2026-12-01', '2026-12-31', O.tyBilinenSiparisler(py)));
});
await test('QA04-F05-03', 'Finans Özeti (donemKari) ve gelir vergisi tahmini kesintiyi düşer; kesinti yoksa sonuç eskisiyle aynı', async () => {
  const f = kesintili(); const d = defter(f);
  const kar = P.donemKari(f, d, '2026-12-01', '2026-12-31');
  assert.equal(kar.faaliyetKari, 15808);
  const v = G.gelirVergisiTahmini(f, d, '2026-12-01', '2026-12-31');
  const vEski = G.gelirVergisiTahmini(finansYap(), defter(finansYap()), '2026-12-01', '2026-12-31');
  assert.ok((v.donemVergisi ?? 0) <= (vEski.donemVergisi ?? 0), 'gider vergi tahminini artırmaz');
  const bos = P.donemKari(finansYap(), defter(finansYap()), '2026-12-01', '2026-12-31');
  assert.equal(bos.faaliyetKari, 115808, 'kesinti yokken değişiklik yok');
});
await test('QA04-F05-04', 'Toplu kargo faturasının siparişe dağıtılan kısmı ikinci kez düşülmez (yalnız dağıtılamayan iade kargosu)', async () => {
  const f = finansYap({
    trendyol: [{ id: 'TY-K-SERI1', tarih: '2026-12-08', brut: 0, indirim: 0, iade: 0, komisyon: 0, hizmet: 0, kargo: 53000, diger: 0, stopaj: 0 }],
    tyKargoFaturalari: { SERI1: { cekim: '2026-12-08T10:00:00Z', faturaToplami: 53000, kdvDahil: true, kalemler: [
      { siparisNo: '2700', parcelId: '1', tur: 'gonderi', tutar: 48000, desi: 18 }, { siparisNo: '5555', parcelId: '2', tur: 'iade', tutar: 5000, desi: 2 }] } },
  });
  assert.equal(O.tySiparisDisiKesinti(f, '2026-12-01', '2026-12-31', O.tyBilinenSiparisler(py)), Math.round(5000 / 1.2));
});

await bitir('qa04-f05-kesinti');
