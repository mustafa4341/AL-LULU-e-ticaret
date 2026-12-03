/**
 * Paketleme maliyeti yardımcıları (03.12.2026 maliyet denetimi).
 *
 * Basit kullanım: ürüne tek bir "standart paketleme maliyeti" (KDV dahil) girilir. İsteğe bağlı malzeme dökümü
 * (patpat m², ek koli, koruyucu, sarf) ambalaj birim fiyatlarıyla toplamı hesaplar; kayıtlı olan yine toplamdır.
 * Satış gerçekleşince kâr, satış anındaki paketleme kaydıyla hesaplanır (finans.paketlemeBul).
 */
import type { HbUrunAyar, OnMuhasebeAyar } from './finans';

export type AmbalajFiyatlari = OnMuhasebeAyar['ambalajFiyatlari'];
export type PaketDetay = NonNullable<HbUrunAyar['paketDetay']>;

export const KOLI_ADLARI: Record<PaketDetay['koli'], string> = {
  yok: 'Orijinal kutu yeterli (ek koli yok)', kucuk: 'Küçük koli', orta: 'Orta koli', buyuk: 'Büyük koli', sehpa: 'Sehpa kolisi',
};

const KOLI_FIYATI = (k: PaketDetay['koli'], f: AmbalajFiyatlari) =>
  k === 'kucuk' ? f.kucukKoli : k === 'orta' ? f.ortaKoli : k === 'buyuk' ? f.buyukKoli : k === 'sehpa' ? f.sehpaKoli : 0;

/** Malzeme dökümünden KDV dahil paketleme toplamı (kuruş) */
export function paketlemeMalzemeToplami(d: PaketDetay, f: AmbalajFiyatlari): number {
  return Math.round(d.patpatM2 * f.patpatM2) + KOLI_FIYATI(d.koli, f) + d.koruyucu + d.sarf;
}

/**
 * Başlangıç paketleme bütçeleri (KDV dahil kuruş), mağaza sahibinin 03.12.2026 listesi. Ürün ADIYLA değil SKU ile eşleşir;
 * katalogda olmayan ürün oluşturulmaz ve hiçbir değer kendiliğinden yazılmaz: ürün sayfasında "önerilen" olarak görünür,
 * sahibi "Uygula + Kaydet" ile onaylar. Eratec kavanozun tekli/4'lü ayrımı listede yoktu: ikisine de aynı öneri gösterilir.
 */
export const PAKETLEME_BASLANGIC_SKU: Record<string, number> = {
  '602-410-06-000': 4000, // Vitaquick Premium 6,0 L (aparatsız)
  '602-410-06-000/0': 4500, // Vitaquick Premium 6 L + buhar aparatı
  '4009209373645': 6000, // Copenhagen 8 parça
  'FISSLER-TORONTO': 6500, // Toronto 9 parça
  '4009209288628': 6000, // Family Line 9 parça
  'FSSLRBUHPSRMAP22CM': 4500, // Buhar aparatı 22 cm
  'G7320434': 3000, // Tefal Duetto+ 24 cm
  'TFLHT2X24': 3000, // Tefal Hard Titanium 24 cm
  'B55490': 4000, // Tefal Easy Cook ikili set
  'L39994': 4500, // Tefal Ingenio Black Stone
  'L2006502': 3500, // Tefal Ingenio Essential
  'K1330404': 2000, // Tefal 5 Second Chopper
  '1026441': 3000, // Zwilling King 30 parça
  'INNG750MLSYHGRI': 2000, // Ingegno Rondo 750 ml
  'ERTCTKHSHVL22x28CM50GR': 1500, // Eratec havlu
  'ERTCKVNZ500MLX1': 4500, 'ERTCKVNZ500MLX4': 4500, // Eratec kavanoz 500 ml
  'ERTCKVNZ1000MLX1': 5000, 'ERTCKVNZ1000MLX4': 5000, // Eratec kavanoz 1000 ml
  'ALH-ZIG-5234-MSE': 8000, 'ALH-ZIG-5234-CVZ': 8000, 'ALH-ZIG-5234-KRM': 8000, 'ALH-ZIG-5234-SYH': 8000, // Zigon sehpalar
};
export const onerilenPaketleme = (sku?: string) => (sku ? PAKETLEME_BASLANGIC_SKU[sku.trim()] : undefined);
