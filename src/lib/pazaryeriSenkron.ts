import { SET_ON, setAnahtari, setSatilabilir } from './setKalem';
import { randomUUID } from 'node:crypto';
import { arkaPlanda } from './arkaPlan';
import { DogrulamaHatasi, magazaGuncelle, magazaOku, siparisleriOku, supabaseIstemci, webAyrilanAdetleri } from './depo';
import { eslesmeyenVar, fazlaSatisVar, ilanKaydi, kaldirilanlariAyir, KANALLAR, KANAL_LISTESI, kanalHedefFiyati, kanalHedefStok, kanalUrunHedefStok, testKaydiMi, type EnvanterAyarlari, type Kanal, type KanalAyari } from './pazaryeri';
import {
  kanalSiparisAl, kanalStokGonder, kanalStokOku, kanalStokSonucu, otomatikStokYazmaAcik, pazaryeriApiDurumu, pazaryeriApiNedeni,
  PazaryeriApiHatasi, pazaryeriOrtam, type StokKalemi,
} from './pazaryeriApi';
import { envanterAyarlariGuncelle, envanterAyarlariOku, pazaryeriAktar, pazaryeriSiparisleriOku } from './pazaryeriDepo';
import { otomasyonOzetineEkle, otomatikIsler } from './otomasyon';
import { disFiyatMesaji, kanalFiyatiniYaz } from './kanalFiyat';
import { disStokPlani, disStokPolitikasiUygula, disStokYeniToplam, type DisStokKarari } from './kanalDisDegisim';
import { bildirimBasarisiz, bildirimIslendi } from './kanalBildirim';

type KanalSonucu = { siparis?: number; stok?: number; hata?: string; stokHata?: string };
type SenkronSonucu = { durum: 'tamam' | 'bekliyor' | 'kapali' | 'hata'; kanallar: Partial<Record<Kanal, KanalSonucu>>; otomasyon?: string[] };
type BekleyenStok = NonNullable<KanalAyari['bekleyenStok']>;
const GUN = 86400_000;
const GONDERIM_BEKLENIYOR = 'gonderim-bekleniyor';
const TAZELIK = 3 * 60_000;

function hataMesaji(e: unknown) {
  if (e instanceof PazaryeriApiHatasi) return e.message;
  if (e instanceof DogrulamaHatasi) return e.hatalar[0] ?? 'Senkronizasyon doğrulanamadı.';
  return 'Senkronizasyon işlemi tamamlanamadı. Veritabanı bağlantısını ve envanter ayarlarını kontrol edin.';
}

function kanalAyariYaz(kanal: Kanal, degistir: (a: KanalAyari) => void) {
  return envanterAyarlariGuncelle((a) => degistir(a.kanallar[kanal]));
}

/** `not` verilirse bilgi notu da güncellenir (kırmızı uyarı sayılmayan: ör. bağlı barkod kanalda henüz onaylı değil) */
async function stokHatasiYaz(kanal: Kanal, mesaj?: string, not?: string | null) {
  await kanalAyariYaz(kanal, (a) => {
    a.sonStokHata = mesaj;
    if (not !== undefined) a.sonStokNot = not ?? undefined;
  });
}

function cekimBaslangici(kanal: Kanal, a: KanalAyari, bitis: number) {
  const testModu = pazaryeriApiDurumu(kanal) === 'test';
  const stokBaslangic = Date.parse(a.stokBaslangic ?? '');
  if (!testModu && (!Number.isFinite(stokBaslangic) || stokBaslangic > bitis)) {
    throw new PazaryeriApiHatasi(`${KANALLAR[kanal]} için sayım sonrası stok başlangıç zamanı gerekli.`);
  }
  const son = Date.parse(a.sonApi ?? '');
  const kapsam = (kanal === 'trendyol' ? 13 : 29) * GUN;
  if (testModu && !Number.isFinite(stokBaslangic)) {
    const bas = Number.isFinite(son) ? son - 2 * 3600_000 : bitis - 14 * GUN;
    return Math.max(bitis - kapsam, bas);
  }
  const baslangic = Number.isFinite(son) ? son - 2 * 3600_000 : Math.min(stokBaslangic - 3600_000, bitis - 2 * GUN);
  if (bitis - baslangic > kapsam && bitis - stokBaslangic > kapsam) {
    throw new PazaryeriApiHatasi(`${KANALLAR[kanal]} aktarım aralığı aşıldı. Eksik dönemi satıcı panelinden karşılaştırın.`);
  }
  return Math.max(bitis - kapsam, baslangic);
}

async function katalogStogu() {
  const magaza = await magazaOku(true);
  const ayrilan = webAyrilanAdetleri(await siparisleriOku(true), Date.now(), magaza.paytrStokIslemleri);
  const satilabilir = new Map(magaza.urunler.map((u) => [u.id, Math.max(0, u.stok - (ayrilan.get(u.id) ?? 0))]));
  const urunAdlari = new Map(magaza.urunler.map((u) => [u.id, `${u.marka} ${u.kisaAd}`]));
  // Set ilanının adedi: parçaların yettiği set sayısı
  for (const s of magaza.setler) { satilabilir.set(setAnahtari(s.id), setSatilabilir(s.kalemler, satilabilir)); urunAdlari.set(setAnahtari(s.id), 'Set: ' + s.ad); }
  return {
    surum: magaza.surum,
    satilabilir,
    urunAdlari,
    urunler: new Map(magaza.urunler.map((u) => [u.id, u])),
  };
}

export function stokHedefleri(
  kanal: Kanal,
  a: KanalAyari,
  stoklar: ReadonlyMap<string, number>,
  urunAdlari?: ReadonlyMap<string, string>,
): { hedefler: StokKalemi[]; uyarilar: string[] } {
  const kodlar = new Set<string>();
  const hedefler: StokKalemi[] = [];
  const uyarilar: string[] = [];
  for (const [urunId, listeleme] of Object.entries(a.urunler)) {
    const kod = listeleme.kod?.trim();
    const stok = stoklar.get(urunId);
    const ad = urunAdlari?.get(urunId) ?? urunId;
    // Henüz ilan kodu bağlanmamış ürün (ör. önceden özel kanal fiyatı girilmiş) bağlantı/stok hatası değildir;
    // zaten "Eşleşmemiş ürünler" listesinde izlenir.
    if (!kod) continue;
    if (kanal === 'trendyol' && /[,\s]/.test(kod)) {
      uyarilar.push(`${ad}: geçersiz ilan kodu (${kod})`);
      continue;
    }
    if (kodlar.has(kod)) {
      uyarilar.push(`${ad}: tekrarlı ilan kodu (${kod})`);
      continue;
    }
    if (stok === undefined) {
      uyarilar.push(`${urunId} (${kod}): ürün katalogda bulunamadı`);
      continue;
    }
    kodlar.add(kod);
    // Kanal satış limiti (tavan) varsa kanala en fazla o kadar gider; depodaki gerçek adet değişmez (STAB-01 §3)
    const hedef = kanalUrunHedefStok(stok, a, urunId);
    hedefler.push({ urunId, kod, stok: listeleme.satista ? hedef : 0 });
    // Aynı ürünün ek ilanları: fiziksel stok tektir, kalan adet bütün ilanlara yazılır (QA02 EK-01)
    for (const ek of listeleme.ekIlanlar ?? []) {
      const ekKod = ek.kod.trim();
      if (kanal === 'trendyol' && /[,\s]/.test(ekKod)) { uyarilar.push(`${ad}: geçersiz ek ilan kodu (${ekKod})`); continue; }
      if (kodlar.has(ekKod)) { uyarilar.push(`${ad}: tekrarlı ilan kodu (${ekKod})`); continue; }
      kodlar.add(ekKod);
      hedefler.push({ urunId, kod: ekKod, stok: listeleme.satista && ek.satista ? hedef : 0 });
    }
  }
  // Sanal setlerin ilanları: silinmiş set satılmasın diye 0 yazılır
  for (const [setId, e] of Object.entries(a.setIlanlari ?? {})) {
    const anahtar = setAnahtari(setId);
    const stok = stoklar.get(anahtar);
    const ad = urunAdlari?.get(anahtar) ?? anahtar;
    if (kanal === 'trendyol' && /[,\s]/.test(e.kod)) { uyarilar.push(`${ad}: geçersiz set ilan kodu (${e.kod})`); continue; }
    if (kodlar.has(e.kod)) { uyarilar.push(`${ad}: tekrarlı ilan kodu (${e.kod})`); continue; }
    if (stok === undefined) uyarilar.push(`${ad} (${e.kod}): set katalogda yok, ilana 0 adet yazılıyor`);
    kodlar.add(e.kod);
    hedefler.push({ urunId: anahtar, kod: e.kod, stok: e.satista && stok !== undefined ? Math.min(20_000, kanalHedefStok(stok, a)) : 0 });
  }
  return { hedefler, uyarilar };
}

function bekleyenSatiriYaz(kanal: Kanal, eski: BekleyenStok | undefined, yeni: BekleyenStok | undefined) {
  return kanalAyariYaz(kanal, (a) => {
    if (a.bekleyenStok?.id !== eski?.id || a.bekleyenStok?.tarih !== eski?.tarih) {
      throw new PazaryeriApiHatasi('Stok gönderim kaydı eşzamanlı değişti. Bir sonraki senkron bekleniyor.');
    }
    a.bekleyenStok = yeni;
  });
}

async function stokSonuclandir(kanal: Kanal, bekleyen: BekleyenStok, sinyal: AbortSignal): Promise<number | undefined> {
  const gecenSure = Date.now() - Date.parse(bekleyen.tarih);
  let sonuc: Awaited<ReturnType<typeof kanalStokSonucu>> | undefined;
  if (bekleyen.id !== GONDERIM_BEKLENIYOR) {
    try {
      sonuc = await kanalStokSonucu(kanal, bekleyen.id, bekleyen.kalemler, sinyal);
    } catch (e) {
      // Trendyol 4 saatten eski kuyruk sonuçlarını kaldırır; 6 saattir sonuç okunamıyorsa da ilan adetlerine bakılır.
      const eskiKuyruk = kanal === 'trendyol' && gecenSure > 4 * 3600_000 + 5 * 60_000 && e instanceof PazaryeriApiHatasi && e.status === 404;
      if (!eskiKuyruk && gecenSure < 6 * 3600_000) throw e;
    }
  }
  if (!sonuc) {
    if (gecenSure < 10 * 60_000) throw new PazaryeriApiHatasi('Stok isteği için takip numarası alınamadı. Satıcı panelindeki stokları kontrol edin.');
    // Gönderimin kanala ulaştığı doğrulanamadı (zaman aşımı, 5xx…). Kanalda hedefe ulaşmış ilanlar tamam sayılır; kalanlar
    // bekleme kaydı kapatılıp bir sonraki turda kanalın GÜNCEL adedine göre yeniden planlanır.
    // Eskiden bu durumda kayıt hiç kapanmıyor, o kanala stok gönderimi sonsuza dek duruyordu (denetim AUD-013).
    const ilanlar = await kanalStokOku(kanal, bekleyen.kalemler.map((k) => k.kod), sinyal);
    sonuc = { bekliyor: false, basarili: new Set(bekleyen.kalemler.filter((k) => ilanlar.get(k.kod)?.stok === k.stok).map((k) => k.kod)) };
  }
  if (sonuc.bekliyor) return undefined;
  const eksik = bekleyen.kalemler.length - sonuc.basarili.size;
  // Kanalın satır hatası varsa (ör. HB "MismatchingSkusSpecified") sebep de yazılır: aynı hata her turda tekrarlanır,
  // genel "doğrulanamadı" yazısı mağaza sahibine neyin düzeltileceğini söylemiyordu.
  const kanalSebebi = sonuc.hatalar?.length ? ` ${KANALLAR[kanal]}: ${sonuc.hatalar.slice(0, 3).join(' · ')}` : '';
  const eksikMesaji = `${eksik} ilan için stok güncellemesi doğrulanamadı; bir sonraki eşitlemede güncel adede göre yeniden gönderilecek.${kanalSebebi}`.slice(0, 900);
  await kanalAyariYaz(kanal, (a) => {
    if (a.bekleyenStok?.id !== bekleyen.id) throw new PazaryeriApiHatasi('Stok gönderim kaydı eşzamanlı değişti.');
    const tarih = new Date().toISOString();
    for (const k of bekleyen.kalemler) {
      const urun = a.urunler[k.urunId];
      if ((k.urunId.startsWith(SET_ON) || (urun && urun.kod !== k.kod)) && sonuc.basarili.has(k.kod)) {
        const ek = ilanKaydi(a, k.urunId, k.kod);
        if (ek) { ek.bildirilen = k.stok; ek.sonHedef = k.stok; ek.tarih = tarih; }
      }
      if (urun?.kod === k.kod && sonuc.basarili.has(k.kod)) {
        urun.bildirilen = k.stok;
        urun.sonHedef = k.stok;
        urun.tarih = tarih;
        // İlan listesi birkaç dakika eski adedi döndürebilir: o adet kanal panelinden elle değişiklik sayılmaz
        urun.stokGonderimTarih = tarih;
        urun.stokOnceki = k.onceki;
        delete urun.disStok;
      }
    }
    delete a.bekleyenStok;
    a.sonStokHata = sonuc.basarili.size < bekleyen.kalemler.length ? eksikMesaji : undefined;
  });
  if (sonuc.basarili.size < bekleyen.kalemler.length) throw new PazaryeriApiHatasi(eksikMesaji);
  return sonuc.basarili.size;
}

async function stokHazirla(kanal: Kanal, a: KanalAyari, katalog: Awaited<ReturnType<typeof katalogStogu>>, sinyal: AbortSignal) {
  const { hedefler: adayHedefler, uyarilar } = stokHedefleri(kanal, a, katalog.satilabilir, katalog.urunAdlari);
  const ilanlar = adayHedefler.length ? await kanalStokOku(kanal, adayHedefler.map((k) => k.kod), sinyal) : new Map();
  // Kanalda (henüz) onaylı ilanı olmayan bağlantı hata değildir: ilan onay/belge bekliyor olabilir, satılamadığı için
  // stok riski de yoktur. Bunlar bilgi notu olarak yazılır, İş Merkezi'nde kırmızı uyarı üretmez (25.11.2026).
  const notlar: string[] = [];
  for (const b of adayHedefler.filter((k) => !ilanlar.has(k.kod))) {
    const ad = katalog.urunAdlari.get(b.urunId) ?? b.urunId;
    notlar.push(`${ad} (barkod ${b.kod})`);
  }
  const hedefler = adayHedefler.filter((k) => ilanlar.has(k.kod));
  return { katalog, hedefler, ilanlar, uyarilar, notlar };
}

const OKUMA_DAMGA_KORUMA_MS = 15 * 60_000;

/**
 * Bu turda kanala gönderilecek ilan adetleri (saf karar; ağ yok). Azalış her zaman gider (fazla satışı önleyen yön).
 * Artış yalnız açıkken ve hedef yükseldiyse ya da önceki hedef bilinmiyorsa gider: kanalda bir satışla doğal azalan adet, sipariş
 * aktarılmadan eski hedefe geri çıkarılmaz. Tavanlı üründe (STAB-01 §3) satış sonrası tamamlama, dış değişiklik beklemesi dolup
 * "yoksay" kararı önceki hedefi sildiğinde gider — aradaki siparişler o sürede aktarılmış olur.
 */
export function stokGonderilecekler(
  a: Pick<KanalAyari, 'urunler' | 'setIlanlari'>, hedefler: readonly StokKalemi[], ilanlar: ReadonlyMap<string, { stok: number }>,
  s: { artisAcik: boolean; artisiZorla?: boolean; bekletilen?: ReadonlySet<string> },
): StokKalemi[] {
  return hedefler.filter((k) => {
    // Kanal panelinde elle değiştirilen adet doğrulanıyor: geri ezilmez (doğrulanınca ortak stoğa alınır)
    if (s.bekletilen?.has(k.urunId)) return false;
    const gercek = ilanlar.get(k.kod)?.stok;
    if (gercek === undefined) return false;
    const onceki = ilanKaydi(a, k.urunId, k.kod)?.sonHedef;
    if (gercek > k.stok) return true;
    // Kanalda doğal olarak azalan adedi her taramada eski hedefe geri çıkarmayız (panelden elle zorlanmadıkça).
    return gercek < k.stok && s.artisAcik && (Boolean(s.artisiZorla) || onceki === undefined || k.stok > onceki);
  }).slice(0, 1000);
}

async function stokYayimla(
  kanal: Kanal, a: KanalAyari, hazir: Awaited<ReturnType<typeof stokHazirla>>, artisEngeli: boolean, sinyal: AbortSignal,
  artisiZorla = false, bekletilen: ReadonlySet<string> = new Set(), ozet: string[] = [],
  tetikleyen: 'panel' | 'zamanlayici' | 'bildirim' = 'zamanlayici',
) {
  const { katalog, hedefler, ilanlar, uyarilar, notlar } = hazir;
  const uyariMetni = uyarilar.length
    ? `Atlanan eşleşme (${uyarilar.length}): ${uyarilar.slice(0, 3).join('; ')}${uyarilar.length > 3 ? '…' : ''}. Servis Tanılama ekranından düzeltin.`
    : undefined;
  const notMetni = [
    notlar.length
      ? `${KANALLAR[kanal]}’da henüz onaylı ilanı görünmeyen ${notlar.length} bağlı ürün: ${notlar.slice(0, 4).join('; ')}${notlar.slice(0, 4).length < notlar.length ? '…' : ''}. İlan onaylanınca stoğu kendiliğinden eşitlenir.`
      : '',
    bekletilen.size
      ? `${KANALLAR[kanal]} panelinde stoğu değiştirilen ${bekletilen.size} ilan algılandı (${[...bekletilen].slice(0, 3).map((id) => katalog.urunAdlari.get(id) ?? id).join('; ')}${bekletilen.size > 3 ? '…' : ''}); aradaki siparişler aktarılınca birkaç dakika içinde sitedeki stoğa alınacak.`
      : '',
  ].filter(Boolean).join(' ') || null;
  const artisAcik = !artisEngeli && (artisiZorla || pazaryeriOrtam('PAZARYERI_STOK_ARTIR') === '1');
  const degisen = stokGonderilecekler(a, hedefler, ilanlar, { artisAcik, artisiZorla, bekletilen });
  const farkVar = !degisen.length && hedefler.some((k) => ilanlar.get(k.kod)!.stok < k.stok);
  // Kanal adedi hedefin altında kalıyorsa (artış bu turda engelli) bu bir hata değil, bilgi notudur
  const farkNotu = farkVar && !artisAcik ? 'Bazı ilanlarda kanal adedi depodan az; artış bir sonraki uygun eşitlemede gönderilecek.' : null;
  const birlesikNot = [notMetni, farkNotu].filter(Boolean).join(' ') || undefined;

  if (hedefler.length) {
    const canliKanal = pazaryeriApiDurumu(kanal) === 'canli';
    const fiyatMesajlari: string[] = [];
    await kanalAyariYaz(kanal, (taze) => {
      fiyatMesajlari.length = 0; // güncelleme çakışınca yeniden çalışabilir
      const simdiMs = Date.now();
      const tarih = new Date(simdiMs).toISOString();
      const damgaTazeMi = (eski?: string) => tetikleyen === 'bildirim' && Boolean(eski && simdiMs - Date.parse(eski) < OKUMA_DAMGA_KORUMA_MS);
      for (const k of hedefler) {
        const urun = taze.urunler[k.urunId];
        const ilan = ilanlar.get(k.kod)!;
        if (k.urunId.startsWith(SET_ON) || (urun && urun.kod !== k.kod)) {
          // Ek ilan / set ilanı: yalnız okunan adet yazılır; fiyatı panel tarafından yönetilmez
          const ek = ilanKaydi(taze, k.urunId, k.kod);
          if (ek) {
            const stokDegisti = ek.bildirilen !== ilan.stok || (ilan.stok === k.stok && ek.sonHedef !== k.stok);
            ek.bildirilen = ilan.stok;
            if (stokDegisti || !damgaTazeMi(ek.tarih)) ek.tarih = tarih;
            if (ek.bildirilen === k.stok) ek.sonHedef = k.stok;
          }
          const set = k.urunId.startsWith(SET_ON) ? taze.setIlanlari[k.urunId.slice(SET_ON.length)] : undefined;
          if (set && canliKanal && ilan.fiyat !== undefined) set.kanalFiyat = ilan.fiyat;
          continue;
        }
        if (!urun) continue;
        const stokDegisti = urun.bildirilen !== ilan.stok || (ilan.stok === k.stok && urun.sonHedef !== k.stok);
        urun.bildirilen = ilan.stok;
        if (stokDegisti || !damgaTazeMi(urun.tarih)) urun.tarih = tarih;
        if (urun.bildirilen === k.stok) urun.sonHedef = k.stok;
        // Aynı okumada gelen kanal fiyatı da saklanır: panelde "Trendyol'da / HB'de şu an" her 5 dakikada tazelenir.
        // Test (SIT/stage) hesabındaki fiyat gerçek mağazanın fiyatı olmadığı için yalnız canlı bağlantıda yazılır.
        // Kanal panelinde elle değiştirilen fiyat panele (kanala özel fiyat olarak) alınır; takip açıksa da geri ezilmez.
        if (canliKanal) {
          const u = katalog.urunler.get(k.urunId);
          const fiyatAyniVeTaze = ilan.fiyat !== undefined && urun.kanalFiyat !== undefined
            && Math.abs(urun.kanalFiyat - ilan.fiyat) < 0.005 && damgaTazeMi(urun.kanalFiyatTarih);
          if (!fiyatAyniVeTaze) {
            const d = kanalFiyatiniYaz(urun, ilan.fiyat, tarih, u && urun.satista !== false ? { kanal: taze, urunId: k.urunId, hedef: kanalHedefFiyati(u, taze).hedef } : undefined);
            if (d) fiyatMesajlari.push(disFiyatMesaji(kanal, d, katalog.urunAdlari.get(k.urunId) ?? k.urunId));
          }
        }
      }
      if (!degisen.length) {
        taze.sonStokHata = uyariMetni;
        taze.sonStokNot = birlesikNot;
      }
    });
    ozet.push(...fiyatMesajlari);
  }
  if (!degisen.length) {
    if (!hedefler.length) await stokHatasiYaz(kanal, uyariMetni, birlesikNot ?? null);
    return 0;
  }
  const [tazeKatalog, tazeAyarlar] = await Promise.all([katalogStogu(), envanterAyarlariOku()]);
  const taze = tazeAyarlar.kanallar[kanal];
  const tazeOnayliHedefler = stokHedefleri(kanal, taze, tazeKatalog.satilabilir).hedefler.filter((k) => ilanlar.has(k.kod));
  if (sinyal.aborted || katalog.surum !== tazeKatalog.surum || !taze.sonApi || Date.now() - Date.parse(taze.sonApi) > TAZELIK
    || JSON.stringify(hedefler) !== JSON.stringify(tazeOnayliHedefler)) {
    throw new PazaryeriApiHatasi('Stok veya kanal ayarları güncellendi. Bir sonraki senkron bekleniyor.');
  }
  const bekleyen = { id: GONDERIM_BEKLENIYOR, tarih: new Date().toISOString(), kalemler: degisen.map((k) => ({ ...k, onceki: ilanlar.get(k.kod)?.stok })) };
  // Dış istek kesilirse işlem sonucunu tahmin edip aynı kanala yeni bir toplu istek gönderme.
  await bekleyenSatiriYaz(kanal, undefined, bekleyen);
  let id: string;
  try {
    id = await kanalStokGonder(kanal, degisen, ilanlar, sinyal);
  } catch (e) {
    if (e instanceof PazaryeriApiHatasi && e.status && [400, 401, 403, 404, 409, 422, 429].includes(e.status)) {
      await bekleyenSatiriYaz(kanal, bekleyen, undefined);
    }
    throw e;
  }
  await kanalAyariYaz(kanal, (k) => {
    if (k.bekleyenStok?.id !== bekleyen.id || k.bekleyenStok?.tarih !== bekleyen.tarih) {
      throw new PazaryeriApiHatasi('Stok gönderim kaydı eşzamanlı değişti. Bir sonraki senkron bekleniyor.');
    }
    k.bekleyenStok = { ...bekleyen, id };
    // Aynı ilan yeniden deneniyorsa önceki ret sebebi sonuç gelene kadar görünür kalır (her turda silinip geri gelmesin)
    k.sonStokHata = uyariMetni ?? (degisen.some((d) => k.sonStokHata?.includes(d.kod)) ? k.sonStokHata : undefined);
    k.sonStokNot = notMetni ?? undefined;
  });
  return undefined;
}

type Hazir = Awaited<ReturnType<typeof stokHazirla>>;

/**
 * Kanal panelinde (ör. Trendyol satıcı paneli) elle değiştirilen stokları sitedeki ortak stoğa alır (29.11.2026).
 * İlk görülen değişiklik aday olur ve o ilana stok gönderilmez; birkaç dakika sonra aynı adet yine okunursa (aradaki
 * siparişler aktarılmışken) fark sitedeki stoğa yazılır. Diğer kanallar bu turda yeni ortak stokla eşitlenir.
 * Döner: bu turda stok gönderilmeyecek (doğrulanan) ürünler.
 */
export async function disStoklariIsle(hazirlar: Map<Kanal, Hazir>, ozet: string[]): Promise<Map<Kanal, Set<string>>> {
  const bekletilen = new Map<Kanal, Set<string>>();
  if (!hazirlar.size) return bekletilen;
  const simdi = Date.now();
  const ayar = await envanterAyarlariOku();
  const planlar = new Map<Kanal, DisStokKarari[]>();
  for (const [kanal, h] of hazirlar) {
    const plan = disStokPolitikasiUygula(ayar.kanallar[kanal], disStokPlani(ayar.kanallar[kanal], h.hedefler, h.ilanlar, simdi));
    if (plan.length) planlar.set(kanal, plan);
  }
  if (!planlar.size) return bekletilen;
  const katalog = [...hazirlar.values()][0]!.katalog;
  // Aynı ürün iki kanalda birden değiştiyse bu turda yalnız biri alınır; diğeri sonraki turda yeniden değerlendirilir.
  const alinacak = new Map<string, { kanal: Kanal; karar: DisStokKarari }>();
  for (const [kanal, plan] of planlar) for (const k of plan) if (k.tur === 'al' && !alinacak.has(k.urunId)) alinacak.set(k.urunId, { kanal, karar: k });
  const alinan: { kanal: Kanal; urunId: string; eski: number; yeni: number }[] = [];
  /** Site stoğu zaten bu adede denk (alınacak fark yok) */
  const esit = new Set<string>();
  if (alinacak.size) {
    const kanalAdlari = [...new Set([...alinacak.values()].map((x) => KANALLAR[x.kanal]))].join(' / ');
    try {
      await magazaGuncelle((m) => {
        alinan.length = 0;
        esit.clear();
        // Okumadan sonra stok değiştiyse (web satışı, panel) hesap eskidir: sonraki turda yeniden denenir.
        if (m.surum !== katalog.surum) throw new DogrulamaHatasi(['Mağaza bu sırada değişti.']);
        for (const [urunId, { kanal, karar }] of alinacak) {
          const u = m.urunler.find((x) => x.id === urunId);
          if (!u) continue;
          const yeni = disStokYeniToplam(u.stok, katalog.satilabilir.get(urunId) ?? 0, karar.kanalda, ayar.kanallar[kanal].guvenlikPayi);
          if (yeni === u.stok) { esit.add(`${kanal}:${urunId}`); continue; }
          alinan.push({ kanal, urunId, eski: u.stok, yeni });
          u.stok = yeni;
        }
        if (!alinan.length) throw new DogrulamaHatasi(['Değişiklik yok.']);
      }, `${kanalAdlari} panelinde elle değiştirilen stok siteye alındı`);
    } catch (e) {
      if (!(e instanceof DogrulamaHatasi)) throw e;
      alinan.length = 0;
      if (e.hatalar[0] !== 'Değişiklik yok.') esit.clear();
    }
  }
  const tamam = new Set([...alinan.map((x) => `${x.kanal}:${x.urunId}`), ...esit]);
  const tarih = new Date(simdi).toISOString();
  await envanterAyarlariGuncelle((a) => {
    for (const [kanal, plan] of planlar) {
      const k = a.kanallar[kanal];
      for (const karar of plan) {
        const e = k.urunler[karar.urunId];
        if (!e || e.kod !== karar.kod) continue;
        if (karar.tur === 'temizle') delete e.disStok;
        else if (karar.tur === 'aday') e.disStok = { stok: karar.kanalda, tarih };
        else if (karar.tur === 'yoksay' && e.disStok) { /* yönetici “sitedeki stok geçerli” dedi: kanal bu turda güncellenir */ delete e.disStok; delete e.sonHedef; e.bildirilen = karar.kanalda; }
        else if (karar.tur === 'al' && tamam.has(`${kanal}:${karar.urunId}`)) {
          // Alındı: kanal adedi artık ortak stokla aynı
          delete e.disStok;
          e.bildirilen = karar.kanalda;
          e.sonHedef = karar.kanalda;
        }
      }
    }
  });
  for (const [kanal, plan] of planlar) {
    const set = new Set<string>();
    for (const karar of plan) {
      if (karar.tur === 'aday' || karar.tur === 'bekle' || (karar.tur === 'al' && !tamam.has(`${kanal}:${karar.urunId}`))) set.add(karar.urunId);
    }
    if (set.size) bekletilen.set(kanal, set);
  }
  for (const x of alinan) {
    ozet.push(`${KANALLAR[x.kanal]} panelinde değiştirilen stok siteye alındı: ${katalog.urunAdlari.get(x.urunId) ?? x.urunId} ${x.eski} → ${x.yeni} adet`);
  }
  if (alinan.length) {
    // Yeni ortak stokla tüm kanalların hedefleri yeniden hesaplanır (kanaldaki adetler aynı okumadan)
    const [yeniKatalog, yeniAyar] = await Promise.all([katalogStogu(), envanterAyarlariOku()]);
    for (const [kanal, h] of hazirlar) {
      h.katalog = yeniKatalog;
      h.hedefler = stokHedefleri(kanal, yeniAyar.kanallar[kanal], yeniKatalog.satilabilir, yeniKatalog.urunAdlari).hedefler.filter((k) => h.ilanlar.has(k.kod));
    }
  }
  return bekletilen;
}

export async function pazaryeriSenkron(tetikleyen: 'panel' | 'zamanlayici' | 'bildirim', gunlukZorla = false): Promise<SenkronSonucu> {
  const kanallar: SenkronSonucu['kanallar'] = {};
  for (const k of KANAL_LISTESI) {
    if (pazaryeriApiDurumu(k) === 'eksik') {
      kanallar[k] = { hata: `${KANALLAR[k]}: ${pazaryeriApiNedeni(k) ?? 'API bağlantı anahtarları eksik veya hatalı biçimde.'}` };
    }
  }
  const bagli = KANAL_LISTESI.filter((k) => ['canli', 'test'].includes(pazaryeriApiDurumu(k)));
  if (!bagli.length) return { durum: Object.keys(kanallar).length ? 'hata' : 'kapali', kanallar };
  const canliBagli = bagli.filter((k) => pazaryeriApiDurumu(k) === 'canli');
  const sb = supabaseIstemci();
  if (!sb) throw new PazaryeriApiHatasi('Pazaryeri senkronizasyonu için Supabase bağlantısı gerekli.');
  const sahip = randomUUID();
  const kilit = await sb.rpc('pazaryeri_senkron_kilitle', { sahip }).abortSignal(AbortSignal.timeout(8000));
  if (kilit.error) throw new PazaryeriApiHatasi('Senkronizasyon kilidi alınamadı. Supabase senkronizasyon migration kaydını kontrol edin.');
  if (!kilit.data) return { durum: 'bekliyor', kanallar };

  const baslangic0 = Date.now();
  /** Kanal panelinde elle değiştirilip siteye alınan fiyat/stok satırları (otomatik işler günlüğüne yazılır) */
  const disOzet: string[] = [];
  const yeniIdler: string[] = [];
  const donenler: { id: string; eski: string; yeni: string }[] = [];
  try {
    const ilkAyar = await envanterAyarlariOku();
    const bitis = Date.now();
    // Vercel fonksiyonu en fazla 60 sn çalışır (astro.config maxDuration); kilit bırakma ve kayıt için pay bırakılır
    const sinyal = AbortSignal.timeout(45_000);
    await Promise.all(bagli.map(async (kanal) => {
      try {
        const baslangic = cekimBaslangici(kanal, ilkAyar.kanallar[kanal], bitis);
        const gelen = await kanalSiparisAl(kanal, baslangic, bitis, sinyal);
        const sonuc = await pazaryeriAktar(kanal, gelen, 'api', (a) => {
          a.sonApi = new Date(bitis).toISOString();
          a.sonApiHata = undefined;
          bildirimIslendi(a.bildirim, bitis);
          if (tetikleyen === 'zamanlayici') a.sonOtomatikApi = a.sonApi;
        });
        kanallar[kanal] = { siparis: sonuc.yeni + sonuc.guncellenen };
        yeniIdler.push(...sonuc.yeniIdler);
        // İptal / iade / teslim edilemedi olan siparişler otomatik işler günlüğüne yazılır (stok zaten aktarımda düzeltildi)
        donenler.push(...sonuc.durumDegisen.filter((d) => ['iptal', 'iade', 'teslim-edilemedi'].includes(d.yeni)));
      } catch (e) {
        const hata = hataMesaji(e);
        kanallar[kanal] = { hata };
        await kanalAyariYaz(kanal, (a) => { a.sonApiHata = hata; bildirimBasarisiz(a.bildirim, hata, bitis); }).catch(() => undefined);
      }
    }));

    if (otomatikStokYazmaAcik() && canliBagli.length) {
      const ayar = await envanterAyarlariOku();
      // Yalnız canlı (production) kanallar gerçek depo stoğunu paylaşır; test (SIT) ve kapalı kanallar canlı stoğu kilitlemez.
      const beklenen = beklenenCanliKanallar(ayar);
      const aktarimTamam = (k: Kanal) => kanallar[k]?.siparis !== undefined && !ayar.kanallar[k].sonApiHata;
      const tumKanallarTamam = beklenen.every(aktarimTamam);
      // Bir kanalın siparişleri alınamadıysa ortak stok gerçekte olduğundan yüksek görünebilir: o turda stok ARTIŞI
      // hiçbir kanala gönderilmez, ama aktarımı başarılı kanallara AZALIŞ (aşırı satışı önleyen yön) yine gider.
      // Eskiden tek kanal hatası tüm kanallarda stok düşüşünü de durduruyordu (denetim AUD-013).
      const yazilacak = tumKanallarTamam ? canliBagli : canliBagli.filter(aktarimTamam);
      if (yazilacak.length < canliBagli.length) {
        const mesaj = 'Bu kanalın sipariş aktarımı başarısız olduğu için stoğu gönderilmedi. Diğer kanallara yalnız stok azalışları gönderiliyor.';
        for (const kanal of canliBagli.filter((k) => !yazilacak.includes(k))) {
          kanallar[kanal] = { ...kanallar[kanal], stokHata: mesaj };
          await stokHatasiYaz(kanal, mesaj).catch(() => undefined);
        }
      }
      if (yazilacak.length) {
        const [siparisler, katalog] = await Promise.all([pazaryeriSiparisleriOku(), katalogStogu()]);
        const hazirlar = new Map<Kanal, Awaited<ReturnType<typeof stokHazirla>>>();
        const stokHatasiniKaydet = async (kanal: Kanal, e: unknown) => {
          const stokHata = hataMesaji(e);
          kanallar[kanal] = { ...kanallar[kanal], stokHata };
          await stokHatasiYaz(kanal, stokHata).catch(() => undefined);
        };
        await Promise.all(yazilacak.map(async (kanal) => {
          const a = ayar.kanallar[kanal];
          if (a.bekleyenStok) return;
          try {
            hazirlar.set(kanal, await stokHazirla(kanal, a, katalog, sinyal));
          } catch (e) {
            await stokHatasiniKaydet(kanal, e);
          }
        }));
        const siparisSorunu = siparisler.filter((s) => !testKaydiMi(s)).some((s) =>
          eslesmeyenVar(s) || fazlaSatisVar(s) || (!s.stokDisi && s.kalemler.some((k) => k.durum === 'bilinmiyor')));
        // Kanal panelinde elle değiştirilen stok siteye alınır. Eşleşmemiş / stoğu belirsiz sipariş varken yapılmaz:
        // o siparişin düşüşü kanalda görünür ama sitede yoktur, sonra eşleştirilince iki kez düşülürdü.
        let bekletilen = new Map<Kanal, Set<string>>();
        if (!siparisSorunu) {
          try {
            bekletilen = await disStoklariIsle(hazirlar, disOzet);
          } catch (e) {
            console.error('[pazaryeri] Kanalda değişen stok işlenemedi:', e instanceof Error ? e.message : e);
          }
        }
        const artisEngeli = !tumKanallarTamam || hazirlar.size !== canliBagli.length || [...hazirlar.values()].some((h) => !h.hedefler.length) || siparisSorunu;
        const guncelAyar = siparisSorunu ? ayar : await envanterAyarlariOku();
        for (const kanal of yazilacak) {
          try {
            const a = guncelAyar.kanallar[kanal];
            const hazir = hazirlar.get(kanal);
            const stok = a.bekleyenStok ? await stokSonuclandir(kanal, a.bekleyenStok, sinyal)
              : hazir ? await stokYayimla(kanal, a, hazir, artisEngeli, sinyal, tetikleyen === 'panel', bekletilen.get(kanal), disOzet, tetikleyen) : undefined;
            if (stok !== undefined) kanallar[kanal] = { ...kanallar[kanal], stok };
            if (Object.values(a.urunler).some((e) => e.kaldir)) await kanalAyariYaz(kanal, (k) => { kaldirilanlariAyir(k); });
          } catch (e) {
            await stokHatasiniKaydet(kanal, e);
          }
        }
      }
    }
    const hataVar = Object.values(kanallar).some((k) => k.hata || k.stokHata);
    // Otomatik işler (bildirim, fatura iletimi, günlük hakediş…). Süre kalmadıysa bir sonraki çalışmaya kalır.
    let otomasyon: string[] | undefined;
    const kalan = 52_000 - (Date.now() - baslangic0);
    if (kalan > 6000) otomasyon = await otomatikIsler({ yeniIdler, donenler, ekOzet: disOzet, sureMs: kalan - 2000, gunlukZorla: tetikleyen === 'panel' && gunlukZorla, tetikleyici: tetikleyen === 'panel' ? 'manuel' : tetikleyen === 'bildirim' ? 'webhook' : 'zamanlayici' }).catch(() => undefined);
    if (!otomasyon && disOzet.length) await otomasyonOzetineEkle(disOzet).catch(() => undefined);
    return { durum: hataVar ? 'hata' : 'tamam', kanallar, otomasyon };
  } finally {
    try {
      const { error } = await sb.rpc('pazaryeri_senkron_kilidi_birak', { sahip }).abortSignal(AbortSignal.timeout(5000));
      if (error) console.error('[pazaryeri] Senkronizasyon kilidi bırakılamadı:', error.code);
    } catch {
      console.error('[pazaryeri] Senkronizasyon kilidi bırakılamadı.');
    }
  }
}

/**
 * Ortak stok artışının güvenle gönderilebilmesi için sipariş aktarımı tam olması beklenen canlı kanallar:
 * - 'canli' olan tüm kanallar
 * - Daha önce canlı başlatılmış (stokBaslangic tanımlı) fakat ortam anahtarı eksik kalan ('eksik') kanallar
 * Bilinçli kapatılmış ('kapali') ve test/SIT ('test') kanalları canlı kanalın stok artışını bloke etmez.
 */
export function beklenenCanliKanallar(
  ayar: Pick<EnvanterAyarlari, 'kanallar'>,
  durumBul: (k: Kanal) => ReturnType<typeof pazaryeriApiDurumu> = pazaryeriApiDurumu,
): Kanal[] {
  return KANAL_LISTESI.filter((k) => {
    const durum = durumBul(k);
    if (durum === 'canli') return true;
    return durum === 'eksik' && Boolean(ayar.kanallar[k].stokBaslangic);
  });
}

let aktifBildirimSenkronu: Promise<void> | undefined;
let ekBildirimGeldi = false;

/**
 * Anlık webhook ya da manuel stok değişimi geldiğinde süreç içi eşzamanlı tetiklemeleri birleştirir (STAB-01 §4):
 * - Aynı süreçte çalışmakta olan bir eşitleme varsa yeni bir paralel eşitleme başlatmaz; yalnız 1 takip turu işaretler.
 * - Başka bir sunucu kopyası veya cron kilidi tutuyorsa (`bekliyor`), jitter'lı kısa bekleme sonrası en fazla 2 kez yeniden dener.
 */
export function bildirimSenkronTetikle(
  calistir: () => Promise<Pick<SenkronSonucu, 'durum'> | undefined> = () => pazaryeriSenkron('bildirim'),
  beklemeMs = 4500,
): Promise<void> {
  if (aktifBildirimSenkronu) {
    ekBildirimGeldi = true;
    return aktifBildirimSenkronu;
  }
  const is = (async () => {
    for (;;) {
      ekBildirimGeldi = false;
      let bekleyenDeneme = 0;
      for (;;) {
        const sonuc = await calistir().catch(() => undefined);
        if (sonuc?.durum !== 'bekliyor' || bekleyenDeneme >= 2) break;
        bekleyenDeneme++;
        const gecikme = beklemeMs + Math.round(Math.random() * Math.max(20, Math.round(beklemeMs * 0.35)));
        await new Promise((r) => setTimeout(r, gecikme));
      }
      if (!ekBildirimGeldi) break;
    }
  })().finally(() => {
    if (aktifBildirimSenkronu === is) aktifBildirimSenkronu = undefined;
  });
  aktifBildirimSenkronu = is;
  return is;
}

/** Panelde manuel stok değişikliği yapıldığında 5 dakikalık cron'u beklemeden canlı kanallara stok eşitlemesini kuyruğa alır. */
export function stokDegisimiKuyrugaAl(sebep = 'manuel stok değişikliği sonrası pazaryeri stoğu'): void {
  if (!otomatikStokYazmaAcik()) return;
  if (!KANAL_LISTESI.some((k) => pazaryeriApiDurumu(k) === 'canli')) return;
  arkaPlanda(bildirimSenkronTetikle(), sebep);
}
