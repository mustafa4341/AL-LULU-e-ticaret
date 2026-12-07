/**
 * QA-04 sanal panel sunucusu — ekran testleri için CANLIDAN YALITILMIŞ yerel kopya (04.12.2026).
 *  - Canlı anahtarlar süreçten silinir; Supabase/Trendyol/HB/PayTR/SMTP bağlantısı YOKTUR, DIS_SERVISLER_KAPALI=1.
 *  - Veriler geçici klasörde sentetiktir (gerçek müşteri yok): varsayılan mağaza verisi + 2 web siparişi + fatura taslakları:
 *      AL-QA04-1: onaylı, GİB aktarımı "belirsiz" (portal değerleri uyuşmadı)   AL-QA04-2: onay bekleyen
 *  - Yönetim parolası her açılışta rastgele üretilir ve yalnız geçici klasördeki giris.txt'ye yazılır.
 *    BU BİR TEST KOPYASIDIR: gerçek parolanızı buraya yazmayın.
 * Çalıştırma (önizleme aracı): .claude/launch.json → "qa04-sanal" (port 4329)
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const CANLI = /^(SUPABASE|TRENDYOL|HEPSIBURADA|PAYTR|SMTP|CRON|ZAMANLAYICI|PAZARYERI|YONETIM|OTURUM|MUHASEBECI|VERCEL|DIS_SERVIS|ILK_KURULUM|GTM|GOOGLE|GA4|SIPARIS_BILDIRIM|EPOSTA)/;
for (const k of Object.keys(process.env)) if (CANLI.test(k)) delete process.env[k];
const KOK = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
// ÖNEMLİ (04.12.2026): Astro, kök klasördeki .env dosyasını sunucu tarafında yükler. Ana klasörde canlı anahtarlı .env vardır; süreçten
// silinen (Windows'ta boş değere sabitlenen değişken de alt sürece "yok" geçer) anahtarlar oradan geri gelir ve "sanal" panel CANLI veriyi
// okur. Bu yüzden .env bulunan klasörde hiç başlamaz: yalnız .env'siz bir çalışma kopyasından (ör. .claude/worktrees/…) çalıştırın.
const envDosyasi = fs.readdirSync(KOK).find((x) => x === '.env' || x === '.env.local' || x === '.env.development' || x === '.env.development.local');
if (envDosyasi) {
  console.error(`[qa04-sanal] DURDURULDU: ${path.join(KOK, envDosyasi)} var (canlı anahtarlar). Sanal panel yalnız .env'siz bir çalışma kopyasında açılır.`);
  process.exit(1);
}
const VERI = fs.mkdtempSync(path.join(os.tmpdir(), 'qa04-sanal-'));
process.env.VERI_KLASORU = VERI;
process.env.TZ = 'Europe/Istanbul';
process.env.DIS_SERVISLER_KAPALI = '1';
const PAROLA = crypto.randomBytes(18).toString('base64url');
process.env.YONETIM_PAROLA = PAROLA;
process.env.OTURUM_GIZLI = crypto.randomBytes(48).toString('base64url');
fs.writeFileSync(path.join(VERI, 'giris.txt'), PAROLA);
fs.copyFileSync(path.join(KOK, 'veri/magaza.json'), path.join(VERI, 'magaza.json'));

const web = (no, gun, kalemler, ek = {}) => ({
  no, token: crypto.randomBytes(16).toString('hex'), tarih: `${gun}T09:00:00.000Z`, durum: 'kargoda',
  musteri: { ad: 'Test', soyad: 'Alıcı', tel: '05550000000', eposta: 'alici@ornek.test' },
  teslimat: { il: 'Kocaeli', ilce: 'Gölcük', adres: 'Sentetik Mah. Deneme Sk. No:1' }, fatura: { tip: 'bireysel' },
  kalemler: kalemler.map((k) => ({ tip: 'urun', parcalar: [], indirim: 0, ...k })),
  urunlerToplami: kalemler.reduce((t, k) => t + k.toplam, 0), setIndirimi: 0, sepetIndirimi: 0, kampanyaIndirimi: 0, kargo: 0,
  toplam: kalemler.reduce((t, k) => t + k.toplam, 0), stokDusuldu: true, kargoFirma: 'MNG / DHL',
  paytr: { ref: 'AL' + crypto.randomBytes(16).toString('hex'), test: false, beklemeBitis: 0, sonuc: 'odendi' }, // test:true faturaya girmez (doğru davranış); veri zaten sentetik
  gecmis: [{ tarih: `${gun}T09:05:00.000Z`, durum: 'odendi' }, { tarih: `${gun}T15:00:00.000Z`, durum: 'kargoda' }],
  ...ek,
});
const bugun = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' });
fs.writeFileSync(path.join(VERI, 'siparisler.json'), JSON.stringify([
  web('AL-QA04-1', bugun, [{ id: 'fissler-vitaquick-premium-6l', ad: 'Fissler Vitaquick Premium 6 L', adet: 1, birimFiyat: 12999, toplam: 12999 }]),
  web('AL-QA04-2', bugun, [{ id: 'fissler-buhar-aparati-22', ad: 'Fissler Buhar Aparatı 22 cm', adet: 2, birimFiyat: 1049, toplam: 2098 }]),
  // QA-05: kurumsal alıcı (sentetik firma; VKN 1234567890 test numarasıdır) ve ayrı fatura adresi (il/ilçe adres metninde de yazılı)
  web('AL-QA05-K', bugun, [{ id: 'fissler-buhar-aparati-22', ad: 'Fissler Buhar Aparatı 22 cm', adet: 1, birimFiyat: 1049, toplam: 1049 }],
    { fatura: { tip: 'kurumsal', firma: 'Örnek Ticaret Ltd. Şti.', vd: 'İzmit', vno: '1234567890' } }),
  web('AL-QA05-F', bugun, [{ id: 'fissler-buhar-aparati-22', ad: 'Fissler Buhar Aparatı 22 cm', adet: 1, birimFiyat: 1049, toplam: 1049 }],
    { fatura: { tip: 'bireysel', ad: 'Deneme Faturalı', adres: 'Fatura Mah. Örnek Sk. No:4 İzmit Kocaeli', il: 'Kocaeli', ilce: 'İzmit' } }),
  // Kargo etiketi (07.12.2026): hazırlanan, sentetik takip numaralı ve takip numarasız iki sipariş
  web('AL-QA-ETK1', bugun, [{ id: 'fissler-buhar-aparati-22', ad: 'Fissler Buhar Aparatı 22 cm', adet: 1, birimFiyat: 1049, toplam: 1049 }],
    { durum: 'hazirlaniyor', kargoFirma: 'Yurtiçi Kargo', kargoTakip: '1234567890123', gecmis: [{ tarih: `${bugun}T09:05:00.000Z`, durum: 'odendi' }, { tarih: `${bugun}T10:00:00.000Z`, durum: 'hazirlaniyor' }] }),
  web('AL-QA-ETK2', bugun, [{ id: 'fissler-buhar-aparati-22', ad: 'Fissler Buhar Aparatı 22 cm', adet: 1, birimFiyat: 1049, toplam: 1049 }],
    { durum: 'odendi', kargoFirma: undefined, gecmis: [{ tarih: `${bugun}T09:05:00.000Z`, durum: 'odendi' }] }),
], null, 2));

// Fatura durumu: uygulamanın kendi işlevleriyle (gerçek akış) hazırlanır
const require = createRequire(pathToFileURL(path.join(KOK, 'package.json')).href);
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
const vite = await createServer({ root: KOK, logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom' });
const yukle = (p) => vite.ssrLoadModule(p);
const fd = await yukle('/src/lib/finansDepo.ts');
const fm = await yukle('/src/lib/faturaMerkezi.ts');
const ft = await yukle('/src/lib/faturaTaslak.ts');
const ts = await yukle('/src/lib/tasiyici.ts');
const depo = await yukle('/src/lib/depo.ts');
const finansMod = await yukle('/src/lib/finans.ts');
const ilk = finansMod.FinansSema.parse({
  belgeler: [], giderler: [], trendyol: [], olaylar: [],
  tasiyicilar: [{ ...ts.VARSAYILAN_TASIYICILAR[0], dogrulama: { tarih: new Date().toISOString(), belge: 'QA04-SENTETIK-KARGO-FATURASI' } }],
  hbUrunler: { 'fissler-vitaquick-premium-6l': { kategori: 'elle', kdv: 20 }, 'fissler-buhar-aparati-22': { kategori: 'elle', kdv: 20 } },
});
fs.mkdirSync(path.join(VERI, 'finans'), { recursive: true });
fs.writeFileSync(path.join(VERI, 'finans', 'kayitlar.json'), JSON.stringify({ ...ilk, semaSurumu: finansMod.FINANS_SEMA_SURUMU }));
const siparisler = await depo.siparisleriOku();
const f = await fd.finansOku();
const adaylar = fm.faturaAdaylari(f, siparisler, [], undefined, Date.now());
const a = adaylar.find((x) => x.siparisNo === 'AL-QA04-1');
if (!a) throw new Error('Sentetik aday oluşmadı');
const engeller = a.taslak.kontroller.filter((k) => k.seviye === 'engel');
if (engeller.length) console.log('[qa04-sanal] uyarı: taslakta engel var →', engeller.map((k) => k.kod).join(', '));
else {
  await fd.faturaTaslagiOnayla(a.anahtar, { ozet: a.taslak.ozet, icerik: ft.taslakIcerigi(a), beklenenDuzeltme: '{}', kaydeden: 'yonetici' });
  await fd.faturaTaslagiGibBaslat(a.anahtar, a.taslak.ozet, false, 'yonetici');
  await fd.faturaTaslagiGibSonucu(a.anahtar, { durum: 'belirsiz', ettn: 'aaaaaaaa-0000-4000-8000-000000000001', belgeNo: 'GIB2026000000001', ozet: a.taslak.ozet,
    mesaj: 'Taslak oluştu (GIB2026000000001) ama portaldaki değerler panelle AYNI DEĞİL: toplam 129.99 TL ≠ 12999.00 TL. İMZALAMAYIN; portalda bu taslağı silin ve panelde "taslak yok / sildim" kaydedip yeniden aktarın.', kaydeden: 'yonetici' });
}
await vite.close();

const port = process.env.QA04_SANAL_PORT ?? process.env.PORT ?? '4329';
console.log(`[qa04-sanal] YALITILMIŞ TEST KOPYASI · veri: ${VERI} · kök: ${KOK} · http://127.0.0.1:${port}/`);
const c = spawn(process.execPath, [path.join(KOK, 'node_modules/astro/bin/astro.mjs'), 'dev', '--port', port, '--host', '127.0.0.1'], { cwd: KOK, env: process.env, stdio: 'inherit' });
const kapat = () => { c.kill(); process.exit(0); };
process.on('SIGINT', kapat); process.on('SIGTERM', kapat);
c.on('exit', (k) => process.exit(k ?? 0));
