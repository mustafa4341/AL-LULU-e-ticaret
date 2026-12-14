/**
 * Buybox ve lider fiyat geçmişi (14.12.2026): her ürün × kanal için günde bir kayıt, en fazla 120 gün.
 * Kaynak yalnız buyboxTazele/otomasyonun okuduğu kanal yanıtıdır; okunmayan gün için değer uydurulmaz, boş kalır.
 * Herkese açık /medya/ adresinden okunamayan "_" ön ekli dosyada tutulur (oturum iptal listesi gibi); kanal ayarını büyütmez, göç gerekmez.
 */
import { supabaseIstemci } from './depo';
import { finansGunu } from './finans';
import type { Kanal, KanalAyari } from './pazaryeri';

export type BuyboxGunu = { g: string; sira?: number; lider?: number; biz?: number };
export type BuyboxGecmisi = Record<string, BuyboxGunu[]>;
type Goruntu = NonNullable<KanalAyari['urunler'][string]['buybox']>;

const YOL = '_buybox/gecmis.json';
export const GECMIS_GUN = 120;
export const gecmisAnahtari = (kanal: Kanal, urunId: string) => `${kanal}:${urunId}`;

/** Aynı günün kaydı yenisiyle değişir; sıralı ve sınırlı kalır (saf) */
export function gecmiseEkle(gecmis: BuyboxGecmisi, kanal: Kanal, kayitlar: Iterable<readonly [string, { goruntu: Goruntu; biz?: number }]>, gun: string): BuyboxGecmisi {
  const sonuc: BuyboxGecmisi = { ...gecmis };
  for (const [urunId, { goruntu, biz }] of kayitlar) {
    const anahtar = gecmisAnahtari(kanal, urunId);
    const bizim = goruntu.bizimFiyat ?? biz;
    const yeni: BuyboxGunu = {
      g: gun, ...(goruntu.sira !== undefined ? { sira: goruntu.sira } : {}),
      ...(goruntu.fiyatlar[0] ? { lider: goruntu.fiyatlar[0] } : {}), ...(bizim ? { biz: bizim } : {}),
    };
    sonuc[anahtar] = [...(sonuc[anahtar] ?? []).filter((x) => x.g !== gun), yeni].sort((a, b) => a.g.localeCompare(b.g)).slice(-GECMIS_GUN);
  }
  return sonuc;
}

/** Okunamazsa undefined (boş geçmiş gibi gösterilmez); dosya hiç yoksa {} */
export async function buyboxGecmisiOku(): Promise<BuyboxGecmisi | undefined> {
  const sb = supabaseIstemci();
  if (!sb) return {};
  const { data, error } = await sb.from('medya_dosyalari').select('veri_base64').eq('yol', YOL).eq('aktif', true).maybeSingle();
  if (error) return undefined;
  if (!data?.veri_base64) return {};
  try {
    const v = JSON.parse(Buffer.from(data.veri_base64, 'base64').toString('utf8')) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? v as BuyboxGecmisi : undefined;
  } catch { return undefined; }
}

/** Okuma başarısızsa yazılmaz: eski geçmişin üstüne boş kayıt yazılmasın */
export async function buyboxGecmisineYaz(kanal: Kanal, kayitlar: ReadonlyMap<string, { goruntu: Goruntu; biz?: number }>, gun = finansGunu()): Promise<boolean> {
  const sb = supabaseIstemci();
  if (!sb || !kayitlar.size) return false;
  const eski = await buyboxGecmisiOku();
  if (!eski) return false;
  const metin = JSON.stringify(gecmiseEkle(eski, kanal, kayitlar, gun));
  const { error } = await sb.from('medya_dosyalari').upsert({
    yol: YOL, icerik_turu: 'application/json', boyut: Buffer.byteLength(metin), veri_base64: Buffer.from(metin).toString('base64'), aktif: true,
  });
  return !error;
}
