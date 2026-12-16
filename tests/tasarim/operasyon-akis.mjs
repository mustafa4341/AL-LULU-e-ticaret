import assert from 'node:assert/strict';
import fs from 'node:fs';

export async function denetle({p,git,paket,dizin,istenen,origin}) {
  assert.match(await p.locator('body').innerText(), /Yerel test ortamı|Test paneli|AL LULU · TEST/i);
  const bul = sec => p.locator(sec).first();
  const masa = {width:1440,height:900}, cep = {width:390,height:844};
  const yol = 'siparisler/hazirlik';
  const web = paket.find(x => x.startsWith('web:'));
  const kayit = dizin + '/test.json';
  const log = istenen.length && fs.existsSync(kayit) ? JSON.parse(fs.readFileSync(kayit,'utf8')).filter(x => !istenen.includes(x.ad)) : [];
  p.setDefaultTimeout(25000);
  const cek = async ad => {
    await p.evaluate(() => document.fonts.ready);
    const tasma = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    await p.screenshot({path:dizin+'/'+ad+'.png',timeout:25000});
    assert.ok(tasma <= 0,ad+' taşma '+tasma);
  };
  const dene = async (ad, is) => {
    if (istenen.length && !istenen.includes(ad)) return;
    try {
      await p.setViewportSize(masa);
      await is();
      log.push({ad,sonuc:'geçti'});
    } catch (e) {
      log.push({ad,sonuc:'hata',neden:e.message.slice(0,300)});
      process.exitCode=1;
    }
    console.log(log.at(-1));
    fs.writeFileSync(dizin+'/test.json',JSON.stringify(log,null,2));
  };
  await dene('gorunum',async()=>{
    await git('siparisler?kanal=trendyol');
    const q = bul('form input[type=search][name=q]');
    await q.fill('geçici arama');
    await bul('.y-suz-ac').click();
    await bul('[data-suz-temizle]').click();
    await p.keyboard.press('Escape');
    await p.waitForTimeout(120);
    assert.equal(await q.inputValue(),'geçici arama');
    await bul('[data-tercih-ac]').click();
    const sec = bul('.tercih-sutun input');
    await sec.uncheck();
    const sutun = await sec.inputValue();
    await bul('dialog[open] input[maxlength="36"]').fill('Kanal kontrolü');
    await bul('dialog[open] input[maxlength="36"]').press('Enter');
    await bul('[data-gorunumler] button').waitFor();
    await cek('gorunum-1440');
    await p.reload();
    await p.waitForTimeout(250);
    assert.equal(await bul('th[data-sutun="'+sutun+'"]').isVisible(),false);
    await bul('[data-tercih-ac]').click();
    await sec.check();
    await p.keyboard.press('Escape');
  });
  await dene('gecis',async()=>{
    await git('siparisler?kanal=trendyol&adet=15');
    const son = p.locator('a.sm-no-link').last();
    const no = await son.innerText();
    await p.goto(new URL(await son.getAttribute('href'),origin).href);
    await bul('a[aria-label="Sonraki sipariş"]').click();
    await p.waitForURL(u=>u.searchParams.get('sayfa')==='2');
    assert.equal(new URL(p.url()).searchParams.get('kanal'),'trendyol');
    await cek('cekmece-1440');
    await bul('a[aria-label="Önceki sipariş"]').click();
    await p.waitForURL(u=>u.searchParams.get('sec')?.includes(no)||u.searchParams.get('sayfa')!=='2');
    assert.equal(await p.locator('a.sm-no-link').last().innerText(),no);
  });
  await dene('paket',async()=>{
    await git(yol);
    await p.locator('[data-hz-incele]').nth(1).click();
    assert.equal(await bul('[data-hz-paket]:visible').getAttribute('data-hz-paket'),paket[1]);
    await bul('[data-hz-bugun]').click();
    assert.ok(await p.locator('[data-hz-secim]:checked').count()>0);
    assert.equal(await p.locator('[data-hz-secim]:checked:not([data-hz-bugun-gidecek])').count(),0);
    await cek('paket-secili-1440');
    await bul('[data-hz-baski-dogrula]').click();
    await bul('dialog[open]').waitFor();
    await p.keyboard.press('Escape');
    await p.setViewportSize(cep);
    await git(yol+'/paketle?id='+encodeURIComponent(paket[0]));
    const girdi=bul('[data-pk-girdi]');
    assert.equal(await girdi.evaluate(x=>x===document.activeElement),true);
    const oku = async kod => { await girdi.fill(kod); await girdi.press('Enter'); };
    await oku('YANLIS');
    await bul('[data-pk-beklenen]:visible').waitFor();
    await cek('yanlis-barkod-390');
    const kalem=JSON.parse(await bul('[data-paket]').getAttribute('data-paket'))[0];
    for(let i=0;i<kalem.adet;i++) await oku(kalem.kodlar[0]);
    assert.ok(await bul('[data-pk-elle]').isDisabled());
    await oku(kalem.kodlar[0]);
    assert.match(await bul('[data-pk-durum]').innerText(),/Fazla/);
    assert.equal(JSON.parse(await bul('[data-pk-okutmalar]').inputValue()).length,kalem.adet);
    await bul('[data-pk-sifirla]').click();
    assert.equal(await bul('[data-pk-okutmalar]').inputValue(),'[]');
  });
  await dene('etiket',async()=>{
    await git(yol+'/etiketler?id='+encodeURIComponent(web)+'&id=web:AL999999999');
    assert.equal(await bul('[data-etiket-tekrar]').count(),1);
    assert.equal(new URL(await bul('[data-etiket-tekrar]').getAttribute('href'),origin).searchParams.getAll('id').length,1);
    await cek('etiket-kismi-1440');
    await git(yol+'/belgeler');
    await bul('[data-koli-form] [name=tur]').selectOption('paket');
    await bul('[data-koli-form] [name=fiyatGizle]').check();
    const url = new URL(await bul('#fn-canli-a4').getAttribute('src'),origin);
    assert.equal(url.searchParams.get('tur'),'paket');
    assert.equal(url.searchParams.get('fiyatGizle'),'1');
    assert.equal(url.searchParams.get('no'),await bul('[data-koli-form] [name=no]').inputValue());
    await p.waitForFunction(()=>document.getElementById('fn-canli-a4').naturalWidth>0);
    await cek('belge-secili-1440');
  });
  await dene('toplu',async()=>{
    await git('siparisler?kanal=web');
    await bul('[data-y-secim-kutusu]').check();
    await bul('[data-y-toplu-eylem=etiket]').click();
    await bul('[data-y-toplu-onay] [value=indir]').click();
    await bul('[data-cikti-sonucu] li').waitFor();
    assert.match(await bul('[data-cikti-sonucu] li').innerText(),/Hazır/);
    await cek('toplu-1440');
    const sonuc=await p.evaluate(async no=>{
      const params=new URLSearchParams({islem:'olustur',tur:'fis',sonuc:'1'});
      params.append('no',no);
      params.append('no','AL999999999');
      const y=await fetch('/yonetim/finans/belge',{method:'POST',body:params});
      return [y.status,y.headers.get('X-Siparis-Sonuclari'),y.headers.get('Content-Type')];
    },web.slice(4));
    assert.deepEqual(sonuc,[200,'hazir,bulunamadi','application/pdf']);
  });
  await dene('iade',async()=>{
    for(const size of [masa,cep]){
      await p.setViewportSize(size);
      await git('siparisler/iadeler');
      await bul('[data-it-ac]').click();
      await bul('.it-ayrinti:not([hidden]) .it-karar summary').click();
      await bul('.it-ayrinti:not([hidden])').evaluate(e=>e.scrollIntoView({block:'center'}));
      await cek('iade-detay-'+size.width);
    }
  });
  await dene('soru',async()=>{
    await p.setViewportSize(cep);
    await git('siparisler/sorular');
    await bul('[data-soru-ara]').fill('Cam');
    await bul('[data-soru]:visible').click();
    await bul('textarea:visible').waitFor();
    await cek('soru-390');
    const mesaj = bul('textarea:visible');
    await mesaj.fill('İlk cümle ');
    await bul('[data-sablon]:visible').click();
    assert.ok((await mesaj.inputValue()).startsWith('İlk cümle'));
    await bul('[data-soru-geri]:visible').click();
    await bul('[data-soru-ara]').waitFor();
    assert.equal(await bul('[data-soru-ara]').inputValue(),'Cam');
  });
  await dene('musteri',async()=>{
    for(const size of [masa,cep]){
      await p.setViewportSize(size);
      await git('siparisler/musteriler?kanal=web');
      await bul('[data-musteri-kart]').click();
      await bul('.mu-detay .mu-kayit').waitFor();
      await cek('musteri-'+size.width);
      await bul('.mu-detay a[href*="bolum=destek"]').click();
      await bul('.mu-detay .y-help').waitFor();
    }
  });
  await dene('yorum',async()=>{
    await p.setViewportSize(cep);
    await git('yorumlar?durum=tumu&yanitsiz=1&q=Sentetik');
    await bul('.ym-bar').click();
    await bul('[data-ym-kart]').click();
    await bul('.ym-yanit-form textarea').waitFor();
    const u = new URL(p.url());
    for (const k of ['q','puan','yanitsiz','durum','sec']) assert.ok(u.searchParams.has(k));
    await cek('yorum-390');
    const alan = bul('.ym-yanit-form textarea');
    await alan.fill('Deneme yanıtı');
    await bul('.ym-yanit-form button').click();
    await p.waitForURL(url=>url.searchParams.has('ok'));
    assert.equal(new URL(p.url()).searchParams.get('q'),'Sentetik');
    u.searchParams.delete('yanitsiz');
    await p.goto(u.href);
    assert.equal(await alan.inputValue(),'Deneme yanıtı');
    await bul('details:has([value=yanit-sil]) summary').click();
    await bul('[value=yanit-sil]').click();
    await p.waitForURL(url=>url.searchParams.has('ok'));
    assert.equal(await alan.inputValue(),'');
  });
}
