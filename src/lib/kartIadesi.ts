/**
 * PayTR gerçek kesinti okuma ve karta para iadesi. Para hareketi kuralları:
 *  • İade yalnız yöneticinin panelden onayladığı form ile başlar; kendiliğinden para gönderilmez.
 *  • Kayıt PayTR isteğinden ÖNCE yazılır (form anahtarı tekil). Aynı form ikinci kez gelirse istek gönderilmez.
 *  • Yanıt alınamazsa kayıt "belirsiz" kalır; PayTR'den sorgulanmadan aynı siparişe yeni iade açılamaz.
 *  • Kalan tutar hem panel kayıtlarından hem PayTR'nin kendi iade listesinden (PayTR panelinden yapılanlar dahil) denetlenir.
 */
import { siparisleriOku } from './depo';
import { finansPara, type KartIadesi } from './finans';
import { finansOku, kartIadesiAc, kartIadesiSonuclandir, paytrIslemKaydet } from './finansDepo';
import { paytrAyari, paytrDurumSorgu, paytrIade, type PaytrDurum } from './paytr';
import type { Siparis } from './sema';

/** Sonucu alınamayan iade bu süreden sonra PayTR listesinde yoksa "yapılmadı" sayılır. */
export const IADE_BEKLEME_MS = 15 * 60_000;

const baglanti = () => {
  const a = paytrAyari();
  if (!a) throw new Error('PayTR bağlantısı bu ortamda kapalı.');
  return a;
};
async function kartliSiparis(no: string): Promise<Siparis & { paytr: NonNullable<Siparis['paytr']> }> {
  const s = (await siparisleriOku()).find((x) => x.no === no);
  if (!s?.paytr || s.paytr.sonuc !== 'odendi') throw new Error('Bu siparişte alınmış kart ödemesi yok.');
  return s as Siparis & { paytr: NonNullable<Siparis['paytr']> };
}
/** Durum yanıtı gerçekten bu siparişe ait mi (tutar, para birimi, test/canlı, kart)? */
export function paytrDurumUyusmazligi(s: Pick<Siparis, 'toplam' | 'paytr'>, d: PaytrDurum): string | undefined {
  if (d.tutar !== Math.round(s.toplam * 100)) return 'PayTR tutarı sipariş toplamıyla aynı değil.';
  if (!['TL', 'TRY'].includes(d.paraBirimi)) return 'PayTR para birimi TL değil.';
  if (d.test !== s.paytr?.test) return 'PayTR test/canlı bilgisi siparişle aynı değil.';
  if (d.tur !== 'KART') return 'PayTR işlemi kart ödemesi değil.';
  if (d.tahsilat < d.tutar || d.kesinti > d.tahsilat) return 'PayTR tahsilat ve kesinti tutarı tutarsız.';
  // net_tutar yalnız iadesiz işlemde tahsilat − kesinti ile birebir olmalı
  if (d.net !== undefined && !d.iadeler.length && Math.abs(d.tahsilat - d.kesinti - d.net) > 1) return 'PayTR net tutarı kesintiyle tutmuyor.';
  return undefined;
}

export type KesintiSonucu = { durum: 'kaydedildi' | 'atlandi'; neden?: string };
/** Siparişin gerçek PayTR kesintisini okuyup finansa yazar. Test siparişi kâra katılmadığı için atlanır. */
export async function paytrKesintiCek(no: string): Promise<KesintiSonucu> {
  const s = await kartliSiparis(no);
  const a = baglanti();
  if (s.paytr.test || a.test) return { durum: 'atlandi', neden: 'Test ödemesi' };
  const d = await paytrDurumSorgu(a, s.paytr.ref);
  const sorun = paytrDurumUyusmazligi(s, d);
  if (sorun) throw new Error(sorun);
  await paytrIslemKaydet(no, {
    taksit: d.taksit, tahsilat: d.tahsilat, kesinti: d.kesinti, sorgu: new Date().toISOString(),
    ...(d.odemeTarihi ? { odemeTarihi: d.odemeTarihi } : {}), ...(d.kart ? { kart: d.kart } : {}),
  });
  return { durum: 'kaydedildi' };
}
/** Kesintisi henüz okunmamış kartlı siparişleri (en yeni önce) sınırlı sayıda tamamlar. */
export async function paytrEksikKesintileriCek(sinir = 15): Promise<{ kaydedilen: number; kalan: number; hatalar: string[] }> {
  baglanti();
  const f = await finansOku();
  const bekleyen = (await siparisleriOku()).filter((s) => s.paytr?.sonuc === 'odendi' && !s.paytr.test && !f.paytrIslemleri[s.no]);
  const sonuc = { kaydedilen: 0, kalan: Math.max(0, bekleyen.length - sinir), hatalar: [] as string[] };
  for (const s of bekleyen.sort((x, y) => y.tarih.localeCompare(x.tarih)).slice(0, sinir)) {
    try { if ((await paytrKesintiCek(s.no)).durum === 'kaydedildi') sonuc.kaydedilen++; }
    catch (e) { sonuc.hatalar.push(`${s.no}: ${(e as Error).message}`); }
  }
  return sonuc;
}

export type KartIadesiGirdisi = { no: string; islemId: string; tutar: number; neden: string; yapan?: string };
export async function kartIadesiYap(g: KartIadesiGirdisi): Promise<KartIadesi> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(g.islemId)) throw new Error('Sayfayı yenileyip işlemi tekrar deneyin.');
  if (!Number.isSafeInteger(g.tutar) || g.tutar <= 0) throw new Error('İade tutarını girin.');
  if (g.neden.trim().length < 3) throw new Error('İade nedenini yazın.');
  const onceki = (await finansOku()).kartIadeleri.find((x) => x.id === g.islemId);
  if (onceki) return onceki;
  const s = await kartliSiparis(g.no);
  const a = baglanti();
  if (a.test !== s.paytr.test) throw new Error('Ödeme ile PayTR bağlantısı aynı ortamda değil (test/canlı).');
  // PayTR panelinden yapılmış iadeler de düşülür; okunamazsa para gönderilmez
  const d = await paytrDurumSorgu(a, s.paytr.ref);
  const sorun = paytrDurumUyusmazligi(s, d);
  if (sorun) throw new Error(sorun);
  const kalan = d.tutar - d.iadeler.reduce((t, x) => t + x.tutar, 0);
  if (g.tutar > kalan) throw new Error(`PayTR’de iade edilebilir tutar ${finansPara(Math.max(0, kalan))}.`);
  const { kayit, yeni } = await kartIadesiAc({
    id: g.islemId, siparisNo: s.no, ref: s.paytr.ref, referansNo: 'IADE' + g.islemId.replace(/-/g, ''), tutar: g.tutar,
    neden: g.neden.trim().slice(0, 300), test: s.paytr.test, ...(g.yapan ? { yapan: g.yapan.slice(0, 60) } : {}),
  }, d.tutar);
  if (!yeni) return kayit;
  let sonuc: { tamam: boolean; hata?: string };
  try {
    sonuc = await paytrIade(a, s.paytr.ref, g.tutar, kayit.referansNo);
  } catch (e) {
    console.error('[PayTR] iade yanıtı alınamadı', s.no, (e as Error)?.message);
    return kartIadesiSonuclandir(kayit.id, 'belirsiz', 'PayTR yanıtı alınamadı; işlem PayTR’den sorgulanmalı.');
  }
  return kartIadesiSonuclandir(kayit.id, sonuc.tamam ? 'tamam' : 'reddedildi', sonuc.hata);
}

/** Belirsiz iadeyi PayTR'nin iade listesinden doğrular; asla yeni iade isteği göndermez. */
export async function kartIadesiDogrula(id: string): Promise<KartIadesi> {
  const kayit = (await finansOku()).kartIadeleri.find((x) => x.id === id);
  if (!kayit) throw new Error('İade kaydı bulunamadı.');
  if (kayit.durum === 'tamam' || kayit.durum === 'reddedildi') return kayit;
  const a = baglanti();
  if (a.test !== kayit.test) throw new Error('İade ile PayTR bağlantısı aynı ortamda değil (test/canlı).');
  const d = await paytrDurumSorgu(a, kayit.ref);
  const bulunan = d.iadeler.find((x) => x.referansNo === kayit.referansNo);
  if (bulunan) {
    if (bulunan.tutar !== kayit.tutar) throw new Error('PayTR’deki iade tutarı kayıtla aynı değil. PayTR Mağaza Paneli’nden kontrol edin.');
    return kartIadesiSonuclandir(id, 'tamam');
  }
  if (Date.now() - Date.parse(kayit.tarih) < IADE_BEKLEME_MS) return kartIadesiSonuclandir(id, 'belirsiz', 'PayTR listesinde henüz görünmüyor; 15 dakika sonra tekrar sorgulayın.');
  return kartIadesiSonuclandir(id, 'reddedildi', 'PayTR iade listesinde bulunamadı; iade yapılmadı.');
}

/** Siparişin kart iadesi özeti (kuruş) */
export function kartIadeOzeti(s: Pick<Siparis, 'no' | 'toplam' | 'kalemler'>, iadeler: KartIadesi[]) {
  const bu = iadeler.filter((x) => x.siparisNo === s.no).sort((a, b) => b.tarih.localeCompare(a.tarih));
  const odenen = Math.round(s.toplam * 100);
  const iadeEdilen = bu.filter((x) => x.durum === 'tamam').reduce((t, x) => t + x.tutar, 0);
  const belirsiz = bu.filter((x) => x.durum === 'bekliyor' || x.durum === 'belirsiz');
  const ayrilan = belirsiz.reduce((t, x) => t + x.tutar, 0);
  // Panelden kaydedilmiş, parası henüz dönmemiş kısmi iadeler: formdaki öneri
  const bekleyen = s.kalemler.flatMap((k) => k.iadeler ?? []).filter((x) => x.paraDurumu === 'bekliyor').reduce((t, x) => t + (x.paraIadesi ?? 0), 0);
  const kalan = Math.max(0, odenen - iadeEdilen - ayrilan);
  return { kayitlar: bu, odenen, iadeEdilen, belirsiz, kalan, oneri: Math.min(kalan, Math.max(0, bekleyen - iadeEdilen)) };
}
