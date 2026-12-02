/**
 * Anlık sipariş bildirimlerinin (webhook) kalıcı iş takibi — QA02-010.
 *
 * Bildirim yalnız tetikleyicidir; sipariş resmî API'den çekilir. Gövde saklanmaz (kişisel veri içerir): yalnız paket numarası ve
 * kanal durumu, tekilleştirme anahtarıyla birlikte tutulur. Olay, o bildirimden SONRA başlayan ilk başarılı sipariş çekimiyle kapanır;
 * eşitleme kilidi doluysa ya da çekim hata verirse "bekliyor/tekrar" kalır ve 5 dakikalık zamanlayıcı yeniden işler.
 */
import { createHash } from 'node:crypto';
import type { KanalAyari } from './pazaryeri';

type Bildirim = KanalAyari['bildirim'];
export type BildirimOlayi = { anahtar: string; no?: string; durum?: string };

/** Bildirim gövdesi üst sınırı (Trendyol paket bildirimi birkaç KB'dir). */
export const BILDIRIM_SINIRI = 256 * 1024;
const EN_FAZLA_OLAY = 40;
/** Bu kadar başarısız denemeden sonra olay kalıcı hata sayılır (panelde görünür; zamanlayıcı yine dener). */
const KALICI_HATA_DENEMESI = 6;

/** Gövdeyi sınırlı okur. Sınır aşılırsa undefined. */
export async function govdeOku(istek: Request, sinir = BILDIRIM_SINIRI): Promise<string | undefined> {
  if (Number(istek.headers.get('content-length') ?? 0) > sinir) { await istek.body?.cancel().catch(() => undefined); return undefined; }
  const okuyucu = istek.body?.getReader();
  if (!okuyucu) return '';
  const parcalar: Uint8Array[] = [];
  let boyut = 0;
  for (;;) {
    const { done, value } = await okuyucu.read();
    if (done) break;
    boyut += value.byteLength;
    if (boyut > sinir) { await okuyucu.cancel().catch(() => undefined); return undefined; }
    parcalar.push(value);
  }
  return Buffer.concat(parcalar).toString('utf8');
}

const kisa = (v: unknown, n: number) => {
  const s = typeof v === 'string' ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : '';
  return /^[A-Za-z0-9._-]+$/.test(s) ? s.slice(0, n) : undefined;
};

/** Gövdeden yalnız paket numarası + durum + değişim anı alınır. JSON değilse genel bir tetikleyici sayılır. */
export function bildirimOlayi(govde: string): BildirimOlayi {
  let ham: Record<string, unknown> = {};
  try {
    const j = JSON.parse(govde) as unknown;
    const ilk = Array.isArray(j) ? j[0] : j;
    if (ilk && typeof ilk === 'object' && !Array.isArray(ilk)) ham = ilk as Record<string, unknown>;
  } catch { /* gövdesiz/bozuk bildirim: yalnız tetikleyici */ }
  const no = kisa(ham.shipmentPackageId ?? ham.id ?? ham.packageNumber ?? ham.orderNumber, 40);
  const durum = kisa(ham.shipmentPackageStatus ?? ham.status, 40);
  const an = kisa(ham.lastModifiedDate ?? ham.statusUpdateDate, 40);
  const anahtar = no
    ? createHash('sha256').update([no, durum ?? '', an ?? ''].join('|')).digest('hex').slice(0, 24)
    : 'genel-' + createHash('sha256').update(govde).digest('hex').slice(0, 16);
  return { anahtar, ...(no ? { no } : {}), ...(durum ? { durum } : {}) };
}

/** Gelen bildirimi kaydeder. Aynı olay tekrar gelirse yeni kayıt açılmaz, yalnız sayacı artar. */
export function bildirimEkle(b: Bildirim, olay: BildirimOlayi, simdi = new Date().toISOString()): void {
  b.son = simdi;
  b.sayi = (b.sayi ?? 0) + 1;
  const var_ = b.olaylar.find((x) => x.anahtar === olay.anahtar);
  if (var_) {
    var_.sayi++;
    if (var_.is !== 'basarili') var_.tarih = simdi;
    return;
  }
  b.olaylar = [{ ...olay, tarih: simdi, sayi: 1, is: 'bekliyor' as const, deneme: 0 }, ...b.olaylar]
    // Yer açılırken önce işlenmiş olaylar atılır; bekleyen olay listeden düşürülmez
    .sort((a, c) => Number(a.is === 'basarili') - Number(c.is === 'basarili') || c.tarih.localeCompare(a.tarih))
    .slice(0, EN_FAZLA_OLAY);
}

/** Başarılı sipariş çekimi: çekim başlamadan önce gelmiş bütün olaylar işlenmiştir. */
export function bildirimIslendi(b: Bildirim, cekimBaslangici: number): void {
  for (const o of b.olaylar) {
    if (o.is !== 'basarili' && Date.parse(o.tarih) <= cekimBaslangici) { o.is = 'basarili'; delete o.hata; }
  }
  b.islenen = new Date(cekimBaslangici).toISOString();
}

/** Çekim başarısız: bekleyen olaylar yeniden denenecek olarak kalır. */
export function bildirimBasarisiz(b: Bildirim, hata: string, cekimBaslangici: number): void {
  for (const o of b.olaylar) {
    if (o.is === 'basarili' || Date.parse(o.tarih) > cekimBaslangici) continue;
    o.deneme++;
    o.is = o.deneme >= KALICI_HATA_DENEMESI ? 'hata' : 'tekrar';
    o.hata = hata.slice(0, 200);
  }
}

/** Henüz işlenmemiş olaylar (servis kontrolü ve kanal ekranı) */
export const bekleyenBildirimler = (b: Bildirim) => b.olaylar.filter((o) => o.is !== 'basarili');
