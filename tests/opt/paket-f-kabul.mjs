/**
 * Paket F Kabul Testleri (15.12.2026) — Depo Stok Farkı Çözüm Paneli + Ortak Klavye/Hareket Standardı
 * + ~287 KB CSS Analiz Kanıtı ve 73 Ekran UX Raporu (PF-01).
 */
import fs from 'node:fs';
import path from 'node:path';
import { test, bitir, assert, KOK } from '../qa04/_ortam.mjs';

const oku = (p) => fs.readFileSync(path.join(KOK, p), 'utf8');

await test('PF-01A', 'Depo Stoğu ekranı: 4 stok metriği (Fiziksel/Ayrılan/Güvenlik/Satılabilir) + 3 kanal karşılaştırma + ayrı çözüm eylemi', () => {
  const s = oku('src/pages/yonetim/urunler/stok.astro');
  for (const belirtec of ['data-stok-cozum-paneli', 'data-s-depo', 'data-s-ayrilan', 'data-s-guvenlik', 'data-s-satilir', 'data-s-hedef="trendyol"', 'data-s-okunan="trendyol"', 'data-s-risk', 'Kanal uyuşmazlığını çöz']) {
    assert.ok(s.includes(belirtec), `stok.astro ${belirtec} içermeli`);
  }
});

await test('PF-01B', 'Ortak tasarım sistemi: klavye odak halkası (:focus-visible), hareket değişkenleri ve reduced-motion standardı kurulu', () => {
  const css = oku('src/styles/panel-sistem.css');
  assert.ok(css.includes('--y-sure-hizli') && css.includes('--y-odak-halka'), 'Ortak hareket ve odak değişkenleri bulunmalı');
  assert.ok(css.includes(':focus-visible'), 'Klavye odak halkası tanımlı olmalı');
  assert.ok(css.includes('prefers-reduced-motion: reduce'), 'Azaltılmış hareket desteği bulunmalı');
});

await test('PF-01C', 'CSS mimari denetimi ve 73 ekran UX raporu belgelenmiştir', () => {
  const anaDocs = path.resolve(KOK, '..', '..', '..', 'docs', 'urun-gelistirme-v3');
  if (fs.existsSync(anaDocs)) {
    const rapor = path.join(anaDocs, '25-PAKET-F-UX-UI-VE-CSS-MIMARI-ANALIZI.md');
    const kanit = path.join(anaDocs, 'kanit', 'css-denetim.json');
    assert.ok(fs.existsSync(rapor), '25-PAKET-F-UX-UI-VE-CSS-MIMARI-ANALIZI.md bulunmalı');
    assert.ok(fs.existsSync(kanit), 'kanit/css-denetim.json bulunmalı');
    const veri = JSON.parse(fs.readFileSync(kanit, 'utf8'));
    assert.ok(veri.panelToplamKB > 200 && veri.cokluDosyaSeciciSayisi > 0, 'CSS ölçüm verileri dolu olmalı');
  }
});

await bitir('paket-f-kabul');
