/**
 * 13.12.2026 düzeltmeleri: Codex işlerinin denetiminde bulunan hatalar geri gelmesin. Saf işlevler; ağ ve veritabanı yok.
 * Çalıştırma: node tests/qa07/duzeltmeler-1312.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

for (const k of Object.keys(process.env)) if (/^(SUPABASE|TRENDYOL|HEPSIBURADA|PAYTR|SMTP|CRON|PAZARYERI)/.test(k)) delete process.env[k];
const kok = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(pathToFileURL(path.join(kok, 'package.json')).href);
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
const vite = await createServer({ root: kok, logLevel: 'silent', envDir: false, appType: 'custom', server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true } });
const ac = (x) => vite.ssrLoadModule('/src/lib/' + x + '.ts');
const oku = (d) => fs.readFileSync(path.join(kok, d), 'utf8');
let gecen = 0, kalan = 0;
async function test(ad, fn) {
  try { await fn(); gecen++; console.log('  PASS  ' + ad); } catch (e) { kalan++; console.error(`  FAIL  ${ad}\n        → ${e.stack ?? e}`); }
}
try {
  const ft = await ac('faturaTaslak');
  const py = await ac('pazaryeri');
  const om = await ac('onMuhasebe');
  const fi = await ac('finans');
  const fy = await ac('fiyat');
  const { Katalog } = await ac('katalog');

  await test('FATURA-01 Panelde onay yok: hazır taslak doğrudan aktarılır; kısmi iade ve süre uyarısı bekletmez, eksik bilgi bekletir', () => {
    const simdi = Date.parse('2026-12-12T12:00:00+03:00');
    const a = (kontroller, ek = {}) => ({ tarih: '2026-12-12T10:00:00+03:00', taslak: { durum: 'inceleme', kontroller, ...ek } });
    const uyari = (kod) => [{ seviye: 'uyari', kod, mesaj: kod }];
    assert.equal(ft.faturaAktarimGrubu(a([]), simdi), 'hazir');
    assert.equal(ft.faturaAktarimGrubu(a(uyari('kismi-iade')), simdi), 'hazir');
    assert.equal(ft.faturaAktarimGrubu(a(uyari('sure')), simdi), 'hazir');
    assert.equal(ft.faturaAktarimGrubu(a(uyari('tutar-farki-kanal')), simdi), 'eksik', 'tutar uyuşmazlığı aktarılmaz');
    assert.equal(ft.faturaAktarimGrubu(a(uyari('tasiyici-eksik')), simdi), 'hazir');
    assert.equal(ft.faturaAktarimGrubu(a([{ seviye: 'engel', kod: 'fatura-adresi', mesaj: 'x' }]), simdi), 'eksik');
    assert.equal(ft.faturaAktarimGrubu({ ...a([]), tarih: '2026-12-12T15:00:00+03:00' }, simdi), 'planli', '15.00 sipariş ertesi gün');
    assert.equal(ft.faturaAktarimGrubu({ ...a([]), taslak: { durum: 'gib', kontroller: [] } }, simdi), 'gib');
    assert.equal(ft.faturaAktarimGrubu({ ...a([]), fatura: {} }, simdi), undefined);
  });

  await test('FATURA-04 Kargoya verilmemiş siparişin taslağı aktarılır; sonradan kargoya verilince GİB’deki taslak "eski içerik" sayılmaz', async () => {
    const fm = await ac('faturaMerkezi');
    const simdi = Date.parse('2026-12-12T12:00:00+03:00');
    const siparis = (ek = {}) => ({ id: 'trendyol-1', kanal: 'trendyol', siparisNo: '1', paketNo: '1', tarih: '2026-12-12T07:00:00.000Z', durum: 'hazirlaniyor', hamDurum: 'Picking', toplam: 120000,
      musteri: 'Ayşe Yılmaz', fatura: { ad: 'Ayşe Yılmaz', adres: 'Örnek Mah. Deneme Sk. No:1', il: 'Kocaeli', ilce: 'Gölcük' }, gecmis: [{ tarih: '2026-12-12T07:00:00.000Z', durum: 'yeni' }],
      kalemler: [{ ad: 'Tava', adet: 1, tutar: 120000, kdvOrani: 20, durum: 'hazirlaniyor', stok: 'dusuldu', eksik: 0 }], ilkAktarim: '2026-12-12T07:00:00.000Z', sonAktarim: '2026-12-12T07:00:00.000Z', stokDisi: false, kargoFirma: 'DHL eCommerce Marketplace', ...ek });
    const bos = { belgeler: [], giderler: [], trendyol: [], olaylar: [] };
    const [a] = fm.faturaAdaylari(fi.FinansSema.parse(bos), [], [siparis()], undefined, simdi);
    assert.equal(ft.faturaAktarimGrubu(a, simdi), 'hazir', a.taslak.kontroller.map((k) => k.seviye + ':' + k.kod).join(' '));
    const icerik = ft.taslakIcerigi(a), tarih = new Date(simdi).toISOString();
    const f = fi.FinansSema.parse({ ...bos, faturaTaslaklari: [{ anahtar: a.anahtar, surum: 1, duzeltme: {}, onay: { tarih, ozet: a.taslak.ozet, surum: 1, icerik, kaydeden: 'otomatik' }, gib: { durum: 'taslak', tarih, ozet: a.taslak.ozet, belgeNo: 'GIB2026000000999' } }] });
    const kargoda = siparis({ durum: 'kargoda', gecmis: [{ tarih: '2026-12-12T07:00:00.000Z', durum: 'yeni' }, { tarih: '2026-12-12T13:00:00.000Z', durum: 'kargoda' }], kalemler: [{ ...siparis().kalemler[0], durum: 'kargoda' }] });
    const [b] = fm.faturaAdaylari(f, [], [kargoda], undefined, simdi + 6 * 3600_000);
    assert.equal(b.taslak.durum, 'gib', 'kargoya verilmesi portaldaki taslağı geçersiz kılmaz');
    assert.equal(b.internet.gonderimGercek, '2026-12-12', 'gerçek gönderim günü ekranda görünür');
    // Tutar/adres değişirse portaldaki taslak eskidir: yeniden aktarılmaz, iş listesinden de düşmez
    const degisen = siparis({ fatura: { ...siparis().fatura, adres: 'Yeni Mah. Başka Sk. No:9' } });
    const [c] = fm.faturaAdaylari(f, [], [degisen], undefined, simdi);
    assert.equal(c.taslak.durum, 'degisti');
    assert.equal(ft.gibTaslagiEski(c), true);
    assert.equal(ft.faturaAktarimGrubu(c, simdi), 'eksik', 'eski GİB taslağı İş Merkezi\'nde görünür');
    assert.equal(ft.gibTaslagiEski(b), false);
  });

  await test('FATURA-02 İş Merkezi kaldırılan "İncele ve Onayla" adımına göndermez; iki ekran aynı grubu kullanır', () => {
    assert.doesNotMatch(oku('src/lib/panelIsleri.ts'), /İncele ve Onayla|onaydan önce|kontrol edip onaylayın/);
    for (const d of ['src/lib/panelIsleri.ts', 'src/pages/yonetim/finans/faturalar.astro']) assert.match(oku(d), /faturaAktarimGrubu\(/);
  });

  await test('FATURA-03 Satışı kalmamış pazaryeri siparişi "Fatura Gerekmez" gösterir', () => {
    const s = oku('src/pages/yonetim/siparisler/pazaryeri/[id].astro');
    assert.match(s, /faturaGerekmez = !!s && !kesilenFatura && !s\.kalemler\.some\(\(k\) => SATIS_DURUMLARI\.has\(k\.durum\)\)/);
    assert.equal((s.match(/Fatura Gerekmez/g) ?? []).length, 2, 'Trendyol ve Hepsiburada kutusu');
    for (const d of ['iptal', 'iade', 'teslim-edilemedi']) assert.equal(py.SATIS_DURUMLARI.has(d), false);
  });

  await test('STOK-02 Bekleyen stok onayı yalnız kendi ürününü ve ilanını kilitler', () => {
    const k = { bekleyenStok: { id: 'q', tarih: '', kalemler: [{ urunId: 'a', kod: '602-410/0', stok: 1 }] } };
    assert.equal(py.stokOnayiBekliyor(k, 'a'), true);
    assert.equal(py.stokOnayiBekliyor(k, 'b', '602 410 0'), true, 'kod yazımı farklı olsa da aynı ilan');
    assert.equal(py.stokOnayiBekliyor(k, 'b', 'B2'), false);
    assert.equal(py.stokOnayiBekliyor({}, 'a', 'x'), false);
  });

  await test('KDV-01 "Belgeler tamamlanırsa" hesabı bekleyen alış KDV’sini indirir, kayıtları değiştirmez', () => {
    const f = fi.FinansSema.parse({ belgeler: [], giderler: [], trendyol: [], olaylar: [],
      tedarikciler: [{ id: '11111111-1111-4111-8111-111111111111', ad: 'T', olusturma: '' }],
      alisFaturalari: [{ id: '22222222-2222-4222-8222-222222222222', tedarikciId: '11111111-1111-4111-8111-111111111111', no: 'A1', tarih: '2026-12-05', durum: 'onayli',
        kalemler: [{ ad: 'x', adet: 1, birimNet: 791667, kdvOrani: 20, kdv: 158333, toplamNet: 791667 }], matrah: 791667, kdv: 158333, toplam: 950000, olusturma: '' }] });
    const satis = [{ gun: '2026-12-06', tur: 'satis', kanal: 'web', siparisNo: 'S1', saticiGeliri: 1459900, kdvHaricGelir: 1216583, komisyon: 0, kargo: 0, hizmet: 0, stopaj: 0 }];
    const [once] = om.kdvTablosu(f, satis, ['2026-12']);
    assert.equal(once.odenecek, 243317);
    assert.equal(once.bekleyenAlisKdv, 158333);
    const kopya = JSON.stringify(f);
    assert.equal(om.kdvBelgelerTamamsa(f, satis, ['2026-12'], '2026-12').odenecek, 243317 - 158333);
    assert.equal(JSON.stringify(f), kopya);
    f.alisFaturalari[0].kdvKayitTarihi = '2026-12-07';
    assert.equal(om.kdvTablosu(f, satis, ['2026-12'])[0].indirilecekAlis, 158333, 'dosya yüklenmeden, kayıt günüyle indirilir');
    assert.equal(om.kdvBelgelerTamamsa(f, satis, ['2026-12'], '2026-12'), undefined, 'bekleyen yoksa ikinci hesap gösterilmez');
  });

  await test('KDV-02 Giderin KDV’si dosya yüklenmeden de "faturası bende" denince indirilir; denmezse bekler', () => {
    const g = (ek) => fi.FinansSema.parse({ belgeler: [], trendyol: [], olaylar: [], giderler: [{ id: '33333333-3333-4333-8333-333333333333', tarih: '2026-12-05', tutar: 12000, kdv: 2000, kategori: 'diger', not: '', olusturma: '', ...ek }] });
    const ay = (ek) => { const [x] = om.kdvTablosu(g(ek), [], ['2026-12']); return [x.indirilecekGider, x.bekleyenGiderKdv]; };
    assert.deepEqual(ay({}), [0, 2000]);
    assert.deepEqual(ay({ belgeElde: true }), [2000, 0]);
  });

  await test('KANAL-01 Kanaldan kaldır: adet 0 görülmeden ve bekleyen istek bitmeden bağlantı kalkmaz', () => {
    const a = (e, bekleyen) => ({ sonApi: '2026-12-13T00:00:00Z', urunler: { s: { satista: false, kaldir: true, kod: '693', ...e }, b: { satista: true, kod: 'B', bildirilen: 0 } },
      ...(bekleyen ? { bekleyenStok: { id: 'q', tarih: '', kalemler: [{ urunId: 's', kod: '693', stok: 1 }] } } : {}) });
    let k = a({ bildirilen: 2 }); assert.deepEqual(py.kaldirilanlariAyir(k), [], 'kanalda 2 adet açık'); assert.equal(k.urunler.s.kod, '693');
    k = a({ bildirilen: 0 }, true); assert.deepEqual(py.kaldirilanlariAyir(k), [], 'stok isteği sonuçlanmadı');
    k = a({ bildirilen: 0, ekIlanlar: [{ kod: 'E', satista: true, bildirilen: 1 }] }); assert.deepEqual(py.kaldirilanlariAyir(k), [], 'ek ilan satışta');
    k = a({ bildirilen: 0 }); assert.deepEqual(py.kaldirilanlariAyir(k), ['s']);
    assert.deepEqual(k.urunler, { s: { satista: false }, b: { satista: true, kod: 'B', bildirilen: 0 } }, 'diğer ürünlere dokunulmaz');
    k = a({}); assert.deepEqual(py.kaldirilanlariAyir(k), ['s'], 'kanalda hiç bulunamayan ilan');
    assert.match(oku('src/lib/kanalPanel.ts'), /urunler\[urunId\]\?\.kod !== kod && stokOnayiBekliyor/, 'aynı kodla satışa kapatma kilitlenmez');
  });

  await test('BICIM-01 Panel tutarı: tam tutarda kuruş yok, kuruş varsa iki hane', () => {
    assert.deepEqual([14599, 1628.2, 41.14, 0, 2081.5].map(fy.tutarYaz), ['14.599', '1.628,20', '41,14', '0', '2.081,50']);
  });

  await test('SET-01 Setler: önce satın alınabilen avantajlı setler; ayrı almaktan pahalı ve stokta olmayan sona kalır', () => {
    const m = JSON.parse(oku('veri/magaza.json'));
    const [a, b, c] = m.urunler.filter((u) => u.durum === 'yayinda' && u.gorseller.length).slice(0, 3);
    for (const u of [a, b, c]) { u.fiyat = 1000; u.stok = 5; u.sepetteIndirim = 0; delete u.firsat; }
    c.stok = 0;
    const set = (id, urunler, fiyat) => ({ ...structuredClone(m.setler[0]), id, ad: id, durum: 'yayinda', kalemler: urunler.map((u) => ({ urunId: u.id, adet: 1 })), fiyatlama: { tip: 'sabit', fiyat } });
    m.setler = [set('stoksuz', [a, c], 1500), set('pahali', [a, b], 2000), set('avantajli', [a, b], 1800)];
    const k = new Katalog(m, new Map(), false);
    assert.deepEqual(k.vitrinSetleri().map((s) => s.id), ['avantajli', 'pahali', 'stoksuz']);
    assert.match(oku('src/components/UrunSayfasi.astro'), /urunuIcerenSetler\(urun\.id\)\.find\(\(s\) => k\.setFiyati\(s\)\.kazanc > 0\)/);
  });

  await test('SET-02 Katlanır set içeriği bileşenin kendisinde: Setler sayfasında da biçimli ve çalışır', () => {
    assert.match(oku('src/components/BirlikteAl.astro'), /data-set-icerik-ac[\s\S]*<script>[\s\S]*is-acik/);
    assert.match(oku('src/styles/vitrin.css'), /\.birlikte__icerik-ac \{ display: none; \}/);
    assert.doesNotMatch(oku('src/components/anasayfa/Setler.astro'), /data-set-icerik-ac/);
  });
} finally { await vite.close(); }
console.log(`\n13.12 düzeltmeleri: ${gecen} geçti, ${kalan} kaldı`);
process.exit(kalan ? 1 : 0);
