import type { Magaza } from './sema';

type Site = Magaza['site'];
export const varsayilanAciklama = 'Fissler düdüklü tencere ve buhar aparatları, Tefal tava ve tencere setleri, doğrayıcılar ve sofra gereçleri Al Lulu Home’da.';
export const baslikEki = ' | Düdüklü Tencere, Tava ve Mutfak Gereçleri';
export function anaSayfaMetni(site: Site) {
  return { baslik: site.seoBaslik || site.ad + baslikEki, aciklama: site.seoAciklama || varsayilanAciklama };
}

// Türkiye takviminde başlangıç ve bitiş günleri dahildir. Fiyat ve stok değiştirmez.
export function duyuruDurumu(d: Site['vitrinDuyurusu'], simdi = new Date()) {
  if (!d) return 'Kapalı';
  const gun = simdi.toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' });
  if (gun < d.baslangic) return 'Planlandı';
  if (gun > d.bitis) return 'Sona erdi';
  return 'Yayında';
}
