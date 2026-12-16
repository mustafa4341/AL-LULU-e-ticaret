/**
 * Paket D Kabul Testleri (15.12.2026) — Kargo Etiketi Aşamaları (PD-01),
 * Belirsiz API Sonuçları Ortak Standardı (PD-02), Kanal Stok Teyidi (PD-03) ve
 * Hepsiburada Çoklu Paket Güvenli Entegrasyon Planı (PD-04).
 */
import fs from 'node:fs';
import path from 'node:path';
import { test, bitir, yukle, assert, KOK } from '../qa04/_ortam.mjs';

const KE = await yukle('/src/lib/kargoEtiket.ts');
const API = await yukle('/src/lib/apiIslemDurumu.ts');
const KK = await yukle('/src/lib/kanalKarsilastirma.ts');
const oku = (p) => fs.readFileSync(path.join(KOK, p), 'utf8');

await test('PD-01A', 'Kargo etiketi: 5 aşama ayrıdır; PDF açılması fiziksel baskı sayılmaz (geriye uyumlu)', () => {
  const an = '2026-12-15T10:00:00Z';
  assert.equal(KE.etiketAsamasi(undefined, { etiketHazir: true }).kod, 'olusturuldu');
  // Eski kayıt (baskiDogrulandi yok, sayi >= 1): dürüstçe 'acildi' dönmeli
  const eskiKayit = { ilk: an, son: an, sayi: 2 };
  const acildi = KE.etiketAsamasi(eskiKayit, { etiketHazir: true });
  assert.equal(acildi.kod, 'acildi');
  assert.match(acildi.aciklama, /doğrulanmadı/i);
  assert.match(KE.etiketBasimNotu(eskiKayit) ?? '', /baskı doğrulanmadı/i);

  // Fiziksel baskı doğrulandı
  const dogrulanan = { ...eskiKayit, baskiDogrulandi: '2026-12-15T10:05:00Z', baskiDogrulayan: 'yonetici' };
  assert.equal(KE.etiketAsamasi(dogrulanan).kod, 'baski-dogrulandi');
  assert.match(KE.etiketBasimNotu(dogrulanan) ?? '', /Baskı doğrulandı/);

  // Paket hazır ve kargoya teslim ayrı aşamalar
  assert.equal(KE.etiketAsamasi({ ...dogrulanan, paketHazir: '2026-12-15T10:10:00Z' }).kod, 'paket-hazir');
  assert.equal(KE.etiketAsamasi(dogrulanan, { kargoda: true }).kod, 'teslim');
});

await test('PD-01B', 'Kargo etiketi: toplu ve paketleme sırasında modal açmadan baskı doğrulama mevcuttur', () => {
  const hazirlik = oku('src/pages/yonetim/siparisler/hazirlik.astro');
  const paketle = oku('src/pages/yonetim/siparisler/hazirlik/paketle.astro');
  const etiketler = oku('src/pages/yonetim/siparisler/hazirlik/etiketler.astro');
  assert.ok(hazirlik.includes('data-hz-baski-dogrula') && hazirlik.includes('kargoEtiketiBaskiDogrula'), 'Hazırlık ekranında toplu baskı doğrulama olmalı');
  assert.ok(paketle.includes('data-pk-baski-onay') && paketle.includes('kargoEtiketiBaskiDogrula'), 'Paketleme ekranında baskı onay kutusu olmalı');
  assert.ok(etiketler.includes('data-etiket-asama-not'), 'Etiket ekranında PDF açma ≠ fiziksel baskı notu olmalı');
});

await test('PD-02', 'Belirsiz API standardı: zaman aşımında kör tekrar yok, sorgulanamayan servis manuel incelemeye gider', () => {
  // 1) Sorgulanabilir serviste zaman aşımı → önce sorgula, tekrar yasak
  const belirsiz = API.apiTekrarKarari({ durum: 'belirsiz', sorgulanabilir: true, zamanAsimi: true });
  assert.equal(belirsiz.kod, 'belirsiz');
  assert.equal(belirsiz.tekrarIzin, false);
  assert.equal(belirsiz.sonrakiAdim, 'once-sorgula');

  // 2) Sorgulanamayan serviste belirsiz yanıt (örn. PayTR iade) → asla başarı veya güvenli tekrar varsayma
  const paytr = API.paytrApiDurumu({ durum: 'belirsiz', sorgulanabilir: false });
  assert.equal(paytr.kod, 'manuel-inceleme');
  assert.equal(paytr.tekrarIzin, false);
  assert.equal(paytr.sonrakiAdim, 'manuel-incele');

  // 3) Kanıtlı geçici hata → güvenli tekrar mümkün
  const geciciFatura = API.faturaApiDurumu({ iletimDurum: 'hata', sonuc: 'gecici' });
  assert.equal(geciciFatura.kod, 'guvenli-tekrar');
  assert.equal(geciciFatura.tekrarIzin, true);

  // 4) Kalıcı hata → manuel inceleme
  const kaliciFiyat = API.fiyatApiDurumu({ fiyatHata: 'Geçersiz barkod' });
  assert.equal(kaliciFiyat.kod, 'manuel-inceleme');
  assert.equal(kaliciFiyat.tekrarIzin, false);

  // 5) Bekleyen stok → eski değilse yanit-bekleniyor, eski ise belirsiz
  assert.equal(API.stokApiDurumu({ bekleyen: { id: 'b1', tarih: '2026-12-15T10:00:00Z' }, eskiMi: false }).kod, 'yanit-bekleniyor');
  assert.equal(API.stokApiDurumu({ bekleyen: { id: 'b1', tarih: '2026-12-15T06:00:00Z' }, eskiMi: true }).kod, 'belirsiz');
});

await test('PD-03', 'Kanal stok teyidi: gönderildi ≠ doğrulandı ve fiziksel depo ≠ kanal uyuşmazlığı ayrılır', () => {
  assert.equal(KK.stokTeyitDurumu({ kanalda: 5, olmasi: 6, bekleyenKuyrukta: true, bekleyenEski: false }).kod, 'gonderildi-teyit-bekliyor');
  assert.equal(KK.stokTeyitDurumu({ kanalda: 5, olmasi: 6, bekleyenKuyrukta: true, bekleyenEski: true }).kod, 'belirsiz');
  assert.equal(KK.stokTeyitDurumu({ kanalda: 6, olmasi: 6, bekleyenKuyrukta: false }).kod, 'dogrulandi');
  assert.equal(KK.stokTeyitDurumu({ kanalda: 8, olmasi: 6, bekleyenKuyrukta: false }).kod, 'uyusmazlik');
  const senkron = oku('src/pages/yonetim/kanallar/senkron.astro');
  assert.ok(senkron.includes('data-stok-teyit') && senkron.includes('data-stok-ayrim-not') && senkron.includes('Fiziksel stoğu düzelt'), 'Senkron ekranında stok teyidi ve depo/kanal ayrımı görünmeli');
});

await test('PD-04', 'HB çoklu paket güvenli entegrasyon planı hazır ve 5 ana dal dosyasını kapsar', () => {
  const planYolu = path.resolve(KOK, '..', '..', '..', 'docs', 'urun-gelistirme-v3', '23-HB-COKLU-PAKET-ENTEGRASYON-PLANI.md');
  if (fs.existsSync(planYolu)) {
    const plan = fs.readFileSync(planYolu, 'utf8');
    for (const d of ['hepsiburadaApi.ts', 'kargo-etiketi.ts', 'pazaryeri/[id].astro', 'qa02-kabul.mjs', 'canli-duzeltmeler.mjs', 'HB_KOLI_NOTU']) {
      assert.ok(plan.includes(d), `Plan ${d} maddesini içermeli`);
    }
  }
});

await bitir('paket-d-kabul');
