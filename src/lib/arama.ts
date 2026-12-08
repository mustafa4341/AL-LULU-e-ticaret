/* Ürün arama — sunucu (/urunler?q=) ve tarayıcı (arama paneli) aynı kuralı kullanır.
   • Türkçe harfler sadeleştirilir: "Düdüklü" = "duduklu", "ŞIŞE" = "sise".
   • Model kodlarında tire/boşluk/eğik çizgi fark etmez: "602-410" = "602410".
   • Aranan her kelime ürünün metninde geçmeli (VE araması). */

export function aramaNormalize(metin: string): string {
  return metin
    .replace(/İ/g, 'i').replace(/I/g, 'ı')
    .toLocaleLowerCase('tr')
    .replace(/ı/g, 'i').replace(/ş/g, 's').replace(/ğ/g, 'g').replace(/ç/g, 'c').replace(/ö/g, 'o').replace(/ü/g, 'u')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[®™©]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Ürünün aranabilir metni: ad, marka, kısa ad, SKU, kategori adları ve model/barkod satırları */
export function urunAramaMetni(u: {
  ad: string; marka: string; kisaAd: string; sku?: string;
  teknik?: [string, string][];
}, kategoriAdlari: string[] = []): string {
  const kodlar = (u.teknik ?? [])
    .filter(([etiket]) => /model|kod|barkod|ean|seri/i.test(etiket))
    .map(([, deger]) => deger);
  const parcalar = [u.marka, u.ad, u.kisaAd, u.sku ?? '', ...kategoriAdlari, ...kodlar];
  const duz = aramaNormalize(parcalar.join(' '));
  // Kodların bitişik yazımı da eşleşsin: "602-410-06-000/0" → "602410060000"
  const bitisik = [u.sku ?? '', ...kodlar].map((k) => aramaNormalize(k).replace(/ /g, '')).filter((k) => k.length >= 4);
  return [duz, ...bitisik].join(' ');
}

/** İki kelime arasında en fazla bir harf farkı var mı (eksik, fazla ya da yanlış harf)? */
function birHarfFarkli(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, fark = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++fark > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else { i++; j++; }
  }
  return fark + (a.length - i) + (b.length - j) <= 1;
}

/** Sorgu, metinde geçiyorsa puan (yüksek = daha iyi), geçmiyorsa 0 */
export function aramaPuani(metin: string, sorgu: string): number {
  const normal = aramaNormalize(sorgu);
  return normal ? kelimePuani(metin, normal.split(' ')) : 0;
}

function kelimePuani(metin: string, kelimeler: string[]): number {
  let puan = 0;
  let sozcukler: string[] | undefined;
  let bitisik: string | undefined;
  for (const k of kelimeler) {
    if (!metin.includes(k)) {
      // "kavanoz500" gibi bitişik yazılmış sorgu için boşluksuz metinde de ara
      if (k.length >= 4 && (bitisik ??= metin.replace(/ /g, '')).includes(k)) { puan += 1; continue; }
      // Yazım hatası: 5+ harfli kelimede bir harf farkına izin ver ("zwiling" → "zwilling")
      if (k.length >= 5 && (sozcukler ??= metin.split(' ')).some((s) => birHarfFarkli(k, s) || birHarfFarkli(k, s.slice(0, k.length)))) { puan += 0.5; continue; }
      return 0;
    }
    puan += metin.startsWith(k) || metin.includes(' ' + k) ? 3 : 1;
  }
  return puan;
}

/** Eşleşen ürünleri puana göre (eşitse verilen sırayla) döndürür */
export function urunAra<T>(urunler: T[], sorgu: string, metin: (u: T) => string): T[] {
  const normal = aramaNormalize(sorgu);
  if (!normal) return [];
  const kelimeler = normal.split(' ');
  return urunler
    .map((u, i) => ({ u, i, p: kelimePuani(metin(u), kelimeler) }))
    .filter((x) => x.p > 0)
    .sort((a, b) => b.p - a.p || a.i - b.i)
    .map((x) => x.u);
}
