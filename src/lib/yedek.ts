/**
 * Aylık veri yedeği (panel: Genel Bakış > "Veri yedeği indir").
 * Tek ZIP: siparişler (JSON + Excel'de açılan CSV), mağaza (ürünler, setler, ayarlar),
 * onaylanan sözleşmeler, finans kayıtları, stok hareketleri, e-posta kayıtları, yüklenen fatura ve fiş dosyaları (sığdığı kadar).
 * Ürün fotoğrafları dahil değildir. Bu dosya okunabilir bir ARŞİVDİR; sistemi bütünüyle geri kuran araç scripts/tam-yedek.mjs'dir (QA02-007).
 * Son yedek tarihi Supabase medya_dosyalari'nda "_yedek/son.json" olarak tutulur.
 */
import { createHash } from 'node:crypto';
import { magazaOku, siparisleriOku, sozlesmeOku, supabaseIstemci, type SozlesmeKaydi } from './depo';
import { ARSIV_SINIRI, ekDosyasiOku, ekUzantisi, finansOku } from './finansDepo';
import { csvOlustur, zipOlustur } from './finansArsiv';
import { SIPARIS_DURUM_ADLARI } from './sema';
import { tumYorumlar } from './yorum';
import { envanterAyarlariOku, pazaryeriSiparisleriOku } from './pazaryeriDepo';

const SON_YEDEK = '_yedek/son.json';
export const YEDEK_ARALIGI_GUN = 30;

export async function sonYedekTarihi(): Promise<string | undefined> {
  const sb = supabaseIstemci();
  if (!sb) return undefined;
  const { data } = await sb.from('medya_dosyalari').select('veri_base64').eq('yol', SON_YEDEK).eq('aktif', true).maybeSingle();
  if (!data?.veri_base64) return undefined;
  try { return (JSON.parse(Buffer.from(data.veri_base64, 'base64').toString('utf8')) as { tarih?: string }).tarih; } catch { return undefined; }
}

export type TamYedekDurumu = { tarih: string; tam: boolean; boyut: number; dosya: number; eksik: number; geriYuklemeTarihi?: string };
/** Bilgisayarda alınan tam sistem yedeğinin son durumu (scripts/tam-yedek.mjs --bildir yazar). Kayıt yoksa undefined. */
export async function tamYedekDurumu(): Promise<TamYedekDurumu | undefined> {
  const sb = supabaseIstemci();
  if (!sb) return undefined;
  const { data, error } = await sb.from('medya_dosyalari').select('veri_base64').eq('yol', '_yedek/tam.json').eq('aktif', true).maybeSingle();
  if (error) throw new Error('Tam yedek durumu okunamadı.');
  if (!data?.veri_base64) return undefined;
  try {
    const d = JSON.parse(Buffer.from(data.veri_base64, 'base64').toString('utf8')) as TamYedekDurumu;
    return typeof d.tarih === 'string' && Number.isFinite(Date.parse(d.tarih)) ? d : undefined;
  } catch { return undefined; }
}

async function sonYedekKaydet(tarih: string) {
  const sb = supabaseIstemci();
  if (!sb) return;
  const buf = Buffer.from(JSON.stringify({ tarih }), 'utf8');
  const { error } = await sb.from('medya_dosyalari').upsert({
    yol: SON_YEDEK, icerik_turu: 'application/json', boyut: buf.length, veri_base64: buf.toString('base64'), aktif: true,
  });
  if (error) console.error('[yedek] Son yedek tarihi kaydedilemedi:', error.message);
}

async function tumSozlesmeler(nolar: string[]): Promise<SozlesmeKaydi[]> {
  const sb = supabaseIstemci();
  if (!sb) return (await Promise.all(nolar.map(sozlesmeOku))).filter((x): x is SozlesmeKaydi => !!x);
  const sonuc: SozlesmeKaydi[] = [];
  for (let bas = 0; ; bas += 500) {
    const { data, error } = await sb.from('sozlesmeler')
      .select('no, surum, onay_tarihi, ip, tarayici, on_bilgilendirme, mesafeli_satis')
      .order('no').range(bas, bas + 499);
    if (error) throw new Error('Sözleşmeler okunamadı: ' + error.message);
    for (const d of data ?? []) sonuc.push({
      no: d.no, surum: d.surum, onayTarihi: d.onay_tarihi, ip: d.ip, tarayici: d.tarayici ?? undefined,
      onBilgilendirme: d.on_bilgilendirme, mesafeliSatis: d.mesafeli_satis,
    });
    if (!data || data.length < 500) break;
  }
  return sonuc;
}

/** Denetim tabloları sayfa sayfa okunur; okunamazsa yedek "tam" sayılmaz */
async function denetimTablosu(tablo: 'stok_hareketleri' | 'eposta_kayitlari', sirala: string): Promise<{ satirlar: unknown[]; hata?: string }> {
  const sb = supabaseIstemci();
  if (!sb) return { satirlar: [], hata: 'yerel dosya modunda tutulmaz' };
  const satirlar: unknown[] = [];
  for (let bas = 0; ; bas += 1000) {
    const { data, error } = await sb.from(tablo).select('*').order(sirala).range(bas, bas + 999);
    if (error) return { satirlar, hata: error.message };
    satirlar.push(...(data ?? []));
    if (!data || data.length < 1000) return { satirlar };
  }
}

const json = (v: unknown) => Buffer.from(JSON.stringify(v, null, 2), 'utf8');
const saat = new Intl.DateTimeFormat('tr-TR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Istanbul' });

/** Yedek ZIP'ini hazırlar ve son yedek tarihini kaydeder */
export async function yedekOlustur(): Promise<{ ad: string; veri: Buffer }> {
  const [magaza, siparisler, finans, yorumlar, pazaryeri, envanter] = await Promise.all([
    magazaOku(true), siparisleriOku(true), finansOku(), tumYorumlar(), pazaryeriSiparisleriOku(), envanterAyarlariOku(),
  ]);
  const [sozlesmeler, stokHareketleri, epostalar] = await Promise.all([
    tumSozlesmeler(siparisler.map((s) => s.no)), denetimTablosu('stok_hareketleri', 'id'), denetimTablosu('eposta_kayitlari', 'anahtar'),
  ]);
  const simdi = new Date();
  const gun = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul' }).format(simdi);

  const tablo = [
    ['Sipariş no', 'Tarih', 'Durum', 'Ad', 'Soyad', 'Telefon', 'E-posta', 'İl', 'İlçe', 'Adres', 'Ürünler', 'Toplam (TL)', 'Kargo takip', 'Ödeme'],
    ...siparisler.map((s) => [
      s.no, saat.format(new Date(s.tarih)), SIPARIS_DURUM_ADLARI[s.durum] ?? s.durum, s.musteri.ad, s.musteri.soyad, s.musteri.tel,
      s.musteri.eposta ?? '', s.teslimat.il, s.teslimat.ilce, s.teslimat.adres,
      s.kalemler.map((k) => `${k.adet} x ${k.ad}`).join(' | '), s.toplam, s.kargoTakip ?? '',
      s.paytr ? (s.paytr.test ? 'PayTR (test)' : 'PayTR') : 'Havale/diğer',
    ]),
  ];

  // Yüklenen resmî fatura ve gider fişi dosyaları (eskiden yedekte hiç yoktu — denetim AUD-021).
  // Canlı sunucu tek yanıtta ~4,5 MB gönderebildiği için en yeniden başlayarak sığdığı kadarı eklenir; kalanlar listelenir.
  const ekler: { ad: string; veri: Buffer }[] = [];
  const disarida: string[] = [];
  let ekBoyutu = 0;
  const temiz = (x: string) => x.replace(/[^A-Za-z0-9._-]/g, '_');
  const adaylar = [
    ...finans.faturalar.filter((k) => k.ek).map((k) => ({ tur: 'fatura' as const, id: k.id, ad: 'faturalar/' + temiz(`${k.tarih}_${k.no}_${k.kanal}_${k.siparisNo}${k.iptal ? '_IPTAL' : ''}`) + '.' + ekUzantisi(k.ek!.tur), tarih: k.tarih })),
    ...finans.giderler.filter((g) => g.ek).map((g) => ({ tur: 'gider' as const, id: g.id, ad: 'gider-fisleri/' + temiz(`${g.tarih}_${g.kategori}_${g.id.slice(0, 8)}`) + '.' + ekUzantisi(g.ek!.tur), tarih: g.tarih })),
  ].sort((a, b) => b.tarih.localeCompare(a.tarih));
  const verilerBoyutu = 1024 * 1024; // JSON/CSV kısmı için pay
  for (const a of adaylar) {
    const veri = await ekDosyasiOku(a.tur, a.id).catch(() => undefined);
    if (!veri) { disarida.push(a.ad + ' (dosya okunamadı)'); continue; }
    if (ekBoyutu + veri.length > ARSIV_SINIRI - verilerBoyutu) { disarida.push(a.ad); continue; }
    ekler.push({ ad: a.ad, veri });
    ekBoyutu += veri.length;
  }

  const eksikler = [
    ...disarida.map((x) => ({ tur: 'dosya', ad: x })),
    ...(stokHareketleri.hata ? [{ tur: 'tablo', ad: 'stok_hareketleri: ' + stokHareketleri.hata }] : []),
    ...(epostalar.hata ? [{ tur: 'tablo', ad: 'eposta_kayitlari: ' + epostalar.hata }] : []),
  ];
  const parcalar = {
    'siparisler.json': json(siparisler), 'magaza.json': json(magaza), 'sozlesmeler.json': json(sozlesmeler), 'finans.json': json(finans),
    'yorumlar.json': json(yorumlar), 'pazaryeri.json': json(pazaryeri), 'envanter.json': json(envanter),
    'stok-hareketleri.json': json(stokHareketleri.satirlar), 'eposta-kayitlari.json': json(epostalar.satirlar),
  };
  const manifest = {
    tur: 'allulu-panel-arsivi', surum: 2, tarih: simdi.toISOString(), tam: eksikler.length === 0, eksikler,
    sayilar: {
      siparis: siparisler.length, pazaryeriSiparis: pazaryeri.length, urun: magaza.urunler.length, sozlesme: sozlesmeler.length,
      stokHareketi: stokHareketleri.satirlar.length, eposta: epostalar.satirlar.length, yorum: yorumlar.length, ekDosya: ekler.length,
    },
    dosyalar: [...Object.entries(parcalar).map(([ad, veri]) => ({ ad, boyut: veri.length, sha256: createHash('sha256').update(veri).digest('hex') })),
      ...ekler.map((e) => ({ ad: e.ad, boyut: e.veri.length, sha256: createHash('sha256').update(e.veri).digest('hex') }))],
    not: 'Ürün fotoğrafları bu arşivde yoktur. Sistemi geri kurmak için scripts/tam-yedek.mjs çıktısı kullanılır.',
  };

  const okubeni = [
    `Al Lulu Home veri yedeği — ${saat.format(simdi)}`,
    '',
    'siparisler.csv        Siparişler (Excel ile açılır)',
    'siparisler.json       Siparişlerin tam kaydı (geri yükleme için)',
    'magaza.json           Ürünler, setler, kategoriler ve site ayarları',
    'sozlesmeler.json      Müşterilerin onayladığı sözleşmelerin tam metni (yasal kayıt)',
    'finans.json           Belgeler, giderler ve Trendyol kayıtları',
    'yorumlar.json         Müşteri değerlendirmeleri',
    'pazaryeri.json        Trendyol ve Hepsiburada siparişleri ve stok ayrımları',
    'envanter.json         Kanal başlangıçları, ilan eşleştirmeleri ve senkron kayıtları',
    'stok-hareketleri.json Stok giriş/çıkış defteri',
    'eposta-kayitlari.json Gönderilen e-postaların kaydı',
    'manifest.json         Dosya listesi, özetleri (SHA-256) ve eksikler',
    '',
    'faturalar/            Yüklenen resmî satış faturaları (PDF/fotoğraf)',
    'gider-fisleri/        Giderlere eklenen fiş ve faturalar',
    ...(eksikler.length ? ['', 'DİKKAT: BU ARŞİV EKSİK. Eksikler:', ...eksikler.map((x) => '  - ' + x.ad)] : []),
    ...(disarida.length ? [
      '',
      `Boyut sınırı nedeniyle bu yedeğe sığmayan ${disarida.length} dosya var. Bunları Finans > Raporlar > "Muhasebeci arşivi (ZIP)"`,
      'ile ay ay indirin:',
      ...disarida.map((x) => '  - ' + x),
    ] : []),
    '',
    'Ürün fotoğrafları bu yedekte yoktur. Bu dosyada müşteri kişisel verileri bulunur:',
    'şifreli bir klasörde / güvenli bir yerde saklayın, kimseyle paylaşmayın.',
  ].join('\r\n');

  const veri = zipOlustur([
    { ad: 'OKUBENI.txt', veri: Buffer.from('﻿' + okubeni, 'utf8') },
    { ad: 'siparisler.csv', veri: csvOlustur(tablo) },
    { ad: 'manifest.json', veri: json(manifest) },
    ...Object.entries(parcalar).map(([ad, veri]) => ({ ad, veri })),
    ...ekler,
  ], true);
  await sonYedekKaydet(simdi.toISOString());
  return { ad: `allulu-yedek-${gun}.zip`, veri };
}
