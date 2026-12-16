/**
 * OPT-03 / P0-2 — Filtre koruma, geri dönüş ve küçük UX kırıkları (06.12.2026).
 * Kaynak sözleşmesi + güvenli dönüş adresi davranışı. Gerçek tarayıcı doğrulaması yalıtılmış sanal panelde yapıldı (rapor).
 * Çalıştırma: node tests/opt/ux-geri-donus.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { test, bitir, yukle, assert, KOK } from '../qa04/_ortam.mjs';

const I = await yukle('/src/lib/istek.ts');
const oku = (d) => fs.readFileSync(path.join(KOK, d), 'utf8');
const URL0 = new URL('https://alluluhome.com/yonetim/siparisler/AL-1');

await test('OPT03-GERI-01', 'Dönüş adresi yalnız /yonetim altında; filtre ve seçili sipariş korunur, dış adres reddedilir', async () => {
  assert.equal(I.yonetimGeriAdresi('/yonetim/siparisler?durum=kargoda&kanal=web&sec=web%3AAL-1', URL0, '/yonetim/siparisler'), '/yonetim/siparisler?durum=kargoda&kanal=web&sec=web%3AAL-1');
  assert.equal(I.yonetimGeriAdresi('https://kotu.example/yonetim', URL0, '/yonetim/siparisler'), '/yonetim/siparisler');
  assert.equal(I.yonetimGeriAdresi('//kotu.example/yonetim/siparisler', URL0, '/yonetim/siparisler'), '/yonetim/siparisler');
  assert.equal(I.yonetimGeriAdresi('/sepet', URL0, '/yonetim/siparisler'), '/yonetim/siparisler');
  assert.equal(I.yonetimGeriAdresi('', URL0, '/yonetim/siparisler'), '/yonetim/siparisler');
});

await test('OPT03-GERI-02', 'Sipariş listesi → tam detay → "Siparişlere dön": detay bağlantısı geri= taşır, detay sayfaları onu kullanır', async () => {
  const panel = oku('src/components/yonetim/SiparisCalismaPaneli.astro');
  assert.match(panel, /const detayGeriHref = `\$\{s\.detayHref\}\?geri=\$\{encodeURIComponent\(geriAdresi\)\}`/);
  assert.ok(!/href=\{s\.detayHref\}/.test(panel), 'tam detay bağlantıları geri= olmadan kalmamalı');
  const web = oku('src/pages/yonetim/siparisler/[no].astro');
  assert.match(web, /href=\{listeAdresi\}><PIkon ad="ok-sol" boyut=\{18\} \/>Siparişlere dön/);
  assert.match(web, /const varsayilanAdres = '\/yonetim\/siparisler\/' \+ no \+ \(listeGeri \?/);
  const py = oku('src/pages/yonetim/siparisler/pazaryeri/[id].astro');
  assert.match(py, /yonetimGeriAdresi\(listeGeri, Astro\.url, siparisler/);
  assert.ok(!py.includes('yonetimGeriAdresi(geriHam, Astro.url, Astro.url.pathname,'), 'detay işlemi sonrası geri= kaybolmamalı');
});

await test('OPT03-GERI-03', 'Fiyatlandırma: arama ve durum süzgeci kayıt/gönderim sonrası korunur; ?durum= ile açılınca seçili gelir', async () => {
  const k = oku('src/pages/yonetim/fiyatlar.astro');
  assert.match(k, /name="donusAra"/);
  assert.match(k, /name="donusDurum"/);
  assert.match(k, /const donus = \(mesaj: string\) => `\$\{yol\}\?\$\{donusSuzgec\}&ok=/);
  assert.ok(!k.includes('?gorunum=${donusGorunum}&ok='), 'eski (süzgeci silen) dönüş kalmamalı');
  assert.match(k, /history\.replaceState/);
  assert.match(k, /data-fkm-ara value=\{q\.get\('q'\) \?\? ''\}/);
});

await test('OPT03-UX-01', 'Ödeme: sözleşme düğmeleri <label> içinde değil (erişilebilir ad ve yanlış tıklama); kutu zorunlu kalır', async () => {
  const k = oku('src/pages/odeme.astro');
  const blok = k.slice(k.indexOf('id="sozlesme"') - 200, k.indexOf('sozlesme-hata'));
  assert.ok(!/<label[^>]*>[^]*?<button[^]*?<\/label>/.test(blok), 'label içinde button olmamalı');
  assert.match(blok, /<input type="checkbox" id="sozlesme" name="sozlesme" required data-sozlesme aria-label="Ön Bilgilendirme Formu'nu ve Mesafeli Satış Sözleşmesi'ni okudum, onaylıyorum\."/);
  assert.match(blok, /<label for="sozlesme"/);
});

await test('OPT03-UX-02', 'Ürün hücresi: görsel bulunamazsa kırık resim yerine kutu simgesi (ek ağ isteği yok)', async () => {
  const k = oku('src/components/yonetim/UrunHucre.astro');
  assert.match(k, /onerror="this\.hidden=true;this\.nextElementSibling\.hidden=false"/);
  assert.match(k, /<span class="uh__yedek" hidden>/);
});

await test('OPT03-UX-03', 'Fiyat kilidi hatasında kullanıcının yazdığı değerler korunur (onay verip yeniden kaydedebilir)', async () => {
  const k = oku('src/pages/yonetim/fiyatlar.astro');
  for (const ad of ['maliyet_', 'desi_', 'web_', 'webOnceki_', 'ty_', 'hb_', 'hbOran_']) assert.match(k, new RegExp(`geriDoldur\\('${ad}' \\+ u\\.id`), ad);
  assert.match(k, /gonderilenForm = f;/);
});

await test('OPT03-P21-01', 'Sipariş listesi yalnız seçili siparişin çalışma panelini basar; komşu panel yoksa önceki/sonraki o satırın adresine gider', async () => {
  const k = oku('src/pages/yonetim/siparisler/index.astro');
  assert.match(k, /gorunen\.map\(\(s, i\) => i === acikIndeks && \(/);
  const panel = oku('src/components/yonetim/SiparisCalismaPaneli.astro');
  assert.ok(k.includes('oncekiAdres={komsuAdresi(ilkSatir + i - 1)}'));
  assert.ok(k.includes('sonrakiAdres={komsuAdresi(ilkSatir + i + 1)}'));
  assert.ok(k.includes('Math.floor(indeks / SAYFA_BOYUTU) + 1'));
  assert.ok(k.includes("filtreAdresi(sekme) + '&sayfa=' + sayfaNo + '&sec=' + encodeURIComponent(kayit.anahtar)"));
  assert.ok(panel.includes('href={oncekiAdres}') && panel.includes('href={sonrakiAdres}'));
});

await test('OPT03-P21-02', 'Fiyatlandırma: HB uyarısı tek bant; kompakt tablo ve satır altı ayrıntılar; kaydet çubuğu yalnız değişiklik varken yapışkan', async () => {
  const k = oku('src/pages/yonetim/fiyatlar.astro');
  assert.equal((k.match(/Hepsiburada fiyatları yalnız panele kaydedilir/g) ?? []).length, 1, 'satır başına tekrar yok');
  assert.match(k, /class="y-veri-not fkm-hb-bant"/);
  assert.match(k, /data-fkm-ac aria-expanded=\{ayrintiyiAc\}/);
  assert.match(k, /data-fiyat-detay[^>]+hidden=\{!ayrintiyiAc\}/);
  assert.match(k, /\.fkm-alt-cubuk\.is-kirli \{ position: sticky; \}/);
  assert.match(k, /position: static;/);
  assert.match(k, /altCubuk\?\.classList\.toggle\('is-kirli'/);
  for (const eski of ['data-kargo-net=', 'data-ty-oran=', 'data-pos-oran=', 'data-hb-stopaj=']) assert.ok(!k.includes(eski), `${eski} (kullanılmayan öznitelik) kaldırılmalı`);
  // Girdiler gizlenince formdan çıkmaz: kompakt görünüm yalnız CSS (display) ile, disabled/removal yok
  assert.ok(!/fkm-acik[^\n]*disabled/.test(k));
});

await test('OPT03-P21-03', 'Ürün sayfası: ikinci form gönderilirken başka sekmedeki kaydedilmemiş değişiklik için açık uyarı', async () => {
  const js = oku('src/scripts/yonetim.ts');
  assert.match(js, /form\.matches\('\[data-editor\]'\)/);
  assert.match(js, /Bu düğme yalnız kendi bölümünü kaydeder; diğer değişiklikler kaybolur/);
  const urun = oku('src/pages/yonetim/urunler/[id].astro');
  assert.match(urun, /<form method="post" id="kargo-paket-form" hidden><\/form>/, 'kargo formu ayrı kalır (alanları form= ile bağlı)');
});

await test('OPT03-P21-04', 'Kilitli alanların nedeni yazılır (Kurallar); telefonda süzgeç ve onay kutuları ≥ 44 px', async () => {
  const k = oku('src/pages/yonetim/fiyatlar/kurallar.astro');
  assert.match(k, /Bu alanlar kilitli: kanal kuralları veritabanında saklanır/);
  assert.match(k, /Kilitli: PayTR mağaza bilgileri bu sunucuda tanımlı değil/);
  const css = oku('src/styles/panel-tasarim.css');
  assert.match(css, /\.y-panel \.y-suzgec__cipler :is\(a, button\) \{ min-height: 44px; \}/);
});

await bitir('opt03-ux-geri-donus');
