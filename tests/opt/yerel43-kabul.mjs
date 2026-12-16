import { test,bitir,yukle,assert } from '../qa04/_ortam.mjs';
const hb=await yukle('/src/lib/hepsiburadaKatalog.ts');
const ty=await yukle('/src/lib/trendyolIlan.ts');
const {kaldirilanlariAyir}=await yukle('/src/lib/pazaryeri.ts');
const g={kategoriId:1,baslik:'Yerel tencere denemesi',marka:'Yerel',aciklama:'Örnek ürün için yalıtılmış açıklama',barkod:'1234567890128',stokKodu:'TY-001',gorseller:['https://example.invalid/1.jpg'],desi:1,fiyat:100,stok:0,ozellikler:{}};
const u={ad:g.baslik,ozet:g.aciklama,oneCikanBilgiler:[],faydalar:[],teknik:[],kutuIcerigi:[],gorseller:[{src:g.gorseller[0]}]};
const tyIstek=(oz,attrs=[],ek={})=>ty.ilanIstegi(u,{...g,markaId:1,anaKod:'GRUP',kdv:20,ozellikler:attrs,...ek},{},1,oz,{});
const alan={id:1,ad:'Çap',zorunlu:true,ozelDeger:false,coklu:false,varyant:false,degerler:[{id:2,ad:'22 cm'},{id:3,ad:'24 cm'}]};
const hbAlan={id:'cap',ad:'Çap',zorunlu:true,tur:'enum',degerler:['22 cm','24 cm']};
await test('Y01','HB özellik yanıtı yoksa durur, boş liste geçerli',()=>{
  assert.ok(hb.hbEksikler(g,undefined).length);assert.deepEqual(hb.hbEksikler(g,[]),[]);
});
await test('Y02','HB zorunlu, seçmeli, boşluk, serbest metin ve varyant',()=>{
  for(const v of [undefined,'','   ','30 cm','22 cm']){
    const t={...g,ozellikler:{cap:v}};
    assert.equal(hb.hbEksikler(t,[hbAlan]).length===0,v==='22 cm');
    assert.equal(hb.hbEksikler(t,[{...hbAlan,grup:'varyant',tur:'string'}]).length===0,!!v?.trim());
  }
  assert.deepEqual(hb.hbEksikler(g,[{...hbAlan,zorunlu:false}]),[]);
});
await test('Y03','HB temel ilan alanları tek tek zorunlu',()=>{
  for(const [k,v] of Object.entries({kategoriId:null,baslik:'',marka:'',aciklama:'',barkod:'',stokKodu:'',gorseller:[],desi:0,fiyat:0,stok:undefined}))assert.ok(hb.hbEksikler({...g,[k]:v},[]).length,k);
});
await test('Y04','TY kategori verisi ve zorunlu alanlar',()=>{
  assert.ok(!tyIstek(undefined).istek);assert.ok(tyIstek([]).istek);
  assert.ok(!tyIstek([alan]).istek);
  assert.ok(tyIstek([{...alan,zorunlu:false}]).istek);
  for(const [k,v] of Object.entries({kategoriId:null,markaId:null,baslik:'',barkod:'',anaKod:'',stokKodu:'',desi:0}))assert.ok(!tyIstek([],[],{[k]:v}).istek,k);
});
await test('Y05','TY tekli, çoklu, varyant ve özel değer ayrımı',()=>{
  const x=[{attributeId:1,attributeValueIds:[2,3]}];
  assert.ok(!tyIstek([alan],x).istek);
  assert.ok(tyIstek([{...alan,coklu:true}],x).istek);
  assert.ok(tyIstek([{...alan,varyant:true}],[{attributeId:1,attributeValueIds:[2]}]).istek);
  for(const v of ['   ','Özel değer']){
    const a=[{attributeId:1,attributeValue:v}];
    assert.ok(!tyIstek([alan],a).istek);
    assert.equal(!!tyIstek([{...alan,ozelDeger:true}],a).istek,!!v.trim());
  }
});
await test('Y06','Yanlış bağlantı ana ilan ve ek ilan sıfırlanmadan kopmaz',()=>{
  const e={kod:'A',kaldir:true,bildirilen:1,satista:false,ekIlanlar:[{kod:'B',bildirilen:1}]};
  const a={urunler:{urun:e},ilanlar:{}};
  assert.deepEqual(kaldirilanlariAyir(a),[]);
  e.bildirilen=0;assert.deepEqual(kaldirilanlariAyir(a),[]);
  e.ekIlanlar[0].bildirilen=0;assert.deepEqual(kaldirilanlariAyir(a),['urun']);
  assert.deepEqual(kaldirilanlariAyir(a),[]);assert.deepEqual(a.urunler.urun,{satista:false});
});
await bitir('yerel43-kabul');
