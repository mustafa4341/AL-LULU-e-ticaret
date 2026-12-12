/**
 * Ayrı süreçte tek bir gerçek uygulama işlemi çalıştırır (iki sunucu kopyasının aynı anda yazmasını sınamak için).
 *   node tests/yardimci/pg-islem.mjs <kök klasör> <işlem> <json> [başlangıç ms]
 * Çıktı: tek satır JSON. Ortam değişkenleri çağıran testten gelir (SUPABASE_URL = yerel taklit).
 */
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const [kok, islem, ham, basla] = process.argv.slice(2);
const veri = JSON.parse(ham ?? '{}');
const require = createRequire(pathToFileURL(path.join(kok, 'package.json')).href);
const { createServer } = await import(pathToFileURL(require.resolve('vite')).href);
// Her süreç tek işlem yapıp kapanır. Dosya izleyicisi ve bağımlılık ön taraması
// yarış testinde her sunucu için bütün proje ağacını tekrar dolaşmasın.
const vite = await createServer({
  root: kok, logLevel: 'silent', appType: 'custom', envDir: false,
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
const ac = (x) => vite.ssrLoadModule(x);
console.error = () => {};
console.warn = () => {};
const islemler = {
  async gider() { const f = await ac('/src/lib/finansDepo.ts'); await hazir(); return f.giderEkle({ tarih: '2026-12-01', kategori: 'reklam', not: veri.not, tutar: veri.tutar }, undefined, veri.id); },
  async havale() { const d = await ac('/src/lib/depo.ts'); await hazir(); return (await d.siparisVeSozlesmeEkle(veri.siparis, veri.belge)).no; },
  async paytr() { const d = await ac('/src/lib/depo.ts'); await hazir(); return (await d.paytrSonuclandir(veri)).durum; },
  async durum() { const u = await ac('/src/lib/urunIslem.ts'); await hazir(); return (await u.siparisDurumGuncelle(veri)).mesaj; },
  async stok() { const d = await ac('/src/lib/depo.ts'); await hazir(); return (await d.magazaGuncelle((m) => { const u = m.urunler.find((x) => x.id === veri.id); u.stok += veri.fark; })).urunler.find((x) => x.id === veri.id).stok; },
  async faturaOnay() { const f = await ac('/src/lib/finansDepo.ts'); await hazir(); return (await f.faturaTaslagiOnayla(veri.anahtar, veri.girdi)).onay.surum; },
  async faturaKaydet() { const f = await ac('/src/lib/finansDepo.ts'); await hazir(); return (await f.faturaKaydet(veri)).kayit.no; },
  async faturaDuzelt() { const f = await ac('/src/lib/finansDepo.ts'); await hazir(); return (await f.faturaTaslagiDuzelt(veri.anahtar, veri.girdi)).iz.length; },
  async iade() { const d = await ac('/src/lib/depo.ts'); await hazir(); return (await d.webKalemIadesi(veri)).kalemler[veri.kalem].iadeAdet; },
  /** Pazaryeri sipariş aktarımı (Excel yolu: canlı API gerektirmez, aynı birleştirme + pazaryeri_kaydet işlemini kullanır) */
  async pyAktar() { const p = await ac('/src/lib/pazaryeriDepo.ts'); await hazir(); const o = await p.pazaryeriAktar(veri.kanal, veri.siparisler, 'excel'); return { yeni: o.yeni, guncellenen: o.guncellenen, fazlaSatis: o.fazlaSatis }; },
  /** Anlık webhook bildirimi kaydı (/api/kanal-bildirim/[kanal] ile aynı envanterAyarlariGuncelle + bildirimEkle yolu) */
  async bildirim() {
    const p = await ac('/src/lib/pazaryeriDepo.ts');
    const b = await ac('/src/lib/kanalBildirim.ts');
    await hazir();
    const ayar = await p.envanterAyarlariGuncelle((a) => b.bildirimEkle(a.kanallar[veri.kanal ?? 'trendyol'].bildirim, veri.olay));
    return ayar.kanallar[veri.kanal ?? 'trendyol'].bildirim.olaylar.length;
  },
  /** Envanter ayarı: kanalların stok başlangıcı ve ürün ↔ ilan kodu eşleşmesi */
  async pyAyar() {
    const p = await ac('/src/lib/pazaryeriDepo.ts');
    const a = await p.envanterAyarlariGuncelle((x) => {
      for (const [kanal, e] of Object.entries(veri.kanallar)) {
        x.kanallar[kanal].stokBaslangic = e.baslangic;
        for (const [urunId, kod] of Object.entries(e.urunler ?? {})) x.kanallar[kanal].urunler[urunId] = { satista: true, kod };
      }
    });
    return Object.keys(a.kanallar).length;
  },
};
async function hazir() { const t = Number(basla ?? 0) - Date.now(); if (t > 0) await new Promise((r) => setTimeout(r, t)); }
let sonuc;
try { sonuc = { tamam: true, deger: await islemler[islem]() }; } catch (e) { sonuc = { tamam: false, tur: e.constructor?.name, hata: String(e.message ?? e).slice(0, 300) }; }
process.stdout.write(JSON.stringify(sonuc) + '\n');
await vite.close();
process.exit(0);
