import type { FaturaKaydi } from './finans';
import { ARSIV_SINIRI, ekDosyasiOku, ekUzantisi, faturaGibHtmlOku, faturaOrijinalZipOku, faturaXmlOku } from './finansDepo';

const KANAL = { web: 'Web', trendyol: 'Trendyol', hepsiburada: 'Hepsiburada' };
const ayAdi = new Intl.DateTimeFormat('tr-TR', { timeZone: 'UTC', month: 'long' });
const temiz = (s?: string, uzunluk = 40) => Array.from((s ?? '').normalize('NFC').replace(/[^\p{L}\p{N}+-]+/gu, '_').replace(/^_+|_+$/g, '')).slice(0, uzunluk).join('');

export function faturaDosyaAdi(k: FaturaKaydi, uzanti: string, aliciDahil = false) {
  const tutar = (k.toplam / 100).toFixed(2).replace(/\.00$/, '').replace('.', ',') + 'TL';
  const urun = k.belge?.urun ? temiz(k.belge.urun, 46) : '';
  const ek = k.belge?.ekUrunSayisi ? '+' + k.belge.ekUrunSayisi : '';
  return [aliciDahil ? temiz(k.alici, 32) : '', KANAL[k.kanal], urun ? urun + ek : '', tutar, temiz(k.siparisNo, 34),
    temiz(k.no, 33), k.id.slice(0, 8)].filter(Boolean).join('_') + '.' + uzanti;
}

export async function faturaArsivDosyalari(kayitlar: FaturaKaydi[], aliciDahil = false) {
  const dosyalar: { ad: string; veri: Buffer }[] = [];
  const eksikler: (string | number)[][] = [];
  const eklenenZipler = new Set<string>();
  const seciliZipler = new Map<string, number>();
  for (const k of kayitlar) {
    const hash = k.belge?.zipSha256;
    if (hash) seciliZipler.set(hash, (seciliZipler.get(hash) ?? 0) + 1);
  }
  let boyut = 0;
  for (const k of kayitlar) {
    const ay = k.tarih.slice(0, 7);
    const klasor = 'AL LULU HOME - Faturalar/' + ay.slice(0, 4) + '/' + ay.slice(5) + ' - ' + ayAdi.format(new Date(ay + '-01T12:00:00Z')) + '/' + KANAL[k.kanal] + '/';
    const xml = await faturaXmlOku(k.id, k);
    const gorsel = k.ek && await ekDosyasiOku('fatura', k.id, k);
    const gibGorunumu = !gorsel && k.belge?.portalHtmlSha256 ? await faturaGibHtmlOku(k).catch(() => undefined) : undefined;
    const zipHash = k.belge?.zipSha256;
    const zipVardi = !!zipHash && eklenenZipler.has(zipHash);
    const zipEksikSecim = zipHash && (seciliZipler.get(zipHash) ?? 0) < (k.belge?.zipBelgeSayisi ?? 1);
    const zip = zipHash && !zipVardi && !zipEksikSecim ? await faturaOrijinalZipOku(k) : undefined;
    if (zip && zipHash) eklenenZipler.add(zipHash);
    const ekler = [
      { veri: xml, tur: 'XML', uzanti: 'xml' },
      { veri: gorsel, tur: k.ek?.tur === 'application/pdf' ? 'PDF' : 'Görseller', uzanti: k.ek ? ekUzantisi(k.ek.tur) : 'pdf' },
      { veri: zip, tur: 'Orijinal GİB Belgeleri', uzanti: 'zip' },
      { veri: gibGorunumu, tur: 'GİB Görüntüsü (HTML)', uzanti: 'html' },
    ];
    for (const ek of ekler) {
      if (!ek.veri) continue;
      boyut += ek.veri.length;
      if (boyut > ARSIV_SINIRI) return undefined;
      dosyalar.push({ ad: klasor + ek.tur + '/' + faturaDosyaAdi(k, ek.uzanti, aliciDahil), veri: ek.veri });
    }
    const eksik = [!xml && 'XML eksik', (k.ek?.tur !== 'application/pdf' || !gorsel) && !gibGorunumu ? 'PDF eksik' : '', zipEksikSecim ? 'Toplu GİB ZIP’i seçim dışındaki faturaları da içeriyor' : zipHash && !zip && !zipVardi && 'Orijinal ZIP okunamadı'].filter(Boolean);
    if (eksik.length) eksikler.push(['Satış faturası', k.tarih, k.no, k.toplam / 100, eksik.join(', ')]);
  }
  return { dosyalar, eksikler, boyut };
}
