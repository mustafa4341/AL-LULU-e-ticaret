/**
 * Hepsiburada sipariş işlemleri (OMS): paketleme, ortak kargo barkodu, fatura bağlantısı, paket bozma, kalem iptali.
 * Uç noktalar ve gövdeler developers.hepsiburada.com "Sipariş Entegrasyonu" belgesinden alındı ve
 * 24.11.2026'da HB test (SIT) ortamında gerçek test siparişiyle uçtan uca denendi (scratchpad hb/siparis2.mjs).
 *
 * Akış: ödemesi tamamlanmış kalem "Open" gelir → paketlenir (HB otomatik paketleme açıksa 15 dk içinde kendisi yapar)
 * → paket numarası + kargo barkodu oluşur → kargo firması alınca "Shipped/InTransit" → "Delivered".
 * Paketli kalem iptal edilemez: önce paket bozulur (unpack), sonra iptal gönderilir.
 */
import { PazaryeriApiHatasi, hepsiburadaCagir } from './pazaryeriApi';

type Ham = Record<string, unknown>;
const nesne = (v: unknown): Ham => v && typeof v === 'object' && !Array.isArray(v) ? v as Ham : {};
const yazi = (v: unknown) => typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : undefined;
const sinyal = (ms = 20_000) => AbortSignal.timeout(ms);
const kod = (v: string) => encodeURIComponent(v);

export type HbKalemDurumu = { id: string; adet: number; durum: string; paketNo?: string; kargo?: string; takip?: string; paketlenebilir: boolean; iptalEdilebilir: boolean; hasInvoice?: boolean; ad?: string };

/** Siparişin kalemleri anlık (paket numaraları dahil). Kayıtlı veride paket numarası yalnız ilk kalem için tutulur. */
export async function hbSiparisKalemleri(siparisNo: string): Promise<HbKalemDurumu[]> {
  const { govde } = await hepsiburadaCagir('oms', `/orders/merchantid/{M}/ordernumber/${kod(siparisNo)}`, 'Hepsiburada sipariş detayı', sinyal());
  const kalemler = nesne(govde).items;
  if (!Array.isArray(kalemler)) throw new PazaryeriApiHatasi('Hepsiburada sipariş detayı kalem listesi döndürmedi.');
  return kalemler.map(nesne).map((k) => ({
    id: yazi(k.id) ?? '', adet: Number(k.quantity) || 0, durum: yazi(k.status) ?? '',
    paketNo: yazi(k.packageNumber), kargo: yazi(k.cargoCompany) ?? yazi(nesne(k.cargoCompanyModel).name),
    takip: yazi(k.trackingInfoCode) ?? yazi(k.barcode),
    hasInvoice: k.hasInvoice === true || k.hasInvoice === 'true' ? true : k.hasInvoice === false || k.hasInvoice === 'false' ? false : undefined,
    paketlenebilir: k.canCreatePackage === true, iptalEdilebilir: k.isCancellable === true, ad: yazi(k.name),
  })).filter((k) => k.id && k.adet > 0);
}

/** Siparişin kargo etiketi alınabilecek paket numaraları. */
export async function hbSiparisPaketleri(siparisNo: string): Promise<string[]> {
  return [...new Set((await hbSiparisKalemleri(siparisNo)).map((k) => k.paketNo).filter((x): x is string => !!x))];
}

/** Harici fatura formunda her paket yalnız kendi etkin kalemleriyle gösterilir. */
export async function hbFaturaPaketleri(siparisNo: string) {
  const paketler = new Map<string, HbKalemDurumu[]>();
  for (const k of await hbSiparisKalemleri(siparisNo)) {
    if (!k.paketNo || /^cancel/i.test(k.durum)) continue;
    const kalemler = paketler.get(k.paketNo) ?? [];
    kalemler.push(k);
    paketler.set(k.paketNo, kalemler);
  }
  return paketler;
}

/** Paket bölünmüş, bozulmuş veya iptal edilmiş olabilir. Başka bir pakete otomatik geçilmez. */
export async function hbHariciFaturaLinki(siparisNo: string, paketNo: string, link: string) {
  if (!paketNo || !(await hbFaturaPaketleri(siparisNo)).has(paketNo)) {
    throw new PazaryeriApiHatasi('Seçilen paket bu siparişte bulunamadı. Paketleri yenileyip faturanın kalemlerini kontrol edin.');
  }
  const sonuc = await hbFaturaLinki(paketNo, link);
  if (sonuc === 'zaten-var') throw new PazaryeriApiHatasi('Pakette fatura var. Yeni bağlantı doğrulanamadı. Mevcut belgeyi Hepsiburada panelinden kontrol edin.', 409);
}

/**
 * Siparişin paketlenmemiş ("Open"/"Unpacked") kalemlerini paketler. Aynı pakete girebilecek kalemler
 * HB'nin "packageablewith" yanıtına göre gruplanır (farklı kargo/depo ise ayrı paket). Oluşan paket numaralarını döndürür.
 */
export async function hbPaketle(siparisNo: string, desi?: number): Promise<{ paketNo: string; barkod?: string }[]> {
  const kalemler = (await hbSiparisKalemleri(siparisNo)).filter((k) => !k.paketNo && ['Open', 'Unpacked'].includes(k.durum) && k.paketlenebilir);
  if (!kalemler.length) throw new PazaryeriApiHatasi('Paketlenecek kalem yok: sipariş zaten paketlenmiş, iptal edilmiş ya da Hepsiburada otomatik paketlemiş olabilir.');
  const kalan = new Map(kalemler.map((k) => [k.id, k]));
  const sonuc: { paketNo: string; barkod?: string }[] = [];
  for (let tur = 0; kalan.size && tur < 20; tur++) {
    const ilk = kalan.values().next().value!;
    // 404 = bu kalemle aynı pakete girebilecek başka kalem yok (HB belgesi; tek kalemli siparişte de böyle döner)
    const govde = kalan.size === 1 ? {} : await hepsiburadaCagir('oms', `/lineitems/merchantid/{M}/packageablewith/lineitemid/${kod(ilk.id)}`, 'Hepsiburada paketlenebilir kalemler', sinyal())
      .then((r) => r.govde, (e) => { if (e instanceof PazaryeriApiHatasi && e.status === 404) return {}; throw e; });
    const birlikte = new Set((Array.isArray(nesne(govde).lineItems) ? nesne(govde).lineItems as unknown[] : []).map((x) => yazi(nesne(x).lineItemId)));
    const grup = [ilk, ...[...kalan.values()].filter((k) => k.id !== ilk.id && birlikte.has(k.id))];
    const istek: Ham = { lineItemRequests: grup.map((k) => ({ id: k.id, quantity: k.adet })), parcelQuantity: 1 };
    if (desi && desi > 0) istek.deci = Math.round(desi * 100) / 100;
    const r = nesne((await hepsiburadaCagir('oms', '/packages/merchantid/{M}', 'Hepsiburada paketleme', sinyal(), { json: istek })).govde);
    const paketNo = yazi(r.packageNumber);
    if (!paketNo) throw new PazaryeriApiHatasi('Hepsiburada paketleme yanıtında paket numarası yok.');
    sonuc.push({ paketNo, barkod: yazi(r.barcode) });
    for (const k of grup) kalan.delete(k.id);
  }
  return sonuc;
}

/** Ortak barkod yalnız Aras Kargo ve HepsiJet'te var (HB belgesi). Diğer firmalarda etiketi kargo firması verir. */
export const hbOrtakEtiketVar = (kargo?: string) => /aras|hepsi ?jet/i.test(kargo ?? '');

/**
 * Bir kolinin etiketi. `sira` yalnız yanıttaki yeridir, koli numarası DEĞİLDİR: HB dizinin koli sırasında geleceğini garanti etmiyor
 * (HB teknik destek, 14.12.2026). PDF etiket tek parça resim olduğundan üzerindeki koli ibaresi (x/y) buradan okunamaz.
 * `hata` doluysa o etiket gelmemiştir (diğerleri yine kullanılabilir).
 */
export type HbEtiket = { paketNo: string; sira: number; bicim: 'pdf' | 'zpl'; veri?: Buffer; hata?: string };

/** Birden çok etiket verilirken kullanıcıya gösterilir: koli numarası tahmin edilmez, etiketten okunur. */
export const HB_KOLI_NOTU = 'Dosya adındaki sıra koli numarası değildir. Hangi etiketin hangi koliye ait olduğuna etiketin üzerindeki koli yazısından (örneğin 3/1, 3/2, 3/3) bakın.';

/**
 * Paketin bütün kolilerinin ortak kargo barkodu (QA02-008). HB her koli için PDF'i Base64, ZPL'yi düz metin olarak da döndürür.
 * eskiden yalnız ilki alındığı için 2. ve sonraki kolilerin etiketi kayboluyordu.
 * Hiç etiket gelmediyse hata; bazıları boş/bozuksa `hata` ile işaretlenir (eksik koli sessizce düşmez).
 */
export async function hbOrtakEtiketler(paketNo: string, bicim: 'pdf' | 'zpl' = 'pdf'): Promise<HbEtiket[]> {
  const { govde } = await hepsiburadaCagir('oms', `/packages/merchantid/{M}/packagenumber/${kod(paketNo)}/labels?format=${bicim}`, 'Hepsiburada kargo etiketi', sinyal(30_000));
  const veri = nesne(govde).data;
  const dizi: unknown[] = Array.isArray(veri) ? veri : typeof veri === 'string' ? [veri] : [];
  const etiketler = dizi.map((x, i): HbEtiket => {
    const temel = { paketNo, sira: i + 1, bicim };
    const ham = yazi(x) ?? yazi(nesne(x).label) ?? yazi(nesne(x).data);
    if (!ham) return { ...temel, hata: `${i + 1}. sıradaki etiket boş geldi` };
    const buf = Buffer.from(ham, bicim === 'zpl' && ham.startsWith('^XA') ? 'utf8' : 'base64');
    const gecerli = bicim === 'pdf' ? buf.subarray(0, 4).toString('latin1') === '%PDF' : /\^XA[\s\S]*\^XZ/.test(buf.toString('utf8'));
    return gecerli ? { ...temel, veri: buf } : { ...temel, hata: `${i + 1}. sıradaki etiket ${bicim.toUpperCase()} olarak gelmedi` };
  });
  if (!etiketler.some((e) => e.veri)) {
    throw new PazaryeriApiHatasi(etiketler[0]?.hata ? `Hepsiburada etiketi okunamadı: ${etiketler[0].hata}.` : 'Hepsiburada etiket döndürmedi. Kargo firması ortak barkod vermiyor olabilir; etiketi Hepsiburada panelinden alın.');
  }
  return etiketler;
}

/** Siparişin bütün paketlerinin bütün koli etiketleri. Bir paketin etiketi alınamazsa diğerleri yine döner. */
export async function hbSiparisEtiketleri(paketler: string[]): Promise<HbEtiket[]> {
  const sonuc: HbEtiket[] = [];
  for (const p of paketler) {
    try { sonuc.push(...await hbOrtakEtiketler(p)); } catch (e) {
      sonuc.push({ paketNo: p, sira: 1, bicim: 'pdf', hata: e instanceof PazaryeriApiHatasi ? e.message : 'Etiket alınamadı.' });
    }
  }
  if (!sonuc.some((e) => e.veri)) throw new PazaryeriApiHatasi(sonuc[0]?.hata ?? 'Etiket alınamadı.');
  return sonuc;
}

/**
 * Faturanın bağlantısını pakete ekler. Bağlantı herkese açık olmalı ve "application/pdf" ya da "text/html" döndürmeli.
 * Yeni bağlantı aynı paketin önceki bağlantısını değiştirir. 409 ile bildirilen mevcut belge
 * yeni bağlantının kabul edildiğini kanıtlamaz (QA02-008 / 13.6).
 */
export async function hbFaturaLinki(paketNo: string, link: string): Promise<'gonderildi' | 'zaten-var'> {
  const url = new URL(link);
  if (url.protocol !== 'https:' || url.username || url.password) throw new PazaryeriApiHatasi('Fatura bağlantısı https:// ile başlamalı ve kullanıcı bilgisi içermemeli.');
  try {
    await hepsiburadaCagir('oms', `/packages/merchantid/{M}/packagenumber/${kod(paketNo)}/invoice`, 'Hepsiburada fatura bağlantısı', sinyal(30_000),
      { yontem: 'PUT', json: { invoiceLink: url.toString() } });
    return 'gonderildi';
  } catch (e) {
    if (e instanceof PazaryeriApiHatasi && e.status === 409 && /fatura|invoice/i.test(e.message.replace('Hepsiburada fatura bağlantısı HTTP 409 döndürdü.', ''))
      && /zaten|daha önce|already|exist|mevcut/i.test(e.message)) return 'zaten-var';
    throw e;
  }
}

/** Paketi bozar (kalemler yeniden "Open/Unpacked" olur). */
export async function hbPaketBoz(paketNo: string) {
  await hepsiburadaCagir('oms', `/packages/merchantid/{M}/packagenumber/${kod(paketNo)}/unpack`, 'Hepsiburada paket bozma', sinyal(), { yontem: 'POST' });
}

/** İptal nedenleri (HB "Sipariş entegrasyonu önemli bilgiler"). İptal cezası uygulanabilir; günlük sınır 100. */
export const HB_IPTAL_NEDENLERI: Record<number, string> = {
  12: 'Stok yok', 80: 'Üründe fiyat hatası', 81: 'Yanlış barkod eşleşmesi', 82: 'Kargo çıkışı yapılamadı', 83: 'Ürün tedarik edilemedi',
};

/** Paketlenmemiş kalemi iptal eder. */
export async function hbKalemIptal(kalemId: string, nedenId: number) {
  if (!HB_IPTAL_NEDENLERI[nedenId]) throw new PazaryeriApiHatasi('Geçersiz iptal nedeni.');
  await hepsiburadaCagir('oms', `/lineitems/merchantid/{M}/id/${kod(kalemId)}/cancelbymerchant`, 'Hepsiburada kalem iptali', sinyal(), { json: { reasonId: nedenId } });
}

/** Fiyat kilidini (MinLock/MaxLock) kaldırır: satıcı fiyattan eminse ilan girilen fiyatla satışa açılır. */
export async function hbKilitKaldir(hbSkular: string[]) {
  if (!hbSkular.length) return;
  await hepsiburadaCagir('listing', '/listings/merchantid/{M}/bulk-unlock', 'Hepsiburada kilit kaldırma', sinyal(), { json: { hbSkuList: hbSkular.slice(0, 100) } });
}

export type HbEtiketBilgisi = {
  siparisNo: string; paketNo: string; kargoFirma?: string; kargoTakip?: string; durum?: string;
  alici: { ad?: string; adres?: string; mahalle?: string; ilce?: string; il?: string; postaKodu?: string };
  kalemler: { ad: string; adet: number; barkod?: string; stokKodu?: string }[];
  /**
   * Siparişin iptal edilmemiş kalemlerinin HB'deki gerçek paketleri (kargo etiketi için, 07.12.2026). Paketlenmemiş kalemler
   * `paketNo` boş grupta toplanır. İstenen paket bu listede yoksa paket bozulmuş/değişmiştir: etiket basılmaz.
   */
  paketler: { paketNo?: string; kargoFirma?: string; kargoTakip?: string; durum?: string; kalemler: { ad: string; adet: number }[] }[];
};

/**
 * Yazdırılabilir kargo fişi için siparişin anlık teslimat adresi ve kalemleri (sipariş detayı uç noktası).
 * Teslimat adresi sitede saklanmaz; fiş her açıldığında Hepsiburada'dan okunur. Kargo barkodu kayıtlı siparişten gelir
 * (HB "barcode"/"trackingInfoCode" = kargo barkodu), detayda farklıysa detaydaki kullanılır.
 */
export async function hbEtiketBilgisi(siparisNo: string, paketNo?: string, kayitliTakip?: string): Promise<HbEtiketBilgisi> {
  if (!/^\d{1,20}$/.test(siparisNo)) throw new PazaryeriApiHatasi('Sipariş numarası geçersiz.');
  const { govde } = await hepsiburadaCagir('oms', `/orders/merchantid/{M}/ordernumber/${kod(siparisNo)}`, 'Hepsiburada sipariş detayı', sinyal());
  const g = nesne(govde);
  const adres = nesne(g.deliveryAddress ?? g.shippingAddress);
  const tum = Array.isArray(g.items) ? g.items.map(nesne) : [];
  const paketli = paketNo ? tum.filter((k) => yazi(k.packageNumber) === paketNo) : tum;
  const kalemler = (paketli.length ? paketli : tum).filter((k) => !/^Cancel/i.test(yazi(k.status) ?? ''));
  const ilk = kalemler[0] ?? paketli[0] ?? tum[0] ?? {};
  return {
    siparisNo, paketNo: paketNo ?? yazi(ilk.packageNumber) ?? '',
    kargoFirma: yazi(ilk.cargoCompany) ?? yazi(nesne(ilk.cargoCompanyModel).name),
    kargoTakip: kayitliTakip ?? yazi(ilk.barcode) ?? yazi(ilk.trackingInfoCode),
    durum: yazi(ilk.status),
    alici: {
      ad: yazi(adres.name), adres: yazi(adres.address), ilce: yazi(adres.district) ?? yazi(adres.town),
      il: yazi(adres.city), postaKodu: yazi(adres.postalCode),
    },
    kalemler: kalemler.map((k) => ({ ad: yazi(k.name) ?? 'Ürün', adet: Number(k.quantity) || 1, stokKodu: yazi(k.merchantSku), barkod: yazi(k.sku) })),
    paketler: [...tum.filter((k) => !/^Cancel/i.test(yazi(k.status) ?? '')).reduce((m, k) => {
      const no = yazi(k.packageNumber) ?? '';
      const p = m.get(no) ?? { ...(no ? { paketNo: no } : {}), kargoFirma: yazi(k.cargoCompany) ?? yazi(nesne(k.cargoCompanyModel).name),
        kargoTakip: yazi(k.barcode) ?? yazi(k.trackingInfoCode), durum: yazi(k.status), kalemler: [] as { ad: string; adet: number }[] };
      p.kalemler.push({ ad: yazi(k.name) ?? 'Ürün', adet: Number(k.quantity) || 1 });
      return m.set(no, p);
    }, new Map<string, HbEtiketBilgisi['paketler'][number]>()).values()],
  };
}
