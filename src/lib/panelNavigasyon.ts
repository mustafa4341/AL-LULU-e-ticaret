/**
 * Yönetim panelinin TEK menü ve işlev sahipliği tanımı (QA-03 uygulama aşaması, 03.12.2026).
 * Yan menü, telefon bölüm seçici, konum çubuğu ve eski adres yönlendirmeleri buradan beslenir; başka yerde menü tanımlanmaz.
 * Kural: her işlemin tek asıl ekranı vardır, diğer ekranlar o ekrana filtreli kısayol verir.
 */
export const hbHesaplayiciYolu = '/yonetim/fiyatlar/hepsiburada/hesaplayici';
export const koliBelgeleriYolu = '/yonetim/siparisler/hazirlik/belgeler';

export const YOL = {
  isMerkezi: '/yonetim',
  siparisler: '/yonetim/siparisler',
  hazirlik: '/yonetim/siparisler/hazirlik',
  iadeler: '/yonetim/siparisler/iadeler',
  sorular: '/yonetim/siparisler/sorular',
  urunler: '/yonetim/urunler',
  stok: '/yonetim/urunler/stok',
  fiyatlar: '/yonetim/fiyatlar',
  fiyatKurallari: '/yonetim/fiyatlar/kurallar',
  kanallar: '/yonetim/kanallar',
  eslestirme: '/yonetim/kanallar/eslestirme',
  ilanlar: '/yonetim/kanallar/ilanlar',
  tyIlanlar: '/yonetim/kanallar/ilanlar/trendyol',
  hbIlanlar: '/yonetim/kanallar/ilanlar/hepsiburada',
  tyYeniIlan: '/yonetim/kanallar/ilanlar/yeni/trendyol',
  hbYeniIlan: '/yonetim/kanallar/ilanlar/yeni/hepsiburada',
  senkron: '/yonetim/kanallar/senkron',
  finans: '/yonetim/finans',
  karlilik: '/yonetim/finans/karlilik',
  cetele: '/yonetim/finans/cetele',
  hakedis: '/yonetim/finans/hakedis',
  alis: '/yonetim/finans/alis',
  maliyetGecmisi: '/yonetim/finans/maliyet-gecmisi',
  giderler: '/yonetim/finans/giderler',
  faturalar: '/yonetim/finans/faturalar',
  vergi: '/yonetim/finans/vergi',
  raporlar: '/yonetim/finans/raporlar',
  ayarlar: '/yonetim/ayarlar',
  servisKontrol: '/yonetim/servis-kontrol',
} as const;

export type MenuBolumu = 'ozet' | 'siparisler' | 'urunler' | 'kanallar' | 'finans' | 'site' | 'ayarlar';
export type AltSayfa = {
  ad: string;
  adres: string;
  /** Bu adresle başlayan sayfalar da bu başlığa aittir (ayrıntı sayfaları) */
  kapsar?: readonly string[];
};

export const ANA_MENU: readonly { id: MenuBolumu; ad: string; adres: string; mobil?: string }[] = [
  { id: 'ozet', ad: 'İş Merkezi', adres: YOL.isMerkezi, mobil: 'İşler' },
  { id: 'siparisler', ad: 'Siparişler', adres: YOL.siparisler, mobil: 'Siparişler' },
  { id: 'urunler', ad: 'Ürün ve Stok', adres: YOL.urunler, mobil: 'Ürünler' },
  { id: 'kanallar', ad: 'Satış Kanalları', adres: YOL.kanallar, mobil: 'Kanallar' },
  { id: 'finans', ad: 'Finans ve Belgeler', adres: YOL.finans },
  { id: 'site', ad: 'Mağaza Görünümü', adres: '/yonetim/site-duzeni' },
  { id: 'ayarlar', ad: 'Ayarlar', adres: YOL.ayarlar },
];

export const ALT_MENU: Readonly<Record<MenuBolumu, readonly AltSayfa[]>> = {
  ozet: [],
  siparisler: [
    { ad: 'Tüm siparişler', adres: YOL.siparisler, kapsar: [YOL.siparisler + '/'] },
    { ad: 'Paketleme ve kargo', adres: YOL.hazirlik, kapsar: [YOL.hazirlik + '/'] },
    { ad: 'İade ve iptaller', adres: YOL.iadeler },
    { ad: 'Müşteri soruları', adres: YOL.sorular },
  ],
  urunler: [
    { ad: 'Tüm ürünler', adres: YOL.urunler, kapsar: [YOL.urunler + '/'] },
    { ad: 'Yeni ürün', adres: '/yonetim/urunler/yeni' },
    { ad: 'Taslaklar', adres: '/yonetim/urunler?filtre=taslak' },
    { ad: 'Stok hareketleri', adres: YOL.stok },
    { ad: 'Fiyatlandırma', adres: YOL.fiyatlar, kapsar: [YOL.fiyatlar + '/'] },
    { ad: 'Sanal setler', adres: '/yonetim/setler' },
    { ad: 'Kategoriler', adres: '/yonetim/kategoriler' },
    { ad: 'Toplu işlemler', adres: '/yonetim/urunler/toplu' },
  ],
  kanallar: [
    { ad: 'Kanal durumu', adres: YOL.kanallar },
    { ad: 'Ürün eşleştirme', adres: YOL.eslestirme },
    { ad: 'İlan yönetimi', adres: YOL.ilanlar, kapsar: [YOL.ilanlar + '/'] },
    { ad: 'Senkronizasyon ve hatalar', adres: YOL.senkron },
  ],
  finans: [
    { ad: 'Finans özeti', adres: YOL.finans },
    { ad: 'Satış ve kârlılık', adres: YOL.karlilik },
    { ad: 'Günlük çetele', adres: YOL.cetele },
    { ad: 'Hakediş ve mutabakat', adres: YOL.hakedis },
    { ad: 'Alış ve tedarikçiler', adres: YOL.alis, kapsar: [YOL.maliyetGecmisi] },
    { ad: 'Giderler', adres: YOL.giderler },
    { ad: 'Faturalar', adres: YOL.faturalar },
    { ad: 'Vergiler', adres: YOL.vergi },
    { ad: 'Muhasebe raporları', adres: YOL.raporlar },
  ],
  site: [
    { ad: 'Ana sayfa düzeni', adres: '/yonetim/site-duzeni' },
    { ad: 'Kampanya ve duyurular', adres: '/yonetim/site-duzeni?bolum=duyuru' },
    { ad: 'Fiyat ve rozet sunumu', adres: '/yonetim/fiyat-onizleme' },
    { ad: 'Müşteri değerlendirmeleri', adres: '/yonetim/yorumlar' },
    { ad: 'Sık sorulan sorular', adres: '/yonetim/site-duzeni?bolum=sss' },
    { ad: 'İletişim, SEO ve metinler', adres: '/yonetim/site-duzeni?bolum=iletisim' },
    { ad: 'Bakım sayfası', adres: '/yonetim/site-duzeni?bolum=tadilat' },
  ],
  ayarlar: [
    { ad: 'Şirket ve yasal bilgiler', adres: YOL.ayarlar },
    { ad: 'Kargo ve teslimat', adres: YOL.ayarlar + '?bolum=kargo' },
    { ad: 'Bildirimler', adres: YOL.ayarlar + '?bolum=bildirim' },
    { ad: 'Kullanıcı ve güvenlik', adres: YOL.ayarlar + '?bolum=guvenlik' },
    { ad: 'Sistem ve yedek', adres: YOL.ayarlar + '?bolum=sistem' },
    { ad: 'Servis kontrolü', adres: YOL.servisKontrol },
  ],
};

/** Bulunulan adresin menü bölümü ve alt sayfası. Önce tam adres (sorgu dahil), sonra ayrıntı sayfası kapsamı (en uzun eşleşme). */
export function panelKonumu(url: URL): { bolum?: MenuBolumu; alt?: AltSayfa } {
  const yol = url.pathname.replace(/\/$/, '') || '/';
  const tumu = (Object.keys(ALT_MENU) as MenuBolumu[]).flatMap((bolum) => ALT_MENU[bolum].map((alt) => ({ bolum, alt })));
  const uyar = (adres: string) => {
    const [p, q] = adres.split('?');
    if (p !== yol) return false;
    return !q || [...new URLSearchParams(q)].every(([k, v]) => url.searchParams.get(k) === v);
  };
  const tam = tumu.filter((x) => uyar(x.alt.adres)).sort((a, b) => b.alt.adres.length - a.alt.adres.length)[0];
  if (tam) return tam;
  const kapsam = tumu.flatMap((x) => (x.alt.kapsar ?? []).filter((k) => yol === k || yol.startsWith(k.endsWith('/') ? k : k + '/')).map((k) => ({ ...x, n: k.length })))
    .sort((a, b) => b.n - a.n)[0];
  if (kapsam) return { bolum: kapsam.bolum, alt: kapsam.alt };
  return { bolum: ANA_MENU.find((m) => m.adres === yol)?.id };
}

/* ───────────── Eski adresler ───────────── */

const HB_HESAP_ALANLARI = ['urun', 'fiyat', 'kategori', 'oran', 'desi', 'kdv', 'maliyet', 'hedef'];
const kanalAdi = (v: string | null) => (v === 'trendyol' || v === 'hepsiburada' ? v : undefined);
const adres = (yol: string, q: URLSearchParams, silinecek: string[] = [], ek: Record<string, string> = {}) => {
  const p = new URLSearchParams(q);
  for (const k of silinecek) p.delete(k);
  for (const [k, v] of Object.entries(ek)) p.set(k, v);
  return p.size ? yol + '?' + p : yol;
};

/**
 * Taşınan ekranların eski adresi → yeni adresi (yoksa undefined). Ara katman GET isteğini 302, form gönderimini 307 ile
 * (gövdesi korunarak) yeni ekrana iletir; kayıtlı yer imleri ve açık kalmış eski formlar çalışmaya devam eder.
 */
export function eskiAdres(url: URL): string | undefined {
  const q = url.searchParams;
  switch (url.pathname.replace(/\/$/, '')) {
    case '/yonetim/siparisler/kanallar': {
      const eslestirme = kanalAdi(q.get('eslestirme'));
      const gorunum = q.get('gorunum');
      if (q.has('ilanlar')) return YOL.tyIlanlar;
      if (gorunum === 'fiyatlar') return adres(YOL.fiyatKurallari, q, ['gorunum']);
      if (eslestirme) return adres(YOL.eslestirme, q, ['eslestirme', 'gorunum'], { kanal: eslestirme });
      if (gorunum === 'eslestirme') return adres(YOL.eslestirme, q, ['gorunum']);
      const kanal = kanalAdi(gorunum);
      if (kanal && q.has('filtre')) return adres(YOL.eslestirme, q, ['gorunum'], { kanal });
      return adres(YOL.kanallar, q, ['gorunum'], kanal ? { kanal } : {});
    }
    case '/yonetim/siparisler/trendyol-ilanlar': return adres(YOL.tyIlanlar, q);
    case '/yonetim/siparisler/hepsiburada-ilanlar': return adres(YOL.hbIlanlar, q);
    case '/yonetim/siparisler/trendyol-urunler': return adres(YOL.tyYeniIlan, q);
    case '/yonetim/siparisler/hepsiburada-urunler': return adres(YOL.hbYeniIlan, q);
    case '/yonetim/siparisler/trendyol-iade-soru': return adres(YOL.iadeler, q, [], { kanal: 'trendyol' });
    case '/yonetim/siparisler/hepsiburada-iade-soru': return adres(YOL.iadeler, q, [], { kanal: 'hepsiburada' });
    case '/yonetim/finans': {
      const sekme = q.get('sekme');
      if (sekme === 'giderler') return adres(YOL.giderler, q, ['sekme']);
      if (sekme === 'raporlar') return adres(YOL.raporlar, q, ['sekme']);
      if (sekme === 'vergi') return adres(YOL.vergi, q, ['sekme']);
      if (sekme === 'belgeler') return adres(koliBelgeleriYolu, q, ['sekme']);
      if (sekme === 'trendyol') return adres(YOL.hakedis, q, ['sekme'], { kanal: 'trendyol' });
      return undefined;
    }
    case '/yonetim/finans/hepsiburada':
      return HB_HESAP_ALANLARI.some((k) => q.has(k)) ? adres(hbHesaplayiciYolu, q) : adres(YOL.hakedis, q, [], { kanal: 'hepsiburada' });
    case '/yonetim/site-duzeni': return q.get('bolum') === 'kargo' ? YOL.ayarlar + '?bolum=kargo' : undefined;
    default: return undefined;
  }
}
