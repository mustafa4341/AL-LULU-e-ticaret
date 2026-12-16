/**
 * Panel özellik envanteri + ekran görüntüsü (13.12.2026) — tasarım yenilemesinde ÖZELLİK KAYBI olmadığını ölçer.
 * Her panel adresinde: form (eylem, yöntem), name/id/data-* öznitelikleri, bağlantı adresleri, düğme yazıları; ayrıca HTTP durumu, konsol hatası,
 * yatay taşma, farklı yazı boyu / renk sayısı. Yalnız yerel test panelinde çalışır.
 *   node tests/tasarim/envanter.mjs <http://127.0.0.1:4331> <giris.txt> <çıktı klasörü> <playwright-core klasörü> [genişlik=1440] [süzgeç]
 *   node tests/tasarim/envanter.mjs karsilastir <önceki.json> <sonraki.json>
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [a1, a2, a3] = process.argv.slice(2);
/** Sayfa yenilendikçe değişen değerler (işlem anahtarı, tarih, sürüm) karşılaştırmaya girmez */
const temiz = (x) => x.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, '<uuid>').replace(/\d{4}-\d{2}-\d{2}/g, '<gün>').replace(/(surum|an|t)=\d+/g, '$1=<n>');
if (a1 === 'karsilastir') {
  const o = JSON.parse(fs.readFileSync(a2, 'utf8')); const s = JSON.parse(fs.readFileSync(a3, 'utf8'));
  let kayip = 0;
  for (const [rota, e] of Object.entries(o)) {
    const y = s[rota];
    if (!y) { console.log(`KAYIP SAYFA ${rota}`); kayip++; continue; }
    for (const tur of ['form', 'name', 'id', 'data', 'href', 'dugme']) {
      const eksik = e[tur].filter((x) => !y[tur].includes(x));
      if (eksik.length) { kayip += eksik.length; console.log(`${rota} · ${tur}: ${eksik.slice(0, 12).join(' | ')}${eksik.length > 12 ? ` … +${eksik.length - 12}` : ''}`); }
    }
  }
  console.log(kayip ? `\n${kayip} öğe önceki sürümde var, yenisinde yok (bilerek taşındıysa açıklanmalı).` : '\nKayıp yok: bütün form, alan, bağlantı ve düğmeler yeni sürümde de var.');
  process.exit(0);
}

const [cikti, pw, genislik = '1440', suzgec] = process.argv.slice(4);
const kok = new URL(a1);
if (!['127.0.0.1', 'localhost'].includes(kok.hostname)) throw new Error('Yalnız yerel test panelinde çalışır.');
const { chromium } = await import(pathToFileURL(path.join(pw, 'index.mjs')).href);
fs.mkdirSync(cikti, { recursive: true });
const tarayici = await chromium.launch();
const g = Number(genislik);
const baglam = await tarayici.newContext({ viewport: { width: g, height: g < 768 ? 812 : 900 }, deviceScaleFactor: 1 });
const s = await baglam.newPage();
await s.goto(new URL('/yonetim/giris', kok).href);
await s.fill('#parola', fs.readFileSync(a2, 'utf8').trim());
await Promise.all([s.waitForNavigation(), s.click('button[type="submit"]')]);
const ilk = async (liste, uyar) => { await s.goto(new URL(liste, kok).href); return s.$$eval('a[href]', (l) => l.map((x) => x.getAttribute('href'))).then((l) => l.find((h) => uyar.test(h))); };
const sec = (h) => h && decodeURIComponent(new URL(h, kok).searchParams.get('sec'));
const web = '/yonetim/siparisler/' + sec(await ilk('/yonetim/siparisler?kanal=web&durum=tumu', /sec=web/))?.replace('web:', '');
const py = '/yonetim/siparisler/pazaryeri/' + sec(await ilk('/yonetim/siparisler?kanal=trendyol&durum=tumu', /sec=trendyol/));
const ROTALAR = ['/yonetim', '/yonetim/siparisler', '/yonetim/siparisler?durum=tumu', web, py, '/yonetim/siparisler/hazirlik', '/yonetim/siparisler/hazirlik/paketle', '/yonetim/siparisler/hazirlik/belgeler', '/yonetim/siparisler/iadeler', '/yonetim/siparisler/sorular',
  '/yonetim/urunler', '/yonetim/urunler/yeni', '/yonetim/urunler/fissler-buhar-aparati-22', '/yonetim/urunler/stok', '/yonetim/urunler/toplu', '/yonetim/setler', '/yonetim/kategoriler',
  '/yonetim/fiyatlar', '/yonetim/fiyatlar/kurallar', '/yonetim/fiyatlar/kampanyalar', '/yonetim/fiyatlar/buybox', '/yonetim/fiyatlar/pazar', '/yonetim/fiyatlar/hepsiburada/hesaplayici',
  '/yonetim/kanallar', '/yonetim/kanallar/eslestirme', '/yonetim/kanallar/ilanlar/trendyol', '/yonetim/kanallar/ilanlar/hepsiburada', '/yonetim/kanallar/ilanlar/yeni/trendyol', '/yonetim/kanallar/ilanlar/yeni/hepsiburada', '/yonetim/kanallar/senkron', '/yonetim/kanallar/otomasyon',
  '/yonetim/finans', '/yonetim/finans/karlilik', '/yonetim/finans/kaynak', '/yonetim/finans/cetele', '/yonetim/finans/hakedis', '/yonetim/finans/alis', '/yonetim/finans/maliyet-gecmisi', '/yonetim/finans/giderler', '/yonetim/finans/paketleme', '/yonetim/finans/faturalar', '/yonetim/finans/vergi', '/yonetim/finans/raporlar',
  '/yonetim/site-duzeni', '/yonetim/site-duzeni?bolum=duyuru', '/yonetim/site-duzeni?bolum=sss', '/yonetim/site-duzeni?bolum=iletisim', '/yonetim/site-duzeni?bolum=tadilat', '/yonetim/fiyat-onizleme', '/yonetim/yorumlar',
  '/yonetim/ayarlar', '/yonetim/ayarlar?bolum=kargo', '/yonetim/ayarlar?bolum=bildirim', '/yonetim/ayarlar?bolum=guvenlik', '/yonetim/ayarlar?bolum=sistem', '/yonetim/servis-kontrol', '/yonetim/yapilacaklar'].filter(Boolean).filter((x) => !suzgec || new RegExp(suzgec).test(x));
const sonuc = {};
for (const rota of ROTALAR) {
  const hatalar = []; const d1 = (m) => m.type() === 'error' && hatalar.push(m.text().slice(0, 180)); const d2 = (e) => hatalar.push('sayfa: ' + e.message.slice(0, 180));
  s.on('console', d1); s.on('pageerror', d2);
  const t0 = Date.now();
  const y = await s.goto(new URL(rota, kok).href, { waitUntil: 'load', timeout: 90_000 }).catch((e) => ({ status: () => 0, e }));
  await s.waitForTimeout(350);
  const ms = Date.now() - t0;
  const e = await s.evaluate(() => {
    const t = (l) => [...new Set(l)].sort();
    const hepsi = [...document.body.querySelectorAll('*')].filter((x) => !x.closest('svg[width="0"]'));
    const goz = hepsi.filter((x) => x.offsetParent !== null && [...x.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()));
    const st = goz.map((x) => getComputedStyle(x));
    const w = innerWidth;
    const kay = (el) => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) if (['auto', 'scroll', 'hidden', 'clip'].includes(getComputedStyle(p).overflowX)) return true; return false; };
    return {
      form: t([...document.forms].map((f) => `${f.method} ${f.getAttribute('action') ?? ''}`)),
      name: t([...document.querySelectorAll('[name]')].map((x) => `${x.tagName.toLowerCase()}[${x.name || x.getAttribute('name')}]${['hidden', 'submit', 'radio'].includes(x.type) ? '=' + String(x.value).slice(0, 60) : ''}`)),
      id: t([...document.querySelectorAll('[id]')].map((x) => x.getAttribute('id')).filter((x) => !x.startsWith('i-'))),
      data: t(hepsi.flatMap((x) => [...x.attributes].map((a) => a.name)).filter((n) => n.startsWith('data-') && !n.startsWith('data-astro'))),
      href: t([...document.querySelectorAll('a[href]')].map((x) => x.getAttribute('href'))),
      dugme: t([...document.querySelectorAll('button, summary, input[type=submit]')].map((x) => (x.getAttribute('aria-label') || x.textContent || x.value || '').replace(/\s+/g, ' ').trim().slice(0, 70)).filter(Boolean)),
      yaziBoyu: t(st.map((x) => x.fontSize)), renk: t(st.map((x) => x.color)).length, zemin: t(hepsi.filter((x) => x.offsetParent).map((x) => getComputedStyle(x).backgroundColor)).length,
      tasma: document.documentElement.scrollWidth > w + 1 ? [...document.querySelectorAll('main *')].filter((x) => x.getBoundingClientRect().right > w + 1 && !kay(x)).slice(0, 4).map((x) => x.tagName.toLowerCase() + '.' + String(x.className).split(' ')[0]) : [],
      yukseklik: document.documentElement.scrollHeight,
    };
  }).catch((x) => ({ form: [], name: [], id: [], data: [], href: [], dugme: [], yaziBoyu: [], tasma: ['?'], hata: String(x) }));
  for (const k of ['form', 'name', 'id', 'href', 'dugme']) e[k] = [...new Set(e[k].map(temiz))];
  sonuc[rota.startsWith('/yonetim/siparisler/AL') ? 'WEB-SIPARIS' : rota.includes('/pazaryeri/') ? 'PY-SIPARIS' : rota] = { durum: y.status(), ms, hatalar, ...e };
  const ad = (rota.replace(/^\/yonetim/, '').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'is-merkezi').slice(0, 60);
  await s.screenshot({ path: path.join(cikti, `${ad}-${g}.jpg`), type: 'jpeg', quality: 72, fullPage: false });
  if (process.env.TAM) await s.screenshot({ path: path.join(cikti, `${ad}-${g}-tam.jpg`), type: 'jpeg', quality: 60, fullPage: true });
  console.log(`${y.status()} ${ms}ms ${rota} · ${e.yaziBoyu.length} yazı boyu · ${e.zemin} zemin${e.tasma.length ? ' · TAŞMA ' + e.tasma.join(',') : ''}${hatalar.length ? ' · HATA ' + hatalar[0] : ''}`);
  s.off('console', d1); s.off('pageerror', d2);
}
fs.writeFileSync(path.join(cikti, `envanter-${g}.json`), JSON.stringify(sonuc, null, 1));
await tarayici.close();
