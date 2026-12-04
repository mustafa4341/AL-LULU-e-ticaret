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

export async function panelIsleriniOku() {
  let okumaHatasi: string | undefined;
  const [m, tum, finans, sonYedek, yorumlar, pazar, envanter] = await Promise.all([
    magazaOku(), siparisleriOku(), finansOku(), sonYedekTarihi().catch(() => undefined), tumYorumlar().catch(() => []),
    // Okunamayan sipariş listesi "sipariş yok" sayılmaz: görev listesi yarım veriyle "her şey tamam" göstermesin (QA02-003)
    pazaryeriSiparisleriOku().catch((e: unknown) => { okumaHatasi = e instanceof Error ? e.message : 'Pazaryeri siparişleri okunamadı.'; return []; }),
    envanterAyarlariOku().catch((e: unknown) => { okumaHatasi ??= e instanceof Error ? e.message : 'Kanal ayarları okunamadı.'; return bosAyarlar(); }),
  ]);
  const bekleyenYorum = yorumlar.filter((y) => y.durum === 'bekliyor').length;
  const yedekGun = sonYedek ? Math.floor((Date.now() - Date.parse(sonYedek)) / 86_400_000) : undefined;
  const yedekGerekli = yedekGun === undefined || yedekGun >= YEDEK_ARALIGI_GUN;
  const siparisler = tum.filter((s) => !s.paytr?.test).sort((a, b) => Date.parse(b.tarih) - Date.parse(a.tarih));
  const hazirlanacak = siparisler.filter((s) => s.durum === 'odendi' && !stokAyrilamadi(s));
  const kargolanacak = siparisler.filter((s) => s.durum === 'hazirlaniyor');
  const belgesiz = siparisler.filter((s) => onayliSatis(s) && !finans.belgeler.some((b) => b.siparisNo === s.no && belgeGecerli(b)));
  const faturaListesi = faturaAdaylari(finans, siparisler, pazar, envanter);
  const faturasiz = faturaListesi.filter((x) => !x.fatura);
  const faturaTaslagi = (...d: FaturaAdayi['taslak']['durum'][]) => faturasiz.filter((x) => d.includes(x.taslak.durum));
  const sureYaklasan = faturasiz.filter((x) => x.taslak.kontroller.some((k) => k.kod === 'sure'));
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
  const gorevIsi = (g: Gorev) => ({
    ad: g.metin, aciklama: 'Finans', eylem: GOREV_EYLEMI[g.kod.split(':')[0]!],
    sayi: g.sayi ?? '!', url: g.href, ton: g.seviye === 'bilgi' ? 'gri' as const : g.seviye,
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
  type Is = { ad: string; sayi: number | string; url: string; ton: 'turuncu' | 'kirmizi' | 'gri'; aciklama?: string; eylem?: string; kanal?: 'web' | 'trendyol' | 'hepsiburada' };
  const isler: Is[] = ([
    { ad: 'Pazaryeri siparişleri okunamadı — liste eksik', aciklama: okumaHatasi, eylem: 'Servis Kontrolü Aç', sayi: okumaHatasi ? '!' : 0, url: '/yonetim/servis-kontrol', ton: 'kirmizi' },
    { ad: 'Ödeme alındı, stok ayrılamadı', aciklama: 'Siparişi açıp stoğu ayırın veya geri ödemeyi doğrulayıp iptal edin.', eylem: 'Stoğu Ayır', kanal: 'web', sayi: stokUyusmazligi.length, url: stokUyusmazligi.length === 1 ? '/yonetim/siparisler?durum=kontrol&sec=' + encodeURIComponent('web:' + stokUyusmazligi[0]!.no) : '/yonetim/siparisler?durum=kontrol&kanal=web', ton: 'kirmizi' },
    { ad: 'Negatif stok veya pazaryerinde yanlış stok adedi', aciklama: 'Depoda 0/eksi olan ürün pazaryerinde hâlâ stoklu görünüyor; aşırı satışı önlemek için hemen eşitleyin.', eylem: 'Hemen Eşitle', sayi: negatifVeyaYanlisStok.length, url: '/yonetim/fiyatlar', ton: 'kirmizi' },
    { ad: 'İptal edildi ama kargo takip numarası var', aciklama: 'Gönderiyi kargo firmasından durdurup siparişi kontrol edin.', eylem: 'Siparişi Kontrol Et', kanal: 'web', sayi: iptalKargo.length, url: iptalKargo.length === 1 ? '/yonetim/siparisler?durum=iptal&sec=' + encodeURIComponent('web:' + iptalKargo[0]!.no) : '/yonetim/siparisler?durum=iptal', ton: 'kirmizi' },
    { ad: 'Hazırlanacak web siparişleri', aciklama: 'Sipariş çalışma panelinden tek tıkla hazırlamaya alın.', eylem: 'Siparişleri Hazırla', kanal: 'web', sayi: hazirlanacak.length, url: '/yonetim/siparisler?durum=hazirlanacak&kanal=web', ton: 'turuncu' },
    { ad: 'Kargoya verilecek web siparişleri', aciklama: 'Paketi teslim edin ve kargo takip numarasını kaydedin.', eylem: 'Kargoya Ver', kanal: 'web', sayi: kargolanacak.length, url: '/yonetim/siparisler?durum=hazirlaniyor&kanal=web', ton: 'turuncu' },
    // Fatura taslakları: her iş Faturalar ekranının filtreli görünümüne gider (form burada tekrarlanmaz)
    { ad: 'Eksik bilgili fatura taslakları', aciklama: 'Fatura adresi, vergi bilgisi ya da tutarı eksik/hatalı; onaydan önce tamamlayın.', eylem: 'Eksiği Tamamla', sayi: faturaTaslagi('eksik').length, url: '/yonetim/finans/faturalar?durum=eksik', ton: 'kirmizi' },
    { ad: 'İncelenecek fatura taslakları', aciklama: 'Taslak siparişten hazırlandı; kontrol edip onaylayın.', eylem: 'İncele ve Onayla', sayi: faturaTaslagi('inceleme', 'degisti').length, url: '/yonetim/finans/faturalar?durum=inceleme', ton: 'turuncu' },
    { ad: 'Onaylı, GİB’e aktarılacak / imzalanacak faturalar', aciklama: 'GİB’e aktarın, portalda imzalayın, numarasını Faturalar ekranına kaydedin.', eylem: 'GİB’e Aktar', sayi: faturaTaslagi('onayli', 'gib').length, url: '/yonetim/finans/faturalar?durum=onayli', ton: 'turuncu' },
    { ad: 'Fatura kesildikten sonra iade/iptal: belge gerekli', aciklama: 'Kesilmiş fatura silinmez; iade için düzenlenen/alınan resmî belgeyi Faturalar ekranında kaydedin.', eylem: 'Belgeyi Kaydet', sayi: faturaListesi.filter((x) => x.taslak.durum === 'iade-gerekli').length, url: '/yonetim/finans/faturalar?durum=iade', ton: 'kirmizi' },
    { ad: 'Fatura süresi dolmak üzere', aciklama: 'Sipariş 4+ gün önce verildi; fatura teslimden itibaren en geç 7 gün içinde düzenlenmeli.', eylem: 'Faturaları Aç', sayi: sureYaklasan.length, url: '/yonetim/finans/faturalar?durum=kesilecek', ton: sureYaklasan.some((x) => Date.now() - Date.parse(x.tarih) >= 7 * 86_400_000) ? 'kirmizi' : 'turuncu' },
    { ad: 'Hepsiburada’ya yüklenecek faturalar', sayi: faturaIletilmedi.filter((x) => x.kanal === 'hepsiburada' && x.fatura?.iletim.durum === 'bekliyor').length, url: '/yonetim/finans/faturalar?durum=iletilecek&kanal=hepsiburada', ton: 'turuncu', aciklama: 'PDF’i satıcı paneline yükleyip sipariş panelinde “3/3 Tamamla” işaretleyin.', eylem: 'Faturaları Yükle', kanal: 'hepsiburada' },
    { ad: 'Faturası müşteriye / kanala iletilmedi', aciklama: 'Kaydedilen ancak iletimi tamamlanmayan veya hata veren faturalar.', eylem: 'İletimi Tamamla', sayi: faturaIletilmedi.length, url: '/yonetim/finans/faturalar?durum=iletilecek', ton: faturaIletilmedi.some((x) => x.fatura?.iletim.durum === 'hata') ? 'kirmizi' : 'turuncu' },
    { ad: 'İç sipariş belgesi hazırlanmamış web siparişleri', aciklama: 'İsteğe bağlı koli içi fiş veya sipariş özeti oluşturun.', eylem: 'Siparişleri Gör', kanal: 'web', sayi: belgesiz.length, url: '/yonetim/siparisler?durum=islem&kanal=web', ton: 'gri' },
    { ad: 'Hata veren belgeler (yeniden dene)', aciklama: 'Belge oluşturma hatasını kontrol edin.', eylem: 'Belgeleri Aç', sayi: belgeHatasi.length, url: koliBelgeleriYolu, ton: 'kirmizi' },
    { ad: 'Ödemesi kontrol edilecek (havale/EFT)', aciklama: 'Banka hesabını kontrol edip ödemeyi onaylayın.', eylem: 'Ödemeyi Onayla', kanal: 'web', sayi: odemeKontrol.length, url: '/yonetim/siparisler?durum=odeme-bekleyen&kanal=web', ton: 'turuncu' },
    {
      ad: 'Bankaya geçmesi beklenen hakediş', eylem: 'Hakedişleri Aç', url: '/yonetim/finans/hakedis', ton: 'gri',
      aciklama: hakedis.kanallar.filter((k) => k.tutar !== 0).map((k) => `${HAKEDIS_ADLARI[k.kanal]} ${finansPara(k.tutar)}`).join(' · '),
      sayi: hakedis.toplam > 0 ? finansPara(hakedis.toplam) : 0,
    },
    ...finansGorevleri.map(gorevIsi),
    ...kanalHatasi.map((k) => ({ ad: `${KANALLAR[k]} bağlantısında / stok eşitlemesinde sorun var`, aciklama: envanter.kanallar[k].sonApiHata || envanter.kanallar[k].sonStokHata, eylem: 'Tanıla ve Onar', kanal: k, sayi: '!', url: '/yonetim/servis-kontrol#' + k, ton: 'kirmizi' as const })),
    { ad: 'Trendyol’da çift ilan (aynı ürün iki ilanla satışta)', aciklama: 'Depodaki tek adet iki ilandan satılabilir. Kalacak ilanı seçin; fazlasının stoğu 0 yapılır.', eylem: 'Çift İlanları Çöz', kanal: 'trendyol', sayi: envanter.kanallar.trendyol.ciftIlanlar?.length ?? 0, url: '/yonetim/kanallar/ilanlar/trendyol#cift', ton: 'kirmizi' },
    { ad: 'Hepsiburada’da çift ilan (aynı ürün iki ilanla satışta)', aciklama: 'Depodaki tek adet iki ilandan satılabilir. Kalacak ilanı seçin; fazlasının stoğu 0 yapılır.', eylem: 'Çift İlanları Çöz', kanal: 'hepsiburada', sayi: envanter.kanallar.hepsiburada.ciftIlanlar?.length ?? 0, url: '/yonetim/kanallar/ilanlar/hepsiburada#cift', ton: 'kirmizi' },
    { ad: 'Kontrol gereken pazaryeri siparişleri', aciklama: 'Siparişteki uyarıyı açarak stok, eşleşme veya kargo durumunu inceleyin.', eylem: 'Ürünleri Eşleştir / Kontrol Et', sayi: pazarKontrol, url: '/yonetim/siparisler?durum=kontrol', ton: 'kirmizi' },
    ...KANAL_LISTESI.map((k) => ({ ad: `${KANALLAR[k]} siparişi hazırlanacak (kargo ${KANALLAR[k]} panelinden)`, aciklama: `${KANALLAR[k]} paketlerini hazırlayıp kargoya teslim edin.`, eylem: 'Siparişleri Aç', kanal: k, sayi: pazarHazirlanacak(k), url: `/yonetim/siparisler?kanal=${k}&durum=islem`, ton: 'turuncu' as const })),
    ...kanalGecikti.map((k) => ({
      ad: envanter.kanallar[k].sonOtomatikApi ? `${KANALLAR[k]} otomatik eşitlemesi gecikiyor` : `${KANALLAR[k]} için ilk otomatik çekim bekleniyor`,
      aciklama: 'Senkronizasyon ekranından son çekimi kontrol edip yeniden çalıştırın.', eylem: 'Kanalı Aç', kanal: k,
      sayi: '!', url: '/yonetim/kanallar/senkron', ton: 'turuncu' as const,
    })),
    // İadeler (03.12.2026): müşteri iade başlattığı anda da "Önce bunlar"da görünür; hangi sipariş, ürün ve sebep yazılır.
    { ad: 'Trendyol iadesi depoya ulaştı, onayınız bekleniyor', aciklama: iadeAciklama('trendyol', true, 'Ürünü kontrol edip iadeyi onaylayın; sonra siparişte “satılabilir / satılamaz” seçin.'), eylem: 'İadeleri Aç', kanal: 'trendyol', sayi: envanter.kanallar.trendyol.iade?.bekleyen ?? 0, url: '/yonetim/siparisler/iadeler?kanal=trendyol', ton: 'kirmizi' },
    { ad: 'Trendyol’da iade başlatıldı (ürün size geri geliyor)', aciklama: iadeAciklama('trendyol', false, 'Ürün depoya ulaşınca onayınız istenecek; o sırada ürünü kontrol edin.'), eylem: 'İadeleri Gör', kanal: 'trendyol', sayi: envanter.kanallar.trendyol.iade?.acik ?? 0, url: '/yonetim/siparisler/iadeler?kanal=trendyol', ton: 'kirmizi' },
    { ad: 'Hepsiburada iadesi işleminizi bekliyor', aciklama: iadeAciklama('hepsiburada', true, 'Ürün depoya ulaştı ya da ön onay istendi; talebi kontrol edip kabul edin veya reddedin.'), eylem: 'İadeleri Aç', kanal: 'hepsiburada', sayi: envanter.kanallar.hepsiburada.iade?.bekleyen ?? 0, url: '/yonetim/siparisler/iadeler?kanal=hepsiburada', ton: 'kirmizi' },
    { ad: 'Hepsiburada’da iade / iptal talebi açıldı', aciklama: iadeAciklama('hepsiburada', false, 'Ürün depoya ulaşınca işleminiz istenecek.'), eylem: 'Talepleri Gör', kanal: 'hepsiburada', sayi: envanter.kanallar.hepsiburada.iade?.acik ?? 0, url: '/yonetim/siparisler/iadeler?kanal=hepsiburada', ton: 'kirmizi' },
    { ad: 'Cevap bekleyen Hepsiburada müşteri sorusu', aciklama: 'Hızlı cevap mağaza puanını ve satışı etkiler; panelden cevaplayın.', eylem: 'Soruları Cevapla', kanal: 'hepsiburada', sayi: envanter.kanallar.hepsiburada.soru?.bekleyen ?? 0, url: '/yonetim/siparisler/sorular?kanal=hepsiburada', ton: 'turuncu' },
    ...KANAL_LISTESI.map((k) => ({
      ad: `${KANALLAR[k]} panelinde değişen stok onayınızı bekliyor`, aciklama: 'Kanaldaki adet siteden farklı. Siteye alınsın mı, yoksa sitedeki adet kanala mı yazılsın?', eylem: 'Stok Farkını Aç', kanal: k,
      sayi: envanter.kanallar[k].disStokPolitikasi === 'onayli' ? Object.values(envanter.kanallar[k].urunler).filter((u) => u.disStok && !u.disStok.karar).length : 0,
      url: '/yonetim/kanallar/senkron#stok-farklari', ton: 'turuncu' as const,
    })),
    { ad: 'Cevap bekleyen Trendyol müşteri sorusu', aciklama: 'Hızlı cevap mağaza puanını ve satışı etkiler; panelden cevaplayın.', eylem: 'Soruları Cevapla', kanal: 'trendyol', sayi: envanter.kanallar.trendyol.soru.bekleyen, url: '/yonetim/siparisler/sorular?kanal=trendyol', ton: 'turuncu' },
    { ad: 'Onay bekleyen müşteri değerlendirmesi', aciklama: 'Teslim edilen siparişlere yazılan müşteri yorumlarını inceleyin.', eylem: 'Yorumları İncele', sayi: bekleyenYorum, url: '/yonetim/yorumlar', ton: 'turuncu' },
    { ad: 'Tükenen ürün (sitede “stokta yok” görünüyor)', aciklama: 'Stok geldiyse adedi güncelleyin.', eylem: 'Stokları Güncelle', sayi: tukenen.length, url: '/yonetim/urunler?filtre=kritik', ton: 'kirmizi' },
    { ad: `Azalan stok (${envanter.kritikVarsayilan} adet ve altı)`, aciklama: 'Kritik eşik altına inen ürünlerin stoğunu kontrol edin.', eylem: 'Stokları Kontrol Et', sayi: kritikStok.length, url: '/yonetim/urunler?filtre=kritik', ton: 'turuncu' },
    { ad: 'Yayındaki üründe fotoğraf eksik', aciklama: 'Müşteri sayfasında görselsiz görünen ürünü tamamlayın.', eylem: 'Fotoğraf Ekle', sayi: fotosuz.length, url: fotosuz.length === 1 ? '/yonetim/urunler/' + fotosuz[0]!.id + '?bolum=fotograf' : '/yonetim/urunler', ton: 'gri' },
    { ad: 'Yayına hazır taslak set', aciklama: 'Tüm ürünleri yayında olan taslak seti satışa açabilirsiniz.', eylem: 'Setleri Aç', sayi: taslakSetler.length, url: '/yonetim/setler', ton: 'gri' },
    { ad: yedekGun === undefined ? 'Veri yedeği hiç alınmadı (indir)' : `Aylık veri yedeği zamanı (son: ${yedekGun} gün önce)`, aciklama: 'Mağaza, sipariş ve finans verilerinin yedeğini bilgisayarınıza indirin.', eylem: 'Yedek İndir', sayi: yedekGerekli ? '!' : 0, url: '/yonetim/yedek', ton: 'turuncu' },
  ] satisfies Is[]).filter((x) => x.sayi !== 0);
  const oncelik = { kirmizi: 0, turuncu: 1, gri: 2 };
  isler.sort((a, b) => oncelik[a.ton] - oncelik[b.ton]);
  return { magaza: m, siparisler, finans, pazar, envanter, defter, yedekGun, hazirlanacak, kargolanacak, faturasiz, kanalHatasi, kanalGecikti, tukenen, kritikStok, bilerekSifirSayisi, negatifVeyaYanlisStok, isler, pazarHazirlanacak };
}
