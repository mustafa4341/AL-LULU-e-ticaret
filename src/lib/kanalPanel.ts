/**
 * Satış kanalları ekranlarının ortak işlemleri ve verisi (Kanal durumu, Ürün eşleştirme, Senkronizasyon, Fiyat kuralları).
 * Eskiden tek sayfada (siparisler/kanallar) iç içeydi; her işlem artık tek ekrana aittir ama aynı doğrulamayı kullanır.
 */
import { setKoduMu } from './setKalem';
import { bekleyenBildirimler } from './kanalBildirim';
import { DogrulamaHatasi, magazaOku, siparisleriOku, webAyrilanAdetleri } from './depo';
import { fiyatOzeti, hepsiburadaIlanlariniEsle, pazaryeriFiyatlariEsitle, trendyolIlanlariniEsle } from './kanalFiyat';
import { KANALLAR, KANAL_LISTESI, bosAyarlar, eslesmeGecmisiYaz, kanalMi, kaldirilanlariAyir, kanalUrunHedefStok, kodNormal, stokOnayiBekliyor, tarihOku, testKaydiMi, type EnvanterAyarlari, type Kanal } from './pazaryeri';
import { BILDIRIM_YOLU, PazaryeriApiHatasi, bildirimAnahtari, otomatikStokYazmaAcik, pazaryeriApiDurumu, pazaryeriApiNedeni, pazaryeriOrtam } from './pazaryeriApi';
import { envanterAyarlariGuncelle, envanterAyarlariOku, pazaryeriHazirMi, pazaryeriSiparisleriOku, stokHareketleriOku } from './pazaryeriDepo';
import { pazaryeriSenkron } from './pazaryeriSenkron';
import { YOL } from './panelNavigasyon';
import { stokAyrilamadi } from './siparisAkisi';
import { tyWebhookAktif, tyWebhookGuncelle, tyWebhookKur, tyWebhooklar } from './trendyolApi';
import type { Magaza } from './sema';
import { fiyatBaglamiOku } from './fiyatBaglami';
import { kilitKarari, zararKontrolu, zararOnayiOku } from './fiyatMotoru';
import { fiyatOnaylariniKaydet } from './finansDepo';

export const kanalApiHazir = (k: Kanal) => ['canli', 'test'].includes(pazaryeriApiDurumu(k));
export const BAGLANTI_ADI = { kapali: 'Bağlı değil', eksik: 'API ayarları eksik', test: 'Test bağlantısı', canli: 'Canlı bağlantı' } as const;
/** Bekleyen stok isteği elle kapatılabilecek kadar eski mi? */
export const bekleyenStokEski = (p?: { id: string; tarih: string }): boolean =>
  !!p && Date.now() - Date.parse(p.tarih) > (p.id === 'gonderim-bekleniyor' ? 15 * 60_000 : 5 * 3600_000);

export const kanalHatalari = (e: unknown): string[] =>
  e instanceof DogrulamaHatasi ? e.hatalar : e instanceof PazaryeriApiHatasi ? [e.message] : ['Kanal işlemi tamamlanamadı. Bağlantıyı kontrol edip tekrar deneyin.'];

const sayi = (f: FormData, ad: string) => Number(String(f.get(ad) ?? '0').replace(',', '.'));
const adres = (yol: string, ek: Record<string, string>, capa = '') => yol + '?' + new URLSearchParams(Object.fromEntries(Object.entries(ek).map(([k, v]) => [k, v.slice(0, 900)]))) + capa;

/** Formu işler ve gidilecek adresi döndürür; hata DogrulamaHatasi/PazaryeriApiHatasi olarak fırlar. */
export async function kanalIslemi(f: FormData, ctx: { ayar: EnvanterAyarlari; magaza: Magaza; siteAdresi?: string }): Promise<string> {
  const eylem = String(f.get('eylem') ?? '');
  const { ayar, magaza } = ctx;
  const urunVar = (id: string) => magaza.urunler.some((u) => u.id === id);

  if (eylem === 'senkron') {
    const r = await pazaryeriSenkron('panel');
    if (r.durum === 'hata') throw new DogrulamaHatasi(Object.entries(r.kanallar).map(([id, s]) =>
      `${kanalMi(id) ? KANALLAR[id] : id} · ${[s.hata, s.stokHata].filter(Boolean).join(' ')}`).filter((s) => !s.endsWith(' · ')));
    if (r.durum === 'kapali') throw new DogrulamaHatasi(['Senkron için kanalın API ayarları ve stok başlangıcı gerekli.']);
    return adres(YOL.senkron, { ok: r.durum === 'bekliyor' ? 'Eşitleme zaten çalışıyor, birazdan tekrar bakın.' : 'Siparişler ve stok eşitlendi.' });
  }

  if (eylem === 'oto-bagla' || eylem === 'hb-oto-bagla' || eylem === 'ilan-bagla') {
    const kanal: Kanal = eylem === 'oto-bagla' ? (f.get('kanal') === 'hepsiburada' ? 'hepsiburada' : 'trendyol') : eylem === 'ilan-bagla' ? 'trendyol' : 'hepsiburada';
    if (!kanalApiHazir(kanal)) throw new DogrulamaHatasi([`Otomatik eşleştirme için bu sunucuda ${KANALLAR[kanal]} API bağlantısı gerekir.`]);
    if (kanal === 'trendyol') {
      // 7.2: önizlemeden gelindiyse yalnız önizlenen barkodlar bağlanır (arada yeni ilan düşerse sessizce eklenmez)
      const onizlenen = f.getAll('barkod').map(String).filter(Boolean);
      const r = await trendyolIlanlariniEsle(true, onizlenen.length ? onizlenen : undefined);
      return adres(YOL.eslestirme, { kanal, ok: r.baglanan ? `${r.baglanan} Trendyol ilanı sitedeki ürünüyle bağlandı. Stok ortak; fiyata dokunulmadı.` : 'Bağlanacak yeni Trendyol ilanı bulunamadı.' });
    }
    const r = await hepsiburadaIlanlariniEsle(true);
    return adres(YOL.eslestirme, { kanal, ok: [
      r.baglanan ? `${r.baglanan} Hepsiburada ilanı sitedeki ürünüyle bağlandı (stok ortak, fiyat değişmedi).` : 'Bağlanacak yeni Hepsiburada ilanı bulunamadı.',
      r.eslesmeyenIlanlar.length ? `Eşleşmeyen ${r.eslesmeyenIlanlar.length} ilan: ${r.eslesmeyenIlanlar.slice(0, 6).join(', ')}.` : '',
    ].filter(Boolean).join(' ') });
  }

  if (eylem === 'bildirim-kur' || eylem === 'bildirim-kontrol') {
    if (!kanalApiHazir('trendyol')) throw new DogrulamaHatasi(['Anlık bildirim canlı sitede (Trendyol anahtarlarının olduğu sunucuda) kurulur.']);
    const anahtar = bildirimAnahtari('trendyol');
    if (!anahtar) throw new DogrulamaHatasi(['Sunucuda zamanlayıcı anahtarı (ZAMANLAYICI_ANAHTARI) tanımlı değil; bildirim anahtarı üretilemedi.']);
    const hedef = new URL(BILDIRIM_YOLU.trendyol, ctx.siteAdresi || magaza.site.url).href;
    const mevcut = await tyWebhooklar();
    const bizim = mevcut.find((w) => w.url.replace(/\/$/, '') === hedef.replace(/\/$/, ''));
    if (eylem === 'bildirim-kontrol') {
      return adres(YOL.kanallar, { kanal: 'trendyol', ok: bizim ? `Trendyol anlık bildirimi kayıtlı · durum: ${bizim.durum === 'ACTIVE' ? 'Aktif' : 'Pasif (yeniden açmak için “Anlık bildirimi aç”a basın)'}.`
        : `Trendyol’da bu siteye ait anlık bildirim kaydı yok${mevcut.length ? ` (başka ${mevcut.length} kayıt var)` : ''}.` }, '#trendyol');
    }
    let id: string;
    if (bizim) {
      await tyWebhookGuncelle(bizim.id, hedef, anahtar);
      if (bizim.durum !== 'ACTIVE') await tyWebhookAktif(bizim.id);
      id = bizim.id;
    } else {
      if (mevcut.length >= 15) throw new DogrulamaHatasi(['Trendyol en fazla 15 bildirim kaydına izin veriyor; satıcı panelinden/entegratörünüzden kullanılmayanı silin.']);
      id = await tyWebhookKur(hedef, anahtar);
    }
    await envanterAyarlariGuncelle((a) => { a.kanallar.trendyol.bildirim.id = id; a.kanallar.trendyol.bildirim.kurulum = new Date().toISOString(); });
    return adres(YOL.kanallar, { kanal: 'trendyol', ok: 'Trendyol anlık sipariş bildirimi açıldı. Yeni sipariş ve durum değişiklikleri saniyeler içinde panele düşer; 5 dakikalık kontrol yedek olarak sürer.' }, '#trendyol');
  }

  if (eylem === 'fiyat-esitle') {
    const sonuclar = await pazaryeriFiyatlariEsitle();
    const hata = sonuclar.filter((s) => s.hata).map((s) => `${KANALLAR[s.kanal]}: ${s.hata}`);
    if (hata.length) throw new DogrulamaHatasi(hata);
    const ozet = fiyatOzeti(sonuclar);
    const ayni = sonuclar.reduce((t, s) => t + s.ayni + s.bekleyen, 0);
    const takipli = KANAL_LISTESI.reduce((t, k) => t + Object.values(ayar.kanallar[k].urunler).filter((e) => e.kod && e.fiyatTakip).length, 0);
    return adres(YOL.fiyatKurallari, { ok: ozet.length ? ozet.join(' ') + ' Kanal birkaç dakika içinde uygular.'
      : !takipli ? 'Fiyat takibi açık ürün yok. Aşağıdaki listeden ürün seçip takibi açın.'
      : sonuclar.length ? `Takipteki ürünlerin kanal fiyatı zaten hedefle aynı (${ayni} ilan).` : 'Fiyat göndermek için bağlı bir satış kanalı yok.' }, '#takip');
  }

  if (eylem === 'toplu-fiyat') {
    const kanal = f.get('kanal');
    if (!kanalMi(kanal)) throw new DogrulamaHatasi(['Geçerli bir satış kanalı seçin.']);
    const secili = f.getAll('secili').map(String).filter((id) => urunVar(id) && ayar.kanallar[kanal].urunler[id]?.kod);
    if (!secili.length) throw new DogrulamaHatasi(['Önce listeden eşleşmiş en az bir ürün seçin.']);
    const islem = String(f.get('islem') ?? '');
    if (islem === 'takip-ac' || islem === 'takip-kapat') {
      await envanterAyarlariGuncelle((a) => {
        for (const id of secili) { const e = a.kanallar[kanal].urunler[id]; if (e) e.fiyatTakip = islem === 'takip-ac'; }
      });
      return adres(YOL.fiyatKurallari, { ok: islem === 'takip-ac'
        ? `${secili.length} üründe otomatik fiyat takibi açıldı: hedef fiyat 5 dakika içinde ${KANALLAR[kanal]}’a gider ve aynı tutulur.`
        : `${secili.length} üründe otomatik fiyat takibi kapatıldı. ${KANALLAR[kanal]}’daki fiyatları artık yalnız siz değiştirirsiniz.` }, '#takip');
    }
    if (islem !== 'gonder') throw new DogrulamaHatasi(['Geçersiz toplu işlem.']);
    const [r] = await pazaryeriFiyatlariEsitle({ kanallar: [kanal], urunIdler: secili });
    if (!r) throw new DogrulamaHatasi([`${KANALLAR[kanal]} bağlantısı bu sunucuda kurulu değil.`]);
    if (r.hata) throw new DogrulamaHatasi([r.hata]);
    const ozet = fiyatOzeti([r]).join(' ');
    return adres(YOL.fiyatKurallari, { ok: r.gonderilen.length ? ozet + ' Kanal birkaç dakika içinde uygular.' : `Seçilen ${secili.length} ürünün ${KANALLAR[kanal]} fiyatı zaten hedefle aynı.${ozet ? ' ' + ozet : ''}` }, '#takip');
  }

  if (eylem === 'fiyat-kurali') {
    const kural = { ty: { yuzde: sayi(f, 'ty_yuzde'), ek: sayi(f, 'ty_ekTL') }, hb: { yuzde: sayi(f, 'hb_yuzde'), ek: sayi(f, 'hb_ekTL') } };
    if (Object.values(kural).some((k) => !Number.isFinite(k.yuzde) || !Number.isFinite(k.ek))) throw new DogrulamaHatasi(['Fiyat kuralı oran ve tutarlarını sayı olarak girin.']);
    if (Object.values(kural).some((k) => k.yuzde < -50 || k.yuzde > 300)) throw new DogrulamaHatasi(['Yüzde farkı -%50 ile +%300 arasında olmalı.']);
    if (Object.values(kural).some((k) => k.ek < 0 || k.ek > 100_000)) throw new DogrulamaHatasi(['Ek TL farkı 0 ile 100.000 TL arasında olmalı.']);
    await envanterAyarlariGuncelle((a) => {
      a.otomasyon.otoFiyat = f.get('otoFiyat') === 'on';
      a.kanallar.trendyol.fiyatKurali = { yuzde: kural.ty.yuzde, ekTL: kural.ty.ek, yuvarla: f.get('ty_yuvarla') === 'on' };
      a.kanallar.hepsiburada.fiyatKurali = { yuzde: kural.hb.yuzde, ekTL: kural.hb.ek, yuvarla: f.get('hb_yuvarla') === 'on' };
    });
    return adres(YOL.fiyatKurallari, { ok: 'Kanal fiyat kuralları kaydedildi.' });
  }

  const kanal = f.get('kanal');
  if (!kanalMi(kanal)) throw new DogrulamaHatasi(['Geçerli bir satış kanalı seçin.']);

  if (eylem === 'kanal-ayari') {
    const metin = String(f.get('stokBaslangic') ?? '');
    const baslangic = tarihOku(metin);
    const guvenlikPayi = String(f.get('guvenlikPayi') ?? '');
    if (!/^\d{1,4}$/.test(guvenlikPayi) || Number(guvenlikPayi) > 1000) throw new DogrulamaHatasi(['Güvenlik payı 0 ile 1.000 adet arasında olmalı.']);
    if (metin && (!baslangic || Date.parse(baslangic) > Date.now())) throw new DogrulamaHatasi(['Stok başlangıcı için geçmiş veya güncel bir tarih ve saat girin.']);
    await envanterAyarlariGuncelle((a) => {
      const k = a.kanallar[kanal];
      if (!k.sonAktarim && baslangic) k.stokBaslangic = baslangic;
      k.guvenlikPayi = Number(guvenlikPayi);
      const politika = String(f.get('disStokPolitikasi') ?? '');
      if (politika === 'otomatik' || politika === 'onayli' || politika === 'kapali') k.disStokPolitikasi = politika;
    });
    return adres(YOL.kanallar, { kanal, ok: `${KANALLAR[kanal]} ayarları kaydedildi.` }, '#' + kanal);
  }

  if (eylem === 'stok-farki') {
    const urunId = String(f.get('urunId') ?? '');
    const karar = String(f.get('karar') ?? '');
    if (karar !== 'al' && karar !== 'yoksay') throw new DogrulamaHatasi(['Stok farkı için karar seçin.']);
    await envanterAyarlariGuncelle((a) => {
      const e = a.kanallar[kanal].urunler[urunId];
      if (!e?.disStok || String(e.disStok.stok) !== String(f.get('kanalda') ?? '')) throw new DogrulamaHatasi(['Kanaldaki adet bu sırada değişti. Sayfayı yenileyip yeniden karar verin.']);
      e.disStok.karar = karar;
    });
    return adres(YOL.senkron, { ok: karar === 'al' ? 'Karar kaydedildi: kanaldaki adet bir sonraki eşitlemede (en geç 5 dakika) sitedeki stoğa alınacak.' : 'Karar kaydedildi: sitedeki adet geçerli; bir sonraki eşitlemede kanala yazılacak.' }, '#stok-farklari');
  }

  if (eylem === 'stok-islemini-kapat') {
    if (f.get('dogrulandi') !== 'on') throw new DogrulamaHatasi(['Önce satıcı panelindeki işlem ve ilan adetlerini doğrulayın.']);
    await envanterAyarlariGuncelle((a) => {
      const k = a.kanallar[kanal];
      const p = k.bekleyenStok;
      if (!p || !bekleyenStokEski(p) || p.tarih !== f.get('bekleyenTarih') || p.id !== f.get('bekleyenId')) {
        throw new DogrulamaHatasi(['Bekleyen işlem değişti. Sayfayı yenileyip yeniden kontrol edin.']);
      }
      for (const kalem of p.kalemler) {
        const ilan = k.urunler[kalem.urunId];
        if (ilan?.kod === kalem.kod) ilan.sonHedef = Math.max(ilan.sonHedef ?? 0, kalem.stok);
      }
      delete k.bekleyenStok;
      k.sonStokHata = 'Satıcı paneli kontrolü sonrasında önceki stok işlemi kapatıldı. Yeni kanal okuması bekleniyor.';
    });
    return adres(YOL.senkron, { ok: 'Önceki stok işlemi kapatıldı; yeni okuma bekleniyor.' });
  }

  if (eylem === 'kanal-disi') {
    // Ürün bu kanalda hiç satılmıyor (ilanı yok): eşleşme bekleyen sayılmaz. Geri alınabilir.
    const urunId = String(f.get('urunId') ?? '');
    const disarida = String(f.get('deger') ?? '') === 'ac';
    let bekliyor = false;
    if (!urunVar(urunId)) throw new DogrulamaHatasi(['Ürün bulunamadı.']);
    await envanterAyarlariGuncelle((a) => {
      const k = a.kanallar[kanal];
      const e = k.urunler[urunId];
      bekliyor = false;
      if (e?.kod && disarida) {
        // Bağlı ilan: önce satışa kapanır, kanalda adet kalmadığı görülünce bağlantı kalkar
        k.urunler[urunId] = { ...e, satista: false, kaldir: true };
        bekliyor = !kaldirilanlariAyir(k).includes(urunId);
        // 7.2: eski kod geçmişte kalır; yanlış kaldırma aynı kodla geri bağlanabilir
        eslesmeGecmisiYaz(a, { kanal, urunId, islem: 'kaldiriliyor', eskiKod: e.kod, not: bekliyor ? 'Satışa kapatıldı; kanal 0 adedi onaylayınca bağlantı kalkar' : 'Bağlantı kaldırıldı' });
      } else if (e?.kod) throw new DogrulamaHatasi(['Bu ürün bir ilana bağlı.']);
      else if (disarida) { k.urunler[urunId] = { satista: false }; eslesmeGecmisiYaz(a, { kanal, urunId, islem: 'satilmiyor' }); }
      else { delete k.urunler[urunId]; eslesmeGecmisiYaz(a, { kanal, urunId, islem: 'geri-alindi', not: 'Yeniden eşleşme bekliyor' }); }
    });
    const u = magaza.urunler.find((x) => x.id === urunId);
    return adres(YOL.eslestirme, { ...eslestirmeSuzgeci(f), ok: `${u?.marka} ${u?.kisaAd}: ${bekliyor ? `${KANALLAR[kanal]} satışına kapatıldı. Kanal 0 adedi onaylayınca bağlantı kendiliğinden kalkar.` : disarida ? `${KANALLAR[kanal]}’da satılmıyor olarak işaretlendi.` : `yeniden ${KANALLAR[kanal]} eşleşmesi bekliyor.`}` }, '#' + encodeURIComponent('u-' + urunId));
  }

  if (eylem === 'urun-ayari') {
    const urunId = String(f.get('urunId') ?? '');
    const kod = String(f.get('kod') ?? '').trim();
    const satista = f.get('satista') === 'on';
    const takip = f.get('fiyatTakip');
    const fiyatAlaniGonderildi = f.has('ozelFiyat');
    const ozelFiyatHam = String(f.get('ozelFiyat') ?? '').trim().replace(/\s/g, '').replace(',', '.');
    const ozelFiyat = ozelFiyatHam ? Number(ozelFiyatHam) : undefined;
    if (ozelFiyat !== undefined && (!Number.isFinite(ozelFiyat) || ozelFiyat <= 0 || ozelFiyat > 10_000_000)) {
      throw new DogrulamaHatasi(['Özel kanal fiyatı 0’dan büyük geçerli bir TL tutarı olmalı (site/kural fiyatını kullanmak için boş bırakın).']);
    }
    if (!urunVar(urunId) || kod.length > 120) throw new DogrulamaHatasi(['Ürün veya pazaryeri ilan kodu geçersiz.']);
    // Zarar kilidi (OPT-01): bu formdan özel fiyat gelirse (eski form / doğrudan istek) Fiyatlandırma ile aynı kural uygulanır
    const eskiOzel = ctx.ayar.kanallar[kanal].urunler[urunId]?.ozelFiyat;
    const urunKaydi = ctx.magaza.urunler.find((x) => x.id === urunId);
    if (fiyatAlaniGonderildi && ozelFiyat !== undefined && ozelFiyat !== eskiOzel && urunKaydi) {
      const onay = zararOnayiOku(f);
      if (onay.hata) throw new DogrulamaHatasi([onay.hata]);
      const kz = zararKontrolu(await fiyatBaglamiOku(ctx.magaza), urunKaydi, kanal, ozelFiyat, { mevcutTL: ctx.ayar.kanallar[kanal].urunler[urunId]?.kanalFiyat });
      const karar = kilitKarari(kz.riskli ? [{ ad: `${urunKaydi.marka} ${urunKaydi.kisaAd}`, u: urunKaydi, k: kz }] : [], onay, 'Ürün eşleştirme');
      if (karar.hata) throw new DogrulamaHatasi([...karar.hata, 'Kanal fiyatını Fiyatlandırma ekranından değiştirin.']);
      await fiyatOnaylariniKaydet(karar.kayitlar);
    }
    await envanterAyarlariGuncelle((a) => {
      const k = a.kanallar[kanal];
      // Kod aynıysa satışa açma/kapama kilitlenmez: kanalın sürekli reddettiği istek yüzünden ilan kapatılamıyordu (Stanley, 13.12)
      if (k.urunler[urunId]?.kod !== kod && stokOnayiBekliyor(k, urunId, kod)) throw new DogrulamaHatasi(['Bu ürünün stok güncellemesi kanalda onaylanınca ürün kodunu düzenleyebilirsiniz.']);
      if (!kod && k.urunler[urunId]?.kod) throw new DogrulamaHatasi(['Kayıtlı ilanı sıfıra çekmek için kodunu koruyup “Satışa açık” seçimini kaldırın.']);
      if (!kod) throw new DogrulamaHatasi(['Satıcı panelindeki ilan kodunu girin.']);
      if (setKoduMu(k, kod)) throw new DogrulamaHatasi(['Bu kod sitedeki bir setin ilanına bağlı; tekil ürüne bağlanamaz (Sanal setler ekranı).']);
      if (Object.entries(k.urunler).some(([id, u]) => id !== urunId && u.kod === kod)) throw new DogrulamaHatasi(['Bu ilan kodu kanaldaki başka bir ürüne bağlı.']);
      const onceki = k.urunler[urunId];
      if (onceki?.kod && onceki.kod !== kod && (onceki.bildirilen ?? 0) > 0) {
        throw new DogrulamaHatasi(['İlan kodunu değiştirmeden önce mevcut ilanı satışa kapatın ve stok onayını bekleyin.']);
      }
      // Fiyat ve fiyat takibi Fiyatlandırma ekranına aittir: eşleştirme formu bunlara dokunmaz ('koru')
      const fiyatTakip = takip === 'koru' ? onceki?.fiyatTakip ?? false : takip === 'on';
      const fiyat = fiyatAlaniGonderildi ? ozelFiyat : onceki?.ozelFiyat ?? k.ilanlar[urunId]?.fiyat;
      k.urunler[urunId] = onceki?.kod === kod ? { ...onceki, kod, satista, ozelFiyat: fiyat, fiyatTakip } : { kod, satista, ozelFiyat: fiyat, fiyatTakip };
      if (onceki?.kod !== kod) eslesmeGecmisiYaz(a, { kanal, urunId, islem: onceki?.kod ? 'kod-degisti' : 'baglandi', eskiKod: onceki?.kod, yeniKod: kod });
      else if ((onceki?.satista ?? true) !== satista) eslesmeGecmisiYaz(a, { kanal, urunId, islem: 'satis-durumu', yeniKod: kod, not: satista ? 'Satışa açıldı' : 'Satışa kapatıldı' });
      if (satista) delete k.urunler[urunId]!.kaldir;
      if (fiyatAlaniGonderildi && k.ilanlar[urunId]) k.ilanlar[urunId].fiyat = ozelFiyat;
      a.eslesmeler[kodNormal(kod)] = urunId;
    });
    return adres(YOL.eslestirme, { ...eslestirmeSuzgeci(f), ok: 'Eşleştirme kaydedildi.' }, '#' + encodeURIComponent('u-' + urunId));
  }
  throw new DogrulamaHatasi(['Geçersiz işlem.']);
}

/** Eşleştirme listesinin süzgeci form içinde taşınır; kayıttan sonra aynı görünüme dönülür. */
const eslestirmeSuzgeci = (f: FormData): Record<string, string> => Object.fromEntries((['suzKanal', 'suzDurum'] as const)
  .map((k) => [k === 'suzKanal' ? 'kanal' : 'filtre', String(f.get(k) ?? '')]).filter(([, v]) => v && v !== 'tumu'));

/** Kanal ekranlarının okuması: ayar, mağaza, web rezervasyonu, pazaryeri siparişleri. Okunamayan sayı 0 gösterilmez. */
export async function kanalPanelVerisi(hatalar: string[], secenek: { stokKaydi?: number } = {}) {
  const [hazir, ayarSonuc, magaza] = await Promise.all([pazaryeriHazirMi(), envanterAyarlariOku().then((a) => a, () => undefined), magazaOku()]);
  if (!ayarSonuc) hatalar.push('Kanal ayarları okunamadı. Bağlantıyı kontrol edip sayfayı yenileyin.');
  const depoHazir = hazir && !!ayarSonuc;
  const ayar = ayarSonuc ?? bosAyarlar();
  const [web, py, hareketler] = await Promise.all([
    siparisleriOku(true).catch(() => { hatalar.push('Web rezervasyonları okunamadı. Yayın hedefleri geçici olarak gizlendi.'); return undefined; }),
    pazaryeriSiparisleriOku().catch(() => { hatalar.push('Pazaryeri siparişleri okunamadı; bekleyen sipariş sayıları gösterilemiyor (0 değil).'); return undefined; }),
    secenek.stokKaydi ? stokHareketleriOku({}, secenek.stokKaydi).catch(() => { if (depoHazir) hatalar.push('Stok hareketleri okunamadı.'); return []; }) : Promise.resolve([]),
  ]);
  const ayrilan = web && webAyrilanAdetleri(web, Date.now(), magaza.paytrStokIslemleri);
  const urunler = [...magaza.urunler].sort((a, b) => a.kisaAd.localeCompare(b.kisaAd, 'tr'));
  const urunById = new Map(urunler.map(u => [u.id, u]));
  /** Kanala gönderilmesi gereken adet (satışa kapalıysa 0); web rezervasyonu okunamadıysa undefined */
  const hedefStok = (kanal: Kanal, urunId: string): number | undefined => {
    const u = urunById.get(urunId);
    const e = ayar.kanallar[kanal].urunler[urunId];
    if (!u || !e?.kod || !ayrilan) return undefined;
    return e.satista ? kanalUrunHedefStok(Math.max(0, u.stok - (ayrilan.get(urunId) ?? 0)), ayar.kanallar[kanal], urunId) : 0;
  };
  const durum = (kanal: Kanal) => {
    const k = ayar.kanallar[kanal];
    const api = pazaryeriApiDurumu(kanal);
    const apiHazir = kanalApiHazir(kanal);
    // Anahtarlar yalnız canlı sunucudaysa (yerel kopya) son çekim zamanına bakılır; canlı sunucuda anahtar yoksa kanal kapalıdır
    const bulutBagli = !process.env.VERCEL && !apiHazir && Boolean(k.sonApi || k.sonOtomatikApi);
    const gecikti = Boolean((apiHazir || bulutBagli) && k.sonOtomatikApi && Date.now() - Date.parse(k.sonOtomatikApi) > 30 * 60_000);
    // Eski senkronlardan kalan "geçersiz ilan kodu (boş)" kaydı artık hata sayılmaz
    const stokHata = k.sonStokHata && !/geçersiz ilan kodu \(boş\)/i.test(k.sonStokHata) ? k.sonStokHata : undefined;
    const bagli = urunler.filter((u) => k.urunler[u.id]?.kod);
    // Taslak ürünler ve "bu kanalda satılmıyor" işaretlenenler eşleşme bekleyen sayılmaz (25.11.2026)
    const eslesmeyen = urunler.filter((u) => !k.urunler[u.id]?.kod && k.urunler[u.id]?.satista !== false && u.durum !== 'taslak');
    const stokFarkli = urunler.filter((u) => { const h = hedefStok(kanal, u.id); const e = k.urunler[u.id]; return h !== undefined && e?.bildirilen !== undefined && e.bildirilen !== h; });
    const fiyatFarkli = urunler.filter((u) => { const e = k.urunler[u.id]; return e?.kod && e.ozelFiyat !== undefined && e.kanalFiyat !== undefined && e.kanalFiyat > 0 && Math.abs(e.ozelFiyat - e.kanalFiyat) >= 0.5; });
    const disStok = Object.entries(k.urunler).filter(([, e]) => e.disStok);
    const bekleyenSiparis = py?.filter((s) => s.kanal === kanal && !testKaydiMi(s) && ['onay-bekliyor', 'yeni', 'hazirlaniyor'].includes(s.durum)).length;
    const bildirimler = bekleyenBildirimler(k.bildirim);
    const [ad, renk] = k.sonApiHata ? ['Bağlantı hatası', 'kirmizi'] as const
      : stokHata ? ['Stok uyarısı', 'turuncu'] as const
      : api === 'test' ? ['Test ortamı', 'turuncu'] as const
      : gecikti ? ['Eşitleme gecikiyor', 'turuncu'] as const
      : apiHazir ? ['Bağlı', 'yesil'] as const
      : bulutBagli ? ['Canlı sunucuda bağlı', 'yesil'] as const
      : api === 'eksik' ? ['API ayarı eksik', 'kirmizi'] as const
      : ['Bağlı değil', 'gri'] as const;
    return { k, api, apiHazir, bulutBagli, gecikti, stokHata, bagli, eslesmeyen, stokFarkli, fiyatFarkli, disStok, bekleyenSiparis, bildirimler, ad, renk, neden: api === 'eksik' ? pazaryeriApiNedeni(kanal) : undefined };
  };
  const webDurum = {
    hazirlanacak: web?.filter((s) => s.durum === 'odendi' && !s.paytr?.test && !stokAyrilamadi(s)).length,
    kargolanacak: web?.filter((s) => s.durum === 'hazirlaniyor' && !s.paytr?.test).length,
    stokEksik: web?.filter((s) => stokAyrilamadi(s) && s.durum !== 'iptal').length,
  };
  const ayarliKanal = KANAL_LISTESI.some((k) => ayar.kanallar[k].stokBaslangic && kanalApiHazir(k));
  return { depoHazir, ayar, magaza, urunler, ayrilan, hareketler, hedefStok, durum, webDurum, ayarliKanal };
}
export type KanalPanelVerisi = Awaited<ReturnType<typeof kanalPanelVerisi>>;

// Asıl zamanlayıcı Supabase pg_cron (ZAMANLAYICI_ANAHTARI); GitHub yedeği CRON_SECRET. Biri varsa zamanlayıcı açıktır (denetim AUD-020)
export const zamanlayiciAcik = () => [pazaryeriOrtam('ZAMANLAYICI_ANAHTARI'), pazaryeriOrtam('CRON_SECRET')].some((x) => (x?.length ?? 0) >= 32);
export const stokYazmaAcik = () => otomatikStokYazmaAcik();
