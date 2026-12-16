import { test, bitir, yukle, assert } from '../qa04/_ortam.mjs';
const { urunKodCakismasi, BOS_URUN } = await yukle('/src/lib/yonetimUrun.ts');
const { urunListeFiltresi } = await yukle('/src/lib/urunListeFiltresi.ts');
const { topluYanit, CIKTI_BASLIGI } = await yukle('/src/lib/topluCikti.ts');
const { hbFaturaPaketleri } = await yukle('/src/lib/hepsiburadaApi.ts');

const kahve = { ...BOS_URUN, id:'kahve', sku:'AB-123/4', kisaAd:'Kahve', kategoriler:['fincan'], durum:'taslak', teknik:[['Barkod', '4006381333931']] };
const yeni = { ...BOS_URUN, id:'yeni', sku:'AB1234' };
await test('OP-01','Normalize SKU ve geçerli GTIN çakışmalarını ayırır',()=>{
  assert.equal(urunKodCakismasi(yeni,[kahve]),kahve);
  assert.equal(urunKodCakismasi({...yeni,sku:'4006381333931'},[kahve]),kahve);
  assert.equal(urunKodCakismasi(kahve,[kahve],kahve),undefined);
  assert.equal(urunKodCakismasi({...yeni,sku:''},[kahve]),undefined);
});
await test('OP-02','Aynı kod sorunu olan ürünü yayından kaldırmak engellenmez',()=>{
  const kayit={...yeni,durum:'yayinda'};
  assert.equal(urunKodCakismasi({...kayit,durum:'gizli'},[kahve,kayit],kayit),undefined);
  assert.equal(urunKodCakismasi(kayit,[kahve,yeni],yeni),kahve);
});
await test('OP-03','Kategori, taslak ve barkod filtreleri beraber çalışır',()=>{
  const uygun=urunListeFiltresi(new URLSearchParams({kategori:'fincan',filtre:'taslak',q:'400638'}),{});
  assert.deepEqual([kahve,yeni,{...kahve,durum:'yayinda'},{...kahve,kategoriler:[]}].filter(uygun),[kahve]);
});
await test('OP-04','Eksik sonuç başarılı sayılmaz ve numaralar başlığa yazılmaz',()=>{
  const yanit=topluYanit(['AL02','AL01','AL03'],new Map([['AL01','hazir'],['AL02','iptal']]),new Response('dosya'));
  assert.equal(yanit.headers.get(CIKTI_BASLIGI),'iptal,hazir,belirsiz');
  assert.equal(topluYanit(['AL01'],new Map([['AL01','hata']])).status,204);
});
await test('OP-05','Hepsiburada paketleri takip kodu, iptal ve fatura bilgileriyle ayrı okunur',async()=>{
  Object.assign(process.env,{ HEPSIBURADA_ORTAM:'test', HEPSIBURADA_MERCHANT_ID:'00000000-0000-4000-8000-000000000001', HEPSIBURADA_KULLANICI:'test', HEPSIBURADA_PAROLA:'test', HEPSIBURADA_USER_AGENT:'local-test' });
  const eski=globalThis.fetch;
  let istek=0;
  try {
    globalThis.fetch=async (url,init)=>{
      istek++;
      assert.equal(init.method ?? 'GET','GET');
      assert.ok(String(url).endsWith('/ordernumber/123456789'));
      return Response.json({items:[
        {id:'1',quantity:1,status:'Packaged',packageNumber:'A',trackingInfoCode:'123',hasInvoice:true},
        {id:'2',quantity:2,status:'Packaged',packageNumber:'B',barcode:'456',hasInvoice:false},
        {id:'3',quantity:1,status:'Cancelled',packageNumber:'A'},
        {id:'4',quantity:1,status:'Open'},
      ]});
    };
    const paketler=await hbFaturaPaketleri('123456789');
    assert.equal(istek,1);
    assert.deepEqual([...paketler.keys()],['A','B']);
    assert.deepEqual([...paketler.values()].flat().map(x=>[x.id,x.takip,x.hasInvoice]),[['1','123',true],['2','456',false]]);
  } finally { globalThis.fetch=eski; }
});
await bitir('Operasyon kabul');
