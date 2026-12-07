/**
 * OPT-04 / P1-3 — Fiyat karar desteği (07.12.2026). Beklenen değerler bağımsız tam sayı hesabından ve kaba kuvvetten gelir.
 * Kurallar yalnız hesaplar: hiçbir fiyat/komisyon/firma değişmez, öneri yalnız kutuyu doldurur. Dış ağ yok, canlı veri yok.
 * Çalıştırma: node tests/opt/karar-destegi.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { test, bitir, yukle, assert, KOK } from '../qa04/_ortam.mjs';

const KD = await yukle('/src/lib/kararDestegi.ts');
const F = await yukle('/src/lib/finans.ts');
const P = await yukle('/src/lib/pazaryeri.ts');
const { BOS_URUN } = await yukle('/src/lib/yonetimUrun.ts');
const tyHizmet = (await yukle('/src/lib/kargoTarife.ts')).tyHizmetBedeli();
const R = Math.round;

const urun = { ...structuredClone(BOS_URUN), id: 'u1', durum: 'yayinda', marka: 'QA', ad: 'Tava', kisaAd: 'Tava', kategoriler: ['tava'], fiyat: 900 };
function baglam() {
  const finans = F.FinansSema.parse({ belgeler: [], giderler: [], trendyol: [], olaylar: [], hbUrunler: { u1: { kategori: 'elle', oranBp: 1200, desi: 3, kdv: 20, maliyet: 15000, paketleme: 1200 } } });
  finans.onMuhasebe.posOranBp = 300; finans.onMuhasebe.posVergi = 'kdv-dahil'; finans.onMuhasebe.tyKargoFirmasi = 'dhl'; finans.hbAyar.kargoFirmasi = 'aras';
  const ayar = P.bosAyarlar();
  ayar.kanallar.trendyol.urunler.u1 = { kod: 'TY-1', satista: true, fiyatTakip: false, komisyonBp: 1500, ozelFiyat: 400 };
  ayar.kanallar.hepsiburada.urunler.u1 = { kod: 'HB-1', satista: true, fiyatTakip: false, ozelFiyat: 450 };
  return { finans, ayar, firmalar: {}, webKargo: { ucret: 99, ucretsizEsik: 1999 } };
}
// Bağımsız Trendyol kârı (400 TL > 350 TL: barem yok, desi tarifesi): KDV dahil komisyon + hizmet + kargo + paketleme + alış
const TY3 = { dhl: 11099, aras: 10084, tex: 10020 };
const tyKar = (fiyatTL, kargo, oranBp = 1500) => {
  const f = fiyatTL * 100;
  return R((f * 100) / 120) - R((R((f * oranBp) / 10000) * 100) / 120) - kargo - tyHizmet - R((1200 * 100) / 120) - 15000;
};

await test('OPT04-KD-01', 'Kargo firması karşılaştırması: kanalın anlaşmalı firmaları, bağımsız hesapla aynı kâr ve fark; web’de karşılaştırma yok', async () => {
  const l = KD.kargoKarsilastirmasi(baglam(), urun, 'trendyol', 40000);
  const bul = (k) => l.find((x) => x.firma === k);
  for (const [k, kargo] of Object.entries(TY3)) assert.equal(bul(k).netKar, tyKar(400, kargo), k);
  assert.equal(bul('dhl').mevcut, true, 'işletmenin anlaşmalı firması DHL');
  assert.equal(bul('tex').fark, tyKar(400, TY3.tex) - tyKar(400, TY3.dhl));
  for (let i = 1; i < l.length; i++) assert.ok((l[i - 1].netKar ?? -1e12) >= (l[i].netKar ?? -1e12), 'kârdan sıralı');
  assert.deepEqual(KD.kargoKarsilastirmasi(baglam(), urun, 'web', 90000), [], 'web kargo anlaşması yok: karşılaştırma yapılmaz');
});

await test('OPT04-KD-02', 'Komisyon ±1/±3 puan: birim kâr ve fark bağımsız hesapla aynı', async () => {
  const l = KD.komisyonEtkisi(baglam(), urun, 'trendyol', 40000);
  for (const x of l) {
    assert.equal(x.netKar, tyKar(400, TY3.dhl, 1500 + x.degisimBp), `${x.degisimBp}`);
    assert.equal(x.fark, tyKar(400, TY3.dhl, 1500 + x.degisimBp) - tyKar(400, TY3.dhl));
  }
  assert.deepEqual(l.map((x) => x.oranBp), [1200, 1400, 1600, 1800]);
});

await test('OPT04-KD-03', 'Hedef TL kâr / hedef marj fiyatı kaba kuvvetle aynı (güvenli: bu fiyat ve üstü hep tutturur)', async () => {
  const h = KD.hedefFiyatlari(baglam(), urun, 'trendyol', { tlKurus: 5000, marj: 0.15 });
  const kar = (p) => tyKar(p, p * 100 < 20000 ? 8958 : p * 100 < 35000 ? 9499 : TY3.dhl);
  let guvenliTL; for (let p = 3000; p >= 1; p--) { if (kar(p) < 5000) break; guvenliTL = p; }
  assert.equal(h.tl, guvenliTL * 100);
  const marj = (p) => kar(p) / R((p * 100 * 100) / 120);
  let guvenliMarj; for (let p = 3000; p >= 1; p--) { if (marj(p) < 0.15) break; guvenliMarj = p; }
  assert.equal(h.marj, guvenliMarj * 100);
});

await test('OPT04-KD-04', 'Fiyat değişikliği adet çarpanı = eski birim kâr / yeni birim kâr; yeni kâr ≤ 0 ise "adet artsa da zarar"', async () => {
  assert.deepEqual(KD.gerekliAdetCarpani(24000, 12000), { carpan: 2, zarar: false }, 'raporun örneği: 240 → 120 TL');
  assert.deepEqual(KD.gerekliAdetCarpani(24000, 18000), { carpan: 1.33, zarar: false });
  assert.deepEqual(KD.gerekliAdetCarpani(24000, 0), { zarar: true });
  assert.deepEqual(KD.gerekliAdetCarpani(24000, -500), { zarar: true });
  assert.deepEqual(KD.gerekliAdetCarpani(-100, 5000), { carpan: 0, zarar: false });
});

const satir = (tur, gun, adet, netKar, ek = {}) => ({ anahtar: Math.random().toString(36), tur, kanal: 'trendyol', siparisNo: ek.siparisNo ?? Math.random().toString(36), gun, zamanMs: 0, urunId: 'u1', urunAdi: 'Tava', adet, netKar, durum: 'kesin', ...ek });

await test('OPT04-KD-05', 'İade riski: ürün verisi ≥ 10 satışta ürün oranı; azsa kanal geneli (uyarıyla); o da azsa tahmin yok', async () => {
  const defter = [
    ...Array.from({ length: 12 }, (_, i) => satir('satis', '2026-11-' + String(10 + i).padStart(2, '0'), 1, 5000)),
    satir('iade', '2026-11-25', -1, -5000), satir('iade', '2026-11-26', -1, -5000),
    satir('iade-kaybi', '2026-11-25', 0, -1800, { siparisNo: 'S1' }), satir('iade-kaybi', '2026-11-26', 0, -2200, { siparisNo: 'S2' }),
  ];
  const r = KD.iadeRiski(defter, 'u1', 'trendyol', '2026-12-07');
  assert.equal(r.kaynak, 'urun');
  assert.equal(r.oran, 2 / 12);
  assert.equal(r.ortalamaKayip, 2000);
  const b = KD.beklenenKar(5000, r);
  assert.equal(b.deger, R((1 - 2 / 12) * 5000 - (2 / 12) * 2000), 'beklenen = (1−r)·K − r·Z');
  assert.equal(b.kayipVarsayim, false);
  const az = defter.map((x) => ({ ...x, urunId: x.urunId })).slice(0, 5).concat(Array.from({ length: 10 }, () => ({ ...satir('satis', '2026-11-20', 1, 4000), urunId: 'u2' })));
  const r2 = KD.iadeRiski(az, 'u1', 'trendyol', '2026-12-07');
  assert.equal(r2.kaynak, 'kanal');
  assert.match(r2.uyari, /genel iade oranı/);
  const r3 = KD.iadeRiski(defter.slice(0, 4), 'u1', 'trendyol', '2026-12-07');
  assert.equal(r3.kaynak, 'yok');
  assert.equal(r3.oran, undefined);
  assert.equal(KD.beklenenKar(5000, r3).deger, undefined, 'veri azsa beklenen kâr uydurulmaz');
  const b4 = KD.beklenenKar(5000, { ...r, ortalamaKayip: undefined }, 22198);
  assert.equal(b4.kayipVarsayim, true, 'kayıp bilinmiyorsa gidiş+dönüş kargosu varsayımı açıkça işaretlenir');
});

await test('OPT04-KD-06', 'Gerçekleşen kâr: son 90 gün satış satırlarının birim ortalaması; 10 adetten azsa "yeterli değil"', async () => {
  const defter = [satir('satis', '2026-11-01', 2, 9000), satir('satis', '2026-11-20', 1, 3000), satir('satis', '2026-06-01', 5, 99999), satir('iade', '2026-11-21', -1, -3000)];
  const g = KD.gerceklesenKar(defter, 'u1', 'trendyol', '2026-12-07');
  assert.equal(g.adet, 3);
  assert.equal(g.ortalama, 4000, '(9000 + 3000) / 3; 90 günden eski satır ve iade satırı ortalamaya girmez');
  assert.equal(g.yeterli, false);
});

await test('OPT04-KD-07', 'Öneri yalnız kutuyu doldurur: Fiyatlandırma ?doldur= işleyicisi formu göndermez; karar desteği hiçbir şey yazmaz', async () => {
  const k = fs.readFileSync(path.join(KOK, 'src/pages/yonetim/fiyatlar.astro'), 'utf8');
  const blok = k.slice(k.indexOf("const doldur = adres.searchParams.get('doldur')"), k.indexOf("degisenleriSay();\n", k.indexOf("const doldur = adres")));
  assert.ok(blok.length > 100);
  assert.ok(!/submit|requestSubmit|fetch\(/.test(blok), 'doldurma kaydetmemeli/göndermemeli');
  const kd = fs.readFileSync(path.join(KOK, 'src/lib/kararDestegi.ts'), 'utf8');
  assert.ok(!/Guncelle\(|Kaydet\(|fetch\(|kanalFiyatGonder/.test(kd), 'karar desteği yalnız hesaplar');
  const bil = fs.readFileSync(path.join(KOK, 'src/components/yonetim/KararDestegi.astro'), 'utf8');
  assert.ok(!/method="post"/.test(bil), 'karar desteği bileşeninde POST formu yok');
});

await bitir('opt04-karar-destegi');
