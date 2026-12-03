import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { cakismaHatasi, magazaOku, siparisleriOku, supabaseIstemci, VERI_KOKU } from './depo';
import { AlisFaturasiSema, GunKapanisiSema, KampanyaSema, KartIadesiSema, PaytrIslemSema, type Kampanya, type KartIadesi, type PaytrIslem, OnMuhasebeAyarSema, TahsilatSema, TedarikciOdemesiSema, TedarikciSema, type AlisFaturasi, type AlisKalemi, type OnMuhasebeAyar, type Tahsilat, type TedarikciOdemesi, BELGE_SABLON_SURUMU, FINANS_SEMA_SURUMU, BelgeAyarSema, FinansSema, faturaKaydiSema, type FaturaKaydi, HbAyarSema, HbUrunAyarSema, belgeGecerli, giderSema, type Belge, type BelgeAyarlari, type BelgeTuru, type Finans, type Gider, type HbAyar, type HbKayit, type HbPerformans, type HbUrunAyar, type TrendyolParcasi, type TrendyolSatiri, ESKI_MALIYET_BASLANGICI, finansGunu, maliyetBul } from './finans';
import { hbKategori } from './hepsiburadaTarife';
import { logoDataUri, svgdenPdf, svgdenPng } from './finansPdf';
import { A4, siparisBelgesiSvg, type SaticiBilgisi } from './belgeSablon';
import type { Siparis } from './sema';
import { bosYasalBilgi } from './yonetimSite';
import { trendyolBirlestir } from './trendyolFinans';
import { alisToplamla, birimMaliyetler, mukerrerAlis, ortalamaMaliyet } from './onMuhasebe';

const kok = path.join(VERI_KOKU, 'finans');
const kayit = path.join(kok, 'kayitlar.json');
const arsiv = path.join(kok, 'belgeler');
const giderDosyalari = path.join(kok, 'gider-ekleri');
const BULUT_KAYIT = '_finans/kayitlar.json';
const bulutBelge = (id: string) => `_finans/belgeler/${id}`;
const bulutGiderEki = (id: string) => `_finans/gider-ekleri/${id}`;
const bulutFatura = (id: string) => `_finans/faturalar/${id}`;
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

export async function finansOku(): Promise<Finans> {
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
    Object.assign(g, giderSema.pick({ tarih: true, tutar: true, kategori: true, not: true, kdv: true, odeme: true }).parse(girdi));
    if (girdi.kdv === undefined) delete g.kdv;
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
        if (kaynak?.servis !== 'otherfinancials' || kaynak.durum !== 'islendi') continue;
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
    f.hbUrunler[urunId] = HbUrunAyarSema.parse(ayar);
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
export async function maliyetGecerlilikDuzelt(
  urunId: string,
  girdi: { gecerlilik: string; maliyet: number; gerekce: string; kaydeden?: string; belgeId?: string },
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
  girdi: Omit<FaturaKaydi, 'id' | 'olusturma' | 'ek' | 'iletim' | 'iptal' | 'duzeltmeler'> & { duzeltmeler?: FaturaKaydi['duzeltmeler'] },
  dosya?: File,
) {
  return sirala(async () => {
    const f = await finansOku();
    if (f.faturalar.some((x) => !x.iptal && x.kanal === girdi.kanal && x.kayit === girdi.kayit)) throw new Error('Bu siparişin faturası zaten kayıtlı. Yenisini kesecekseniz önce eskisini iptal edin.');
    if (f.faturalar.some((x) => !x.iptal && x.no.toUpperCase() === girdi.no.toUpperCase())) throw new Error('Bu fatura numarası başka bir siparişte kayıtlı.');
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
    await kaydet(f);
    return { kayit, ek };
  });
}
export async function faturaEki(id: string) {
  if (!idGecerli(id)) return undefined;
  const k = (await finansOku()).faturalar.find((x) => x.id === id);
  if (!k?.ek) return undefined;
  let veri: Buffer | undefined = await fs.readFile(yol(faturaDosyalari, id)).catch(() => undefined);
  if (!veri) {
    veri = await bulutOku(bulutFatura(id));
    if (veri) await yaz(yol(faturaDosyalari, id), veri).catch(() => undefined);
  }
  return veri ? { kayit: k, veri } : undefined;
}
/**
 * Belge / gider eki / fatura dosyasını finans kaydını yeniden okumadan getirir (toplu arşiv ve yedek için).
 * Kaydın varlığı ve geçerliliği çağıran tarafta, zaten okunmuş finans nesnesinden kontrol edilir
 * (eskiden her dosya için finans kaydı baştan okunuyordu — denetim AUD-021).
 */
export async function ekDosyasiOku(tur: 'belge' | 'gider' | 'fatura' | 'alis', id: string): Promise<Buffer | undefined> {
  if (!idGecerli(id)) return undefined;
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
    if (k.no !== eskiNo && k.duzeltmeler.length === eskiSayi) {
      if (!/^(TY|HB)-/.test(eskiNo) && neden.length < 3) throw new Error('Kayıtlı fatura numarasını değiştirmenin nedenini yazın.');
      k.duzeltmeler.push({ tarih: simdiIso, alan: 'no', eski: eskiNo, yeni: k.no, neden: neden || 'İlk gerçek numara girildi', ...(meta?.kaydeden ? { kaydeden: meta.kaydeden } : {}) });
    }
    if (!eskiIptal && k.iptal && k.duzeltmeler.length === eskiSayi) {
      k.duzeltmeler.push({ tarih: simdiIso, alan: 'iptal', eski: 'geçerli', yeni: 'iptal', neden: neden || 'Nedeni yazılmadı', ...(meta?.kaydeden ? { kaydeden: meta.kaydeden } : {}) });
    }
    f.olaylar.push({ tarih: simdiIso, islem: 'fatura-guncellendi:' + id });
    await kaydet(f);
    return k;
  });
}

/** Kayıtlı bir faturaya sonradan PDF/görsel dosyası ekler veya mevcut dosyayı günceller. */
export function faturaDosyaKaydet(id: string, dosya: File) {
  if (!idGecerli(id)) throw new Error('Fatura bulunamadı.');
  return sirala(async () => {
    const f = await finansOku();
    const k = f.faturalar.find((x) => x.id === id && !x.iptal);
    if (!k) throw new Error('Fatura bulunamadı.');
    const ek = await ekHazirla(dosya);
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

export function tedarikciOdemesiEkle(girdi: Omit<TedarikciOdemesi, 'id' | 'olusturma'>) {
  return sirala(async () => {
    const f = await finansOku();
    if (!f.tedarikciler.some((t) => t.id === girdi.tedarikciId)) throw new Error('Tedarikçi bulunamadı.');
    if (girdi.faturaId && !f.alisFaturalari.some((x) => x.id === girdi.faturaId && x.tedarikciId === girdi.tedarikciId)) throw new Error('Fatura bu tedarikçiye ait değil.');
    const o = TedarikciOdemesiSema.parse({ ...girdi, id: randomUUID(), olusturma: simdi() });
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
    f.olaylar.push({ tarih: simdi(), islem: 'tedarikci-odemesi-silindi:' + id + ':' + o.tarih + ':' + o.tutar });
    await kaydet(f);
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
    f.tahsilatlar = f.tahsilatlar.filter((x) => x.id !== id);
    f.olaylar.push({ tarih: simdi(), islem: 'tahsilat-silindi:' + id + ':' + t.tarih + ':' + t.tutar });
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
