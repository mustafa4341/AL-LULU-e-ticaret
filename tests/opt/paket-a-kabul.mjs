/**
 * Paket A kabul testleri (15.12.2026) — Fiyatlandırma deneme/yayın ayrımı, ortak fiyat motoru eşliği,
 * Buybox 4 karar seçeneği (başabaş ≠ min. kârlı) ve Pazar grafiğinde eksik gün boşluğu.
 * Dış ağa çıkmaz, kayıt yazmaz. Çalıştırma: node tests/opt/paket-a-kabul.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { test, bitir, yukle, assert, KOK } from '../qa04/_ortam.mjs';

const FP = await yukle('/src/lib/fiyatProva.ts');
const HT = await yukle('/src/lib/hepsiburadaTarife.ts');
const BB = await yukle('/src/lib/buybox.ts');
const BG = await yukle('/src/lib/buyboxGecmisi.ts');
const oku = (d) => fs.readFileSync(path.join(KOK, d), 'utf8');

await test('PA-01', 'Deneme modu (provaKanalHesapla) ortak fiyat motoruyla (satisHesabi/zararsizFiyat/marjFiyati) kuruşuna kadar eşleşir', () => {
  const bazlar = [
    {
      kanal: 'web',
      girdi: { oranBp: 289, komisyonKdvDahil: true, kesintiKdvsiz: true, urunKdv: 20, desi: 4, kargoFirmasi: 'aras', kargoNet: 12_500, islemBedeli: 0, hizmetBedeli: 0, stopajBp: 0, maliyet: 500_000, paketleme: 3_500, musteriKargo: { ucret: 14_900, esik: 199_900 } },
      fiyat: 1_459_900,
    },
    {
      kanal: 'ty',
      girdi: { oranBp: 1500, komisyonKdvDahil: true, urunKdv: 20, desi: 4, kargoFirmasi: 'dhl', kargoNet: 11_000, islemBedeli: 0, hizmetBedeli: 1_100, stopajBp: 100, maliyet: 500_000, paketleme: 3_500 },
      fiyat: 1_459_900,
    },
    {
      kanal: 'hb',
      girdi: { oranBp: 1200, komisyonKdvDahil: false, urunKdv: 20, desi: 4, kargoFirmasi: 'aras', kargoNet: 10_500, islemBedeli: 500, hizmetBedeli: 400, odemeHizmetBp: 80, stopajBp: 100, maliyet: 500_000, paketleme: 3_500 },
      fiyat: 1_459_900,
    },
  ];
  for (const { kanal, girdi, fiyat } of bazlar) {
    const beklenen = HT.satisHesabi({ ...girdi, fiyat });
    const bekBasaBas = HT.zararsizFiyat(girdi, 0).guvenliAlt;
    const bekMin = HT.marjFiyati(girdi, 0.05);
    const bekHedef = HT.marjFiyati(girdi, 0.15);
    const r = FP.provaKanalHesapla({
      kanal,
      paket: HT.girdiPaketle(girdi),
      fiyatKurus: fiyat,
      mevcutFiyatKurus: 1_500_000,
      hedefMarj: 0.15,
      minMarj: 0.05,
      alisDahilKurus: 600_000,
      paketlemeBrutKurus: 4_200,
    });
    assert.equal(r.netKar, beklenen.netKar, `${kanal} netKar`);
    assert.equal(r.hesabaYatan, beklenen.hesabaYatan, `${kanal} hesabaYatan`);
    assert.equal(r.stopaj, beklenen.stopaj, `${kanal} stopaj`);
    assert.equal(r.satisKdv, beklenen.satisKdv, `${kanal} satisKdv`);
    assert.equal(r.kesintiKdv, beklenen.kesintiKdv, `${kanal} kesintiKdv`);
    assert.equal(r.kdvFarki, beklenen.kdvFarki, `${kanal} kdvFarki`);
    assert.equal(r.nakitFarki, beklenen.netKar - beklenen.stopaj, `${kanal} nakitFarki = netKar - stopaj`);
    assert.equal(r.basaBas, bekBasaBas, `${kanal} başabaş`);
    assert.equal(r.minKabulFiyat, bekMin, `${kanal} min kabul`);
    assert.equal(r.hedefFiyat, bekHedef, `${kanal} hedef`);
    assert.ok(r.basaBas < r.minKabulFiyat && r.minKabulFiyat < r.hedefFiyat, `${kanal}: başabaş < min kabul < hedef kâr`);
  }
});

await test('PA-02', 'Deneme modu yayın formunun dışındadır ve hiçbir POST veya yazma çağrısı içermez', () => {
  const studyo = oku('src/components/yonetim/FiyatDenemeStudyo.astro');
  assert.ok(!/method\s*=\s*["']post["']/i.test(studyo), 'stüdyoda POST formu yok');
  for (const yasak of ['magazaGuncelle', 'fiyatUygula', 'pazaryeriFiyatlariEsitle', 'tyFiyatGonder', 'hbFiyatGonder']) {
    assert.ok(!studyo.includes(yasak), `stüdyoda ${yasak} olmamalı`);
  }
  const fiyatlar = oku('src/pages/yonetim/fiyatlar.astro');
  const studyoPos = fiyatlar.indexOf('<FiyatDenemeStudyo');
  const formPos = fiyatlar.indexOf('<form method="post" class="fkm-form"');
  assert.ok(studyoPos > 0 && formPos > studyoPos, 'FiyatDenemeStudyo yayın POST formunun dışında');
});

await test('PA-03', 'Buybox 4 karar seçeneği: koru, lider, hedef, min-karli ve basabas ayrı hesaplanır; zararlı lider işaretlenir', () => {
  const kar = (tl) => {
    const net = Math.round(tl * 100) - 100_000;
    return { netKar: net, marj: net / Math.round(tl * 100) };
  };
  const r = BB.buyboxSecenekleri({
    goruntu: { sira: 2, saticiSayisi: 4, fiyatlar: [950, 1200], tarih: '2026-12-14T18:00:00Z' },
    bizimTL: 1200,
    karHesapla: kar,
    guvenliAltKurus: 100_000,
    minKarliKurus: 105_300,
    hedefKurus: 111_200,
    hedefMarj: 0.10,
    minMarj: 0.05,
  });
  const byKod = new Map(r.secenekler.map((x) => [x.kod, x]));
  assert.deepEqual([...byKod.keys()], ['koru', 'lider', 'hedef', 'min-karli', 'basabas']);
  assert.equal(byKod.get('koru').fiyatTL, 1200);
  assert.equal(byKod.get('koru').fiyatFarkiTL, 0);
  assert.equal(byKod.get('lider').fiyatTL, 950);
  assert.equal(byKod.get('lider').ton, 'kirmizi', 'zarar ettiren lider fiyatı kırmızı uyarılır');
  assert.match(byKod.get('lider').uyari, /zarar/i);
  assert.equal(byKod.get('hedef').fiyatTL, 1112);
  assert.equal(byKod.get('min-karli').fiyatTL, 1053);
  assert.equal(byKod.get('basabas').fiyatTL, 1000);
  assert.notEqual(byKod.get('min-karli').fiyatTL, byKod.get('basabas').fiyatTL, 'min kârlı ile başabaş ayrı');
  assert.match(r.uyari, /garanti etmez/i);
  assert.match(r.uyari, /otomatik fiyat düşürme kapalı/i);
});

await test('PA-04', 'Pazar grafiği: veri olmayan günler segmenti koparır, düz çizgiyle birleştirmez; tek günlük gözlem ve kapsam doğru', () => {
  const seri = [
    { g: '2026-12-01', lider: 14000, biz: 14500 },
    { g: '2026-12-02', lider: 13900, biz: 14500 },
    // 03, 04, 05 eksik!
    { g: '2026-12-06', lider: 13800, biz: 14500 },
    // 07 eksik!
    { g: '2026-12-08', lider: 13850, biz: 14200 },
    { g: '2026-12-09', lider: 13950, biz: 14200 },
  ];
  const seg = BG.fiyatSerisiSegmentleri(seri, 'lider');
  assert.equal(seg.length, 3, '2 boşluk → 3 ayrı çizgi/nokta parçası');
  assert.equal(seg[0].noktalar.length, 2);
  assert.equal(seg[0].tekNokta, false);
  assert.equal(seg[1].noktalar.length, 1);
  assert.equal(seg[1].tekNokta, true, 'izole tek gün nokta olarak işaretlenir');
  assert.equal(seg[2].noktalar.length, 2);

  const kapsam = BG.eksikGunAraliklari(seri, '2026-12-01', '2026-12-10');
  assert.equal(kapsam.toplamGun, 10);
  assert.equal(kapsam.olculenGun, 5);
  assert.equal(kapsam.eksikGun, 5);
  assert.deepEqual(kapsam.bosluklar, [
    { basGun: '2026-12-03', bitisGun: '2026-12-05', gunSayisi: 3 },
    { basGun: '2026-12-07', bitisGun: '2026-12-07', gunSayisi: 1 },
    { basGun: '2026-12-10', bitisGun: '2026-12-10', gunSayisi: 1 },
  ]);
});

await bitir('paket-a-kabul');
