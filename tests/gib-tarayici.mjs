/** Brave ile yerel eklenti 0.9.0 kabul testi. Bütün HTTPS istekleri CDP’de yanıtlanır veya engellenir. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { setTimeout as bekle } from 'node:timers/promises';

const brave = process.env.QA_GIB_BRAVE ?? 'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe';
if (!existsSync(brave)) throw new Error('Brave bulunamadı: QA_GIB_BRAVE ile konumu verin.');
const profil = await fs.mkdtemp(path.join(os.tmpdir(), 'allulu-gib-brave-'));
const eklenti = path.resolve(process.env.QA_GIB_EKLENTI ?? 'araclar/gib-eklentisi');
const { version: eklentiSurumu } = JSON.parse(await fs.readFile(path.join(eklenti, 'manifest.json'), 'utf8'));
assert.equal(eklentiSurumu, '0.9.0');

/* ---------- Gerçek GİB ZIP / UBL üretici ve ZIP okuyucu ---------- */
const crcTablo = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
  return n >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = crcTablo[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function testZipOlustur(girdiler, sikistir = true) {
  const parcalar = [];
  const dizin = [];
  let ofset = 0;
  for (const g of girdiler) {
    const ad = Buffer.from(g.ad, 'utf8');
    const ham = Buffer.isBuffer(g.veri) ? g.veri : Buffer.from(g.veri, 'utf8');
    const veri = sikistir ? zlib.deflateRawSync(ham) : ham;
    const yontem = sikistir ? 8 : 0;
    const crc = crc32(ham);
    const baslik = Buffer.alloc(30 + ad.length);
    baslik.writeUInt32LE(0x04034b50, 0);
    baslik.writeUInt16LE(20, 4);
    baslik.writeUInt16LE(0x800, 6);
    baslik.writeUInt16LE(yontem, 8);
    baslik.writeUInt32LE(crc, 14);
    baslik.writeUInt32LE(veri.length, 18);
    baslik.writeUInt32LE(ham.length, 22);
    baslik.writeUInt16LE(ad.length, 26);
    ad.copy(baslik, 30);
    const cd = Buffer.alloc(46 + ad.length);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x800, 8);
    cd.writeUInt16LE(yontem, 10);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(veri.length, 20);
    cd.writeUInt32LE(ham.length, 24);
    cd.writeUInt16LE(ad.length, 28);
    cd.writeUInt32LE(ofset, 42);
    ad.copy(cd, 46);
    parcalar.push(baslik, veri);
    dizin.push(cd);
    ofset += baslik.length + veri.length;
  }
  const cdBuf = Buffer.concat(dizin);
  const son = Buffer.alloc(22);
  son.writeUInt32LE(0x06054b50, 0);
  son.writeUInt16LE(girdiler.length, 8);
  son.writeUInt16LE(girdiler.length, 10);
  son.writeUInt32LE(cdBuf.length, 12);
  son.writeUInt32LE(ofset, 16);
  return Buffer.concat([...parcalar, cdBuf, son]);
}
function zipCoz(buf) {
  let son = buf.length - 22;
  while (son >= 0 && buf.readUInt32LE(son) !== 0x06054b50) son--;
  assert.ok(son >= 0, 'ZIP EOCD bulunamadı');
  const adet = buf.readUInt16LE(son + 10);
  let i = buf.readUInt32LE(son + 16);
  const sonuc = new Map();
  for (let n = 0; n < adet; n++) {
    assert.equal(buf.readUInt32LE(i), 0x02014b50);
    const yontem = buf.readUInt16LE(i + 10);
    const sikisik = buf.readUInt32LE(i + 20);
    const adBoy = buf.readUInt16LE(i + 28);
    const ofset = buf.readUInt32LE(i + 42);
    const ad = buf.subarray(i + 46, i + 46 + adBoy).toString('utf8');
    i += 46 + adBoy + buf.readUInt16LE(i + 30) + buf.readUInt16LE(i + 32);
    const bas = ofset + 30 + buf.readUInt16LE(ofset + 26) + buf.readUInt16LE(ofset + 28);
    const ham = buf.subarray(bas, bas + sikisik);
    sonuc.set(ad, yontem === 8 ? zlib.inflateRawSync(ham) : Buffer.from(ham));
  }
  return sonuc;
}
function ublXml({ no, ettn, ad, soyad, unvan, not, tutar = '12.00', para = 'TRY' }) {
  const musteri = unvan
    ? `<cac:Party><cac:PartyLegalEntity><cbc:RegistrationName>${unvan}</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party>`
    : `<cac:Party><cac:Person><cbc:FirstName>${ad}</cbc:FirstName><cbc:FamilyName>${soyad}</cbc:FamilyName></cac:Person></cac:Party>`;
  return Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>`
    + `<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">`
    + `<cbc:ID>${no}</cbc:ID><cbc:UUID>${ettn}</cbc:UUID><cbc:DocumentCurrencyCode>${para}</cbc:DocumentCurrencyCode>`
    + (not ? `<cbc:Note>${not}</cbc:Note>` : '')
    + `<cac:AccountingCustomerParty>${musteri}</cac:AccountingCustomerParty>`
    + `<cac:LegalMonetaryTotal><cbc:PayableAmount currencyID="${para}">${tutar}</cbc:PayableAmount></cac:LegalMonetaryTotal>`
    + `</Invoice>`, 'utf8');
}
function gibBelgeZip(b) {
  if (b.bozukZip) return Buffer.from([80, 75, 3, 4, 10, 20]);
  const xml = ublXml({ no: b.xmlNo ?? b.belgeNumarasi, ettn: b.ettn, ...(b.ubl ?? { ad: 'Deneme', soyad: 'Kişi', not: 'alluluhome.com siparişi: AL', tutar: '12.00', para: 'TRY' }) });
  const htmlAd = b.uyumsuzHtml ? 'baska-belge.html' : `${b.ettn}.html`;
  const htmlVeri = Buffer.from(b.uyumsuzHtml ? '<html><body>Başka fatura</body></html>' : `<html><body><h1>${b.belgeNumarasi}</h1><p>${b.ettn}</p></body></html>`, 'utf8');
  const zip = testZipOlustur([{ ad: `${b.ettn}.xml`, veri: xml }, { ad: htmlAd, veri: htmlVeri }]);
  if (b.bozukSaglama) {
    const dizin = zip.readUInt32LE(zip.length - 6);
    zip.writeUInt32LE(0, dizin + 16);
  }
  return { zip, xml, htmlVeri };
}

const tarayici = spawn(brave, [
  '--headless=new', '--remote-debugging-port=0', '--window-size=1080,790', '--no-first-run', '--no-default-browser-check',
  '--disable-background-networking', '--proxy-server=127.0.0.1:1', '--user-data-dir=' + profil,
  '--disable-extensions-except=' + eklenti, '--load-extension=' + eklenti, 'about:blank',
], { stdio: 'ignore', windowsHide: true });

async function kosul(fn, hata) {
  const son = Date.now() + 18_000;
  let sonHata;
  do {
    const r = await fn().catch((e) => { sonHata = e; });
    if (r) return r;
    await bekle(75);
  } while (Date.now() < son);
  throw new Error(hata, { cause: sonHata });
}

const portal = 'https://earsivportal.efatura.gov.tr';
const panel = 'https://alluluhome.com/yonetim/finans/faturalar';
const yerelPanel = process.env.QA_GIB_PANEL_URL && new URL(process.env.QA_GIB_PANEL_URL);
if (yerelPanel && (yerelPanel.hostname !== '127.0.0.1' || yerelPanel.protocol !== 'http:')) throw new Error('Panel testi yalnız yerel QA sunucusuna bağlanabilir.');
const islemler = [];
const arsivIstekleri = [];
const indirilenKaynaklar = new Map();
let geciciArsivHatasi = false;
let geciciIndirmeHatasiEttn = '';

const [bugunY, bugunA, bugunG] = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul' }).format(new Date()).split('-');
const bugunTr = `${bugunG}/${bugunA}/${bugunY}`;
const belgeler = [{
  ettn: 'bbbbbbbb-0000-4000-8000-000000000009',
  belgeNumarasi: 'GIB2026000000009',
  onayDurumu: 'Onaylandı',
  aliciUnvanAdSoyad: 'Çağrı Şükrüoğlu',
  belgeTarihi: bugunTr,
  ubl: { ad: 'Çağrı', soyad: 'Şükrüoğlu', not: 'Trendyol siparişi: 998877', tutar: '125.50', para: 'TRY' },
}];
const ayrintilar = new Map();
let oturumDustu = false;
const trToMs = (s) => { const [g, a, y] = String(s || bugunTr).split('/'); return Date.parse(`${y}-${a}-${g}T09:00:00.000Z`); };

const paket = (no) => ({ surum: 1, kaynak: 'alluluhome', anahtar: 'web:' + no, ozet: 'a'.repeat(64), kanal: 'web', siparisNo: no,
  vknTckn: '11111111111', toplam: 1200, fatura: { vknTckn: '11111111111', siparisNumarasi: no, not: 'alluluhome.com siparişi: ' + no,
    aliciAdi: 'Deneme', aliciSoyadi: 'Kişi', malHizmetTable: [{ malHizmet: 'Çelik/Tencere' }], odenecekTutar: 12, hesaplanankdv: 2, matrah: 10 } });
const html = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><main><h1>Yerel GİB test sayfası</h1></main>';
const panelHtml = '<!doctype html><meta charset="utf-8"><main><button type="button" data-gib-aktar="tek" data-gib-adres="' + portal + '/intragiris.html">Tek aktar</button>'
  + '<button type="button" data-gib-toplu="toplu" data-gib-adres="' + portal + '/intragiris.html">Toplu aktar</button><p hidden data-gib-belge-koprusu></p></main>'
  + '<script id="tek" type="application/json">' + JSON.stringify(paket('AL-1')) + '</script>'
  + '<script id="toplu" type="application/json">' + JSON.stringify([paket('AL-2'), paket('AL-3')]) + '</script>';

function yanit(url, istek) {
  if (url.href === panel) {
    if (istek.method === 'POST') {
      if (Object.values(istek.headers).some((v) => String(v).startsWith('multipart/form-data'))) {
        assert.ok(!istek.postData?.includes('izole-sentetik'), 'GİB belirteci panele gitmemeli');
        const no = /name="no"\r?\n\r?\n([A-Z0-9]+)/.exec(istek.postData ?? '')?.[1];
        arsivIstekleri.push(no);
        if (no === 'GIB2026000000002' && !geciciArsivHatasi) {
          geciciArsivHatasi = true;
          return { durum: 503, tur: 'application/json', veri: JSON.stringify({ tamam: false, mesaj: 'Geçici servis hatası.' }) };
        }
        return { tur: 'application/json', veri: JSON.stringify({ tamam: true, mesaj: 'Belge arşivde.' }) };
      }
      assert.equal(new URLSearchParams(istek.postData).get('eylem'), 'gib-baslat');
      return { tur: 'application/json', veri: JSON.stringify({ tamam: true }) };
    }
    return { tur: 'text/html', veri: panelHtml };
  }
  if (url.origin !== portal) return undefined;
  if (url.pathname === '/earsiv-services/download') {
    const ettn = url.searchParams.get('ettn');
    const b = belgeler.find((x) => x.ettn === ettn && x.onayDurumu === 'Onaylandı');
    assert.ok(b, 'yalnız onaylı belge indirilir');
    assert.equal(url.searchParams.get('onayDurumu'), 'Onaylandı');
    islemler.push('INDIR');
    if (geciciIndirmeHatasiEttn && ettn === geciciIndirmeHatasiEttn) {
      geciciIndirmeHatasiEttn = '';
      return { durum: 503, tur: 'text/plain', veri: 'Geçici hata' };
    }
    const uretilen = gibBelgeZip(b);
    if (Buffer.isBuffer(uretilen)) return { tur: 'application/zip', veri: uretilen };
    indirilenKaynaklar.set(b.belgeNumarasi, uretilen);
    return { tur: 'application/zip', veri: uretilen.zip };
  }
  if (url.pathname !== '/earsiv-services/dispatch') return { tur: 'text/html', veri: html };
  if (oturumDustu) return { tur: 'text/html', veri: '<html>Giriş</html>' };
  const f = new URLSearchParams(istek.postData);
  const jp = JSON.parse(f.get('jp'));
  const komut = f.get('cmd');
  islemler.push(komut);
  let data;
  switch (komut) {
    case 'EARSIV_PORTAL_TASLAKLARI_GETIR': {
      const b0 = trToMs(jp.baslangic);
      const b1 = trToMs(jp.bitis);
      data = belgeler.filter((b) => { const t = trToMs(b.belgeTarihi); return t >= b0 && t <= b1; });
      break;
    }
    case 'EARSIV_PORTAL_FATURA_GOSTER': data = null; break;
    case 'EARSIV_PORTAL_FATURA_GETIR': data = ayrintilar.get(jp.ettn); break;
    case 'EARSIV_PORTAL_FATURA_OLUSTUR': {
      const sira = belgeler.length;
      const ettn = 'aaaaaaaa-0000-4000-8000-' + String(sira).padStart(12, '0');
      belgeler.push({
        ettn,
        belgeNumarasi: 'GIB2026000000' + String(sira).padStart(3, '0'),
        onayDurumu: 'Onaylanmadı',
        aliciVknTckn: jp.vknTckn,
        aliciUnvanAdSoyad: 'Deneme Kişi',
        belgeTarihi: bugunTr,
        ubl: { ad: jp.aliciAdi, soyad: jp.aliciSoyadi, not: jp.not, tutar: Number(jp.odenecekTutar).toFixed(2), para: 'TRY' },
      });
      ayrintilar.set(ettn, jp);
      data = 'Taslak başarıyla oluşturuldu.';
      break;
    }
    default: throw new Error('Beklenmeyen portal eylemi: ' + komut);
  }
  return { tur: 'application/json', veri: JSON.stringify({ data }) };
}

const soketler = [];
try {
  const port = await kosul(async () => (await fs.readFile(path.join(profil, 'DevToolsActivePort'), 'utf8')).split('\n')[0].trim(), 'Brave başlayamadı.');
  const tabAc = async () => {
    const tab = await fetch('http://127.0.0.1:' + port + '/json/new?about:blank', { method: 'PUT' }).then((r) => r.json());
    const ws = new WebSocket(tab.webSocketDebuggerUrl);
    soketler.push(ws);
    await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
    let siradaki = 0;
    const istekler = new Map();
    let istekHatasi;
    let eklentiBaglamId;
    function komut(method, params = {}) {
      return new Promise((resolve, reject) => {
        const id = ++siradaki;
        const zaman = setTimeout(() => { istekler.delete(id); reject(new Error(method + ' zaman aşımı')); }, 15_000);
        istekler.set(id, { resolve, reject, zaman });
        ws.send(JSON.stringify({ id, method, params }));
      });
    }
    ws.addEventListener('message', async (e) => {
      const m = JSON.parse(e.data);
      if (m.id) {
        const p = istekler.get(m.id);
        if (!p) return;
        clearTimeout(p.zaman); istekler.delete(m.id);
        if (m.error) p.reject(new Error(m.error.message)); else p.resolve(m.result);
      } else if (m.method === 'Runtime.executionContextCreated') {
        if (m.params.context?.auxData?.type === 'isolated') eklentiBaglamId = m.params.context.id;
      } else if (m.method === 'Page.javascriptDialogOpening') {
        istekHatasi = new Error(m.params.message);
        await komut('Page.handleJavaScriptDialog', { accept: true });
      } else if (m.method === 'Runtime.exceptionThrown') {
        istekHatasi = new Error(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
      } else if (m.method === 'Fetch.requestPaused') {
        const { requestId, request } = m.params;
        try {
          const url = new URL(request.url);
          if (yerelPanel && url.origin === yerelPanel.origin) { await komut('Fetch.continueRequest', { requestId }); return; }
          const y = yanit(url, request);
          if (!y) await komut('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
          else await komut('Fetch.fulfillRequest', { requestId, responseCode: y.durum ?? 200,
            responseHeaders: [{ name: 'Content-Type', value: y.tur + '; charset=utf-8' }], body: Buffer.from(y.veri).toString('base64') });
        } catch (e) { istekHatasi = e; await komut('Fetch.failRequest', { requestId, errorReason: 'Aborted' }).catch(() => {}); }
      }
    });
    await komut('Page.enable');
    await komut('Runtime.enable');
    await komut('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
    const oku = async (expression, awaitPromise = false, izole = false) => {
      if (istekHatasi) throw istekHatasi;
      const params = { expression, returnByValue: true, awaitPromise, ...(izole && eklentiBaglamId ? { contextId: eklentiBaglamId } : {}) };
      const r = await komut('Runtime.evaluate', params);
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
      return r.result.value;
    };
    const tikla = (metin) => oku('([...document.querySelectorAll("button")].find(b => b.textContent.includes(' + JSON.stringify(metin) + ') && !b.disabled)?.click(), true)');
    return { komut, oku, tikla };
  };

  const g = await tabAc();
  await g.komut('Page.navigate', { url: portal + '/intragiris.html?token=izole-sentetik' });
  await kosul(() => g.oku('!!document.querySelector("#allulu-gib-kutu")'), 'Eklenti GİB sayfasına yüklenemedi.');
  const p = await tabAc();
  await p.komut('Page.navigate', { url: panel });
  await kosul(() => p.oku('document.documentElement.dataset.alluluGibEklenti === ' + JSON.stringify(eklentiSurumu)), 'Panel köprüsü yüklenmedi.');
  await p.oku('window.sonuclar = {}; document.addEventListener("allulu-gib-sonuclar",e=>window.sonuclar=JSON.parse(e.detail)); true');

  // 1) Tek ve toplu taslak aktarımı
  await p.tikla('Tek aktar');
  const durum = (aranan) => g.oku('document.querySelector("#allulu-gib-kutu")?.textContent.includes(' + JSON.stringify(aranan) + ')');
  await kosul(async () => { await p.oku('true'); return durum('Sipariş AL-1'); }, 'Tek taslak GİB kutusuna ulaşmadı.');
  await g.tikla('Portalda taslak oluştur');
  await kosul(() => p.oku('window.sonuclar["web:AL-1"]?.durum === "taslak"'), 'Tek taslak sonucu panele dönmedi.');
  console.log('PASS Brave 0.9.0: tek taslak panelden portala ve sonuç panele ulaştı');

  await p.tikla('Toplu aktar');
  await kosul(() => durum('Hepsini sırayla oluştur (2)'), 'Toplu iş kutuya ulaşmadı.');
  await g.tikla('Hepsini sırayla oluştur');
  await kosul(() => p.oku('Object.keys(window.sonuclar).length === 3'), 'Toplu taslak sonucu panele dönmedi.');
  console.log('PASS Brave 0.9.0: iki taslak sırayla oluşturuldu ve sonuçlar ayrı kaydedildi');

  // İndirilen blob'ları eklentinin izole bağlamında baytlarıyla yakala
  await g.oku(`
    globalThis.__indirilenBloblar = [];
    const asilCreate = URL.createObjectURL.bind(URL);
    globalThis.__asilCreateObjectURL = asilCreate;
    const blobHaritasi = new Map();
    URL.createObjectURL = (b) => { const u = asilCreate(b); blobHaritasi.set(u, b); return u; };
    document.addEventListener('click', async (e) => {
      if (e.target instanceof HTMLAnchorElement && e.target.download) {
        const b = blobHaritasi.get(e.target.href);
        const buf = b ? new Uint8Array(await b.arrayBuffer()) : new Uint8Array();
        let bin = '';
        for (let i = 0; i < buf.length; i += 8192) bin += String.fromCharCode(...buf.subarray(i, i + 8192));
        globalThis.__indirilenBloblar.push({ ad: e.target.download, base64: btoa(bin) });
      }
    }, true);
    true;
  `, false, true);

  // 2) Eski belge (olusturulanlar kaydı olmadan) listeleme, Türkçe isimle adlandırma ve bayt bütünlüğü
  const onceki = islemler.length;
  await g.tikla('Listele');
  await kosul(() => durum('1 onaylı, 3 imza bekliyor'), 'Asistan onaylı ve imza bekleyen belgeleri ayırmadı.');
  assert.deepEqual(islemler.slice(onceki), ['EARSIV_PORTAL_TASLAKLARI_GETIR']);
  assert.ok(await durum('GIB2026000000009'));
  await g.tikla('İndir ve arşivle');
  await kosul(() => g.oku('globalThis.__indirilenBloblar.length === 1', false, true), 'Eski onaylı belge indirilmedi.');
  const tekIndirilen = await g.oku('globalThis.__indirilenBloblar[0]', false, true);
  assert.equal(tekIndirilen.ad, 'Çağrı_Şükrüoğlu_Trendyol_125,50_TL.zip');
  const tekZip = zipCoz(Buffer.from(tekIndirilen.base64, 'base64'));
  const kaynak9 = indirilenKaynaklar.get('GIB2026000000009');
  assert.deepEqual([...tekZip.keys()].sort(), ['Çağrı_Şükrüoğlu_Trendyol_125,50_TL.html', 'Çağrı_Şükrüoğlu_Trendyol_125,50_TL.xml']);
  assert.ok(tekZip.get('Çağrı_Şükrüoğlu_Trendyol_125,50_TL.xml').equals(kaynak9.xml), 'XML baytları birebir korunmalı');
  assert.ok(tekZip.get('Çağrı_Şükrüoğlu_Trendyol_125,50_TL.html').equals(kaynak9.htmlVeri), 'HTML baytları birebir korunmalı');
  await kosul(() => p.oku('document.querySelector("[data-gib-belge-koprusu]").textContent.includes("Belge arşivde")'), 'Belge Faturalar köprüsüne ulaşmadı.');
  console.log('PASS Brave 0.9.0: eski belge XML içeriğinden Türkçe ad/kanal/TL ile adlandırıldı, XML+HTML bayt bütünlüğü korundu');

  // 3) İmza sonrası otomatik indirme + geçici 503 arşiv tekrar denemesi + mükerrer indirmeme
  await g.komut('Page.bringToFront');
  await g.oku('globalThis.__indirilenBloblar = []; true', false, true);
  belgeler[1].onayDurumu = 'Onaylandı';
  belgeler[2].onayDurumu = 'Onaylandı';
  const indirOnce = islemler.filter((k) => k === 'INDIR').length;
  const arsivOnce = arsivIstekleri.length;
  await g.oku('window.dispatchEvent(new Event("focus")); true');
  await kosul(() => g.oku('globalThis.__indirilenBloblar.length === 2', false, true), 'İmzalanan iki belge kendiliğinden indirilmedi.');
  const otoAdlar = (await g.oku('globalThis.__indirilenBloblar.map(x => x.ad)', false, true)).sort();
  assert.deepEqual(otoAdlar, ['Deneme_Kişi_Web_12,00_TL.zip', 'Deneme_Kişi_Web_12,00_TL.zip']);
  await kosul(async () => arsivIstekleri.length === arsivOnce + 3, 'Geçici 503 alan ikinci belge yeniden denenmedi.');
  assert.deepEqual(arsivIstekleri.slice(arsivOnce), ['GIB2026000000002', 'GIB2026000000002', 'GIB2026000000001']);
  await kosul(() => p.oku('document.querySelector("[data-gib-belge-koprusu]").textContent.includes("GIB2026000000001 · Belge arşivde")'),
    'Geçici hatadan sonra kuyruktaki belgeler arşive alınmadı.');
  assert.equal(islemler.filter((k) => k === 'INDIR').length, indirOnce + 2);
  console.log('PASS Brave 0.9.0: imzalanan iki taslak otomatik indirildi ve 503 sonrası arşiv kuyruğu tamamlandı');

  // 4) 7 günden uzun tarih aralığı (20 gün), iki sınır günü + dışarıda kalan günler, 60 onaylı belge (50 satır kısıtı yok),
  //    kurumsal ad, eksik kanal, yabancı para birimi, aynı dosya adı çakışması, bozuk/uyumsuz belge ve yeniden deneme!
  const ozelBelgeler = [
    // Aralık dışı (19 Ekim ve 10 Kasım) -> dahil edilmemeli
    { ettn: 'cccccccc-0000-4000-8000-000000000901', belgeNumarasi: 'GIB2026000000901', onayDurumu: 'Onaylandı', belgeTarihi: '19/10/2026',
      ubl: { ad: 'Dış', soyad: 'Önce', not: 'Trendyol siparişi: 1', tutar: '50.00', para: 'TRY' } },
    { ettn: 'cccccccc-0000-4000-8000-000000000902', belgeNumarasi: 'GIB2026000000902', onayDurumu: 'Onaylandı', belgeTarihi: '10/11/2026',
      ubl: { ad: 'Dış', soyad: 'Sonra', not: 'Trendyol siparişi: 2', tutar: '50.00', para: 'TRY' } },
    // Alt sınır (20 Ekim): Kurumsal unvan + Hepsiburada
    { ettn: 'cccccccc-0000-4000-8000-000000000101', belgeNumarasi: 'GIB2026000000101', onayDurumu: 'Onaylandı', belgeTarihi: '20/10/2026',
      ubl: { unvan: 'Örnek Züccaciye San. ve Tic. A.Ş.', not: 'Hepsiburada siparişi: HB-1', tutar: '2450.90', para: 'TRY' } },
    // Üst sınır (09 Kasım): Eksik kanal (elle kesilmiş fatura -> kanal tahmin edilmez)
    { ettn: 'cccccccc-0000-4000-8000-000000000102', belgeNumarasi: 'GIB2026000000102', onayDurumu: 'Onaylandı', belgeTarihi: '09/11/2026',
      ubl: { ad: 'Selin', soyad: 'Öztürk', not: 'Mağaza satışı', tutar: '300.00', para: 'TRY' } },
    // Yabancı para birimi (EUR -> TL tutarı belirsiz etiketlenir)
    { ettn: 'cccccccc-0000-4000-8000-000000000103', belgeNumarasi: 'GIB2026000000103', onayDurumu: 'Onaylandı', belgeTarihi: '28/10/2026',
      ubl: { ad: 'Hans', soyad: 'Müller', not: 'alluluhome.com siparişi: AL-EUR', tutar: '85.00', para: 'EUR' } },
    // Aynı ad + aynı kanal + aynı tutar (2 adet -> ikincisine fatura no eklenir)
    { ettn: 'cccccccc-0000-4000-8000-000000000104', belgeNumarasi: 'GIB2026000000104', onayDurumu: 'Onaylandı', belgeTarihi: '29/10/2026',
      ubl: { ad: 'Ayşe', soyad: 'Yılmaz', not: 'Trendyol siparişi: TY-A1', tutar: '199.90', para: 'TRY' } },
    { ettn: 'cccccccc-0000-4000-8000-000000000105', belgeNumarasi: 'GIB2026000000105', onayDurumu: 'Onaylandı', belgeTarihi: '29/10/2026',
      ubl: { ad: 'Ayşe', soyad: 'Yılmaz', not: 'Trendyol siparişi: TY-A2', tutar: '199.90', para: 'TRY' } },
    // Uyumsuz HTML içeren ZIP -> ham GİB ZIP olarak korunmalı (GIB2026000000106.zip)
    { ettn: 'cccccccc-0000-4000-8000-000000000106', belgeNumarasi: 'GIB2026000000106', onayDurumu: 'Onaylandı', belgeTarihi: '30/10/2026',
      uyumsuzHtml: true, ubl: { ad: 'Yanlış', soyad: 'Ek', not: 'Trendyol siparişi: TY-X', tutar: '90.00', para: 'TRY' } },
    // Bozuk ZIP -> ham GİB ZIP olarak korunmalı (GIB2026000000107.zip)
    { ettn: 'cccccccc-0000-4000-8000-000000000107', belgeNumarasi: 'GIB2026000000107', onayDurumu: 'Onaylandı', belgeTarihi: '30/10/2026', bozukZip: true },
  ];
  for (let i = 0; i < 53; i++) {
    const no = 200 + i;
    ozelBelgeler.push({
      ettn: `cccccccc-0000-4000-8000-${String(no).padStart(12, '0')}`,
      belgeNumarasi: `GIB2026000000${no}`,
      onayDurumu: 'Onaylandı',
      bozukSaglama: no === 200,
      aliciUnvanAdSoyad: `Müşteri ${no}`,
      belgeTarihi: i % 2 === 0 ? '25/10/2026' : '04/11/2026',
      ubl: { ad: 'Müşteri', soyad: String(no), not: `Trendyol siparişi: TY-${no}`, tutar: `${100 + i}.00`, para: 'TRY' },
    });
  }
  belgeler.push(...ozelBelgeler);

  await g.oku('globalThis.__indirilenBloblar = []; true', false, true);
  await g.oku(`
    const [bas, son] = document.querySelectorAll('#allulu-gib-kutu input[type="date"]');
    bas.value = '2026-10-20'; bas.dispatchEvent(new Event('input'));
    son.value = '2026-11-09'; son.dispatchEvent(new Event('input'));
    true;
  `);
  await g.tikla('Listele');
  await kosul(() => durum('60 onaylı, 0 imza bekliyor'), '21 günlük aralıkta 60 onaylı belge bulunmadı.');
  const satirSayisi = await g.oku('document.querySelectorAll("#allulu-gib-kutu .gib-list li").length');
  assert.equal(satirSayisi, 60, '50 satır kısıtı kalkmış olmalı, 60 satırın tamamı DOM’da listelenmeli');
  console.log('PASS Brave 0.9.0: 7 günden uzun aralıkta iki sınır günü dahil 60 belge eksiksiz listelendi (aralık dışı günler hariç)');

  // İlk toplu indirmede 1 belge geçici 503 versin -> Indirilemeyenler.txt + Alınamayanları yeniden dene (1)
  geciciIndirmeHatasiEttn = 'cccccccc-0000-4000-8000-000000000252';
  await g.tikla('Aralığı ZIP indir');
  await kosul(() => durum('59/60 belge ZIP’e alındı'), 'Toplu ZIP özeti 59/60 göstermedi.');
  assert.ok(await durum('Alınamayanları yeniden dene (1)'), 'Yeniden deneme düğmesi görünmedi.');
  await kosul(() => g.oku('globalThis.__indirilenBloblar.length === 1', false, true), 'Toplu ZIP blob yakalanmadı.');
  const aralikIndirilen = await g.oku('globalThis.__indirilenBloblar[0]', false, true);
  assert.equal(aralikIndirilen.ad, 'Faturalar_2026-10-20_2026-11-09.zip');
  const topluZip = zipCoz(Buffer.from(aralikIndirilen.base64, 'base64'));
  assert.ok(topluZip.has('Örnek_Züccaciye_San._ve_Tic._A.Ş_Hepsiburada_2450,90_TL.xml'), 'kurumsal unvan');
  assert.ok(topluZip.has('Selin_Öztürk_Kanal_belirsiz_300,00_TL_GIB2026000000102.xml'), 'eksik kanal tahmin edilmez');
  assert.ok(topluZip.has('Hans_Müller_Web_Tutar_belirsiz_GIB2026000000103.xml'), 'yabancı para birimi');
  assert.ok(topluZip.has('Ayşe_Yılmaz_Trendyol_199,90_TL.xml'), 'aynı adlı ilk belge (105)');
  assert.ok(topluZip.has('Ayşe_Yılmaz_Trendyol_199,90_TL_GIB2026000000104.xml'), 'aynı adlı ikinci belge çakışmaz (104)');
  assert.ok(topluZip.has('GIB2026000000106.zip'), 'uyumsuz HTML içeren ZIP ham korundu');
  assert.ok(topluZip.has('GIB2026000000107.zip'), 'bozuk ZIP ham korundu');
  assert.ok(topluZip.has('GIB2026000000200.zip'), 'ZIP sağlaması tutmayan içerik yeniden adlandırılmadı');
  assert.equal(topluZip.get('Indirilemeyenler.txt').toString('utf8').trim(), 'GIB2026000000252');
  assert.ok(!topluZip.has('Dış_Önce_Trendyol_50,00_TL.xml') && !topluZip.has('Dış_Sonra_Trendyol_50,00_TL.xml'), 'aralık dışı günler ZIP’e girmez');

  // Yeniden dene -> yalnız eksik kalan 1 belge indirilir
  await g.tikla('Alınamayanları yeniden dene (1)');
  await kosul(() => g.oku('globalThis.__indirilenBloblar.length === 2', false, true), 'Yeniden deneme ZIP’i indirilmedi.');
  const tekrarIndirilen = await g.oku('globalThis.__indirilenBloblar[1]', false, true);
  assert.equal(tekrarIndirilen.ad, 'Faturalar_2026-10-20_2026-11-09_Tekrar.zip');
  const tekrarZip = zipCoz(Buffer.from(tekrarIndirilen.base64, 'base64'));
  assert.ok(tekrarZip.has('Müşteri_252_Trendyol_152,00_TL.xml'));
  const doviz = ozelBelgeler.find((b) => b.belgeNumarasi === 'GIB2026000000103');
  const dovizZip64 = gibBelgeZip(doviz).zip.toString('base64');
  const dovizAdi = await g.oku(`(async () => {
    const veri = Uint8Array.from(atob(${JSON.stringify(dovizZip64)}), c => c.charCodeAt(0));
    const belge = { no: "${doviz.belgeNumarasi}", ettn: "${doviz.ettn}" };
    const sonuc = await AlluluGibDosya.belgeninDosyalari({ veri, uzanti: "zip" }, belge, { kanal: "web", toplam: 8500 }, true);
    return sonuc.ad;
  })()`, true, true);
  assert.equal(dovizAdi, 'Hans_Müller_Web_Tutar_belirsiz_GIB2026000000103', 'önbellekteki TL tutarı yabancı para birimini ezmemeli');
  console.log('PASS Brave 0.9.0: toplu ZIP adlandırma matrisi (kurumsal, eksik kanal, döviz, çakışma, bozuk/uyumsuz ZIP) ve yeniden deneme doğrulandı');

  // 5) Masaüstü (1080×790) ve telefon (390×844) görünüm/taşma kontrolü
  for (const [ad, genislik, yukseklik, mobil] of [['masaustu', 1080, 790, false], ['mobil', 390, 844, true]]) {
    await g.komut('Page.bringToFront');
    await g.komut('Emulation.setDeviceMetricsOverride', { width: genislik, height: yukseklik, deviceScaleFactor: 1, mobile: mobil });
    await bekle(120);
    const olcu = await g.oku(`(() => {
      const k = document.querySelector('#allulu-gib-kutu');
      const r = k.getBoundingClientRect();
      return { tasma: k.scrollWidth > k.clientWidth + 1, sol: r.left, sag: r.right, genislik: window.innerWidth };
    })()`);
    assert.equal(olcu.tasma, false, `${ad} görünümde yatay taşma olmamalı`);
    assert.ok(olcu.sol >= 0 && olcu.sag <= olcu.genislik + 1, `${ad} görünümde kutu ekrandan taşmamalı`);
    if (process.env.QA_GIB_EKRAN && !mobil) {
      const ekran = await g.komut('Page.captureScreenshot', { format: 'png' });
      await fs.writeFile(process.env.QA_GIB_EKRAN, Buffer.from(ekran.data, 'base64'));
    }
    if (process.env.QA_GIB_EKRAN_MOBIL && mobil) {
      const ekran = await g.komut('Page.captureScreenshot', { format: 'png' });
      await fs.writeFile(process.env.QA_GIB_EKRAN_MOBIL, Buffer.from(ekran.data, 'base64'));
    }
  }
  console.log('PASS Brave 0.9.0: masaüstü (1080×790) ve mobil (390×844) arayüz taşma kontrolü geçti');

  // 6) Engellenen indirme durumu (izole bağlamda URL.createObjectURL engellenir)
  await g.oku('globalThis.__oncekiUrl = URL.createObjectURL; URL.createObjectURL = () => { throw new Error("blocked"); }; true', false, true);
  await g.tikla('Aralığı ZIP indir');
  await kosul(() => durum('Tarayıcı dosya indirmeyi engelledi'), 'Engellenen indirme hatası gösterilmedi.');
  await g.oku('URL.createObjectURL = globalThis.__oncekiUrl; true', false, true);
  console.log('PASS Brave 0.9.0: engellenen indirmede anlaşılır uyarı gösterildi');

  // 7) GİB oturumu düştüğünde açık hata
  oturumDustu = true;
  await g.tikla('Listele');
  await kosul(() => durum('GİB yanıtı okunamadı; portal oturumu kapanmış olabilir'), 'Kapanan portal oturumu bildirilmedi.');
  console.log('PASS Brave 0.9.0: GİB oturumu düştüğünde açık hata gösterildi');

  if (yerelPanel && process.env.QA_GIB_PANEL_GIRIS && process.env.QA_GIB_PANEL_EKRAN) {
    const parola = (await fs.readFile(process.env.QA_GIB_PANEL_GIRIS, 'utf8')).trim();
    const r = await fetch(new URL('/yonetim/giris', yerelPanel), { method: 'POST', redirect: 'manual',
      headers: { origin: yerelPanel.origin }, body: new URLSearchParams({ parola }) });
    assert.equal(r.status, 303);
    for (const v of r.headers.getSetCookie()) {
      const c = v.split(';')[0];
      const ayir = c.indexOf('=');
      await p.komut('Network.setCookie', { url: yerelPanel.origin, name: c.slice(0, ayir), value: c.slice(ayir + 1) });
    }
    await p.komut('Page.bringToFront');
    await p.komut('Emulation.setDeviceMetricsOverride', { width: 1366, height: 900, deviceScaleFactor: 1, mobile: false });
    await p.komut('Page.navigate', { url: new URL('/yonetim/finans/faturalar?durum=kesildi#gib-arsiv', yerelPanel).href });
    await kosul(() => p.oku('!!document.querySelector("#gib-arsiv")'), 'Yerel Faturalar ekranı açılmadı.');
    await p.oku('document.querySelector("#gib-arsiv").closest(".ft-ust-araclar").scrollIntoView({block:"center"}); true');
    const ekran = await p.komut('Page.captureScreenshot', { format: 'png' });
    await fs.writeFile(process.env.QA_GIB_PANEL_EKRAN, Buffer.from(ekran.data, 'base64'));
    console.log('PASS Brave 0.9.0: yerel yetkili Faturalar ekranında arşiv formu görüntülendi');
  }
} finally {
  for (const s of soketler) s.close();
  tarayici.kill();
  if (path.dirname(profil) === path.resolve(os.tmpdir()) && path.basename(profil).startsWith('allulu-gib-brave-')) {
    await fs.rm(profil, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }).catch(() => undefined);
  }
}
