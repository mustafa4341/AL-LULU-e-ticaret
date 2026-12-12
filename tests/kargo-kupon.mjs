import assert from 'node:assert/strict';
import { sepetHesapla } from '../src/lib/fiyat.ts';

const katalog = {
  kargo: { ucret: 149, ucretsizEsik: 1999 },
  urunler: { tava: { id: 'tava', fiyat: 1999, sepetteIndirim: 0 }, kap: { id: 'kap', fiyat: 999 } },
  setler: { ikili: { id: 'ikili', kalemler: [{ urunId: 'tava', adet: 1 }, { urunId: 'kap', adet: 1 }], fiyat: 2799, ayriAyri: 2998 } },
};
const kupon = { aktif: true, kod: 'TEST5', oran: 5, urunId: 'tava' };
const tek = { tip: 'urun', id: 'tava', adet: 1 };
const set = { tip: 'set', id: 'ikili', adet: 1 };
const hesap = (kalemler) => sepetHesapla(kalemler, katalog, kupon);
assert.equal(hesap([tek]).toplam, 1899);
assert.equal(hesap([tek]).kargoyaKalan, 0);
assert.equal(hesap([{ ...tek, id: 'kap' }]).toplam, 1148);
assert.equal(sepetHesapla([tek], katalog, { ...kupon, aktif: false }).toplam, 1999);
assert.equal(hesap([set]).kuponIndirimi, 0);
assert.equal(hesap([tek, set]).toplam, 1899 + 2799);
console.log('PASS Kupon ücretsiz kargoyu korur, setlere ve diğer ürünlere uygulanmaz.');
katalog.urunler.tava.sepetteIndirim = 10;
const o = hesap([{ ...tek, adet: 2 }]);
assert.equal(o.kuponIndirimi, 180);
assert.equal(o.sepetIndirimi, 580);
assert.equal(o.satirlar[0].kuponKodu, kupon.kod);
assert.equal(o.toplam, 3418);
console.log('PASS Ürün başına kupon, mevcut indirim düşüldükten sonra bir kez uygulanır.');
