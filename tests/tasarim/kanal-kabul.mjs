/**
 * Geçici tasarım paneline karşı, dış bağlantısız. Giriş ve önizleme dışında POST yasak.
 * node tests/tasarim/kanal-kabul.mjs http://127.0.0.1:4821 <giriş dosyası> <playwright-core klasörü> <çıktı>
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const [adres, giris, pw, cikti] = process.argv.slice(2);
const kok = new URL(adres);
assert.equal(kok.hostname,'127.0.0.1');
assert.equal(kok.protocol,'http:');
const { chromium } = await import(pathToFileURL(path.join(pw,'index.mjs')).href);
fs.mkdirSync(cikti,{recursive:true});
const b = await chromium.launch();
const hatalar = [], yazma = [], sonuc = [];
try {
  const p = await b.newPage({ viewport:{width:1440,height:900}, reducedMotion:'reduce' });
  p.setDefaultTimeout(15000);
  p.on('pageerror',e=>hatalar.push(String(e)));
  await p.route('**/*',r=>{
    const u = new URL(r.request().url());
    if (u.origin!==kok.origin) return r.abort();
    if (r.request().method()==='POST' && !['/yonetim/giris','/yonetim/onizleme'].includes(u.pathname)) {
      yazma.push(u.pathname);
      return r.abort();
    }
    return r.continue();
  });
  await p.addInitScript(()=>{
    window.olcum = { lcp:null, cls:0, olay:null };
    for (const type of ['largest-contentful-paint','layout-shift','event']) new PerformanceObserver(list=>{
      for (const e of list.getEntries()) {
        if(type==='layout-shift' && !e.hadRecentInput) window.olcum.cls+=e.value;
        if(type==='largest-contentful-paint') window.olcum.lcp=e.startTime;
        if(type==='event' && e.interactionId) window.olcum.olay=Math.max(window.olcum.olay??0,e.duration);
      }
    }).observe({type,buffered:true,durationThreshold:16});
  });
  const git=async yol=>{
    const r = await p.goto(new URL('/yonetim/'+yol,kok).href,{timeout:60000});
    assert.equal(r.status(),200,yol);
    await p.waitForLoadState("load"); await p.waitForTimeout(220); await p.evaluate(async()=>{await document.fonts.ready});
    await p.waitForTimeout(350);
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1),'Sayfa taşması '+yol);
  };
  const foto=async ad=>{
    await p.waitForTimeout(250);
    await p.screenshot({path:path.join(cikti,ad+'.jpg'),quality:86});
    console.log('GEÇTİ',ad);
    sonuc.push(await p.evaluate(ad=>({ad,...window.olcum,ttfb:Math.round(performance.getEntriesByType('navigation')[0].responseStart),genislik:innerWidth}),ad));
  };
  await git('giris');
  await p.fill('#parola',fs.readFileSync(giris,'utf8').trim());
  await Promise.all([p.waitForURL(kok.origin+'/yonetim'),p.click('button[type=submit]')]);
  for(const width of [1440,390,768]){
    await p.setViewportSize({width,height:width===390?844:900});
    await git('kanallar');
    const risk=Number(await p.locator('.y-metric strong').nth(3).textContent());
    assert.ok(risk>0);
    await foto('kanallar-'+width);
    await p.locator('.y-metric').nth(3).click();
    await p.waitForSelector('[data-sk-ara]:visible');
    assert.equal(await p.locator('[data-sk-urun]').count(),risk);
    await p.locator('[data-sk-ara]').pressSequentially('qzxybulunmaz');
    assert.equal(await p.locator('[data-sk-urun]:visible').count(),0);
    await p.locator('[data-sk-ara]').press('Control+a');
    await p.locator('[data-sk-ara]').press('Backspace');
    await p.locator('.sk-detay summary').first().click();
    await foto('stok-karar-'+width);
    await git('kanallar/eslestirme');
    const kutu=p.locator('[data-es-sec]:visible');
    assert.ok(await kutu.count()>2);
    await kutu.first().check();
    await kutu.nth(1).check();
    await p.click('[data-es-incele]');
    assert.equal(await p.locator('[data-es-ozet] article').count(),4);
    await foto('secim-'+width);
    const [dosya]=await Promise.all([p.waitForEvent('download'),p.click('[data-es-indir]')]);
    assert.equal(fs.readFileSync(await dosya.path(),'utf8').split('\r\n').length,5);
    await p.keyboard.press('Escape');
    await p.fill('[data-es-ara]','qzxybulunmaz');
    assert.equal(await kutu.count(),0);
    assert.ok(await p.isDisabled('[data-es-incele]'));
    await p.fill('[data-es-ara]','fissler');
    assert.ok(await kutu.count()>0);
    await p.selectOption('[data-es-marka]',{index:1});
    await p.selectOption('[data-es-marka]',{index:0});
    await p.selectOption('[data-es-kategori]',{index:1});
    await p.selectOption('[data-es-kategori]',{index:0});
    await p.fill('[data-es-ara]','');
    await p.locator('[value=oto-bagla]').first().click();
    await p.locator('dialog[open] button[value=hayir]').click();
    await git('kanallar/ilanlar');
    assert.equal(await p.locator('main tbody tr').count(),20);
    await p.locator('.il-filtre input[type=search]').fill('fissler');
    await p.locator('.il-filtre button').click();
    await p.waitForURL(/ara=fissler/);
    assert.ok(await p.locator('main tbody tr').count()>0);
    assert.ok((await p.locator('main tbody tr').allTextContents()).every(t=>/fissler/i.test(t)));
    await p.locator('.il-menu summary').click();
    assert.equal(await p.locator('.il-menu a:visible').count(),3);
    await p.locator('.il-menu summary').click();
    await git('kanallar/ilanlar?kanal=hepsiburada&boyut=10&sayfa=2');
    assert.equal(await p.locator('main tbody tr').count(),2);
    await git('kanallar/ilanlar?ara=qzxybulunmaz');
    assert.ok(await p.locator('main .y-bos').isVisible());
    await foto('bos-'+width);
    await git('yorumlar');
    await p.locator('a.ym-bar').first().click();
    await p.waitForURL(/puan=5/);
    assert.equal(await p.locator('.ym-satir-kart').count(),2);
    await git('fiyat-onizleme');
    await p.selectOption('.fr-urun select',{index:1});
    await p.click('.fr-urun button');
    await p.waitForURL(/urun=/);
    await p.locator('button[data-onayla]:enabled').first().click();
    await p.locator('dialog[open] button[value=hayir]').click();
    await git('site-duzeni');
    if(width<1100) await p.click('[data-onizleme-ac]');
    await p.waitForFunction(()=>document.querySelector('#site-onizleme iframe')?.srcdoc?.length>500);
    await p.waitForTimeout(600);
    await foto('magaza-'+width);
    await p.click('#site-onizleme [data-ekran=mobil]');
    assert.equal(await p.getAttribute('#site-onizleme [data-ekran=mobil]','aria-pressed'),'true');
    const ilk=p.locator('[name=bolum_kod]').first();
    const eski=await ilk.inputValue();
    await p.locator('[data-bolum-asagi]').first().click();
    assert.notEqual(await ilk.inputValue(),eski);
    await p.locator('[data-bolum-yukari]').nth(1).click();
    assert.equal(await ilk.inputValue(),eski);
    await p.locator('[data-bolum-aktif]').first().uncheck();
    assert.match(await p.textContent('[data-mg-sayac]'),/8 açık/);
    await p.locator('[data-bolum-aktif]').first().check();
    console.log('Kabul tamam',width);
  }
  assert.deepEqual(yazma,[]);
  assert.deepEqual(hatalar,[]);
} finally {
  console.log('Beklenmeyen yazma ve betik hataları',yazma,hatalar);
  fs.writeFileSync(path.join(cikti,'olcumler.json'),JSON.stringify(sonuc,null,2));
  await b.close();
}
