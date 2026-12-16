/** Yalnız sentetik localhost paneli. Kullanım: node ... port parolaDosyasi playwright-core cikti once|sonra|odak */
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
const [port, dosya, pw, cikti, tur, ...istenen] = process.argv.slice(2);
if (!/^\d{4,5}$/.test(port)) throw new Error('Yerel port gerekli');
const origin = 'http://127.0.0.1:' + port;
const { chromium } = await import(pathToFileURL(pw + '/index.mjs').href);
const browser = await chromium.launch({args:['--disable-gpu']});
const ctx = await browser.newContext({ reducedMotion: 'reduce', locale: 'tr-TR' });
const hatalar = [];
await ctx.route('**/*', route => {
  const url = new URL(route.request().url());
  if (url.origin === origin || ['data:', 'blob:'].includes(url.protocol)) return route.continue();
  hatalar.push(url.hostname);
  return route.abort();
});
const p = await ctx.newPage();
p.setDefaultTimeout(45000);
p.on('pageerror', e => hatalar.push([p.url(), e.message]));
const dizin = cikti + '/' + tur;
fs.mkdirSync(dizin, {recursive:true});
const sonuc = [];
const git = async yol => {
  // Paralel düzenlemede geliştirme sunucusu açık sayfayı yeniden yükletebilir: yalnız ERR_ABORTED'da bir kez daha denenir
  const cevap = await p.goto(origin+'/yonetim/'+yol, {timeout:65000}).catch(async (e) => {
    if (!/ERR_ABORTED/.test(String(e?.message))) throw e;
    await p.waitForTimeout(1500);
    return p.goto(origin+'/yonetim/'+yol, {timeout:65000});
  });
  if (!cevap.ok() || p.url().includes('/giris')) throw Error(yol+' HTTP '+cevap.status());
  await p.evaluate(async () => { await document.fonts.ready; });
  await p.waitForTimeout(180);
};
try {
  await p.goto(origin+'/yonetim/giris');
  await p.fill('#parola', fs.readFileSync(dosya,'utf8').trim());
  await Promise.all([p.waitForURL(origin+'/yonetim'),p.click('button[type=submit]')]);
  await git('siparisler/hazirlik');
  const paket = await p.locator('[data-hz-secim]').evaluateAll(l=>l.map(x=>x.value));
  if (tur === 'akis') {
    const { denetle } = await import('./operasyon-akis.mjs');
    await denetle({p,git,paket,dizin,istenen,origin});
  } else {
  const detay = {};
  for (const kanal of ['trendyol','hepsiburada','web']) {
    if (istenen.length && !istenen.includes(kanal)) continue;
    await git('siparisler?kanal='+kanal);
    detay[kanal] = (await p.locator('a[title="Sipariş sayfasını aç"]').first().getAttribute('href')).replace('/yonetim/','');
  }
  const haz = 'siparisler/hazirlik';
  if (istenen.includes('urun') || istenen.includes('urunStok')) {
    await git('urunler');
    detay.urun = (await p.locator('a.ur-ad').first().getAttribute('href')).replace('/yonetim/','');
    detay.urunStok = detay.urun + '?bolum=stok';
  }
  if (istenen.includes('kategori')) {
    await git('kategoriler');
    detay.kategori = 'kategoriler' + await p.locator('a.kt-ad, a.y-tablo-urun__ad').first().getAttribute('href');
  }
  if (istenen.includes('hareket')) {
    await git('urunler/stok');
    detay.hareket = 'urunler/stok' + await p.locator('.stk-gecmis').first().getAttribute('href');
  }
  const yollar = { deneme:'fiyatlar?mod=deneme', grup:'fiyatlar/buybox?grup=urun', kaynak:'finans/kaynak', kar:'finans/karlilik', finans:'finans', kanallar:'kanallar', kampanya:'fiyatlar/kampanyalar', kural:'fiyatlar/kurallar', senkron:'kanallar/senkron',ilan:'kanallar/ilanlar', yeni:'urunler/yeni',toplu:'urunler/toplu',taslak:'urunler?filtre=taslak', siparisler:'siparisler', urunler:'urunler', ...detay, hazirlik:haz, paketle:haz+'/paketle?id='+encodeURIComponent(paket[0]), liste:haz+'/liste?'+new URLSearchParams(paket.slice(0,4).map(x=>['id',x])), belgeler:haz+'/belgeler', etiketler:haz+'/etiketler?id='+encodeURIComponent(paket.find(x=>x.startsWith('web:'))||paket[0]), iadeler:'siparisler/iadeler', sorular:'siparisler/sorular', musteriler:'siparisler/musteriler', yorumlar:'yorumlar', stok:'urunler/stok', setler:'setler', fiyatlar:'fiyatlar', buybox:'fiyatlar/buybox', pazar:'fiyatlar/pazar', faturalar:'finans/faturalar', hakedis:'finans/hakedis', otomasyon:'kanallar/otomasyon', ayarlar:'ayarlar', eslestirme:'kanallar/eslestirme', kategoriler:'kategoriler', ...JSON.parse(process.env.EK_YOLLAR||'{}') };
  await p.addInitScript(() => {
    new PerformanceObserver(l=>{window.sonLcp=l.getEntries().at(-1)?.startTime}).observe({type:'largest-contentful-paint',buffered:true});
    window.kayma=0;
    new PerformanceObserver(l=>{for(const e of l.getEntries())if(!e.hadRecentInput)window.kayma+=e.value}).observe({type:'layout-shift',buffered:true});
  });
  for (const w of (process.env.GENISLIK || '390,360,768,1280,1440').split(',').map(Number)) {
    const h = ({1440:900,390:844,1280:800,768:1024,360:800})[w];
    await p.setViewportSize({width:w,height:h});
    const cek = async (ad, tam = false) => {
      const path = dizin+'/'+ad+'-'+w;
      const olcu = await p.evaluate(() => {
        const satir = document.querySelector('.sm-tablo tbody tr, [data-ur-liste] tbody tr, main tbody tr');
        return { baslangic:satir ? Math.round(satir.getBoundingClientRect().top+scrollY):null, tasma:document.documentElement.scrollWidth-document.documentElement.clientWidth, boy:document.documentElement.scrollHeight, baslik:document.title.split('·')[0], boyut:performance.getEntriesByType('navigation')[0]?.decodedBodySize, lcp:Math.round(window.sonLcp||0), cls:Math.round((window.kayma||0)*1000)/1000 };
      });
      if(olcu.tasma>0) console.log('TAŞMA',ad,w,olcu.tasma);
      await p.screenshot({path:path+'.png', animations:'allow'});
      if(tam && olcu.boy>h && olcu.boy<4200 && !/^(siparisler|urunler)/.test(ad)) await p.screenshot({path:path+'-tam.png',fullPage:true,animations:'allow'});
      sonuc.push({ad,w,...olcu});
      fs.writeFileSync(dizin+'/olcum.json', JSON.stringify({sonuc,hatalar},null,2));
    };
    for (const [ad,yol] of Object.entries(yollar)) {
      if(istenen.length && !istenen.includes(ad)) continue;
      const sip = ad==='siparisler';
      const pilot = sip || ad==='urunler';
      if(!pilot && ![1440,390].includes(w) && tur==='once') continue;
      await git(yol);
      if(ad==='deneme' && w < 760) await p.locator('[data-pr-gorunum]').selectOption('ty');
      if(ad==='grup') await p.locator('[data-bb-ac]').first().click();
      if(tur==='odak') {
        await p.locator('[data-tercih-ac]').click();
        await p.locator('[value="odak"]').check();
        await p.keyboard.press('Escape');
      }
      await cek(ad,[1440,390].includes(w) && !process.env.KISA);
      if(!pilot) continue;
      const sec = p.locator(sip?'[data-sm-sec]':'[data-ur-sec]').first();
      if(await sec.isVisible()) { await sec.check(); await cek(ad+'-secili'); }
      await git(yol+(sip?'?kanal=trendyol':'?q=Fissler'));
      await cek(ad+'-filtreli');
      if(await sec.isVisible()) { await sec.check(); await cek(ad+'-filtreli-secili'); }
    }
    console.log(w,sonuc.length,hatalar);
  }
  }
} finally { await browser.close(); }
if(hatalar.length || sonuc.some(o=>o.tasma>0)) process.exitCode=1;