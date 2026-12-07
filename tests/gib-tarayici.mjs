/** Brave ile yerel eklenti kabul testi. Bütün HTTPS istekleri CDP’de yanıtlanır veya engellenir. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as bekle } from 'node:timers/promises';

const brave = process.env.QA_GIB_BRAVE ?? 'C:/Program Files/BraveSoftware/Brave-Browser/Application/brave.exe';
if (!existsSync(brave)) throw new Error('Brave bulunamadı: QA_GIB_BRAVE ile konumu verin.');
const profil = await fs.mkdtemp(path.join(os.tmpdir(), 'allulu-gib-brave-'));
const eklenti = path.resolve('araclar/gib-eklentisi');
const tarayici = spawn(brave, [
  '--headless=new', '--remote-debugging-port=0', '--window-size=1080,790', '--no-first-run', '--no-default-browser-check',
  '--disable-background-networking', '--proxy-server=127.0.0.1:1', '--user-data-dir=' + profil,
  '--disable-extensions-except=' + eklenti, '--load-extension=' + eklenti, 'about:blank',
], { stdio: 'ignore', windowsHide: true });

async function kosul(fn, hata) {
  const son = Date.now() + 15_000;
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
const belgeler = [{ ettn: 'bbbbbbbb-0000-4000-8000-000000000009', belgeNumarasi: 'GIB2026000000009', onayDurumu: 'Onaylandı' }];
const ayrintilar = new Map();
let oturumDustu = false;
const paket = (no) => ({ surum: 1, kaynak: 'alluluhome', anahtar: 'web:' + no, ozet: 'a'.repeat(64), kanal: 'web', siparisNo: no,
  vknTckn: '11111111111', toplam: 1200, fatura: { vknTckn: '11111111111', siparisNumarasi: no, not: 'Web siparişi: ' + no,
    aliciAdi: 'Deneme', aliciSoyadi: 'Kişi', malHizmetTable: [{}], odenecekTutar: 12, hesaplanankdv: 2, matrah: 10 } });
const html = '<!doctype html><meta charset="utf-8"><main><h1>Yerel GİB test sayfası</h1></main>';
const panelHtml = '<!doctype html><meta charset="utf-8"><main><button type="button" data-gib-aktar="tek" data-gib-adres="' + portal + '/intragiris.html">Tek aktar</button>'
  + '<button type="button" data-gib-toplu="toplu" data-gib-adres="' + portal + '/intragiris.html">Toplu aktar</button><p hidden data-gib-belge-koprusu></p></main>'
  + '<script id="tek" type="application/json">' + JSON.stringify(paket('AL-1')) + '</script>'
  + '<script id="toplu" type="application/json">' + JSON.stringify([paket('AL-2'), paket('AL-3')]) + '</script>';

function yanit(url, istek) {
  if (url.href === panel) {
    if (istek.method === 'POST') {
      if (Object.values(istek.headers).some((v) => String(v).startsWith('multipart/form-data'))) {
        assert.ok(!istek.postData?.includes('izole-sentetik'), 'GİB belirteci panele gitmemeli');
        arsivIstekleri.push(/name="no"\r?\n\r?\n([A-Z0-9]+)/.exec(istek.postData ?? '')?.[1]);
        return { tur: 'application/json', veri: JSON.stringify({ tamam: true, mesaj: 'Belge arşivde.' }) };
      }
      assert.equal(new URLSearchParams(istek.postData).get('eylem'), 'gib-baslat');
      return { tur: 'application/json', veri: JSON.stringify({ tamam: true }) };
    }
    return { tur: 'text/html', veri: panelHtml };
  }
  if (url.origin !== portal) return undefined;
  if (url.pathname === '/earsiv-services/download') {
    assert.ok(belgeler.some((b) => b.ettn === url.searchParams.get('ettn') && b.onayDurumu === 'Onaylandı'), 'yalnız onaylı belge indirilir');
    assert.equal(url.searchParams.get('onayDurumu'), 'Onaylandı');
    islemler.push('INDIR');
    return { tur: 'application/zip', veri: Buffer.from([80, 75, 3, 4, 10, 20]) };
  }
  if (url.pathname !== '/earsiv-services/dispatch') return { tur: 'text/html', veri: html };
  if (oturumDustu) return { tur: 'text/html', veri: '<html>Giriş</html>' };
  const f = new URLSearchParams(istek.postData);
  const jp = JSON.parse(f.get('jp'));
  const komut = f.get('cmd');
  islemler.push(komut);
  let data;
  switch (komut) {
    case 'EARSIV_PORTAL_TASLAKLARI_GETIR': data = belgeler; break;
    case 'EARSIV_PORTAL_FATURA_GOSTER': data = null; break;
    case 'EARSIV_PORTAL_FATURA_GETIR': data = ayrintilar.get(jp.ettn); break;
    case 'EARSIV_PORTAL_FATURA_OLUSTUR': {
      const ettn = 'aaaaaaaa-0000-4000-8000-00000000000' + belgeler.length;
      belgeler.push({ ettn, belgeNumarasi: 'GIB202600000000' + belgeler.length, onayDurumu: 'Onaylanmadı',
        aliciVknTckn: jp.vknTckn, aliciUnvanAdSoyad: 'Deneme Kişi' });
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
          else await komut('Fetch.fulfillRequest', { requestId, responseCode: 200,
            responseHeaders: [{ name: 'Content-Type', value: y.tur + '; charset=utf-8' }], body: Buffer.from(y.veri).toString('base64') });
        } catch (e) { istekHatasi = e; await komut('Fetch.failRequest', { requestId, errorReason: 'Aborted' }).catch(() => {}); }
      }
    });
    await komut('Page.enable');
    await komut('Runtime.enable');
    await komut('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
    const oku = async (expression) => {
      if (istekHatasi) throw istekHatasi;
      const r = await komut('Runtime.evaluate', { expression, returnByValue: true });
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
  await kosul(() => p.oku('document.documentElement.dataset.alluluGibEklenti === "0.8.0"'), 'Panel köprüsü yüklenmedi.');
  await p.oku('window.sonuclar = {}; document.addEventListener("allulu-gib-sonuclar",e=>window.sonuclar=JSON.parse(e.detail)); true');
  await p.tikla('Tek aktar');
  const durum = (aranan) => g.oku('document.querySelector("#allulu-gib-kutu")?.textContent.includes(' + JSON.stringify(aranan) + ')');
  await kosul(async () => { await p.oku('true'); return durum('Sipariş AL-1'); }, 'Tek taslak GİB kutusuna ulaşmadı.');
  await g.tikla('Portalda taslak oluştur');
  await kosul(() => p.oku('window.sonuclar["web:AL-1"]?.durum === "taslak"'), 'Tek taslak sonucu panele dönmedi.');
  console.log('PASS Brave: tek taslak panelden portala ve sonuç panele ulaştı');
  await p.tikla('Toplu aktar');
  await kosul(() => durum('Hepsini sırayla oluştur (2)'), 'Toplu iş kutuya ulaşmadı.');
  await g.tikla('Hepsini sırayla oluştur');
  await kosul(() => p.oku('Object.keys(window.sonuclar).length === 3'), 'Toplu taslak sonucu panele dönmedi.');
  console.log('PASS Brave: iki taslak sırayla oluşturuldu ve sonuçlar ayrı kaydedildi');
  const onceki = islemler.length;
  await g.tikla('İmzalananları kontrol et');
  await kosul(() => durum('1 onaylı, 3 imza bekliyor'), 'Asistan onaylı ve imza bekleyen belgeleri ayırmadı.');
  assert.deepEqual(islemler.slice(onceki), ['EARSIV_PORTAL_TASLAKLARI_GETIR']);
  assert.ok(await durum('GIB2026000000009'));
  console.log('PASS Brave: onaylı belge kontrolünde yalnız liste isteği atıldı');
  if (process.env.QA_GIB_EKRAN) {
    await g.komut('Page.bringToFront');
    await g.komut('Emulation.setDeviceMetricsOverride', { width: 1080, height: 790, deviceScaleFactor: 1, mobile: false });
    const ekran = await g.komut('Page.captureScreenshot', { format: 'png' });
    await fs.writeFile(process.env.QA_GIB_EKRAN, Buffer.from(ekran.data, 'base64'));
  }
  await g.oku('window.dosyaAdi = null; document.addEventListener("click", e => { if (e.target instanceof HTMLAnchorElement && e.target.download) window.dosyaAdi = e.target.download; }); document.querySelector("#allulu-gib-kutu details").open = true; true');
  await g.tikla('İndir ve arşivle');
  await kosul(() => g.oku('window.dosyaAdi === "GIB2026000000009.zip"'), 'Onaylı belgeye tarayıcı indirmesi başlatılmadı.');
  await kosul(() => p.oku('document.querySelector("[data-gib-belge-koprusu]").textContent.includes("Belge arşivde")'), 'Belge Faturalar köprüsüne ulaşmadı.');
  assert.equal(islemler.filter((k) => k === 'INDIR').length, 1);
  console.log('PASS Brave: onaylı belge tek tıkla indirildi ve Faturalar köprüsüne aktarıldı');
  // 0.8.0: panelden oluşturulan iki taslak portalda imzalanınca eklenti kendiliğinden indirir, adlandırır ve ikisini sırayla arşive aktarır
  await g.oku('window.adlar = []; document.addEventListener("click", e => { if (e.target instanceof HTMLAnchorElement && e.target.download) window.adlar.push(e.target.download); }, true); true');
  belgeler[1].onayDurumu = 'Onaylandı';
  belgeler[2].onayDurumu = 'Onaylandı';
  const indirOnce = islemler.filter((k) => k === 'INDIR').length;
  const arsivOnce = arsivIstekleri.length;
  await g.oku('window.dispatchEvent(new Event("focus")), true');
  await kosul(() => g.oku('window.adlar.length === 2'), 'İmzalanan iki belge kendiliğinden indirilmedi.');
  const adlar = await g.oku('window.adlar');
  assert.deepEqual(adlar.sort(), ['Deneme_Kişi_Web_12TL_AL-1_GIB2026000000001.zip', 'Deneme_Kişi_Web_12TL_AL-2_GIB2026000000002.zip']);
  await kosul(async () => arsivIstekleri.length === arsivOnce + 2, 'İki belge sırayla Faturalar köprüsüne aktarılmadı.');
  assert.deepEqual(arsivIstekleri.slice(arsivOnce), ['GIB2026000000001', 'GIB2026000000002']);
  assert.equal(islemler.filter((k) => k === 'INDIR').length, indirOnce + 2);
  console.log('PASS Brave: imzalanan iki fatura kendiliğinden indirildi, alıcı/kanal/tutar adıyla kaydedildi ve sırayla arşive aktarıldı');
  await bekle(10_500);
  await g.oku('window.dispatchEvent(new Event("focus")), true');
  await bekle(1500);
  assert.equal(islemler.filter((k) => k === 'INDIR').length, indirOnce + 2, 'indirilen belge yeniden indirilmemeli');
  assert.equal(await g.oku('window.adlar.length'), 2);
  console.log('PASS Brave: indirilen belge tekrar indirilmedi (imza bekleyen taslak için yalnız liste okundu)');
  oturumDustu = true;
  await g.tikla('İmzalananları kontrol et');
  await kosul(() => durum('Portal listesi okunamadı'), 'Kapanan portal oturumu bildirilmedi.');
  console.log('PASS Brave: GİB oturumu düştüğünde açık hata gösterildi');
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
    console.log('PASS Brave: yerel yetkili Faturalar ekranında arşiv formu görüntülendi');
  }
} finally {
  for (const s of soketler) s.close();
  tarayici.kill();
  if (path.dirname(profil) === path.resolve(os.tmpdir()) && path.basename(profil).startsWith('allulu-gib-brave-')) {
    await fs.rm(profil, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }).catch(() => undefined);
  }
}
