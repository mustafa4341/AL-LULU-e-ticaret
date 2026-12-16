/** Gerçek kayıt katmanı, geçici veri dizini ve ikinci süreçle yeniden okuma. */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { VERI, yukle, test, bitir, assert, vite } from '../qa04/_ortam.mjs';

if (process.argv[2] === 'oku') process.env.VERI_KLASORU = process.argv[3];
const fd = await yukle('/src/lib/finansDepo.ts');
const { mutabakatOzeti } = await yukle('/src/lib/hakedisDagitim.ts');
const { kanalOdemeBildirimleri } = await yukle('/src/lib/onMuhasebe.ts');
const { paraOku, finansGunu } = await yukle('/src/lib/finans.ts');
const gun = finansGunu();
const ozet = async () => {
  const f = await fd.finansOku();
  return mutabakatOzeti(f, kanalOdemeBildirimleri(f, '2000-01-01', '2099-12-31')).satirlar;
};
const bildirim = i => 'hepsiburada:ODM1000' + i;
const satir = async i => (await ozet()).find(s => s.anahtar === bildirim(i));
if (process.argv[2] === 'oku') {
  assert.equal((await satir(1)).gelen, 10001);
  assert.equal((await satir(2)).kesinti, 1000);
  assert.equal((await fd.finansOku()).semaSurumu, 7);
  await vite.close();
  process.exit(0);
}
const [a,b,c,d] = Array.from({length:4}, () => randomUUID());
const eski = { semaSurumu: 6, belgeler: [], giderler: [], trendyol: [], olaylar: [], ekEskiAlan: 'koru',
  hepsiburada: [10001,15000,10000,10000].map((tutar,i) => ({
    id: 'tp-'+i, tur: 'TotalPayment', durum: 'Paid', gelir: true, tutar, kdv:0, net:tutar, fatura:'ODM1000'+(i+1),
    odeme:new Date().toISOString(), faturaTarihi:gun
  })),
  tahsilatlar: [a,b,c,d].map((id,i) => ({id,kanal:'hepsiburada',tarih:gun,tutar:[20000,5001,12000,500][i],
    referans:i===3?'EFT ODM10004':'GELEN'+i, olusturma:new Date().toISOString()}))
};
fs.mkdirSync(path.join(VERI,'finans'),{recursive:true});
fs.writeFileSync(path.join(VERI,'finans','kayitlar.json'),JSON.stringify(eski));
const dagit = (i,tahsilatId,tutar,islemId=randomUUID()) => fd.hakedisDagit({islemId,bildirim:bildirim(i),tahsilatId,tutar});
const id = randomUUID();
const kes = {islemId:randomUUID(),bildirim:bildirim(2),tutar:1000,tarih:gun,tur:'ceza',aciklama:'Belge A'};
await test('HK11','v6 kayıtları ek alanlarla okunur',async()=>{
  const f=await fd.finansOku();
  assert.equal(f.semaSurumu,6);
  assert.deepEqual(f.hakedisDagitimlari,[]);
  assert.deepEqual(f.hakedisKesintileri,[]);
  assert.equal(f.tahsilatlar.length,4);
});
await test('HK13','Kanal bildirimi tahsilat sayılmaz, EFT referansı iki kez kullanılamaz',async()=>{
  assert.equal((await satir(1)).gelen,0);
  assert.equal((await satir(4)).gelen,500);
  await assert.rejects(dagit(1,d,100),/referansla/);
});
await test('HK03','Kısmi tahsilat açık tutarı azaltır',async()=>{
  await dagit(1,a,5000,id);
  assert.equal((await satir(1)).kalan,5001);
  assert.equal((await satir(1)).durum,'kismi');
});
await test('HK05','Aynı kısmi işlem tekrarında tek kayıt, farklı yükte ret',async()=>{
  await Promise.all([dagit(1,a,5000,id),dagit(1,a,5000,id)]);
  await assert.rejects(dagit(1,a,4000,id),/kullanılmış/);
  assert.equal((await fd.finansOku()).hakedisDagitimlari.length,1);
});
await test('HK01','Bir banka hareketi iki bildirime bölünür',async()=>{
  await dagit(2,a,14000);
  assert.equal((await satir(2)).kalan,1000);
  assert.equal((await satir(1)).gelen,5000);
});
await test('HK04','Hareket ve açık bildirim limitleri sunucuda ayrı denetlenir',async()=>{
  await assert.rejects(dagit(3,a,1001),/bakiyesi/);
  await assert.rejects(dagit(2,b,1001),/açık tutarı/);
  await assert.rejects(dagit(2,b,0.1),/sıfırdan/);
});
await test('HK12','Ondalık ve binlik ayırıcılar kuruşa çevrilir',()=>{
  for(const [s,k] of [['0,01',1],['50.01',5001],['1.999,99',199999]]) assert.equal(paraOku(s),k);
  assert.throws(()=>paraOku('0,005'));
});
await test('HK02','İki hareket tek bildirimi kuruşu kuruşuna kapatır',async()=>{
  await dagit(1,b,paraOku('50,01'));
  assert.equal((await satir(1)).kalan,0);
});
await test('HK06','Eş zamanlı başvurularda bakiye aşılmaz',async()=>{
  const r=await Promise.allSettled([dagit(3,c,7000),dagit(3,c,7000)]);
  assert.equal(r.filter(x=>x.status==='fulfilled').length,1);
  assert.equal((await satir(3)).gelen,7000);
});
await test('HK14','Dağıtılmış hareket sunucuda silinemez',async()=>{
  await assert.rejects(fd.tahsilatSil(a),/dağıtılmış/);
});
await test('HK09','Kesinti tek sayılır ve banka tahsilatını değiştirmez',async()=>{
  await fd.hakedisKesintiEkle(kes);
  await fd.hakedisKesintiEkle(kes);
  await assert.rejects(fd.hakedisKesintiEkle({...kes,islemId:randomUUID()}),/açık tutar/);
  const s=await satir(2);
  assert.deepEqual([s.tutar,s.gelen,s.kalan,s.kesinti],[15000,14000,0,1000]);
});
await test('HK10','Yeni Node süreci aynı kalıcı kaydı okur ve eski alanlar korunur',async()=>{
  assert.equal((await fd.finansOku()).ekEskiAlan,'koru');
  const sonuc=spawnSync(process.execPath,[fileURLToPath(import.meta.url),'oku',VERI],{encoding:'utf8',windowsHide:true,timeout:90000});
  assert.equal(sonuc.status,0,sonuc.stderr);
});
await test('HK07','Ters kayıt özgün işlemi ve tutarı korur',async()=>{
  await fd.hakedisDagitimGeriAl(id,'İade');
  const f=await fd.finansOku();
  assert.equal(f.hakedisDagitimlari.find(x=>x.id===id).tutar,5000);
  assert.equal(f.hakedisDagitimlari.find(x=>x.tersId===id).tutar,5000);
  assert.equal((await satir(1)).gelen,5001);
});
await test('HK08','Tekrar ters kayıt ve tersin tersi engellenir',async()=>{
  const ters=(await fd.finansOku()).hakedisDagitimlari.find(x=>x.tersId===id);
  for(const k of [id,ters.id]) await assert.rejects(fd.hakedisDagitimGeriAl(k,'Tekrar'));
  await assert.rejects(dagit(1,a,5000,id),/kullanılmış/);
  await fd.hakedisKesintiGeriAl(kes.islemId,'Hatalı');
  await assert.rejects(fd.hakedisKesintiGeriAl(kes.islemId,'Tekrar'));
  await assert.rejects(fd.hakedisKesintiEkle(kes));
  assert.equal((await satir(2)).kalan,1000);
});
await bitir('hakedis-kabul');
