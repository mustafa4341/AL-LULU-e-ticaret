/**
 * Sunucu sayfalaması yardımcı modülü (Paket C · PC-03).
 * Ürünler, Fiyatlandırma ve Ürün Eşleştirme listelerinde arama, filtreleme ve sıralama
 * HER ZAMAN tüm katalog üzerinde çalışır; sayfalama dilimi bundan SONRA alınır.
 * 15, 500, 1.000 ve 5.000 ürünlü kataloglarda HTML boyutunu sabit tutar.
 */

export const VARSAYILAN_BOYUTLAR = [25, 50, 100, 200] as const;

export type SayfalamaSonucu<T> = {
  sayfa: number;
  boyut: number;
  toplam: number;
  toplamSayfa: number;
  baslangic: number;
  bitis: number;
  gorunen: T[];
  boyutlar: readonly number[];
};

export function sayfaParametreleriniOku(
  q: URLSearchParams,
  varsayilanBoyut = 50,
  boyutlar: readonly number[] = VARSAYILAN_BOYUTLAR,
): { sayfa: number; boyut: number } {
  const istenenBoyut = Math.trunc(Number(q.get('boyut')));
  const boyut = boyutlar.includes(istenenBoyut) ? istenenBoyut : varsayilanBoyut;
  const hamSayfa = Math.trunc(Number(q.get('sayfa')));
  const sayfa = Number.isFinite(hamSayfa) && hamSayfa >= 1 ? hamSayfa : 1;
  return { sayfa, boyut };
}

export function sayfala<T>(
  tumListe: readonly T[],
  q: URLSearchParams,
  varsayilanBoyut = 50,
  boyutlar: readonly number[] = VARSAYILAN_BOYUTLAR,
): SayfalamaSonucu<T> {
  const { sayfa: hamSayfa, boyut } = sayfaParametreleriniOku(q, varsayilanBoyut, boyutlar);
  const toplam = tumListe.length;
  const toplamSayfa = Math.max(1, Math.ceil(toplam / boyut));
  const sayfa = Math.min(toplamSayfa, hamSayfa);
  const baslangic = (sayfa - 1) * boyut;
  const bitis = Math.min(toplam, baslangic + boyut);
  return {
    sayfa,
    boyut,
    toplam,
    toplamSayfa,
    baslangic,
    bitis,
    gorunen: tumListe.slice(baslangic, bitis),
    boyutlar,
  };
}

/** Mevcut URL parametrelerini koruyarak sayfa veya boyut adresi üretir (boş değerleri temizler). */
export function sayfaAdresiOlustur(
  yol: string,
  mevcut: Record<string, string | undefined>,
  ek: Record<string, string | undefined>,
  varsayilanBoyut = 50,
  hash = '',
): string {
  const p = new URLSearchParams();
  const birlesik = { ...mevcut, ...ek };
  for (const [k, v] of Object.entries(birlesik)) {
    if (!v) continue;
    if (k === 'sayfa' && v === '1') continue;
    if (k === 'boyut' && v === String(varsayilanBoyut)) continue;
    p.set(k, v);
  }
  return yol + (p.size ? '?' + p.toString() : '') + hash;
}
