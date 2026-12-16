/**
 * Sipariş → Hakediş ve Banka Mutabakatı bağlantısı (Paket B · PB-05).
 * YALNIZ okur: kârı, hakedişi veya banka tahsilatını yeniden hesaplamaz ya da değiştirmez.
 * Mevcut finans kayıtlarını (`trendyol`, `hepsiburada`, `tahsilatlar`) ve `odemeEslesmeleri` sonucunu kullanarak
 * sipariş detayından ilgili dönem/kanal mutabakatına tek tıkla bağlamsal geçiş üretir.
 */
import { ESLESME_ADI, odemeEslesmeleri } from './bankaEslesme';
import { finansGunu, finansPara, type Finans } from './finans';
import { kanalOdemeBildirimleri } from './onMuhasebe';
import { YOL } from './panelNavigasyon';

export type SiparisHakedisKanal = 'web' | 'trendyol' | 'hepsiburada';

export type SiparisHakedisOzeti = {
  href: string;
  bankaHref: string;
  durumAd: string;
  durumTon: 'yesil' | 'mavi' | 'turuncu' | 'kirmizi' | 'gri';
  aciklama: string;
  donemBas: string;
  donemSon: string;
  /** Ekstrede bu sipariş bulunduysa kesinleşen tutar (kuruş) */
  ekstreHakedis?: number;
  /** Kanalın bu dönem penceresindeki ödeme bildirimi ve banka eşleşme özeti */
  bildirimOzeti?: string;
};

const gunKaydir = (gun: string, farkGun: number): string => {
  const t = new Date(`${gun}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + farkGun);
  return t.toISOString().slice(0, 10);
};

export function siparisHakedisBaglantisi(girdi: {
  kanal: SiparisHakedisKanal;
  tarih: string;
  siparisNo: string;
  paketNo?: string;
  iptalVeyaIade?: boolean;
  odemeOnayli?: boolean;
  finans?: Finans;
  bugun?: string;
}): SiparisHakedisOzeti {
  const bugun = girdi.bugun ?? finansGunu();
  const siparisGun = /^\d{4}-\d{2}-\d{2}/.test(girdi.tarih) ? girdi.tarih.slice(0, 10) : finansGunu(new Date(girdi.tarih));
  const donemBas = gunKaydir(siparisGun, -2);
  const otuzBesSonra = gunKaydir(siparisGun, 35);
  const donemSon = otuzBesSonra > bugun ? bugun : otuzBesSonra;

  const qs = new URLSearchParams({
    kanal: girdi.kanal,
    baslangic: donemBas,
    bitis: donemSon,
  }).toString();

  const href = `${YOL.hakedis}?${qs}`;
  const bankaHref = `${YOL.hakedis}?${qs}#${girdi.kanal === 'web' ? 'tahsilatlar' : 'odeme-eslesme'}`;

  if (girdi.iptalVeyaIade) {
    return {
      href,
      bankaHref,
      durumAd: 'İptal / iade mutabakatı',
      durumTon: 'gri',
      aciklama: 'İptal veya iade edilen siparişin kesinti/geri ödeme yansımasını hakediş ekranında kontrol edin.',
      donemBas,
      donemSon,
    };
  }

  if (girdi.kanal === 'web') {
    const tahsilatlar = (girdi.finans?.tahsilatlar ?? []).filter(
      (t) => t.kanal === 'web' && t.tarih >= donemBas && t.tarih <= donemSon,
    );
    if (girdi.odemeOnayli === false) {
      return {
        href,
        bankaHref,
        durumAd: 'Ödeme bekleniyor',
        durumTon: 'turuncu',
        aciklama: 'Ödeme onaylanmadan hakediş/tahsilat eşleşmesi oluşmaz.',
        donemBas,
        donemSon,
      };
    }
    return {
      href,
      bankaHref,
      durumAd: tahsilatlar.length > 0 ? 'Dönemde banka girişi var' : 'PayTR / banka izlemede',
      durumTon: tahsilatlar.length > 0 ? 'mavi' : 'gri',
      aciklama: tahsilatlar.length > 0
        ? `Bu döneme ait ${tahsilatlar.length} web/PayTR tahsilat kaydı bulunuyor; dekont eşlemesini Hakediş ekranından inceleyin.`
        : 'Web siparişinin PayTR blokaj ve banka transferini Hakediş ekranından takip edin.',
      donemBas,
      donemSon,
    };
  }

  if (!girdi.finans) {
    return {
      href,
      bankaHref,
      durumAd: 'Hakediş ekranında aç',
      durumTon: 'gri',
      aciklama: 'Kanal ekstresi ve banka eşleşmesini Hakediş ekranından inceleyin.',
      donemBas,
      donemSon,
    };
  }

  // Ekstre kaydında bu siparişi ara
  let ekstreHakedis: number | undefined;
  let ekstreBulundu = false;
  if (girdi.kanal === 'trendyol') {
    const ty = girdi.finans.trendyol.find((r) => r.id === girdi.siparisNo || (girdi.paketNo && r.id === girdi.paketNo));
    if (ty) {
      ekstreBulundu = true;
      ekstreHakedis = ty.banka ?? (ty.brut - ty.indirim - ty.iade - ty.komisyon - ty.hizmet - ty.kargo - ty.diger - (ty.stopaj ?? 0));
    }
  } else {
    const hbPerf = girdi.finans.hbPerformans.filter((r) => r.siparisNo === girdi.siparisNo);
    const hbKayitlar = girdi.finans.hepsiburada.filter((r) => r.siparisNo === girdi.siparisNo || (girdi.paketNo && r.paketNo === girdi.paketNo));
    if (hbPerf.length) {
      ekstreBulundu = true;
      ekstreHakedis = hbPerf.reduce((t, r) => t + r.hakedis, 0);
    } else if (hbKayitlar.length) {
      ekstreBulundu = true;
      ekstreHakedis = hbKayitlar.reduce((t, r) => t + (r.gelir ? r.net : -r.net), 0);
    }
  }

  // Dönem penceresindeki kanal ödeme bildirimi ve banka eşleşme durumunu oku
  const bildirimler = kanalOdemeBildirimleri(girdi.finans, '0001-01-01', '9999-12-31').filter((b) => b.kanal === girdi.kanal);
  const tumu = odemeEslesmeleri(bildirimler, girdi.finans.tahsilatlar.filter((t) => t.kanal === girdi.kanal));
  const pencereBildirimleri = tumu.satirlar.filter((o) => o.tarih >= siparisGun && o.tarih <= donemSon);
  const sonBildirim = pencereBildirimleri[0];

  const bildirimOzeti = sonBildirim
    ? `Dönem ödemesi ${sonBildirim.kimlik} (${finansPara(sonBildirim.tutar)}): ${ESLESME_ADI[sonBildirim.durum][0]}`
    : undefined;

  if (ekstreBulundu) {
    const bankaTamam = sonBildirim?.durum === 'eslesti';
    return {
      href,
      bankaHref,
      durumAd: bankaTamam ? 'Ekstrede · dönem ödemesi eşleşti' : 'Ekstrede kesinleşti',
      durumTon: bankaTamam ? 'yesil' : 'mavi',
      aciklama: bankaTamam
        ? `Sipariş kanal ekstresine işlendi. İlgili ödeme bildirimi bankada eşleşti; ayrıntı Hakediş ekranında.`
        : `Sipariş kanal ekstresinde görünüyor${ekstreHakedis !== undefined ? ` (${finansPara(ekstreHakedis)})` : ''}. Banka ödeme eşleşmesini Hakediş ekranından doğrulayın.`,
      donemBas,
      donemSon,
      ekstreHakedis,
      bildirimOzeti,
    };
  }

  return {
    href,
    bankaHref,
    durumAd: 'Ekstre bekleniyor',
    durumTon: 'turuncu',
    aciklama: 'Sipariş henüz kesinleşen kanal ekstresine düşmedi (genellikle teslimat ve onay sonrası ekstreye yansır).',
    donemBas,
    donemSon,
    bildirimOzeti,
  };
}
