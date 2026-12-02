/* Ana sayfa ürün vitrinleri — aynı ürünün sayfada defalarca görünmesini önler.
   • Büyük tanıtım (hero) ve setler sayılmaz: hero ürünü "İndirimdekiler"de de yer alabilir.
   • "İndirimdekiler / Fırsatlar" önceliklidir; diğer vitrinler (Öne çıkanlar, Çok satanlar, bütçe) orada
     görünen ürünleri ve birbirlerini tekrar etmez.
   • Tekrarlar çıkınca 2'den az ürün kalan ikincil vitrin gizlenir (tek ürünlük boş görünen bölüm olmaz).
   Ürünler siteden kalkmaz: her vitrinin "Tümünü gör" bağlantısı tam listeyi açar. */
import type { Katalog } from './katalog';
import type { Urun } from './sema';

export interface AnaSayfaListeleri {
  firsatlar: Urun[];
  oneCikanlar: Urun[];
  cokSatanlar: Urun[];
  butce: Urun[];
}

export const VITRIN_ADET = 4;
export const VITRIN_URUN_ID = 'fissler-vitaquick-premium-6l';
const IKINCIL_EN_AZ = 2;
const onbellek = new WeakMap<Katalog, AnaSayfaListeleri>();

/** İndirimli ürünler önce, ardından süreli fırsatlar (Firsatlar bölümüyle aynı sıra) */
export function firsatAdaylari(k: Katalog): Urun[] {
  return [...new Set([...k.indirimliUrunler(), ...k.firsatUrunleri()])];
}

export function anaSayfaListeleri(k: Katalog): AnaSayfaListeleri {
  const hazir = onbellek.get(k);
  if (hazir) return hazir;
  const bolumler = k.anaSayfa.bolumler;
  const gosterilen = new Set<string>();
  const al = (adaylar: Urun[], enAz: number): Urun[] => {
    const secim = adaylar.filter((u) => !gosterilen.has(u.id)).slice(0, VITRIN_ADET);
    if (secim.length < enAz) return [];
    secim.forEach((u) => gosterilen.add(u.id));
    return secim;
  };

  const firsatlar = bolumler.includes('firsatlar') ? al(firsatAdaylari(k), 1) : [];
  if (bolumler.includes('hero') && k.urunBul(VITRIN_URUN_ID)) gosterilen.add(VITRIN_URUN_ID);

  let oneCikanlar: Urun[] = [];
  let cokSatanlar: Urun[] = [];
  let butce: Urun[] = [];
  if (bolumler.includes('oneCikanlar')) {
    const cok = k.cokSatanUrunler().filter((u) => k.stoktaMi(u));
    const ucuz = k.butceUrunleri();
    // Kendi vitrinine girecek ürünleri "Öne çıkanlar" en sona bırakır; önce her kategoriden bir ürün
    const kendiVitrininde = new Set([...cok, ...ucuz].filter((u) => !gosterilen.has(u.id)).map((u) => u.id));
    const adaylar = k.oneCikanUrunler().filter((u) => k.stoktaMi(u) && !gosterilen.has(u.id));
    const cesitli: Urun[] = [];
    const kategoriler = new Set<string>();
    for (const u of adaylar) {
      const kategori = u.kategoriler[0];
      if (!kategori || kategoriler.has(kategori) || kendiVitrininde.has(u.id)) continue;
      kategoriler.add(kategori);
      cesitli.push(u);
    }
    const sirali = [
      ...cesitli,
      ...adaylar.filter((u) => !cesitli.includes(u) && !kendiVitrininde.has(u.id)),
      ...adaylar.filter((u) => kendiVitrininde.has(u.id)),
    ];
    oneCikanlar = al(sirali, IKINCIL_EN_AZ);
    cokSatanlar = al(cok, IKINCIL_EN_AZ);
    butce = al(ucuz, IKINCIL_EN_AZ);
  }

  const sonuc = { firsatlar, oneCikanlar, cokSatanlar, butce };
  onbellek.set(k, sonuc);
  return sonuc;
}
