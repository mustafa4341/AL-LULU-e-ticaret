// Yalnız sanal-panel.mjs ve onun ürettiği yerel parola ile kullanılır.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
const [port, parola, pw, dizin, mod='ekran', ...secim] = process.argv.slice(2);
assert.match(port,/^\d{4,5}$/);
const origin = 'http://127.0.0.1:'+port;
const {chromium} = await import(pathToFileURL(path.join(pw,'index.mjs')).href);
const tarayici = await chromium.launch();
const ctx = await tarayici.newContext({ locale:'tr-TR', viewport:{width:1440,height:900},serviceWorkers:'block' });
const engel = [], hatalar = [];
await ctx.route('**/*', r => {
  const u=new URL(r.request().url());
  if (u.origin===origin || ['data:','blob:'].includes(u.protocol)) return r.continue();
  engel.push(u.hostname);
  return r.abort();
});
const p=await ctx.newPage();
p.setDefaultTimeout(15000);
p.setDefaultNavigationTimeout(80000);
p.on('pageerror', e => hatalar.push([p.url(),e.message]));
const yol = s => origin+(s.startsWith('/') ? s : '/yonetim'+(s?'/'+s:''));
const git = async s => {
  const r=await p.goto(yol(s),{waitUntil:'load'});
  await p.evaluate(()=>document.fonts.ready);
  return r;
};
const cek=async ad=>p.screenshot({path:path.join(dizin,ad+'.jpg'),type:'jpeg',quality:91,animations:'disabled'});
const yaz = (ad,veri)=>fs.writeFileSync(path.join(dizin,ad+'.json'),JSON.stringify(veri,null,2));
await ctx.addInitScript(()=>{
  let son=0,ilk=0,deger=0;
  const m=window.__olcum={cls:0,lcp:null,olaylar:{},kaymalar:[]};
  new PerformanceObserver(list=>{for(const e of list.getEntries()) m.lcp=Math.round(e.startTime)}).observe({type:'largest-contentful-paint',buffered:true});
  new PerformanceObserver(list=>{for (const e of list.getEntries()) if (!e.hadRecentInput) {
    if(e.startTime-son>=1000 || e.startTime-ilk>=5000){deger=0;ilk=e.startTime}
    if(e.value>.01)m.kaymalar.push([+e.value.toFixed(3),e.sources.map(s=>s.node?.className||s.node?.nodeName).slice(0,3)]);
    son=e.startTime; deger+=e.value;m.cls=Math.max(m.cls,deger);
  }}).observe({type:'layout-shift',buffered:true});
  const olaylar=new PerformanceObserver(list=>{for(const e of list.getEntries()) if(e.interactionId)
    m.olaylar[e.interactionId]=Math.max(m.olaylar[e.interactionId]||0,e.duration)});
  olaylar.observe({type:'event',durationThreshold:16,buffered:true});
  olaylar.observe({type:'first-input',buffered:true});
});
const mobil=async w=>p.setViewportSize({width:w,height:w===390?844:w===768?1024:900});
const giris=async()=>{
  await git('');
  await cek('giris-1440');
  await mobil(390);await cek('giris-390');await mobil(1440);
  await p.fill('#parola',fs.readFileSync(parola,'utf8').trim());
  await Promise.all([p.waitForNavigation(),p.click('button[type=submit]')]);
  assert.match(await p.locator('body').innerText(),/Yerel test ortamı|Test paneli|AL LULU · TEST/);
};
const adresler = {
  genel:'',isler:'?gorunum=isler',siparisler:'siparisler',hazirlik:'siparisler/hazirlik',belgeler:'siparisler/hazirlik/belgeler',
  iadeler:'siparisler/iadeler',sorular:'siparisler/sorular',musteriler:'siparisler/musteriler',
  urunler:'urunler',taslak:'urunler?filtre=taslak',yeni:'urunler/yeni',stok:'urunler/stok',setler:'setler',kategoriler:'kategoriler',toplu:'urunler/toplu',
  fiyatlar:'fiyatlar',buybox:'fiyatlar/buybox',pazar:'fiyatlar/pazar',kampanyalar:'fiyatlar/kampanyalar',kurallar:'fiyatlar/kurallar',hesap:'fiyatlar/hepsiburada/hesaplayici',
  ...Object.fromEntries(['finans','karlilik','kaynak','cetele','hakedis','alis','maliyet-gecmisi','giderler','paketleme','faturalar','vergi','raporlar'].map(x=>[x,x==='finans'?x:'finans/'+x])),
  kanallar:'kanallar',eslestirme:'kanallar/eslestirme',ilanlar:'kanallar/ilanlar',ty:'kanallar/ilanlar/trendyol',hb:'kanallar/ilanlar/hepsiburada',
  yeniTy:'kanallar/ilanlar/yeni/trendyol',yeniHb:'kanallar/ilanlar/yeni/hepsiburada',senkron:'kanallar/senkron',otomasyon:'kanallar/otomasyon',gunluk:'kanallar/otomasyon?gorunum=gecmis',
  magaza:'site-duzeni',duyuru:'site-duzeni?bolum=duyuru',rozet:'fiyat-onizleme',yorumlar:'yorumlar',sss:'site-duzeni?bolum=sss',iletisim:'site-duzeni?bolum=iletisim',bakim:'site-duzeni?bolum=tadilat',
  ayarlar:'ayarlar',kargo:'ayarlar?bolum=kargo',bildirim:'ayarlar?bolum=bildirim',guvenlik:'ayarlar?bolum=guvenlik',sistem:'ayarlar?bolum=sistem',servis:'servis-kontrol',yapilacak:'yapilacaklar',
  vitrin:'/',katalog:'/urunler',firsatlar:'/setler',arama:'/urunler?q=fissler',bulunamadi:'/urunler?q=olmayanbirurun',odeme:'/odeme',takip:'/siparis-takip',sonuc:'/odeme/sonuc',bilgi:'/bilgi',yasal:'/yasal/mesafeli-satis-sozlesmesi',hata:'/olmayan-sayfa-deneme'
};
const urlS = s=>s[0]==='?'?'/yonetim'+s:s;
const ekran = async()=>{
  const dosya='ekran';
  const veriler=fs.existsSync(path.join(dizin,dosya+'.json'))?JSON.parse(fs.readFileSync(path.join(dizin,dosya+'.json'),'utf8')):{};
  const genislikler=process.env.TASARIM_EN?.split(',').map(Number)??[1440,390,768];
  let publicView=false;
  for(const [ad,adres] of Object.entries(adresler)){
    if(secim.length && !secim.includes(ad))continue;
    if (!publicView && adres.startsWith('/')) { await ctx.clearCookies(); publicView=true; }
    for(const w of genislikler) {
      const key=ad+'-'+w;
      try {
        await mobil(w);
        const t=Date.now(), once=hatalar.length, dis=engel.length;
        const r=await git(urlS(adres));
        await p.waitForTimeout(250);
        const sqlSon=Date.now();
        const html=(await r.body()).length;
        const deger=await p.evaluate(()=>({baslik:document.title,tasma:Math.max(0,document.documentElement.scrollWidth-innerWidth),
          ttfb:Math.round(performance.getEntriesByType('navigation')[0].responseStart),
          bozuk:[...document.images].filter(i=>i.complete&&!i.naturalWidth&&i.getBoundingClientRect().width>0&&i.getBoundingClientRect().top<innerHeight).length}));
        const sql=process.env.TASARIM_SQL_MS;
        const sureler=sql&&fs.existsSync(sql)?fs.readFileSync(sql,'utf8').trim().split('\n').map(s=>s.split(',').map(Number)).filter(([ms])=>ms>=t&&ms<=sqlSon).map(([,n])=>n):[];
        await cek(key);
        // Klavye girdisi gerçek tarayıcı olayıdır. Her örnekte 50'den az etkileşim var.
        await p.keyboard.press('Tab');
        await p.keyboard.press('Shift+Tab');
        if (p.url().includes('/yonetim')) await p.keyboard.press('Control+k');
        await p.waitForTimeout(350);
        const {lcp,cls,olaylar,kaymalar}=await p.evaluate(()=>window.__olcum);
        const inp=Object.values(olaylar).length?Math.max(...Object.values(olaylar)):null;
        veriler[key]={adres,son:new URL(p.url()).pathname,durum:r.status(),...deger,html,lcp,inp,kaymalar,cls:+cls.toFixed(4),
          sorgu:sureler.length,sqlMs:+sureler.reduce((n,x)=>n+x,0).toFixed(3),sqlMax:+Math.max(0,...sureler).toFixed(3),
          hatalar:hatalar.slice(once),dis:engel.slice(dis)};
        console.log(key,r.status(),deger.tasma,lcp,inp,cls.toFixed(3),deger.bozuk);
      } catch(e) {veriler[key]={adres,hata:e.message};console.error(key,e.message.slice(0,200))}
      yaz(dosya,veriler);
    }
  }
};
try {
  fs.mkdirSync(dizin,{recursive:true});
  await giris();
  if (mod==='ekran') await ekran();
  else {
    const {denetle}=await import('./teslim-akis.mjs');
    await denetle({p,ctx,origin,git,yol,yaz,cek,mobil,dizin,mod,secim});
  }
} finally {
  yaz('gunluk-'+mod,{hatalar,engel});
  await tarayici.close();
}
