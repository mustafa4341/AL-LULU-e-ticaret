import type { APIRoute } from 'astro';
import crypto from 'node:crypto';
import { z } from 'astro/zod';
import { kampanyaIndirimi, satirKampanyaIndirimi, sepetHesapla, urunKullanimi } from '../../lib/fiyat';
import { HavaleSiniri, magazaOku, siparisGuncelle, siparisleriOku, siparisVeSozlesmeEkle, SiparisNumarasiDolu, StokYetersiz, supabaseIstemci } from '../../lib/depo';
import { semaSurumu } from '../../lib/surum';
import { SOZLESME_SURUMU, mesafeliSatisSozlesmesi, onBilgilendirmeFormu, siparistenYasal } from '../../lib/yasal';
import { siparisAlindi } from '../../lib/bildirim';
import { KuponSema, type Siparis } from '../../lib/sema';
import { Katalog } from '../../lib/katalog';
import { paytrAyari, paytrFormUrl, paytrIstendi, PAYTR_SURE_DK } from '../../lib/paytr';
import { istemciIp, sinirAsildi } from '../../lib/guvenlik';

/* Sipariş oluşturma — fiyatlar ve stok SUNUCUDA katalogdan yeniden hesaplanır. */
const metin = (min = 1, max = 300) => z.string().trim().min(min).max(max);
const Girdi = z.object({
  kalemler: z.array(z.object({ tip: z.enum(['urun', 'set']), id: z.string().regex(/^[a-z0-9-]+$/), adet: z.number().int().min(1).max(50) })).min(1).max(30),
  beklenenToplam: z.number().int().nonnegative(),
  kupon: KuponSema.shape.kod.optional(),
  musteri: z.object({
    ad: metin(1, 60), soyad: metin(1, 60), tel: z.string().regex(/^05\d{9}$/),
    eposta: z.string().trim().email().max(120).optional().or(z.literal('')),
  }),
  teslimat: z.object({ il: metin(2, 40), ilce: metin(2, 60), adres: metin(10, 400), not: z.string().trim().max(200).optional() }),
  fatura: z.object({
    tip: z.enum(['bireysel', 'kurumsal']),
    firma: z.string().trim().max(160).optional(),
    vd: z.string().trim().max(80).optional(),
    // 10 haneli VKN ya da şahıs şirketinde 11 haneli TC kimlik no (vergi no yerine geçer — denetim AUD-027)
    vno: z.string().regex(/^\d{10,11}$/).optional().or(z.literal('')),
    adres: z.string().trim().max(400).optional(),
    // Ayrı fatura adresi: alıcı adı soyadı, il ve ilçe ayrı alınır (fatura teslimat adresiyle karışmaz)
    ad: z.string().trim().max(120).optional(),
    il: z.string().trim().max(40).optional(),
    ilce: z.string().trim().max(60).optional(),
  }),
  onay: z.literal(true),
});

const json = (veri: unknown, status = 200) =>
  Response.json(veri, { status, headers: { 'Cache-Control': 'no-store' } });

export const POST: APIRoute = async ({ request, locals, clientAddress: baglananAdres, url }) => {
  const paytr = paytrAyari();
  if (paytrIstendi() && (!paytr || paytr.origin !== url.origin)) {
    return json({ hata: 'Online ödeme geçici olarak kullanılamıyor. Lütfen daha sonra tekrar deneyin.' }, 503);
  }
  if (!(request.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) {
    return json({ hata: 'Geçersiz istek.' }, 415);
  }
  // Gerçek ziyaretçi adresi (site Cloudflare arkasında) — sözleşme kaydına da bu yazılır
  const clientAddress = istemciIp(request, baglananAdres);
  // IP başına saatte 10 sipariş denemesi (sayaç Supabase'te: tüm sunucu kopyalarında ortak)
  if (!locals.yonetici && await sinirAsildi('siparis', clientAddress)) {
    return json({ hata: 'Çok fazla deneme. Lütfen biraz sonra tekrar deneyin veya WhatsApp üzerinden yazın.' }, 429);
  }

  // Gövde en fazla 32 KB: gerçek bir sipariş birkaç KB'tır. Büyük/kötü niyetli gövde ayrıştırıcıyı yormasın (denetim AUD-009, zod DoS)
  const govdeMetni = await request.text().catch(() => '');
  if (govdeMetni.length > 32 * 1024) return json({ hata: 'Geçersiz istek.' }, 413);
  const g = Girdi.safeParse((() => { try { return JSON.parse(govdeMetni); } catch { return null; } })());
  if (!g.success) return json({ hata: 'Lütfen bilgileri kontrol edin.', ayrinti: g.error.issues.map((i) => i.path.join('.')) }, 400);
  const d = g.data;
  if (paytr && (!d.musteri.eposta || !/^[\x21-\x7e]{1,100}$/.test(d.musteri.eposta))) {
    return json({ hata: 'Kartla ödeme için geçerli bir e-posta adresi girin (en fazla 100 karakter).' }, 400);
  }
  if (d.fatura.tip === 'kurumsal' && (!d.fatura.firma || !d.fatura.vd || !d.fatura.vno)) {
    return json({ hata: 'Kurumsal fatura bilgilerini tamamlayın.' }, 400);
  }
  // Ayrı fatura adresi seçildiyse adres, il ve ilçe (bireyselde alıcı adı soyadı da) zorunlu; seçilmediyse bu alanlar yok sayılır
  if (d.fatura.adres) {
    if (d.fatura.adres.length < 10 || !d.fatura.il || (d.fatura.ilce ?? '').length < 2 || (d.fatura.tip === 'bireysel' && (d.fatura.ad ?? '').length < 3)) {
      return json({ hata: 'Fatura adresi için ad soyad, il, ilçe ve açık adresi girin.' }, 400);
    }
  } else {
    delete d.fatura.ad; delete d.fatura.il; delete d.fatura.ilce;
  }

  const k = d.kupon ? new Katalog(await magazaOku(true), new Map(), false)
    : paytr ? new Katalog(await magazaOku(), new Map(), false) : locals.katalog;
  const ik = k.istemci();
  const kupon = d.kupon ? k.site.kuponlar?.find(x => x.aktif && x.kod === d.kupon) : undefined;
  const hesap = sepetHesapla(d.kalemler, ik, kupon);
  if (d.kupon && (!hesap.kuponIndirimi || hesap.toplam !== d.beklenenToplam)) {
    return json({ hata: 'Kupon veya fiyat değişti. Sepetinizi kontrol edip kodu yeniden uygulayın.', kuponuSil: true, yenile: true }, 409);
  }
  if (hesap.satirlar.length !== d.kalemler.length) {
    return json({ hata: 'Sepetinizdeki bazı ürünler artık satışta değil. Sayfayı yenileyin.', yenile: true }, 409);
  }
  for (const [id, adet] of urunKullanimi(d.kalemler, ik)) {
    const u = ik.urunler[id];
    if (!u || adet > u.maxAdet) return json({ hata: `${u?.kisaAd ?? 'Bir ürün'} için yeterli stok yok.`, yenile: true }, 409);
  }
  // Havale/EFT (kart kapalıyken): stok rezervasyonu veritabanında hazır değilse sipariş alınmaz; tek siparişte aşırı adet kabul edilmez (QA02-009)
  if (!paytr) {
    if (supabaseIstemci() && !(await semaSurumu())?.havale) {
      return json({ hata: 'Havale/EFT ile sipariş şu anda alınamıyor. Lütfen WhatsApp üzerinden yazın.' }, 503);
    }
    const sinir = k.site.havale.enFazlaAdet;
    for (const [id, adet] of urunKullanimi(d.kalemler, ik)) {
      if (adet > sinir) return json({ hata: `Havale/EFT siparişinde bir üründen en fazla ${sinir} adet alınabilir (${ik.urunler[id]?.kisaAd ?? 'ürün'}). Daha fazlası için WhatsApp’tan yazın.` }, 409);
    }
  }
  if (hesap.toplam !== d.beklenenToplam) {
    return json({ hata: 'Fiyatlar güncellendi. Yeni toplamı kontrol edip tekrar onaylayın.', yenile: true }, 409);
  }
  if (paytr && (!Number.isSafeInteger(hesap.toplam * 100) || hesap.toplam <= 0)) {
    return json({ hata: 'Bu sepet için ödeme başlatılamadı.' }, 409);
  }

  const mevcut = new Set((await siparisleriOku()).map((s) => s.no));
  const tarih = new Date();
  // Numaradaki tarih Türkiye saatine göre (gece 00.00–03.00 arası siparişler önceki günün tarihini almasın)
  const gun = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(tarih).slice(2).replace(/-/g, '');
  let no = '';
  do { no = `AL${gun}-${crypto.randomInt(1000, 9999)}`; } while (mevcut.has(no));

  const siparis: Siparis = {
    no,
    token: crypto.randomBytes(16).toString('hex'),
    tarih: tarih.toISOString(),
    durum: 'odeme-bekliyor',
    musteri: { ...d.musteri, eposta: d.musteri.eposta || undefined },
    teslimat: d.teslimat,
    fatura: { ...d.fatura, vno: d.fatura.vno || undefined },
    kalemler: hesap.satirlar.map((s) => ({
      tip: s.tip, id: s.id, ad: s.ad, sku: s.sku, icerik: s.icerik, parcalar: s.parcalar,
      adet: s.adet, birimFiyat: s.birimFiyat, indirim: s.indirim, toplam: s.toplam,
      kuponKodu: s.kuponKodu, kuponIndirimi: s.kuponIndirimi,
      oncekiBirim: satirKampanyaIndirimi(s, ik) > 0 ? ik.urunler[s.id]!.onceki : undefined,
    })),
    urunlerToplami: hesap.urunlerToplami,
    setIndirimi: hesap.setIndirimi,
    sepetIndirimi: hesap.sepetIndirimi,
    kampanyaIndirimi: kampanyaIndirimi(hesap.satirlar, ik),
    kargo: hesap.kargo,
    toplam: hesap.toplam,
    stokDusuldu: false,
    paytr: paytr ? {
      ref: 'AL' + crypto.randomBytes(16).toString('hex'),
      test: paytr.test,
      sonuc: 'bekliyor',
      beklemeBitis: tarih.getTime() + (PAYTR_SURE_DK + 2) * 60_000,
    } : undefined,
    sozlesmeSurumu: SOZLESME_SURUMU,
    rezervasyonBitis: paytr ? undefined : tarih.getTime() + k.site.havale.rezervasyonSaat * 3600_000,
    gecmis: [{ tarih: tarih.toISOString(), durum: 'odeme-bekliyor' }],
  };

  // Onaylanan metinler sunucuda siparişin gerçek verisiyle üretilir ve saklanır (ispat yükü satıcıda)
  const yasalVeri = siparistenYasal(siparis);
  const belgeler = { onBilgilendirme: onBilgilendirmeFormu(k.site, yasalVeri), mesafeliSatis: mesafeliSatisSozlesmesi(k.site, yasalVeri) };
  try {
    await siparisVeSozlesmeEkle(siparis, {
      no, surum: SOZLESME_SURUMU, onayTarihi: tarih.toISOString(), ip: clientAddress,
      tarayici: request.headers.get('user-agent')?.slice(0, 300) ?? undefined, ...belgeler,
    });
  } catch (e) {
    if (e instanceof StokYetersiz) return json({ hata: 'Sepetinizdeki bir ürün için şu anda yeterli stok yok.', yenile: true }, 409);
    if (e instanceof HavaleSiniri) return json({ hata: 'Bu telefonla ödemesi beklenen bir havale siparişiniz var. Önce onu tamamlayın ya da WhatsApp’tan yazın.' }, 429);
    if (e instanceof SiparisNumarasiDolu) return json({ hata: 'Lütfen siparişinizi tekrar gönderin.' }, 409);
    console.error('[sipariş] Kayıt tamamlanamadı:', no, (e as Error).message);
    return json({ hata: 'Sipariş kaydedilemedi. Sepetiniz korundu. Lütfen biraz sonra tekrar deneyin.' }, 503);
  }

  if (paytr) {
    try {
      const odemeUrl = await paytrFormUrl(paytr, siparis, clientAddress);
      return json({ no, token: siparis.token, toplam: hesap.toplam, odemeUrl, odemeRef: siparis.paytr?.ref });
    } catch {
      console.error('[PayTR] Ödeme ekranı açılamadı', no);
      // Form bağlantısı müşteriye ulaşmadı: ödeme hiç başlamadı. Stok ayrımı biter ve sipariş "ödeme bekliyor" listesinde
      // yetim kalmasın diye otomatik iptal edilir (müşteri sepeti korunur, yeniden denerse yeni sipariş açılır — denetim AUD-033).
      await siparisGuncelle(no, (s) => {
        if (s.paytr?.sonuc !== 'bekliyor' || s.durum !== 'odeme-bekliyor') return;
        s.paytr.beklemeBitis = Date.now();
        s.paytr.sonuc = 'basarisiz';
        s.durum = 'iptal';
        s.iptalNotu = 'Ödeme ekranı açılamadı; ödeme alınmadı (otomatik).';
        s.gecmis.push({ tarih: new Date().toISOString(), durum: 'iptal', not: s.iptalNotu });
      }).catch(() => console.error('[PayTR] Stok ayrımı kapatılamadı', no));
      return json({ hata: 'Ödeme ekranı şu anda açılamadı. Sepetiniz korundu. Lütfen daha sonra tekrar deneyin.' }, 502);
    }
  }

  const takip = new URL(`/siparis/${no}?t=${siparis.token}`, url.origin).href;
  const sozlesmeBaglantisi = new URL(`/siparis/${no}/sozlesmeler?t=${siparis.token}`, url.origin).href;
  // Beklenir: Vercel'de yanıt döndükten sonra arka planda kalan işler kesilebilir, e-posta hiç gitmez.
  await siparisAlindi(siparis, k.site, takip, { ...belgeler, baglanti: sozlesmeBaglantisi }).catch((e) => console.error('[bildirim]', e));
  return json({ no, token: siparis.token, toplam: hesap.toplam });
};
