/**
 * QA-04 §17 — Panel ekranlarının 8 ekran genişliğinde taranması (YALNIZ yalıtılmış sanal panelde: tests/qa04/sanal-sunucu.mjs).
 *
 * Her panel ekranı × 8 genişlik (320, 360, 375, 390, 414, 768, 1024, 1440): HTTP durumu, sayfanın yatay taşması (ekran dışına çıkan,
 * kaydırılabilir bir kutunun içinde olmayan öğe), konsol/sayfa hataları. 375 ve 1440 genişliğinde tam sayfa görüntü alınır.
 * Canlı siteye BAĞLANMAZ: adres yalnız 127.0.0.1 olabilir; parola sanal sunucunun geçici klasöründeki giris.txt'den okunur.
 *
 * Kullanım: node tests/qa04/ekran-tarama.mjs <http://127.0.0.1:4329> <giris.txt yolu> <çıktı klasörü> [playwright-core klasörü]
 * Playwright bu depoya bağımlılık olarak eklenmedi; yereldeki playwright-core klasörü verilir (yoksa PLAYWRIGHT_CORE ortam değişkeni).
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [adres, girisDosyasi, cikti, pwYol = process.env.PLAYWRIGHT_CORE] = process.argv.slice(2);
const kok = new URL(adres);
if (!['127.0.0.1', 'localhost'].includes(kok.hostname)) throw new Error('Ekran taraması yalnız yerel sanal panelde çalışır.');
const { chromium } = await import(pathToFileURL(path.join(pwYol, 'index.mjs')).href);
const GENISLIKLER = [320, 360, 375, 390, 414, 768, 1024, 1440];
const GORUNTU = new Set([375, 1440]);
const HARIC = /\/(cikis|tadilat|yedek|gorunum|giris)(\b|\/|$)|\.(ts|xml|csv|xlsx|zip|pdf)$|\/(belge|rapor|etiket|maliyet-indir|toplu-indir|fatura-dosya)(\b|$)/;
fs.mkdirSync(path.join(cikti, 'goruntu'), { recursive: true });

const tarayici = await chromium.launch();
const baglam = await tarayici.newContext({ viewport: { width: 1440, height: 900 } });
const sayfa = await baglam.newPage();
// Giriş (test parolası; yalnız bu yerel sanal kopyada geçerli)
await sayfa.goto(new URL('/yonetim/giris', kok).href);
await sayfa.fill('#parola', fs.readFileSync(girisDosyasi, 'utf8').trim());
await Promise.all([sayfa.waitForNavigation(), sayfa.click('button[type="submit"]')]);
if (new URL(sayfa.url()).pathname.includes('giris')) throw new Error('Sanal panele giriş yapılamadı');

// Rotalar: menüdeki bütün panel bağlantıları + birer ürün ve sipariş ayrıntısı
await sayfa.goto(new URL('/yonetim', kok).href);
const menu = await sayfa.$$eval('a[href^="/yonetim"]', (a) => a.map((x) => x.getAttribute('href')));
const urunId = await sayfa.goto(new URL('/yonetim/urunler', kok).href).then(() => sayfa.$$eval('a[href^="/yonetim/urunler/"]', (a) => a.map((x) => x.getAttribute('href')).find((h) => !/\/(yeni|stok|toplu)/.test(h))));
const SADECE = process.env.QA04_EKRAN_ROTA ? new RegExp(process.env.QA04_EKRAN_ROTA) : undefined;
const rotalar = [...new Set([...menu, urunId, '/yonetim/siparisler/AL-QA04-1', '/yonetim/urunler/yeni', '/yonetim/finans/trendyol-karlilik']
  .filter(Boolean).map((h) => h.split('#')[0]).filter((h) => !HARIC.test(h.split('?')[0])))].filter((h) => !SADECE || SADECE.test(h)).sort();
console.log(`${rotalar.length} ekran × ${GENISLIKLER.length} genişlik`);

const sonuclar = [];
for (const rota of rotalar) {
  for (const g of GENISLIKLER) {
    const hatalar = [];
    const dinle = (m) => { if (m.type() === 'error') hatalar.push(m.text().slice(0, 160)); };
    const sayfaHata = (e) => hatalar.push('sayfa: ' + String(e.message).slice(0, 160));
    sayfa.on('console', dinle); sayfa.on('pageerror', sayfaHata);
    await sayfa.setViewportSize({ width: g, height: g < 768 ? 800 : 900 });
    const yanit = await sayfa.goto(new URL(rota, kok).href, { waitUntil: 'networkidle' }).catch((e) => ({ status: () => 0, hata: e.message }));
    const olcum = await sayfa.evaluate(() => {
      const w = window.innerWidth;
      const kaydirilabilir = (el) => {
        for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
          const s = getComputedStyle(p);
          if (['auto', 'scroll', 'hidden', 'clip'].includes(s.overflowX)) return true;
        }
        return false;
      };
      const tasan = [];
      for (const el of document.querySelectorAll('body *')) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        if (r.right > w + 1 && !kaydirilabilir(el) && getComputedStyle(el).position !== 'fixed') {
          const ad = el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '');
          tasan.push(`${ad} (+${Math.round(r.right - w)}px)`);
        }
      }
      return { tasma: document.documentElement.scrollWidth - w, tasan: tasan.slice(0, 4), baslik: document.querySelector('h1')?.textContent?.trim().slice(0, 60) ?? '' };
    });
    const son = new URL(sayfa.url()).pathname;
    if (GORUNTU.has(g)) await sayfa.screenshot({ path: path.join(cikti, 'goruntu', `${rota === '/yonetim' ? 'is-merkezi' : rota.replace(/^\/yonetim\//, '').replace(/[/?=&]/g, '_')}-${g}.jpg`), fullPage: true, type: 'jpeg', quality: 55 });
    sayfa.off('console', dinle); sayfa.off('pageerror', sayfaHata);
    sonuclar.push({ rota, genislik: g, durum: yanit.status(), son, tasma: olcum.tasma, tasan: olcum.tasan, hatalar, baslik: olcum.baslik });
    const sorun = yanit.status() !== 200 || olcum.tasma > 1 || hatalar.length;
    console.log(`${sorun ? 'SORUN' : 'ok   '} ${String(g).padStart(4)} ${yanit.status()} ${rota}${son !== rota.split('?')[0] ? ' → ' + son : ''}${olcum.tasma > 1 ? ` taşma ${olcum.tasma}px: ${olcum.tasan.join(', ')}` : ''}${hatalar.length ? ' hata: ' + hatalar[0] : ''}`);
  }
}
await tarayici.close();
fs.writeFileSync(path.join(cikti, 'sonuclar.json'), JSON.stringify(sonuclar, null, 2));
const sorunlu = sonuclar.filter((s) => s.durum !== 200 || s.tasma > 1 || s.hatalar.length);
fs.writeFileSync(path.join(cikti, 'ozet.csv'), ['rota;genislik;durum;tasma_px;tasan;hata', ...sonuclar.map((s) => [s.rota, s.genislik, s.durum, s.tasma, s.tasan.join(' | '), s.hatalar.join(' | ')].join(';'))].join('\n'));
console.log(`\nToplam ${sonuclar.length} ölçüm, ${rotalar.length} ekran; sorunlu ${sorunlu.length}.`);
process.exit(sorunlu.length ? 1 : 0);
