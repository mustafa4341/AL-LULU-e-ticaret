import assert from 'node:assert/strict';
export async function calistir({p,ctx,origin,git,yol,yaz,cek,mobil,mod,secim}){
  assert.match(origin,/^http:\/\/127\.0\.0\.1:4373$/);
  assert.match(await p.locator('body').innerText(),/Yerel test ortamı|Test paneli|AL LULU · TEST/);
  const testler=[];
  const dene=async (ad,is)=>{
    try {const veri=await is();testler.push({ad,gec:true,veri}); console.log('PASS',ad)}
    catch(e){testler.push({ad,gec:false,hata:e.message.slice(0,300)}); console.error('FAIL',ad,e.stack.slice(0,460));process.exitCode=1}
    yaz(mod,testler);
  };
  const post=async (adres,form)=>ctx.request.post(yol(adres),{form,headers:{Origin:origin,Referer:yol(adres)},maxRedirects:0});
  const alanlar=el=>el.evaluate(f=>Object.fromEntries(new FormData(f)));
  const sec=(s)=>p.locator(s).first();
  const iki=async ad=>{for(const w of [1440,390]){await mobil(w);await p.waitForTimeout(260);await cek(ad+'-'+w)}await mobil(1440)};
  if(mod==='yerel43-incele'){
    const durum={};
    for(const x of secim){
      await git(x);await p.waitForTimeout(180);
      durum[x]=await p.evaluate(()=>({adres:location.pathname,baslik:document.title,formlar:[...document.forms].filter(f=>f.method==='post').map(f=>[f.id,new URL(f.action).pathname,[...new FormData(f).keys()].slice(0,42).join(' '),f.querySelector('[name=eylem]')?.value]).slice(0,12),
        link:[...new Set([...document.querySelectorAll('main a[href]')].map(e=>e.getAttribute('href')))].slice(0,45),
        h:[...document.querySelectorAll('main h2')].slice(0,18).map(e=>e.textContent.trim().slice(0,50)),
        hatalar:[...document.querySelectorAll('main [role=alert]')].map(x=>x.textContent.trim().slice(0,110))
      }));
      yaz(mod,durum)
    }
  }

  const kayit=async(r)=>{
    if(r.status()!==303){
      const html=await r.text();
      const uyari=html.match(/(?:role="alert"|class="y-hata[^"]*")[^>]*>([\s\S]{0,400})/);
      throw new Error(r.status()+' '+(uyari?.[1]||html.slice(0,130)).replace(/<[^>]*>/g,' ').trim().slice(0,175))
    }
    return new URL(r.headers().location,origin);
  };
  if(mod==='yerel43-kayit'){
    await dene('Şirket alanları, geçersiz süre ve geri yükleme',async()=>{
      await git('ayarlar');
      const a=await alanlar(sec('#yasal-form'));
      const oku=async()=>{await git('ayarlar');return alanlar(sec('#yasal-form'))};
      const hatali=await post('ayarlar',{...a,iadeGun:'1'});
      assert.equal(hatali.status(),200);
      assert.ok((await hatali.text()).includes('en az 14'));
      assert.equal((await oku()).iadeGun,a.iadeGun);
      const gun=a.iadeGun==='24'?'25':'24';
      try {
        await kayit(await post('ayarlar',{...a,iadeGun:gun}));
        assert.equal((await oku()).iadeGun,gun);
      }finally{await kayit(await post('ayarlar',a))}
      assert.equal((await oku()).iadeGun,a.iadeGun);
      return {once:a.iadeGun,deneme:gun,son:a.iadeGun};
    });
    await dene('Bildirim anahtarları bağımsız kayıt',async()=>{
      const adres='ayarlar?bolum=bildirim';
      const oku=async()=>{await git(adres);return alanlar(sec('#bildirimler form'))};
      const a=await oku();const b={...a};
      if(b.epostaBildirimi) delete b.epostaBildirimi;else b.epostaBildirimi='1';
      try{
        await kayit(await post(adres,b));
        assert.deepEqual(await oku(),b);
      }finally{await kayit(await post(adres,a))}
      assert.deepEqual(await oku(),a);return {geriAlindi:true};
    });
    await dene('Sistem yedeği önyükleme ve geçerli ZIP',async()=>{
      await git('ayarlar?bolum=sistem');
      const url=yol('yedek');
      const pref=await ctx.request.get(url,{headers:{Purpose:'prefetch'}});
      assert.equal(pref.status(),204);
      const r=await ctx.request.get(url);
      assert.equal(r.status(),200);
      const b=await r.body();assert.equal(b.readUInt32LE(0),0x04034b50);
      const {execFileSync}=await import('node:child_process');
      const kod="import sys,zipfile,io,json;z=zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read()));assert not z.testzip();assert 'manifest.json' in z.namelist();assert 'siparisler.csv' in z.namelist();assert json.loads(z.read('manifest.json').decode('utf-8-sig'));print(len(z.namelist()))";
      const adet=Number(execFileSync('python',['-c',kod],{input:b,windowsHide:true}).toString());
      assert.ok(adet>=3);return {adet,bayt:b.length};
    });
    await dene('Eksik üründe yayın engeli, taslak ve karma toplu işlem',async()=>{
      const yeni='urunler/yeni';await git(yeni);
      const veri=await alanlar(sec('#urun-form'));
      delete veri.yeni_gorsel;
      veri.kategoriler=await sec('#urun-form [name=kategoriler]').inputValue();
      const kod='YEREL-'+Date.now();
      const form={...veri,ad:kod,kisaAd:kod,marka:'Yerel',ozet:'Sentetik test ürünü',sku:kod,stok:'2',fiyat:'240',yayin:'yayinda'};
      const ret=await post(yeni,form);
      assert.equal(ret.status(),200);assert.match(await ret.text(),/eksik|görsel|fotoğraf/i);
      const adres=await kayit(await post(yeni,{...form,yayin:'taslak'}));
      const id=adres.pathname.split('/').pop();
      const stok=async()=>{
        await git(adres.pathname);
        const alan=await alanlar(sec('#urun-form'));
        assert.equal(alan.durum,'taslak');return Number(alan.stok);
      };
      assert.equal(await stok(),2);
      const toplu=async d=>post('urunler/toplu',{eylem:'uygula',degisiklikler:JSON.stringify(d)});
      const x={urunId:id,ad:kod,stok:{eski:2,yeni:3}};
      assert.equal((await toplu([{...x,stok:{eski:2,yeni:-1}}])).status(),200);
      assert.equal(await stok(),2);
      const cift=await toplu([x,x]);
      assert.equal(cift.status(),200);
      assert.ok((await cift.text()).includes('birden fazla satırda'));
      assert.equal(await stok(),2);
      const sonuc=await kayit(await toplu([x,{...x,urunId:'yerel-olmayan-kayit'}]));
      assert.equal(sonuc.searchParams.get('uygulandi'),'1');assert.equal(sonuc.searchParams.get('atlandi'),'1');
      await git(sonuc.pathname+sonuc.search);await iki('toplu-sonuc');
      assert.equal(await stok(),3);
      const tekrar=await kayit(await toplu([x]));
      assert.equal(tekrar.searchParams.get('uygulandi'),'0');
      assert.equal(await stok(),3);
      return {id,gecersiz:0,uygulandi:1,atlandi:1,tekrar:0};
    });
  }


  if(mod==='yerel43-kural'){
    const adres='fiyatlar/kurallar';
    for(const [tur,alan,deger] of [['web','hedefMarj','18,55'],['web','posSabit','14,35'],['hb','hizmetBedeli','29,41']]){
      await dene('Önizleme ve kayıt eşliği '+alan,async()=>{
        const oku=async()=>{await git(adres);return alanlar(sec('#fk-'+tur))};
        const ilk=await oku(),yeni={...ilk,[alan]:deger};
        assert.ok(alan in ilk);
        const etki=async veri=>{
          await git(adres+'?'+new URLSearchParams({...veri,onizle:tur}));
          return p.locator('.fk-onizleme tbody tr').evaluateAll(rows=>rows.map(r=>{
            const oku=i=>{
              const td=r.querySelector('td[data-etiket="'+i+'"]');
              if(!td)return [];
              const metin=x=>x.textContent.trim().replace(/\s/g,'');
              return td.querySelector('s')?[metin(td.querySelector('s')),metin(td.querySelector('strong'))]:[metin(td),metin(td)];
            };
            return [r.cells[0].querySelector('a')?.pathname+' '+r.cells[1].textContent.trim(),oku('Ürün kârı'),oku('Hedef kâr fiyatı'),oku('Fiyat')];
          }).sort((a,b)=>a[0].localeCompare(b[0])));
        };
        const ileri=await etki(yeni);
        if(ileri.length)await iki('kural-'+alan);
        assert.deepEqual(await oku(),ilk);
        try{
          await kayit(await post(adres,yeni));
          const kayitli=await oku();
          assert.equal(Number(kayitli[alan].replace(',','.')),Number(deger.replace(',','.')));
          assert.equal((await etki(yeni)).length,0);
          const geri=await etki(ilk);
          assert.deepEqual(geri.map(([k,...t])=>[k,...t.map(x=>x.reverse())]),ileri);
        }finally{await kayit(await post(adres,ilk))}
        assert.deepEqual(await oku(),ilk);
        return {adet:ileri.length,karsilastirma:ileri};
      });
    }
  }
  if(mod==='yerel43-paket'){
    await dene('Elle adet sınırı ve sonraki barkod odağı',async()=>{
      await git('siparisler/hazirlik');
      const href=await sec('a[href*="/hazirlik/paketle?id="]').getAttribute('href');
      await git(href);
      const satirlar=JSON.parse(await sec('[data-paket]').getAttribute('data-paket'));
      const sonraki=await sec('[data-pk-sonraki]').inputValue();
      const elle=sec('[data-pk-elle]');
      await elle.click();
      await sec('dialog[open] button[value=evet]').click({timeout:3500});
      await p.waitForFunction(()=>JSON.parse(document.querySelector('[data-pk-okutmalar]').value).length===1,undefined,{timeout:2500});
      for(const [i,x]of satirlar.entries())for(let a=i===0?1:0;a<x.adet;a++){
        await p.fill('[data-pk-girdi]',x.kodlar[0]);await p.press('[data-pk-girdi]','Enter');
      }
      const oku=()=>sec('[data-pk-okutmalar]').inputValue();
      const once=await oku();
      assert.equal(JSON.parse(once).length,satirlar.reduce((n,x)=>n+x.adet,0));
      await elle.evaluate(b=>b.click());
      assert.equal(await oku(),once);
      assert.ok(await sec('[data-pk-bitir]').isEnabled());
      await cek('elle-1440');
      await p.locator('[name=tyBildir],[name=baskiDogrulandi]').evaluateAll(xs=>xs.forEach(x=>x.checked=false));
      await Promise.all([p.waitForNavigation({timeout:6500}),p.click('[data-pk-bitir]')]);
      assert.equal(new URL(p.url()).searchParams.get('id'),sonraki);
      await p.waitForFunction(()=>document.activeElement===document.querySelector('[data-pk-girdi]'),undefined,{timeout:2200});
      await cek('sonraki-1440');return {adet:JSON.parse(once).length,ilk:href,sonraki};
    });
  }
  if(mod==='yerel43-bag'){
    const adres='kanallar/eslestirme';
    for(const kanal of ['trendyol','hepsiburada'])await dene('Otomatik eşleştirme önizleme '+kanal,async()=>{
      await git(adres+'?onizle='+kanal);
      const panel=sec('#oto-onizleme');
      const metin=await panel.textContent({timeout:3500});
      await panel.scrollIntoViewIfNeeded();await cek('eslesme-'+kanal+'-1440');
      assert.match(metin,/Henüz hiçbir şey kaydedilmedi/);
      assert.equal(await panel.locator('[role=alert]').count(),0);
      return metin.trim().slice(0,245);
    });
    await dene('Yanlış bağlantı geçmişi ve sıfır stok teyidi',async()=>{
      await git(adres);
      const f=await p.locator('form').evaluateAll(fs=>fs.map(f=>Object.fromEntries(new FormData(f))).find(x=>x.eylem==='urun-ayari'&&x.kod&&x.urunId&&x.satista));
      assert.ok(f);
      const data={eylem:'kanal-disi',urunId:f.urunId,kanal:f.kanal,deger:'ac'};
      await kayit(await post(adres,data));
      await git(adres);
      const tarih=sec('#eslesme-gecmisi');
      const metin=await tarih.textContent();
      assert.ok(metin.includes(f.kod));
      assert.match(metin,/stok teyidi bekliyor|Kaldırıldı/);
      await tarih.scrollIntoViewIfNeeded();await cek('bag-gecmis-1440');
      return {urun:f.urunId,kanal:f.kanal,kod:f.kod,gecmis:metin.replace(/\s+/g,' ').trim().slice(0,310)};
    });
  }


  if(mod==='yerel43-detay'){
    for(const kanal of ['web','trendyol','hepsiburada']) await dene('Sipariş · '+kanal,async()=>{
      await mobil(1440);await git('siparisler?durum=tumu&adet=100&kanal='+kanal);
      const liste=await p.locator('main a[href^="/yonetim/siparisler/"]').evaluateAll(xs=>[...new Set(xs.map(a=>a.pathname))]);
      const detay=liste.filter(x=>kanal==='web'?/\/siparisler\/AL/i.test(x):x.includes('/pazaryeri/'+kanal));
      assert.ok(detay.length,liste.slice(0,6).join(' '));
      await git(detay[0]);await iki('detay-'+kanal);
      const d=sec('.y-web-adimlar,.y-py-adimlar');
      const bilgi=await d.evaluate(x=>({acik:x.open,yukseklik:x.querySelector('summary').getBoundingClientRect().height}));
      assert.ok(bilgi.yukseklik<90);
      if(bilgi.acik)await d.locator('summary').click();
      await d.locator('summary').click();
      const anim=await d.evaluate(x=>getComputedStyle(x.querySelector(':scope > :not(summary)')).animationDuration);
      assert.equal(anim,'0.2s');
      await p.emulateMedia({reducedMotion:'reduce'});
      assert.ok(parseFloat(await d.evaluate(x=>getComputedStyle(x.querySelector(':scope > :not(summary)')).animationDuration))<0.1);
      await p.emulateMedia({reducedMotion:'no-preference'});
      const menu=sec('main .y-row-menu');await menu.scrollIntoViewIfNeeded();await p.waitForTimeout(320);if(!await menu.evaluate(x=>x.open))await menu.locator('summary').click();assert.ok(await menu.evaluate(x=>x.open));
      const kar=(await sec('#siparis-kari').textContent({timeout:1800})).replace(/\s+/g,' ').trim();
      assert.match(kar,/tahmin|kesin|belirsiz|eksik|hesaplanam/i);
      return {adres:detay[0],bilgi,anim,kar:kar.slice(0,275)};
    });
    await dene('Depo farkına git',async()=>{
      await git('urunler/stok');await git(await sec('main a[href$="#stok-farklari"]').getAttribute('href'));
      const el=sec('#stok-farklari');await el.scrollIntoViewIfNeeded();await cek('stok-farki-1440');
      const t=(await el.textContent()).trim().replace(/\s+/g,' ');assert.match(t,/fark/i);return t.slice(0,305);
    });
    await dene('Fatura seçimi',async()=>{
      await git('finans/faturalar');
      return p.evaluate(()=>({link:[...new Set([...document.querySelectorAll('main a')].map(a=>a.getAttribute('href')).filter(x=>x?.includes('durum')||x?.includes('sec=')))].slice(0,9),metin:document.querySelector('main').innerText.slice(0,460)}));
    });
  }


  if(mod==='yerel43-vitrin'){
    await dene('Bölüm odağı',async()=>{
      await git('site-duzeni');
      await p.waitForTimeout(420);if(await sec('[data-onizleme]').isHidden())await sec('[data-onizleme-ac]').click();
      await p.waitForFunction(()=>document.querySelector('[data-onizleme] iframe')?.contentDocument?.querySelector('main'),null,{timeout:6500});
      const satirlar=await p.locator('[data-bolum-oge]').evaluateAll(xs=>xs.map(x=>{
        const b=x.querySelector('[name=bolum_kod]');
        b.dispatchEvent(new FocusEvent('focusin',{bubbles:true}));
        const odak=document.querySelector('[data-onizleme] iframe').contentDocument.querySelector('[data-y-preview-focus]');
        return [b.value,!x.classList.contains('is-kapali'),odak?.id||odak?.className||'',!document.querySelector('[data-onizleme-eksik]').hidden]
      }));
      await cek('bolumler-1440');console.log(JSON.stringify(satirlar));
      assert.ok(satirlar.length>=8);assert.ok(satirlar.filter(x=>x[2]).length>=4);
      for(const [kod,aktif,hedef,uyari] of satirlar){assert.ok(aktif?hedef||uyari:!hedef&&uyari,kod)}
      await sec('[data-ekran=mobil]').click();await p.waitForTimeout(360);await cek('telefon-onizleme-1440');
      return satirlar;
    });
    await dene('Set görseli, satırlar ve tasarruf',async()=>{
      await git('/setler');const liste=await p.locator('.set-kart').evaluateAll(xs=>xs.map(x=>({
        adet:x.querySelectorAll('.birlikte__gorsel').length,resim:x.querySelectorAll('.birlikte__gorsel img').length,kapak:!!x.querySelector('.set-kart__foto'),
        fiyat:x.querySelector('.birlikte__toplam')?.innerText
      })));
      console.log(JSON.stringify(liste[0]));assert.ok(liste.length);
      for(const x of liste){assert.ok(x.adet>1&&(x.kapak||x.adet===x.resim));assert.match(x.fiyat,/ayrı/i);
        const tutarlar=[...x.fiyat.matchAll(/([0-9.]+(?:,\d+)?) TL/g)].map(m=>Math.round(Number(m[1].replaceAll('.','').replace(',','.'))*100));
        if(/Set indirimi|Ek set indirimi/.test(x.fiyat))assert.equal(tutarlar[0]-tutarlar.at(-2),tutarlar.at(-1))}
      await mobil(390);const ac=sec('[data-set-icerik-ac]:visible');if(await ac.count()){await ac.click();assert.equal(await ac.getAttribute('aria-expanded'),'true')}
      await cek('set-detay-390');await mobil(1440);return liste;
    });
    await dene('Fatura ve arşiv',async()=>{
      await git('finans/faturalar?durum=kesildi');
      const dl=sec('.ft-belge-durum');const metin=(await dl.textContent({timeout:2500})).trim();console.log(metin);
      const linkler=await p.locator('main a[href*="sec="]').evaluateAll(xs=>xs.slice(0,5).map(x=>new URL(x.href).searchParams.get('sec')));
      console.log(JSON.stringify(linkler),await p.locator('.y-dosya').count(),await p.locator('.belge-no').count());
      assert.match(metin,/Kayıtlı/);assert.match(metin,/XML yok|PDF yok/);
      await dl.scrollIntoViewIfNeeded();await cek('arsiv-1440');
      const dosya=sec('.y-dosya input[type=file]');
      await dosya.setInputFiles({name:'deneme.xml',mimeType:'application/xml',buffer:Buffer.from('<test/>')},{timeout:2000});
      assert.match(await sec('.y-dosya').textContent(),/deneme.xml/);
      await dosya.setInputFiles([]);
      const [kanal,id]=linkler[0].split(':');
      await git('siparisler/'+(kanal==='web'?id:'pazaryeri/'+id));
      const belge=sec('.belge-no');await belge.waitFor({timeout:1800});
      const no=await belge.locator('strong').textContent();assert.equal(await belge.locator('[data-kopyala]').getAttribute('data-kopyala'),no);
      await mobil(390);await belge.scrollIntoViewIfNeeded();await cek('fatura-no-390');
      assert.equal(await belge.locator('strong').evaluate(el=>getComputedStyle(el).whiteSpace),'nowrap');
      // İşletim sisteminin panosuna dokunmadan gerçek tıklama ve hata davranışı.
      await p.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
        writeText:async value=>{document.body.dataset.yerelKopya=value}
      }}));
      await belge.locator('[data-kopyala]').click();assert.equal(await p.locator('body').getAttribute('data-yerel-kopya'),no);
      await p.evaluate(()=>navigator.clipboard.writeText=async()=>{throw Error('Erişim yok')});
      await belge.locator('[data-kopyala]').click();await p.getByText(/Panoya erişilemedi/).first().waitFor({timeout:2200});
      assert.equal(await p.evaluate(()=>getSelection()?.toString()),no);
      await mobil(1440);return {no,metin};
    });
  }


  if(mod==='yerel43-panel'){
    p.setDefaultTimeout(4500);
    for(const w of [390,768,1440])await dene('Ölçek '+w,async()=>{
      await mobil(w);const degerler={};
      for(const adres of ['','urunler','ayarlar']){
        await git(adres);
        const d=await p.evaluate(()=>{
          const q=s=>document.querySelector('main '+s),z=Number(getComputedStyle(document.documentElement).zoom);
          const ver=(e,k='fontSize')=>e?Math.round(parseFloat(getComputedStyle(e)[k])*z*10)/10:null;
          const m=document.querySelector('main');
          return {govde:ver(m),bosluk:ver(m,'paddingLeft'),baslik:ver(q('.y-kart__bas h2,main .y-kart > h2')),yardim:ver(q('.y-help,main .y-kart__alt,main .y-metric > small')),veri:ver(q('.y-tablo tbody td')),kpi:ver(q('.y-metric > strong')),kesik:[...m.querySelectorAll('.y-metric > strong')].filter(el=>el.clientWidth&&el.scrollWidth>el.clientWidth+2).map(el=>el.innerText),js:[...document.scripts].filter(s=>s.src).length,spa:!!document.querySelector('astro-island,meta[name="astro-view-transitions-enabled"]')};
        });degerler[adres||'genel']=d;
      }
      console.log(JSON.stringify(degerler));
      const aralik=(k,a,b)=>{const liste=Object.values(degerler).map(x=>x[k]).filter(Boolean);assert.ok(liste.length&&liste.every(x=>x>=a&&x<=b),k+' '+liste)};
      aralik('govde',13.9,14.1);aralik('bosluk',w===390?12:23.9,w===390?16:24.1);aralik('baslik',16,18.1);
      aralik('yardim',12,13);aralik('kpi',w===390?22:26,w===390?26:30);aralik('veri',13,14.1);
      assert.ok(Object.values(degerler).every(x=>!x.spa&&!x.kesik.length));return degerler;
    });
    for(const w of [390,1440])await dene('Kaydet ve geri al '+w,async()=>{
      await mobil(w);await git('ayarlar');
      const alan=sec('input[name=iadeGun]'),ilk=await alan.inputValue();
      const form=await alanlar(sec('#yasal-form'));
      const bar=sec('[data-kaydet-cubugu]');
      await alan.fill('31');await bar.waitFor();await p.waitForTimeout(310);
      const b=await bar.boundingBox(),m=await sec('.y-bottom-nav').boundingBox();
      await cek('kaydet-'+w);if(w===390)assert.ok(m&&b.y+b.height<=m.y);
      await sec('[data-kaydet-hayir]').click();await sec('dialog[open] button[value=evet]').click();
      await p.waitForTimeout(650);assert.equal(await alan.inputValue(),ilk);
      if(w===1440){
        try {
          await alan.fill('32');await sec('[data-kaydet-evet]').click();
          const mesaj=sec('[data-y-toast=basarili]');await mesaj.waitFor();assert.match(await mesaj.textContent(),/Şirket/);assert.equal(await alan.inputValue(),'32');
          await cek('kayit-basarili-1440');
        }finally{await kayit(await post('ayarlar',form))}
        await git('ayarlar');assert.equal(await alan.inputValue(),ilk);
        await alan.fill('1');await sec('#yasal-form').evaluate(f=>{f.noValidate=true;f.requestSubmit()});
        const hata=sec('.y-bildirim--hata[role=alert]');await hata.waitFor();await p.waitForTimeout(6300);assert.ok(await hata.isVisible());await cek('kayit-hata-1440');
      }
      return {b,m,ilk};
    });
    await dene('Filtre bekleme ve boş sonuç',async()=>{
      await mobil(1440);await git('urunler');
      const geciktir=async r=>{await new Promise(res=>setTimeout(res,1450));await r.continue()};
      await p.route('**/yonetim/urunler?**',geciktir);
      try{
        const bekliyor=await sec('main form[data-oto-suz]').evaluate(async f=>{
          f.querySelector('[name=q]').value='olmayanxyz9090';f.requestSubmit();
          await Promise.resolve();
          return !!document.querySelector('[data-y-sonuc-bekliyor][aria-busy=true]')&&!document.querySelector('.y-sonuc-bekliyor').hidden;
        });
        assert.ok(bekliyor);await cek('filtre-bekliyor-1440');
        await sec('.ur-bos').waitFor();await cek('filtre-bos-1440');assert.equal(await p.locator('[data-y-sonuc-bekliyor]').count(),0);return await sec('.ur-bos').innerText();
      }finally{await p.unroute('**/yonetim/urunler?**',geciktir)}
    });
  }


  if(mod==='yerel43-ek'){
    p.setDefaultTimeout(5200);
    await dene('Depo hesaplama',async()=>{
      await git('urunler/stok');const a=sec('input.stk-depo');await a.focus();const stok=Number(await a.inputValue());
      await a.fill(String(stok+7));await p.waitForTimeout(230);
      const panel=sec('[data-stok-cozum-paneli]');
      const oku=k=>panel.locator('[data-s-'+k+']').textContent();
      const ayrilan=Number(await oku('ayrilan')),satilir=Number(await oku('satilir'));
      assert.equal(Number(await oku('depo')),stok+7);assert.equal(satilir,Math.max(0,stok+7-ayrilan));assert.equal(await panel.locator('[data-s-hedef]').count(),3);
      await panel.scrollIntoViewIfNeeded();await cek('depo-hesap-1440');await a.fill(String(stok));return {stok,ayrilan,satilir};
    });
    await dene('Duyuru ve kampanya taslağı',async()=>{
      const adres='site-duzeni?bolum=duyuru';await git(adres);
      await p.waitForTimeout(550);if(await sec('[data-onizleme]').isHidden())await sec('[data-onizleme-ac]').click();
      const alan=sec('[name=duyurular]'),yazi=await alan.inputValue();
      await alan.fill('Yerel duyuru denemesi');
      await p.waitForFunction(()=>document.querySelector('[data-onizleme] iframe')?.contentDocument?.querySelector('[data-duyuru]')?.textContent.includes('Yerel duyuru denemesi'));
      const id=await sec('#vitrinUrun').evaluate(x=>[...x.options].find(o=>o.value).value);
      await sec('#vitrinUrun').selectOption(id);
      await sec('#vitrinBaslangic').fill('2020-01-01');await sec('#vitrinBitis').fill('2035-12-31');
      await sec('#vitrinMetin').fill('Yerel kampanya denemesi');
      await p.waitForFunction(()=>document.querySelector('[data-onizleme] iframe')?.contentDocument?.querySelector('.vitrin-duyuru')?.textContent.includes('Yerel kampanya denemesi'));
      await cek('kampanya-deneme-1440');await git(adres);assert.equal(await alan.inputValue(),yazi);return {id,kayit:false};
    });
    await dene('Rozet ve ürün kartı',async()=>{
      await git('fiyat-onizleme');const mobilD=sec('[data-vitrin-cihaz=mobil]');await mobilD.click();
      const kart=sec('[data-vitrin-sahne][data-cihaz=mobil] .fr-kart-onizleme');await kart.scrollIntoViewIfNeeded();assert.match(await kart.innerText(),/TL|₺/);
      await cek('rozet-kart-1440');await sec('[data-vitrin-cihaz=masaustu]').click();assert.equal(await sec('[data-vitrin-sahne]').getAttribute('data-cihaz'),'masaustu');return true;
    });
    await dene('Web sipariş notu ve geçersiz gider',async()=>{
      await git('siparisler?durum=tumu&adet=100&kanal=web');
      const adres=await sec('main a[href^="/yonetim/siparisler/AL"]').evaluate(x=>x.pathname);
      const oku=async()=>{await git(adres);return sec('textarea[name=yoneticiNotu]').inputValue()};
      const eski=await oku(),gonder=yoneticiNotu=>post(adres,{eylem:'not',yoneticiNotu});
      const hatali=await post(adres,{eylem:'paketleme-duzelt',paketleme:'-2'});assert.match(await hatali.text(),/Paketleme tutarını/);assert.equal(await oku(),eski);
      try{await kayit(await gonder('Yerel kontrol'));assert.equal(await oku(),'Yerel kontrol')}
      finally{await kayit(await gonder(eski))}
      assert.equal(await oku(),eski);return {adres,geriAlindi:true};
    });
  }


  if(mod==='yerel43-konum'){
    await dene('Süzgeç konumu',async()=>{
      await mobil(768);const konum=()=>p.evaluate(()=>[...document.querySelectorAll('main > *,main form[data-oto-suz],main form[data-oto-suz] > *')].map(x=>[x.className,x.offsetTop,x.offsetHeight,x.offsetWidth]).filter(x=>x[2]).slice(0,25));
      const engel=r=>r.request().resourceType()==='script'?r.abort():r.fallback();
      await p.route('**/*',engel);await git('urunler?filtre=taslak');const ilk=await konum();await p.unroute('**/*',engel);
      await git('urunler?filtre=taslak');await p.waitForTimeout(430);return {ilk,son:await konum()};
    });
  }

}
