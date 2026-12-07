/**
 * Kaydedilmiş faturayı kanalına iletir: Trendyol'a yükler, web müşterisine e-postalar,
 * Hepsiburada'ya imzalı PDF bağlantısını gönderir (API bağlıysa; değilse elle).
 * Fatura sayfası ve zamanlayıcı (otomatik yeniden deneme) ortak kullanır.
 */
import { faturaGonder } from './bildirim';
import { faturaHerkeseAcikAdres } from './faturaBaglantisi';
import type { FaturaKaydi } from './finans';
import { faturaGibHtmlOku, faturaGuncelle, faturaIletimBaslat, faturaIletimBitir } from './finansDepo';
import type { FaturaAdayi } from './faturaMerkezi';
import { hbFaturaLinki, hbSiparisKalemleri } from './hepsiburadaApi';
import { testKaydiMi } from './pazaryeri';
import { PazaryeriApiHatasi, pazaryeriApiDurumu, pazaryeriOrtam } from './pazaryeriApi';
import { tyFaturaDosyasi, tyFaturaLinki, tyPaketFaturaLinkleri } from './trendyolApi';
import type { EnvanterAyarlari } from './pazaryeri';

/**
 * Zamanlayıcının kendiliğinden iletebileceği fatura (OPT-02 güvenli otomasyon): dosyası var, iletilmedi, iptal değil, son 14 gün ve
 *  - GİB XML'i taslakla doğrulanmış (imza alanı var; alıcı, tutar, KDV tuttu — belge kaydı) YA DA
 *  - kullanıcı bu faturanın iletilmesini istemiş (istendi) ya da önceki deneme hata vermiş (tekrar deneme).
 * Elle girilmiş, doğrulanmamış numaralı fatura kullanıcı "İlet" demeden müşteriye/kanala gönderilmez.
 * Hepsiburada yalnız canlı API + PDF (ya da GİB'in HTML görüntüsü) ile; aksi hâlde hiçbir zaman "gönderildi" yazılmaz (elle yüklenir).
 */
export const gibGorunumuVar = (x: FaturaKaydi) => !x.ek && !!x.belge?.portalHtmlSha256;
export function otomatikIletilebilir(x: FaturaKaydi, hbOtomatik: boolean, simdi = Date.now()): boolean {
  if (x.iptal || !(x.ek || gibGorunumuVar(x)) || (x.otomatikIletimKapali && !x.iletim.istendi)) return false;
  if (!(x.kanal === 'trendyol' || x.kanal === 'web' || (x.kanal === 'hepsiburada' && hbOtomatik && (x.ek?.tur === 'application/pdf' || gibGorunumuVar(x))))) return false;
  if (x.iletim.durum !== 'bekliyor' && x.iletim.durum !== 'hata') return false;
  if (x.iletim.sonuc === 'kalici' || x.iletim.sonuc === 'inceleme') return false;
  if (x.iletim.sonuc === 'isleniyor') return simdi - Date.parse(x.iletim.tarih ?? '') >= 120_000;
  if (x.iletim.sonuc === 'gecici' && (x.iletim.denemeSayisi ?? 0) >= 5) return false;
  if (x.iletim.tekrarZamani && Date.parse(x.iletim.tekrarZamani) > simdi) return false;
  if (!(x.belge?.imzali || x.iletim.istendi || x.iletim.durum === 'hata')) return false;
  return simdi - Date.parse(x.olusturma) < 14 * 86_400_000;
}

const OTO_ANAHTAR = { trendyol: 'FATURA_OTO_TRENDYOL', hepsiburada: 'FATURA_OTO_HEPSIBURADA', web: 'FATURA_OTO_WEB' };
/**
 * Kanal bazında otomatik fatura iletimi (07.12.2026): panelde Ayarlar → Otomasyon'dan kanal kanal açılır (varsayılan kapalı).
 * Sunucu ayarı FATURA_OTO_<KANAL>=0 acil durdurmadır (panel açık olsa da iletmez); =1 eski kurulumla uyum için açık sayılır.
 * Ana anahtar otomasyon.otomatikFaturaIlet ayrıca açık olmalıdır (çağıran yer kontrol eder).
 */
export function otomatikFaturaKanaliAcik(kanal: FaturaKaydi['kanal'], ayar?: Pick<EnvanterAyarlari, 'otomasyon'>): boolean {
  const ortam = pazaryeriOrtam(OTO_ANAHTAR[kanal]);
  if (ortam === '0') return false;
  if (ortam === '1') return true;
  return ayar?.otomasyon.faturaIletKanallari?.[kanal] === true;
}

type Iletim = FaturaKaydi['iletim'];

function apiHatasi(e: unknown, kanal: string, tarih: string, deneme: number): Iletim {
  const kod = e instanceof PazaryeriApiHatasi ? e.status : undefined;
  if (kod === 429) {
    const bekle = Math.max(60_000 * 2 ** Math.min(deneme, 6), e instanceof PazaryeriApiHatasi ? e.bekleMs ?? 0 : 0);
    return { durum: 'hata', sonuc: 'gecici', mesaj: kanal + ' istek sınırına ulaşıldı.', tarih, tekrarZamani: new Date(Date.now() + bekle).toISOString() };
  }
  if (kod === undefined || kod === 409 || kod >= 500 || (kod >= 200 && kod < 300)) {
    return { durum: 'hata', sonuc: 'inceleme', mesaj: kanal + ' iletim sonucu belirsiz. Paket üzerindeki belgeyi kontrol edin.', tarih };
  }
  return { durum: 'hata', sonuc: 'kalici', mesaj: kanal + ' iletim isteğini reddetti (HTTP ' + kod + ').', tarih };
}

async function kanalaIlet(a: FaturaAdayi, k: FaturaKaydi, ek: { veri: Buffer; tur: string; ad: string } | undefined, origin: string, zorla: boolean): Promise<Iletim> {
  const tarih = new Date().toISOString();
  // PDF/görsel yoksa GİB'in kendi fatura görüntüsü (HTML) kullanılır: pazaryerine imzalı bağlantısı, web müşterisine e-posta eki
  const gorunum = !ek && k.belge?.portalHtmlSha256 ? await faturaGibHtmlOku(k).catch(() => undefined) : undefined;
  if (!ek && gorunum) ek = { veri: gorunum, tur: 'text/html', ad: 'Fatura-' + k.no + '.html' };
  if (!ek) return { durum: 'bekliyor', mesaj: 'İletim için fatura dosyasını ekleyin.', tarih };
  if (a.iade) return { durum: 'hata', sonuc: 'inceleme', mesaj: 'Siparişte iade veya iptal var. İletimden önce belge ve paket durumunu kontrol edin.', tarih };
  if (a.py && testKaydiMi(a.py)) return { durum: 'bekliyor', mesaj: 'Bu sipariş deneme ortamına ait.', tarih };
  if (k.paketNo && a.paketNo && k.paketNo !== a.paketNo) return { durum: 'hata', sonuc: 'inceleme', mesaj: 'Fatura arşivlendikten sonra paket değişti. Siparişi kontrol edin.', tarih };
  if (a.kanal === 'trendyol') {
    if (pazaryeriApiDurumu('trendyol') !== 'canli' || !a.paketNo) return { durum: 'bekliyor', mesaj: 'Trendyol canlı bağlantısı veya gönderi paketi hazır değil.', tarih };
    try {
      if (ek.tur === 'text/html') {
        // Trendyol dosya olarak yalnız PDF/JPEG/PNG alır: GİB görüntüsü seller-invoice-links ile imzalı bağlantı olarak verilir
        const link = origin === 'https://alluluhome.com' ? faturaHerkeseAcikAdres(origin, k.id) : undefined;
        if (!link) return { durum: 'bekliyor', mesaj: 'Fatura görüntüsünün bağlantısı yalnız canlı sitede üretilir.', tarih };
        await tyFaturaLinki(a.paketNo, link, k.no, Date.parse(k.tarih + 'T00:00:00+03:00'));
      } else await tyFaturaDosyasi(a.paketNo, new File([new Uint8Array(ek.veri)], ek.ad, { type: ek.tur }), k);
      const linkler = await tyPaketFaturaLinkleri(a.siparisNo).catch(() => undefined);
      const gorunuyor = linkler?.has(a.paketNo);
      return { durum: 'gonderildi', sonuc: gorunuyor ? 'kanal' : 'kabul', paketNo: a.paketNo, mesaj: gorunuyor ? 'Trendyol paketi fatura bağlantısını gösteriyor.' : 'Trendyol dosyayı kabul etti. Pakette görünmesi bekleniyor.', tarih };
    } catch (e) {
      return apiHatasi(e, 'Trendyol', tarih, k.iletim.denemeSayisi ?? 0);
    }
  }
  if (a.kanal === 'web') {
    if (!a.web?.musteri.eposta) return { durum: 'bekliyor', mesaj: 'Müşterinin e-posta adresi kayıtlı değil.', tarih };
    const r = await faturaGonder(a.web, k.no, { dosyaAdi: ek.ad, icerik: ek.veri, tur: ek.tur }, origin, zorla);
    if (r === 'gonderildi' || r === 'zaten-gonderildi') return { durum: 'gonderildi', sonuc: 'kabul', mesaj: 'E-posta gönderim kaydı var. Alıcı teslimatı doğrulanmadı.', tarih };
    if (r === 'kapali') return { durum: 'bekliyor', mesaj: 'SMTP bağlantısı kapalı.', tarih };
    return { durum: 'hata', sonuc: 'inceleme', mesaj: 'E-posta iletim sonucu doğrulanamadı. Gönderim kaydını kontrol edin.', tarih };
  }
  const link = origin === 'https://alluluhome.com' ? faturaHerkeseAcikAdres(origin, k.id) : undefined;
  const elle = 'Faturayı Hepsiburada satıcı panelinden yükleyebilir ve panele işleyebilirsiniz.';
  if (pazaryeriApiDurumu('hepsiburada') !== 'canli' || !link) return { durum: 'bekliyor', mesaj: elle, tarih };
  if (ek.tur !== 'application/pdf' && ek.tur !== 'text/html') return { durum: 'bekliyor', mesaj: 'Hepsiburada’ya iletim için PDF ekleyin.', tarih };
  try {
    const kalemler = (await hbSiparisKalemleri(a.siparisNo)).filter((x) => !/^(cancelled|canceled)$/i.test(x.durum));
    const paketler = new Set(kalemler.map((x) => x.paketNo).filter(Boolean));
    if (paketler.size > 1) return { durum: 'hata', sonuc: 'inceleme', mesaj: 'Sipariş birden fazla Hepsiburada paketine ayrıldı. Fatura kapsamını kontrol edin.', tarih };
    const paketNo = kalemler[0]?.paketNo;
    if (!paketNo || kalemler.some((x) => !x.paketNo)) return { durum: 'bekliyor', mesaj: 'Hepsiburada siparişinin tüm etkin kalemleri paketlenmedi.', tarih };
    const bagliPaket = k.paketNo ?? a.paketNo;
    if ((bagliPaket && bagliPaket !== paketNo) || kalemler.some((x) => x.hasInvoice === true)) {
      return { durum: 'hata', sonuc: 'inceleme', mesaj: 'Hepsiburada paketi değişmiş veya önceden fatura eklenmiş. Paketi kontrol edin.', tarih };
    }
    const r = await hbFaturaLinki(paketNo, link);
    if (r === 'zaten-var') return { durum: 'hata', sonuc: 'inceleme', mesaj: 'Hepsiburada paketinde bir fatura var. Mevcut belgeyi kontrol edin.', tarih };
    const son = await hbSiparisKalemleri(a.siparisNo).catch(() => []);
    const guncel = new Map(son.filter((x) => x.paketNo === paketNo).map((x) => [x.id, x.hasInvoice]));
    const gorunuyor = kalemler.every((x) => guncel.get(x.id) === true);
    return { durum: 'gonderildi', sonuc: gorunuyor ? 'kanal' : 'kabul', paketNo, mesaj: gorunuyor ? 'Fatura bağlantısı Hepsiburada paketinde görünüyor.' : 'Hepsiburada bağlantıyı kabul etti. Pakette görünmesi bekleniyor.', tarih };
  } catch (e) {
    return apiHatasi(e, 'Hepsiburada', tarih, k.iletim.denemeSayisi ?? 0);
  }
}

export async function faturaIlet(
  a: FaturaAdayi, k: FaturaKaydi, ek: { veri: Buffer; tur: string; ad: string } | undefined, origin: string, zorla: boolean, kullaniciIstedi = false,
): Promise<Iletim> {
  const baslat = await faturaIletimBaslat(k.id, kullaniciIstedi, zorla);
  if (!baslat.denemeId) return baslat.kayit.iletim;
  const iletim = await kanalaIlet(a, baslat.kayit, ek, origin, zorla).catch((): Iletim => ({
    durum: 'hata', sonuc: 'inceleme', mesaj: 'İletim sonucu doğrulanamadı. Kanalı kontrol edin.', tarih: new Date().toISOString(),
  }));
  return faturaIletimBitir(k.id, baslat.denemeId, iletim);
}

export async function faturaIletiminiSorgula(k: FaturaKaydi): Promise<boolean> {
  const p = k.iletim.paketNo;
  const kanal = k.kanal;
  if (k.iptal || k.iletim.sonuc !== 'kabul' || !p || kanal === 'web' || pazaryeriApiDurumu(kanal) !== 'canli') return false;
  let gorunuyor: boolean;
  if (kanal === 'trendyol') gorunuyor = (await tyPaketFaturaLinkleri(k.siparisNo)).has(p);
  else {
    const kalemler = (await hbSiparisKalemleri(k.siparisNo)).filter((x) => !/^(cancelled|canceled)$/i.test(x.durum));
    gorunuyor = kalemler.length > 0 && kalemler.every((x) => x.paketNo === p && x.hasInvoice === true);
  }
  if (!gorunuyor) return false;
  await faturaGuncelle(k.id, (x) => {
    if (!x.iptal && x.iletim.sonuc === 'kabul' && x.iletim.paketNo === p) {
      x.iletim.sonuc = 'kanal';
      x.iletim.mesaj = 'Fatura ilgili satış kanalındaki pakette görünüyor.';
      x.iletim.tarih = new Date().toISOString();
    }
  });
  return true;
}
