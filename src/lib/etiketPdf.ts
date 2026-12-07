/**
 * AL LULU HOME — kargo etiketi çizimi: vektörel PDF ve aynı çizimden SVG önizleme (dış kütüphane yok).
 *
 *  • Sayfa gerçek 100×100 mm (283,46 pt) ya da 100×150 mm; her etiket ayrı sayfa. Termal yazıcıda "gerçek boyut / %100" ile basılır.
 *  • Barkod Code 128 (lib/barkod.ts). Modül genişliği 203 dpi termal yazıcının nokta katına yuvarlanır (0,125 mm × n,
 *    en az 2 nokta = 0,25 mm), her iki yanda en az 10 modül sessiz bölge, çubuk yüksekliği 22 mm. Çubuklar JPEG değil,
 *    keskin kenarlı vektör dikdörtgendir; yazıcı çözünürlüğünde bulanıklaşmaz.
 *  • Yazılar gömülü DejaVu Sans'ın glif yollarıdır (Türkçe karakterler; yazıcıda yazı tipi gerekmez).
 *  • Barkodu olmayan etikete (web siparişi, takip no girilmemiş) barkod çizilmez; alan "KARGO BARKODU YOK" yazar.
 */
import { deflateSync } from 'node:zlib';
import type opentype from 'opentype.js';
import { code128Moduller } from './barkod';
import { fontAl } from './finansPdf';
import { ETIKET_KANAL_ADLARI, type KargoEtiketi } from './kargoEtiket';

export const ETIKET_MM = 100;
const PT = 72 / 25.4;
/** 203 dpi termal yazıcının bir noktası (mm) */
export const NOKTA_MM = 25.4 / 203;
const KENAR = 3;
const BARKOD_UST = 17, BARKOD_YUKSEKLIK = 22;

type Komut = ['M' | 'L', number, number] | ['C', number, number, number, number, number, number] | ['Z'];
type Oge =
  | { tur: 'yazi'; komutlar: Komut[] }
  | { tur: 'dolu'; x: number; y: number; w: number; h: number }
  | { tur: 'cerceve'; x: number; y: number; w: number; h: number; kalinlik: number };
export type EtiketCizimi = { ogeler: Oge[]; yukseklikMm: number; barkod?: { metin: string; modulMm: number; x: number; genislikMm: number; sessizModul: number } };
export type Gonderici = { ad: string; adres?: string; tel?: string };

/** Etiketteki gönderici: unvan yoksa (ya da yer tutucuysa) mağaza adı; adres ve telefon yalnız girilmişse */
export function gondericiBilgisi(m: { site: { ad: string; telefonGorunen?: string; satici?: { unvan?: string; adres?: string } } }): Gonderici {
  const s = m.site.satici;
  return { ad: s?.unvan && !s.unvan.includes('[') ? s.unvan : m.site.ad || 'AL LULU HOME', adres: s?.adres || undefined, tel: m.site.telefonGorunen || undefined };
}

/* ───────────── Barkod yerleşimi ───────────── */

/** Barkodun etikete sığan en geniş, yazıcı noktasına hizalı modül genişliği (mm). Sığmazsa hata. */
export function barkodYerlesimi(metin: string, kullanilabilirMm = ETIKET_MM - 2 * KENAR) {
  const moduller = code128Moduller(metin);
  const sessiz = 10;
  const toplam = moduller.length + sessiz * 2;
  const nokta = Math.min(6, Math.floor(kullanilabilirMm / toplam / NOKTA_MM));
  if (nokta < 2) throw new Error(`Barkod (${metin}) 100 mm etikete okunabilir genişlikte sığmıyor.`);
  const modulMm = nokta * NOKTA_MM;
  // Kalan genişlik sessiz bölgeye eklenir; barkod ortalanır
  // Başlangıç da nokta ızgarasına oturur: çubuk kenarları 203 dpi yazıcıda nokta ortasına düşmez
  const x = Math.round((ETIKET_MM - moduller.length * modulMm) / 2 / NOKTA_MM) * NOKTA_MM;
  return { moduller, modulMm, nokta, x, genislikMm: moduller.length * modulMm, sessizModul: Math.floor(x / modulMm) };
}

/* ───────────── Yazı ───────────── */

function yaziKomutlari(f: opentype.Font, metin: string, x: number, y: number, boy: number): { komutlar: Komut[]; en: number } {
  const komutlar: Komut[] = [];
  const olcek = boy / f.unitsPerEm;
  let xx = x; let onceki: opentype.Glyph | undefined;
  let sx = 0, sy = 0;
  for (const ch of metin.normalize('NFC')) {
    const g = f.charToGlyph(ch);
    if (onceki) xx += f.getKerningValue(onceki, g) * olcek;
    if (ch.trim()) {
      for (const c of g.getPath(xx, y, boy).commands) {
        if (c.type === 'M' || c.type === 'L') { komutlar.push([c.type, c.x, c.y]); sx = c.x; sy = c.y; }
        else if (c.type === 'C') { komutlar.push(['C', c.x1, c.y1, c.x2, c.y2, c.x, c.y]); sx = c.x; sy = c.y; }
        else if (c.type === 'Q') {
          // İkinci dereceden eğri → kübik (PDF'te Q yok)
          komutlar.push(['C', sx + (2 / 3) * (c.x1 - sx), sy + (2 / 3) * (c.y1 - sy), c.x + (2 / 3) * (c.x1 - c.x), c.y + (2 / 3) * (c.y1 - c.y), c.x, c.y]);
          sx = c.x; sy = c.y;
        } else if (c.type === 'Z') komutlar.push(['Z']);
      }
    }
    xx += (g.advanceWidth ?? 0) * olcek;
    onceki = g;
  }
  return { komutlar, en: xx - x };
}

function olc(f: opentype.Font, metin: string, boy: number) {
  const olcek = boy / f.unitsPerEm;
  let en = 0; let onceki: opentype.Glyph | undefined;
  for (const ch of metin.normalize('NFC')) {
    const g = f.charToGlyph(ch);
    if (onceki) en += f.getKerningValue(onceki, g) * olcek;
    en += (g.advanceWidth ?? 0) * olcek;
    onceki = g;
  }
  return en;
}

/** Tek satır yazı: sığmazsa %72'ye kadar küçültülür, yine sığmazsa sonu "…" ile kısaltılır. */
function yazi(ogeler: Oge[], metin: string, x: number, y: number, boy: number, o: { kalin?: boolean; hiza?: 'sol' | 'orta' | 'sag'; maxEn?: number } = {}) {
  const t = metin.replace(/\s+/g, ' ').trim();
  if (!t) return;
  const f = fontAl(o.kalin);
  const maxEn = o.maxEn ?? ETIKET_MM - 2 * KENAR;
  let b = boy; let s = t;
  while (olc(f, s, b) > maxEn && b > boy * 0.72) b -= boy * 0.04;
  while (olc(f, s, b) > maxEn && s.length > 1) s = s.slice(0, -2).trimEnd() + '…';
  const en = olc(f, s, b);
  const bas = o.hiza === 'orta' ? x - en / 2 : o.hiza === 'sag' ? x - en : x;
  ogeler.push({ tur: 'yazi', komutlar: yaziKomutlari(f, s, bas, y, b).komutlar });
}

/** Kelime kelime satırlara böler; en fazla `satir` satır, taşan son satır "…" ile biter. */
function sar(metin: string, boy: number, maxEn: number, satir: number, kalin = false): string[] {
  const f = fontAl(kalin);
  const kelimeler = metin.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const sonuc: string[] = [];
  let aktif = '';
  for (let i = 0; i < kelimeler.length; i++) {
    const aday = aktif ? aktif + ' ' + kelimeler[i] : kelimeler[i]!;
    if (olc(f, aday, boy) <= maxEn) { aktif = aday; continue; }
    if (aktif) sonuc.push(aktif);
    aktif = kelimeler[i]!;
    if (sonuc.length === satir) break;
  }
  if (aktif && sonuc.length < satir) sonuc.push(aktif);
  const kullanilan = sonuc.join(' ').split(' ').filter(Boolean).length;
  if (kullanilan < kelimeler.length && sonuc.length) sonuc[sonuc.length - 1] = sonuc[sonuc.length - 1] + ' …';
  return sonuc.slice(0, satir);
}

const cizgi = (ogeler: Oge[], y: number, kalinlik = 0.35) => ogeler.push({ tur: 'dolu', x: KENAR, y, w: ETIKET_MM - 2 * KENAR, h: kalinlik });
const buyuk = (s?: string) => s?.toLocaleUpperCase('tr');
/** İnsan okunur barkod metni: uzun rakam dizileri 4'lü gruplanır (okutma barkoddan yapılır, metin yalnız göz kontrolü içindir) */
export const barkodYazisi = (b: string) => (/^\d{9,}$/.test(b) ? b.replace(/(\d{4})(?=\d)/g, '$1 ') : b);

/* ───────────── Etiket ───────────── */

export type EtiketBoyu = '10x10' | '10x15';
export const ETIKET_BOYLARI: Record<EtiketBoyu, { yukseklik: number; barkod: number; adres: number; urun: number; ad: string }> = {
  '10x10': { yukseklik: 100, barkod: BARKOD_YUKSEKLIK, adres: 3, urun: 2, ad: '10×10 cm' },
  '10x15': { yukseklik: 150, barkod: 30, adres: 5, urun: 6, ad: '10×15 cm' },
};

export function etiketCiz(e: KargoEtiketi, g: Gonderici, o: { basimNo?: number; tarih?: Date; boy?: EtiketBoyu } = {}): EtiketCizimi {
  const B = ETIKET_BOYLARI[o.boy ?? '10x10'];
  const ogeler: Oge[] = [];
  const sag = ETIKET_MM - KENAR;
  const icEn = ETIKET_MM - 2 * KENAR;
  // Başlık: satış kanalı ve kargo firması
  yazi(ogeler, buyuk(ETIKET_KANAL_ADLARI[e.kanal] === 'Web' ? g.ad : ETIKET_KANAL_ADLARI[e.kanal])!, KENAR, 8.4, 4.6, { kalin: true, maxEn: 48 });
  yazi(ogeler, e.kargoFirma ?? (e.kanal === 'web' ? 'Kargo firması belirlenmedi' : 'Kargo'), sag, 8.2, 3.3, { kalin: true, hiza: 'sag', maxEn: 44 });
  yazi(ogeler, [`Sipariş ${e.siparisNo}`, e.paketNo && `Paket ${e.paketNo}`, e.kanal === 'web' ? 'alluluhome.com' : undefined].filter(Boolean).join(' · '), KENAR, 13.4, 2.85, { maxEn: icEn });
  cizgi(ogeler, 15);

  let barkod: EtiketCizimi['barkod'];
  if (e.barkod) {
    const y = barkodYerlesimi(e.barkod);
    for (let i = 0; i < y.moduller.length;) {
      if (!y.moduller[i]) { i++; continue; }
      let j = i;
      while (j < y.moduller.length && y.moduller[j]) j++;
      ogeler.push({ tur: 'dolu', x: y.x + i * y.modulMm, y: BARKOD_UST, w: (j - i) * y.modulMm, h: B.barkod });
      i = j;
    }
    yazi(ogeler, barkodYazisi(e.barkod), ETIKET_MM / 2, BARKOD_UST + B.barkod + 4.6, 4, { kalin: true, hiza: 'orta' });
    barkod = { metin: e.barkod, modulMm: y.modulMm, x: y.x, genislikMm: y.genislikMm, sessizModul: y.sessizModul };
  } else {
    ogeler.push({ tur: 'cerceve', x: KENAR + 0.2, y: BARKOD_UST, w: icEn - 0.4, h: B.barkod + 5, kalinlik: 0.4 });
    yazi(ogeler, 'KARGO BARKODU YOK', ETIKET_MM / 2, BARKOD_UST + B.barkod / 2 - 2, 4.4, { kalin: true, hiza: 'orta' });
    sar('Gönderi barkodunu kargo firması verir. Takip numarası siparişe girilince bu alana basılır.', 2.7, icEn - 8, 2)
      .forEach((s, i) => yazi(ogeler, s, ETIKET_MM / 2, BARKOD_UST + B.barkod / 2 + 4 + i * 3.6, 2.7, { hiza: 'orta' }));
  }
  let y = BARKOD_UST + B.barkod + 6.5;
  cizgi(ogeler, y);

  // Alıcı
  y += 3.4; yazi(ogeler, 'ALICI', KENAR, y, 2.2, { kalin: true });
  y += 4.9; yazi(ogeler, e.alici.ad || '—', KENAR, y, 4.3, { kalin: true });
  y += 4.2;
  for (const s of sar(e.alici.adres ?? '', 3.05, icEn, B.adres)) { yazi(ogeler, s, KENAR, y, 3.05); y += 3.85; }
  const sehir = [buyuk(e.alici.ilce), buyuk(e.alici.il)].filter(Boolean).join(' / ') + (e.alici.postaKodu ? ' · ' + e.alici.postaKodu : '');
  y += 0.6; yazi(ogeler, sehir, KENAR, y, 3.9, { kalin: true });
  if (e.alici.tel) { y += 4.2; yazi(ogeler, 'Tel: ' + e.alici.tel, KENAR, y, 2.9); }
  // Alt bölüm (gönderici + içerik) sayfanın altına yaslanır; adres kısa ise aradaki boşluk kalır
  const gonderen = sar('GÖNDERİCİ: ' + [g.ad, g.adres, g.tel].filter(Boolean).join(' · '), 2.45, icEn, 2);
  const toplamAdet = e.urunler.reduce((t, u) => t + u.adet, 0);
  let icerikSatirlari: string[];
  if (B.urun > 2) {
    const sigan = e.urunler.length > B.urun - 1 ? B.urun - 2 : e.urunler.length;
    icerikSatirlari = [`İÇERİK (${toplamAdet} adet):`, ...e.urunler.slice(0, sigan).map((u) => `• ${u.adet} × ${u.ad}`),
      ...(e.urunler.length > sigan ? [`+${e.urunler.length - sigan} ürün daha`] : [])];
  } else {
    const ilk = e.urunler.slice(0, 2).map((u) => `${u.adet} × ${u.ad}`).join(' · ');
    icerikSatirlari = sar(`İÇERİK (${toplamAdet} adet): ${ilk || '—'}${e.urunler.length > 2 ? ` · +${e.urunler.length - 2} ürün` : ''}`, 2.45, icEn, 2);
  }
  const altBas = B.yukseklik - 9.8 - 3.1 * (gonderen.length + icerikSatirlari.length) - 3.6;
  y = Math.max(y + 2.6, altBas);
  cizgi(ogeler, y, 0.3);
  y += 3.4;
  for (const s of [...gonderen, ...icerikSatirlari]) { yazi(ogeler, s, KENAR, y, 2.45); y += 3.1; }
  const altCizgi = B.yukseklik - 9.8;
  cizgi(ogeler, altCizgi, 0.3);

  const tarih = (o.tarih ?? new Date()).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  yazi(ogeler, `${ETIKET_KANAL_ADLARI[e.kanal]} siparişi · ${tarih}${o.basimNo && o.basimNo > 1 ? ` · ${o.basimNo}. basım` : ''}`, KENAR, B.yukseklik - 5.8, 2.3, { maxEn: 62 });
  yazi(ogeler, e.barkod ? 'Kanal barkodu' : 'Barkodsuz etiket', sag, B.yukseklik - 5.8, 2.3, { hiza: 'sag', maxEn: 30 });
  return { ogeler, barkod, yukseklikMm: B.yukseklik };
}

/* ───────────── Çıktılar ───────────── */

const s3 = (n: number) => (Math.round(n * 1000) / 1000).toString();

function sayfaAkimi(c: EtiketCizimi): string {
  // Çizim mm cinsinden, sol-üst köşe başlangıç; PDF koordinatına tek dönüşümle çevrilir
  const p: string[] = [`q ${s3(PT)} 0 0 ${s3(-PT)} 0 ${s3(c.yukseklikMm * PT)} cm`, '0 g 0 G'];
  for (const o of c.ogeler) {
    if (o.tur === 'dolu') p.push(`${s3(o.x)} ${s3(o.y)} ${s3(o.w)} ${s3(o.h)} re f`);
    else if (o.tur === 'cerceve') p.push(`${s3(o.kalinlik)} w ${s3(o.x)} ${s3(o.y)} ${s3(o.w)} ${s3(o.h)} re S`);
    else {
      const parca: string[] = [];
      for (const k of o.komutlar) {
        if (k[0] === 'M') parca.push(`${s3(k[1])} ${s3(k[2])} m`);
        else if (k[0] === 'L') parca.push(`${s3(k[1])} ${s3(k[2])} l`);
        else if (k[0] === 'C') parca.push(`${s3(k[1])} ${s3(k[2])} ${s3(k[3])} ${s3(k[4])} ${s3(k[5])} ${s3(k[6])} c`);
        else parca.push('h');
      }
      if (parca.length) p.push(parca.join(' ') + ' f');
    }
  }
  p.push('Q');
  return p.join('\n');
}

/** Çizimlerden çok sayfalı PDF (her sayfa 100×100 mm, içerik FlateDecode ile sıkıştırılmış). */
export function etiketPdf(cizimler: EtiketCizimi[], baslik = 'Kargo etiketleri'): Buffer {
  if (!cizimler.length) throw new Error('Basılacak etiket yok.');
  const en = s3(ETIKET_MM * PT);
  const nesneler: Buffer[] = [];
  const ekle = (v: string | Buffer) => { nesneler.push(Buffer.isBuffer(v) ? v : Buffer.from(v, 'latin1')); return nesneler.length; };
  const pdfMetni = (t: string) => '<FEFF' + Buffer.from(t, 'utf16le').swap16().toString('hex').toUpperCase() + '>';
  ekle('<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /PrintScaling /None >> >>');
  ekle(''); // Pages, sayfa numaraları bilinince yazılır
  ekle(`<< /Title ${pdfMetni(baslik)} /Producer (AL LULU HOME etiket) >>`);
  const sayfalar: number[] = [];
  for (const c of cizimler) {
    const akim = deflateSync(Buffer.from(sayfaAkimi(c), 'latin1'));
    const icerik = ekle(Buffer.concat([Buffer.from(`<< /Length ${akim.length} /Filter /FlateDecode >>\nstream\n`, 'latin1'), akim, Buffer.from('\nendstream', 'latin1')]));
    const boy = s3(c.yukseklikMm * PT);
    sayfalar.push(ekle(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${en} ${boy}] /CropBox [0 0 ${en} ${boy}] /Resources << >> /Contents ${icerik} 0 R >>`));
  }
  nesneler[1] = Buffer.from(`<< /Type /Pages /Count ${sayfalar.length} /Kids [${sayfalar.map((n) => n + ' 0 R').join(' ')}] >>`, 'latin1');
  const parcalar: Buffer[] = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
  const adresler: number[] = [];
  let adres = parcalar[0]!.length;
  nesneler.forEach((n, i) => {
    adresler.push(adres);
    const parca = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`, 'latin1'), n, Buffer.from('\nendobj\n', 'latin1')]);
    parcalar.push(parca);
    adres += parca.length;
  });
  parcalar.push(Buffer.from(`xref\n0 ${nesneler.length + 1}\n0000000000 65535 f \n${adresler.map((v) => String(v).padStart(10, '0') + ' 00000 n \n').join('')}`
    + `trailer\n<< /Size ${nesneler.length + 1} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${adres}\n%%EOF\n`, 'latin1'));
  return Buffer.concat(parcalar);
}

/** Aynı çizimin SVG'si (panel önizlemesi ve okunabilirlik testi; ölçüler mm). */
export function etiketSvg(c: EtiketCizimi, o: { genislik?: string } = {}): string {
  const g: string[] = [];
  for (const x of c.ogeler) {
    if (x.tur === 'dolu') g.push(`<rect x="${s3(x.x)}" y="${s3(x.y)}" width="${s3(x.w)}" height="${s3(x.h)}" shape-rendering="crispEdges"/>`);
    else if (x.tur === 'cerceve') g.push(`<rect x="${s3(x.x)}" y="${s3(x.y)}" width="${s3(x.w)}" height="${s3(x.h)}" fill="none" stroke="#000" stroke-width="${s3(x.kalinlik)}"/>`);
    else g.push(`<path d="${x.komutlar.map((k) => k[0] === 'Z' ? 'Z' : k[0] + k.slice(1).map((n) => s3(n as number)).join(' ')).join('')}"/>`);
  }
  const en = o.genislik ?? ETIKET_MM + 'mm';
  const boy = o.genislik ? String(Number.parseFloat(o.genislik) * c.yukseklikMm / ETIKET_MM) + o.genislik.replace(/^[\d.]+/, '') : c.yukseklikMm + 'mm';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${en}" height="${boy}" viewBox="0 0 ${ETIKET_MM} ${c.yukseklikMm}"><rect width="${ETIKET_MM}" height="${c.yukseklikMm}" fill="#fff"/><g fill="#000">${g.join('')}</g></svg>`;
}
