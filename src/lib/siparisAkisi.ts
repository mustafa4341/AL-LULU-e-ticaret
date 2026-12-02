import type { Siparis, SiparisDurumu } from './sema';

export const IADE_ISLEMI = 'iade-tamamlandi';
export const iadeEdildi = (s: Siparis) => s.gecmis.some((g) => g.islem === IADE_ISLEMI);
export const gonderildi = (s: Siparis) => s.durum === 'kargoda' || s.durum === 'teslim-edildi';

/** Havale ödemesi onaylandı ama stok kalmamıştı (QA02-009): ödeme kaybolmaz, müdahale görevi açılır */
export const HAVALE_STOKSUZ = 'manuel-odeme-stoksuz';
/** Ödeme alındı fakat stok ayrılamadı (kart: PayTR bildirimi, havale: süresi dolduktan sonra onay). Stok tamamlanınca kalkar. */
export const stokAyrilamadi = (s: Siparis): boolean => s.paytr
  ? Boolean(s.paytr.stokEksik)
  : !s.stokDusuldu && s.durum !== 'iptal' && s.gecmis.some((g) => g.islem === HAVALE_STOKSUZ) && !iadeEdildi(s);
/** Havale siparişinin stok rezervasyonu hâlâ geçerli mi */
export const havaleRezervasyonu = (s: Siparis, simdi = Date.now()): 'yok' | 'acik' | 'doldu' =>
  s.paytr || s.durum !== 'odeme-bekliyor' || s.rezervasyonBitis === undefined ? 'yok' : s.rezervasyonBitis > simdi ? 'acik' : 'doldu';

export function siradakiDurum(s: Siparis): Exclude<SiparisDurumu, 'iptal' | 'odeme-bekliyor'> | undefined {
  if (iadeEdildi(s) || stokAyrilamadi(s) || (s.paytr && (s.paytr.test || s.paytr.sonuc !== 'odendi'))) return;
  switch (s.durum) {
    case 'odeme-bekliyor': return 'odendi';
    case 'odendi': return 'hazirlaniyor';
    case 'hazirlaniyor': return 'kargoda';
    case 'kargoda': return 'teslim-edildi';
  }
}

export function iptalEdilebilir(s: Siparis): boolean {
  return !gonderildi(s) && s.durum !== 'iptal' &&
    (!s.paytr || (!s.paytr.test && s.paytr.sonuc === 'odendi'));
}
