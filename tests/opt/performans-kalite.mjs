/**
 * OPT-05 / P0-3 · P2-2 · P3-1 — Performans ve kalite (07.12.2026).
 * İstek kapsamlı önbellek (yalnız tek istek, kopya, yazınca taze), panelde gereksiz satış adedi sorgusu yok, tek sipariş okuma (geri
 * dönüşlü), yedek budama işlevi (yalnız elle, varsayılan prova), font alt kümeleri (Türkçe harfler korunur), ödemede sunucu doğrulaması,
 * ölü kod. Dış ağ yok, canlı veri yok. Çalıştırma: node tests/opt/performans-kalite.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { test, bitir, yukle, assert, KOK } from '../qa04/_ortam.mjs';

const IO = await yukle('/src/lib/istekOnbellegi.ts');
const FD = await yukle('/src/lib/finansDepo.ts');
const oku = (d) => fs.readFileSync(path.join(KOK, d), 'utf8');

await test('OPT05-ONB-01', 'İstek önbelleği: kapsam içinde bir kez okur, her çağırana ayrı kopya; kapsam dışında her seferinde okur; silince yeniden okur; hata saklanmaz', async () => {
  let okuma = 0;
  const kaynak = async () => { okuma++; return { liste: [1, 2, 3] }; };
  await IO.istekKapsami(async () => {
    const a = await IO.istekIcinde('x', kaynak);
    const b = await IO.istekIcinde('x', kaynak);
    assert.equal(okuma, 1);
    assert.notEqual(a, b, 'ayrı nesne');
    a.liste.push(99);
    assert.deepEqual((await IO.istekIcinde('x', kaynak)).liste, [1, 2, 3], 'bir çağıranın değişikliği diğerine geçmez');
    IO.istekOnbellegiSil('x');
    await IO.istekIcinde('x', kaynak);
    assert.equal(okuma, 2, 'silinince taze okuma');
    let hataSay = 0;
    const hatali = async () => { hataSay++; throw new Error('ağ'); };
    await assert.rejects(IO.istekIcinde('h', hatali));
    await assert.rejects(IO.istekIcinde('h', hatali));
    assert.equal(hataSay, 2, 'hata önbellekte kalmaz');
  });
  await IO.istekIcinde('x', kaynak); await IO.istekIcinde('x', kaynak);
  assert.equal(okuma, 4, 'kapsam dışı (POST, zamanlayıcı, vitrin) her zaman taze');
  // İki ayrı istek aynı anda: önbellek paylaşılmaz
  let say = 0;
  const k2 = async () => ({ n: ++say });
  const [r1, r2] = await Promise.all([IO.istekKapsami(() => IO.istekIcinde('y', k2)), IO.istekKapsami(() => IO.istekIcinde('y', k2))]);
  assert.notEqual(r1.n, r2.n, 'istekler arası paylaşım yok');
});

await test('OPT05-ONB-02', 'Finans: aynı istekte okuma paylaşılır ama yazma taze okur ve sonraki okuma yazılanı görür (koşullu yazma bozulmaz)', async () => {
  await IO.istekKapsami(async () => {
    const a = await FD.finansOku();
    const b = await FD.finansOku();
    assert.notEqual(a, b);
    a.fiyatOnaylari.push({ sahte: true });
    assert.equal((await FD.finansOku()).fiyatOnaylari.length, b.fiyatOnaylari.length, 'mutasyon sızmaz');
    const once = b.fiyatOnaylari.length;
    await FD.fiyatOnaylariniKaydet([{ kanal: 'web', urunId: 'u1', ad: 'QA', fiyat: 100, tur: 'zarar', gerekce: 'performans testi', kaynak: 'test' }]);
    assert.equal((await FD.finansOku()).fiyatOnaylari.length, once + 1, 'yazmadan sonra aynı istekte taze');
    await FD.fiyatOnaylariniKaydet([{ kanal: 'web', urunId: 'u1', ad: 'QA', fiyat: 100, tur: 'zarar', gerekce: 'ikinci yazma', kaynak: 'test' }]);
    assert.equal((await FD.finansOku()).fiyatOnaylari.length, once + 2, 'art arda iki yazma çakışmasız');
  });
});

await test('OPT05-ONB-03', 'Middleware: önbellek yalnız panel GET isteğinde; panel isteğinde vitrin satış adetleri okunmaz', async () => {
  const m = oku('src/middleware.ts');
  assert.match(m, /const panelGet = \['GET', 'HEAD'\]\.includes\(ctx\.request\.method\) && \(ctx\.url\.pathname === '\/yonetim' \|\| ctx\.url\.pathname\.startsWith\('\/yonetim\/'\)\);/);
  assert.match(m, /return panelGet \? istekKapsami\(\(\) => asilIstek\(ctx, next\)\) : asilIstek\(ctx, next\);/);
  assert.match(m, /katalogDosyasi \|\| panel \? undefined : satisAdetleri\(\)/);
  assert.match(oku('src/lib/pazaryeriDepo.ts'), /istekOnbellegiSil\('envanter'\)/, 'kanal ayarı yazılınca aynı istekte taze');
  assert.match(oku('src/lib/finansDepo.ts'), /istekOnbellegiSil\('finans'\);\r?\n\s+return await islem\(\);/, 'finans yazması her denemede taze okur');
});

await test('OPT05-SIP-01', 'Tek sipariş okuma: işlev yoksa eski yola düşer; migration salt okuma, sunucu yetkisi, aynı JSON biçimi', async () => {
  const d = oku('src/lib/depo.ts');
  assert.match(d, /sb\.rpc\('siparis_oku', \{ p_no: no \}\)/);
  assert.match(d, /return \(await siparisleriOku\(\)\)\.find\(\(x\) => x\.no === no\);/, 'geri dönüş');
  for (const s of ['src/pages/siparis/[no].astro', 'src/pages/yonetim/siparisler/[no].astro']) assert.match(oku(s), /await siparisOku\(/, s);
  const sql = oku('supabase/migrations/20261207120000_siparis_oku_tekil.sql');
  assert.match(sql, /if not public\.sunucu_yetkili_mi\(\) then/);
  assert.match(sql, /revoke all on function public\.siparis_oku\(text\) from public, anon, authenticated;/);
  assert.ok(!/\b(insert|update|delete)\b/i.test(sql.replace(/--.*$/gm, '')), 'salt okuma');
  const eski = oku('supabase/migrations/20261202102000_havale_rezervasyonu.sql');
  for (const alan of ["'urunlerToplami'", "'rezervasyonBitis'", "'stokDusuldu'", "'sozlesmeSurumu'"]) assert.ok(eski.includes(alan) && sql.includes(alan), alan);
  assert.equal(oku('src/lib/surum.ts').match(/GEREKLI_SEMA = (\d+)/)[1], '20261202105000', 'uygulama yeni migration olmadan da çalışır (beklenen şema değişmedi)');
});

await test('OPT05-YEDEK-01', 'Yedek budama: yalnız elle, varsayılan prova (silmez), zamanlayıcı/tetikleyici yok; politika 50 anlık + 30 gün günlük + aylık', async () => {
  const sql = oku('supabase/migrations/20261207121000_magaza_yedek_budama_islevi.sql');
  assert.match(sql, /magaza_yedekleri_buda\(p_uygula boolean DEFAULT false\)/);
  assert.match(sql, /if p_uygula then\s+delete/);
  const kod = sql.replace(/--.*$/gm, '');
  assert.ok(!/cron\.schedule|create trigger/i.test(kod), 'kendiliğinden çalışmaz');
  assert.match(kod, /limit 50/);
  assert.match(kod, /interval '30 days'/);
  assert.match(kod, /date_trunc\('month'/);
  assert.ok(!/magaza_yedekleri_buda/.test(oku('src/lib/otomasyon.ts') + oku('src/lib/pazaryeriSenkron.ts')), 'uygulama kodu budamayı çağırmaz');
});

await test('OPT05-FONT-01', 'Fontlar: yalnız latin + latin-ext (woff2), her yüzde unicode-range; Türkçe ç ğ ı İ ö ş ü Ç Ğ Ö Ş Ü her ağırlıkta kapsanır', async () => {
  const turkce = [...'çğıİöşüÇĞÖŞÜâîû'].map((c) => c.codePointAt(0));
  const aralik = (r) => r.split(',').map((x) => x.trim().replace(/^U\+/i, '')).map((x) => { const [a, b] = x.split('-'); return [parseInt(a, 16), parseInt(b ?? a, 16)]; });
  for (const [dosya, aileler] of [['src/styles/fontlar-panel.css', ['Inter']], ['src/styles/fontlar-site.css', ['Inter', 'Cormorant Garamond']]]) {
    const css = oku(dosya);
    assert.ok(!/\.woff\)|format\('woff'\)|cyrillic|greek|vietnamese/i.test(css), `${dosya}: yalnız latin/latin-ext woff2`);
    const yuzler = [...css.matchAll(/@font-face \{([^}]*)\}/g)].map((m) => m[1]);
    const gruplar = new Map();
    for (const y of yuzler) {
      const aile = /font-family: '([^']+)'/.exec(y)[1], agirlik = /font-weight: (\d+)/.exec(y)[1], stil = /font-style: (\w+)/.exec(y)[1];
      const ur = /unicode-range: ([^;]+);/.exec(y);
      assert.ok(ur, `${dosya} ${aile} ${agirlik}: unicode-range yok (alt kümeler birbirini gölgeler)`);
      const k = `${aile}/${agirlik}/${stil}`;
      gruplar.set(k, [...(gruplar.get(k) ?? []), ...aralik(ur[1])]);
      const url = /url\('([^']+)'\)/.exec(y)[1];
      assert.ok(fs.existsSync(path.resolve(KOK, 'src/styles', url)), `${url} bulunamadı`);
    }
    for (const aile of aileler) assert.ok([...gruplar.keys()].some((k) => k.startsWith(aile + '/')), `${dosya}: ${aile}`);
    for (const [k, araliklar] of gruplar) {
      for (const cp of [...turkce, 0x41, 0x7a]) assert.ok(araliklar.some(([a, b]) => cp >= a && cp <= b), `${k}: U+${cp.toString(16)} kapsanmıyor`);
    }
  }
  for (const d of ['src/layouts/Base.astro', 'src/layouts/Yonetim.astro', 'src/components/BakimSayfasi.astro']) assert.ok(!/@fontsource\//.test(oku(d)), `${d}: tüm alt kümeleri yükleyen paket CSS'i kalmamalı`);
});

await test('OPT05-ODEME-01', 'Ödeme: fiyat ve toplam sunucuda yeniden hesaplanır, beklenen toplam tutmazsa sipariş durur; vitrine önbellek eklenmedi', async () => {
  const s = oku('src/pages/api/siparis.ts');
  assert.match(s, /k\.site\.kuponlar\?\.find\(x => x\.aktif && x\.kod === d\.kupon\)/, 'kupon tutarı sunucuda kayıtlı kuraldan alınır');
  assert.match(s, /const hesap = sepetHesapla\(d\.kalemler, ik, kupon\);/);
  assert.match(s, /d\.kupon && \(!hesap\.kuponIndirimi/, 'uygulanamayan kuponla sipariş alınmaz');
  assert.match(s, /if \(hesap\.toplam !== d\.beklenenToplam\)/);
  assert.match(oku('src/lib/depo.ts'), /if \(error\?\.code === 'PT422'\) throw new StokYetersiz\(\);/, 'stok veritabanı işlevinde kilitli kontrol');
  assert.ok(!/s-maxage|stale-while-revalidate/.test(oku('src/middleware.ts')), 'vitrin HTTP önbelleği eklenmedi');
});

await test('OPT05-OLU-01', 'Ölü kod: başvurusu olmayan bileşen ve işlevler kaldırıldı (src + tests taraması)', async () => {
  assert.ok(!fs.existsSync(path.join(KOK, 'src/components/anasayfa/Hero.astro')));
  assert.ok(!fs.existsSync(path.join(KOK, 'src/components/yonetim/KanalOzeti.astro')));
  const p = oku('src/lib/pazaryeri.ts');
  assert.ok(!/export function kanalSatisFiyati|export const eslesmeKaydi/.test(p));
});

await bitir('opt05-performans-kalite');
