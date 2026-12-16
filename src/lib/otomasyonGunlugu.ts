/**
 * Kalıcı otomasyon çalışma günlüğü yazıcı/okuyucusu (15.12.2026 bölüm 7.8; şema: Paket E · PE-02).
 * Tablo: supabase/migrations/20261216100000_otomasyon_calisma_gunlugu.sql — CANLI veritabanına kullanıcı onayı olmadan UYGULANMAZ.
 * Kural: yazma hiçbir zaman otomasyonu durdurmaz (tablo yoksa, bağlantı yoksa ya da hata olursa sessizce atlanır).
 * Kişisel veri yazılmaz: kanıt alanı gunlukKanitiTemizle'den, hata özeti aynı maskeden geçer.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { supabaseIstemci } from './depo';
import { gunlukKanitiTemizle, type OtomasyonGunlukKaydi, type OtomasyonSonucu, type OtomasyonTetikleyici } from './otomasyonGunlukSema';

const TABLO = 'otomasyon_calisma_gunlugu';
const tabloYok = (h?: { code?: string } | null) => h?.code === 'PGRST205' || h?.code === '42P01' || h?.code === 'PGRST202';
/** Supabase tip dosyasında henüz bu tablo yok (göç onay bekliyor); tipsiz istemciyle erişilir */
const istemci = () => supabaseIstemci() as unknown as SupabaseClient | null;

export type GunlukGirdisi = {
  otomasyonId: string; tetikleyici: OtomasyonTetikleyici; baslangic: string; bitis?: string;
  etkilenen: number; basarili: number; hatali: number; yenidenDeneme?: number; sonuc: OtomasyonSonucu;
  hataOzeti?: string; kanit?: Record<string, unknown>;
};

/** Özet satırlarından sabit kuralla sonuç: hata yoksa başarılı, hepsi hataysa geçici hata, karışıksa kısmi başarı */
export function calismaSonucu(satirlar: string[], hataMi: (x: string) => boolean): Pick<GunlukGirdisi, 'etkilenen' | 'basarili' | 'hatali' | 'sonuc' | 'hataOzeti'> {
  const hatali = satirlar.filter(hataMi);
  const sonuc: OtomasyonSonucu = !satirlar.length ? 'atlandi' : !hatali.length ? 'basarili' : hatali.length === satirlar.length ? 'gecici-hata' : 'kismi-basari';
  return { etkilenen: satirlar.length, basarili: satirlar.length - hatali.length, hatali: hatali.length, sonuc, hataOzeti: hatali[0] };
}

export async function otomasyonGunluguYaz(g: GunlukGirdisi): Promise<boolean> {
  try {
    const sb = istemci();
    if (!sb) return false;
    const temizOzet = g.hataOzeti ? String(gunlukKanitiTemizle({ ozet: g.hataOzeti }).ozet ?? '').slice(0, 300) : null;
    const { error } = await sb.from(TABLO).insert({
      otomasyon_id: g.otomasyonId.slice(0, 60), tetikleyici: g.tetikleyici, baslangic: g.baslangic, bitis: g.bitis ?? new Date().toISOString(),
      etkilenen_kayitlar: Math.max(0, g.etkilenen), basarili_sayi: Math.max(0, g.basarili), hatali_sayi: Math.max(0, g.hatali),
      yeniden_deneme_sayisi: Math.max(0, g.yenidenDeneme ?? 0), sonuc: g.sonuc, hata_ozeti: temizOzet,
      kaynak_kaniti: gunlukKanitiTemizle(g.kanit ?? {}),
    });
    if (error && !tabloYok(error)) console.warn('[otomasyon-gunlugu] yazılamadı', error.code);
    return !error;
  } catch { return false; }
}

export type GunlukOkuma = { kayitlar: OtomasyonGunlukKaydi[]; tabloVar: boolean };
export async function otomasyonGunluguOku(s: { otomasyonId?: string; sonuc?: OtomasyonSonucu; limit?: number } = {}): Promise<GunlukOkuma> {
  try {
    const sb = istemci();
    if (!sb) return { kayitlar: [], tabloVar: false };
    let sorgu = sb.from(TABLO).select('islem_id, otomasyon_id, tetikleyici, baslangic, bitis, etkilenen_kayitlar, basarili_sayi, hatali_sayi, yeniden_deneme_sayisi, sonuc, hata_ozeti, kaynak_kaniti')
      .order('baslangic', { ascending: false }).limit(Math.min(500, s.limit ?? 100));
    if (s.otomasyonId) sorgu = sorgu.eq('otomasyon_id', s.otomasyonId);
    if (s.sonuc) sorgu = sorgu.eq('sonuc', s.sonuc);
    const { data, error } = await sorgu;
    if (error) return { kayitlar: [], tabloVar: !tabloYok(error) };
    return { tabloVar: true, kayitlar: (data ?? []).map((r: Record<string, unknown>) => ({
      islemId: String(r.islem_id), otomasyonId: String(r.otomasyon_id), tetikleyici: r.tetikleyici as OtomasyonTetikleyici,
      baslangic: String(r.baslangic), bitis: r.bitis ? String(r.bitis) : undefined, etkilenenKayitlar: Number(r.etkilenen_kayitlar) || 0,
      basariliSayi: Number(r.basarili_sayi) || 0, hataliSayi: Number(r.hatali_sayi) || 0, yenidenDenemeSayisi: Number(r.yeniden_deneme_sayisi) || 0,
      sonuc: r.sonuc as OtomasyonSonucu, hataOzeti: r.hata_ozeti ? String(r.hata_ozeti) : undefined,
      kaynakKaniti: (r.kaynak_kaniti && typeof r.kaynak_kaniti === 'object' ? r.kaynak_kaniti : {}) as OtomasyonGunlukKaydi['kaynakKaniti'],
    })) };
  } catch { return { kayitlar: [], tabloVar: false }; }
}
