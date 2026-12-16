import { koliBelgeleriYolu } from './panelNavigasyon';
import { magazaOku, siparisleriOku } from './depo';
import { Katalog } from './katalog';
import { iadeEdildi, stokAyrilamadi } from './siparisAkisi';
import { onayliSatis } from './yonetimRapor';
import { finansOku } from './finansDepo';
import { belgeGecerli, finansGunu, finansPara } from './finans';
import { satisDefteri } from './satisDefteri';
import { bekleyenHakedis, gorevler, sonTrendyolEkstresi, type Gorev, type HakedisKanali } from './onMuhasebe';
import { YEDEK_ARALIGI_GUN, sonYedekTarihi } from './yedek';
import { tumYorumlar } from './yorum';
import { KANALLAR, KANAL_LISTESI, bosAyarlar, pazaryerindeYanlisStokKanallari, rutinStokUyarisiVarMi, testKaydiMi, type Kanal } from './pazaryeri';
import { envanterAyarlariOku, pazaryeriSiparisleriOku } from './pazaryeriDepo';
import { pazaryeriApiDurumu } from './pazaryeriApi';
import { pazaryeriDurumu } from '../components/yonetim/pazaryeriGorunumu';
import { faturaAdaylari, type FaturaAdayi } from './faturaMerkezi';
import { faturaAktarimGrubu } from './faturaTaslak';
import { webAyrilanAdetleri } from './depo';
import { hataliEpostalariOku } from './bildirim';
import { ONCELIK, ozTanilama, pazaryeriKargoAcil, webKargoAcil, type OncelikGrubu } from './ozTanilama';
import { sonKargoFirmalari } from './pazaryeriDepo';

const TON_SIRASI = { kirmizi: 0, turuncu: 1, gri: 2 } as const;
export type IsEtkisi = { kategori: 'sla' | 'stok' | 'belge' | 'finans' | 'kanal' | 'genel'; metin: string };
/** İşin son tarihi (V2 · 2.2): kargo son anı, yasal fatura süresi, vade günü. gunluk: saat değil gün önemli */
export type IsSonTarihi = { an: number; gunluk?: boolean };
export type PanelIsi = {
  kimlik: string;
  ad: string;
  sayi: number | string;
  url: string;
  ton: 'turuncu' | 'kirmizi' | 'gri';
  aciklama?: string;
  eylem?: string;
  kanal?: 'web' | 'trendyol' | 'hepsiburada';
  grup?: OncelikGrubu;
  etki: IsEtkisi;
  /** Bu işe özgü risk (genel kategori metni yerine) */
  risk?: string;
  sonTarih?: IsSonTarihi;
};

/**
 * İş Merkezi sırası (P1-1, işletme sahibinin önceliği): kargoya yetişecek → süresi yaklaşan fatura/iade → stok uyuşmazlığı →
 * reddedilen fiyat/stok/API → finans/hakediş farkı → zararına ürün → eksik maliyet/vergi → diğer. Aynı grupta kırmızı önce.
 */
export const isSirasi = (x: { grup?: OncelikGrubu; ton: keyof typeof TON_SIRASI }) => ONCELIK[x.grup ?? 'diger'] * 10 + TON_SIRASI[x.ton];

/** Aynı sorunun birden fazla görev üretmesini engeller (PB-04); çakışmada daha yüksek öncelikli kayıt korunur. */
export function gorevleriTekillestir<T extends { kimlik?: string; ad: string; url: string; ton: keyof typeof TON_SIRASI; grup?: OncelikGrubu }>(liste: T[]): T[] {
  const harita = new Map<string, T>();
  for (const x of liste) {
    const anahtar = x.kimlik || `${x.url}::${x.ad.toLocaleLowerCase('tr-TR').trim()}`;
    const mevcut = harita.get(anahtar);
    if (!mevcut || isSirasi(x) < isSirasi(mevcut)) harita.set(anahtar, x);
  }
  return [...harita.values()];
}

export function isEtkisiBelirle(x: { grup?: OncelikGrubu; ton: 'turuncu' | 'kirmizi' | 'gri'; sayi: number | string; ad: string; risk?: string }): IsEtkisi {
  // İşe özgü risk yazılmışsa o gösterilir; kategori yine gruba göre (aynı genel cümle her satırda tekrar etmesin · V2 · 2.2)
  if (x.risk) return { ...isEtkisiBelirle({ ...x, risk: undefined }), metin: x.risk };
  if (x.grup === 'kargo') {
    return { kategori: 'sla', metin: x.ton === 'kirmizi' ? 'Geç kargolama cezası ve mağaza puanı kaybı riski.' : 'Günlük kargo teslim akışı bekliyor.' };
  }
  if (x.grup === 'stok') {
    return { kategori: 'stok', metin: x.ton === 'kirmizi' ? 'Aşırı satış (stoksuz sipariş) veya iptal cezası riski.' : 'Stok tükenme ve satış kaybı riski.' };
  }
  if (x.grup === 'sureli') {
    return { kategori: 'belge', metin: x.ton === 'kirmizi' ? 'Yasal fatura süresi veya müşteri iade SLA riski.' : 'Belge veya müşteri işlemi bekliyor.' };
  }
  if (x.grup === 'zarar') {
    return { kategori: 'finans', metin: 'Satış kârlılığı veya zararına satış riski.' };
  }
  if (x.grup === 'finans') {
    const tutar = typeof x.sayi === 'string' && x.sayi.includes('TL') ? `İlgili tutar: ${x.sayi}. ` : '';
    return { kategori: 'finans', metin: `${tutar}Finansal kayıt, hakediş veya cari doğruluğunu etkiler.` };
  }
  if (x.grup === 'red') {
    return { kategori: 'kanal', metin: 'Pazaryeri veya otomatik entegrasyon kesintisi.' };
  }
  if (x.grup === 'eksik') {
    return { kategori: 'finans', metin: 'Kâr ve fiyatlandırma hesabı için maliyet, komisyon veya desi eksik.' };
  }
  return { kategori: 'genel', metin: 'Operasyonel düzen ve mağaza görünümü.' };
}

const isKimligi = (x: { url: string; ad: string; kanal?: string; grup?: string }) =>
  `${x.grup ?? 'diger'}:${x.kanal ?? 'tum'}:${x.url}:${x.ad.replace(/\d+/g, '#').toLocaleLowerCase('tr-TR').slice(0, 48)}`;

export async function panelIsleriniOku() {
  let okumaHatasi: string | undefined;
  const [m, tum, finans, sonYedek, yorumlar, pazar, envanter, firmalar, hataliEposta] = await Promise.all([
    magazaOku(), siparisleriOku(), finansOku(), sonYedekTarihi().catch(() => undefined), tumYorumlar().catch(() => []),
    // Okunamayan sipariş listesi "sipariş yok" sayılmaz: görev listesi yarım veriyle "her şey tamam" göstermesin (QA02-003)
    pazaryeriSiparisleriOku().catch((e: unknown) => { okumaHatasi = e instanceof Error ? e.message : 'Pazaryeri siparişleri okunamadı.'; return []; }),
    envanterAyarlariOku().catch((e: unknown) => { okumaHatasi ??= e instanceof Error ? e.message : 'Kanal ayarları okunamadı.'; return bosAyarlar(); }),
    sonKargoFirmalari().catch(() => ({})),
    hataliEpostalariOku(50).then((l) => l.length, () => undefined),
  ]);
  const bekleyenYorum = yorumlar.filter((y) => y.durum === 'bekliyor').length;
  const yedekGun = sonYedek ? Math.floor((Date.now() - Date.parse(sonYedek)) / 86_400_000) : undefined;
  const yedekGerekli = yedekGun === undefined || yedekGun >= YEDEK_ARALIGI_GUN;
  const siparisler = tum.filter((s) => !s.paytr?.test).sort((a, b) => Date.parse(b.tarih) - Date.parse(a.tarih));
  const hazirlanacak = siparisler.filter((s) => s.durum === 'odendi' && !stokAyrilamadi(s));
  const kargolanacak = siparisler.filter((s) => s.durum === 'hazirlaniyor');
  // Kargo SLA (P1-1): bugün kesimden önce ödenmiş web siparişi kesime 2 saatten az kala "Önce bunlar"a çıkar (normal satırdan düşer)
  const simdiAn = Date.now();
  const webAcil = [...hazirlanacak, ...kargolanacak].filter((s) => webKargoAcil(s, m.site.kargo.kesimSaati, simdiAn));
  const webAcilNo = new Set(webAcil.map((s) => s.no));
  const belgesiz = siparisler.filter((s) => onayliSatis(s) && !finans.belgeler.some((b) => b.siparisNo === s.no && belgeGecerli(b)));
  const faturaListesi = faturaAdaylari(finans, siparisler, pazar, envanter);
  const faturasiz = faturaListesi.filter((x) => !x.fatura);
  /** Faturalar ekranının kartlarıyla aynı gruplar (lib/faturaTaslak.ts); panelde taslak onayı yoktur */
  const faturaGrubu = (...g: NonNullable<ReturnType<typeof faturaAktarimGrubu>>[]) => faturasiz.filter((x) => { const gr = faturaAktarimGrubu(x, simdiAn); return !!gr && g.includes(gr); });
  const sureYaklasan = faturasiz.filter((x) => x.taslak.kontroller.some((k) => k.kod === 'sure'));
  // Tekilleştirme (P1-1): süresi dolan fatura ayrı satırda ikinci kez sayılmaz; ilgili taslak grubunun rengi yükselir.
  // Yalnız hiçbir taslak grubuna girmeyenler (taslağı henüz yok) ayrı satırda kalır.
  const sureKiyas = (l: FaturaAdayi[]) => l.filter((x) => sureYaklasan.includes(x));
  const sureNotu = (l: FaturaAdayi[]) => sureKiyas(l).length ? ` ${sureKiyas(l).length} tanesinin yasal süresi dolmak üzere.` : '';
  const sureTonu = (l: FaturaAdayi[], normal: 'turuncu' | 'kirmizi') => sureKiyas(l).length ? 'kirmizi' as const : normal;
  const taslakGruplari = new Set<FaturaAdayi['taslak']['durum']>(['eksik', 'inceleme', 'degisti', 'onayli', 'gib']);
  const sureliKalan = sureYaklasan.filter((x) => !taslakGruplari.has(x.taslak.durum));
  const faturaIletilmedi = faturaListesi.filter((x) => x.fatura && ['bekliyor', 'hata'].includes(x.fatura.iletim.durum));
  const odemeKontrol = siparisler.filter((s) => s.durum === 'odeme-bekliyor' && !s.paytr);
  const stokUyusmazligi = siparisler.filter((s) => stokAyrilamadi(s) && s.durum !== 'iptal' && !iadeEdildi(s));
  const iptalKargo = siparisler.filter((s) => s.durum === 'iptal' && s.kargoTakip);
  const belgeHatasi = finans.belgeler.filter((b) => b.durum === 'hata');
  // Satış defteri bir kez okunur: İş Merkezi'nin bu ay kârı, bekleyen hakediş ve finans görevleri aynı satırlardan (denetim T-A1)
  const bugun = finansGunu();
  const ayBaslangici = bugun.slice(0, 7) + '-01';
  const defter = satisDefteri({ webSiparisleri: tum, pazaryeriSiparisleri: pazar, magaza: m, finans, envanter, son: bugun });
  // Finans Özeti "Pazaryerinde bekleyen hakediş" ile aynı hesap ve aynı dönem
  const hakedis = bekleyenHakedis(finans, defter, ayBaslangici, bugun, bugun);
  const HAKEDIS_ADLARI: Record<HakedisKanali, string> = { trendyol: 'Trendyol', hepsiburada: 'Hepsiburada', web: 'Web (PayTR)' };
  // Finans görevleri Finans Özeti'ndekiyle aynı fonksiyondan; fatura sayısı aşağıdaki fatura işiyle aynı liste (faturaAdaylari)
  // Kanala bağlı (satışta) ama komisyon oranı olmayan ilanlar: kârları hesaplanamaz
  const komisyonsuz = m.urunler.filter((u) => u.durum === 'yayinda' && (
    (envanter.kanallar.trendyol.urunler[u.id]?.kod && envanter.kanallar.trendyol.urunler[u.id]?.satista !== false && envanter.kanallar.trendyol.urunler[u.id]?.komisyonBp === undefined)
    || (envanter.kanallar.hepsiburada.urunler[u.id]?.kod && envanter.kanallar.hepsiburada.urunler[u.id]?.satista !== false
      && envanter.kanallar.hepsiburada.urunler[u.id]?.komisyonBp === undefined && finans.hbUrunler[u.id]?.oranBp === undefined && !finans.hbUrunler[u.id]?.kategori)
  )).map((u) => u.id);
  const finansGorevleri = gorevler(finans, defter, m, bugun, sonTrendyolEkstresi(finans), faturasiz.length, komisyonsuz)
    .filter((g) => g.kod !== 'fatura'); // İş Merkezi'nde fatura işi zaten 1/3–3/3 adımlarıyla ayrı satırda
  const GOREV_EYLEMI: Record<string, string> = {
    maliyet: 'Maliyet Gir', 'maliyet-gecmisi': 'Maliyet Geçmişini Tamamla', 'eksik-satis': 'Satışları Gör', zarar: 'Kârlılığı Aç', hedef: 'Kârlılığı Aç', 'alis-taslak': 'Faturaları Onayla',
    'vade-gecti': 'Cariyi Aç', vade: 'Cariyi Aç', pos: 'Oranı Gir', gun: 'Günü Kapat', ekstre: 'Hakedişi Aç',
    paketleme: 'Paketleme Gir', desi: 'Desi Gir', komisyon: 'Oranları Aç', 'kargo-faturasi': 'Hakedişi Aç', 'kargo-kdv': 'Hakedişi Aç',
  };
  // Finans görevlerinin öncelik grubu: zarar → "zararına ürün", maliyet/komisyon/desi/paketleme → "eksik bilgi", diğerleri finans
  const GOREV_GRUBU: Record<string, OncelikGrubu> = {
    zarar: 'zarar', hedef: 'zarar', maliyet: 'eksik', 'maliyet-gecmisi': 'eksik', 'eksik-satis': 'eksik', paketleme: 'eksik', desi: 'eksik', komisyon: 'eksik', pos: 'eksik',
    'kart-iade': 'sureli', gun: 'diger',
  };
  // Finans görevlerinin işe özgü riski (V2 · 2.2): her satırda aynı genel cümle yerine ne bozulduğu
  const GOREV_RISKI: Record<string, string> = {
    maliyet: 'Alış maliyeti olmadan bu ürünün kârı ve fiyat önerisi hesaplanamaz.', 'maliyet-gecmisi': 'Geçmiş satışların kârı eksik maliyet yüzünden hesaplanamıyor.',
    'eksik-satis': 'Bu satışlar kâr toplamına girmiyor; kâr olduğundan farklı görünür.', zarar: 'Bu fiyattan yapılan her satış zarar ettiriyor.', hedef: 'Kâr marjı hedefin altında.',
    'alis-taslak': 'Onaylanmayan alış faturası cariye ve alış KDV’sine girmez.', 'vade-gecti': 'Vadesi geçen borç tedarikçi ilişkisini ve sonraki alımları etkiler.',
    vade: 'Ödeme vade gününde yapılmalı.', pos: 'POS oranı olmadan web kârı eksik hesaplanır.', ekstre: 'Ekstre yüklenmeden kanal kesintileri ve hakediş tahmini kalır.',
    paketleme: 'Paketleme gideri eksik; kâr olduğundan yüksek görünür.', desi: 'Desi eksik; kargo gideri ve kâr eksik hesaplanır.', komisyon: 'Komisyon oranı olmadan kanal kârı hesaplanamaz.',
    'kargo-faturasi': 'Kargo faturası işlenmeden kargo gideri tahmini kalır.', 'kargo-kdv': 'Kargo KDV’si ayrılmadan KDV hesabı eksik kalır.', 'kart-iade': 'Kart iadesi doğrulanmadan müşterinin parası belirsiz kalır.',
  };
  const gorevIsi = (g: Gorev) => ({
    ad: g.metin, aciklama: 'Finans', eylem: GOREV_EYLEMI[g.kod.split(':')[0]!], risk: GOREV_RISKI[g.kod.split(':')[0]!], sonTarih: gunSonu(g.sonTarih),
    sayi: g.sayi ?? '!', url: g.href, ton: g.seviye === 'bilgi' ? 'gri' as const : g.seviye, grup: GOREV_GRUBU[g.kod.split(':')[0]!] ?? 'finans',
  });
  const negatifVeyaYanlisStok = m.urunler.filter((u) => u.stok < 0 || pazaryerindeYanlisStokKanallari(u, envanter).length > 0);
  const tukenen = m.urunler.filter((u) => u.durum === 'yayinda' && u.stok === 0 && !envanter.bilerekStoktaYok[u.id]);
  const bilerekSifirSayisi = m.urunler.filter((u) => u.durum === 'yayinda' && u.stok === 0 && envanter.bilerekStoktaYok[u.id] && pazaryerindeYanlisStokKanallari(u, envanter).length === 0).length;
  const kritikStok = m.urunler.filter((u) => u.durum === 'yayinda' && u.stok > 0 && rutinStokUyarisiVarMi(u, envanter));
  const simdi = Date.now();
  const urunIdleri = new Set(m.urunler.map((u) => u.id));
  const canliPazar = pazar.filter((s) => !s.stokDisi && !testKaydiMi(s) && pazaryeriApiDurumu(s.kanal) !== 'test');
  const pazarDurum = canliPazar.map((s) => ({ s, d: pazaryeriDurumu(s, simdi, urunIdleri) }));
  const pazarHazirlanacak = (k: Kanal) => pazarDurum.filter(({ s, d }) => s.kanal === k && (d.hazirlanacak || d.hazirlaniyor)).length;
  // Kargo SLA: son kargolama anına 4 saatten az kalan ya da geçen paketler ayrı (kırmızı) satırda; normal satırdan düşülür
  const pazarAcil = (k: Kanal) => pazarDurum.filter(({ s, d }) => s.kanal === k && (d.hazirlanacak || d.hazirlaniyor) && pazaryeriKargoAcil(d.sonKargo, simdi));
  const saatYaz = (t: number) => new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(t);
  const pazarKontrol = pazarDurum.filter(({ d }) => d.uyari.some((u) => u.renk === 'kirmizi')).length;
  const kanalHatasi = KANAL_LISTESI.filter((k) => envanter.kanallar[k].sonApiHata || envanter.kanallar[k].sonStokHata);
  const kanalGecikti = KANAL_LISTESI.filter((k) => {
    const a = envanter.kanallar[k];
    return pazaryeriApiDurumu(k) === 'canli' && a.stokBaslangic && !kanalHatasi.includes(k)
      && (!a.sonOtomatikApi || simdi - Date.parse(a.sonOtomatikApi) > 30 * 60_000);
  });
  const fotosuz = m.urunler.filter((u) => !u.gorseller.length && u.durum === 'yayinda');
  const k = new Katalog(m);
  const taslakSetler = m.setler.filter((s) => s.durum === 'taslak' && k.setEngelleri(s).length === 0);

  /** Açık iade taleplerinin özeti: "11886249284 · Rondo — Bedeni küçük geldi" (en fazla 3), ardından ne yapılacağı */
  const iadeAciklama = (k: Kanal, bekliyor: boolean, ne: string) => {
    const l = (envanter.kanallar[k].iade?.liste ?? []).filter((x) => x.bekliyor === bekliyor);
    const ozet = l.slice(0, 3).map((x) => `${x.siparisNo} · ${x.urun}${x.sebep ? ' — ' + x.sebep : ''}`).join(' | ');
    return ozet ? `${ozet}${l.length > 3 ? ` (+${l.length - 3})` : ''}. ${ne}` : ne;
  };
  type Is = { ad: string; sayi: number | string; url: string; ton: 'turuncu' | 'kirmizi' | 'gri'; aciklama?: string; eylem?: string; kanal?: 'web' | 'trendyol' | 'hepsiburada'; grup?: OncelikGrubu; risk?: string; sonTarih?: IsSonTarihi };
  /** Son tarihler: listedeki en erken an (geçersiz tarihler atlanır) */
  const enErken = (anlar: number[], gunluk?: boolean): IsSonTarihi | undefined => { const l = anlar.filter(Number.isFinite); return l.length ? { an: Math.min(...l), ...(gunluk ? { gunluk } : {}) } : undefined; };
  // Fatura (VUK 231/5): kargoya verildiği günden itibaren 7 gün; son gün = gönderim + 6. gün sonu (faturaTaslak "sure" denetimiyle aynı sayım)
  const faturaSonu = (l: FaturaAdayi[]) => enErken(l.map((x) => x.internet?.gonderimGercek).filter((g): g is string => !!g).map((g) => Date.parse(g + 'T00:00:00+03:00') + 7 * 86_400_000 - 60_000), true);
  const webKesimAni = Date.parse(`${bugun}T${String(m.site.kargo.kesimSaati).padStart(2, '0')}:00:00+03:00`);
  const pazarNormalSonu = (k: Kanal) => enErken(pazarDurum.filter(({ s, d }) => s.kanal === k && (d.hazirlanacak || d.hazirlaniyor) && !pazaryeriKargoAcil(d.sonKargo, simdi)).map(({ d }) => d.sonKargo));
  const gunSonu = (gun?: string) => gun ? { an: Date.parse(gun + 'T23:59:00+03:00'), gunluk: true } : undefined;
  const hbYuklenecek = faturaIletilmedi.filter((x) => x.kanal === 'hepsiburada' && x.fatura?.iletim.durum === 'bekliyor').length;
  const isler: Is[] = ([
    { ad: 'Pazaryeri siparişleri okunamadı — liste eksik', risk: 'Eksik sipariş listesiyle kargo süresi yaklaşan paket gözden kaçabilir.', aciklama: okumaHatasi, eylem: 'Servis Kontrolü Aç', sayi: okumaHatasi ? '!' : 0, url: '/yonetim/servis-kontrol', ton: 'kirmizi', grup: 'kargo' },
    // Kargo SLA: bugün kargoya yetişmeli (web aynı gün sözü, pazaryeri son kargolama anı)
    { ad: `Bugün kargoya yetişmeli: web (kesim ${m.site.kargo.kesimSaati}:00)`, risk: 'Sitedeki “aynı gün kargo” sözü tutulmazsa müşteri şikâyeti ve iptal talebi gelebilir.', sonTarih: { an: webKesimAni }, aciklama: `${webAcil.slice(0, 3).map((s) => s.no).join(', ')}${webAcil.length > 3 ? ` (+${webAcil.length - 3})` : ''}. Bugün kesimden önce ödendi; “aynı gün kargo” sözü için paketleyip teslim edin.`, eylem: 'Hemen Hazırla', kanal: 'web', sayi: webAcil.length, url: webAcil.length === 1 ? '/yonetim/siparisler?durum=islem&kanal=web&sec=' + encodeURIComponent('web:' + webAcil[0]!.no) : '/yonetim/siparisler?durum=islem&kanal=web', ton: 'kirmizi', grup: 'kargo' },
    ...KANAL_LISTESI.map((k) => {
      const l = pazarAcil(k);
      const gecen = l.filter(({ d }) => d.sonKargo <= simdi).length;
      return { ad: `${KANALLAR[k]}: kargoya son ${gecen ? 'süresi geçti' : '4 saatten az kaldı'}`, risk: `Son kargolama süresi aşılırsa ${KANALLAR[k]} gecikme cezası keser ve mağaza puanı düşer.`, sonTarih: enErken(l.map(({ d }) => d.sonKargo)), aciklama: `${l.slice(0, 3).map(({ s, d }) => `${s.siparisNo} (son ${saatYaz(d.sonKargo)})`).join(', ')}${l.length > 3 ? ` (+${l.length - 3})` : ''}. Geç kargolama ${KANALLAR[k]} cezası ve mağaza puanı kaybı doğurur.`, eylem: 'Hemen Kargola', kanal: k, sayi: l.length, url: `/yonetim/siparisler?kanal=${k}&durum=islem`, ton: 'kirmizi' as const, grup: 'kargo' as const };
    }),
    { ad: 'Ödeme alındı, stok ayrılamadı', risk: 'Ürün başka kanaldan satılırsa ödemesi alınmış sipariş karşılanamaz.', aciklama: 'Siparişi açıp stoğu ayırın veya geri ödemeyi doğrulayıp iptal edin.', eylem: 'Stoğu Ayır', kanal: 'web', sayi: stokUyusmazligi.length, url: stokUyusmazligi.length === 1 ? '/yonetim/siparisler?durum=kontrol&sec=' + encodeURIComponent('web:' + stokUyusmazligi[0]!.no) : '/yonetim/siparisler?durum=kontrol&kanal=web', ton: 'kirmizi', grup: 'stok' },
    { ad: 'Negatif stok veya pazaryerinde yanlış stok adedi', risk: 'Depoda olmayan ürün pazaryerinde satılabilir; iptal edilen sipariş için kanal cezası doğar.', aciklama: 'Depoda 0/eksi olan ürün pazaryerinde hâlâ stoklu görünüyor; aşırı satışı önlemek için hemen eşitleyin.', eylem: 'Hemen Eşitle', sayi: negatifVeyaYanlisStok.length, url: '/yonetim/fiyatlar', ton: 'kirmizi', grup: 'stok' },
    { ad: 'İptal edildi ama kargo takip numarası var', risk: 'Gönderi durdurulmazsa ürün müşteriye gider; ürün ve kargo ücreti kaybedilir.', aciklama: 'Gönderiyi kargo firmasından durdurup siparişi kontrol edin.', eylem: 'Siparişi Kontrol Et', kanal: 'web', sayi: iptalKargo.length, url: iptalKargo.length === 1 ? '/yonetim/siparisler?durum=iptal&sec=' + encodeURIComponent('web:' + iptalKargo[0]!.no) : '/yonetim/siparisler?durum=iptal', ton: 'kirmizi', grup: 'kargo' },
    { ad: 'Hazırlanacak web siparişleri', risk: 'Bekleyen sipariş müşterinin teslim süresini uzatır.', aciklama: 'Sipariş çalışma panelinden tek tıkla hazırlamaya alın.', eylem: 'Siparişleri Hazırla', kanal: 'web', sayi: hazirlanacak.filter((s) => !webAcilNo.has(s.no)).length, url: '/yonetim/siparisler?durum=hazirlanacak&kanal=web', ton: 'turuncu', grup: 'kargo' },
    { ad: 'Kargoya verilecek web siparişleri', risk: 'Takip numarası girilmeden müşteri kargosunu izleyemez.', aciklama: 'Paketi teslim edin ve kargo takip numarasını kaydedin.', eylem: 'Kargoya Ver', kanal: 'web', sayi: kargolanacak.filter((s) => !webAcilNo.has(s.no)).length, url: '/yonetim/siparisler?durum=hazirlaniyor&kanal=web', ton: 'turuncu', grup: 'kargo' },
    // Fatura taslakları: her iş Faturalar ekranının filtreli görünümüne gider (form burada tekrarlanmaz). Süresi dolanlar ayrı satır değil, grubun rengini yükseltir.
    { ad: 'Bilgi gereken fatura taslakları', risk: 'Bilgi tamamlanmadan fatura GİB’e aktarılamaz; 7 günlük yasal süre işlemeye devam eder.', sonTarih: faturaSonu(faturaGrubu('eksik')), aciklama: 'Fatura adresi, vergi, sevk veya tutar bilgisi eksik ya da uyuşmuyor. Tamamlanınca GİB’e Aktar düğmesi açılır.' + sureNotu(faturaGrubu('eksik')), eylem: 'Eksiği Tamamla', sayi: faturaGrubu('eksik').length, url: '/yonetim/finans/faturalar?durum=eksik', ton: 'kirmizi', grup: 'sureli' },
    { ad: 'GİB’e aktarılacak / imzalanacak faturalar', risk: 'İmzalanmayan fatura müşteriye ve kanala iletilemez; yasal süre kargoya verildiği günden itibaren 7 gün.', sonTarih: faturaSonu(faturaGrubu('hazir', 'gib')), aciklama: 'GİB’e Aktar düğmesine basın ve portalda imzalayın. Panelde ayrıca onay gerekmez.' + sureNotu(faturaGrubu('hazir', 'gib')), eylem: 'GİB’e Aktar', sayi: faturaGrubu('hazir', 'gib').length, url: '/yonetim/finans/faturalar?durum=onayli', ton: sureTonu(faturaGrubu('hazir', 'gib'), 'turuncu'), grup: 'sureli' },
    { ad: 'Aktarım günü bekleyen fatura taslakları', risk: 'Taslak ertesi gün kendiliğinden hazır olur; şimdilik işlem gerekmez.', sonTarih: faturaSonu(faturaGrubu('planli')), aciklama: '15.00 ve sonrasında gelen siparişin taslağı ertesi gün kendiliğinden hazır olur.' + sureNotu(faturaGrubu('planli')), eylem: 'Taslakları Gör', sayi: faturaGrubu('planli').length, url: '/yonetim/finans/faturalar?durum=inceleme', ton: sureKiyas(faturaGrubu('planli')).length ? 'kirmizi' : 'gri', grup: sureKiyas(faturaGrubu('planli')).length ? 'sureli' : 'diger' },
    { ad: 'Fatura kesildikten sonra iade/iptal: belge gerekli', risk: 'İade belgesi kaydedilmezse KDV ve satış kaydı yanlış kalır.', aciklama: 'Kesilmiş fatura silinmez; iade için düzenlenen/alınan resmî belgeyi Faturalar ekranında kaydedin.', eylem: 'Belgeyi Kaydet', sayi: faturaListesi.filter((x) => x.taslak.durum === 'iade-gerekli').length, url: '/yonetim/finans/faturalar?durum=iade', ton: 'kirmizi', grup: 'sureli' },
    { ad: 'Fatura süresi dolmak üzere (taslağı henüz yok)', risk: 'Süresinde düzenlenmeyen fatura vergi cezası doğurabilir; gecikme varsa muhasebecinize bildirin.', sonTarih: faturaSonu(sureliKalan), aciklama: 'Sipariş 4+ gün önce verildi; fatura teslimden itibaren en geç 7 gün içinde düzenlenmeli.', eylem: 'Faturaları Aç', sayi: sureliKalan.length, url: '/yonetim/finans/faturalar?durum=kesilecek', ton: sureliKalan.some((x) => Date.now() - Date.parse(x.tarih) >= 7 * 86_400_000) ? 'kirmizi' : 'turuncu', grup: 'sureli' },
    // Tekilleştirme: HB'ye yüklenecekler "iletilmedi" kümesinin alt kümesi; tek satırda, kanal kırılımı açıklamada
    { ad: 'Faturası müşteriye / kanala iletilmedi', risk: 'Fatura kesildi ama müşteriye veya kanala ulaşmadı; kanal panelinde faturasız görünür.', aciklama: `Kaydedilen ancak iletimi tamamlanmayan veya hata veren faturalar.${hbYuklenecek ? ` ${hbYuklenecek} tanesi Hepsiburada’ya yüklenecek: PDF’i satıcı paneline yükleyip sipariş panelinde “3/3 Tamamla” işaretleyin.` : ''}`, eylem: hbYuklenecek === faturaIletilmedi.length && hbYuklenecek ? 'Faturaları Yükle' : 'İletimi Tamamla', kanal: hbYuklenecek === faturaIletilmedi.length && hbYuklenecek ? 'hepsiburada' : undefined, sayi: faturaIletilmedi.length, url: hbYuklenecek === faturaIletilmedi.length && hbYuklenecek ? '/yonetim/finans/faturalar?durum=iletilecek&kanal=hepsiburada' : '/yonetim/finans/faturalar?durum=iletilecek', ton: faturaIletilmedi.some((x) => x.fatura?.iletim.durum === 'hata') ? 'kirmizi' : 'turuncu', grup: 'sureli' },
    { ad: 'İç sipariş belgesi hazırlanmamış web siparişleri', risk: 'İsteğe bağlıdır; hazırlanmazsa sipariş akışı etkilenmez.', aciklama: 'İsteğe bağlı koli içi fiş veya sipariş özeti oluşturun.', eylem: 'Siparişleri Gör', kanal: 'web', sayi: belgesiz.length, url: '/yonetim/siparisler?durum=islem&kanal=web', ton: 'gri', grup: 'diger' },
    { ad: 'Hata veren belgeler (yeniden dene)', risk: 'Belge yeniden oluşturulmadan yazdırılamaz.', aciklama: 'Belge oluşturma hatasını kontrol edin.', eylem: 'Belgeleri Aç', sayi: belgeHatasi.length, url: koliBelgeleriYolu, ton: 'kirmizi', grup: 'red' },
    { ad: 'Ödemesi kontrol edilecek (havale/EFT)', risk: 'Ödeme onaylanmadan sipariş hazırlanmaz; müşteri bekler.', aciklama: 'Banka hesabını kontrol edip ödemeyi onaylayın.', eylem: 'Ödemeyi Onayla', kanal: 'web', sayi: odemeKontrol.length, url: '/yonetim/siparisler?durum=odeme-bekleyen&kanal=web', ton: 'turuncu', grup: 'sureli' },
    {
      ad: 'Bankaya geçmesi beklenen hakediş', risk: 'Bilgi: tutar bankaya geçtiğinde kendiliğinden kalkar. Ödeme günü geçtiği hâlde yatmayan tutar varsa kanala sorun.', eylem: 'Hakedişleri Aç', url: '/yonetim/finans/hakedis', ton: 'gri', grup: 'finans',
      aciklama: hakedis.kanallar.filter((k) => k.tutar !== 0).map((k) => `${HAKEDIS_ADLARI[k.kanal]} ${finansPara(k.tutar)}`).join(' · '),
      sayi: hakedis.toplam > 0 ? finansPara(hakedis.toplam) : 0,
    },
    ...finansGorevleri.map(gorevIsi),
    ...kanalHatasi.map((k) => ({ ad: `${KANALLAR[k]} bağlantısında / stok eşitlemesinde sorun var`, risk: `${KANALLAR[k]} ile stok ve sipariş alışverişi durdu; yeni sipariş ve stok değişikliği panele gelmez.`, aciklama: envanter.kanallar[k].sonApiHata || envanter.kanallar[k].sonStokHata, eylem: 'Tanıla ve Onar', kanal: k, sayi: '!', url: '/yonetim/servis-kontrol#' + k, ton: 'kirmizi' as const, grup: 'red' as const })),
    { ad: 'Trendyol’da çift ilan (aynı ürün iki ilanla satışta)', risk: 'Tek ürün iki ilandan satılabilir; stoksuz satış ve iptal cezası doğar.', aciklama: 'Depodaki tek adet iki ilandan satılabilir. Kalacak ilanı seçin; fazlasının stoğu 0 yapılır.', eylem: 'Çift İlanları Çöz', kanal: 'trendyol', sayi: envanter.kanallar.trendyol.ciftIlanlar?.length ?? 0, url: '/yonetim/kanallar/ilanlar/trendyol#cift', ton: 'kirmizi', grup: 'stok' },
    { ad: 'Hepsiburada’da çift ilan (aynı ürün iki ilanla satışta)', risk: 'Tek ürün iki ilandan satılabilir; stoksuz satış ve iptal cezası doğar.', aciklama: 'Depodaki tek adet iki ilandan satılabilir. Kalacak ilanı seçin; fazlasının stoğu 0 yapılır.', eylem: 'Çift İlanları Çöz', kanal: 'hepsiburada', sayi: envanter.kanallar.hepsiburada.ciftIlanlar?.length ?? 0, url: '/yonetim/kanallar/ilanlar/hepsiburada#cift', ton: 'kirmizi', grup: 'stok' },
    { ad: 'Kontrol gereken pazaryeri siparişleri', risk: 'Eşleşmeyen ürün stoktan düşmez; site ve kanal stoğu yanlış kalır.', aciklama: 'Siparişteki uyarıyı açarak stok, eşleşme veya kargo durumunu inceleyin.', eylem: 'Ürünleri Eşleştir / Kontrol Et', sayi: pazarKontrol, url: '/yonetim/siparisler?durum=kontrol', ton: 'kirmizi', grup: 'stok' },
    ...KANAL_LISTESI.map((k) => ({ ad: `${KANALLAR[k]} siparişi hazırlanacak (kargo ${KANALLAR[k]} panelinden)`, risk: `Son kargolama süresi geçerse ${KANALLAR[k]} gecikme cezası keser.`, sonTarih: pazarNormalSonu(k), aciklama: `${KANALLAR[k]} paketlerini hazırlayıp kargoya teslim edin.`, eylem: 'Siparişleri Aç', kanal: k, sayi: pazarHazirlanacak(k) - pazarAcil(k).length, url: `/yonetim/siparisler?kanal=${k}&durum=islem`, ton: 'turuncu' as const, grup: 'kargo' as const })),
    ...kanalGecikti.map((k) => ({
      ad: envanter.kanallar[k].sonOtomatikApi ? `${KANALLAR[k]} otomatik eşitlemesi gecikiyor` : `${KANALLAR[k]} için ilk otomatik çekim bekleniyor`,
      risk: 'Otomatik çekim durursa yeni sipariş ve stok değişiklikleri panele gelmez.',
      aciklama: 'Senkronizasyon ekranından son çekimi kontrol edip yeniden çalıştırın.', eylem: 'Kanalı Aç', kanal: k,
      sayi: '!', url: '/yonetim/kanallar/senkron', ton: 'turuncu' as const, grup: 'red' as const,
    })),
    // İadeler (03.12.2026): müşteri iade başlattığı anda da "Önce bunlar"da görünür; hangi sipariş, ürün ve sebep yazılır.
    { ad: 'Trendyol iadesi depoya ulaştı, onayınız bekleniyor', risk: 'Müşterinin parası onayınızdan sonra iade edilir; bekleme şikâyete yol açar.', aciklama: iadeAciklama('trendyol', true, 'Ürünü kontrol edip iadeyi onaylayın; sonra siparişte “satılabilir / satılamaz” seçin.'), eylem: 'İadeleri Aç', kanal: 'trendyol', sayi: envanter.kanallar.trendyol.iade?.bekleyen ?? 0, url: '/yonetim/siparisler/iadeler?kanal=trendyol', ton: 'kirmizi', grup: 'sureli' },
    { ad: 'Trendyol’da iade başlatıldı (ürün size geri geliyor)', risk: 'Ürün yolda; depoya ulaşınca kontrol edip onaylamanız gerekecek.', aciklama: iadeAciklama('trendyol', false, 'Ürün depoya ulaşınca onayınız istenecek; o sırada ürünü kontrol edin.'), eylem: 'İadeleri Gör', kanal: 'trendyol', sayi: envanter.kanallar.trendyol.iade?.acik ?? 0, url: '/yonetim/siparisler/iadeler?kanal=trendyol', ton: 'kirmizi', grup: 'sureli' },
    { ad: 'Hepsiburada iadesi işleminizi bekliyor', risk: 'Kabul veya ret yapılmadıkça müşteri bekler; mağaza puanı etkilenir.', aciklama: iadeAciklama('hepsiburada', true, 'Ürün depoya ulaştı ya da ön onay istendi; talebi kontrol edip kabul edin veya reddedin.'), eylem: 'İadeleri Aç', kanal: 'hepsiburada', sayi: envanter.kanallar.hepsiburada.iade?.bekleyen ?? 0, url: '/yonetim/siparisler/iadeler?kanal=hepsiburada', ton: 'kirmizi', grup: 'sureli' },
    { ad: 'Hepsiburada’da iade / iptal talebi açıldı', risk: 'Ürün yolda; depoya ulaşınca işleminiz istenecek.', aciklama: iadeAciklama('hepsiburada', false, 'Ürün depoya ulaşınca işleminiz istenecek.'), eylem: 'Talepleri Gör', kanal: 'hepsiburada', sayi: envanter.kanallar.hepsiburada.iade?.acik ?? 0, url: '/yonetim/siparisler/iadeler?kanal=hepsiburada', ton: 'kirmizi', grup: 'sureli' },
    { ad: 'Cevap bekleyen Hepsiburada müşteri sorusu', risk: 'Cevapsız soru satışı kaçırır ve mağaza puanını düşürür.', aciklama: 'Hızlı cevap mağaza puanını ve satışı etkiler; panelden cevaplayın.', eylem: 'Soruları Cevapla', kanal: 'hepsiburada', sayi: envanter.kanallar.hepsiburada.soru?.bekleyen ?? 0, url: '/yonetim/siparisler/sorular?kanal=hepsiburada', ton: 'turuncu' },
    ...KANAL_LISTESI.map((k) => ({
      ad: `${KANALLAR[k]} panelinde değişen stok onayınızı bekliyor`, risk: 'Kanal ve site adedi farklı kaldıkça yanlış stokla satış yapılır.', aciklama: 'Kanaldaki adet siteden farklı. Siteye alınsın mı, yoksa sitedeki adet kanala mı yazılsın?', eylem: 'Stok Farkını Aç', kanal: k,
      sayi: envanter.kanallar[k].disStokPolitikasi === 'onayli' ? Object.values(envanter.kanallar[k].urunler).filter((u) => u.disStok && !u.disStok.karar).length : 0,
      url: '/yonetim/kanallar/senkron#stok-farklari', ton: 'turuncu' as const, grup: 'stok' as const,
    })),
    { ad: 'Cevap bekleyen Trendyol müşteri sorusu', risk: 'Cevapsız soru satışı kaçırır ve mağaza puanını düşürür.', aciklama: 'Hızlı cevap mağaza puanını ve satışı etkiler; panelden cevaplayın.', eylem: 'Soruları Cevapla', kanal: 'trendyol', sayi: envanter.kanallar.trendyol.soru.bekleyen, url: '/yonetim/siparisler/sorular?kanal=trendyol', ton: 'turuncu' },
    { ad: 'Onay bekleyen müşteri değerlendirmesi', risk: 'Onaylanmayan yorum sitede görünmez.', aciklama: 'Teslim edilen siparişlere yazılan müşteri yorumlarını inceleyin.', eylem: 'Yorumları İncele', sayi: bekleyenYorum, url: '/yonetim/yorumlar', ton: 'turuncu' },
    // Tekilleştirme: tükenen ve azalan stok tek satırda (ayrıntı İş Merkezi'nin yan sütununda ilk ürünlerle)
    { risk: tukenen.length ? 'Tükenen ürün sitede satılamıyor; stok geldiyse satış kaçıyor.' : 'Eşiğin altındaki ürün kısa sürede tükenebilir.', ad: tukenen.length ? `Stok uyarısı: ${tukenen.length} ürün tükendi${kritikStok.length ? `, ${kritikStok.length} ürün azaldı` : ''}` : `Azalan stok (${envanter.kritikVarsayilan} adet ve altı)`, aciklama: tukenen.length ? 'Tükenen ürün sitede “stokta yok” görünüyor; stok geldiyse adedi güncelleyin.' : 'Kritik eşik altına inen ürünlerin stoğunu kontrol edin.', eylem: 'Stokları Güncelle', sayi: tukenen.length + kritikStok.length, url: '/yonetim/urunler?filtre=kritik', ton: tukenen.length ? 'kirmizi' : 'turuncu', grup: 'stok' },
    { ad: 'Yayındaki üründe fotoğraf eksik', risk: 'Görselsiz ürün müşteri sayfasında eksik görünür ve daha az satar.', aciklama: 'Müşteri sayfasında görselsiz görünen ürünü tamamlayın.', eylem: 'Fotoğraf Ekle', sayi: fotosuz.length, url: fotosuz.length === 1 ? '/yonetim/urunler/' + fotosuz[0]!.id + '?bolum=fotograf' : '/yonetim/urunler', ton: 'gri' },
    { ad: 'Yayına hazır taslak set', risk: 'Hazır set henüz satışa açılmadı.', aciklama: 'Tüm ürünleri yayında olan taslak seti satışa açabilirsiniz.', eylem: 'Setleri Aç', sayi: taslakSetler.length, url: '/yonetim/setler', ton: 'gri' },
    { risk: 'Yedek yoksa veri kaybında geri dönüş zorlaşır.', ad: yedekGun === undefined ? 'Veri yedeği hiç alınmadı (indir)' : `Aylık veri yedeği zamanı (son: ${yedekGun} gün önce)`, aciklama: 'Mağaza, sipariş ve finans verilerinin yedeğini bilgisayarınıza indirin.', eylem: 'Yedek İndir', sayi: yedekGerekli ? '!' : 0, url: '/yonetim/yedek', ton: 'turuncu' },
    // Öz-tanılama (OPT-06): 10 kural; yalnız okur, hiçbir şeyi kendiliğinden değiştirmez. Çözülen sorun bir sonraki açılışta kendiliğinden kalkar.
    ...ozTanilama({
      magaza: m, webSiparisleri: siparisler, pazar: canliPazar, finans,
      baglam: { finans, ayar: envanter, firmalar, webKargo: m.site.kargo },
      webAyrilan: webAyrilanAdetleri(tum, simdi, m.paytrStokIslemleri), hataliEposta, simdi,
    }).map(({ kod: _k, kesinlik, ...t }) => ({ ...t, ad: kesinlik === 'supheli' ? t.ad + ' · şüphe' : t.ad })),
  ] satisfies Is[]).filter((x) => x.sayi !== 0);
  const zenginIsler: PanelIsi[] = gorevleriTekillestir(
    isler.map((x) => ({
      ...x,
      kimlik: isKimligi(x),
      etki: isEtkisiBelirle(x),
    })),
  );
  zenginIsler.sort((a, b) => isSirasi(a) - isSirasi(b));
  return { magaza: m, siparisler, finans, pazar, envanter, defter, yedekGun, hazirlanacak, kargolanacak, faturasiz, kanalHatasi, kanalGecikti, tukenen, kritikStok, bilerekSifirSayisi, negatifVeyaYanlisStok, isler: zenginIsler, pazarHazirlanacak, hakedis };
}
