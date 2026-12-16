/**
 * QA-06 canlı inceleme (08.12.2026) regresyonları: hakedişte Trendyol satırının ürünü, Hepsiburada ekstresinin günlük
 * otomatik çekimi. Kaynak düzeyinde (dış servise çıkmaz).
 */
import fs from 'node:fs';
import path from 'node:path';
import { test, bitir, assert, KOK, yukle } from '../qa04/_ortam.mjs';

const oku = (d) => fs.readFileSync(path.join(KOK, d), 'utf8').replace(/\r\n/g, '\n');

await test('QA06-CNL-01', 'Hakediş: "TY-<sipariş>" ekstre kimliği satış defterindeki yalın sipariş numarasıyla eşleşir (Ürün kaydı yok hatası)', async () => {
  const s = oku('src/pages/yonetim/finans/hakedis.astro');
  const satir = s.match(/const kayitUrunu = \(no: string\) => \{([^\n]*)\};/)[1];
  const siparisUrunu = new Map([['11903408842', 'fissler-vitaquick-premium-6l']]);
  const urunler = new Map([['fissler-vitaquick-premium-6l', { id: 'fissler-vitaquick-premium-6l' }]]);
  const kayitUrunu = new Function('siparisUrunu', 'urunler', `return (no) => {${satir}};`)(siparisUrunu, urunler);
  assert.equal(kayitUrunu('TY-11903408842')?.id, 'fissler-vitaquick-premium-6l');
  assert.equal(kayitUrunu('11903408842')?.id, 'fissler-vitaquick-premium-6l');
  assert.equal(kayitUrunu('TY-K-abc'), undefined);
});

await test('QA06-CNL-02', 'Otomasyon: Hepsiburada muhasebe ekstresi canlı bağlantıda günde bir (20 sa) kendiliğinden çekilir ve kaydedilir', async () => {
  const s = oku('src/lib/otomasyon.ts');
  const blok = s.slice(s.indexOf('// 4c-2.'), s.indexOf('// 4d.'));
  assert.match(blok, /pazaryeriApiDurumu\('hepsiburada'\) === 'canli'/);
  assert.match(blok, /eskiMi\(hbSon, 20 \* 3600_000\)/);
  assert.match(blok, /hepsiburadaFinansCek\(basT, sonT,/);
  assert.match(blok, /await hbFinansKaydet\(/);
  assert.match(blok, /catch \(e\) \{ ozet\.push/);
});

await test('QA06-CNL-03', 'Sipariş ekonomisi: KDV dahil kalemler + net KDV satırı gösterilen kâra kuruşu kuruşuna toplanır (canlı 11920859099 örneği)', async () => {
  const k = oku('src/components/yonetim/SiparisCalismaPaneli.astro');
  const bas = k.indexOf('const kdvUzlasma = (() => {') + 'const kdvUzlasma = (() => {'.length;
  const govde = k.slice(bas, k.indexOf('\n})();', bas));
  const hesap = (z) => new Function('s', govde)({ kazanc: z });
  // 1.098 TL, komisyon 131,76 · kargo 117,59 · hizmet 13,19 · paketleme 45 · alış 250 · net kâr 408,72 (panelde görülen)
  const z = {
    musteriOdedigi: 109800, kdvHaricGelir: 91500, kesintiKdvHaric: 25628,
    komisyon: 13176, kargoKesintisi: 11759, hizmetKesintisi: 1319, paketleme: 4500,
    urunMaliyeti: 25000, tahminiNetKar: 40872,
  };
  assert.equal(hesap(z), 13174);
  // bağımsız KDV hesabı: satış KDV'si 183 − (komisyon 21,96 + kargo 19,60 + hizmet 2,20 + paketleme 7,50) = 131,74 TL
  assert.equal(18300 - (2196 + 1960 + 220 + 750), 13174);
  assert.equal(z.musteriOdedigi - z.komisyon - z.kargoKesintisi - z.hizmetKesintisi - z.paketleme - z.urunMaliyeti - hesap(z), z.tahminiNetKar);
  assert.equal(hesap({ ...z, urunMaliyeti: undefined, tahminiNetKar: undefined }), 13174, 'alış KDV’si dışarıda tutulur');
  assert.equal(hesap({ ...z, kesintiKdvHaric: undefined }), undefined, 'gider tabanı eksikse fark hesaplanmaz');
  assert.ok(k.includes('E-ticaret stopajı <small class="muted">(hakedişten kesilen vergi)'));
});
const FT = await yukle('/src/lib/faturaTaslak.ts');
await test('QA06-CNL-04', 'Otomatik hazırlık: doğrulanmış ve aktarım günü gelmiş taslaklarda; açık GİB taslağı korunur', async () => {
  const a = (durum, kontroller = [{ seviye: 'bilgi' }], ek = {}) => ({
    tarih: '2026-12-01T12:00:00+03:00', fatura: undefined, internet: {},
    taslak: { durum, kontroller, kayit: undefined, ...ek },
  });
  assert.equal(FT.otoOnayaUygun(a('inceleme')), true);
  assert.equal(FT.otoOnayaUygun(a('degisti')), true, 'düzenlenen taslak yeniden otomatik onaylanır');
  assert.equal(FT.otoOnayaUygun(a('inceleme', [{ seviye: 'uyari', kod: 'tutar-farki-kanal' }])), false, 'tutar teyidi gerekir');
  assert.equal(FT.otoOnayaUygun(a('eksik', [{ seviye: 'engel' }])), false);
  assert.equal(FT.otoOnayaUygun(a('degisti', [], { kayit: { gib: { durum: 'taslak' } } })), false, 'GİB’de açık taslak varken onay yenilenmez (mükerrer koruması)');
  assert.equal(FT.otoOnayaUygun(a('degisti', [], { kayit: { gib: { durum: 'silindi' } } })), true);
  assert.equal(FT.otoOnayaUygun({ fatura: { no: 'X' }, taslak: { durum: 'inceleme', kontroller: [] } }), false);
  assert.equal(FT.otoOnayaUygun(a('onayli', [], { kayit: { onay: { icerik: {} } } })), false);
  const fd = oku('src/lib/finansDepo.ts');
  const govde = fd.slice(fd.indexOf('export function faturaTaslaklariniOtoOnayla'), fd.indexOf('/** Verilmiş onayı geri alır'));
  assert.ok(govde.includes('if (faturasiVar(f, x.anahtar)) continue;'));
  assert.ok(govde.includes("if (t.gib && t.gib.durum !== 'silindi') continue;"));
  assert.match(govde, /kaydeden: 'otomatik'/);
});
await test('QA06-CNL-05', 'İstanbul 15.00 sınırı, ertesi gün ve eksik gönderim bilgisi', () => {
  assert.equal(FT.faturaTaslakGunu('2026-12-31T11:59:59Z'), '2026-12-31');
  assert.equal(FT.faturaTaslakGunu('2026-12-31T12:00:00Z'), '2027-01-01');
  assert.equal(FT.faturaTaslakGunu('2026-12-31T20:00:00+03:00'), '2027-01-01');
  assert.equal(FT.faturaTaslakGunu('2026-12-31'), undefined);
  const a = { tarih: '2026-12-31T12:00:00Z', internet: {}, taslak: { durum: 'inceleme', kontroller: [] } };
  const once = Date.parse('2026-12-31T20:59:59Z');
  const sonra = Date.parse('2026-12-31T21:00:00Z');
  assert.equal(FT.otoOnayaUygun(a, once), false);
  assert.equal(FT.otoOnayaUygun(a, sonra), true);
  a.taslak.kontroller = [{ kod: 'sure', seviye: 'uyari', mesaj: 'Süre' }];
  assert.equal(FT.otoOnayaUygun(a, sonra), true, 'süre uyarısı aktarımı geciktirmez');
  a.taslak.kontroller = [{ kod: 'tasiyici-eksik', seviye: 'uyari', mesaj: 'Taşıyıcı' }];
  assert.equal(FT.otoOnayaUygun(a, sonra), true, 'faturaya yazılmayan taşıyıcı bilgisi bekletmez (13.12)');
  a.taslak.kontroller = [{ kod: 'vkn-kontrol', seviye: 'uyari', mesaj: 'VKN' }];
  assert.equal(FT.otoOnayaUygun(a, sonra), false, 'hatalı vergi numarası bekletir');
});
await test('HB-VADE', 'Ödenmiş satıştan sonraki kesintiler ilk açık vadede görünür, saat dilimi günü değiştirmez', async () => {
  const hb = await yukle('/src/lib/hepsiburadaFinans.ts');
  const om = await yukle('/src/lib/onMuhasebe.ts');
  const kayit = (id, tur, value, gelir, durum, vade) => hb.hbKayitOku({
    id, transactionType: tur, amount: { value }, isIncome: gelir, status: durum, orderNumber: 'T1',
    orderDate: '2026-11-30T23:40:00', dueDate: vade, paymentDate: durum === 'Paid' ? '2026-12-08T00:00:00' : undefined,
  });
  const satirlar = [
    kayit('p', 'Payment', 100, true, 'Paid', '2026-12-08T00:00:00'),
    kayit('k', 'Commission', 10, false, 'WillBePaid', '2027-01-11T21:00:00Z'),
    kayit('t', 'TotalPayment', 100, true, 'Paid', '2026-12-08T00:00:00'),
  ];
  assert.equal(satirlar[0].odeme, '2026-12-07T21:00:00.000Z');
  assert.equal(hb.hbFinansGunu(satirlar[0].odeme), '2026-12-08');
  const [satir] = hb.hbSiparisMutabakati(satirlar, [{ siparisNo: 'T1', hakedis: 9000 }]);
  assert.equal(satir.odendi, false);
  assert.equal(satir.fark, 0);
  assert.equal(hb.hbFinansGunu(satir.vade), '2027-01-12');
  assert.deepEqual(hb.hbOzet(satirlar).vadeler, [['2027-01-12', -1000]]);
  const sonuc = om.hakedisler({ hepsiburada: satirlar, trendyol: [], tahsilatlar: [] }, [], '2026-12-08', '2026-12-08', '2026-12-12').find(x => x.kanal === 'hepsiburada');
  assert.equal(sonuc.platformOdenen, 10000);
  assert.deepEqual(sonuc.takvim, [{ tarih: '2027-01-12', tutar: -1000 }]);
});
await test('HB-TAHMIN', 'Ekstrede kesinti eksikse defter tahmini kesin tutara eklenmez', async () => {
  const om = await yukle('/src/lib/onMuhasebe.ts');
  const finans = { hepsiburada: [{ siparisNo: 'T2', tur: 'Payment', tutar: 10000, gelir: true, durum: 'WillBePaid' }], trendyol: [], tahsilatlar: [] };
  const defter = [{ siparisNo: 'T2', kanal: 'hepsiburada', tur: 'satis', durum: 'tahmini', hakedis: 8100 }];
  const h = om.hakedisler(finans, defter, '2026-12-01', '2026-12-31').find(x => x.kanal === 'hepsiburada');
  assert.equal(h.bekleyenKesin, 0);
  assert.equal(h.bekleyenTahmini, 8100);
});
await test('HB-ZPL', 'Düz ve Base64 ZPL kolileri birlikte okunur, eksik etiket işaretlenir', async () => {
  const api = await yukle('/src/lib/hepsiburadaApi.ts');
  const once = globalThis.fetch;
  const zpl = '^XA^FO10,10^FDTEST^FS^XZ';
  Object.assign(process.env, { HEPSIBURADA_ORTAM: 'test', HEPSIBURADA_MERCHANT_ID: '00000000-0000-0000-0000-000000000001', HEPSIBURADA_USER_AGENT: 'qa', HEPSIBURADA_KULLANICI: 'test', HEPSIBURADA_PAROLA: 'test' });
  globalThis.fetch = async () => Response.json({ data: [zpl, Buffer.from(zpl).toString('base64'), ''] });
  try {
    const etiket = await api.hbOrtakEtiketler('TEST', 'zpl');
    assert.deepEqual(etiket.map(e => e.veri?.toString()), [zpl, zpl, undefined]);
    assert.match(etiket[2].hata, /3\. sıradaki etiket/);
  } finally {
    globalThis.fetch = once;
    for (const k of Object.keys(process.env)) if (k.startsWith('HEPSIBURADA_')) delete process.env[k];
  }
});
await bitir('qa06-canli-duzeltmeler');
