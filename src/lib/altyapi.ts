import { paytrAyari } from './paytr';
import { TAKSIT_ACIK } from './taksit';

/**
 * Hangi dış hizmetler GERÇEKTEN bağlı? Sitedeki vaatler buna göre değişir:
 * bağlı olmayan bir hizmet için müşteriye söz verilmez ("SMS ile gelir", "3D Secure", "Siparişiniz alındı" gibi).
 *
 * - sms:   SMS sağlayıcısı (Netgsm, İletimerkezi vb.) lib/bildirim.ts → smsGonder() içine bağlanınca true yapılacak.
 * - eposta: .env'de SMTP_HOST tanımlıysa otomatik açılır.
 */
const ortam = (ad: string): string | undefined =>
  process.env[ad] ?? (import.meta.env as Record<string, string | undefined>)[ad];

export const ODEME_BAGLI = () => !!paytrAyari();
export const SMS_BAGLI = false;
/** Geri yükleme/test kopyasında (DIS_SERVISLER_KAPALI=1) müşteriye e-posta gitmez */
export const epostaBagli = (): boolean => ortam('DIS_SERVISLER_KAPALI') !== '1' && !!ortam('SMTP_HOST') && !!ortam('SMTP_PAROLA');

/**
 * Sık sorulan sorular da bağlı olmayan hizmet için söz vermez:
 * kartlı ödeme (PayTR) kapalıyken "taksit" geçen soru-cevaplar sitede ve Google verisinde gösterilmez.
 * Ödeme açıldığı an panelde yazılı oldukları gibi kendiliğinden geri gelir.
 */
export function hizmeteUygunSSS<T extends { soru: string; cevap: string; gizli?: boolean }>(maddeler: readonly T[]): T[] {
  const taksit = ODEME_BAGLI() && TAKSIT_ACIK;
  return maddeler.filter(m => !m.gizli && (taksit || !/taksit/i.test(m.soru + ' ' + m.cevap)));
}

/** Müşteriye bildirim hangi kanaldan gider? ("SMS", "SMS ve e-posta", "e-posta" ya da hiçbiri) */
export function bildirimKanali(musteriEpostaVerdi: boolean): string | undefined {
  const k: string[] = [];
  if (SMS_BAGLI) k.push('SMS');
  if (epostaBagli() && musteriEpostaVerdi) k.push('e-posta');
  return k.length ? k.join(' ve ') : undefined;
}
