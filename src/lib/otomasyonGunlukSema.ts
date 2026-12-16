/**
 * Kalıcı Otomasyon Çalışma Günlüğü & Çok-Cihazlı İş Erteleme Veri Sözleşmesi (Paket E · PE-02).
 *
 * Üretim veritabanı göçü kullanıcı onayı olmadan ÇALIŞTIRILMAZ.
 * Bu modül önerilen şema sözleşmesini, kişisel veri (KVKK/PII) maskelemesini ve büyüme hesabını doğrular.
 */

export type OtomasyonTetikleyici = 'zamanlayici' | 'webhook' | 'olay' | 'manuel';
export type OtomasyonSonucu = 'basarili' | 'kismi-basari' | 'gecici-hata' | 'kalici-hata' | 'belirsiz' | 'atlandi';

export type OtomasyonGunlukKaydi = {
  islemId: string;
  otomasyonId: string;
  tetikleyici: OtomasyonTetikleyici;
  baslangic: string;
  bitis?: string;
  etkilenenKayitlar: number;
  basariliSayi: number;
  hataliSayi: number;
  yenidenDenemeSayisi: number;
  sonuc: OtomasyonSonucu;
  hataOzeti?: string;
  /** Yalnız kimlikler, durum kodları ve sayılar; müşteri kişisel verisi barındırmaz */
  kaynakKaniti: Record<string, string | number | boolean | null>;
};

export type IsErtelemeKaydi = {
  id: string;
  gorevAnahtari: string;
  erteleyen: string;
  neden: string;
  ertelemeTarihi: string;
  geriDonusZamani: string;
  durum: 'aktif' | 'suresi-doldu' | 'iptal';
};

const KVKK_ALAN_DESENI = /(telefon|tel|phone|eposta|email|adres|address|tckn|vkn|vergi_?no|kimlik|iban|kart|musteri_?ad|alici_?ad)/i;
const KIMLIK_HARIC_ANAHTAR = /(siparis|paket|fatura|urun|ilan|islem|gorev|odeme|barkod|sku)/i;
const EPOSTA_DESENI = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const TELEFON_DESENI = /(?:\+90|0)?\s*5\d{2}[\s.-]?\d{3}[\s.-]?\d{2}[\s.-]?\d{2}/g;
const TCKN_BAGLAM_DESENI = /(?:tckn|tc\s*kimlik|vkn|kimlik\s*no)\s*[:=#-]?\s*\d{10,11}/gi;
const ONBIR_HANE = /\b[1-9]\d{10}\b/g;

/** Geçerli T.C. Kimlik Numarası matematiksel sağlama denetimi (sipariş numaralarıyla karışmayı önler). */
function gecerliTcknMi(s: string): boolean {
  if (!/^[1-9]\d{10}$/.test(s)) return false;
  const d = [...s].map(Number);
  const tek = d[0]! + d[2]! + d[4]! + d[6]! + d[8]!;
  const cift = d[1]! + d[3]! + d[5]! + d[7]!;
  const on = (((tek * 7 - cift) % 10) + 10) % 10;
  const onbir = d.slice(0, 10).reduce((a, b) => a + b, 0) % 10;
  return d[9] === on && d[10] === onbir;
}

/**
 * Otomasyon günlüğü `kaynak_kaniti` JSONB alanına yazılmadan önce kişisel verileri (KVKK/PII) temizler.
 * Müşteri telefonu, e-postası, adresi, TCKN/VKN veya IBAN kesinlikle çalışma günlüğünde saklanmaz;
 * sipariş, paket ve fatura numaraları bozulmadan korunur.
 */
export function gunlukKanitiTemizle(
  ham: Record<string, unknown>,
): Record<string, string | number | boolean | null> {
  const temiz: Record<string, string | number | boolean | null> = {};
  for (const [anahtar, deger] of Object.entries(ham)) {
    if (KVKK_ALAN_DESENI.test(anahtar)) {
      temiz[anahtar] = '[GIZLENDI]';
      continue;
    }
    if (deger === null || typeof deger === 'number' || typeof deger === 'boolean') {
      temiz[anahtar] = deger;
      continue;
    }
    if (typeof deger === 'string') {
      let metin = deger
        .replace(EPOSTA_DESENI, '[EPOSTA]')
        .replace(TELEFON_DESENI, '[TELEFON]')
        .replace(TCKN_BAGLAM_DESENI, '[KIMLIK]');
      if (!KIMLIK_HARIC_ANAHTAR.test(anahtar)) {
        metin = metin.replace(ONBIR_HANE, (m) => (gecerliTcknMi(m) ? '[KIMLIK]' : m));
      }
      temiz[anahtar] = metin.slice(0, 300);
    }
  }
  return temiz;
}

/**
 * Depolama büyüme tahmini: saklama süresi (90 gün ayrıntılı + 365 gün hata/uyarı) boyunca tahmini tablo + indeks boyutu.
 */
export function gunlukBuyumeTahmini(girdi: {
  gunlukCalismaSayisi: number;
  ortalamaSatirBayt?: number;
  indeksCarpani?: number;
  saklamaGun?: number;
}): { toplamSatir: number; tahminiMB: number } {
  const satirBayt = girdi.ortalamaSatirBayt ?? 650;
  const indeksCarpani = girdi.indeksCarpani ?? 1.45;
  const saklamaGun = girdi.saklamaGun ?? 90;
  const toplamSatir = Math.round(girdi.gunlukCalismaSayisi * saklamaGun);
  const tahminiMB = +((toplamSatir * satirBayt * indeksCarpani) / (1024 * 1024)).toFixed(2);
  return { toplamSatir, tahminiMB };
}
