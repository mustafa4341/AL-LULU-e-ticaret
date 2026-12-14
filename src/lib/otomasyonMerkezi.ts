/**
 * Otomasyon Merkezi (14.12.2026): kuralların durumu ve işlerin kanıtlı sonucu. YALNIZ okur; ayar tek düzenlendiği ekranda değişir.
 * Üç ayrı bilgi karıştırılmaz: izin (tercih açık mı), erişim (kanal bağlı mı), kanıt (son doğrulanmış çalışma).
 * Zamanlayıcının kurulu olması ya da özette satır bulunması "bitti" kanıtı sayılmaz.
 */
import { faturaAsamasi } from './faturaAsama';
import type { FaturaKaydi } from './finans';
import type { KanalPanelVerisi } from './kanalPanel';
import { YOL } from './panelNavigasyon';
import { KANALLAR, KANAL_LISTESI, type Kanal } from './pazaryeri';

const DAKIKA = 60_000;
export type KuralDurumu = 'calisiyor' | 'gecikti' | 'engelli' | 'kapali' | 'kanitsiz';
export const KURAL_DURUMU: Record<KuralDurumu, [string, 'yesil' | 'turuncu' | 'kirmizi' | 'gri' | 'mavi']> = {
  calisiyor: ['Çalışıyor', 'yesil'], gecikti: ['Gecikiyor', 'turuncu'], engelli: ['Engelli', 'kirmizi'], kapali: ['Kapalı', 'gri'], kanitsiz: ['Açık', 'mavi'],
};
export type OtomasyonKurali = {
  id: string; ad: string; ne: string; grup: 'Sipariş ve stok' | 'Fiyat ve ilan' | 'Belge ve finans' | 'Bildirim';
  durum: KuralDurumu; neden: string; kanit?: string; siklik: string; ayar: { href: string; ad: string };
};

export const IS_DURUMU = {
  'kalici-hata': ['Kalıcı hata', 'kirmizi'], belirsiz: ['Belirsiz', 'kirmizi'], 'gecici-hata': ['Geçici hata', 'turuncu'],
  bekliyor: ['Bekliyor', 'mavi'], atlandi: ['Atlandı', 'gri'], basarili: ['Başarılı', 'yesil'],
} as const;
export type IsDurumu = keyof typeof IS_DURUMU;
export const IS_SURECI = { siparis: 'Sipariş alma', stok: 'Stok', fiyat: 'Fiyat', fatura: 'Fatura', bildirim: 'Anlık bildirim' } as const;
export type IsSureci = keyof typeof IS_SURECI;
export type OtomasyonIsi = { anahtar: string; kanal: Kanal | 'web'; surec: IsSureci; durum: IsDurumu; ad: string; neden: string; tarih?: string; islem?: { ad: string; href: string } };

type Veri = Pick<KanalPanelVerisi, 'ayar' | 'urunler' | 'durum'>;
type Girdi = { v: Veri; faturalar?: FaturaKaydi[]; zamanlayici: boolean; stokYazma: boolean; epostaAcik: boolean; simdi?: number };
const enYeni = (l: (string | undefined)[]) => l.filter((x): x is string => !!x && Number.isFinite(Date.parse(x))).sort((a, b) => Date.parse(a) - Date.parse(b)).pop();

export function otomasyonKurallari({ v, faturalar, zamanlayici, stokYazma, epostaAcik, simdi = Date.now() }: Girdi): OtomasyonKurali[] {
  const ot = v.ayar.otomasyon;
  const BILDIRIM = { href: YOL.ayarlar + '?bolum=bildirim', ad: 'Bildirim ayarları' };
  const KANAL = { href: YOL.kanallar, ad: 'Kanal durumu' };
  const bagli = KANAL_LISTESI.filter((k) => v.durum(k).apiHazir || v.durum(k).bulutBagli);
  const ty = bagli.includes('trendyol');
  const eski = (t: string, dk: number) => simdi - Date.parse(t) > dk * DAKIKA;
  /** Sıra önemli: kapalı > erişim yok > kanıt yok > gecikme */
  const karar = (g: { acik: boolean; kapaliNeden: string; engel?: string | false; kanit?: string; sinirDk?: number }): Pick<OtomasyonKurali, 'durum' | 'neden' | 'kanit'> => {
    if (!g.acik) return { durum: 'kapali', neden: g.kapaliNeden, kanit: g.kanit };
    if (g.engel) return { durum: 'engelli', neden: g.engel, kanit: g.kanit };
    if (!zamanlayici && !bagli.some((k) => v.durum(k).bulutBagli)) return { durum: 'engelli', neden: 'Zamanlayıcı anahtarı bu sunucuda yok; iş kendiliğinden başlamaz.', kanit: g.kanit };
    if (!g.kanit) return { durum: 'kanitsiz', neden: 'Açık, ancak çalıştığını gösteren kayıt henüz yok.' };
    if (g.sinirDk && eski(g.kanit, g.sinirDk)) return { durum: 'gecikti', neden: 'Son kanıtlı çalışma beklenenden eski.', kanit: g.kanit };
    return { durum: 'calisiyor', neden: 'Son çalışma kaydı var.', kanit: g.kanit };
  };
  const kanalEngeli = !bagli.length && 'Bağlı pazaryeri yok.';
  const durumlar = KANAL_LISTESI.map((k) => [k, v.durum(k)] as const);
  const siparisHatasi = durumlar.find(([, d]) => d.k.sonApiHata);
  const stokHatasi = durumlar.find(([, d]) => d.stokHata);
  const baslangicsiz = bagli.filter((k) => !v.ayar.kanallar[k].stokBaslangic);
  const ilanlar = KANAL_LISTESI.flatMap((k) => Object.values(v.ayar.kanallar[k].urunler));
  const iletilen = enYeni((faturalar ?? []).filter((f) => f.iletim.durum === 'gonderildi').map((f) => f.iletim.tarih));
  const izinliKanal = Object.values(ot.faturaIletKanallari).some(Boolean);
  return [
    { id: 'siparis', grup: 'Sipariş ve stok', ad: 'Sipariş alma', ne: 'Pazaryerindeki yeni ve değişen siparişleri panele alır.', siklik: '5 dakikada bir', ayar: KANAL,
      ...karar({ acik: true, kapaliNeden: '', engel: kanalEngeli || (siparisHatasi && `${KANALLAR[siparisHatasi[0]]}: ${siparisHatasi[1].k.sonApiHata}`),
        kanit: enYeni(bagli.map((k) => v.ayar.kanallar[k].sonOtomatikApi)), sinirDk: 30 }) },
    { id: 'stok', grup: 'Sipariş ve stok', ad: 'Ortak stok gönderimi', ne: 'Depo değişince bağlı ilanların adedini günceller.', siklik: 'Stok değişince, en geç 5 dakikada', ayar: KANAL,
      ...karar({ acik: stokYazma, kapaliNeden: 'Sunucuda stok yazma izni kapalı.',
        engel: kanalEngeli || (stokHatasi && `${KANALLAR[stokHatasi[0]]}: ${stokHatasi[1].stokHata}`)
          || (baslangicsiz.length > 0 && `${baslangicsiz.map((k) => KANALLAR[k]).join(' ve ')} için başlangıç sayımı onaylanmadı.`),
        kanit: enYeni(ilanlar.map((e) => e.stokGonderimTarih ?? e.tarih)) }) },
    { id: 'toplama', grup: 'Sipariş ve stok', ad: '“Toplanıyor” bildirimi', ne: 'Yeni Trendyol paketini hemen hazırlanıyor yapar; müşteri iptali kapanır.', siklik: 'Yeni pakette', ayar: BILDIRIM,
      ...karar({ acik: ot.otoToplama, kapaliNeden: 'Tercih kapalı; paketi siz başlatırsınız.', engel: !ty && 'Trendyol bağlı değil.' }) },
    { id: 'fiyat', grup: 'Fiyat ve ilan', ad: 'Otomatik fiyat takibi', ne: 'Yalnız takibi açtığınız ürünlerde kanal fiyatını sizin belirlediğiniz hedefe çeker. Rakibe göre fiyat değiştirmez.', siklik: '5 dakikada bir', ayar: { href: YOL.fiyatKurallari, ad: 'Fiyat kuralları' },
      ...karar({ acik: ot.otoFiyat && ilanlar.some((e) => e.fiyatTakip), kapaliNeden: ot.otoFiyat ? 'Takibi açık ürün yok; fiyat yalnız siz gönderince gider.' : 'Ana anahtar kapalı.', engel: kanalEngeli,
        kanit: enYeni(ilanlar.filter((e) => e.fiyatTakip).map((e) => e.fiyatTarih)) }) },
    { id: 'baglama', grup: 'Fiyat ve ilan', ad: 'İlan bağlama', ne: 'Barkodu veya stok kodu aynı olan ilanı siteye bağlar. Fiyata dokunmaz.', siklik: 'Günde bir', ayar: BILDIRIM,
      ...karar({ acik: ot.otoBagla, kapaliNeden: 'Tercih kapalı.', engel: kanalEngeli, kanit: ot.sonGunluk, sinirDk: 48 * 60 }) },
    { id: 'taslak', grup: 'Fiyat ve ilan', ad: 'Yeni ilanı taslak ekleme', ne: 'Trendyol’da açılan yeni ilanı siteye taslak ürün olarak ekler; yayına almaz.', siklik: 'Saatte bir', ayar: BILDIRIM,
      ...karar({ acik: ot.otoTaslak, kapaliNeden: 'Tercih kapalı.', engel: !ty && 'Trendyol bağlı değil.', kanit: ot.sonTaslakKontrol, sinirDk: 180 }) },
    { id: 'buybox', grup: 'Fiyat ve ilan', ad: 'Buybox okuma', ne: 'Sıranızı ve lider fiyatı okur. Fiyat değiştirmez.', siklik: 'Günde bir', ayar: { href: YOL.buybox, ad: 'Buybox' },
      ...karar({ acik: true, kapaliNeden: '', engel: kanalEngeli, kanit: enYeni(ilanlar.map((e) => e.buybox?.tarih)), sinirDk: 36 * 60 }) },
    { id: 'fatura', grup: 'Belge ve finans', ad: 'Fatura iletimi ve tekrar deneme', ne: 'Doğrulanmış faturayı kanala gönderir; geçici hatada en çok 5 kez yeniden dener.', siklik: 'Kayıttan 2 dakika sonra, tekrar 30 dakikada', ayar: BILDIRIM,
      ...karar({ acik: ot.otomatikFaturaIlet && izinliKanal, kapaliNeden: ot.otomatikFaturaIlet ? 'Ana ayar açık ama hiçbir kanala izin verilmemiş.' : 'Tercih kapalı; faturayı siz gönderirsiniz.', kanit: iletilen }) },
    { id: 'hakedis', grup: 'Belge ve finans', ad: 'Hakediş ve kargo faturası okuma', ne: 'Ekstreyi, kargo kesintilerini ve ilan onaylarını tazeler.', siklik: 'Günde bir', ayar: BILDIRIM,
      ...karar({ acik: ot.gunlukIsler, kapaliNeden: 'Günlük işler kapalı.', engel: !ty && 'Trendyol bağlı değil.', kanit: ot.sonGunluk, sinirDk: 48 * 60 }) },
    { id: 'talepler', grup: 'Bildirim', ad: 'Soru ve iade takibi', ne: 'Cevap bekleyen soruları ve iade taleplerini sayar.', siklik: '30 dakikada bir', ayar: { href: YOL.sorular, ad: 'Müşteri soruları' },
      ...karar({ acik: true, kapaliNeden: '', engel: kanalEngeli, kanit: enYeni(KANAL_LISTESI.flatMap((k) => [v.ayar.kanallar[k].soru.tarih, v.ayar.kanallar[k].iade.tarih])), sinirDk: 120 }) },
    { id: 'eposta', grup: 'Bildirim', ad: 'Yeni sipariş ve kritik stok e-postası', ne: 'Pazaryeri siparişi gelince ve stok eşiğin altına inince size yazar.', siklik: 'Olay anında', ayar: BILDIRIM,
      ...karar({ acik: v.ayar.epostaBildirimi && ot.yeniSiparisBildir, kapaliNeden: 'E-posta bildirimi kapalı.', engel: !epostaAcik && 'E-posta sunucusu bu ortamda bağlı değil.' }) },
  ];
}

/** Kuyruktaki ve sonuçlanan işler: yalnız kaydı olanlar. Sıra: kalıcı hata, belirsiz, geçici hata, bekliyor (eskiden yeniye), atlandı, başarılı. */
export function otomasyonIsleri({ v, faturalar = [], simdi = Date.now() }: Pick<Girdi, 'v' | 'faturalar' | 'simdi'>): OtomasyonIsi[] {
  const l: OtomasyonIsi[] = [];
  const ad = new Map(v.urunler.map((u) => [u.id, `${u.marka} ${u.kisaAd}`]));
  const ot = v.ayar.otomasyon;
  for (const kanal of KANAL_LISTESI) {
    const d = v.durum(kanal);
    const k = d.k;
    if (k.sonApiHata) l.push({ anahtar: kanal + ':api', kanal, surec: 'siparis', durum: 'gecici-hata', ad: 'Siparişler alınamadı', neden: k.sonApiHata, tarih: k.sonApi, islem: { ad: 'Servis kontrolü', href: YOL.servisKontrol } });
    else if (k.sonOtomatikApi) l.push({ anahtar: kanal + ':api', kanal, surec: 'siparis', durum: d.gecikti ? 'bekliyor' : 'basarili', ad: 'Siparişler okundu', neden: d.gecikti ? 'Sonraki okuma gecikti.' : 'Kanal yanıt verdi.', tarih: k.sonOtomatikApi, islem: { ad: 'Siparişleri aç', href: YOL.siparisler + '?kanal=' + kanal } });
    if (d.stokHata) l.push({ anahtar: kanal + ':stok', kanal, surec: 'stok', durum: 'kalici-hata', ad: 'Stok gönderilemedi', neden: d.stokHata, islem: { ad: 'Farkları incele', href: YOL.senkron + '?kanal=' + kanal + '#stok-farklari' } });
    if (k.bekleyenStok) {
      const eski = simdi - Date.parse(k.bekleyenStok.tarih) > 60 * DAKIKA;
      l.push({ anahtar: kanal + ':stok-onay', kanal, surec: 'stok', durum: eski ? 'belirsiz' : 'bekliyor', ad: `${k.bekleyenStok.kalemler.length} ilanın stok onayı`,
        neden: eski ? 'Gönderim var, kanal sonucu dönmedi. Yeniden göndermeden satıcı panelinden kontrol edin.' : 'Kanal sonucu bekleniyor.', tarih: k.bekleyenStok.tarih, islem: { ad: 'Durumu aç', href: YOL.senkron + '#hatalar' } });
    }
    const islenmeyen = d.bildirimler.filter((o) => o.is === 'hata').length;
    if (islenmeyen) l.push({ anahtar: kanal + ':bildirim', kanal, surec: 'bildirim', durum: 'kalici-hata', ad: `${islenmeyen} anlık bildirim işlenemedi`, neden: 'Tekrar denendi. Sipariş, 5 dakikalık okumayla yine alınır.', islem: { ad: 'Bekleyenleri aç', href: YOL.senkron + '#bekleyen' } });
    else if (d.bildirimler.length) l.push({ anahtar: kanal + ':bildirim', kanal, surec: 'bildirim', durum: 'bekliyor', ad: `${d.bildirimler.length} anlık bildirim sırada`, neden: '5 dakikada bir yeniden denenir.', islem: { ad: 'Bekleyenleri aç', href: YOL.senkron + '#bekleyen' } });
    for (const [id, e] of Object.entries(k.urunler)) {
      const ortak = { anahtar: `${kanal}:fiyat:${id}`, kanal, surec: 'fiyat' as const, ad: ad.get(id) ?? id };
      const href = `${YOL.fiyatlar}?gorunum=${kanal}#f-${encodeURIComponent(id)}`;
      if (e.fiyatHata) l.push({ ...ortak, durum: 'kalici-hata', neden: e.fiyatHata, tarih: e.fiyatTarih, islem: { ad: 'Fiyatı düzelt', href } });
      else if (e.fiyatIstek) l.push({ ...ortak, durum: 'bekliyor', neden: 'Fiyat gönderildi, kanal onayı bekleniyor.', tarih: e.fiyatTarih, islem: { ad: 'Fiyatı aç', href } });
      else if (e.fiyatOnay) l.push({ ...ortak, durum: 'basarili', neden: 'Kanal yeni fiyatı kabul etti.', tarih: e.fiyatOnay, islem: { ad: 'Fiyatı aç', href } });
    }
  }
  for (const f of faturalar) {
    if (f.iptal) continue;
    const a = faturaAsamasi(f);
    const ortak = { anahtar: 'fatura:' + f.id, kanal: f.kanal, surec: 'fatura' as const, ad: `Fatura ${f.no}`, tarih: f.iletim.tarih ?? f.olusturma,
      islem: { ad: 'Faturayı aç', href: YOL.faturalar + '?sec=' + encodeURIComponent(f.kanal + ':' + f.kayit) + '#secili' } };
    if (a.kod === 'duzeltme') l.push({ ...ortak, durum: 'kalici-hata', neden: f.iletim.mesaj ?? a.aciklama });
    else if (a.kod === 'belirsiz') l.push({ ...ortak, durum: 'belirsiz', neden: f.iletim.mesaj ?? a.aciklama });
    else if (a.kod === 'deneme') l.push({ ...ortak, durum: 'gecici-hata', neden: `${f.iletim.denemeSayisi ?? 1}. deneme. ${f.iletim.mesaj ?? a.aciklama}` });
    else if (a.kod === 'isleniyor' || (a.kod === 'kontrol' && f.iletim.sonuc === 'kabul')) l.push({ ...ortak, durum: 'bekliyor', neden: a.aciklama });
    else if (a.kod === 'bekliyor') {
      const acik = ot.otomatikFaturaIlet && ot.faturaIletKanallari[f.kanal];
      l.push({ ...ortak, durum: acik ? 'bekliyor' : 'atlandi', neden: acik ? 'Sıradaki çalışmada gönderilir.' : 'Bu kanalda otomatik iletim kapalı; siz gönderirsiniz.' });
    } else if (a.kod === 'dogrulandi') l.push({ ...ortak, durum: 'basarili', neden: a.aciklama });
  }
  const sira = Object.keys(IS_DURUMU) as IsDurumu[];
  const ms = (t?: string) => Date.parse(t ?? '') || 0;
  return l.sort((a, b) => sira.indexOf(a.durum) - sira.indexOf(b.durum)
    || (a.durum === 'basarili' || a.durum === 'atlandi' ? ms(b.tarih) - ms(a.tarih) : ms(a.tarih) - ms(b.tarih)));
}
