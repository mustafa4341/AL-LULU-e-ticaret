/** Sıra istekle aynıdır. Yanıt başlığına kimlik veya müşteri bilgisi yazılmaz. */
export const CIKTI_BASLIGI = 'X-Siparis-Sonuclari';
export const CIKTI_DURUMU = {
  hazir: 'Hazır',
  bulunamadi: 'Sipariş bulunamadı',
  iptal: 'İptal veya iade nedeniyle uygun değil',
  hata: 'Belge hazırlanamadı',
  okunamadi: 'Belge dosyası okunamadı',
  belirsiz: 'Sonuç doğrulanamadı. Sipariş kaydını kontrol edin.',
} as const;
export type CiktiDurumu = keyof typeof CIKTI_DURUMU;

export function topluYanit(numaralar: string[], sonuclar: Map<string,CiktiDurumu>, dosya?: Response) {
  const cevap = dosya ?? new Response(null, {status: 204});
  cevap.headers.set(CIKTI_BASLIGI, numaralar.map(no => sonuclar.get(no) ?? 'belirsiz').join(','));
  cevap.headers.set('Cache-Control','no-store');
  return cevap;
}
