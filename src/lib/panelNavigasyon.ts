// Panel menüsü ve finans sekmeleri aynı ekran adreslerini kullanır.
export const hbHesaplayiciYolu = '/yonetim/fiyatlar/hepsiburada/hesaplayici';
export const koliBelgeleriYolu = '/yonetim/siparisler/hazirlik/belgeler';

export const finansMenusu = [
  ['ozet', 'Finans Özeti', '/yonetim/finans'],
  ['karlilik', 'Satış ve Kârlılık', '/yonetim/finans/karlilik'],
  ['cetele', 'Günlük Çetele', '/yonetim/finans/cetele'],
  ['hakedis', 'Hakediş ve Tahsilat', '/yonetim/finans/hakedis'],
  ['alis', 'Alış Faturaları ve Cari', '/yonetim/finans/alis'],
  ['faturalar', 'Satış Faturaları', '/yonetim/finans/faturalar'],
  ['vergi', 'Vergi ve Raporlar', '/yonetim/finans/vergi'],
] as const;

export const finansAraclari = [
  ['giderler', 'Gider Kayıtları', '/yonetim/finans?sekme=giderler'],
  ['raporlar', 'Muhasebe Dosyaları', '/yonetim/finans?sekme=raporlar'],
] as const;

export function finansAnaSekme(aktif: string) {
  if (aktif === 'giderler') return 'cetele';
  if (aktif === 'trendyol' || aktif === 'hepsiburada') return 'hakedis';
  if (aktif === 'raporlar') return 'vergi';
  return aktif;
}
