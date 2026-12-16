import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { cakismaHatasi, magazaOku, siparisleriOku, supabaseIstemci, VERI_KOKU } from './depo';
import { istekIcinde, istekOnbellegiSil } from './istekOnbellegi';
import { AlisFaturasiSema, GunKapanisiSema, KampanyaSema, KartIadesiSema, PaytrIslemSema, type Kampanya, type KartIadesi, type PaytrIslem, OnMuhasebeAyarSema, TahsilatSema, TedarikciOdemesiSema, TedarikciSema, type AlisFaturasi, type AlisKalemi, type OnMuhasebeAyar, type Tahsilat, type TedarikciOdemesi, BELGE_SABLON_SURUMU, FINANS_SEMA_SURUMU, BelgeAyarSema, FinansSema, faturaKaydiSema, type FaturaKaydi, HbAyarSema, HbUrunAyarSema, belgeGecerli, giderSema, type Belge, type BelgeAyarlari, type BelgeTuru, type Finans, type Gider, type HbAyar, type HbKayit, type HbPerformans, type HbUrunAyar, type TrendyolParcasi, type TrendyolSatiri, ESKI_MALIYET_BASLANGICI, finansGunu, maliyetBul, FaturaTaslakKaydiSema, TaslakDuzeltmeSema, TaslakIcerikSema, TasiyiciSema, type Tasiyici, type TaslakDuzeltme, type TaslakIcerik } from './finans';
import { hbKategori } from './hepsiburadaTarife';
import { logoDataUri, svgdenPdf, svgdenPng } from './finansPdf';
import { A4, siparisBelgesiSvg, type SaticiBilgisi } from './belgeSablon';
import type { Siparis } from './sema';
import { bosYasalBilgi } from './yonetimSite';
import { trendyolBirlestir } from './trendyolFinans';
import { alisToplamla, birimMaliyetler, kanalOdemeBildirimleri, mukerrerAlis, ortalamaMaliyet, tedarikciKartHesabi } from './onMuhasebe';
import { aktifKayitlar, bildirimAnahtari, dagitimHatasi, mutabakatOzeti } from './hakedisDagitim';
import { gecerliGun, HakedisDagitimSema, HakedisKesintiSema, KartEkstreOdemesiSema, type HakedisKesinti, type KartEkstreOdemesi } from './finans';

const kok = path.join(VERI_KOKU, 'finans');
const kayit = path.join(kok, 'kayitlar.json');
const arsiv = path.join(kok, 'belgeler');
const giderDosyalari = path.join(kok, 'gider-ekleri');
const BULUT_KAYIT = '_finans/kayitlar.json';
const bulutBelge = (id: string) => `_finans/belgeler/${id}`;
const bulutGiderEki = (id: string) => `_finans/gider-ekleri/${id}`;
const bulutFatura = (id: string) => `_finans/faturalar/${id}`;
/** GİB'den yüklenen resmî fatura XML'i (müşteri kişisel verisi içerir: yalnız panelden, yetkili kullanıcıya açılır) */
const bulutFaturaXml = (id: string) => `_finans/fatura-xml/${id}`;
const faturaKaynakKlasoru = (tur: 'xml' | 'zip' | 'pdf' | 'html') => `fatura-kaynak/${tur}`;
const bulutAlis = (id: string) => `_finans/alis-faturalari/${id}`;
const faturaDosyalari = path.join(kok, 'faturalar');
const alisDosyalari = path.join(kok, 'alis-faturalari');
let kuyruk: Promise<unknown> = Promise.resolve();

async function yaz(dosya: string, veri: string | Buffer) {
  await fs.mkdir(path.dirname(dosya), { recursive: true, mode: 0o700 });
  const gecici = dosya + '.' + randomUUID() + '.tmp';
  try {
    await fs.writeFile(gecici, veri, { mode: 0o600, flag: 'wx' });
    await fs.rename(gecici, dosya);
  } finally {
    await fs.unlink(gecici).catch(() => undefined);
  }
}

/**
 * Buluttaki kaydın ham (base64) içeriği. Kayıt yoksa undefined.
 * Veritabanı hata verirse HATA FIRLATIR: "okunamadı" ile "kayıt yok" asla karıştırılmaz
 * (eskiden ikisi de undefined dönüyordu; bir bağlantı kopmasından sonraki ilk yazma tüm finansı silebiliyordu).
 */
async function bulutHamOku(bulutYol: string): Promise<string | undefined> {
  const sb = supabaseIstemci();
  if (!sb) return undefined;
  const { data, error } = await sb
    .from('medya_dosyalari')
    .select('veri_base64')
    .eq('yol', bulutYol)
    .eq('aktif', true)
    .maybeSingle();
  if (error) throw new Error('Finans kayıtları şu anda okunamadı (veritabanı bağlantısı). Biraz sonra tekrar deneyin.');
  return data?.veri_base64 || undefined;
}
async function bulutOku(bulutYol: string): Promise<Buffer | undefined> {
  const ham = await bulutHamOku(bulutYol);
  return ham ? Buffer.from(ham, 'base64') : undefined;
}

/** Kayıt okunduktan sonra başka bir sunucu kopyası onu değiştirdiyse yazma reddedilir ve işlem baştan denenir. */
class FinansCakismasi extends Error {}
/** Kayıt daha yeni bir uygulama sürümüyle yazılmış: bu sürüm okuyabilir ama yazamaz (yeni alanlar silinmesin). */
export class FinansSurumuEski extends Error {
  constructor() { super('Finans kayıtları daha yeni bir sürümle yazılmış. Bu sürüm kayıt yapamaz; güncel sürümü yayınlayın. Hiçbir veri değişmedi.'); }
}
const md5 = (s: string) => createHash('md5').update(s, 'utf8').digest('hex');
/** finansOku() ile okunan her nesnenin kaynağındaki içeriğin özeti. null: bulutta kayıt yoktu (yalnız ilk kayıt oluşturulabilir). */
const kaynakOzeti = new WeakMap<Finans, string | null>();

/** Koşullu yazma: buluttaki içerik hâlâ `eskiOzet` ise yazar. Yazılan içeriğin özetini döner. */
async function kosulluYaz(bulutYol: string, buf: Buffer, eskiOzet: string | null): Promise<string> {
  const sb = supabaseIstemci();
  if (!sb) throw new Error('Veritabanı bağlantısı yok.');
  const b64 = buf.toString('base64');
  const { error } = await sb.rpc('medya_kosullu_yaz', {
    p_yol: bulutYol, p_icerik_turu: 'application/json', p_veri_base64: b64, p_boyut: Math.max(1, buf.length), p_eski_md5: eskiOzet,
  });
  if (!error) return md5(b64);
  if (cakismaHatasi(error)) throw new FinansCakismasi();
  if (error.code === 'PT426') throw new FinansSurumuEski();
  if (error.code === 'PGRST202') throw new Error('Finans kayıtları kaydedilemedi. Atomik finans kayıt işlevi veritabanında kurulmalı.');
  throw new Error('Supabase finans kaydı başarısız. Yeniden deneyin.');
}

async function bulutYaz(bulutYol: string, veri: string | Buffer, icerikTuru: string): Promise<void> {
  const sb = supabaseIstemci();
  if (!sb) return;
  const buf = typeof veri === 'string' ? Buffer.from(veri, 'utf8') : veri;
  const { error } = await sb.from('medya_dosyalari').upsert({
    yol: bulutYol,
    icerik_turu: icerikTuru,
    boyut: Math.max(1, buf.length),
    veri_base64: buf.toString('base64'),
    aktif: true,
  });
  if (error) throw new Error(`Supabase finans kayıt hatası: ${error.message}`);
}

/**
 * Finans kayıtları. Panel GET isteğinde aynı istekte bir kez okunur (istekOnbellegi, P0-3); her çağırana ayrı kopya ve aynı
 * kaynak özeti verilir (koşullu yazma bozulmaz). Yazma işlemleri (sirala) her denemede taze okur.
 */
export function finansOku(): Promise<Finans> {
  return istekIcinde('finans', finansOkuTaze, (f) => { const k = structuredClone(f); if (kaynakOzeti.has(f)) kaynakOzeti.set(k, kaynakOzeti.get(f)!); return k; });
}
async function finansOkuTaze(): Promise<Finans> {
  const ham = await bulutHamOku(BULUT_KAYIT); // veritabanı hatasında burada durur; boş finansa düşmez
  if (ham) {
    let f: Finans;
    try {
      f = FinansSema.parse(JSON.parse(Buffer.from(ham, 'base64').toString('utf8')));
    } catch {
      throw new Error('Finans kayıtları şu anda okunamadı.');
    }
    kaynakOzeti.set(f, md5(ham));
    return f;
  }
  // Bulutta kayıt yok: yerel dosya (geliştirme ya da ilk taşıma). Yazma "yalnız kayıt yoksa oluştur" olarak yapılır,
  // böylece yanlışlıkla boş/eski bir kopya var olan bulut kaydının üstüne yazılamaz.
  try {
    const metin = await fs.readFile(kayit, 'utf8');
    const f = FinansSema.parse(JSON.parse(metin));
    kaynakOzeti.set(f, null);
    return f;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('Finans kayıtları şu anda okunamadı.');
    const bos = FinansSema.parse({ belgeler: [], giderler: [], trendyol: [], olaylar: [] });
    kaynakOzeti.set(bos, null);
    return bos;
  }
}
const bekle = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
/** Aynı sunucuda finans işlemleri sırayla çalışır; başka bir sunucu kopyasıyla çakışırsa işlem baştan (yeniden okuyarak) denenir. */
function sirala<T>(islem: () => Promise<T>): Promise<T> {
  const tekrarli = async (): Promise<T> => {
    for (let deneme = 0; ; deneme++) {
      try {
        // Yazma işlemi istek önbelleğinden değil, veritabanından taze okur (P0-3)
        istekOnbellegiSil('finans');
        return await islem();
      } catch (e) {
        if (!(e instanceof FinansCakismasi)) throw e;
        if (deneme >= 3) throw new Error('Finans kayıtları bu sırada başka bir işlemle güncellendi. Sayfayı yenileyip tekrar deneyin.');
        await bekle(120 * (deneme + 1) + Math.floor(Math.random() * 120));
      }
    }
  };
  const is = kuyruk.then(tekrarli, tekrarli);
  kuyruk = is.catch(() => undefined);
  return is;
}
async function kaydet(f: Finans) {
  if (f.semaSurumu > FINANS_SEMA_SURUMU) throw new FinansSurumuEski();
  // Boşluksuz yazılır (aynı veri ~%26 küçük): kayıt tek satırda durduğu sürece boyut Servis Kontrol'de izlenir
  const metin = JSON.stringify(FinansSema.parse({ ...f, semaSurumu: FINANS_SEMA_SURUMU }));
  if (supabaseIstemci()) {
    const eski = kaynakOzeti.has(f) ? kaynakOzeti.get(f)! : null;
    kaynakOzeti.set(f, await kosulluYaz(BULUT_KAYIT, Buffer.from(metin, 'utf8'), eski));
  }
  istekOnbellegiSil('finans');
  // Yerel kopya yalnız bu bilgisayarda (Vercel'in geçici diskindeki eski bir kopyaya hiç güvenilmez)
  if (!supabaseIstemci()) await yaz(kayit, metin);
  else if (!process.env.VERCEL) await yaz(kayit, metin).catch(() => undefined);
}
const yol = (klasor: string, id: string) => path.join(klasor, id);
const idGecerli = (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
const simdi = () => new Date().toISOString();

const TR_YIL = new Intl.DateTimeFormat('en', { timeZone: 'Europe/Istanbul', year: 'numeric' });

/** Belgelerin üst bilgisindeki satıcı bilgileri (Ayarlar > Yasal bilgiler'den). Boş alanlar belgeye yazılmaz. */
export async function saticiBilgisi(): Promise<SaticiBilgisi> {
  const { site } = await magazaOku();
  const dolu = (v?: string) => (v && !bosYasalBilgi(v) ? v : undefined);
  return {
    ad: site.ad, unvan: dolu(site.satici.unvan), adres: dolu(site.satici.adres), telefon: site.telefonGorunen,
    eposta: site.eposta, vergi: dolu(site.satici.vergiDairesiNo), mersis: dolu(site.satici.mersis),
    web: site.url.replace(/^https?:\/\//, '').replace(/\/$/, ''),
  };
}

export type BelgeSecenegi = { not?: string; fiyatGizle?: boolean };
const secenekTemizle = (o: BelgeSecenegi): BelgeSecenegi => ({
  not: o.not?.trim().slice(0, 400) || undefined,
  fiyatGizle: o.fiyatGizle || undefined,
});

async function belgeSvgleri(s: Siparis, tur: BelgeTuru, ayar: BelgeAyarlari, belgeNo: string, tarih: Date, o: BelgeSecenegi, onizleme = false) {
  const [satici, logo] = await Promise.all([saticiBilgisi(), logoDataUri()]);
  return siparisBelgesiSvg({ siparis: s, tur, ayar, satici, belgeNo, belgeTarihi: tarih, logo, onizleme, ...o });
}

/** Kaydetmeden önizleme görseli (ilk sayfa, PNG). ayarDegisikligi verilirse kayıtlı ayarların yerine kullanılır. */
export async function belgeOnizle(s: Siparis, tur: BelgeTuru, o: BelgeSecenegi, ayarDegisikligi?: unknown) {
  const f = await finansOku();
  const ayar = ayarDegisikligi ? BelgeAyarSema.parse(ayarDegisikligi) : f.ayarlar;
  const mevcut = f.belgeler.find((b) => b.siparisNo === s.no && b.tur === tur && belgeGecerli(b));
  const belgeNo = mevcut?.belgeNo ?? ayar.onekler[tur] + '-' + TR_YIL.format(new Date()) + '-?????';
  const svgler = await belgeSvgleri(s, tur, ayar, belgeNo, new Date(), secenekTemizle(o), true);
  return { png: await svgdenPng(svgler[0]!), sayfa: svgler.length };
}

/**
 * Sipariş belgesini düzenler. Aynı sipariş için aynı türde geçerli bir belge varsa YENİSİ OLUŞTURULMAZ, o döner
 * (mükerrer belge ve numara olmaz). yenile=true ise eski belge "iptal" olarak arşivde kalır, yeni numarayla yenisi düzenlenir.
 */
export function belgeHazirla(s: Siparis, tur: BelgeTuru, secenek: BelgeSecenegi & { yenile?: boolean } = {}): Promise<Belge> {
  if (s.paytr?.test) throw new Error('Test siparişleri için finans belgesi düzenlenemez.');
  return sirala(async () => {
    const f = await finansOku();
    const o = secenekTemizle(secenek);
    const gecerli = f.belgeler.find((b) => b.siparisNo === s.no && b.tur === tur && belgeGecerli(b));
    const guncelSablon = (gecerli?.sablonSurumu ?? 1) >= BELGE_SABLON_SURUMU;
    if (gecerli && !secenek.yenile && guncelSablon) {
      const yerelVar = await fs.stat(yol(arsiv, gecerli.id)).then(() => true, () => false);
      const bulutVar = yerelVar || Boolean(await bulutOku(bulutBelge(gecerli.id)));
      if (bulutVar) return gecerli;
    }
    const tarih = simdi();
    let belge: Belge | undefined;
    if (gecerli && !secenek.yenile && !guncelSablon) {
      // Eski yazı tipiyle (kutucuklu) üretilmiş belgeyi iptal etmeden AYNI belgeNo ile tazele
      belge = gecerli;
    } else {
      if (gecerli) {
        gecerli.durum = 'iptal';
        gecerli.guncelleme = tarih;
        gecerli.olaylar.push({ tarih, islem: 'iptal' });
      }
      // Hata almış eski deneme varsa aynı kayıt (ve numara) ile tekrar denenir
      belge = f.belgeler.find((b) => b.siparisNo === s.no && b.tur === tur && (b.durum === 'hata' || b.durum === 'hazirlaniyor'));
      if (!belge) {
        const yil = TR_YIL.format(new Date(tarih));
        const anahtar = tur + '-' + yil;
        const sira = (f.sayaclar[anahtar] ?? 0) + 1;
        f.sayaclar[anahtar] = sira;
        belge = {
          id: randomUUID(), siparisNo: s.no, tur, durum: 'hazirlaniyor', olusturma: tarih, guncelleme: tarih, olaylar: [],
          belgeNo: f.ayarlar.onekler[tur] + '-' + yil + '-' + String(sira).padStart(5, '0'),
        };
        f.belgeler.push(belge);
      }
    }
    const oncekiDurum = belge.durum;
    belge.not = o.not ?? belge.not;
    belge.fiyatGizle = o.fiyatGizle ?? belge.fiyatGizle;
    belge.durum = 'hazirlaniyor';
    belge.guncelleme = tarih;
    belge.olaylar.push({ tarih, islem: 'hazirlaniyor' });
    await kaydet(f);
    try {
      const svgler = await belgeSvgleri(s, tur, f.ayarlar, belge.belgeNo ?? belge.id.slice(0, 8), new Date(belge.olusturma), { not: belge.not, fiyatGizle: belge.fiyatGizle });
      const pdf = await svgdenPdf(svgler, A4.w, A4.h, 175);
      await bulutYaz(bulutBelge(belge.id), pdf, 'application/pdf');
      await yaz(yol(arsiv, belge.id), pdf).catch(() => undefined);
      belge.durum = oncekiDurum === 'gonderildi' ? 'gonderildi' : 'duzenlendi';
      belge.sablonSurumu = BELGE_SABLON_SURUMU;
    } catch (e) {
      console.error('[belge] PDF üretilemedi', s.no, tur, (e as Error)?.message);
      belge.durum = 'hata';
    }
    belge.guncelleme = simdi();
    belge.olaylar.push({ tarih: belge.guncelleme, islem: belge.durum });
    await kaydet(f);
    return belge;
  });
}

export function belgeAyarKaydet(ayar: unknown) {
  return sirala(async () => {
    const f = await finansOku();
    f.ayarlar = BelgeAyarSema.parse(ayar);
    f.olaylar.push({ tarih: simdi(), islem: 'belge-ayarlari' });
    await kaydet(f);
    return f.ayarlar;
  });
}

export function giderSil(id: string) {
  return sirala(async () => {
    const f = await finansOku();
    const g = f.giderler.find((x) => x.id === id);
    if (!g) throw new Error('Gider bulunamadı.');
    f.giderler = f.giderler.filter((x) => x.id !== id);
    f.olaylar.push({ tarih: simdi(), islem: 'gider-silindi:' + id + ':' + g.tarih + ':' + g.kategori + ':' + g.tutar });
    await kaydet(f);
    // Fiş/fatura eki silinmez, arşivde kalır (yanlışlıkla silmeye karşı)
    return g;
  });
}

export function giderGuncelle(id: string, girdi: Omit<Gider, 'id' | 'olusturma' | 'ek'>) {
  return sirala(async () => {
    const f = await finansOku();
    const g = f.giderler.find((x) => x.id === id);
    if (!g) throw new Error('Gider bulunamadı.');
    Object.assign(g, giderSema.pick({ tarih: true, tutar: true, kategori: true, not: true, kdv: true, odeme: true, belgeElde: true }).parse(girdi));
    if (girdi.kdv === undefined) delete g.kdv;
    if (!girdi.belgeElde) delete g.belgeElde;
    if (girdi.odeme === undefined) delete g.odeme;
    delete g.kdvOrani;
    f.olaylar.push({ tarih: simdi(), islem: 'gider-duzenlendi:' + id });
    await kaydet(f);
    return g;
  });
}
export function belgeGonderildi(id: string) {
  return sirala(async () => {
    const f = await finansOku();
    const b = f.belgeler.find((x) => x.id === id);
    if (!b || !['duzenlendi', 'gonderildi'].includes(b.durum)) throw new Error('Bu belge henüz gönderime hazır değil.');
    if (b.durum === 'gonderildi') return;
    b.durum = 'gonderildi';
    b.guncelleme = simdi();
    b.olaylar.push({ tarih: b.guncelleme, islem: 'gonderildi' });
    await kaydet(f);
  });
}
export async function belgeOku(id: string) {
  if (!idGecerli(id)) return undefined;
  const finans = await finansOku();
  const b = finans.belgeler.find((x) => x.id === id);
  if (!b || !['gonderildi', 'duzenlendi', 'iptal'].includes(b.durum)) return undefined;
  if ((b.sablonSurumu ?? 1) < BELGE_SABLON_SURUMU && b.durum !== 'iptal') {
    const siparis = (await siparisleriOku(true)).find((s) => s.no === b.siparisNo);
    if (siparis) {
      try {
        const yenilenen = await belgeHazirla(siparis, b.tur, { not: b.not, fiyatGizle: b.fiyatGizle });
        const tazeVeri = await fs.readFile(yol(arsiv, yenilenen.id)).catch(() => bulutOku(bulutBelge(yenilenen.id)));
        if (tazeVeri) return { kayit: yenilenen, veri: tazeVeri };
      } catch (e) {
        console.error('[belge] Eski belge otomatik yenilenemedi', b.id, (e as Error)?.message);
      }
    }
  }
  let veri: Buffer | undefined = await fs.readFile(yol(arsiv, b.id)).catch(() => undefined);
  if (!veri) {
    veri = await bulutOku(bulutBelge(b.id));
    if (veri) await yaz(yol(arsiv, b.id), veri).catch(() => undefined);
  }
  return veri ? { kayit: b, veri } : undefined;
}
export async function giderEkle(girdi: Omit<Gider, 'id' | 'olusturma' | 'ek'>, dosya: File | undefined, islemAnahtari: string) {
  if (!idGecerli(islemAnahtari)) throw new Error('Gider işlem anahtarı geçersiz. Formu yeniden açın.');
  const id = randomUUID();
  const gider = giderSema.parse({ ...girdi, id, olusturma: simdi() });
  if (dosya && dosya.size > EK_SINIRI_MB * 1024 * 1024) throw new Error('Dosya en fazla 4 MB olabilir.');
  const ozet = createHash('sha256').update(JSON.stringify({
    tarih: gider.tarih, tutar: gider.tutar, kategori: gider.kategori, not: gider.not, kdv: gider.kdv ?? null, odeme: gider.odeme ?? null,
    dosya: dosya?.size ? [dosya.name, dosya.type, createHash('sha256').update(Buffer.from(await dosya.arrayBuffer())).digest('hex')] : null,
  })).digest('hex');
  return sirala(async () => {
    const f = await finansOku();
    const onceki = f.giderIslemleri[islemAnahtari];
    if (onceki) {
      if (onceki.ozet !== ozet) throw new Error('Bu işlem anahtarı başka bir giderle kullanılmış. Yeni gider formu açın.');
      return onceki.sonuc;
    }
    if (dosya?.size) {
      const { veri, tur } = await ekHazirla(dosya);
      const ad = tur === 'image/jpeg' && !/\.jpe?g$/i.test(dosya.name) ? dosya.name.replace(/\.[^.]+$/, '') + '.jpg' : dosya.name;
      gider.ek = { ad: ad.slice(0, 120), boyut: veri.length, tur };
      await bulutYaz(bulutGiderEki(id), veri, tur);
      if (supabaseIstemci()) await yaz(yol(giderDosyalari, id), veri).catch(() => undefined);
      else await yaz(yol(giderDosyalari, id), veri);
    }
    f.giderler.unshift(gider);
    f.giderIslemleri[islemAnahtari] = { ozet, sonuc: gider };
    f.olaylar.push({ tarih: gider.olusturma, islem: 'gider-eklendi:' + id });
    await kaydet(f);
    return gider;
  });
}
export async function giderEki(id: string) {
  if (!idGecerli(id)) return undefined;
  const gider = (await finansOku()).giderler.find((g) => g.id === id);
  if (!gider?.ek) return undefined;
  let veri: Buffer | undefined = await fs.readFile(yol(giderDosyalari, id)).catch(() => undefined);
  if (!veri) {
    veri = await bulutOku(bulutGiderEki(id));
    if (veri) await yaz(yol(giderDosyalari, id), veri).catch(() => undefined);
  }
  return veri ? { ...gider.ek, veri } : undefined;
}
export function trendyolKaydet(satirlar: TrendyolSatiri[], bekleyen: TrendyolParcasi[] = []) {
  return sirala(async () => {
    const f = await finansOku();
    for (const p of bekleyen) if (p.kaynak) f.trendyolBekleyen[p.kaynak.id] = p;
    const tablo = new Map(f.trendyol.map((s) => [s.id, s]));
    // API satırları işlem kimliğiyle birleşir: yalnız iade içeren yeni çekim eski satışı silmez (denetim AUD-003)
    for (const kayit of satirlar) {
      for (const hareket of Object.values(kayit.parcalar ?? {})) {
        const kaynak = hareket.kaynak;
        if (kaynak?.durum !== 'islendi') continue;
        delete f.trendyolBekleyen[kaynak.id];
        if (kaynak.servis !== 'otherfinancials') continue;
        if (kaynak.siparisNo && kayit.id === ('TY-' + kaynak.siparisNo).slice(0, 100)) {
          tablo.delete(('TY-K-' + kaynak.id).slice(0, 100));
        }
      }
      tablo.set(kayit.id, trendyolBirlestir(tablo.get(kayit.id), kayit));
    }
    f.trendyol = [...tablo.values()].sort((a, b) => b.tarih.localeCompare(a.tarih));
    f.olaylar.push({ tarih: simdi(), islem: 'trendyol-ice-aktar:' + satirlar.length });
    await kaydet(f);
  });
}

/** Hepsiburada muhasebe kayıtlarını kimliğe göre birleştirir (durum Paid'e dönünce güncellenir). */
export function hbFinansKaydet(kayitlar: HbKayit[], performans: HbPerformans[], aralik: { bas: string; son: string }) {
  return sirala(async () => {
    const f = await finansOku();
    const tablo = new Map(f.hepsiburada.map((x) => [x.id, x]));
    for (const x of kayitlar) tablo.set(x.id, x);
    f.hepsiburada = [...tablo.values()].sort((a, b) => (b.siparisTarihi ?? b.faturaTarihi ?? '').localeCompare(a.siparisTarihi ?? a.faturaTarihi ?? ''));
    const perf = new Map(f.hbPerformans.map((x) => [x.anahtar, x]));
    for (const x of performans) perf.set(x.anahtar, x);
    f.hbPerformans = [...perf.values()];
    f.hbSonCekim = { tarih: simdi(), bas: aralik.bas, son: aralik.son, kayit: kayitlar.length, performans: performans.length };
    f.olaylar.push({ tarih: simdi(), islem: 'hepsiburada-finans:' + kayitlar.length + '/' + performans.length });
    await kaydet(f);
  });
}
export function hbAyarKaydet(ayar: HbAyar) {
  return sirala(async () => {
    const f = await finansOku();
    f.hbAyar = HbAyarSema.parse(ayar);
    f.olaylar.push({ tarih: simdi(), islem: 'hepsiburada-ayar' });
    await kaydet(f);
  });
}
/** Ürünün o an geçerli Hepsiburada komisyon oranı (elle girilen veya kategori tarifesi; baz puan). */
export const etkinHbOran = (a?: HbUrunAyar) =>
  !a ? undefined : a.kategori === 'elle' ? a.oranBp : (a.oranBp ?? hbKategori(a.kategori)?.oranBp);

/**
 * Maliyet ve HB komisyon değişiklikleri yalnız kayıt anından itibaren etkili olur (QA-01 P0-01/P0-02):
 * eski değer geriye "en baştan beri" diye yazılmaz; geçmiş satış ancak gerekçeli düzeltmeyle tamamlanır.
 */
export function gecmisleriIsle(
  f: Finans,
  eskiMaliyet: Record<string, number | undefined>,
  eskiOran: Record<string, number | undefined>,
) {
  const an = simdi();
  for (const id of Object.keys(eskiMaliyet)) {
    const once = eskiMaliyet[id];
    const sonra = f.hbUrunler[id]?.maliyet;
    // Maliyet değişmediyse kayıt açılmaz. Tek istisna: maliyet sitede yazılı ama ürünün hiç doğrulanmış kaydı yok
    // (tarihçe özelliğinden önce girilmiş); bu andan sonraki satışların kârı hesaplansın diye ilk kayıt açılır.
    const dogrulanmis = (f.maliyetGecmisi[id] ?? []).some((x) => x.an !== ESKI_MALIYET_BASLANGICI);
    if (once === sonra && (sonra === undefined || dogrulanmis)) continue;
    (f.maliyetGecmisi[id] ??= []).push({ an, maliyet: sonra ?? null, oncekiMaliyet: once ?? null, kaynak: 'elle' });
  }
  for (const id of Object.keys(eskiOran)) {
    const a = f.hbUrunler[id];
    const sonra = etkinHbOran(a);
    const kayitli = f.komisyonGecmisi[id]?.at(-1)?.oranBp ?? undefined;
    // İlk kez görülen oran da kayda geçer: o andan sonraki satışlar bu oranla hesaplanır
    if (kayitli === sonra) continue;
    (f.komisyonGecmisi[id] ??= []).push({
      an, oranBp: sonra ?? null,
      kaynak: a?.oranKaynak === 'hepsiburada' ? 'hepsiburada' : a?.kategori === 'elle' ? 'elle' : 'kategori',
    });
  }
}
export function hbUrunKaydet(urunId: string, ayar: HbUrunAyar) {
  if (!/^[a-z0-9-]{1,80}$/.test(urunId)) throw new Error('Ürün bulunamadı.');
  return sirala(async () => {
    const f = await finansOku();
    const eski = { [urunId]: f.hbUrunler[urunId]?.maliyet };
    const eskiOran = { [urunId]: etkinHbOran(f.hbUrunler[urunId]) };
    // 06.12.2026: hesaplayıcının bilmediği alanlar (paketleme, paket ölçüsü, desi dayanağı, malzeme dökümü, vade) korunur
    const o = f.hbUrunler[urunId];
    const korunan = o ? Object.fromEntries((['paketleme', 'paketDetay', 'paketOlcu', 'desiKaynak', 'vadeGun'] as const).filter((a) => o[a] !== undefined).map((a) => [a, o[a]])) : {};
    f.hbUrunler[urunId] = HbUrunAyarSema.parse({ ...korunan, ...Object.fromEntries(Object.entries(ayar).filter(([, v]) => v !== undefined)) });
    gecmisleriIsle(f, eski, eskiOran);
    await kaydet(f);
  });
}

/** Birden çok ürünün Hepsiburada ayarını tek kayıtta günceller (ör. komisyonlar Hepsiburada'dan çekilince). */
export function hbUrunleriGuncelle(degistir: (h: Record<string, HbUrunAyar>) => void) {
  return sirala(async () => {
    const f = await finansOku();
    const eski: Record<string, number | undefined> = Object.fromEntries(Object.entries(f.hbUrunler).map(([id, a]) => [id, a.maliyet]));
    const eskiOran: Record<string, number | undefined> = Object.fromEntries(Object.entries(f.hbUrunler).map(([id, a]) => [id, etkinHbOran(a)]));
    degistir(f.hbUrunler);
    for (const [id, a] of Object.entries(f.hbUrunler)) {
      f.hbUrunler[id] = HbUrunAyarSema.parse(a);
      if (!(id in eski)) { eski[id] = undefined; eskiOran[id] = undefined; }
    }
    gecmisleriIsle(f, eski, eskiOran);
    await kaydet(f);
  });
}

/** İstanbul günü başlangıcı (00:00, UTC+3) ISO anı */
const gunBasi = (gun: string) => new Date(Date.parse(gun + 'T00:00:00.000+03:00')).toISOString();

/**
 * Geçmiş satışların maliyetini gerekçeli ve izlenebilir biçimde tamamlar (QA-01 P0-01 kural 4 ve 8).
 * "Bu maliyet şu günden beri geçerli" kaydı eklenir; eski kayıtlar silinmez, kaydeden/gerekçe/kayıt anı saklanır.
 * Sonraki gerçek değişiklikler (daha yeni tarihli kayıtlar) kendi tarihlerinden itibaren geçerli kalır.
 */
export const maliyetSurumu = (f: Finans) => createHash('sha256').update(JSON.stringify(f.maliyetGecmisi)).digest('hex');
function maliyetSurumunuDogrula(f: Finans, beklenen?: string) {
  if (beklenen && maliyetSurumu(f) !== beklenen) throw new Error('Maliyetler bu sırada değişti. Etkiyi yeniden inceleyin.');
}

export async function maliyetGecerlilikDuzelt(
  urunId: string,
  girdi: { gecerlilik: string; maliyet: number; gerekce: string; kaydeden?: string; belgeId?: string },
  beklenenSurum?: string,
) {
  if (!/^[a-z0-9-]{1,80}$/.test(urunId)) throw new Error('Ürün bulunamadı.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(girdi.gecerlilik) || Number.isNaN(Date.parse(girdi.gecerlilik))) throw new Error('Geçerlilik tarihini seçin.');
  const bugun = finansGunu();
  if (girdi.gecerlilik > bugun) throw new Error('Geçerlilik tarihi ileri bir gün olamaz.');
  if (!Number.isSafeInteger(girdi.maliyet) || girdi.maliyet <= 0) throw new Error('Geçerli bir maliyet girin.');
  const gerekce = girdi.gerekce.trim();
  if (gerekce.length < 5) throw new Error('Düzeltmenin gerekçesini yazın (ör. alış faturası no veya “maliyet bu tarihten beri değişmedi”).');
  return sirala(async () => {
    const f = await finansOku();
    maliyetSurumunuDogrula(f, beklenenSurum);
    const an = gunBasi(girdi.gecerlilik);
    const onceki = maliyetBul(f, urunId, Date.parse(an)).maliyet;
    (f.maliyetGecmisi[urunId] ??= []).push({
      an, maliyet: girdi.maliyet, oncekiMaliyet: onceki ?? null, kaynak: 'duzeltme',
      gerekce: gerekce.slice(0, 300), kayitAni: simdi(), ...(girdi.kaydeden ? { kaydeden: girdi.kaydeden.slice(0, 60) } : {}),
      ...(girdi.belgeId ? { belgeId: girdi.belgeId } : {}),
    });
    f.olaylar.push({ tarih: simdi(), islem: `maliyet-duzeltme:${urunId}:${girdi.gecerlilik}` });
    await kaydet(f);
  });
}

export async function topluMaliyetGecerlilikDuzelt(
  kayitlar: { urunId: string; gecerlilik: string; maliyet: number; kdv?: number; gerekce: string; belgeId?: string; guncelMaliyetiGuncelle?: boolean }[],
  kaydeden?: string,
  beklenenSurum?: string,
) {
  if (!kayitlar.length) throw new Error('Uygulanacak maliyet kaydı yok.');
  if (kayitlar.length > 500) throw new Error('Tek seferde en fazla 500 ürün maliyeti güncellenebilir.');
  const bugun = finansGunu();
  for (const g of kayitlar) {
    if (!/^[a-z0-9-]{1,80}$/.test(g.urunId)) throw new Error(`Geçersiz ürün kodu: ${g.urunId}`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(g.gecerlilik) || Number.isNaN(Date.parse(g.gecerlilik))) throw new Error(`${g.urunId}: geçerlilik tarihi geçersiz.`);
    if (g.gecerlilik > bugun) throw new Error(`${g.urunId}: geçerlilik tarihi ileri bir gün olamaz (${g.gecerlilik}).`);
    if (!Number.isSafeInteger(g.maliyet) || g.maliyet <= 0) throw new Error(`${g.urunId}: maliyet sıfırdan büyük olmalı.`);
    if (g.gerekce.trim().length < 5) throw new Error(`${g.urunId}: en az 5 karakter gerekçe gerekli.`);
  }
  return sirala(async () => {
    const f = await finansOku();
    maliyetSurumunuDogrula(f, beklenenSurum);
    const kayitAni = simdi();
    let guncellenen = 0;
    for (const g of kayitlar) {
      const an = gunBasi(g.gecerlilik);
      const onceki = maliyetBul(f, g.urunId, Date.parse(an)).maliyet;
      const gecmis = (f.maliyetGecmisi[g.urunId] ??= []);
      gecmis.push({
        an, maliyet: g.maliyet, oncekiMaliyet: onceki ?? null, kaynak: 'duzeltme',
        gerekce: g.gerekce.trim().slice(0, 300), kayitAni,
        ...(kaydeden ? { kaydeden: kaydeden.slice(0, 60) } : {}),
        ...(g.belgeId ? { belgeId: g.belgeId } : {}),
      });
      // Daha yeni bir maliyet kaydı yoksa ürünün güncel kart maliyetini de bu değerle eşitle (stok adedine kesinlikle dokunulmaz)
      const dahaYeniVar = gecmis.some((x) => x.an !== ESKI_MALIYET_BASLANGICI && x.an > an);
      if (g.guncelMaliyetiGuncelle !== false && !dahaYeniVar) {
        const mevcut = f.hbUrunler[g.urunId];
        f.hbUrunler[g.urunId] = HbUrunAyarSema.parse(mevcut
          ? { ...mevcut, maliyet: g.maliyet, ...(g.kdv !== undefined ? { kdv: g.kdv } : {}) }
          : { kategori: 'elle', kdv: g.kdv ?? 20, maliyet: g.maliyet });
      }
      guncellenen++;
    }
    f.olaylar.push({ tarih: kayitAni, islem: `toplu-maliyet-duzeltme:${guncellenen}` });
    await kaydet(f);
    return { guncellenen };
  });
}

/** Canlı sunucu (Vercel) tek istekte ~4,5 MB kabul eder; ekranlarda da bu sınır yazar. */
export const EK_SINIRI_MB = 4;
/**
 * Yüklenen fiş/fatura dosyasını doğrular. PDF içeriğinden tanınır (tarayıcı türü "application/octet-stream" gönderse de).
 * Görseller küçültülür; WebP gelirse (panel telefondan çekilen fotoğrafı küçültürken WebP yapabilir) JPEG'e çevrilir.
 * HEIC/AVIF kabul edilmez (açığı bilinen görsel çözücü yolları).
 */
async function ekHazirla(dosya: File, sinir = EK_SINIRI_MB * 1024 * 1024) {
  if (dosya.size > sinir) throw new Error(`Dosya ${Math.round(sinir / 1048576)} MB veya daha küçük olmalı.`);
  let veri = Buffer.from(await dosya.arrayBuffer());
  if (dosya.type === 'application/pdf' || veri.subarray(0, 5).toString() === '%PDF-') {
    if (veri.subarray(0, 5).toString() !== '%PDF-' || !veri.subarray(-1024).includes('%%EOF')) throw new Error('PDF dosyası bozuk görünüyor.');
    return { veri, tur: 'application/pdf' as const };
  }
  try {
    const gorsel = sharp(veri, { failOn: 'error', limitInputPixels: 28_000_000 });
    const { format } = await gorsel.metadata();
    if (format !== 'png' && format !== 'jpeg' && format !== 'webp') throw new Error();
    const kucuk = gorsel.rotate().resize({ width: 2400, height: 2400, fit: 'inside', withoutEnlargement: true });
    if (format === 'png') return { veri: Buffer.from(await kucuk.png().toBuffer()), tur: 'image/png' as const };
    veri = Buffer.from(await kucuk.flatten({ background: '#ffffff' }).jpeg({ quality: 88, mozjpeg: true }).toBuffer());
    return { veri, tur: 'image/jpeg' as const };
  } catch {
    throw new Error('Geçerli bir PDF, JPG veya PNG dosyası seçin.');
  }
}

/** Fatura merkezi: kesilen faturayı (no, tarih, dosya) kaydeder. Aynı siparişte geçerli fatura varsa reddeder. */
export function faturaKaydet(
  girdi: Omit<FaturaKaydi, 'id' | 'olusturma' | 'ek' | 'iletim' | 'iptal' | 'duzeltmeler' | 'iadeIslemleri'> & { duzeltmeler?: FaturaKaydi['duzeltmeler'] },
  dosya?: File,
) {
  return sirala(async () => {
    const f = await finansOku();
    if (f.faturalar.some((x) => !x.iptal && x.kanal === girdi.kanal && x.kayit === girdi.kayit)) throw new Error('Bu siparişin faturası zaten kayıtlı. Yenisini kesecekseniz önce eskisini iptal edin.');
    if (f.faturalar.some((x) => !x.iptal && x.no.toUpperCase() === girdi.no.toUpperCase())) throw new Error('Bu fatura numarası başka bir siparişte kayıtlı.');
    if (girdi.ettn && f.faturalar.some((x) => !x.iptal && x.ettn?.toLowerCase() === girdi.ettn!.toLowerCase())) throw new Error('Bu ETTN başka bir siparişin faturasında kayıtlı.');
    const id = randomUUID();
    const kayit = faturaKaydiSema.parse({ ...girdi, id, olusturma: simdi(), iletim: { durum: 'bekliyor' } });
    let ek: { veri: Buffer; tur: 'application/pdf' | 'image/jpeg' | 'image/png' } | undefined;
    if (dosya?.size) {
      ek = await ekHazirla(dosya);
      const uzanti = ek.tur === 'application/pdf' ? 'pdf' : ek.tur === 'image/png' ? 'png' : 'jpg';
      kayit.ek = { ad: `Fatura-${kayit.no}.${uzanti}`.replace(/[^A-Za-z0-9._-]/g, '_'), boyut: ek.veri.length, tur: ek.tur };
      await bulutYaz(bulutFatura(id), ek.veri, ek.tur);
      await yaz(yol(faturaDosyalari, id), ek.veri).catch(() => undefined);
    }
    f.faturalar.unshift(kayit);
    f.olaylar.push({ tarih: kayit.olusturma, islem: 'fatura-kaydedildi:' + kayit.kanal + ':' + kayit.siparisNo });
    // Fatura kesildi: onaylanan taslağın içeriğine ve askıda kalmış gonderiliyor kilidine artık gerek yok
    const taslak = f.faturaTaslaklari.find((x) => x.anahtar === girdi.kanal + ':' + girdi.kayit);
    if (taslak?.onay?.icerik) delete taslak.onay.icerik;
    if (taslak?.gib?.durum === 'gonderiliyor') delete taslak.gib;
    await kaydet(f);
    return { kayit, ek };
  });
}

/* ───────────── Fatura taslağı: elle düzeltme ve onay (bkz. lib/faturaTaslak.ts) ───────────── */
const taslakKaydiBul = (f: Finans, anahtar: string) => {
  let t = f.faturaTaslaklari.find((x) => x.anahtar === anahtar);
  if (!t) {
    t = FaturaTaslakKaydiSema.parse({ anahtar });
    f.faturaTaslaklari.push(t);
  }
  return t;
};
const faturasiVar = (f: Finans, anahtar: string) => f.faturalar.some((x) => !x.iptal && x.kanal + ':' + x.kayit === anahtar);

/**
 * Taslağı onaylar. `beklenenDuzeltme`: onay ekranı hesaplanırken kullanılan düzeltmenin JSON'u; bu arada başka bir sekmede
 * düzeltme yapıldıysa onay reddedilir (kullanıcı görmediği içeriği onaylamış olmasın). Aynı içerik zaten onaylıysa yeni sürüm açılmaz.
 */
export function faturaTaslagiOnayla(anahtar: string, girdi: { ozet: string; icerik: TaslakIcerik; beklenenDuzeltme: string; kaydeden?: string }) {
  return sirala(async () => {
    const f = await finansOku();
    if (faturasiVar(f, anahtar)) throw new Error('Bu siparişin faturası zaten kayıtlı; ikinci fatura için onay verilemez.');
    const t = taslakKaydiBul(f, anahtar);
    if (JSON.stringify(t.duzeltme) !== girdi.beklenenDuzeltme) throw new Error('Alıcı bilgileri bu sırada başka bir sekmede değiştirildi. Sayfayı yenileyip taslağı yeniden inceleyin.');
    if (t.onay?.ozet === girdi.ozet) return t;
    const tarih = simdi();
    t.surum += 1;
    t.onay = { tarih, ozet: girdi.ozet, surum: t.surum, icerik: TaslakIcerikSema.parse(girdi.icerik), ...(girdi.kaydeden ? { kaydeden: girdi.kaydeden } : {}) };
    t.onayGecmisi.push({ tarih, islem: 'onaylandi', surum: t.surum, ozet: girdi.ozet, ...(girdi.kaydeden ? { kaydeden: girdi.kaydeden } : {}) });
    if (t.onayGecmisi.length > 100) t.onayGecmisi.splice(0, t.onayGecmisi.length - 100);
    f.olaylar.push({ tarih, islem: 'fatura-taslagi-onaylandi:' + anahtar + ':v' + t.surum });
    await kaydet(f);
    return t;
  });
}

/**
 * Otomatik onay (08.12.2026, kullanıcı isteği: "onay otomatik olsun, ben yalnız GİB'e gönder diyeceğim"): engel ve uyarısı
 * olmayan taslaklar tek yazımda onaylanır (kaydeden "otomatik", onay geçmişinde iz kalır). Seçim çağıranda yapılır
 * (otoOnayaUygun); burada yazma anında yeniden denetlenir: faturası olan, alıcısı başka sekmede değişen ya da GİB'de açık
 * taslağı bulunan kayda dokunulmaz.
 */
export function faturaTaslaklariniOtoOnayla(liste: { anahtar: string; ozet: string; icerik: TaslakIcerik; beklenenDuzeltme: string }[]) {
  return sirala(async () => {
    if (!liste.length) return [] as string[];
    const f = await finansOku();
    const tarih = simdi();
    const onaylanan: string[] = [];
    for (const x of liste) {
      if (faturasiVar(f, x.anahtar)) continue;
      const t = taslakKaydiBul(f, x.anahtar);
      if (JSON.stringify(t.duzeltme) !== x.beklenenDuzeltme) continue;
      if (t.gib && t.gib.durum !== 'silindi') continue;
      if (t.onay?.ozet === x.ozet && t.onay.icerik) continue;
      t.surum += 1;
      t.onay = { tarih, ozet: x.ozet, surum: t.surum, icerik: TaslakIcerikSema.parse(x.icerik), kaydeden: 'otomatik' };
      t.onayGecmisi.push({ tarih, islem: 'onaylandi', surum: t.surum, ozet: x.ozet, kaydeden: 'otomatik' });
      if (t.onayGecmisi.length > 100) t.onayGecmisi.splice(0, t.onayGecmisi.length - 100);
      f.olaylar.push({ tarih, islem: 'fatura-taslagi-oto-onay:' + x.anahtar + ':v' + t.surum });
      onaylanan.push(x.anahtar);
    }
    if (onaylanan.length) await kaydet(f);
    return onaylanan;
  });
}

/** Verilmiş onayı geri alır (iz kalır). */
export function faturaTaslakOnayiniKaldir(anahtar: string, neden: string, kaydeden?: string) {
  return sirala(async () => {
    const f = await finansOku();
    const t = f.faturaTaslaklari.find((x) => x.anahtar === anahtar);
    if (!t?.onay) throw new Error('Bu taslakta geri alınacak onay yok.');
    if (faturasiVar(f, anahtar)) throw new Error('Fatura kaydedildikten sonra taslak onayı geri alınamaz; gerekiyorsa fatura kaydını iptal edin.');
    const tarih = simdi();
    t.onayGecmisi.push({ tarih, islem: 'geri-alindi', surum: t.onay.surum, ozet: t.onay.ozet, neden: neden.slice(0, 300) || 'Nedeni yazılmadı', ...(kaydeden ? { kaydeden } : {}) });
    delete t.onay;
    f.olaylar.push({ tarih, islem: 'fatura-taslak-onayi-geri-alindi:' + anahtar });
    await kaydet(f);
    return t;
  });
}

/**
 * Alıcı bilgilerini elle düzeltir. Her değişen alan eski → yeni, neden ve kaydedenle izlenir. İçerik değiştiği için
 * varsa onay kendiliğinden geçersiz olur (özet tutmaz). Kesilmiş faturası olan siparişte düzeltme yapılamaz.
 */
export function faturaTaslagiDuzelt(anahtar: string, girdi: { duzeltme: TaslakDuzeltme; degisenler: { alan: string; eski: string; yeni: string }[]; neden: string; kaydeden?: string }) {
  return sirala(async () => {
    const f = await finansOku();
    if (faturasiVar(f, anahtar)) throw new Error('Faturası kaydedilmiş siparişin alıcısı değiştirilemez. Hatalıysa fatura kaydını iptal edip yenisini kesin.');
    if (!girdi.degisenler.length) throw new Error('Değişen bir bilgi yok.');
    if (girdi.neden.trim().length < 3) throw new Error('Düzeltmenin nedenini yazın (ör. “Trendyol panelindeki fatura adresi”).');
    const t = taslakKaydiBul(f, anahtar);
    const tarih = simdi();
    const yeni: Record<string, unknown> = { ...t.duzeltme, ...girdi.duzeltme };
    if (girdi.duzeltme.kdv) yeni.kdv = { ...(t.duzeltme.kdv ?? {}), ...girdi.duzeltme.kdv };
    // Boş değer = alanı temizle (planlanan sevk günü, elle taşıyıcı)
    for (const k of ['planliGonderim', 'tasiyiciKod'] as const) if (yeni[k] === '') delete yeni[k];
    t.duzeltme = TaslakDuzeltmeSema.parse(yeni);
    for (const d of girdi.degisenler) {
      t.iz.push({ tarih, alan: d.alan.slice(0, 40), eski: d.eski.slice(0, 600), yeni: d.yeni.slice(0, 600), neden: girdi.neden.trim().slice(0, 300), ...(girdi.kaydeden ? { kaydeden: girdi.kaydeden } : {}) });
    }
    if (t.iz.length > 300) t.iz.splice(0, t.iz.length - 300);
    f.olaylar.push({ tarih, islem: 'fatura-taslagi-duzeltildi:' + anahtar });
    await kaydet(f);
    return t;
  });
}
export async function faturaEki(id: string) {
  if (!idGecerli(id)) return undefined;
  const k = (await finansOku()).faturalar.find((x) => x.id === id);
  if (!k?.ek) return undefined;
  const veri = await ekDosyasiOku('fatura', id, k);
  return veri ? { kayit: k, veri } : undefined;
}
/**
 * Belge / gider eki / fatura dosyasını finans kaydını yeniden okumadan getirir (toplu arşiv ve yedek için).
 * Kaydın varlığı ve geçerliliği çağıran tarafta, zaten okunmuş finans nesnesinden kontrol edilir
 * (eskiden her dosya için finans kaydı baştan okunuyordu — denetim AUD-021).
 */
export async function ekDosyasiOku(tur: 'belge' | 'gider' | 'fatura' | 'alis', id: string, fatura?: FaturaKaydi): Promise<Buffer | undefined> {
  if (!idGecerli(id)) return undefined;
  if (tur === 'fatura' && fatura?.id === id && fatura.belge?.portalPdfSha256) return faturaKaynakOku('pdf', fatura.belge.portalPdfSha256);
  const [klasor, bulutYol] = tur === 'belge' ? [arsiv, bulutBelge(id)] : tur === 'gider' ? [giderDosyalari, bulutGiderEki(id)]
    : tur === 'alis' ? [alisDosyalari, bulutAlis(id)] : [faturaDosyalari, bulutFatura(id)];
  let veri: Buffer | undefined = await fs.readFile(yol(klasor, id)).catch(() => undefined);
  if (!veri) {
    veri = await bulutOku(bulutYol);
    if (veri) await yaz(yol(klasor, id), veri).catch(() => undefined);
  }
  return veri;
}
/** Canlı sunucu (Vercel) tek yanıtta ~4,5 MB gönderebilir; arşivler buna göre sınırlanır */
export const ARSIV_SINIRI = process.env.VERCEL ? 4 * 1024 * 1024 : 45 * 1024 * 1024;
export const ekUzantisi = (tur: string) => (tur === 'application/pdf' ? 'pdf' : tur === 'image/png' ? 'png' : tur === 'application/xml' ? 'xml' : 'jpg');

export function faturaIletimBaslat(id: string, kullaniciIstedi: boolean, webTekrar: boolean) {
  return sirala(async () => {
    const f = await finansOku();
    const k = f.faturalar.find((x) => x.id === id && !x.iptal);
    if (!k) throw new Error('Aktif fatura kaydı bulunamadı.');
    const onceki = k.iletim;
    const simdiMs = Date.now();
    if (onceki.sonuc === 'isleniyor') {
      if (simdiMs - Date.parse(onceki.tarih ?? '') >= 120_000) {
        k.iletim = { ...onceki, durum: 'hata', sonuc: 'inceleme', denemeId: undefined, mesaj: 'Önceki iletimin sonucu belirsiz. Kanalı kontrol edin.' };
        await kaydet(f);
      }
      return { kayit: k };
    }
    if (onceki.sonuc === 'inceleme' || (onceki.tekrarZamani && Date.parse(onceki.tekrarZamani) > simdiMs)) return { kayit: k };
    if (['gonderildi', 'elle'].includes(onceki.durum) && !(k.kanal === 'web' && kullaniciIstedi && webTekrar)) return { kayit: k };
    if (!kullaniciIstedi && ((k.otomatikIletimKapali && !onceki.istendi) || onceki.sonuc === 'kalici' || (onceki.sonuc === 'gecici' && (onceki.denemeSayisi ?? 0) >= 5))) return { kayit: k };
    const denemeId = randomUUID();
    k.iletim = { durum: 'bekliyor', sonuc: 'isleniyor', tarih: new Date(simdiMs).toISOString(), denemeId,
      denemeSayisi: (onceki.denemeSayisi ?? 0) + 1, istendi: kullaniciIstedi || onceki.istendi, mesaj: 'İletim işleniyor.' };
    await kaydet(f);
    return { kayit: k, denemeId };
  });
}

export function faturaIletimBitir(id: string, denemeId: string, sonuc: FaturaKaydi['iletim']) {
  return sirala(async () => {
    const f = await finansOku();
    const k = f.faturalar.find((x) => x.id === id);
    if (!k || k.iptal || k.iletim.denemeId !== denemeId) return k?.iletim ?? sonuc;
    k.iletim = { ...sonuc, denemeSayisi: k.iletim.denemeSayisi, istendi: k.iletim.istendi };
    f.olaylar.push({ tarih: simdi(), islem: 'fatura-iletim:' + k.id + ':' + (sonuc.sonuc ?? sonuc.durum) });
    await kaydet(f);
    return k.iletim;
  });
}

export function faturaGuncelle(id: string, degistir: (k: FaturaKaydi) => void, meta?: { neden?: string; kaydeden?: string }) {
  if (!idGecerli(id)) throw new Error('Fatura bulunamadı.');
  return sirala(async () => {
    const f = await finansOku();
    const k = f.faturalar.find((x) => x.id === id);
    if (!k) throw new Error('Fatura bulunamadı.');
    const eskiNo = k.no;
    const eskiIptal = Boolean(k.iptal);
    const eskiSayi = k.duzeltmeler.length;
    degistir(k);
    const simdiIso = simdi();
    const neden = meta?.neden?.trim().slice(0, 300) ?? '';
    // Belge düzeltmeleri önceki değer, neden ve kullanıcı iziyle saklanır (QA-01 P2-03)
    if (k.no !== eskiNo && k.belge) throw new Error('Fatura numarası arşivdeki GİB belgesinden alınır.');
    if (k.iletim.sonuc === 'isleniyor' && !eskiIptal && k.iptal) throw new Error('İptal işleminden önce devam eden iletimin sonucunu kontrol edin.');
    if (k.no !== eskiNo && k.duzeltmeler.length === eskiSayi) {
      if (!/^(TY|HB)-/.test(eskiNo) && neden.length < 3) throw new Error('Kayıtlı fatura numarasını değiştirmenin nedenini yazın.');
      k.duzeltmeler.push({ tarih: simdiIso, alan: 'no', eski: eskiNo, yeni: k.no, neden: neden || 'İlk gerçek numara girildi', ...(meta?.kaydeden ? { kaydeden: meta.kaydeden } : {}) });
    }
    if (!eskiIptal && k.iptal && k.duzeltmeler.length === eskiSayi) {
      if (k.iptalTarihi && (!gecerliGun(k.iptalTarihi) || k.iptalTarihi < k.tarih || k.iptalTarihi > finansGunu())) {
        throw new Error('GİB’deki iptal tarihini fatura tarihi ile bugün arasında seçin.');
      }
      k.duzeltmeler.push({ tarih: simdiIso, alan: 'iptal', eski: 'geçerli', yeni: 'iptal', neden: neden || 'Nedeni yazılmadı', ...(meta?.kaydeden ? { kaydeden: meta.kaydeden } : {}) });
    }
    f.olaylar.push({ tarih: simdiIso, islem: 'fatura-guncellendi:' + id });
    await kaydet(f);
    return k;
  });
}

/**
 * Kargo etiketi basım izi: her basımda sayaç artar, son 10 barkod tutulur. 400 günden eski kayıtlar budanır (kayıt büyümesin).
 * Basımın kendisini engellemez: kayıt yazılamazsa çağıran yine PDF'i verir.
 */
export function kargoEtiketiBasildi(kayitlar: { anahtar: string; barkod?: string }[], kaydeden?: string) {
  const temiz = kayitlar.filter((k) => /^(web:[A-Za-z0-9_-]{4,40}|(trendyol|hepsiburada)-\d{1,20})$/.test(k.anahtar));
  if (!temiz.length) return Promise.resolve();
  return sirala(async () => {
    const f = await finansOku();
    const an = simdi();
    const sinir = Date.now() - 400 * 86_400_000;
    for (const [a, k] of Object.entries(f.kargoEtiketleri)) if (Date.parse(k.son) < sinir) delete f.kargoEtiketleri[a];
    for (const [anahtar, grup] of Map.groupBy(temiz, (k) => k.anahtar)) {
      const eski = f.kargoEtiketleri[anahtar];
      const barkodlar = [...new Set([...(eski?.barkodlar ?? []), ...grup.map((g) => g.barkod).filter((b): b is string => !!b)])].slice(-10);
      f.kargoEtiketleri[anahtar] = {
        ilk: eski?.ilk ?? an,
        son: an,
        sayi: (eski?.sayi ?? 0) + 1,
        olusturuldu: eski?.olusturuldu ?? eski?.ilk ?? an,
        acildi: an,
        ...(eski?.baskiDogrulandi ? { baskiDogrulandi: eski.baskiDogrulandi } : {}),
        ...(eski?.baskiDogrulayan ? { baskiDogrulayan: eski.baskiDogrulayan } : {}),
        ...(eski?.paketHazir ? { paketHazir: eski.paketHazir } : {}),
        ...(barkodlar.length ? { barkodlar } : {}),
        ...(kaydeden ? { kaydeden: kaydeden.slice(0, 60) } : {}),
      };
    }
    await kaydet(f);
  });
}

/**
 * Kargo etiketinin fiziksel baskısını ve/veya paket hazır durumunu doğrular (Paket D · PD-01).
 * Her etiket için ayrı pencere açmadan barkodlu paketleme ya da toplu onay sırasında çağrılır.
 */
export function kargoEtiketiBaskiDogrula(
  anahtarlar: string[],
  kaydeden?: string,
  secenek?: { baski?: boolean; paketHazir?: boolean },
) {
  const temiz = [...new Set(anahtarlar)].filter((a) => /^(web:[A-Za-z0-9_-]{4,40}|(trendyol|hepsiburada)-\d{1,20})$/.test(a));
  if (!temiz.length) return Promise.resolve(0);
  const baski = secenek?.baski !== false;
  const paketHazir = Boolean(secenek?.paketHazir);
  return sirala(async () => {
    const f = await finansOku();
    const an = simdi();
    for (const anahtar of temiz) {
      const eski = f.kargoEtiketleri[anahtar];
      f.kargoEtiketleri[anahtar] = {
        ilk: eski?.ilk ?? an,
        son: eski?.son ?? an,
        sayi: eski?.sayi ?? 1,
        olusturuldu: eski?.olusturuldu ?? eski?.ilk ?? an,
        ...(eski?.acildi ? { acildi: eski.acildi } : {}),
        ...(baski ? { baskiDogrulandi: an, ...(kaydeden ? { baskiDogrulayan: kaydeden.slice(0, 60) } : {}) } : eski?.baskiDogrulandi ? { baskiDogrulandi: eski.baskiDogrulandi, ...(eski.baskiDogrulayan ? { baskiDogrulayan: eski.baskiDogrulayan } : {}) } : {}),
        ...(paketHazir ? { paketHazir: an } : eski?.paketHazir ? { paketHazir: eski.paketHazir } : {}),
        ...(eski?.barkodlar?.length ? { barkodlar: eski.barkodlar } : {}),
        ...(eski?.kaydeden ? { kaydeden: eski.kaydeden } : kaydeden ? { kaydeden: kaydeden.slice(0, 60) } : {}),
      };
    }
    await kaydet(f);
    return temiz.length;
  });
}

/** Kayıtlı bir faturaya sonradan PDF/görsel dosyası ekler veya mevcut dosyayı günceller. */
export function faturaDosyaKaydet(id: string, dosya: File) {
  if (!idGecerli(id)) throw new Error('Fatura bulunamadı.');
  return sirala(async () => {
    const f = await finansOku();
    const k = f.faturalar.find((x) => x.id === id && !x.iptal);
    if (!k) throw new Error('Fatura bulunamadı.');
    if (k.iletim.sonuc === 'isleniyor') throw new Error('PDF’i değiştirmeden önce devam eden iletimin tamamlanmasını bekleyin.');
    if (k.belge?.portalPdfSha256 && k.kanal === 'hepsiburada' && k.iletim.durum === 'gonderildi') throw new Error('Hepsiburada’ya verilen fatura bağlantısı mevcut PDF’e bağlı.');
    const ek = await ekHazirla(dosya);
    if (k.belge?.portalPdfSha256) {
      delete k.belge.portalPdfSha256;
      if (!k.iletim.istendi) k.otomatikIletimKapali = true;
    }
    const uzanti = ek.tur === 'application/pdf' ? 'pdf' : ek.tur === 'image/png' ? 'png' : 'jpg';
    const ad = `Fatura-${k.no}.${uzanti}`.replace(/[^A-Za-z0-9._-]/g, '_');
    k.ek = { ad, boyut: ek.veri.length, tur: ek.tur };
    await bulutYaz(bulutFatura(k.id), ek.veri, ek.tur);
    await yaz(yol(faturaDosyalari, k.id), ek.veri).catch(() => undefined);
    f.olaylar.push({ tarih: simdi(), islem: 'fatura-dosya-yuklendi:' + k.id });
    await kaydet(f);
    return { kayit: k, ek: { ...ek, ad } };
  });
}

/* ───────────── Ön muhasebe kayıtları (alış faturası, tedarikçi, ödeme, tahsilat, gün kapanışı) ───────────── */

/** Yüklenen alış faturası dosyası: e-Fatura XML'i metin olarak doğrulanır, PDF/görsel mevcut kurallarla. */
async function alisEkHazirla(dosya: File) {
  const ad = dosya.name.slice(0, 160) || 'fatura';
  if (/\.xml$/i.test(dosya.name) || /xml/.test(dosya.type)) {
    if (dosya.size > 3 * 1024 * 1024) throw new Error('XML dosyası 3 MB veya daha küçük olmalı.');
    const veri = Buffer.from(await dosya.arrayBuffer());
    const metin = veri.toString('utf8');
    // DOCTYPE/ENTITY içeren XML reddedilir (dış varlık saldırısı yok; zaten düzenli ifadeyle okunuyor)
    if (!/^\s*(﻿)?</.test(metin) || /<!DOCTYPE|<!ENTITY/i.test(metin)) throw new Error('Geçerli bir e-Fatura XML dosyası seçin.');
    return { veri, tur: 'application/xml' as const, ad, metin };
  }
  const { veri, tur } = await ekHazirla(dosya);
  return { veri, tur, ad: tur === 'image/jpeg' && !/\.jpe?g$/i.test(ad) ? ad.replace(/\.[^.]+$/, '') + '.jpg' : ad, metin: undefined };
}
/** Yüklenen dosya XML ise metnini döner (taslak oluşturmak için); değilse undefined. */
export async function alisXmlMetni(dosya: File) {
  return (await alisEkHazirla(dosya)).metin;
}

export function tedarikciKaydet(girdi: { ad: string; vkn?: string; telefon?: string; not?: string }) {
  return sirala(async () => {
    const f = await finansOku();
    const vkn = girdi.vkn?.trim() || undefined;
    const ad = girdi.ad.trim();
    const mevcut = f.tedarikciler.find((t) => (vkn && t.vkn === vkn) || t.ad.toLocaleLowerCase('tr') === ad.toLocaleLowerCase('tr'));
    if (mevcut) return mevcut;
    const t = TedarikciSema.parse({ id: randomUUID(), ad, vkn, telefon: girdi.telefon?.trim() || undefined, not: girdi.not?.trim() || undefined, olusturma: simdi() });
    f.tedarikciler.push(t);
    f.olaylar.push({ tarih: t.olusturma, islem: 'tedarikci-eklendi:' + t.id });
    await kaydet(f);
    return t;
  });
}

export type AlisGirdisi = Omit<AlisFaturasi, 'id' | 'olusturma' | 'ek' | 'durum' | 'maliyeteIslendi' | 'stogaIslendi' | 'onay' | 'matrah' | 'kdv' | 'toplam' | 'kalemler' | 'kaynak' | 'stokPolitikasi'> & {
  kalemler: Omit<AlisKalemi, 'kdv' | 'toplamNet'>[];
  kaynak?: AlisFaturasi['kaynak'];
  stokPolitikasi?: AlisFaturasi['stokPolitikasi'];
};
/** Alış faturasını TASLAK olarak kaydeder: stok maliyetine ve muhasebeye onaydan önce işlenmez. Mükerrer fatura reddedilir. */
export function alisFaturasiKaydet(girdi: AlisGirdisi, dosya?: File, id?: string) {
  return sirala(async () => {
    const f = await finansOku();
    const eski = id ? f.alisFaturalari.find((x) => x.id === id) : undefined;
    if (id && !eski) throw new Error('Fatura bulunamadı.');
    if (eski && eski.durum !== 'taslak') throw new Error('Onaylanmış fatura değiştirilemez; iptal edip yenisini girin.');
    if (!f.tedarikciler.some((t) => t.id === girdi.tedarikciId)) throw new Error('Tedarikçiyi seçin.');
    const ayni = mukerrerAlis(f, { tedarikciId: girdi.tedarikciId, no: girdi.no, ettn: girdi.ettn, id });
    if (ayni) throw new Error(`Bu fatura zaten kayıtlı (${ayni.no}, ${ayni.tarih.split('-').reverse().join('.')}). Aynı fatura iki kez işlenmez.`);
    const top = alisToplamla(girdi.kalemler, girdi.ekMaliyet, girdi.ekMaliyetKdv);
    const yeniId = eski?.id ?? randomUUID();
    const kayit = AlisFaturasiSema.parse({ ...girdi, ...top, id: yeniId, durum: 'taslak', maliyeteIslendi: false, olusturma: eski?.olusturma ?? simdi(), ek: eski?.ek });
    if (dosya?.size) {
      const e = await alisEkHazirla(dosya);
      kayit.ek = { ad: e.ad, tur: e.tur, boyut: e.veri.length };
      await bulutYaz(bulutAlis(yeniId), e.veri, e.tur);
      await yaz(yol(alisDosyalari, yeniId), e.veri).catch(() => undefined);
    }
    if (eski) Object.assign(eski, kayit); else f.alisFaturalari.unshift(kayit);
    f.olaylar.push({ tarih: simdi(), islem: (eski ? 'alis-duzenlendi:' : 'alis-eklendi:') + yeniId });
    await kaydet(f);
    return kayit;
  });
}

/** Defter kayıt gününü (varsa belge dosyasını) kaydeder; dosya isteğe bağlıdır. Onaylı alışın tutarını, maliyet tarihçesini veya stok miktarını değiştirmez. */
export function alisKdvKaydiniGuncelle(id: string, tarih: string, dosya?: File) {
  return sirala(async () => {
    const f = await finansOku();
    const x = f.alisFaturalari.find((a) => a.id === id && a.durum === 'onayli');
    if (!x) throw new Error('Onaylı alış faturası bulunamadı.');
    if (!gecerliGun(tarih) || tarih < x.tarih || tarih > finansGunu()) {
      throw new Error('Kanuni deftere kayıt tarihini fatura tarihi ile bugün arasında seçin.');
    }
    if (dosya?.size) {
      const e = await alisEkHazirla(dosya);
      await bulutYaz(bulutAlis(x.id), e.veri, e.tur);
      await yaz(yol(alisDosyalari, x.id), e.veri).catch(() => undefined);
      x.ek = { ad: e.ad, tur: e.tur, boyut: e.veri.length };
    }
    x.kdvKayitTarihi = tarih;
    f.olaylar.push({ tarih: simdi(), islem: 'alis-kdv-kayit-tarihi:' + x.id + ':' + tarih });
    await kaydet(f);
    return x;
  });
}

/** Seçilen onaylı alışların defter kayıt gününü birlikte kaydeder. Biri geçersizse hiçbiri yazılmaz; daha önce girilmiş gün değişmez. */
export function alisKdvKayitlariniGuncelle(idler: string[], tarih: string) {
  return sirala(async () => {
    const f = await finansOku();
    const secilen = f.alisFaturalari.filter((x) => idler.includes(x.id) && x.durum === 'onayli' && !x.kdvKayitTarihi);
    if (!secilen.length) throw new Error('Kayıt günü bekleyen en az bir fatura seçin.');
    if (!gecerliGun(tarih) || tarih > finansGunu()) throw new Error('Deftere kayıt gününü seçin; bugünden sonra olamaz.');
    const erken = secilen.find((x) => tarih < x.tarih);
    if (erken) throw new Error(`${erken.no} faturası ${erken.tarih.split('-').reverse().join('.')} tarihli; kayıt günü bundan önce olamaz.`);
    for (const x of secilen) {
      x.kdvKayitTarihi = tarih;
      f.olaylar.push({ tarih: simdi(), islem: 'alis-kdv-kayit-tarihi:' + x.id + ':' + tarih });
    }
    await kaydet(f);
    return secilen;
  });
}

/**
 * Taslak alış faturasını onaylar: borç ve indirilecek KDV oluşur; eşleşen ürünlerin alış maliyeti hareketli ağırlıklı
 * ortalamayla güncellenir (maliyet geçmişine yazılır → önceki satışların kârı değişmez). Stok miktarına dokunulmaz.
 * `stoklar`: ürün kimliği → şu anki stok adedi. `stokEklendi`: bu faturadaki adetler stoğa zaten eklendiyse true.
 */
export function alisFaturasiOnayla(
  id: string,
  stoklar: Record<string, number>,
  stokEklendi: boolean,
  kategoriBul: (urunId: string) => string,
  secenek: { stokPolitikasi?: 'dokunma' | 'stoga-ekle'; gecmisStokOnay?: boolean } = {},
) {
  return sirala(async () => {
    const f = await finansOku();
    const x = f.alisFaturalari.find((a) => a.id === id);
    if (!x) throw new Error('Fatura bulunamadı.');
    if (x.durum !== 'taslak') throw new Error('Bu fatura zaten ' + (x.durum === 'onayli' ? 'onaylandı.' : 'iptal edildi.'));
    const bugun = finansGunu();
    const politika = secenek.stokPolitikasi ?? x.stokPolitikasi ?? 'dokunma';
    // Eski tarihli alış faturalarında mevcut fiziksel stoğun ikinci kez artırılmasını engelle!
    if (politika === 'stoga-ekle' && x.tarih < bugun && !secenek.gecmisStokOnay) {
      throw new Error(`Bu fatura geçmiş tarihlidir (${x.tarih.split('-').reverse().join('.')}). Mevcut fiziksel stoğun ikinci kez artmaması için “Mevcut stoğa dokunma (eski fatura)” seçeneğini kullanın.`);
    }
    x.stokPolitikasi = politika;
    // Eğer eski faturaysa ve stoğa dokunulmuyorsa, kalemler mevcut stokta/satışta zaten yer aldığı için stokEklendi=true kabul edilir
    const zatenDepoda = politika === 'dokunma' ? (stokEklendi || x.tarih < bugun) : false;
    const degisen = alisMaliyetleriniIsle(f, x, stoklar, zatenDepoda, kategoriBul);
    x.durum = 'onayli';
    x.onay = simdi();
    f.olaylar.push({ tarih: x.onay, islem: `alis-onaylandi:${id}:stok=${politika}:${degisen.join(',')}` });
    await kaydet(f);
    return { fatura: x, degisen, stogaEklenecek: politika === 'stoga-ekle' && !x.stogaIslendi };
  });
}
/** Mal girişi kilidi: `true` yazılamazsa (zaten eklenmiş) false döner; stok ikinci kez artırılmaz. */
export function alisStogaIslendiIsaretle(id: string, deger = true) {
  return sirala(async () => {
    const f = await finansOku();
    const x = f.alisFaturalari.find((a) => a.id === id);
    if (!x) throw new Error('Fatura bulunamadı.');
    if (x.stogaIslendi === deger) return false;
    x.stogaIslendi = deger;
    f.olaylar.push({ tarih: simdi(), islem: `alis-stok-${deger ? 'eklendi' : 'geri'}:${id}` });
    await kaydet(f);
    return true;
  });
}
/** Aynı gün başlangıcına birden çok kayıt düşerse sıraları korunsun (aynı gün iki parti) */
const bosAn = (gecmis: { an: string }[], an: string) => {
  let ms = Date.parse(an);
  while (gecmis.some((x) => Date.parse(x.an) === ms)) ms++;
  return new Date(ms).toISOString();
};
/**
 * Onayın maliyet kısmı (saf; test edilebilir). Fatura bir kez işlenir (`maliyeteIslendi`) ve YALNIZ faturadaki ürünlere dokunur.
 * Geçmiş tarihli faturanın maliyeti mal giriş (yoksa fatura) gününden itibaren geçerli olur; o günden sonra girilmiş daha yeni bir
 * maliyet kaydı varsa kart maliyeti ezilmez, yalnız fatura gününe tarihçe yazılır.
 */
export function alisMaliyetleriniIsle(f: Finans, x: AlisFaturasi, stoklar: Record<string, number>, stokEklendi: boolean, kategoriBul: (urunId: string) => string) {
  if (x.maliyeteIslendi) return [];
  const etkinGun = x.malGirisTarihi && x.malGirisTarihi <= x.tarih ? x.malGirisTarihi : x.tarih;
  const gecmisAn = etkinGun < finansGunu() ? gunBasi(etkinGun) : undefined;
  // Aynı üründen birden çok kalem varsa tek partide birleşir
  const parti = new Map<string, { adet: number; tutar: number }>();
  for (const b of birimMaliyetler(x)) {
    if (!b.urunId) continue;
    const p = parti.get(b.urunId) ?? { adet: 0, tutar: 0 };
    p.adet += b.adet; p.tutar += b.birim * b.adet;
    parti.set(b.urunId, p);
  }
  const degisen: string[] = [];
  for (const [urunId, p] of parti) {
    const birim = Math.round(p.tutar / p.adet);
    const eldeki = Math.max(0, (stoklar[urunId] ?? 0) - (stokEklendi ? p.adet : 0));
    const mevcut = f.hbUrunler[urunId];
    const gecmis = (f.maliyetGecmisi[urunId] ??= []);
    const ayniGunSonu = gecmisAn ? Date.parse(gecmisAn) + 86_400_000 : Infinity;
    const dahaYeniVar = gecmis.some((m) => m.an !== ESKI_MALIYET_BASLANGICI && Date.parse(m.an) >= ayniGunSonu);
    const kart = dahaYeniVar && mevcut?.maliyet !== undefined ? mevcut.maliyet : ortalamaMaliyet(eldeki, mevcut?.maliyet, p.adet, birim);
    f.hbUrunler[urunId] = HbUrunAyarSema.parse(mevcut
      ? { ...mevcut, maliyet: kart }
      : { kategori: kategoriBul(urunId), kdv: x.kalemler.find((k) => k.urunId === urunId)?.kdvOrani ?? 20, maliyet: kart });
    const tarihce = dahaYeniVar ? birim : kart;
    const dogrulanmis = gecmis.some((m) => m.an !== ESKI_MALIYET_BASLANGICI);
    if (gecmisAn || mevcut?.maliyet !== kart || !dogrulanmis) {
      const an = bosAn(gecmis, gecmisAn ?? simdi());
      gecmis.push({ an, maliyet: tarihce, oncekiMaliyet: (gecmisAn ? maliyetBul(f, urunId, Date.parse(an)).maliyet : mevcut?.maliyet) ?? null, kaynak: 'alis', belgeId: x.id });
    }
    degisen.push(urunId);
  }
  x.maliyeteIslendi = true;
  return degisen;
}
/** Faturayı iptal eder (kayıt silinmez). Onaylı faturanın maliyet etkisi geri alınmaz: maliyeti Fiyat tablosundan düzeltin. */
export function alisFaturasiIptal(id: string) {
  return sirala(async () => {
    const f = await finansOku();
    const x = f.alisFaturalari.find((a) => a.id === id);
    if (!x) throw new Error('Fatura bulunamadı.');
    if (x.durum === 'iptal') return x;
    const onayliydi = x.durum === 'onayli';
    x.durum = 'iptal';
    f.olaylar.push({ tarih: simdi(), islem: 'alis-iptal:' + id + (onayliydi ? ':onayliydi' : '') });
    await kaydet(f);
    return x;
  });
}
export async function alisEki(id: string) {
  if (!idGecerli(id)) return undefined;
  const x = (await finansOku()).alisFaturalari.find((a) => a.id === id);
  if (!x?.ek) return undefined;
  const veri = await ekDosyasiOku('alis', id);
  return veri ? { ...x.ek, veri } : undefined;
}

export function tedarikciOdemesiEkle(girdi: Omit<TedarikciOdemesi, 'id' | 'olusturma'>, islemId: string = randomUUID()) {
  return sirala(async () => {
    const f = await finansOku();
    if (!f.tedarikciler.some((t) => t.id === girdi.tedarikciId)) throw new Error('Tedarikçi bulunamadı.');
    if (girdi.faturaId && !f.alisFaturalari.some((x) => x.id === girdi.faturaId && x.tedarikciId === girdi.tedarikciId)) throw new Error('Fatura bu tedarikçiye ait değil.');
    const o = TedarikciOdemesiSema.parse({ ...girdi, id: islemId, olusturma: simdi() });
    const onceki = f.tedarikciOdemeleri.find((x) => x.id === o.id);
    if (onceki) {
      if (onceki.tarih === o.tarih && onceki.tedarikciId === o.tedarikciId && onceki.faturaId === o.faturaId
        && onceki.tutar === o.tutar && onceki.yontem === o.yontem && onceki.not === o.not) return onceki;
      throw new Error('Bu ödeme formu kullanıldı. Yeni bir ödeme için sayfayı yenileyin.');
    }
    f.tedarikciOdemeleri.unshift(o);
    f.olaylar.push({ tarih: o.olusturma, islem: 'tedarikci-odemesi:' + o.id + ':' + o.tutar });
    await kaydet(f);
    return o;
  });
}
export function tedarikciOdemesiSil(id: string) {
  return sirala(async () => {
    const f = await finansOku();
    const o = f.tedarikciOdemeleri.find((x) => x.id === id);
    if (!o) throw new Error('Ödeme bulunamadı.');
    if (f.kapaliGunler.some((k) => k.gun === o.tarih)) throw new Error('Bu ödeme kapatılmış bir güne ait; silinemez.');
    f.tedarikciOdemeleri = f.tedarikciOdemeleri.filter((x) => x.id !== id);
    if (o.yontem === 'kart' && f.kartEkstreOdemeleri.some((x) => tedarikciKartHesabi(f, x.tarih).kalan < 0)) {
      throw new Error('Bu alış silinirse kaydedilmiş bir kart ekstresi ödemesi takip edilen borcu aşar.');
    }
    f.olaylar.push({ tarih: simdi(), islem: 'tedarikci-odemesi-silindi:' + id + ':' + o.tarih + ':' + o.tutar });
    await kaydet(f);
  });
}

/** Aynı banka referansı yeniden gelirse tek kayıt kalır. Ödeme kart borcunu azaltır, tedarikçiye tekrar ödeme yazmaz. */
export function kartEkstreOdemesiEkle(girdi: Omit<KartEkstreOdemesi, 'id' | 'olusturma'>) {
  return sirala(async () => {
    const f = await finansOku();
    const o = KartEkstreOdemesiSema.parse({ ...girdi, id: randomUUID(), olusturma: simdi() });
    if (!gecerliGun(o.tarih) || o.tarih > finansGunu()) throw new Error('Bankada gerçekleşen ödeme tarihini girin.');
    const anahtar = (ref: string) => ref.normalize('NFKC').toUpperCase();
    const onceki = f.kartEkstreOdemeleri.find((x) => anahtar(x.referans) === anahtar(o.referans));
    if (onceki) {
      if (onceki.tarih === o.tarih && onceki.tutar === o.tutar) return onceki;
      throw new Error('Bu banka referansı farklı tarih veya tutarla zaten kayıtlı.');
    }
    f.kartEkstreOdemeleri.push(o);
    if (f.kartEkstreOdemeleri.some((x) => x.tarih >= o.tarih && tedarikciKartHesabi(f, x.tarih).kalan < 0)) {
      throw new Error('Ekstre ödemesi, ilgili tarihte takip edilen tedarikçi kart borcunu aşamaz.');
    }
    f.olaylar.push({ tarih: o.olusturma, islem: 'kart-ekstre-odemesi:' + o.id });
    await kaydet(f);
    return o;
  });
}

/** Tahsilat tekrar anahtarı: referans varsa o, yoksa gün + tutar + açıklama */
export const tahsilatAnahtari = (t: Pick<Tahsilat, 'tarih' | 'tutar' | 'aciklama' | 'referans'>) =>
  t.referans ? 'r:' + t.referans : `${t.tarih}|${t.tutar}|${t.aciklama.trim().toLocaleLowerCase('tr')}`;
/** Tahsilatları ekler; aynısı zaten kayıtlıysa atlar (CSV iki kez yüklense de çoğalmaz). */
export function tahsilatlariEkle(liste: (Omit<Tahsilat, 'id' | 'olusturma' | 'aciklama' | 'kaynak'> & { aciklama?: string; kaynak?: Tahsilat['kaynak'] })[]) {
  return sirala(async () => {
    const f = await finansOku();
    const mevcut = new Set(f.tahsilatlar.map(tahsilatAnahtari));
    let eklenen = 0;
    for (const g of liste) {
      const t = TahsilatSema.parse({ ...g, id: randomUUID(), olusturma: simdi() });
      if (mevcut.has(tahsilatAnahtari(t))) continue;
      mevcut.add(tahsilatAnahtari(t));
      f.tahsilatlar.unshift(t);
      eklenen++;
    }
    if (eklenen) {
      f.olaylar.push({ tarih: simdi(), islem: 'tahsilat-eklendi:' + eklenen });
      await kaydet(f);
    }
    return { eklenen, atlanan: liste.length - eklenen };
  });
}
export function tahsilatSil(id: string) {
  return sirala(async () => {
    const f = await finansOku();
    const t = f.tahsilatlar.find((x) => x.id === id);
    if (!t) throw new Error('Tahsilat bulunamadı.');
    if (f.kapaliGunler.some((k) => k.gun === t.tarih)) throw new Error('Bu tahsilat kapatılmış bir güne ait; silinemez.');
    if (aktifKayitlar(f).dagitimlar.some((d) => d.tahsilatId === id)) throw new Error('Bu banka hareketi hakedişlere dağıtılmış. Önce dağıtımları geri alın (ters kayıt), sonra silin.');
    f.tahsilatlar = f.tahsilatlar.filter((x) => x.id !== id);
    f.olaylar.push({ tarih: simdi(), islem: 'tahsilat-silindi:' + id + ':' + t.tarih + ':' + t.tutar });
    await kaydet(f);
  });
}

/* ───────────── Hakediş ↔ banka dağıtımı (bölüm 6.5): çoktan çoğa, ters kayıtlı, fazla dağıtım engelli ───────────── */
const tumBildirimler = (f: Finans) => kanalOdemeBildirimleri(f, '0001-01-01', '9999-12-31');
// Sunucuda üretilen form UUID'si kalıcı kayıt id'sidir. Aynı POST tekrarında
// işlem ikinci kez uygulanmaz. Kontrol koşullu yazmanın HER denemesinde yenilenir.
function mutabakatIslemi(f: Finans, id: string) {
  if (!id || !idGecerli(id)) throw new Error('İşlem kimliği geçersiz. Sayfayı yenileyin.');
  return f.hakedisDagitimlari.find(x => x.id === id) ?? f.hakedisKesintileri.find(x => x.id === id);
}
const islemCakismasi = () => new Error('Bu işlem kimliği kullanılmış. Güncel kayıtları kontrol edin.');

/** Banka hareketinin bir kısmını ya da tamamını bir ödeme bildirimine dağıtır. Denetim ve yazma aynı sıralı işlemde yapılır. */
export function hakedisDagit(g: { islemId: string; bildirim: string; tahsilatId: string; tutar: number; neden?: string }, kaydeden?: string) {
  return sirala(async () => {
    const f = await finansOku();
    const eski = mutabakatIslemi(f, g.islemId);
    if (eski) {
      if (eski.tur === 'dagitim' && eski.bildirim === g.bildirim && eski.tahsilatId === g.tahsilatId
        && eski.tutar === g.tutar && eski.neden === (g.neden?.trim() || undefined)
        && !f.hakedisDagitimlari.some(x => x.tersId === eski.id)) return eski;
      throw islemCakismasi();
    }
    const bildirimler = tumBildirimler(f);
    const hata = dagitimHatasi(f, bildirimler, g);
    if (hata) throw new Error(hata);
    const b = bildirimler.find((x) => bildirimAnahtari(x) === g.bildirim)!;
    const d = HakedisDagitimSema.parse({ id: g.islemId, bildirim: g.bildirim, kanal: b.kanal, tahsilatId: g.tahsilatId, tur: 'dagitim', tutar: g.tutar, neden: g.neden?.trim() || undefined, olusturma: simdi(), kaydeden });
    f.hakedisDagitimlari.push(d);
    f.olaylar.push({ tarih: d.olusturma, islem: `hakedis-dagitim:${d.id}:${g.bildirim}:${g.tahsilatId}:${g.tutar}` });
    await kaydet(f);
    return d;
  });
}
/** Dağıtımı geri alır: kayıt silinmez, aynı tutarda ters kayıt eklenir (gerekçe zorunlu). */
export function hakedisDagitimGeriAl(id: string, neden: string, kaydeden?: string) {
  return sirala(async () => {
    const f = await finansOku();
    const d = f.hakedisDagitimlari.find((x) => x.id === id && x.tur === 'dagitim');
    if (!d) throw new Error('Dağıtım kaydı bulunamadı.');
    if (f.hakedisDagitimlari.some((x) => x.tur === 'ters' && x.tersId === id)) throw new Error('Bu dağıtım zaten geri alınmış.');
    if (neden.trim().length < 3) throw new Error('Geri alma nedenini yazın.');
    const t = HakedisDagitimSema.parse({ id: randomUUID(), bildirim: d.bildirim, kanal: d.kanal, tahsilatId: d.tahsilatId, tur: 'ters', tutar: d.tutar, tersId: d.id, neden: neden.trim(), olusturma: simdi(), kaydeden });
    f.hakedisDagitimlari.push(t);
    f.olaylar.push({ tarih: t.olusturma, islem: `hakedis-dagitim-ters:${d.id}:${d.tutar}` });
    await kaydet(f);
  });
}
/** Ödeme bildiriminden sonra gelen kesintiyi (kargo farkı, ceza, iade kesintisi…) kaydeder. Satış kârını değiştirmez. */
export function hakedisKesintiEkle(g: { islemId: string; bildirim: string; tarih: string; tur: Exclude<HakedisKesinti['tur'], 'ters'>; tutar: number; aciklama: string }, kaydeden?: string) {
  return sirala(async () => {
    const f = await finansOku();
    const eski = mutabakatIslemi(f, g.islemId);
    if (eski) {
      if ('aciklama' in eski && eski.tur === g.tur && eski.bildirim === g.bildirim && eski.tarih === g.tarih
        && eski.tutar === g.tutar && eski.aciklama === g.aciklama.trim().slice(0, 300)
        && !f.hakedisKesintileri.some(x => x.tersId === eski.id)) return;
      throw islemCakismasi();
    }
    const bildirimler = tumBildirimler(f);
    const [b, cakisiyor] = mutabakatOzeti(f, bildirimler).satirlar.filter(x => x.anahtar === g.bildirim);
    if (!b || cakisiyor) throw new Error('Ödeme bildirimi bulunamadı veya kimliği tekil değil.');
    if (!gecerliGun(g.tarih) || g.tarih > finansGunu()) throw new Error('Kesinti tarihi geçersiz.');
    if (!Number.isSafeInteger(g.tutar) || g.tutar <= 0 || g.tutar > b.kalan)
      throw new Error('Kesinti sıfırdan büyük olmalı ve bildirimin açık tutarını aşmamalı.');
    const k = HakedisKesintiSema.parse({ id: g.islemId, bildirim: g.bildirim, kanal: b.kanal, tarih: g.tarih, tur: g.tur, tutar: g.tutar, aciklama: g.aciklama.trim().slice(0, 300), olusturma: simdi(), kaydeden });
    f.hakedisKesintileri.push(k);
    f.olaylar.push({ tarih: k.olusturma, islem: `hakedis-kesinti:${k.id}:${g.bildirim}:${g.tur}:${g.tutar}` });
    await kaydet(f);
  });
}
/** Sonradan kesintiyi ters kayıtla geri alır (silmez). */
export function hakedisKesintiGeriAl(id: string, neden: string, kaydeden?: string) {
  return sirala(async () => {
    const f = await finansOku();
    const k = f.hakedisKesintileri.find((x) => x.id === id && x.tur !== 'ters');
    if (!k) throw new Error('Kesinti kaydı bulunamadı.');
    if (f.hakedisKesintileri.some((x) => x.tur === 'ters' && x.tersId === id)) throw new Error('Bu kesinti zaten geri alınmış.');
    if (neden.trim().length < 3) throw new Error('Geri alma nedenini yazın.');
    const t = HakedisKesintiSema.parse({ id: randomUUID(), bildirim: k.bildirim, kanal: k.kanal, tarih: k.tarih, tur: 'ters', tutar: k.tutar, aciklama: neden.trim(), tersId: k.id, olusturma: simdi(), kaydeden });
    f.hakedisKesintileri.push(t);
    f.olaylar.push({ tarih: t.olusturma, islem: `hakedis-kesinti-ters:${k.id}:${k.tutar}` });
    await kaydet(f);
  });
}

/** Günü kapatır: o anki gün sonu rakamları saklanır. Kapanıştan sonra gelen kayıtlar silinmez, gün "revize" görünür. */
export function gunKapat(gun: string, ozet: Record<string, number>, not?: string) {
  return sirala(async () => {
    const f = await finansOku();
    if (f.kapaliGunler.some((k) => k.gun === gun)) throw new Error('Bu gün zaten kapatıldı.');
    const k = GunKapanisiSema.parse({ gun, kapanis: simdi(), ozet, not: not?.trim() || undefined });
    f.kapaliGunler.push(k);
    f.kapaliGunler.sort((a, b) => b.gun.localeCompare(a.gun));
    f.olaylar.push({ tarih: k.kapanis, islem: 'gun-kapatildi:' + gun });
    await kaydet(f);
    return k;
  });
}
/** Revize günün yeni rakamlarını onaylar (eski kapanış rakamları olay kaydında kalır). */
export function gunRevizeOnayla(gun: string, ozet: Record<string, number>) {
  return sirala(async () => {
    const f = await finansOku();
    const k = f.kapaliGunler.find((x) => x.gun === gun);
    if (!k) throw new Error('Gün kapatılmamış.');
    f.olaylar.push({ tarih: simdi(), islem: 'gun-revize:' + gun + ':' + JSON.stringify(k.ozet) });
    k.ozet = ozet;
    k.kapanis = simdi();
    await kaydet(f);
  });
}
/** Trendyol kargo faturası detayını kaydeder (aynı seri no bir kez; yeniden çekilirse üzerine yazılır, mükerrer gider oluşmaz). */
export function tyKargoFaturasiKaydet(seriNo: string, kayit: Finans['tyKargoFaturalari'][string]) {
  return sirala(async () => {
    const f = await finansOku();
    f.tyKargoFaturalari[seriNo.slice(0, 120)] = kayit;
    f.olaylar.push({ tarih: simdi(), islem: 'ty-kargo-faturasi:' + seriNo.slice(0, 60) });
    await kaydet(f);
  });
}

/**
 * Ürünün kargo ve paketleme ayarlarını kaydeder (desi, desi dayanağı, paket ölçüsü, paketleme). Paketleme değişirse
 * "bu andan itibaren geçerli" geçmiş kaydı eklenir: eski satışların kârı değişmez.
 */
export function urunKargoPaketKaydet(urunId: string, varsayilan: Pick<HbUrunAyar, 'kategori' | 'kdv'>, degisim: Partial<Pick<HbUrunAyar, 'desi' | 'desiKaynak' | 'paketOlcu' | 'paketleme' | 'paketDetay'>>, kaydeden?: string) {
  if (!/^[a-z0-9-]{1,80}$/.test(urunId)) throw new Error('Ürün bulunamadı.');
  return sirala(async () => {
    const f = await finansOku();
    const onceki = f.hbUrunler[urunId];
    const yeni = HbUrunAyarSema.parse({ ...(onceki ?? varsayilan), ...degisim });
    for (const a of ['desi', 'desiKaynak', 'paketOlcu', 'paketleme', 'paketDetay'] as const) if (a in degisim && degisim[a] === undefined) delete yeni[a];
    f.hbUrunler[urunId] = yeni;
    if ('paketleme' in degisim && onceki?.paketleme !== yeni.paketleme) {
      const gecmis = f.paketlemeGecmisi[urunId] ?? (f.paketlemeGecmisi[urunId] = []);
      gecmis.push({ an: simdi(), tutar: yeni.paketleme ?? null, ...(kaydeden ? { kaydeden: kaydeden.slice(0, 60) } : {}) });
    }
    f.olaylar.push({ tarih: simdi(), islem: 'urun-kargo-paket:' + urunId });
    await kaydet(f);
  });
}

/**
 * Paketleme ekranından toplu kayıt (06.12.2026): birden çok ürünün standart paketleme maliyeti (KDV dahil kuruş; null = sil)
 * ve isteğe bağlı ambalaj birim fiyatları TEK kayıtta yazılır. Yalnız değişen ürünler için "bu andan itibaren geçerli" geçmiş
 * kaydı eklenir (urunKargoPaketKaydet ile aynı kural). Ürün kaydı yoksa `varsayilan` (kategori/KDV) ile açılır.
 * Dönen: değişen ürün sayısı.
 */
export function paketlemeTopluKaydet(
  degisimler: { urunId: string; paketleme: number | null; varsayilan: Pick<HbUrunAyar, 'kategori' | 'kdv'> }[],
  ambalaj?: Partial<OnMuhasebeAyar['ambalajFiyatlari']>, kaydeden?: string,
): Promise<number> {
  for (const d of degisimler) {
    if (!/^[a-z0-9-]{1,80}$/.test(d.urunId)) throw new Error('Ürün bulunamadı.');
    if (d.paketleme !== null && !(Number.isSafeInteger(d.paketleme) && d.paketleme >= 0 && d.paketleme <= 500_000)) throw new Error('Paketleme 0 ile 5.000 TL arasında olmalı.');
  }
  return sirala(async () => {
    const f = await finansOku();
    const an = simdi();
    let sayi = 0;
    for (const d of degisimler) {
      const onceki = f.hbUrunler[d.urunId];
      if ((onceki?.paketleme ?? null) === d.paketleme) continue;
      const yeni = HbUrunAyarSema.parse({ ...(onceki ?? d.varsayilan), ...(d.paketleme === null ? {} : { paketleme: d.paketleme }) });
      if (d.paketleme === null) delete yeni.paketleme;
      f.hbUrunler[d.urunId] = yeni;
      (f.paketlemeGecmisi[d.urunId] ??= []).push({ an, tutar: d.paketleme, ...(kaydeden ? { kaydeden: kaydeden.slice(0, 60) } : {}) });
      sayi++;
    }
    let ambalajDegisti = false;
    if (ambalaj) {
      const yeniAmbalaj = OnMuhasebeAyarSema.shape.ambalajFiyatlari.parse({ ...f.onMuhasebe.ambalajFiyatlari, ...ambalaj });
      ambalajDegisti = JSON.stringify(yeniAmbalaj) !== JSON.stringify(f.onMuhasebe.ambalajFiyatlari);
      f.onMuhasebe.ambalajFiyatlari = yeniAmbalaj;
    }
    if (!sayi && !ambalajDegisti) return 0;
    f.olaylar.push({ tarih: an, islem: `paketleme-toplu:${sayi}${ambalajDegisti ? '+ambalaj' : ''}` });
    await kaydet(f);
    return sayi;
  });
}

/** Siparişin gerçekleşen paketleme maliyetini düzeltir (KDV dahil kuruş); undefined = düzeltmeyi kaldır, ürün standardına dön. */
export function siparisPaketlemeKaydet(anahtar: string, tutar: number | undefined, not?: string, kaydeden?: string) {
  return sirala(async () => {
    const f = await finansOku();
    const k = anahtar.slice(0, 120);
    if (tutar === undefined) delete f.siparisPaketleme[k];
    else f.siparisPaketleme[k] = { tutar, an: simdi(), ...(not ? { not: not.slice(0, 300) } : {}), ...(kaydeden ? { kaydeden: kaydeden.slice(0, 60) } : {}) };
    f.olaylar.push({ tarih: simdi(), islem: 'siparis-paketleme:' + k });
    await kaydet(f);
  });
}

export function kampanyaKaydet(girdi: Omit<Kampanya, 'olusturma'>) {
  return sirala(async () => {
    const f = await finansOku();
    const eski = f.kampanyalar.find((x) => x.id === girdi.id);
    const kayit = KampanyaSema.parse({ ...girdi, olusturma: eski?.olusturma ?? simdi() });
    if (eski) f.kampanyalar[f.kampanyalar.indexOf(eski)] = kayit;
    else {
      if (f.kampanyalar.length >= 1000) throw new Error('En fazla 1.000 kampanya saklanır; bitmiş olanları silin.');
      f.kampanyalar.push(kayit);
    }
    f.olaylar.push({ tarih: simdi(), islem: `kampanya-${eski ? 'degisti' : 'eklendi'}:${kayit.kanal}:${kayit.id}` });
    await kaydet(f);
    return kayit;
  });
}
export function kampanyaSil(id: string) {
  return sirala(async () => {
    const f = await finansOku();
    if (!f.kampanyalar.some((x) => x.id === id)) throw new Error('Kampanya bulunamadı.');
    f.kampanyalar = f.kampanyalar.filter((x) => x.id !== id);
    f.olaylar.push({ tarih: simdi(), islem: `kampanya-silindi:${id}` });
    await kaydet(f);
  });
}

export function paytrIslemKaydet(siparisNo: string, islem: PaytrIslem) {
  return sirala(async () => {
    const f = await finansOku();
    f.paytrIslemleri[siparisNo] = PaytrIslemSema.parse(islem);
    await kaydet(f);
  });
}

/** Kart iadesini PayTR isteğinden önce kayda açar. Aynı `id` varsa var olanı döner (`yeni: false` → istek gönderilmez). */
export function kartIadesiAc(g: Omit<KartIadesi, 'durum' | 'tarih'>, odenen: number) {
  return sirala(async () => {
    const f = await finansOku();
    const onceki = f.kartIadeleri.find((x) => x.id === g.id);
    if (onceki) return { kayit: onceki, yeni: false };
    const bu = f.kartIadeleri.filter((x) => x.siparisNo === g.siparisNo && x.durum !== 'reddedildi');
    if (bu.some((x) => x.durum !== 'tamam')) throw new Error('Bu siparişte sonucu belirsiz bir iade var. Önce PayTR’den sorgulayın.');
    const kalan = odenen - bu.reduce((t, x) => t + x.tutar, 0);
    if (g.tutar > kalan) throw new Error(`İade edilebilir tutar ${(Math.max(0, kalan) / 100).toFixed(2).replace('.', ',')} TL.`);
    const kayit = KartIadesiSema.parse({ ...g, durum: 'bekliyor', tarih: simdi() });
    f.kartIadeleri.push(kayit);
    f.olaylar.push({ tarih: kayit.tarih, islem: `kart-iade-baslatildi:${g.siparisNo}:${g.tutar}` });
    await kaydet(f);
    return { kayit, yeni: true };
  });
}
/** Sonucu yazar; kesinleşmiş (tamam/reddedildi) kayıt değiştirilmez. */
export function kartIadesiSonuclandir(id: string, durum: KartIadesi['durum'], hata?: string): Promise<KartIadesi> {
  return sirala(async () => {
    const f = await finansOku();
    const x = f.kartIadeleri.find((k) => k.id === id);
    if (!x) throw new Error('İade kaydı bulunamadı.');
    if (x.durum === 'tamam' || x.durum === 'reddedildi') return x;
    x.durum = durum;
    x.sonuc = simdi();
    if (hata) x.hata = hata.slice(0, 300); else delete x.hata;
    f.olaylar.push({ tarih: x.sonuc, islem: `kart-iade-${durum}:${x.siparisNo}:${x.tutar}` });
    await kaydet(f);
    return x;
  });
}

export function onMuhasebeAyarKaydet(ayar: Partial<OnMuhasebeAyar>) {
  return sirala(async () => {
    const f = await finansOku();
    f.onMuhasebe = OnMuhasebeAyarSema.parse({ ...f.onMuhasebe, ...ayar });
    f.olaylar.push({ tarih: simdi(), islem: 'on-muhasebe-ayar' });
    await kaydet(f);
  });
}

/**
 * GİB aktarım sonucunu kaydeder (tarayıcı eklentisinin portalda oluşturduğu taslak). `ozet` aktarılan onaylı içeriğin özetidir:
 * onay sonradan değiştiyse sonuç yine kaydedilir ama durum "degisti" olarak kalır (portaldaki taslak eski içeriktedir).
 */
export function faturaTaslagiGibSonucu(anahtar: string, sonuc: { durum: 'taslak' | 'belirsiz' | 'mevcut'; ettn?: string; belgeNo?: string; ozet: string; mesaj?: string; kaydeden?: string }) {
  return sirala(async () => {
    const f = await finansOku();
    if (faturasiVar(f, anahtar)) throw new Error('Bu siparişin faturası zaten kayıtlı.');
    const t = f.faturaTaslaklari.find((x) => x.anahtar === anahtar);
    if (!t?.onay) throw new Error('Onaylı taslak bulunamadı; GİB sonucu kaydedilmedi.');
    const tarih = simdi();
    t.gib = { durum: sonuc.durum, tarih, ozet: sonuc.ozet, ...(sonuc.ettn ? { ettn: sonuc.ettn } : {}), ...(sonuc.belgeNo ? { belgeNo: sonuc.belgeNo } : {}), ...(sonuc.mesaj ? { mesaj: sonuc.mesaj.slice(0, 400) } : {}), ...(sonuc.kaydeden ? { kaydeden: sonuc.kaydeden } : {}) };
    f.olaylar.push({ tarih, islem: `fatura-gib-${sonuc.durum}:${anahtar}${sonuc.belgeNo ? ':' + sonuc.belgeNo : ''}` });
    await kaydet(f);
    return t;
  });
}

/** Kargo firması bilgisini kaydeder. Unvan/VKN/vergi dairesi değişirse önceki doğrulama düşer. */
export function tasiyiciKaydet(girdi: Omit<Tasiyici, 'dogrulama' | 'guncelleme'>, dogrulama?: { belge: string; kaydeden?: string }) {
  return sirala(async () => {
    const f = await finansOku();
    const { tasiyiciListesi } = await import('./tasiyici');
    const eski = tasiyiciListesi(f).find((x) => x.kod === girdi.kod);
    const tarih = simdi();
    const ayni = eski && eski.unvan === girdi.unvan && eski.vkn === girdi.vkn && eski.vergiDairesi === girdi.vergiDairesi;
    const kayit = TasiyiciSema.parse({
      ...girdi, guncelleme: tarih,
      ...(dogrulama ? { dogrulama: { tarih, belge: dogrulama.belge, ...(dogrulama.kaydeden ? { kaydeden: dogrulama.kaydeden } : {}) } } : ayni && eski?.dogrulama ? { dogrulama: eski.dogrulama } : {}),
    });
    f.tasiyicilar = [...f.tasiyicilar.filter((x) => x.kod !== kayit.kod), kayit];
    f.olaylar.push({ tarih, islem: `tasiyici-kaydedildi:${kayit.kod}${dogrulama ? ':dogrulandi' : ''}` });
    await kaydet(f);
    return kayit;
  });
}

/**
 * GİB belgesini (doğrulanmış UBL-TR XML) fatura kaydına ekler. Kayıt yoksa oluşturur (numara/tarih/ETTN belgeden).
 * Kayıt varsa numara belgeyle aynı olmalı; yalnız "TY-…/HB-…" geçici numarası belgedeki gerçek numarayla değiştirilir (izli).
 * Doğrulama çağıran tarafta yapılır (lib/faturaBelge.ts belgeDogrula) — burada yalnız mükerrer ve tutarlılık kontrolü.
 */
export function faturaBelgesiKaydet(girdi: {
  kanal: FaturaKaydi['kanal']; kayit: string; siparisNo: string; alici: string; matrah: number; kdv: number; toplam: number;
  no: string; ettn: string; tarih: string; profil?: string; xml: string | Buffer; zip?: Buffer; kaydeden?: string;
  paketNo?: string; arsivle?: boolean; urun?: string; ekUrunSayisi?: number; zipBelgeSayisi?: number; portalPdf?: Buffer; portalHtml?: Buffer;
}) {
  const veri = Buffer.isBuffer(girdi.xml) ? girdi.xml : Buffer.from(girdi.xml, 'utf8');
  const xmlSha256 = createHash('sha256').update(veri).digest('hex');
  const zipSha256 = girdi.zip && createHash('sha256').update(girdi.zip).digest('hex');
  return sirala(async () => {
    const f = await finansOku();
    const no = girdi.no.toUpperCase();
    const ettn = girdi.ettn.toLowerCase();
    const baska = f.faturalar.find((x) => (x.no.toUpperCase() === no || x.ettn?.toLowerCase() === ettn) && (x.iptal || x.kanal !== girdi.kanal || x.kayit !== girdi.kayit));
    if (baska) throw new Error(`Bu belge (${no}) başka bir siparişin (${baska.siparisNo}) faturası olarak kayıtlı.`);
    let k = f.faturalar.find((x) => !x.iptal && x.kanal === girdi.kanal && x.kayit === girdi.kayit);
    const tarihIso = simdi();
    const pdf = k?.ek ? undefined : girdi.portalPdf;
    if (k?.ettn && k.ettn.toLowerCase() !== ettn) throw new Error('Bu siparişin kayıtlı ETTN bilgisi farklı.');
    if (k?.belge) {
      const eskiHash = k.belge.xmlSha256;
      const eskiXml = eskiHash ? undefined : await faturaXmlOku(k.id, k);
      const eskiIleAyni = !eskiXml || eskiXml.equals(veri) || (veri.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])) && eskiXml.equals(veri.subarray(3)));
      if ((eskiHash && eskiHash !== xmlSha256) || !eskiIleAyni) throw new Error('Aynı fatura için farklı XML içeriği kayıtlı.');
      if (eskiHash === xmlSha256 && (!zipSha256 || k.belge.zipSha256) && !pdf && (!girdi.portalHtml || k.belge.portalHtmlSha256)) return k;
    }
    if (k && k.no.toUpperCase() !== no) {
      if (!/^(TY|HB)-/.test(k.no)) throw new Error(`Bu siparişte başka numaralı fatura (${k.no}) kayıtlı.`);
      k.duzeltmeler.push({ tarih: tarihIso, alan: 'no', eski: k.no, yeni: no, neden: 'GİB belgesi (XML) yüklendi', ...(girdi.kaydeden ? { kaydeden: girdi.kaydeden } : {}) });
      k.no = no;
    }
    if (!k) {
      k = faturaKaydiSema.parse({
        id: randomUUID(), kanal: girdi.kanal, kayit: girdi.kayit, siparisNo: girdi.siparisNo, no, tarih: girdi.tarih, alici: girdi.alici.slice(0, 200),
        matrah: girdi.matrah, kdv: girdi.kdv, toplam: girdi.toplam, olusturma: tarihIso, iletim: { durum: 'bekliyor', mesaj: 'GİB belgesi arşivlendi; iletim için fatura PDF’ini ekleyin.' },
      });
      f.faturalar.unshift(k);
    }
    const taslak = f.faturaTaslaklari.find((x) => x.anahtar === girdi.kanal + ':' + girdi.kayit);
    if (taslak?.onay?.icerik) delete taslak.onay.icerik;
    if (taslak?.gib?.durum === 'gonderiliyor') delete taslak.gib;
    await faturaKaynakYaz('xml', xmlSha256, veri);
    const arsivZipHash = k.belge?.zipSha256 ?? zipSha256;
    if (!k.belge?.zipSha256 && zipSha256 && girdi.zip) await faturaKaynakYaz('zip', zipSha256, girdi.zip);
    k.ettn = ettn;
    if (girdi.paketNo) k.paketNo = girdi.paketNo;
    k.tarih = girdi.tarih;
    k.matrah = girdi.matrah;
    k.kdv = girdi.kdv;
    k.toplam = girdi.toplam;
    let portalPdfSha256 = k.belge?.portalPdfSha256;
    if (pdf) {
      portalPdfSha256 = createHash('sha256').update(pdf).digest('hex');
      await faturaKaynakYaz('pdf', portalPdfSha256, pdf);
      k.ek = { ad: 'Fatura-' + no + '.pdf', boyut: pdf.length, tur: 'application/pdf' };
      if (k.iletim.durum === 'bekliyor') {
        k.iletim.mesaj = 'GİB XML’i ve PDF’i arşivde.';
        if (girdi.arsivle === false) delete k.otomatikIletimKapali;
      }
    }
    let portalHtmlSha256 = k.belge?.portalHtmlSha256;
    if (!portalHtmlSha256 && girdi.portalHtml) {
      portalHtmlSha256 = createHash('sha256').update(girdi.portalHtml).digest('hex');
      await faturaKaynakYaz('html', portalHtmlSha256, girdi.portalHtml);
      if (!pdf && !k.ek && k.iletim.durum === 'bekliyor') {
        k.iletim.mesaj = 'GİB XML’i ve fatura görüntüsü arşivde.';
        if (girdi.arsivle === false) delete k.otomatikIletimKapali;
      }
    }
    if (girdi.arsivle !== undefined && (girdi.arsivle || !(portalPdfSha256 || portalHtmlSha256)) && !k.iletim.istendi) k.otomatikIletimKapali = true;
    k.belge = { ...(girdi.profil ? { profil: girdi.profil.slice(0, 40) } : {}), imzali: true,
      dogrulama: k.belge?.dogrulama ?? tarihIso, xmlBoyut: veri.length, xmlSha256,
      urun: girdi.urun?.slice(0, 180) ?? k.belge?.urun, ekUrunSayisi: girdi.ekUrunSayisi ?? k.belge?.ekUrunSayisi,
      ...(portalPdfSha256 ? { portalPdfSha256 } : {}),
      ...(portalHtmlSha256 ? { portalHtmlSha256 } : {}),
      ...(arsivZipHash ? { zipSha256: arsivZipHash, zipBelgeSayisi: k.belge?.zipBelgeSayisi ?? girdi.zipBelgeSayisi ?? 1 } : {}), ...(girdi.kaydeden ? { kaydeden: girdi.kaydeden } : {}) };
    f.olaylar.push({ tarih: tarihIso, islem: 'fatura-gib-belgesi:' + k.kanal + ':' + k.siparisNo + ':' + no });
    await kaydet(f);
    return k;
  });
}

/** Kayıtlı GİB XML'i (yalnız panelden, oturum açmış kullanıcıya) */
async function faturaKaynakYaz(tur: 'xml' | 'zip' | 'pdf' | 'html', hash: string, veri: Buffer) {
  const klasor = faturaKaynakKlasoru(tur);
  if (supabaseIstemci()) await bulutYaz(`_finans/${klasor}/${hash}`, veri, tur === 'xml' ? 'application/xml' : tur === 'html' ? 'text/html' : 'application/' + tur);
  else await yaz(path.join(kok, klasor, hash), veri);
}

async function faturaKaynakOku(tur: 'xml' | 'zip' | 'pdf' | 'html', hash: string) {
  const klasor = faturaKaynakKlasoru(tur);
  const veri = supabaseIstemci() ? await bulutOku(`_finans/${klasor}/${hash}`) : await fs.readFile(path.join(kok, klasor, hash)).catch(() => undefined);
  if (veri && createHash('sha256').update(veri).digest('hex') !== hash) throw new Error('Arşiv dosyası bütünlük kontrolünden geçemedi.');
  return veri;
}

export async function faturaXmlOku(id: string, kayit?: FaturaKaydi): Promise<Buffer | undefined> {
  if (!idGecerli(id)) return undefined;
  const k = kayit ?? (await finansOku()).faturalar.find((x) => x.id === id);
  if (!k?.belge) return undefined;
  if (k.belge.xmlSha256) return faturaKaynakOku('xml', k.belge.xmlSha256);
  return (await fs.readFile(yol(path.join(kok, 'fatura-xml'), id)).catch(() => undefined)) ?? bulutOku(bulutFaturaXml(id));
}

export async function faturaOrijinalZipOku(k: FaturaKaydi): Promise<Buffer | undefined> {
  if (k.belge?.zipSha256) return faturaKaynakOku('zip', k.belge.zipSha256);
}

/** GİB'in fatura görüntüsü (HTML). Yalnız arşivlenmiş, bütünlüğü doğrulanan dosya döner. */
export async function faturaGibHtmlOku(k: FaturaKaydi): Promise<Buffer | undefined> {
  if (k.belge?.portalHtmlSha256) return faturaKaynakOku('html', k.belge.portalHtmlSha256);
}

export function faturaAyarKaydet(ayar: { efaturaKullanicisi?: boolean; saticiVkn?: string; saticiUnvan?: string; saticiVergiDairesi?: string }) {
  return sirala(async () => {
    const f = await finansOku();
    f.faturaAyar = {
      ...(ayar.efaturaKullanicisi === undefined ? {} : { efaturaKullanicisi: ayar.efaturaKullanicisi }), ...(ayar.saticiVkn ? { saticiVkn: ayar.saticiVkn } : {}),
      ...(ayar.saticiUnvan?.trim() ? { saticiUnvan: ayar.saticiUnvan.trim().slice(0, 200) } : {}),
      ...(ayar.saticiVergiDairesi?.trim() ? { saticiVergiDairesi: ayar.saticiVergiDairesi.trim().slice(0, 120) } : {}),
    };
    f.olaylar.push({ tarih: simdi(), islem: 'fatura-ayar-guncellendi' });
    await kaydet(f);
    return f.faturaAyar;
  });
}

/** Kesilmiş faturaya iade/iptal için düzenlenen resmî belgeyi kaydeder (fatura silinmez, değiştirilmez; iz kalır). */
export function faturaIadeKaydet(id: string, girdi: Omit<FaturaKaydi['iadeIslemleri'][number], 'tarih'>) {
  if (!idGecerli(id)) throw new Error('Fatura bulunamadı.');
  const belgeNo = girdi.belgeNo?.trim().slice(0, 60) || undefined;
  const belgeAnahtari = (no?: string) => no?.trim().normalize('NFKC').toUpperCase();
  if (girdi.islemId && !idGecerli(girdi.islemId)) throw new Error('İade formunu yenileyip tekrar deneyin.');
  return sirala(async () => {
    const f = await finansOku();
    const k = f.faturalar.find((x) => x.id === id && !x.iptal);
    if (!k) throw new Error('Geçerli fatura kaydı bulunamadı.');
    const onceki = k.iadeIslemleri.find((x) => (girdi.islemId && x.islemId === girdi.islemId)
      || (belgeNo && belgeAnahtari(x.belgeNo) === belgeAnahtari(belgeNo)));
    if (onceki) {
      if (onceki.tur === girdi.tur && onceki.yontem === girdi.yontem && onceki.tutar === girdi.tutar
        && onceki.belgeTarihi === girdi.belgeTarihi && onceki.kdv === girdi.kdv
        && belgeAnahtari(onceki.belgeNo) === belgeAnahtari(belgeNo)) return k;
      throw new Error('Bu belge veya işlem zaten farklı bilgilerle kaydedildi.');
    }
    if (k.iadeIslemleri.length >= 50) throw new Error('Bu faturaya daha fazla iade belgesi eklenemez.');
    if (k.iadeIslemleri.some((x) => x.tur === 'tam')) throw new Error('Bu fatura için tam iade belgesi zaten kayıtlı.');
    const kalan = k.toplam - k.iadeIslemleri.reduce((toplam, x) => toplam + (x.tutar ?? 0), 0);
    const kayitliKdv = k.iadeIslemleri.reduce((toplam, x) => toplam + (x.kdv ?? 0), 0);
    const tutar = girdi.tutar ?? (girdi.tur === 'tam' ? kalan : undefined);
    if (tutar === undefined || !Number.isSafeInteger(tutar) || tutar <= 0 || tutar > kalan) {
      throw new Error('İade tutarı sıfırdan büyük olmalı ve fatura toplamından kalan tutarı aşamaz.');
    }
    if (girdi.tur === 'tam' && tutar !== kalan) throw new Error('Tam iade, faturadan kalan tutarın tamamını kapsamalı.');
    if (girdi.belgeTarihi && (!gecerliGun(girdi.belgeTarihi) || girdi.belgeTarihi < k.tarih || girdi.belgeTarihi > finansGunu())) {
      throw new Error('İade belgesi tarihini fatura tarihi ile bugün arasında seçin.');
    }
    if (girdi.kdv !== undefined && (!belgeNo || !girdi.belgeTarihi || !Number.isSafeInteger(girdi.kdv)
      || girdi.kdv < 0 || girdi.kdv > tutar || girdi.kdv + kayitliKdv > k.kdv)) {
      throw new Error('KDV için belge no, gerçek belge tarihi ve faturayı aşmayan KDV tutarı gerekir.');
    }
    const tarih = simdi();
    k.iadeIslemleri.push({ ...girdi, tarih, belgeNo, not: girdi.not?.trim().slice(0, 300) || undefined });
    f.olaylar.push({ tarih, islem: `fatura-iade-belgesi:${k.id}:${girdi.yontem}` });
    await kaydet(f);
    return k;
  });
}

/**
 * GİB'de imzasız kalan taslağın portaldan silindiğini (ya da hiç oluşmadığını) kaydeder: iptal edilen sipariş, sonucu belirsiz aktarım,
 * değerleri tutmayan taslak. Durum "silindi" olunca onaylı taslak yeniden aktarılabilir (QA-04: belirsiz aktarımın çıkmaz yolu kapatıldı).
 */
export function faturaTaslagiGibSilindi(anahtar: string, kaydeden?: string) {
  return sirala(async () => {
    const f = await finansOku();
    const t = f.faturaTaslaklari.find((x) => x.anahtar === anahtar);
    if (!t?.gib) throw new Error('GİB taslağı kaydı bulunamadı.');
    if (faturasiVar(f, anahtar)) throw new Error('Bu siparişin faturası kayıtlı (imzalanmış belge); GİB taslağı silinmiş sayılamaz. Gerekiyorsa iade/iptal belgesi düzenleyin.');
    t.gib = { ...t.gib, durum: 'silindi', tarih: simdi(), ...(kaydeden ? { kaydeden } : {}) };
    f.olaylar.push({ tarih: t.gib.tarih, islem: 'fatura-gib-taslagi-silindi:' + anahtar });
    await kaydet(f);
    return t;
  });
}

/**
 * Eklenti GİB'e aktarmadan hemen önce çağırır: onay hâlâ geçerli mi (özet aynı, fatura yok) ve aynı sipariş başka bir sekme/cihazdan
 * GİB'e gönderildi mi? Geçerliyse "gönderiliyor" kaydı yazılır (tüm cihazlarda görünür). `zorla`: kullanıcı portalda kontrol edip
 * yeniden göndermeyi seçti (eklenti yine de portalda aynı sipariş için belge arar).
 */
export function faturaTaslagiGibBaslat(anahtar: string, ozet: string, zorla: boolean, kaydeden?: string): Promise<{ tamam: boolean; neden?: string }> {
  return sirala(async () => {
    const f = await finansOku();
    if (faturasiVar(f, anahtar)) return { tamam: false, neden: 'Bu siparişin faturası zaten kayıtlı; GİB’e yeniden aktarılmaz.' };
    const t = f.faturaTaslaklari.find((x) => x.anahtar === anahtar);
    if (!t?.onay || t.onay.ozet !== ozet || !t.onay.icerik) return { tamam: false, neden: 'Sipariş bilgisi değişti. Sayfayı yenileyip GİB’e Aktar düğmesine yeniden basın.' };
    const g = t.gib;
    // 07.12: onay sonradan değiştiyse (ör. alıcı adı düzeltildi) portalda ESKİ içerikli taslak hâlâ durur; eklentinin mükerrer araması
    // adı değişmiş belgeyi bulamayabilir. Bu yüzden önceki taslak/belge "portalda silindi" kaydedilmeden yenisi gönderilmez.
    if (g && g.ozet !== ozet && !zorla && (g.durum === 'taslak' || g.durum === 'mevcut' || g.durum === 'belirsiz' || g.durum === 'gonderiliyor')) {
      return { tamam: false, neden: `Bu sipariş için GİB’de önceki onaydan kalma veya sonucu dönmemiş bir taslak var (${g.belgeNo ?? g.ettn ?? '—'}). Önce portalda kontrol edip varsa eski taslağı silin, Faturalar sayfasında “portalda silindi” olarak işaretleyin; ardından yeniden aktarın.` };
    }
    if (g && g.ozet === ozet && !zorla) {
      if (g.durum === 'gonderiliyor') return { tamam: false, neden: `Bu sipariş ${new Date(g.tarih).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul', dateStyle: 'short', timeStyle: 'short' })}’te başka bir sekme ya da cihazdan GİB’e gönderildi ancak sonucu panele dönmedi. Portalda “Düzenlenen Belgeler”e bakın; taslak yoksa “portalda taslak yok / sildim” kaydedin ya da “yine de gönder” seçeneğini kullanın.` };
      if (g.durum === 'taslak' || g.durum === 'mevcut') return { tamam: false, neden: `Bu sipariş için GİB’de zaten belge var (${g.belgeNo ?? g.ettn ?? '—'}). Yeniden aktarılmadı.` };
      // QA-04: sonucu belirsiz aktarım (yanıt kopmuş ya da portaldaki değerler paketle uyuşmamış) portalda bakılmadan yeniden gönderilmez
      if (g.durum === 'belirsiz') return { tamam: false, neden: `Önceki aktarımın sonucu belirsiz${g.belgeNo ? ` (portalda ${g.belgeNo})` : ''}. GİB portalında “Düzenlenen Belgeler”e bakın; taslak yoksa ya da hatalı taslağı sildiyseniz Faturalar ekranında “Portalda taslak yok / sildim”i kaydedin.` };
    }
    const tarih = simdi();
    t.gib = { durum: 'gonderiliyor', tarih, ozet, ...(kaydeden ? { kaydeden } : {}) };
    f.olaylar.push({ tarih, islem: 'fatura-gib-gonderiliyor:' + anahtar + (zorla ? ':zorla' : '') });
    await kaydet(f);
    return { tamam: true };
  });
}

export type FiyatOnayKaydi = Omit<Finans['fiyatOnaylari'][number], 'an'>;
/**
 * Bilerek onaylanan zararına / başabaş altı / büyük düşüşlü fiyatların geçmişi (OPT-01): fiyat kilidi gerekçeyle aşılınca
 * her ürün-kanal için bir kayıt yazılır. Kayıtlar silinmez; en yeni 2.000 kayıt tutulur.
 */
export function fiyatOnaylariniKaydet(kayitlar: FiyatOnayKaydi[]) {
  if (!kayitlar.length) return Promise.resolve();
  return sirala(async () => {
    const f = await finansOku();
    const an = simdi();
    f.fiyatOnaylari.push(...kayitlar.map((x) => ({ ...x, an, gerekce: x.gerekce.slice(0, 300), ad: x.ad.slice(0, 200), ...(x.kaydeden ? { kaydeden: x.kaydeden.slice(0, 60) } : {}) })));
    if (f.fiyatOnaylari.length > 2000) f.fiyatOnaylari.splice(0, f.fiyatOnaylari.length - 2000);
    f.olaylar.push({ tarih: an, islem: `fiyat-onayi:${kayitlar.length}` });
    await kaydet(f);
  });
}
