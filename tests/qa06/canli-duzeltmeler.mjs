/**
 * QA-06 canlı inceleme (08.12.2026) regresyonları: hakedişte Trendyol satırının ürünü, Hepsiburada ekstresinin günlük
 * otomatik çekimi. Kaynak düzeyinde (dış servise çıkmaz).
 */
import fs from 'node:fs';
import path from 'node:path';
import { test, bitir, assert, KOK } from '../qa04/_ortam.mjs';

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

await bitir('qa06-canli-duzeltmeler');
