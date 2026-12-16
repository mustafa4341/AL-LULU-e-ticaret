/**
 * Toplu ilan işlemlerinin ilan bazında sonucu (15.12.2026 bölüm 7.4/7.5). Yönlendirme sonrası (POST → 303 → GET) kaybolmasın diye
 * kısa bir sorgu parametresinde (sn) taşınır: en çok 80 satır, satır başına kod + sonuç + kısa not. Kişisel veri içermez.
 */
export type TopluSonuc = { kod: string; sonuc: 'tamam' | 'atlandi' | 'hata' | 'bekliyor'; not: string };
const SONUCLAR = new Set(['tamam', 'atlandi', 'hata', 'bekliyor']);

export const topluSonucKodla = (l: TopluSonuc[]) =>
  Buffer.from(JSON.stringify(l.slice(0, 80).map((x) => [x.kod.slice(0, 80), x.sonuc, x.not.slice(0, 140)]))).toString('base64url');

export function topluSonucCoz(ham: string | null): TopluSonuc[] {
  if (!ham || ham.length > 24_000) return [];
  try {
    const l = JSON.parse(Buffer.from(ham, 'base64url').toString('utf8'));
    if (!Array.isArray(l)) return [];
    return l.slice(0, 80).flatMap((x) => Array.isArray(x) && typeof x[0] === 'string' && SONUCLAR.has(x[1]) && typeof x[2] === 'string'
      ? [{ kod: x[0].slice(0, 80), sonuc: x[1] as TopluSonuc['sonuc'], not: x[2].slice(0, 140) }] : []);
  } catch { return []; }
}

/** "BARKOD: neden" biçimli atlanan metinlerini satıra çevirir */
export const atlananSatiri = (x: string): TopluSonuc => {
  const i = x.indexOf(':');
  return i > 0 ? { kod: x.slice(0, i).trim(), sonuc: 'atlandi', not: x.slice(i + 1).trim() } : { kod: '—', sonuc: 'atlandi', not: x };
};
