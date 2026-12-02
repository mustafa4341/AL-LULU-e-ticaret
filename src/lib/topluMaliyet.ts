/**
 * Excel (.xlsx) / CSV ile toplu alış maliyeti ve maliyet geçmişi içe aktarma (QA-01 A1-103 / P0-01).
 *
 * Kurallar:
 *  • Fiziksel ürün stoğuna KESİNLİKLE dokunulmaz (mevcut stok ikinci kez artırılmaz).
 *  • Her satırda KDV hariç veya KDV dahil birim maliyet girilebilir; ikisi birden girilmişse tutarlılığı denetlenir.
 *  • Geçerlilik başlangıç tarihi (YYYY-AA-GG, GG.AA.YYYY veya Excel tarih hücresi) ve gerekçe zorunludur.
 *  • Uygulamadan önce eksiksiz önizleme üretilir; onaylanınca hem maliyetGecmisi hem (en güncel kayıtsa) ürün kartı maliyeti güncellenir.
 */
import { z } from 'astro/zod';
import { ESKI_MALIYET_BASLANGICI, finansGunu, gecerliGun, paraOku, type Finans } from './finans';
import { kodNormal, normal } from './pazaryeri';
import type { Magaza } from './sema';
import { urunGtin } from './urunKimlik';

export const MALIYET_SABLON_BASLIK = [
  'Ürün kodu',
  'SKU',
  'Barkod',
  'Ürün adı',
  'Eldeki stok (bilgi - değişmez)',
  'Sitedeki güncel maliyet (KDV hariç TL)',
  'KDV (%)',
  'Yeni birim maliyet (KDV hariç TL)',
  'Yeni birim maliyet (KDV dahil TL)',
  'Geçerlilik başlangıç tarihi',
  'Gerekçe / Fatura no',
] as const;

export const TopluMaliyetSatirSema = z.object({
  urunId: z.string().min(1).max(80),
  ad: z.string().max(300),
  eskiMaliyet: z.number().int().nonnegative().optional(),
  yeniMaliyet: z.number().int().positive().max(100_000_000_00),
  kdv: z.number().int().min(0).max(20),
  gecerlilik: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  gerekce: z.string().min(5).max(300),
  kaynakBirim: z.enum(['kdv-haric', 'kdv-dahil']),
  uyari: z.string().max(300).optional(),
});
export type TopluMaliyetSatiri = z.infer<typeof TopluMaliyetSatirSema>;

export type TopluMaliyetOnizleme = {
  satirlar: TopluMaliyetSatiri[];
  hatalar: string[];
  okunan: number;
  atlanan: number;
};

const tlMetin = (kurus?: number) => (kurus === undefined ? '' : Number((kurus / 100).toFixed(2)));

/** Tüm katalog ürünleriyle dolu Excel/CSV şablonu üretir. */
export function maliyetSablonu(
  magaza: Pick<Magaza, 'urunler'>,
  finans: Pick<Finans, 'hbUrunler' | 'maliyetGecmisi'>,
  eksikIlkGunler?: ReadonlyMap<string, string>,
): (string | number)[][] {
  const urunler = [...magaza.urunler].sort((a, b) => `${a.marka} ${a.kisaAd}`.localeCompare(`${b.marka} ${b.kisaAd}`, 'tr'));
  return [
    [...MALIYET_SABLON_BASLIK],
    ...urunler.map((u) => {
      const hb = finans.hbUrunler[u.id];
      const kdv = hb?.kdv ?? 20;
      const gecmis = (finans.maliyetGecmisi[u.id] ?? [])
        .filter((x) => x.an !== ESKI_MALIYET_BASLANGICI)
        .sort((a, b) => a.an.localeCompare(b.an));
      const ilkAn = gecmis[0]?.an ? finansGunu(Date.parse(gecmis[0].an)) : (eksikIlkGunler?.get(u.id) ?? '');
      return [
        u.id,
        u.sku ?? '',
        urunGtin(u) ?? '',
        `${u.marka} ${u.kisaAd}`,
        u.stok,
        tlMetin(hb?.maliyet),
        kdv,
        '',
        '',
        ilkAn,
        '',
      ];
    }),
  ];
}

function tarihCoz(ham: string): string | undefined {
  const s = ham.trim();
  if (!s) return undefined;
  const tr = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(s);
  if (tr) {
    const iso = `${tr[3]}-${tr[2]!.padStart(2, '0')}-${tr[1]!.padStart(2, '0')}`;
    return gecerliGun(iso) ? iso : undefined;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return gecerliGun(s) ? s : undefined;
  const n = Number(s);
  if (/^\d+(?:\.\d+)?$/.test(s) && n > 20000 && n < 90000) {
    const iso = new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 86_400_000).toISOString().slice(0, 10);
    return gecerliGun(iso) ? iso : undefined;
  }
  return undefined;
}

function kurusGuvenliOku(ham: string): number | undefined {
  const temiz = ham.replace(/[\s₺]|TL|TRY/gi, '').trim();
  if (!temiz) return undefined;
  try {
    const k = paraOku(temiz);
    return Number.isSafeInteger(k) && k > 0 ? k : NaN;
  } catch {
    return NaN;
  }
}

/** Yüklenen Excel/CSV tablosunu doğrular ve kaydetmeden önizleme üretir. */
export function topluMaliyetOnizle(
  tablo: string[][],
  magaza: Pick<Magaza, 'urunler'>,
  finans: Pick<Finans, 'hbUrunler' | 'maliyetGecmisi'>,
  varsayilanTarih?: string,
  varsayilanGerekce?: string,
): TopluMaliyetOnizleme {
  const [baslik, ...veriSatirlari] = tablo;
  if (!baslik || !veriSatirlari.length) throw new Error('Dosyada başlık ve en az bir ürün satırı bulunmalıdır.');
  if (veriSatirlari.length > 2000) throw new Error('Bir seferde en fazla 2.000 satır yüklenebilir.');

  const kodlar = baslik.map((b) => normal(b));
  const sutun = (...adlar: string[]) =>
    kodlar.findIndex((k) => adlar.some((a) => k === normal(a) || (normal(a).length >= 5 && k.startsWith(normal(a)))));

  const s = {
    id: sutun('Ürün kodu', 'urunkodu', 'id'),
    sku: sutun('SKU', 'stokkodu', 'modelkodu'),
    barkod: sutun('Barkod', 'barcode', 'ean', 'gtin'),
    kdv: sutun('KDV (%)', 'kdv', 'kdvorani'),
    haric: sutun('Yeni birim maliyet (KDV hariç TL)', 'birimmaliyetkdvharic', 'maliyetkdvharic', 'kdvharicmaliyet', 'kdvharic'),
    dahil: sutun('Yeni birim maliyet (KDV dahil TL)', 'birimmaliyetkdvdahil', 'maliyetkdvdahil', 'kdvdahilmaliyet', 'kdvdahil'),
    mevcutHaric: sutun('Sitedeki güncel maliyet', 'guncelmaliyet', 'alismaliyeti', 'maliyet'),
    tarih: sutun('Geçerlilik başlangıç tarihi', 'gecerliliktarihi', 'gecerlilik', 'faturatarihi', 'tarih'),
    gerekce: sutun('Gerekçe / Fatura no', 'gerekce', 'faturano', 'belgeno', 'aciklama', 'not'),
  };

  if (s.id < 0 && s.sku < 0 && s.barkod < 0) {
    throw new Error('Ürünü eşleştirmek için “Ürün kodu”, “SKU” veya “Barkod” sütunu bulunamadı.');
  }
  if (s.haric < 0 && s.dahil < 0 && s.mevcutHaric < 0) {
    throw new Error('Maliyet sütunu bulunamadı (“Yeni birim maliyet (KDV hariç TL)” veya “Yeni birim maliyet (KDV dahil TL)”).');
  }

  const bugun = finansGunu();
  const idHarita = new Map(magaza.urunler.map((u) => [u.id, u]));
  const skuHarita = new Map(magaza.urunler.filter((u) => u.sku).map((u) => [kodNormal(u.sku), u]));
  const gtinHarita = new Map(magaza.urunler.flatMap((u) => {
    const g = urunGtin(u);
    return g ? [[kodNormal(g), u] as const] : [];
  }));

  const sonuc: TopluMaliyetOnizleme = { satirlar: [], hatalar: [], okunan: 0, atlanan: 0 };
  const gorulen = new Set<string>();

  veriSatirlari.forEach((r, idx) => {
    const satirNo = idx + 2;
    const al = (j: number) => (j >= 0 ? String(r[j] ?? '').trim() : '');
    if (!r.some((x) => String(x ?? '').trim())) return;
    sonuc.okunan++;

    const u = idHarita.get(al(s.id)) ?? skuHarita.get(kodNormal(al(s.sku))) ?? gtinHarita.get(kodNormal(al(s.barkod)));
    if (!u) {
      sonuc.hatalar.push(`${satirNo}. satır: ürün katalogda bulunamadı (${al(s.id) || al(s.sku) || al(s.barkod) || 'kod boş'}).`);
      return;
    }

    const haricHam = al(s.haric);
    const dahilHam = al(s.dahil);
    // Şablonda yeni maliyet sütunları boş bırakılmışsa bu satırda değişiklik istenmemiştir; sessizce atla
    const yalnizTekSutun = s.haric < 0 && s.dahil < 0 && s.mevcutHaric >= 0 ? al(s.mevcutHaric) : '';
    if (!haricHam && !dahilHam && !yalnizTekSutun) {
      sonuc.atlanan++;
      return;
    }

    const anahtar = `${u.id}|${al(s.tarih) || varsayilanTarih || ''}`;
    if (gorulen.has(anahtar)) {
      sonuc.hatalar.push(`${satirNo}. satır (${u.kisaAd}): aynı ürün ve geçerlilik tarihi dosyada birden fazla kez yer alıyor.`);
      return;
    }
    gorulen.add(anahtar);

    const kayitliHb = finans.hbUrunler[u.id];
    const kdvHam = al(s.kdv);
    const kdv = kdvHam ? Number(kdvHam.replace('%', '').trim()) : (kayitliHb?.kdv ?? 20);
    if (![0, 1, 10, 20].includes(kdv)) {
      sonuc.hatalar.push(`${satirNo}. satır (${u.kisaAd}): KDV oranı %0, %1, %10 veya %20 olmalıdır.`);
      return;
    }

    const haricKurus = kurusGuvenliOku(haricHam || yalnizTekSutun);
    const dahilKurus = kurusGuvenliOku(dahilHam);
    if (Number.isNaN(haricKurus) || Number.isNaN(dahilKurus)) {
      sonuc.hatalar.push(`${satirNo}. satır (${u.kisaAd}): maliyet tutarı geçersiz.`);
      return;
    }

    let yeniMaliyet: number | undefined;
    let kaynakBirim: 'kdv-haric' | 'kdv-dahil' = 'kdv-haric';
    if (haricKurus !== undefined && dahilKurus !== undefined) {
      const dahildenHaric = Math.round((dahilKurus * 100) / (100 + kdv));
      if (Math.abs(haricKurus - dahildenHaric) > 2) {
        sonuc.hatalar.push(`${satirNo}. satır (${u.kisaAd}): KDV hariç (${(haricKurus / 100).toFixed(2)} TL) ile KDV dahil (${(dahilKurus / 100).toFixed(2)} TL, %${kdv} KDV) tutarları birbiriyle uyuşmuyor. Yalnız birini doldurun.`);
        return;
      }
      yeniMaliyet = haricKurus;
    } else if (haricKurus !== undefined) {
      yeniMaliyet = haricKurus;
      kaynakBirim = 'kdv-haric';
    } else if (dahilKurus !== undefined) {
      yeniMaliyet = Math.round((dahilKurus * 100) / (100 + kdv));
      kaynakBirim = 'kdv-dahil';
    }

    if (!yeniMaliyet || yeniMaliyet <= 0) {
      sonuc.hatalar.push(`${satirNo}. satır (${u.kisaAd}): pozitif bir maliyet tutarı girin.`);
      return;
    }

    const gecerlilik = tarihCoz(al(s.tarih)) ?? (varsayilanTarih && gecerliGun(varsayilanTarih) ? varsayilanTarih : undefined);
    if (!gecerlilik) {
      sonuc.hatalar.push(`${satirNo}. satır (${u.kisaAd}): geçerlilik başlangıç tarihi geçersiz veya boş (ör. 2026-11-24).`);
      return;
    }
    if (gecerlilik > bugun) {
      sonuc.hatalar.push(`${satirNo}. satır (${u.kisaAd}): geçerlilik tarihi (${gecerlilik}) ileri bir gün olamaz.`);
      return;
    }

    const gerekce = (al(s.gerekce) || varsayilanGerekce || '').trim();
    if (gerekce.length < 5) {
      sonuc.hatalar.push(`${satirNo}. satır (${u.kisaAd}): en az 5 karakter gerekçe veya fatura numarası yazın.`);
      return;
    }

    const eskiMaliyet = kayitliHb?.maliyet;
    let uyari: string | undefined;
    if (yeniMaliyet > u.fiyat * 100) {
      uyari = `Birim maliyet (${(yeniMaliyet / 100).toFixed(2)} TL) sitedeki satış fiyatından (${u.fiyat} TL) yüksek; KDV/koli birimini kontrol edin.`;
    } else if (eskiMaliyet !== undefined && Math.abs(yeniMaliyet - eskiMaliyet) > eskiMaliyet * 0.5) {
      uyari = `Sitedeki güncel maliyetten (${(eskiMaliyet / 100).toFixed(2)} TL) %50’den fazla fark var.`;
    }

    sonuc.satirlar.push({
      urunId: u.id,
      ad: `${u.marka} ${u.kisaAd}`,
      eskiMaliyet,
      yeniMaliyet,
      kdv,
      gecerlilik,
      gerekce: gerekce.slice(0, 300),
      kaynakBirim,
      ...(uyari ? { uyari } : {}),
    });
  });

  return sonuc;
}
