/**
 * Otomatik işler — zamanlayıcı (5 dk) her eşitlemeden sonra ve panelde "Hepsini şimdi yap" ile çalışır.
 * Her adım kendi içinde hatayı yakalar; biri bozulursa diğerleri yine çalışır. Özet panelde (Bugünkü işler) görünür.
 *
 *  1. Yeni Trendyol/Hepsiburada siparişi → mağazaya e-posta (aynı sipariş için bir kez)
 *  2. (isteğe bağlı) Yeni Trendyol paketi → "toplanıyor" bildirimi
 *  3. Kaydedilmiş ama iletilememiş faturalar → Trendyol'a yükleme / müşteriye e-posta yeniden denenir
 *  4. "Otomatik fiyat takibi" açık ürünlerde kanal fiyatı hedeften farklıysa hedef gönderilir (kanalFiyat.ts)
 *  5. Günde bir: ilan onay durumları, aynı barkodlu Trendyol ilanlarını bağlama (stok ortak), Trendyol hakedişi (son 15 gün)
 */
import { calismaSonucu, otomasyonGunluguYaz } from './otomasyonGunlugu';
import { trendyolSatirlari } from './setKalem';
import { siparisleriOku } from './depo';
import { pazaryeriSiparisBildir } from './bildirim';
import { finansGunu } from './finans';
import { faturaEki, faturaTaslaklariniOtoOnayla, finansOku, hbFinansKaydet, trendyolKaydet } from './finansDepo';
import { otoOnayaUygun, taslakIcerigi } from './faturaTaslak';
import { hbKayitOku, hbPerformansOku } from './hepsiburadaFinans';
import { faturaAdaylari } from './faturaMerkezi';
import { faturaIlet, otomatikFaturaKanaliAcik, otomatikIletilebilir } from './faturaIlet';
import { BILDIRIM_YOLU, PazaryeriApiHatasi, bildirimAnahtari, hepsiburadaFinansCek, pazaryeriApiDurumu } from './pazaryeriApi';
import { envanterAyarlariGuncelle, envanterAyarlariOku, pazaryeriGecmiseEkle, pazaryeriKanalIadesiIsle, pazaryeriSiparisiOku, pazaryeriSiparisleriOku } from './pazaryeriDepo';
import { trendyolEkstreCek, tyBuybox, tyIadeler, tyPaketDurumu, tySorular, tyWebhookAktif, tyWebhooklar } from './trendyolApi';
import { PY_DURUM_ADLARI, testKaydiMi } from './pazaryeri';
import { trendyolEkstreSatirlari } from './trendyolFinans';
import { ilanDurumlariniYenile } from './trendyolIlanIslem';
import { fiyatOzeti, hepsiburadaIlanlariniEsle, pazaryeriFiyatlariEsitle, trendyolIlanlariniEsle } from './kanalFiyat';
import { hepsiburadaFaturalariniIsaretle, trendyolFaturalariniAl } from './faturaKanaldan';
import { trendyolKargoFaturalariniCek } from './tyKargoFatura';
import { hbKomisyonlariniGuncelle } from './hepsiburadaKomisyon';
import { hbIlanDurumlariniYenile } from './hepsiburadaKatalog';
import { HB_TALEP_ADLARI, hbBuybox, hbSoruSayisi, hbTalepleriTakipEt, hepsiburadaKatalogu } from './hepsiburadaIlanIslem';
import { buyboxGoruntuleriniYaz, hbGoruntusu, tyGoruntusu } from './buybox';
import { tyKomisyonlariniGuncelle, yeniTrendyolIlanlariniTaslakYap } from './trendyolIceAktar';

const SITE = 'https://alluluhome.com';
const mesaj = (e: unknown) => e instanceof PazaryeriApiHatasi ? e.message : e instanceof Error ? e.message.slice(0, 200) : 'bilinmeyen hata';
/** Hiç çalışmamışsa (tarih yok/geçersiz) ya da üzerinden `ms` geçtiyse true. (Date.parse('') NaN döner; NaN > x her zaman false idi.) */
const eskiMi = (tarih: string | undefined, ms: number) => { const t = Date.parse(tarih ?? ''); return !Number.isFinite(t) || Date.now() - t > ms; };

export type OtomasyonSecenek = {
  yeniIdler?: string[]; gunlukZorla?: boolean; sureMs?: number;
  /** Bu eşitlemede iptal / iade / teslim edilemedi durumuna geçen pazaryeri siparişleri */
  donenler?: { id: string; eski: string; yeni: string }[];
  /** Eşitlemenin kendi ürettiği günlük satırları (ör. Trendyol panelinde değiştirilip siteye alınan fiyat/stok) */
  ekOzet?: string[];
  /** 7.8 kalıcı günlük için: çalışmayı ne başlattı (varsayılan zamanlayıcı) */
  tetikleyici?: 'zamanlayici' | 'webhook' | 'manuel';
};

/** Otomatik işler çalışamadığında da günlüğe satır ekler ("Bugünkü işler" › son otomatik işler). */
export async function otomasyonOzetineEkle(satirlar: string[]): Promise<void> {
  if (!satirlar.length) return;
  const saat = new Date().toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul', dateStyle: 'short', timeStyle: 'short' });
  await envanterAyarlariGuncelle((a) => {
    a.otomasyon.sonOzet = [...satirlar.map((x) => `${saat} · ${x}`.slice(0, 300)), ...a.otomasyon.sonOzet].slice(0, 20);
  });
}

/** Trendyol iade kalemi durumları (getClaims claimItemStatus) */
const IADE_DURUMU: Record<string, string> = {
  Created: 'müşteri iade başlattı (ürün yolda)', WaitingInAction: 'ürün depoya ulaştı, onayınız bekleniyor',
  WaitingFraudCheck: 'Trendyol kontrol ediyor', Accepted: 'iade onaylandı', Rejected: 'iade reddedildi',
  Cancelled: 'iade talebi iptal edildi', Unresolved: 'çözülemedi, Trendyol inceliyor', InAnalysis: 'Trendyol inceliyor',
};

export async function otomatikIsler(o: OtomasyonSecenek = {}): Promise<string[]> {
  const baslangic = new Date().toISOString();
  const bitis = Date.now() + (o.sureMs ?? 35_000);
  const kaldi = () => bitis - Date.now();
  const ayar = await envanterAyarlariOku();
  const ot = ayar.otomasyon;
  const ozet: string[] = [...(o.ekOzet ?? [])];
  // Otomatik işler yalnız CANLI bağlantıda çalışır: test (SIT/stage) kaydı için e-posta, fatura, fiyat, kargo bildirimi üretilmez (QA02-006)
  const tyBagli = pazaryeriApiDurumu('trendyol') === 'canli';

  // 1–2. Yeni siparişler
  for (const id of (o.yeniIdler ?? []).slice(0, 20)) {
    if (kaldi() < 3000) break;
    try {
      const s = await pazaryeriSiparisiOku(id);
      if (!s || testKaydiMi(s)) continue;
      if (ot.yeniSiparisBildir && ayar.epostaBildirimi) {
        const r = await pazaryeriSiparisBildir(s);
        if (r === 'gonderildi') ozet.push(`Yeni sipariş bildirildi: ${s.siparisNo}`);
      }
      if (ot.otoToplama && tyBagli && s.kanal === 'trendyol' && s.paketNo && ['Created', 'ReadyToShip'].includes(s.hamDurum)) {
        const satirlar = trendyolSatirlari(s.kalemler);
        await tyPaketDurumu(s.paketNo, satirlar, 'Picking');
        await pazaryeriGecmiseEkle(s.id, 'Otomatik: Trendyol’a “toplanıyor” bildirildi').catch(() => undefined);
        ozet.push(`Trendyol ${s.siparisNo}: “toplanıyor” bildirildi`);
      }
    } catch (e) { ozet.push(`Sipariş ${id}: ${mesaj(e)}`); }
  }

  // 1b. İptal / iade edilen pazaryeri siparişleri: stok aktarımda zaten düzeltildi; günlüğe ne olduğu yazılır
  for (const d of (o.donenler ?? []).slice(0, 10)) {
    if (kaldi() < 3000) break;
    try {
      const s = await pazaryeriSiparisiOku(d.id);
      if (!s || s.stokDisi) continue;
      const urunler = s.kalemler.map((k) => `${k.adet}× ${k.ad.slice(0, 40)}`).join(', ');
      const stok = d.yeni === 'iptal'
        ? (s.kalemler.some((k) => k.stok === 'geri-alindi') ? 'stok depoya geri eklendi' : 'stok değişmedi')
        : 'ürün depoya dönünce siparişte “satılabilir / satılamaz” seçin';
      ozet.push(`${s.kanal === 'trendyol' ? 'Trendyol' : 'Hepsiburada'} ${s.siparisNo} ${PY_DURUM_ADLARI[s.durum].toLocaleLowerCase('tr')}: ${urunler} — ${stok}`);
    } catch { /* günlük notu yazılamadı; sipariş zaten güncel */ }
  }

  // 2c. Planlanan günü gelen ve doğrulamadan geçen taslakların içeriği sabitlenir.
  // GİB aktarımı ve imza kullanıcıda kalır.
  if (kaldi() > 6000) {
    try {
      const f = await finansOku();
      const [web, py] = await Promise.all([siparisleriOku(true), pazaryeriSiparisleriOku()]);
      const simdi = Date.now();
      const uygun = faturaAdaylari(f, web, py, ayar, simdi).filter((a) => otoOnayaUygun(a, simdi));
      if (uygun.length) {
        const r = await faturaTaslaklariniOtoOnayla(uygun.map((a) => ({ anahtar: a.anahtar, ozet: a.taslak.ozet, icerik: taslakIcerigi(a), beklenenDuzeltme: JSON.stringify(a.taslak.kayit?.duzeltme ?? {}) })));
        if (r.length) ozet.push(`${r.length} fatura taslağı GİB’e aktarıma hazır (Finans › Faturalar › GİB’e Aktar)`);
      }
    } catch (e) { ozet.push(`Taslak otomatik onayı: ${mesaj(e)}`); }
  }
  // 3. Doğrulanmış / iletilmesi istenmiş faturalar (yalnız otomatikFaturaIlet açıkça aktif edildiğinde; ilk deneme 2 dk sonra, tekrar 30 dk arayla, turda en fazla 10)
  if (ot.otomatikFaturaIlet && kaldi() > 6000) {
    try {
      const f = await finansOku();
      // Hepsiburada: API bağlıysa PDF faturanın bağlantısı sipariş paketlenince gönderilir (bkz. faturaIlet)
      const hbOtomatik = pazaryeriApiDurumu('hepsiburada') === 'canli';
      // Yalnız doğrulanmış (GİB XML) ya da iletilmesi istenmiş faturalar (otomatikIletilebilir); aynı fatura 30 dk içinde tekrar denenmez
      // 10.12: ilk deneme fatura kaydından 2 dk sonra (XML/HTML arşivi otursun), başarısız denemenin tekrarı 30 dk arayla;
      // tur başına en fazla 10 (süre bitince kalanlar sonraki tura kalır). Eskiden ilk deneme de 30 dk bekliyor ve turda 3 fatura gidiyordu.
      const bekleyen = f.faturalar.filter((x) => otomatikIletilebilir(x, hbOtomatik)
        && otomatikFaturaKanaliAcik(x.kanal, ayar)
        && (x.iletim.tarih ? Date.now() - Date.parse(x.iletim.tarih) > 30 * 60_000 : Date.now() - Date.parse(x.olusturma) > 2 * 60_000)).slice(0, 10);
      if (bekleyen.length) {
        const [web, py] = await Promise.all([siparisleriOku(true), pazaryeriSiparisleriOku()]);
        const adaylar = faturaAdaylari(f, web, py, ayar);
        for (const k of bekleyen) {
          if (kaldi() < 4000) break;
          const a = adaylar.find((x) => x.kanal === k.kanal && x.kayit === k.kayit);
          const ek = k.ek ? await faturaEki(k.id) : undefined;
          // PDF yoksa GİB'in fatura görüntüsü (HTML) faturaIlet içinde kullanılır
          if (!a || (!ek?.kayit.ek && !k.belge?.portalHtmlSha256)) continue;
          const r = await faturaIlet(a, k, ek?.kayit.ek ? { veri: ek.veri, tur: ek.kayit.ek.tur, ad: ek.kayit.ek.ad } : undefined, SITE, false);
          ozet.push(`Fatura ${k.no}: ${r.mesaj ?? r.durum}`);
        }
      }
    } catch (e) { ozet.push(`Fatura iletimi: ${mesaj(e)}`); }
  }

  // 3b. Trendyol'a (satıcı panelinden de) yüklenmiş faturaları siteye al: Fatura merkezinde "kesildi + iletildi" görünsün.
  // Bağlantısı sipariş akışında gelenler hemen; gelmeyenler için her çalışmada en fazla 3 sipariş Trendyol'a sorulur.
  if (tyBagli && kaldi() > 7000) {
    try {
      const r = await trendyolFaturalariniAl({ enFazlaSorgu: o.gunlukZorla ? 10 : 3, sureMs: Math.min(20_000, kaldi() - 4000) });
      for (const x of r.alinan) ozet.push(`Trendyol ${x.siparisNo}: Trendyol’a yüklenen fatura siteye alındı (${x.no}${x.dosya ? '' : ', dosyası sonra alınacak'})`);
      for (const no of r.dosyasiTamamlanan) ozet.push(`Trendyol ${no}: fatura dosyası Trendyol’dan indirilip siteye eklendi`);
      for (const h of r.hatalar.slice(0, 2)) if (!(ot.sonOzet ?? []).some((x) => x.endsWith(h))) ozet.push(`Fatura alma: ${h}`);
    } catch (e) { ozet.push(`Trendyol faturalarını alma: ${mesaj(e)}`); }
  }
  // 3c. Hepsiburada'ya yüklenmiş faturalar (HB yalnız "yüklü" der, bağlantı vermez): Fatura merkezinde "HB'de yüklü" kaydı açılır.
  if (kaldi() > 4000) {
    try {
      const r = await hepsiburadaFaturalariniIsaretle({ enFazlaSorgu: o.gunlukZorla ? 10 : 4, sureMs: Math.min(15_000, kaldi() - 3000) });
      for (const x of r.alinan) ozet.push(`Hepsiburada ${x.siparisNo}: HB’ye yüklenen fatura Fatura merkezine işlendi (${x.no})`);
      for (const h of r.hatalar.slice(0, 2)) if (!(ot.sonOzet ?? []).some((x) => x.endsWith(h))) ozet.push(`HB fatura işleme: ${h}`);
    } catch (e) { ozet.push(`Hepsiburada faturalarını işleme: ${mesaj(e)}`); }
  }

  // 4. Fiyat: Trendyol/Hepsiburada fiyatı = sitedeki son fiyat. Aynı uyarı her 5 dakikada bir tekrar yazılmaz.
  if (ot.otoFiyat && kaldi() > 5000) {
    try {
      const sonuclar = await pazaryeriFiyatlariEsitle({ otomatik: true });
      for (const satir of fiyatOzeti(sonuclar)) {
        if (!(ot.sonOzet ?? []).some((x) => x.endsWith(satir))) ozet.push(satir);
      }
    } catch (e) { ozet.push(`Fiyat eşitleme: ${mesaj(e)}`); }
  }

  // 4b. Cevap bekleyen Trendyol müşteri soruları: 30 dakikada bir sayılır (İş Merkezi'nde görünür); yeni soru gelirse günlüğe yazılır
  const soru = ayar.kanallar.trendyol.soru;
  if (tyBagli && kaldi() > 6000 && eskiMi(soru.tarih, 30 * 60_000)) {
    try {
      const bekleyen = (await tySorular('WAITING_FOR_ANSWER', 14)).length;
      if (bekleyen > soru.bekleyen) ozet.push(`Trendyol’da cevap bekleyen ${bekleyen} müşteri sorusu var (Siparişler › Müşteri Soruları)`);
      await envanterAyarlariGuncelle((a) => { a.kanallar.trendyol.soru = { bekleyen, tarih: new Date().toISOString() }; });
    } catch (e) { ozet.push(`Müşteri soruları: ${mesaj(e)}`); }
  }

  // 4c. Trendyol iade talepleri (claims): 30 dakikada bir çekilir. Her yeni talep/durum siparişin geçmişine ve günlüğe yazılır;
  // depoya ulaşıp onay bekleyenler İş Merkezi'nde görünür (onay: Siparişler › İade ve İptaller).
  const iadeTakip = ayar.kanallar.trendyol.iade;
  if (tyBagli && kaldi() > 8000 && (o.gunlukZorla || eskiMi(iadeTakip.tarih, 30 * 60_000))) {
    try {
      const [talepler, pySip] = await Promise.all([tyIadeler(30), pazaryeriSiparisleriOku()]);
      const islenen = new Set(iadeTakip.islenen);
      const yeni: string[] = [];
      let bekleyen = 0;
      let acik = 0;
      const liste: { siparisNo: string; urun: string; sebep?: string; bekliyor: boolean }[] = [];
      for (const c of talepler) {
        const s = pySip.find((x) => x.kanal === 'trendyol' && x.siparisNo === c.siparisNo && (!c.paketId || x.paketNo === c.paketId))
          ?? pySip.find((x) => x.kanal === 'trendyol' && x.siparisNo === c.siparisNo);
        for (const k of c.kalemler) {
          const bekliyor = k.durum === 'WaitingInAction';
          if (bekliyor) bekleyen++;
          else if (['Created', 'WaitingFraudCheck', 'InAnalysis'].includes(k.durum)) acik++;
          if (bekliyor || ['Created', 'WaitingFraudCheck', 'InAnalysis'].includes(k.durum)) {
            liste.push({ siparisNo: String(c.siparisNo).slice(0, 40), urun: k.urun.slice(0, 80), ...(k.sebep ? { sebep: k.sebep.slice(0, 80) } : {}), bekliyor });
          }
          const anahtar = `${k.kalemId}:${k.durum}`.slice(0, 160);
          if (islenen.has(anahtar)) continue;
          const not = `İade talebi: ${k.urun.slice(0, 60)} — ${IADE_DURUMU[k.durum] ?? k.durum}${k.sebep ? ` (sebep: ${k.sebep.slice(0, 60)})` : ''}`;
          if (s && kaldi() > 4000) await pazaryeriGecmiseEkle(s.id, not).catch(() => undefined);
          ozet.push(`Trendyol ${c.siparisNo}: ${not}`);
          yeni.push(anahtar);
        }
        // 06.12.2026: kabul edilmiş iade siparişe de işlenir (satış/kâr/tahsilattan düşer, ürün gelince stok kontrolü istenir).
        // Her çalışmada denenir ama aynı talep bir kez işlenir (kanalIadeId); önceden yalnız not yazılmış talepler de böylece düzelir.
        if (s && kaldi() > 4000) {
          const kabul = new Map<string, number>();
          for (const k of c.kalemler) if (k.durum === 'Accepted') kabul.set(k.barkod ?? '', (kabul.get(k.barkod ?? '') ?? 0) + 1);
          for (const [barkod, adet] of kabul) {
            const onayNotu = [...s.gecmis].reverse().find((x) => /iade onaylandı/.test(x.not ?? ''));
            const r = await pazaryeriKanalIadesiIsle(s.id, { iadeId: `${c.id}-${barkod || 'kalem'}`.slice(0, 80).replace(/[^A-Za-z0-9-]/g, '-'), barkod: barkod || undefined, adet, urun: c.kalemler[0]?.urun ?? '', tarih: onayNotu?.tarih })
              .catch(() => 'bulunamadi' as const);
            if (r === 'islendi') ozet.push(`Trendyol ${c.siparisNo}: kabul edilen iade siparişe işlendi (satıştan düşüldü; ürün gelince stok kontrolü yapın)`);
          }
        }
      }
      await envanterAyarlariGuncelle((a) => {
        const x = a.kanallar.trendyol.iade;
        x.bekleyen = bekleyen; x.acik = acik; x.tarih = new Date().toISOString();
        x.liste = liste.sort((p, q) => Number(q.bekliyor) - Number(p.bekliyor)).slice(0, 20);
        x.islenen = [...yeni, ...x.islenen.filter((y) => !yeni.includes(y))].slice(0, 400);
      });
    } catch (e) {
      const m = `Trendyol iadeleri: ${mesaj(e)}`;
      if (!(ot.sonOzet ?? []).some((x) => x.endsWith(m))) ozet.push(m);
    }
  }

  // 4c-2. Trendyol ilan başına komisyon oranları: hiç okunmadıysa hemen, sonra günde bir (kâr hesapları bunu kullanır)
  const tyKom = ayar.kanallar.trendyol.komisyonTarih;
  if (tyBagli && kaldi() > 5_000 && (o.gunlukZorla || (eskiMi(tyKom, 24 * 3600_000) && eskiMi(ayar.kanallar.trendyol.komisyonDeneme, 3 * 3600_000)))) {
    try {
      const r = await tyKomisyonlariniGuncelle();
      const degisen = r.degisen;
      if (degisen.length) ozet.push(`Trendyol komisyon oranları okundu: ${degisen.length} ürün (${degisen.slice(0, 3).map((d) => `${d.urunId} %${(d.yeni / 100).toLocaleString('tr-TR')}`).join(', ')}${degisen.length > 3 ? '…' : ''})`);
      if (r.tam === false) {
        const m = `Trendyol komisyon listesi eksik geldi (${r.cekim?.neden ?? 'bilinmeyen neden'}); 3 saat sonra yeniden denenecek`;
        if (!(ot.sonOzet ?? []).some((x) => x.endsWith(m))) ozet.push(m);
      }
    } catch (e) { const m = `Trendyol komisyonları: ${mesaj(e)}`; if (!(ot.sonOzet ?? []).some((x) => x.endsWith(m))) ozet.push(m); }
  }

  // 4c2. Hepsiburada'ya yüklenen ürünlerin (katalog) durumu: bekleyen varsa her turda; satışa hazır olan ilan site ürününe bağlanır.
  const hbYukleme = Object.values(ayar.kanallar.hepsiburada.hbIlanlar ?? {}).filter((t) => t.trackingId && ['gonderildi', 'incelemede', 'eslesen'].includes(t.durum));
  if (hbYukleme.length && pazaryeriApiDurumu('hepsiburada') === 'canli' && kaldi() > 6_000) {
    try {
      const onceki = new Set(hbYukleme.map((t) => t.stokKodu));
      await hbIlanDurumlariniYenile(4);
      const son = (await envanterAyarlariOku()).kanallar.hepsiburada.hbIlanlar;
      const biten = Object.values(son).filter((t) => onceki.has(t.stokKodu) && !['gonderildi', 'incelemede'].includes(t.durum));
      for (const t of biten) {
        const durum = t.durum === 'onaylandi' ? 'satışa hazır' : t.durum === 'eslesen' ? 'eşleşme onayınızı bekliyor' : t.durum === 'reddedildi' ? 'reddedildi' : 'yükleme hatası';
        ozet.push(`Hepsiburada ürün yükleme: ${t.baslik.slice(0, 60)} — ${durum}${t.mesajlar[0] ? ' (' + t.mesajlar[0].slice(0, 120) + ')' : ''}`);
      }
      if (biten.some((t) => t.durum === 'onaylandi') && pazaryeriApiDurumu('hepsiburada') === 'canli') {
        const hbEs = await hepsiburadaIlanlariniEsle(true);
        if (hbEs.baglanan) ozet.push(`${hbEs.baglanan} yeni Hepsiburada ilanı sitedeki ürünüyle bağlandı (stok ortak)`);
      }
    } catch (e) { ozet.push(`Hepsiburada ürün yükleme durumu: ${mesaj(e)}`); }
  }

  // 4c3. Hepsiburada iade/iptal talepleri: 30 dakikada bir; yeni talep siparişin geçmişine ve günlüğe yazılır.
  const hbBagli = pazaryeriApiDurumu('hepsiburada') === 'canli';
  if (hbBagli && kaldi() > 8000 && (o.gunlukZorla || eskiMi(ayar.kanallar.hepsiburada.iade.tarih, 30 * 60_000))) {
    try {
      const [r, pySip] = await Promise.all([hbTalepleriTakipEt(), pazaryeriSiparisleriOku()]);
      for (const t of r.yeni.slice(0, 10)) {
        const not = `İade/iptal talebi ${t.no}: ${HB_TALEP_ADLARI[t.durum] ?? t.durum}${t.tur ? ` (${t.tur})` : ''}${t.aciklama ? ` — ${t.aciklama.slice(0, 80)}` : ''}`;
        const s = pySip.find((x) => x.kanal === 'hepsiburada' && x.siparisNo === t.siparisNo);
        if (s && kaldi() > 4000) await pazaryeriGecmiseEkle(s.id, not).catch(() => undefined);
        ozet.push(`Hepsiburada ${t.siparisNo ?? ''}: ${not}`);
      }
    } catch (e) {
      const m = `Hepsiburada iadeleri: ${mesaj(e)}`;
      if (!(ot.sonOzet ?? []).some((x) => x.endsWith(m))) ozet.push(m);
    }
    // Cevap bekleyen HB müşteri sorusu sayısı (İş Merkezi'nde görünür; cevap Siparişler › Müşteri Soruları ekranından)
    try {
      const bekleyen = await hbSoruSayisi();
      const onceki = ayar.kanallar.hepsiburada.soru.bekleyen;
      await envanterAyarlariGuncelle((a) => { a.kanallar.hepsiburada.soru = { bekleyen, tarih: new Date().toISOString() }; });
      if (bekleyen > onceki) ozet.push(`Hepsiburada’da cevap bekleyen ${bekleyen} müşteri sorusu var (Siparişler › Müşteri Soruları)`);
    } catch (e) {
      const m = `Hepsiburada soruları: ${mesaj(e)}`;
      if (!(ot.sonOzet ?? []).some((x) => x.endsWith(m))) ozet.push(m);
    }
  }

  // 4c-2. Hepsiburada muhasebe ekstresi (hakediş, kesinti, ödeme): günde bir, son 30 gün (08.12.2026 canlı denetim: yalnız
  //       Hakediş ekranındaki "Çek" ile alınıyordu, 6 Aralık'tan sonra hiç güncellenmemişti; Trendyol zaten günlük çekiliyor).
  //       Yalnız okur ve kimliğe göre birleştirir (hbFinansKaydet); bozuk satır toplama girmez.
  if (pazaryeriApiDurumu('hepsiburada') === 'canli' && kaldi() > 10_000) {
    const hbSon = await finansOku().then((f) => f.hbSonCekim?.tarih, () => undefined);
    if (o.gunlukZorla || eskiMi(hbSon, 20 * 3600_000)) {
      try {
        const sonT = Date.now();
        const basT = sonT - 30 * 86_400_000;
        const ham = await hepsiburadaFinansCek(basT, sonT, AbortSignal.timeout(Math.max(3000, Math.min(20_000, kaldi() - 3000))));
        const kayitlar = ham.kayitlar.map(hbKayitOku);
        const performans = ham.performans.map(hbPerformansOku);
        const okunamayan = kayitlar.filter((x) => !x).length + performans.filter((x) => !x).length;
        await hbFinansKaydet(kayitlar.filter((x) => !!x), performans.filter((x) => !!x), { bas: new Date(basT).toISOString(), son: new Date(sonT).toISOString() });
        ozet.push(`Hepsiburada hakedişi güncellendi (${kayitlar.length} kayıt${okunamayan ? `, ${okunamayan} satır okunamadı` : ''})`);
      } catch (e) { ozet.push(`Hepsiburada hakedişi: ${mesaj(e)}`); }
    }
  }
  // 4d. Hepsiburada otomatik ilan eşleştirme + ürün başına komisyon oranları: günde bir (canlı bağlantıda).
  const hbKom = ayar.kanallar.hepsiburada.komisyonTarih;
  if (pazaryeriApiDurumu('hepsiburada') === 'canli' && kaldi() > 5_000 && (o.gunlukZorla || eskiMi(hbKom, 24 * 3600_000))) {
    if (ot.otoBagla) {
      try {
        const hbEs = await hepsiburadaIlanlariniEsle(true);
        if (hbEs.baglanan) ozet.push(`${hbEs.baglanan} Hepsiburada ilanı sitedeki ürünüyle otomatik bağlandı (stok ortak)`);
      } catch (e) { ozet.push(`Hepsiburada ilan bağlama: ${mesaj(e)}`); }
    }
    // Çift ilan (aynı ürüne birden çok satıştaki HB ilanı) ve buybox: günde bir
    if (kaldi() > 12_000) {
      try {
        const satirlar = await hepsiburadaKatalogu();
        const cift = new Set(satirlar.filter((x) => x.durum === 'cift').map((x) => x.urunId)).size;
        if (cift) {
          const m = `Hepsiburada’da ${cift} ürün birden fazla ilanla satışta (çift ilan): Satış Kanalları › İlan Yönetimi › Hepsiburada`;
          if (!(ot.sonOzet ?? []).some((x) => x.endsWith(m))) ozet.push(m);
        }
        if (kaldi() > 10_000) {
          const bagliHb = satirlar.filter((x) => x.satista && x.durum === 'bagli');
          const bb = await hbBuybox(bagliHb.map((x) => x.hbSku));
          // Okunan durum Fiyatlandırma ekranı için ürün bazında saklanır (STAB-01 §6; ek API çağrısı yok)
          const skuUrun = new Map(bagliHb.filter((x) => x.urunId).map((x) => [x.hbSku, x.urunId!]));
          const zaman = new Date().toISOString();
          await buyboxGoruntuleriniYaz('hepsiburada', new Map([...bb].flatMap(([sku, b]) => skuUrun.has(sku) ? [[skuUrun.get(sku)!, hbGoruntusu(b, zaman)] as const] : []))).catch(() => undefined);
          const kayip = [...bb.values()].filter((b) => b.sira !== undefined && b.sira > 1);
          if (kayip.length) ozet.push(`Hepsiburada buybox: ${kayip.length} üründe başka mağaza önde (${kayip.slice(0, 3).map((b) => `${b.hbSku} ${b.sira}. sıra${b.enIyiFiyat ? `, en iyi ${b.enIyiFiyat.toLocaleString('tr-TR')} TL` : ''}`).join('; ')}). Ürünler › Fiyatlandırma (öneri ve kâr)`);
        }
      } catch (e) { ozet.push(`Hepsiburada ilan kontrolü: ${mesaj(e)}`); }
    }
    try {
      const r = await hbKomisyonlariniGuncelle(Math.min(20_000, kaldi() - 4000));
      const degisen = r.guncellenen.filter((g) => g.eski !== g.yeni);
      if (degisen.length) ozet.push(`Hepsiburada komisyonları güncellendi: ${degisen.slice(0, 4).map((g) => `${g.ad} %${(g.yeni / 100).toLocaleString('tr-TR')}`).join(', ')}${degisen.length > 4 ? '…' : ''}`);
      if (r.eslesmeyenIlanlar.length) {
        const m = `Hepsiburada’da sitedeki ürüne eşleşmeyen ${r.eslesmeyenIlanlar.length} ilan var: Satış Kanalları › Ürün Eşleştirme’de bağlayın`;
        if (!(ot.sonOzet ?? []).some((x) => x.endsWith(m))) ozet.push(m);
      }
    } catch (e) { ozet.push(`Hepsiburada komisyonları: ${mesaj(e)}`); }
  }

  // 5. Günlük işler
  const bugun = finansGunu();
  // Türkçe işlem adıyla yanlış okunmuş eski hakediş satırı varsa (25.11.2026 düzeltmesi) hakediş bugün yeniden çekilir
  // (yalnız hakediş çekilir; ilan/buybox gibi diğer günlük işler günde bir kalır)
  const gunluk = ot.gunlukIsler && tyBagli && (o.gunlukZorla || ot.sonGunluk !== bugun);
  const hakedisDuzelt = !gunluk && tyBagli && kaldi() > 8000 && await finansOku()
    .then((f) => f.trendyol.some((x) => Object.values(x.parcalar ?? {}).some((p) => !!p.tur && /[şıçğüöİ]/i.test(p.tur))), () => false);
  if (hakedisDuzelt) {
    try {
      const son = Date.now();
      const ham = await trendyolEkstreCek(son - 15 * 86_400_000, son, AbortSignal.timeout(Math.max(3000, Math.min(20_000, kaldi() - 2000))));
      const e = trendyolEkstreSatirlari(ham.satislar, ham.diger);
      if (e.satirlar.length || e.bekleyen.length) await trendyolKaydet(e.satirlar, e.bekleyen);
      const m = `Trendyol hakedişi yeniden okundu ve düzeltildi (${e.satirlar.length} satır)`;
      if (!(ot.sonOzet ?? []).some((x) => x.endsWith(m))) ozet.push(m);
    } catch (e) { const m = `Trendyol hakedişi düzeltme: ${mesaj(e)}`; if (!(ot.sonOzet ?? []).some((x) => x.endsWith(m))) ozet.push(m); }
  }
  let gunlukBitti = false;
  if (gunluk && kaldi() > 8000) {
    // Önce hakediş (günün tamamlandı sayılması buna bağlı), sonra ilan işleri: süre biterse ertesi güne kalırlar
    if (kaldi() > 6000) {
      try {
        const son = Date.now();
        const ham = await trendyolEkstreCek(son - 15 * 86_400_000, son, AbortSignal.timeout(Math.max(3000, Math.min(20_000, kaldi() - 2000))));
        const e = trendyolEkstreSatirlari(ham.satislar, ham.diger);
        if (e.satirlar.length || e.bekleyen.length) await trendyolKaydet(e.satirlar, e.bekleyen);
        ozet.push(e.kayit ? `Trendyol hakedişi güncellendi (${e.satirlar.length} satır)` : 'Trendyol hakedişinde yeni kayıt yok');
        gunlukBitti = true;
      } catch (e) { ozet.push(`Trendyol hakedişi: ${mesaj(e)}`); }
    }
    // Toplu kargo faturalarının sipariş bazında detayı (gerçek desi ve tutar): tahmini kargo yerine geçer
    if (kaldi() > 6000) {
      try {
        const r = await trendyolKargoFaturalariniCek({ enFazla: 3, sureMs: Math.min(15_000, kaldi() - 3000) });
        for (const x of r.cekilen) ozet.push(`Trendyol kargo faturası ${x.seriNo}: ${x.kalem} gönderinin gerçek kargo tutarı siparişlere işlendi`);
        for (const h of r.hatalar.slice(0, 2)) ozet.push(`Kargo faturası detayı: ${h}`);
      } catch (e) { ozet.push(`Kargo faturası detayı: ${mesaj(e)}`); }
    }
    if (kaldi() > 6000) {
      try {
        const notlar = await ilanDurumlariniYenile(undefined, 12);
        ozet.push(...notlar);
      } catch (e) { ozet.push(`İlan durumları: ${mesaj(e)}`); }
    }
    // Her ürünün stoğu ortak olsun: aynı barkod/stok kodlu yeni Trendyol ilanları kendiliğinden bağlanır (fiyata dokunulmaz).
    if (ot.otoBagla && kaldi() > 8000) {
      try {
        const r = await trendyolIlanlariniEsle(true);
        if (r.baglanan) ozet.push(`${r.baglanan} Trendyol ilanı sitedeki ürünüyle bağlandı (stok ortak, fiyat değişmedi)`);
        const bagsiz = r.satirlar.filter((s) => s.durum === 'yok').length;
        if (bagsiz) ozet.push(`Trendyol’da sitede karşılığı olmayan ${bagsiz} ilan var: Satış Kanalları › İlan Yönetimi › Trendyol’dan siteye çekebilir ya da bağlayabilirsiniz`);
        const cift = r.satirlar.filter((s) => s.cift).length;
        if (cift) ozet.push(`Trendyol’da aynı ürün için fazladan ${cift} ilan var (çift ilan): Satış Kanalları › İlan Yönetimi › Trendyol › “Çift ilanlar”dan hangisinin kalacağını seçin`);
      } catch (e) { ozet.push(`İlan bağlama: ${mesaj(e)}`); }
    }
    // Buybox: bağlı ilanlardan başka mağazanın önde olduğu varsa haber ver (fiyat kendiliğinden değişmez)
    if (kaldi() > 8000) {
      try {
        const bagli = Object.entries(ayar.kanallar.trendyol.urunler).filter(([, e]) => e.kod && e.satista !== false);
        if (bagli.length) {
          const bb = await tyBuybox(bagli.map(([, e]) => e.kod!));
          const barkodUrun = new Map(bagli.map(([id, e]) => [e.kod!, id]));
          const zaman = new Date().toISOString();
          await buyboxGoruntuleriniYaz('trendyol', new Map([...bb].flatMap(([kod, b]) => barkodUrun.has(kod) ? [[barkodUrun.get(kod)!, tyGoruntusu(b, zaman)] as const] : []))).catch(() => undefined);
          const kayip = [...bb.values()].filter((b) => b.cokSatici && b.sira !== undefined && b.sira > 1);
          if (kayip.length) {
            const para = (n?: number) => n === undefined ? '—' : n.toLocaleString('tr-TR', { maximumFractionDigits: 2 }) + ' TL';
            ozet.push(`Trendyol buybox: ${kayip.length} üründe başka mağaza önde (${kayip.slice(0, 3).map((b) => `${b.barkod} ${b.sira}. sıra, en iyi ${para(b.fiyat)}`).join('; ')}). Ürünler › Fiyatlandırma (öneri ve kâr)`);
          }
        }
      } catch (e) { ozet.push(`Buybox kontrolü: ${mesaj(e)}`); }
    }
    // Pasife düşen Trendyol anlık sipariş bildirimi (webhook) varsa kendiliğinden yeniden aktifleştir
    if (kaldi() > 5000 && bildirimAnahtari('trendyol')) {
      try {
        const hedef = `${SITE}${BILDIRIM_YOLU.trendyol}`;
        const mevcut = await tyWebhooklar();
        const bizim = mevcut.find((w) => w.url.replace(/\/$/, '') === hedef.replace(/\/$/, ''));
        if (bizim && bizim.durum !== 'ACTIVE') {
          await tyWebhookAktif(bizim.id);
          ozet.push('Trendyol anlık sipariş bildirimi (webhook) pasiften yeniden aktifleştirildi');
        }
      } catch (e) { ozet.push(`Webhook kontrolü: ${mesaj(e)}`); }
    }
  }

  // 6. Trendyol'a yeni eklenen ilan sitede yoksa saatte bir TASLAK ürün olarak eklenir (görseller indirildiği için süre ister)
  let taslakKontrolEdildi = false;
  if (ot.otoTaslak && tyBagli && pazaryeriApiDurumu('trendyol') === 'canli' && kaldi() > 25_000 && (o.gunlukZorla || eskiMi(ot.sonTaslakKontrol, 3600_000))) {
    try {
      const r = await yeniTrendyolIlanlariniTaslakYap(bitis - 3000);
      taslakKontrolEdildi = true;
      if (r.eklenen.length) ozet.push(`Trendyol’daki yeni ilan siteye taslak eklendi: ${r.eklenen.map((x) => x.ad).join(', ')}. Ürünler’den kategori, fiyat ve maliyeti kontrol edip yayına alın`);
      if (r.kalan) {
        const m = `Siteye taslak olarak eklenmeyi bekleyen ${r.kalan} Trendyol ilanı var (saatte bir eklenir)`;
        if (!(ot.sonOzet ?? []).some((x) => x.endsWith(m))) ozet.push(m);
      }
    } catch (e) { ozet.push(`Trendyol yeni ilan taslağı: ${mesaj(e)}`); }
  }

  const simdi = new Date().toISOString();
  const saat = new Date().toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul', dateStyle: 'short', timeStyle: 'short' });
  try {
    await envanterAyarlariGuncelle((a) => {
      a.otomasyon.sonCalisma = simdi;
      if (gunlukBitti) a.otomasyon.sonGunluk = bugun;
      if (taslakKontrolEdildi) a.otomasyon.sonTaslakKontrol = simdi;
      if (ozet.length) a.otomasyon.sonOzet = [...ozet.map((x) => `${saat} · ${x}`.slice(0, 300)), ...a.otomasyon.sonOzet].slice(0, 20);
    });
  } catch { /* özet kaydedilemedi; işler yine yapıldı */ }
  // 7.8: kalıcı çalışma günlüğü (tablo yoksa ya da yazılamazsa sessizce atlanır; otomasyonu asla durdurmaz)
  await otomasyonGunluguYaz({
    otomasyonId: 'otomatik-isler', tetikleyici: o.tetikleyici ?? 'zamanlayici', baslangic, bitis: simdi,
    ...calismaSonucu(ozet, (x) => /hata|alınamadı|gönderilemedi|kabul etmedi|okunamadı|başarısız/i.test(x)),
    kanit: { satir: ozet.length, sureMs: Date.parse(simdi) - Date.parse(baslangic), gunlukIs: gunlukBitti, taslakKontrol: taslakKontrolEdildi, yeniSiparis: o.yeniIdler?.length ?? 0, donen: o.donenler?.length ?? 0 },
  }).catch(() => false);
  return ozet;
}
