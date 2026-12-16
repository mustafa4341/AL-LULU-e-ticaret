/** Yerel ve sentetik ekran çekimlerinden taşınabilir galeri. Ağ bağlantısı kullanmaz. */
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

const kaynak = process.argv[2];
const cikti = path.join(kaynak, 'inceleme');
const ekranlar = path.join(cikti, 'ekranlar');
fs.mkdirSync(ekranlar,{recursive:true});
const gruplar = [
  ['01-siparisler','Tüm siparişler','sonra/siparisler','akis/cekmece','sonra/siparisler','Listenin sırası, süzgeçleri ve sayfası siparişler arasında geçişte korunur.'],
  ['02-siparisler-odak','Siparişler · Odak görünümü','sonra/siparisler','odak/siparisler','odak/siparisler','Görünüm menüsünden sütunları ve sık kullanılan süzgeçleri kaydedebilirsiniz.'],
  ['03-siparisler-secim','Siparişler · Seçim ve süzgeçler','sonra/siparisler-filtreli','sonra/siparisler-filtreli-secili','sonra/siparisler-filtreli-secili','İşlem çubuğu sipariş seçildiğinde açılır.'],
  ['04-toplu','Toplu işlemler','akis/toplu','akis/etiket-kismi','basim/etiketler','Dosyayı yeniden indirme ile hatalı kayıtları yeniden deneme ayrı işlemlerdir.'],
  ['05-web','Web siparişi','siparis/web','akis/cekmece','siparis/web','Ürünler ve geçmiş solda, ödeme ve teslim bilgileri sağda.'],
  ['06-pazar','Pazaryeri siparişleri','siparis/trendyol','siparis/hepsiburada','siparis/hepsiburada','Trendyol ve Hepsiburada ayrıntıları. Test kaynağı gerçek taşıyıcı veya fatura onayı vermez.'],
  ['07-hazirlik','Paketleme ve kargo','iletisim/hazirlik','akis/paket-secili','iletisim/hazirlik','Seçili paketin kontrolü ve toplu işlemler aynı ekranda.'],
  ['08-barkod','Barkodla paketleme','iletisim/paketle','iletisim/hazirlik','akis/yanlis-barkod','Hatalı okumada beklenen ürün ve adedi gösterilir.'],
  ['09-belgeler','Koli ve sipariş belgeleri','siparis/belgeler','akis/belge-secili','siparis/belgeler','Belge türü, fiyat gizleme ve seçilen sipariş önizlemeyi günceller.'],
  ['10-etiket','Etiketler ve toplama listesi','basim/etiketler','basim/liste','basim/etiketler','100 × 100 mm, 100 × 150 mm ve A4. Fiziksel baskı onayını operatör verir.'],
  ['11-iade','İade ve iptaller','siparis/iadeler','akis/iade-detay','akis/iade-detay','Talep, kanal kararı, depo kontrolü ve ödeme ayrı aşamalarda izlenir.'],
  ['12-soru','Müşteri soruları','siparis/sorular','siparis/sorular','akis/soru','Soru kuyruğu ve mobil cevap alanı. Hazır cevaplar elle eklenir.'],
  ['13-musteri','Müşteri kartı','siparis/musteriler','akis/musteri','akis/musteri','Sipariş numarasıyla eşleşen kayıtlar destek sekmesinde görüntülenir.'],
  ['14-yorum','Müşteri değerlendirmeleri','iletisim/yorumlar','iletisim/yorumlar','akis/yorum','Son 500 web yorumu içinde puan, durum, arama ve yanıtsız filtresi.'],
  ['15-urunler','Tüm ürünler','sonra/urunler','odak/urunler','sonra/urunler','Standart ve Odak görünümü. Sütun tercihleri tarayıcıda saklanır.'],
  ['16-urunler-secim','Ürünler · Seçim ve süzgeçler','sonra/urunler-filtreli','sonra/urunler-filtreli-secili','sonra/urunler-filtreli-secili','Birden fazla üründe çalışırken seçime göre işlem çubuğu.'],
  ['17-urun','Ürün çalışma alanı','katalog/urun','katalog/urunStok','katalog/urun','Genel düzenleme, stok ve diğer çalışma bölümleri.'],
  ['18-yeni','Yeni ürün ve taslaklar','katalog/yeni','katalog/taslak','katalog/yeni','Taslak kaydı ile yayına alma ayrı eylemlerdir.'],
  ['19-stok','Depo ve stok hareketleri','depo/stok','depo/hareket','depo/stok','Fiziksel stok, rezerv, güvenlik payı ve satılabilir adet.'],
  ['20-kategoriler','Kategori yönetimi','katalog/kategoriler','katalog/kategori','katalog/kategori','Kayıtlı düz kategori yapısı ve düzenleme paneli.'],
  ['21-setler','Sanal setler ve toplu işlemler','katalog/setler','katalog/toplu','katalog/setler','Mevcut set ve toplu işlem akışlarının ekran kontrolü.'],
  ['22-fiyat','Fiyat ve kârlılık','ince/fiyatlar','ince/deneme','ince/deneme','Üç kanal ve deneme görünümü.'],
  ['23-rekabet','Rekabet','ince/buybox','ince/pazar','ince/buybox','Kanal verisi olmayan günler için değer üretilmez.'],
  ['24-finans','Finansal tutarın kaynağı','ince/kar','ince/kaynak','ince/kaynak','Hesap özeti ve ilgili kayıtlar.'],
  ['25-kanallar','Kanal işlemleri','ince/eslestirme','ince/otomasyon','ince/eslestirme','Yerel test kapsamındaki bağlantı ve otomasyon görünümleri.'],
  ['26-once','Siparişler · Önce ve sonra','once/siparisler','sonra/siparisler','sonra/siparisler','Sol sütun ilk kayıttır. Yeni liste sağdaki iki sütundadır.'],
  ['27-once-urun','Ürünler · Önce ve sonra','once/urunler','sonra/urunler','sonra/urunler','Sol sütun ilk kayıttır. Yeni liste sağdaki iki sütundadır.']
];
const kaynakAdlari = new Map(Object.entries({
  once:'Başlangıç', sonra:'Standart', odak:'Odak', akis:'İşlem testi', basim:'Çıktı', iletisim:'Panel', siparis:'Sipariş', katalog:'Katalog',depo:'Depo',ince:'İnceleme'
}));
const dosyalar = new Set();
const kopyala = (tur, dosya) => {
  const ad=tur+'-'+dosya;
  fs.copyFileSync(path.join(kaynak,tur,dosya),path.join(ekranlar,ad));
  dosyalar.add(ad);
};
for (const tur of kaynakAdlari.keys()) {
  if (!fs.existsSync(path.join(kaynak,tur))) continue;
  for (const dosya of fs.readdirSync(path.join(kaynak,tur))) {
    if (!dosya.endsWith('.png')) continue;
    if (tur==='katalog' && /^(stok|hareket)-/.test(dosya)) continue;
    if (tur==='once' && !/^(siparisler|urunler)-/.test(dosya)) continue;
    if (tur==='iletisim' && dosya.startsWith('sorular-')) continue;
    kopyala(tur,dosya);
  }
}
const goruntu = (k,w) => k.replace('/','-')+'-'+w+'.png';
const hazir = [];
for (const [id,ad,a,b,m,not] of gruplar) {
  const resimler = [goruntu(a,1440), ...(a!==b?[goruntu(b,1440)]:[]), goruntu(m,390)];
  if (resimler.some(x=>!dosyalar.has(x))) { console.log('Bekliyor',id); continue; }
  const katmanlar = [];
  let sol = 0, yukseklik = 0;
  for (const dosya of resimler) {
    const tam=dosya.replace('.png','-tam.png');
    const kullan=dosyalar.has(tam)?tam:dosya;
    const foto=sharp(path.join(ekranlar,kullan));
    const {width,height}=await foto.metadata();
    const h=Math.min(height, width===390 ? 1560 : 1500);
    const input=await foto.extract({top:0,left:0,width,height:h}).png().toBuffer();
    katmanlar.push({input,left:sol,top:0});
    sol+=width+10;
    yukseklik=Math.max(yukseklik,h);
  }
  const ana=id+'.png';
  await sharp({create:{width:sol-10,height:yukseklik,channels:3,background:'#ff0000'}}).composite(katmanlar).png().toFile(path.join(cikti,ana));
  const bolumler=[...new Set([a,b,m])].map(k=>{
    const adlar=[1440,1280,768,390,360].flatMap(w=>{
      const ad=goruntu(k,w);
      if (!dosyalar.has(ad)) return [];
      const tam=ad.replace('.png','-tam.png');
      return ['<a href="ekranlar/'+ad+'">'+w+'</a>',...(dosyalar.has(tam)?['<a href="ekranlar/'+tam+'">'+w+' tam</a>']:[])];
    });
    return '<div class="satir"><b>'+kaynakAdlari.get(k.split('/')[0])+' · '+k.split('/')[1]+'</b>'+adlar.join('')+'</div>';
  }).join('');
  hazir.push({id,ad,ana,not,bolumler});
}
const html = `<!DOCTYPE html><html lang="tr"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>AL LULU HOME · Panel incelemesi</title><style>
*{box-sizing:border-box}body{margin:0;background:#f7f8fa;color:#1b1c24;font:15px/1.55 "Segoe UI",sans-serif}main{max-width:1640px;padding:28px 3vw 64px;margin:auto}
header{display:flex;align-items:center;gap:12px;font-size:13px;font-weight:700;letter-spacing:1px}header b{background:#b34300;color:white;padding:7px 11px;border-radius:9px}
h1{font-size:clamp(24px,3vw,34px);margin:20px 0 0;letter-spacing:-1px}p{color:#575d6b;margin:5px 0 16px}a{color:#a93f00;text-decoration:none}a:hover{text-decoration:underline}
select{font:inherit;padding:10px;background:white;border:1px solid #c5c8d2;border-radius:8px;color:#252835;max-width:100%}
article{background:white;border:1px solid #dedfe5;padding:clamp(10px,2vw,22px);border-radius:16px;margin-top:20px}
h2{margin:0;font-size:20px}img{width:100%;height:auto;display:block;border:1px solid #e0e0e4}
.satir{display:flex;align-items:center;gap:8px;margin-top:10px;font-size:13px;flex-wrap:wrap}.satir b{min-width:180px}.satir a{padding:4px 9px;border-radius:7px;background:#fff4eb}
nav{display:flex;gap:10px;align-items:center;flex-wrap:wrap}button{cursor:pointer;font:inherit;border-radius:7px;padding:10px 14px;color:white;background:#b34300;border:0}button:disabled{opacity:.4}
</style><main><header><b>AL</b> AL LULU HOME　 /　 YEREL TEST</header><h1>Yönetim paneli incelemesi</h1>
<p>15 Aralık 2026 · Sentetik veriler · Görsele tıklayarak tam boy açın. Kırmızı alanlar ekranları ayırır.</p>
<nav><select aria-label="Ekran seçin">${hazir.map((x,i)=>'<option value="'+i+'">'+x.id.slice(0,2)+' · '+x.ad+'</option>').join('')}</select><button id="geri">← Önceki</button><button id="ileri">Sonraki →</button><a href="#arsiv">Tüm çekimler (${dosyalar.size})</a></nav>
${hazir.map(x=>'<article hidden><h2>'+x.ad+'</h2><p>'+x.not+'</p><a href="'+x.ana+'"><img alt="'+x.ad+'" loading="lazy" src="'+x.ana+'"></a>'+x.bolumler+'</article>').join('')}
<details id="arsiv"><summary>Tüm çekimler</summary>${[...kaynakAdlari].map(([tur,baslik])=>'<h3>'+baslik+'</h3><div class="satir">'+[...dosyalar].filter(x=>x.startsWith(tur+'-')).map(ad=>'<a href="ekranlar/'+ad+'">'+ad.slice(tur.length+1,-4)+'</a>').join('')+'</div>').join('')}</details></main>
<script>
const sec=document.querySelector('select'),kartlar=[...document.querySelectorAll('article')];
function goster(i){i=Math.min(kartlar.length-1,Math.max(0,i));sec.selectedIndex=i;kartlar.forEach((k,j)=>k.hidden=i!==j);geri.disabled=!i;ileri.disabled=i===kartlar.length-1;history.replaceState(null,'','#'+(i+1))}
sec.onchange=()=>goster(sec.selectedIndex);geri.onclick=()=>goster(sec.selectedIndex-1);ileri.onclick=()=>goster(sec.selectedIndex+1);document.querySelector('nav a').onclick=()=>arsiv.open=true;goster((Number(location.hash.slice(1))||1)-1);
</script></html>`;
fs.writeFileSync(path.join(cikti,'index.html'),html);
console.log(hazir.length,'pano',dosyalar.size,'çekim');
