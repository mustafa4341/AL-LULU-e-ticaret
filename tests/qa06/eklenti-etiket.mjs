/**
 * QA-06 (08.12.2026) — GİB eklentisinden kargo etiketi: fatura öncesi/sonrası, tekil/toplu düğmeler panelin ORTAK etiket
 * servisini açar (ikinci etiket sistemi yok). Anahtarlar sunucunun etiketAnahtari() biçimine uymalı; 100'lük parçalara bölünür.
 */
import fs from 'node:fs';
import path from 'node:path';
import { test, bitir, yukle, assert, KOK } from '../qa04/_ortam.mjs';

const E = await yukle('/src/lib/kargoEtiket.ts');
const kaynak = fs.readFileSync(path.join(KOK, 'araclar/gib-eklentisi/gib.js'), 'utf8').replace(/\r\n/g, '\n');
const govde = kaynak.match(/const ETIKET_ADRESI = [\s\S]*?\n  }\n/)[0];
const acilan = [];
const etiketAc = new Function('window', govde + '\nreturn etiketAc;')({ open: (u) => acilan.push(u) });

await test('QA06-ETK-EKL-01', 'Eklenti etiket adresi panelin ortak etiket rotasıdır ve taslak anahtarları sunucuda tanınır', async () => {
  assert.ok(fs.existsSync(path.join(KOK, 'src/pages/yonetim/siparisler/kargo-etiketi.ts')));
  assert.match(govde, /alluluhome\.com\/yonetim\/siparisler\/kargo-etiketi/);
  for (const a of ['hepsiburada:hepsiburada-4179952226', 'trendyol:trendyol-4413526322', 'web:AL261127-5151'])
    assert.ok(E.etiketAnahtari(a), a);
});

await test('QA06-ETK-EKL-02', 'Toplu: 250 sipariş 100/100/50 olarak üç sekmede açılır, tekrar eden anahtar bir kez gider; sınır sunucuyla aynı', async () => {
  acilan.length = 0;
  const l = Array.from({ length: 250 }, (_, i) => 'trendyol:trendyol-' + (1000 + i));
  etiketAc([...l, l[0], '']);
  assert.deepEqual(acilan.map((u) => new URL(u).searchParams.getAll('id').length), [100, 100, 50]);
  assert.equal(E.ETIKET_SINIRI, 100);
  acilan.length = 0; etiketAc(['web:AL1']);
  assert.equal(acilan.length, 1);
});

await test('QA06-ETK-EKL-03', 'Düğmeler: bekleyen taslakta (fatura öncesi) tekil+toplu, imzalı belgede (fatura sonrası) tekil+toplu; test portalında yok', async () => {
  assert.match(kaynak, /if \(!test\) k\.append\(etiketDugmesi\('Kargo etiketi', \[p\.anahtar\]\)\)/);
  assert.match(kaynak, /if \(!test && liste\.length > 1\) taslaklar\.append\(etiketDugmesi\(`Kargo etiketlerini yazdır/);
  assert.match(kaynak, /const panelKaydi = !test && olusan\[/);
  assert.match(kaynak, /Faturası kesilenlerin kargo etiketleri/);
});

await test('QA06-ETK-EKL-04', 'Ayrı "Kargo etiketleri" bölümü: taslak oluşturulduktan sonra (bekleyen listesinden çıksa da) son 10 günün taslakları için toplu/tekil etiket', async () => {
  assert.ok(kaynak.includes('`Kargo etiketleri (${etiketListe.size})`'));
  assert.ok(kaynak.includes('for (const x of Object.values(ol))'));
  assert.ok(kaynak.includes('x.test || !x.anahtar || Date.now() - Number(x.zaman || 0) > 10 * GUN'));
  assert.ok(kaynak.includes('Hepsinin etiketini yazdır'));
});
await bitir('qa06-eklenti-etiket');
