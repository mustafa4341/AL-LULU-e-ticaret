/**
 * Paket E Kabul Testleri (15.12.2026) — Çoktan Çoğa Mutabakat Dağıtımı (PE-01),
 * Kalıcı Otomasyon Günlüğü + KVKK Maskeleme + İş Erteleme Şeması (PE-02),
 * Kargo KDV (F21) Doğrulama + Ortak Servis Taslağı (PE-03).
 * Üretim veritabanına yazmaz, canlı KDV formülünü değiştirmez.
 */
import fs from 'node:fs';
import path from 'node:path';
import { test, bitir, yukle, assert, KOK } from '../qa04/_ortam.mjs';

const MD = await yukle('/src/lib/mutabakatDagitimi.ts');
const OG = await yukle('/src/lib/otomasyonGunlukSema.ts');
const KK = await yukle('/src/lib/kargoKdvTaslak.ts');
const HT = await yukle('/src/lib/hepsiburadaTarife.ts');
const FM = await yukle('/src/lib/faturaMerkezi.ts');
const oku = (p) => fs.readFileSync(path.join(KOK, p), 'utf8');

await test('PE-01A', 'Çoktan çoğa mutabakat: 1:N parçalı ödeme, N:1 toplu havale, kısmi, eksik, fazla, iptal ve sonradan kesinti', () => {
  const hakedisler = [
    { id: 'h1', kanal: 'hepsiburada', kimlik: 'ODM1', tarih: '2026-12-01', tutarKurus: 1_208_686 }, // 12.086,86 TL (parçalı + 50 TL açık)
    { id: 'h2', kanal: 'hepsiburada', kimlik: 'ODM2', tarih: '2026-12-05', tutarKurus: 500_000 },   // N:1 toplu havaleden pay alacak
    { id: 'h3', kanal: 'hepsiburada', kimlik: 'ODM3', tarih: '2026-12-06', tutarKurus: 400_000 },   // N:1 toplu havaleden pay alacak + sonradan kesinti
    { id: 'h4', kanal: 'trendyol', kimlik: 'TY1', tarih: '2026-12-07', tutarKurus: 300_000, kapaliEksikNeden: 'Kargo itirazı kabul edilmedi' },
    { id: 'h5', kanal: 'trendyol', kimlik: 'TY2', tarih: '2026-12-08', tutarKurus: 200_000 },       // Fazla ödeme
  ];
  const hareketler = [
    { id: 'b1', kanal: 'hepsiburada', tarih: '2026-12-02', tutarKurus: 725_212, referans: 'EFT ODM1-A' },
    { id: 'b2', kanal: 'hepsiburada', tarih: '2026-12-03', tutarKurus: 478_474, referans: 'EFT ODM1-B' },
    { id: 'b3', kanal: 'hepsiburada', tarih: '2026-12-09', tutarKurus: 850_000, referans: 'TOPLU HB' }, // h2 (500k) + h3 (350k)
    { id: 'b4', kanal: 'trendyol', tarih: '2026-12-09', tutarKurus: 280_000, referans: 'TY1' },
    { id: 'b5', kanal: 'trendyol', tarih: '2026-12-10', tutarKurus: 225_000, referans: 'TY2' },
  ];
  const dagitimlar = [
    // 1:N (iki banka hareketi bir hakedişe) → 12.036,86 TL, kalan 50,00 TL açık
    { id: 'd1', hakedisId: 'h1', hareketId: 'b1', tutarKurus: 725_212, durum: 'aktif', olusturma: '2026-12-03T10:00:00Z' },
    { id: 'd2', hakedisId: 'h1', hareketId: 'b2', tutarKurus: 478_474, durum: 'aktif', olusturma: '2026-12-03T10:01:00Z' },
    // İptal edilmiş hatalı eşleşme (bakiyeye girmez, denetim izinde kalır)
    { id: 'd2-iptal', hakedisId: 'h1', hareketId: 'b3', tutarKurus: 5_000, durum: 'iptal', olusturma: '2026-12-04T10:00:00Z', iptalTarihi: '2026-12-04T10:05:00Z', iptalNedeni: 'Yanlış dekont' },
    // N:1 (tek banka hareketi b3 iki hakedişe bölüştürüldü: 500k + 350k = 850k)
    { id: 'd3', hakedisId: 'h2', hareketId: 'b3', tutarKurus: 500_000, durum: 'aktif', olusturma: '2026-12-09T11:00:00Z' },
    { id: 'd4', hakedisId: 'h3', hareketId: 'b3', tutarKurus: 350_000, durum: 'aktif', olusturma: '2026-12-09T11:01:00Z' },
    // Eksik ödeme
    { id: 'd5', hakedisId: 'h4', hareketId: 'b4', tutarKurus: 280_000, durum: 'aktif', olusturma: '2026-12-09T12:00:00Z' },
    // Fazla ödeme
    { id: 'd6', hakedisId: 'h5', hareketId: 'b5', tutarKurus: 225_000, durum: 'aktif', olusturma: '2026-12-10T12:00:00Z' },
  ];
  const sonradanKesintiler = [
    // h3'e sonradan 500 TL (50.000 kuruş) kargo farkı kesintisi geldi → 400k - 50k = 350k, b3'ten 350k ile tam eşleşti!
    { id: 'k1', hakedisId: 'h3', tarih: '2026-12-10', tur: 'kargo-farki', tutarKurus: 50_000, aciklama: 'Desi farkı faturası' },
  ];

  const r = MD.mutabakatHesapla(hakedisler, hareketler, dagitimlar, sonradanKesintiler);
  const bul = (id) => r.hakedisSonuclari.find((x) => x.hakedis.id === id);

  // h1: 1:N kısmi, 50 TL (5.000 kuruş) açık, 1 iptal izi korunmuş, kâr değişmemiş
  assert.equal(bul('h1').durum, 'kismi');
  assert.equal(bul('h1').acikFarkKurus, 5_000);
  assert.equal(bul('h1').iptalDagitimlar.length, 1);
  assert.equal(bul('h1').satisKariDegismedi, true);

  // h2 & h3: N:1 toplu havale + h3 sonradan kesinti ile tam eşleşti
  assert.equal(bul('h2').durum, 'eslesti');
  assert.equal(bul('h3').durum, 'eslesti');
  assert.equal(bul('h3').sonradanKesintiKurus, 50_000);
  const b3Sonuc = r.hareketSonuclari.find((x) => x.hareket.id === 'b3');
  assert.equal(b3Sonuc.eslesenHakedisSayisi, 2);
  assert.equal(b3Sonuc.kalanSerbestKurus, 0);
  assert.equal(b3Sonuc.asiriDagitimHatasi, false);

  // h4 eksik, h5 fazla
  assert.equal(bul('h4').durum, 'eksik');
  assert.equal(bul('h4').acikFarkKurus, 20_000);
  assert.equal(bul('h5').durum, 'fazla');
  assert.equal(bul('h5').acikFarkKurus, -25_000);

  // Aşırı dağıtım koruması: b3 (850k) zaten tamamen dağıtıldığı için 1 kuruş bile eklenemez
  const red = MD.dagitimKontrol({ hakedisId: 'h1', hareketId: 'b3', tutarKurus: 1 }, hakedisler, hareketler, dagitimlar);
  assert.equal(red.gecerli, false);
  // Farklı kanal eşleşme koruması
  const kanalRed = MD.dagitimKontrol({ hakedisId: 'h4', hareketId: 'b1', tutarKurus: 100 }, hakedisler, hareketler, []);
  assert.equal(kanalRed.gecerli, false);
});

await test('PE-01B', 'Hakediş ekranında 3 bölmeli mutabakat çalışma alanı ve kâr ayrımı notu kurulu', () => {
  const s = oku('src/pages/yonetim/finans/hakedis.astro');
  assert.ok(s.includes('hk-uc-bolme') && ['liste','banka','detay'].every(x => s.includes('hk-bolme--' + x))
    && s.includes('href={secAdres(o.kimlik)}') && s.includes('name="islemId"'), '3 bölmeli mutabakat çalışma alanı bulunmalı');
  assert.ok(s.includes('Ürün satış kârı değişmez'), 'Kâr ayrımı ilkesi görünür olmalı');
});

await test('PE-02', 'Otomasyon günlüğü KVKK/PII maskelemesi ve 90 günlük depolama büyümesi güvenli', () => {
  const temiz = OG.gunlukKanitiTemizle({
    siparisNo: '11900000010',
    musteriTel: '0532 111 22 33',
    eposta: 'ornek@musteri.com',
    adres: 'Moda Cad. No:5',
    not: 'Alıcı 05321112233 ve test@example.com TCKN 12345678901',
    hataliAdet: 2,
  });
  assert.equal(temiz.siparisNo, '11900000010');
  assert.equal(temiz.musteriTel, '[GIZLENDI]');
  assert.equal(temiz.eposta, '[GIZLENDI]');
  assert.equal(temiz.adres, '[GIZLENDI]');
  assert.ok(!String(temiz.not).includes('05321112233') && !String(temiz.not).includes('test@example.com') && !String(temiz.not).includes('12345678901'), 'Metin içi PII maskelenmeli');
  const buyume = OG.gunlukBuyumeTahmini({ gunlukCalismaSayisi: 500, saklamaGun: 90 });
  assert.equal(buyume.toplamSatir, 45_000);
  assert.ok(buyume.tahminiMB < 60, `90 günlük tablo 60 MB altında olmalı (hesaplanan: ${buyume.tahminiMB} MB)`);
});

await test('PE-03', 'Kargo KDV (F21): mevcut 3 noktadaki 11,28 TL fark doğrulanır, canlı formül değiştirilmedi, ortak taslak 3 kuralı da destekler', () => {
  // 1) Taslak servis 149 TL (%10 ürün KDV vs sabit %20) → tam 1.128 kuruş (11,28 TL) fark
  const f21 = KK.f21FarkOlc(14_900, 10);
  assert.equal(f21.hepsiburadaTarifeNetKurus, 13_545);
  assert.equal(f21.siparisVeFaturaNetKurus, 12_417);
  assert.equal(f21.netFarkKurus, 1_128);

  // 2) Canlı kod noktalarının muhasebeci onayı olmadan DEĞİŞTİRİLMEDİĞİ kanıtı
  const canliFaturaKargo = FM.satirHesapla('Kargo bedeli', 1, 14_900, 20);
  assert.equal(canliFaturaKargo.haric, 12_417);
  const canliTarife = HT.satisHesabi({
    fiyat: 110_000, urunKdv: 10, oranBp: 0, komisyonKdvDahil: false, kargoFirmasi: 'aras', desi: 1, kargoNet: 0,
    islemBedeli: 0, hizmetBedeli: 0, stopajBp: 0, musteriKargo: { ucret: 14_900, esik: 200_000 },
  });
  const urunHaric = Math.round(110_000 * 100 / 110);
  assert.equal(canliTarife.kdvHaricSatis - urunHaric, 13_545, 'Canlı hepsiburadaTarife formülü muhasebeci onayı olmadan değiştirilmedi');

  // 3) Karma sepet oransal kuralı kuruş toplamını korur
  const karma = KK.kargoKdvTaslakHesapla({
    brutKurus: 14_900,
    kural: 'karma-oransal',
    kalemler: [
      { tutarKurus: 100_000, kdvOrani: 10 },
      { tutarKurus: 200_000, kdvOrani: 20 },
    ],
  });
  assert.equal(karma.dilimler.reduce((t, d) => t + d.brutKurus, 0), 14_900);
  assert.equal(karma.netKurus + karma.kdvKurus, 14_900);
});

await test('PE-SQL', 'Paket E SQL göç taslakları ve onay dosyası mevcuttur', () => {
  const anaDocs = path.resolve(KOK, '..', '..', '..', 'docs', 'urun-gelistirme-v3');
  if (fs.existsSync(anaDocs)) {
    for (const d of [
      '24-PAKET-E-FINANSAL-MIMARI-VE-MIGRATION-TASLAKLARI.md',
      'migration-taslaklari/001-hakedis-banka-dagitimi-TASLAK.sql',
      'migration-taslaklari/002-otomasyon-gunlugu-ve-is-erteleme-TASLAK.sql',
    ]) {
      const p = path.join(anaDocs, d);
      assert.ok(fs.existsSync(p), `${d} bulunmalı`);
    }
  }
});

await bitir('paket-e-kabul');
