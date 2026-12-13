/**
 * Müşteri listesi (13.12.2026): ayrı bir müşteri kaydı tutulmaz, liste siparişlerden o anda toplanır.
 * Web müşterisi telefonundan tanınır. Pazaryeri telefon ve e-posta vermediği için aynı kanalda ad + il + ilçe eşleşmesi
 * kullanılır; bu yüzden pazaryeri satırı "aynı isimli kişiler" olabilir (ekranda yazılır). Satış tanımı kanalOzeti ile aynıdır.
 */
import type { Siparis } from './sema';
import { satisMi, satisTutari, testKaydiMi, type PazaryeriSiparisi } from './pazaryeri';
import { onayliSatis } from './yonetimRapor';


export type Musteri = {
  anahtar: string; ad: string; kanal: 'web' | 'trendyol' | 'hepsiburada'; telefon?: string; eposta?: string; konum: string;
  /** Satış sayılan sipariş adedi ve tutarı (kuruş) */
  siparis: number; tutar: number;
  /** İptal, iade ya da teslim edilemeyen sipariş */
  donen: number;
  ilk: string; son: string; sonNo: string; sonHref: string; sonUrun: string;
};

const sade = (v?: string) => (v ?? '').toLocaleLowerCase('tr').replace(/\s+/g, ' ').trim();

export function musteriListesi(web: Siparis[], pazar: PazaryeriSiparisi[]): Musteri[] {
  const m = new Map<string, Musteri>();
  const ekle = (k: Omit<Musteri, 'siparis' | 'tutar' | 'donen' | 'ilk' | 'son'> & { tarih: string; satis: boolean; kurus: number; dondu: boolean }) => {
    const { tarih, satis, kurus, dondu, ...kisi } = k;
    const x = m.get(k.anahtar) ?? { ...kisi, siparis: 0, tutar: 0, donen: 0, ilk: tarih, son: tarih };
    if (satis) { x.siparis++; x.tutar += kurus; }
    if (dondu) x.donen++;
    if (tarih < x.ilk) x.ilk = tarih;
    // Ad, konum ve iletişim en yeni siparişten gelir
    if (tarih >= x.son) Object.assign(x, kisi, { son: tarih, telefon: kisi.telefon ?? x.telefon, eposta: kisi.eposta ?? x.eposta });
    m.set(k.anahtar, x);
  };
  for (const s of web) {
    if (s.paytr?.test) continue;
    const satis = onayliSatis(s), dondu = s.durum === 'iptal' || s.gecmis.some((g) => g.islem === 'iade');
    if (!satis && !dondu) continue;
    const tel = s.musteri.tel.replace(/\D/g, '').slice(-10);
    ekle({ anahtar: 'web:' + (tel || sade(s.musteri.eposta) || sade(s.musteri.ad + ' ' + s.musteri.soyad)), kanal: 'web', ad: `${s.musteri.ad} ${s.musteri.soyad}`.trim(), telefon: s.musteri.tel, eposta: s.musteri.eposta,
      konum: [s.teslimat.ilce, s.teslimat.il].filter(Boolean).join(' / '), sonNo: s.no, sonHref: '/yonetim/siparisler/' + s.no, sonUrun: s.kalemler[0]?.ad ?? '', tarih: s.tarih, satis, kurus: satis ? s.toplam * 100 : 0, dondu });
  }
  for (const s of pazar) {
    if (testKaydiMi(s) || !s.musteri) continue;
    const satis = satisMi(s), dondu = ['iptal', 'iade', 'teslim-edilemedi'].includes(s.durum);
    if (!satis && !dondu) continue;
    ekle({ anahtar: [s.kanal, sade(s.musteri), sade(s.il), sade(s.ilce)].join(':'), kanal: s.kanal, ad: s.musteri, konum: [s.ilce, s.il].filter(Boolean).join(' / '),
      sonNo: s.siparisNo, sonHref: '/yonetim/siparisler/pazaryeri/' + encodeURIComponent(s.id), sonUrun: s.kalemler[0]?.ad ?? '', tarih: s.tarih, satis, kurus: satis ? satisTutari(s) : 0, dondu });
  }
  return [...m.values()];
}
