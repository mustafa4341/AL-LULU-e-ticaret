import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
export async function denetle({p,ctx,origin,git,yol,yaz,cek,mobil,dizin,mod,secim}) {
  const sonuclar=[];
  const dene=async (ad,is)=>{
    try {const veri=await is(); sonuclar.push({ad,gec: true,veri});console.log('PASS',ad)}
    catch(e){sonuclar.push({ad,gec:false,hata:e.message.slice(0,400)});process.exitCode=1;console.error('FAIL',ad,e.stack.slice(0,480))}
    yaz(mod,sonuclar);
  };
  const yakala=async(ad,hedef)=>{
    for(const w of [1440,390]){
      await mobil(w);
      await p.waitForTimeout(220);
      if(hedef) await p.locator(hedef).first().evaluate(e=>e.scrollIntoView({block:'center'}));
      await p.waitForTimeout(300);
      await cek(ad+'-'+w);
    }
    await mobil(1440);
  };
  const posta=async (adres,form)=>ctx.request.post(yol(adres),{form,headers:{Origin:origin,Referer:yol(adres)},maxRedirects:0,timeout:60000});
  const alanlar=el=>el.evaluate(f=>Object.fromEntries(new FormData(f)));
  const bolum='finans/hakedis?baslangic=2026-11-01&bitis=2026-12-16&odeme=ODM10002';
  if(mod==='belgeler'){
    await git('finans/raporlar?baslangic=2026-12-01&bitis=2026-12-15&kanal=trendyol');
    const indirme=await p.locator('a[download][href*="/finans/rapor?"]').evaluateAll(ler=>ler.map(e=>e.href));
    assert.ok(indirme.length>=14);
    const klasor=path.join(dizin,'belgeler');
    fs.mkdirSync(klasor,{recursive:true});
    for(const adres of indirme) {
      const u=new URL(adres), q=u.searchParams, tur=q.get('tur');
      await dene(tur,async()=>{
        assert.equal(u.origin,origin);
        assert.equal(q.get('baslangic'),'2026-12-01');assert.equal(q.get('bitis'),'2026-12-15');
        const kanalli=['urun-net-kar','excel','pdf','satis-defteri'].includes(tur);
        assert.equal(q.get('kanal'),kanalli?'trendyol':null);
        const r=await ctx.request.get(adres,{timeout:90000});
        const veri=await r.body(),ad=r.headers()['content-disposition'];
        assert.equal(r.status(),200,veri.subarray(0,160).toString());
        assert.match(ad,/2026-12-01_2026-12-15/);
        if(kanalli)assert.match(ad,/trendyol/);
        const uzanti=ad.match(/\.(csv|xlsx|zip|pdf)/i)?.[1];
        assert.ok(uzanti && /^[a-z-]+$/.test(tur));
        fs.writeFileSync(path.join(klasor,tur+'.'+uzanti),veri);
        return {ad,byte:veri.length};
      });
    }
    await dene('Tek kanallı ZIP reddedilir',async()=>{
      const r=await ctx.request.get(yol('finans/rapor?tur=zip&kanal=trendyol&baslangic=2026-12-01&bitis=2026-12-15'));
      assert.equal(r.status(),400);
    });
  }
  if(mod==='mutabakat'){
    await git(bolum);
    const dagit=p.locator('form.hk-dagit').first();
    await yakala('mutabakat','#odeme-eslesme');
    const deger=()=>p.locator('.hk-bolme--detay .sonuc dd').first().innerText();
    const ilk=await deger();
    const kayit=await alanlar(dagit);
    const ust=p.locator('.hk-dagit [data-ust-kurus]').first();
    const max=Number(await ust.getAttribute('data-ust-kurus'));
    await dene('İstemci ve sunucuda üst sınır',async()=>{
      const fazla=((max+1)/100).toFixed(2);
      await ust.fill(fazla);
      assert.equal(await ust.evaluate(e=>e.checkValidity()),false);
      const r=await posta(bolum,{...kayit,tutar:fazla});
      assert.match(await r.text(),/açık tutarı aşılıyor|bakiyesi yetersiz/);
      return {max,ilk};
    });
    await dene('Tekrarlanan POST ve sayfa yenileme',async()=>{
      const veri={...kayit,tutar:'0,01'};
      const yanitlar=await Promise.all([posta(bolum,veri),posta(bolum,veri)]);
      assert.deepEqual(yanitlar.map(x=>x.status()),[303,303]);
      await git(bolum);
      const simdi=Number(await ust.getAttribute('data-ust-kurus'));
      assert.equal(simdi,max-1);
      return {ilk,son:await deger()};
    });
    await dene('Astro yeniden başladığında banka kaydı korunur',async()=>{
      fs.writeFileSync(process.env.TASARIM_YENILE,String(Date.now()));
      await p.waitForTimeout(3500);
      await git(bolum);
      assert.equal(Number(await ust.getAttribute('data-ust-kurus')),max-1);
      const ters=p.locator('form:has([name=eylem][value=dagitim-geri-al])').filter({has:p.locator('[name=id][value="'+kayit.islemId+'"]')}).first();
      const form=await alanlar(ters);
      const r=await posta(bolum,{...form,neden:'Sentetik sınama'});
      assert.equal(r.status(),303);
      await git(bolum);
      assert.equal(await deger(),ilk);
    });
    await dene('Kâr etkisi ve onay imzası',async()=>{
      const adres='finans/maliyet-gecmisi';
      await git('urunler');
      const urun=await p.locator('a.ur-ad').first().getAttribute('href');
      const id=urun.split('/').at(-1);
      const kayit={urun:id,gecerlilik:'2026-11-01',maliyet:'1234,56',gerekce:'Sentetik maliyet düzeltmesi'};
      await git(adres);
      const getir=async f=>p.evaluate(async g=>{
        const r=await fetch(location.href,{method:'POST',body:new URLSearchParams(g),redirect:'manual'});
        const html=await r.text();
        const el=new DOMParser().parseFromString(html,'text/html');
        const k=el.querySelector('#etki-onay');
        return {imza:k?.querySelector('[name=etkiOnay]')?.value,etki:k?.querySelector('tbody')?.innerText??k?.querySelector('tbody')?.textContent,uyari:el.querySelector('.y-bildirim--hata')?.textContent?.trim().slice(0,130),status:r.status};
      },f);
      const ilk=await getir(kayit);
      assert.ok(ilk.imza,JSON.stringify(ilk));
      const sahte=await getir({...kayit,etkiOnay:'1'});
      assert.equal(sahte.imza,ilk.imza);
      const farkli=await getir({...kayit,maliyet:'999,99',etkiOnay:ilk.imza});
      assert.ok(farkli.imza && farkli.imza!==ilk.imza);
      const ayni=await getir(kayit);
      assert.equal(ilk.imza,ayni.imza);
      const r=await posta(adres,{...kayit,etkiOnay:ilk.imza});
      assert.equal(r.status(),303);
      const tekrar=await posta(adres,{...kayit,etkiOnay:ilk.imza});
      assert.notEqual(tekrar.status(),303);
      await git(adres);
      assert.ok((await p.locator('body').textContent()).includes('Sentetik maliyet düzeltmesi'));
      return {id,etki:ilk.etki?.replace(/\s+/g,' ').trim(),onay:r.status(),tekrar:tekrar.status()};
    });
  }

  if(mod==='klavye'){
    for(const x of (secim.length?secim:['normal','satir','kisa','varsayilan'])){
      await git(x==='kisa'?'siparisler?adet=15':'siparisler');
      if(x==='satir')await p.addStyleTag({content:'.sm-tablo tbody tr {content-visibility:auto;contain-intrinsic-block-size:auto 76px;}'});
      await p.waitForTimeout(400);
      const a=await p.evaluate(()=>({adet:document.querySelectorAll('.sm-tablo tbody tr').length,genislik:document.querySelector('.sm-tablo').clientWidth}));
      const liste=[];
      for(const tus of ['Tab','Shift+Tab','Control+k','ArrowDown','Escape','Control+k']){
        await p.keyboard.press(tus);
        await p.waitForTimeout(380);
        const detay=await p.evaluate(()=>{
          const sonuc={sure:Object.values(window.__olcum.olaylar),acik:document.querySelector('[data-panel-arama]').open,odak:document.activeElement.tagName,secili:document.querySelector('[data-panel-arama] [aria-selected=true]')?.textContent};
          window.__olcum.olaylar={};return sonuc;
        });
        liste.push({tus,...detay});
      }
      await dene('Tuş ölçümü '+x,async()=>{
        assert.equal(liste[2].acik,true);assert.equal(liste[2].odak,'INPUT');
        assert.notEqual(liste[2].secili,liste[3].secili);assert.equal(liste[4].acik,false);
        return {a,liste};
      });
      console.log(x,a.adet,liste.map(x=>x.sure.join('/')).join(' '));
    }
  }
  if (mod==='duzenleyici'){
    const bilgi='site-duzeni?bolum=';
    // Aynı isimli alanlar ve formdaki CSRF bilgisi korunur.
    const gonder=async (bolum,ek={},prova=false)=>{
      const veri=await p.locator('#site-ayar-form').evaluate((f,{ek,bolum})=>{
        const q=new URLSearchParams(new FormData(f));
        q.set('_tur','site'); q.set('aktifBolum',bolum); q.set('degisen',bolum);
        for(const [k,v] of Object.entries(ek))q.set(k,v);
        return q.toString();
      },{ek,bolum});
      return ctx.request.post(yol(prova?'onizleme':bilgi+bolum),{data:veri,headers:{Origin:origin,Referer:yol(bilgi+bolum),'Content-Type':'application/x-www-form-urlencoded'},maxRedirects:0});
    };
    const vitrin=async()=>await (await ctx.request.get(origin+'/')).text();
    await git(bilgi+'duyuru');
    const ilk=await alanlar(p.locator('#site-ayar-form'));
    const urun=await p.locator('#vitrinUrun option').nth(1).getAttribute('value');
    const kampanya={vitrinUrun:urun,vitrinMetin:'Test · Kış seçkisi',vitrinBaslangic:'2098-11-01',vitrinBitis:'2098-12-31'};
    await dene('Kampanya önizlemesi ve tarih denetimi',async()=>{
      const r=await gonder('duyuru',kampanya,true);
      assert.equal(r.status(),200); const html=await r.text();
      assert.ok(html.includes(kampanya.vitrinMetin)&&html.includes('Deneme önizlemesi')&&html.includes('/urun/'+urun));
      assert.ok(!(await vitrin()).includes(kampanya.vitrinMetin));
      const ters=await gonder('duyuru',{...kampanya,vitrinBitis:'2098-01-01'});
      assert.equal(ters.status(),200);assert.ok((await ters.text()).includes('geçerli bir başlangıç'));
      const sahte=await gonder('duyuru',{...kampanya,vitrinUrun:'test-gecersiz'});
      assert.equal(sahte.status(),200); assert.ok((await sahte.text()).includes('yayındaki bir ürün seçin'));
      await p.selectOption('#vitrinUrun',urun); for(const k of ['vitrinMetin','vitrinBaslangic','vitrinBitis'])await p.fill('#'+k,kampanya[k]);
      await yakala('kampanya-deneme','#vitrinMetin');
    });
    await dene('Gelecekteki kampanya gizli, bugün yayın, sona eren gizli',async()=>{
      try{
        for(const [bas,bit,goster] of [['2098-11-01','2098-12-31',false],['2020-01-01','2098-12-31',true],['2020-01-01','2020-02-29',false]]){
          const r=await gonder('duyuru',{...kampanya,vitrinBaslangic:bas,vitrinBitis:bit});
          assert.equal(r.status(),303);
          const html=await vitrin();assert.equal(html.includes(kampanya.vitrinMetin),goster);
          if(goster){await git('/');await yakala('kampanya-vitrin','.vitrin-duyuru');await git(bilgi+'duyuru')}
        }
      }finally{
        if(!await p.locator('#site-ayar-form').count())await git(bilgi+'duyuru');
        const r=await gonder('duyuru',Object.fromEntries(Object.entries(ilk).filter(([k])=>k.startsWith('vitrin'))));
        assert.equal(r.status(),303);
      }
      assert.ok(!(await vitrin()).includes(kampanya.vitrinMetin));
    });
    await dene('SEO önizleme, başlık ve meta açıklama',async()=>{
      await git(bilgi+'iletisim');
      const once=await alanlar(p.locator('#site-ayar-form'));
      const seo={seoBaslik:'Sentetik vitrin başlığı',seoAciklama:'Deneme için kısa bir açıklama'};
      for(const [k,v] of Object.entries(seo))await p.fill('#'+k,v);
      assert.equal(await p.locator('.mg-arama strong').innerText(),seo.seoBaslik);
      await yakala('seo-deneme','.mg-arama');
      try{
        assert.equal((await gonder('iletisim',seo)).status(),303);
        const html=await vitrin(); assert.ok(html.includes('<title>'+seo.seoBaslik+'</title>'));
        assert.ok(html.match(/<meta [^>]*name="description"[^>]*>/)?.[0].includes(seo.seoAciklama));
      }finally{assert.equal((await gonder('iletisim',{seoBaslik:once.seoBaslik,seoAciklama:once.seoAciklama})).status(),303)}
    });
    await dene('SSS görünürlüğü ve JSON-LD',async()=>{
      await git(bilgi+'sss');
      await p.locator('.mg-soru summary').first().click();
      const soru=p.locator('.mg-soru [name=sss_soru]').first();
      const orj=await soru.inputValue(), sec=p.locator('.mg-soru [name=sss_durum]').first(), durum=await sec.inputValue();
      try{
        await soru.fill('Yerel test sorusu 677?');
        for(const v of ['acik','gizli']){
          const normal=await sec.locator('option:not([value=gizli])').first().getAttribute('value');
          await sec.selectOption(v==='gizli'?v:normal);
          assert.equal((await gonder('sss')).status(),303);
          const html=await vitrin(); const adet=html.split('Yerel test sorusu 677?').length-1;
          assert.ok(v==='gizli'?adet===0:adet>=2,'Müşteri görünümü ve yapısal veri · '+adet);
        }
      }finally{await soru.fill(orj);await sec.selectOption(durum);assert.equal((await gonder('sss')).status(),303)}
    });
  }

  if (mod==='kullanim'){
    await git('urunler');
    const urun=await p.locator('a.ur-ad').first().getAttribute('href');
    const hedef = urun.split('?')[0];
    await dene('Liste ve seçim',async()=>{
      assert.equal(await p.locator('[data-ur-toplu]').isVisible(),false);
      await p.locator('[data-ur-sec]').first().check();
      assert.ok(await p.locator('[data-ur-toplu]').isVisible());
      await p.locator('[data-ur-sec]').first().uncheck();
      assert.equal(await p.locator('[data-ur-toplu]').isVisible(),false);
    });
    await dene('Hareket ve klavye',async()=>{
      const dugme=p.locator('button.btn:visible').first();
      const olc=()=>dugme.evaluate(el=>getComputedStyle(el).transitionDuration);
      const once=await olc();
      await p.emulateMedia({reducedMotion:'reduce'});
      const az=await olc();
      await p.emulateMedia({reducedMotion:'no-preference'});
      assert.ok(az.split(',').every(s=>parseFloat(s)<.001));
      assert.ok(once.includes('0.08s'));
      return {once,az};
    });
    for (const [param,sekme,alan] of [
      ['?bolum=fiyat','fiyatlandirma','#bolum-fiyat'],['?bolum=fiyat#bolum-stok','stok','#bolum-stok'],
      ['?bolum=fiyat#bolum-kargo','fiyatlandirma','#bolum-kargo'],['?bolum=stok','stok','#bolum-stok'],
      ['?bolum=fotograf','genel','#bolum-gorsel'],['?bolum=satis','genel','#bolum-firsat'],
      ['?bolum=detay','genel','#bolum-sss'],['?bolum=ilanlar','ilanlar','[data-hub-panel=ilanlar]'],
      ['?alan=gecmis','gecmis','[data-hub-panel=gecmis]']]){
      await dene('Ürün '+param,async()=>{
        await git(hedef+param);
        assert.equal(await p.locator('[data-hub-sekme][aria-selected=true]').getAttribute('data-hub-sekme'),sekme);
        assert.ok(await p.locator(alan).isVisible(),alan);
      });
    }
    await dene('Sekiz ürün sekmesi',async()=>{
      await git(hedef);
      const dugmeler=p.locator('[data-hub-sekme]');
      assert.equal(await dugmeler.count(),8);
      for (const b of await dugmeler.all()){
        const ad=await b.getAttribute('data-hub-sekme');
        await b.click();assert.equal(await b.getAttribute('aria-selected'),'true');
        if(ad!=='genel'&&ad!=='stok'&&ad!=='fiyatlandirma')assert.ok(await p.locator('[data-hub-panel='+ad+']').isVisible());
        await cek('calisma-'+ad+'-1440');
      }
      await mobil(390);
      for(const b of await dugmeler.all()){
        const ad=await b.getAttribute('data-hub-sekme');
        await p.locator('[data-hub-sec]').selectOption(ad);
        await p.waitForTimeout(220);
        assert.equal(await b.getAttribute('aria-selected'),'true');
        await cek('calisma-'+ad+'-390');
      }
      await p.locator('[data-hub-sec]').selectOption('stok');
      assert.ok(await p.locator('#bolum-stok').isVisible());
    });
    await mobil(1440);
    await dene('Fiyat provasında yazma isteği yok',async()=>{
      await git('fiyatlar?mod=deneme');
      let n=0;
      const say=r=>{if(r.method()==='POST')n++};
      p.on('request',say);
      await p.locator('[data-pr-ortak]').fill('12345,67');await p.waitForTimeout(500);
      await yakala('prova','[data-pr-ortak]');
      p.off('request',say);assert.equal(n,0);return {post:n};
    });
    await dene('SSS düzeni ve görünürlük',async()=>{
      await git('site-duzeni?bolum=sss');
      const satir=p.locator('.mg-soru');
      const soru=satir.first().locator('input[name=sss_soru]');
      const ilk=await soru.inputValue();
      await satir.first().locator('summary').click();
      await satir.first().locator('[name=sss_durum]').selectOption('gizli');
      await satir.first().locator('[data-sira=asagi]').click();
      assert.notEqual(await soru.inputValue(),ilk);
      assert.equal(await satir.nth(1).locator('[name=sss_durum]').inputValue(),'gizli');
      await satir.nth(1).locator('[data-sira=yukari]').click();
      assert.equal(await soru.inputValue(),ilk);
      await yakala('sss-duzenle','.mg-soru');
    });
    await dene('GİB eklenti durumları ve numara akışı',async()=>{
      await git('finans/faturalar');
      const durum=p.locator('[data-gib-eklenti-durum]');
      await p.waitForFunction(()=>document.querySelector('[data-gib-eklenti-durum]')?.dataset.durum==='yok');
      assert.equal(await p.locator('[name=imzaKontrol]').count(),0);
      await p.evaluate(()=>{document.documentElement.dataset.alluluGibEklenti='0.9.0'});
      await p.waitForFunction(()=>document.querySelector('[data-gib-eklenti-durum]')?.dataset.durum==='bagli');
      const bagli=await durum.innerText();
      assert.match(bagli,/Bağlı/);
      await p.evaluate(()=>{
        Object.defineProperty(navigator,'userAgentData',{value:{mobile:true},configurable:true});
        delete document.documentElement.dataset.alluluGibEklenti;
      });
      await p.waitForFunction(()=>document.querySelector('[data-gib-eklenti-durum]')?.dataset.durum==='olculemedi');
      return {masaustu:'yok',taklit:bagli,mobil:await durum.innerText()};
    });
    await ctx.clearCookies();
    await dene('Katalog ve kapasite',async()=>{
      await mobil(390);await git('/urunler');
      const kart=p.locator('[data-urun-liste] [data-urun-kart]:visible');
      const n=await kart.count();
      const ac=p.locator('[data-katalog-ac]');await ac.click();
      const dialog=p.locator('[data-katalog-filtre]');
      await dialog.locator('[name=marka]').selectOption({index:1});
      await yakala('katalog-filtre','[data-katalog-filtre]');
      await dialog.locator('[type=submit]').click();
      const son=await kart.count();
      assert.ok(son>0&&son<n);
      await ac.click();await dialog.locator('[type=reset]').click();
      await dialog.locator('[name=alt]').fill('9999999');
      await dialog.locator('[type=submit]').click();
      assert.equal(await kart.count(),0);
      await p.locator('[data-filtre-bos] button').click();assert.equal(await kart.count(),n);
      return {n,son};
    });
    await dene('Kategori, barkod ve ürün ayrıntısı',async()=>{
      await git('/urunler');
      const kat=await p.locator('.yan-filtre a[href^="/kategori/"]').first().getAttribute('href');
      await git(kat);await yakala('kategori');
      await git('/urunler?q=4009209401232');
      const link=p.locator('[data-urun-liste] [data-urun-kart] h3 a').first();
      const href=await link.getAttribute('href');
      assert.ok(href.includes('fissler'));
      await git(href);await yakala('urun-detay');
      return {kat,href};
    });
    await dene('Dolu sepet, adet ve ödeme',async()=>{
      await mobil(390);await git('/urunler');
      await p.locator('[data-urun-liste] [data-sepete-ekle]').first().click();
      if(!await p.locator('[data-kalem-arti]').first().isVisible())await p.locator('[data-cekmece-ac=sepet]:visible').first().click();
      await p.locator('[data-kalem-arti]:visible').first().click();
      await p.waitForTimeout(500);
      assert.equal(await p.locator('[data-sepet-sayi]').first().textContent(),'2');
      await yakala('sepet');
      await git('/odeme');assert.ok(await p.locator('[data-odeme-form]').isVisible());
      await yakala('odeme-dolu');
      await p.locator('[data-gonder]').first().click();
      assert.ok(await p.locator('[aria-invalid=true],.hata-ozeti:not(:empty)').count());
    });
    await dene('Yasal metin gezinme ve 404 araması',async()=>{
      await git('/yasal/mesafeli-satis-sozlesmesi');await p.locator('.belge-icerik summary').click();
      await p.locator('.belge-icerik nav a').first().click();assert.match(p.url(),/#madde-/);
      await git('/olmayan-sayfa-deneme');
      await p.locator('.bulunamadi [name=q]').fill('Fissler');
      await p.locator('.bulunamadi button').click();await p.waitForURL('**/urunler?q=Fissler');
    });
  }
}
