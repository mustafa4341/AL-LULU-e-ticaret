import { evet, liste, metin, satirlar, sayi, sayiCoz } from './form';
import { takipBaglantisi } from './kargoTakip';
import { BOLUMLER, SOSYAL_ADLARI, SOSYAL_AGLAR, type Magaza } from './sema';

export const SITE_SEKMELERI: [string, string][] = [
  ['anasayfa', 'Ana Sayfa Düzeni'], ['duyuru', 'Kampanya ve Duyurular'], ['kargo', 'Kargo & Teslimat'],
  ['iletisim', 'İletişim, SEO ve Metinler'], ['sss', 'Sık Sorulan Sorular'], ['tadilat', 'Bakım Sayfası'],
];

export function kargoFormu(f: FormData, dogrula = true): Magaza['site']['kargo'] {
  const firma = metin(f, 'kargoFirma');
  const takipUrl = metin(f, 'takipUrl');
  const ucret = sayiCoz(metin(f, 'kargoUcret'));
  const ucretsizEsik = sayiCoz(metin(f, 'kargoEsik'));
  const kesimSaati = sayiCoz(metin(f, 'kesimSaati'));
  const min = sayiCoz(metin(f, 'teslimMin'));
  const max = sayiCoz(metin(f, 'teslimMax'));
  if (dogrula) {
    if (!firma || !takipBaglantisi(takipUrl, '123456789')) {
      throw new Error('Kargo firması ve {kod} içeren bir HTTPS takip bağlantısı girin.');
    }
    const uygun = (n: number | undefined): n is number => n !== undefined && n >= 0 && Number.isSafeInteger(n);
    if (!uygun(ucret) || !uygun(ucretsizEsik) || !uygun(kesimSaati) || !uygun(min) || !uygun(max)) {
      throw new Error('Kargo ücreti, ücretsiz kargo sınırı, kesim saati ve teslim sürelerini sıfır veya pozitif tam sayı olarak girin.');
    }
    if (kesimSaati > 23) throw new Error('Aynı gün kargo kesim saati 0 ile 23 arasında olmalı.');
    if (min > max) throw new Error('En kısa teslim süresi en uzun süreden büyük olamaz.');
  }
  return { firma, takipUrl, ucret: ucret ?? 0, ucretsizEsik: ucretsizEsik ?? 0, kesimSaati: kesimSaati ?? 14, teslimGun: [min ?? 1, max ?? 3] };
}

export function siteFormu(f: FormData, m: Magaza, bolumler: string[], onizleme = false) {
  const s = m.site;
  const a = m.anaSayfa;
  if (bolumler.includes('iletisim')) {
    if (f.has('seoBaslik')) s.seoBaslik = metin(f, 'seoBaslik');
    if (f.has('seoAciklama')) s.seoAciklama = metin(f, 'seoAciklama');
    const d = metin(f, 'telefon').replace(/\D/g, '').replace(/^90(?=\d{10}$)|^0(?=\d{10}$)/, '');
    const url = URL.parse(metin(f, 'url'));
    if (!onizleme && d.length !== 10) throw new Error('Telefon numarası alan koduyla birlikte 10 haneli olmalı.');
    if (!onizleme && !['https:', 'http:'].includes(url?.protocol ?? '')) throw new Error('Geçerli bir site adresi yazın.');
    if (d.length === 10) Object.assign(s, {
      telefon: '+90' + d, whatsapp: '90' + d,
      telefonGorunen: '0' + [d.slice(0, 3), d.slice(3, 6), d.slice(6, 8), d.slice(8)].join(' '),
    });
    Object.assign(s, {
      ad: metin(f, 'ad'), slogan: metin(f, 'slogan'), eposta: metin(f, 'eposta'), kurumsalEposta: metin(f, 'kurumsalEposta'),
      calismaSaatleri: metin(f, 'calismaSaatleri'),
    });
    if (url && ['https:', 'http:'].includes(url.protocol)) s.url = metin(f, 'url');
    // Sosyal medya: boş bırakılabilir; yazıldıysa https ile başlayan tam adres olmalı ("instagram.com/x" → https:// eklenir)
    const sosyal = { ...s.sosyal };
    for (const ag of SOSYAL_AGLAR) {
      if (!f.has('sosyal_' + ag)) continue;
      let v = metin(f, 'sosyal_' + ag).replace(/^http:\/\//i, 'https://');
      if (v && !/^https:\/\//i.test(v)) v = 'https://' + v.replace(/^\/+/, '');
      if (v && !URL.canParse(v)) {
        if (!onizleme) throw new Error(`${SOSYAL_ADLARI[ag]} adresi geçersiz. Tam profil adresini yapıştırın (ör. https://www.instagram.com/alluluhome).`);
        continue;
      }
      sosyal[ag] = v.slice(0, 300);
    }
    s.sosyal = sosyal;
  }
  if (bolumler.includes('duyuru')) {
    s.duyurular = satirlar(f, 'duyurular');
    if (f.has('vitrinUrun')) {
      const urunId = metin(f, 'vitrinUrun');
      const metni = metin(f, 'vitrinMetin');
      const baslangic = metin(f, 'vitrinBaslangic');
      const bitis = metin(f, 'vitrinBitis');
      if (urunId) {
        const onceki = s.vitrinDuyurusu;
        const ayni = onceki?.urunId === urunId && onceki.metin === metni && onceki.baslangic === baslangic && onceki.bitis === bitis;
        s.vitrinDuyurusu = { urunId, metin: metni, baslangic, bitis };
        if (!onizleme && !ayni) {
          if (!m.urunler.some((u) => u.id === urunId && u.durum === 'yayinda' && u.gorseller.length)) throw new Error('Kampanya için görseli olan, yayındaki bir ürün seçin.');
          if (!metni || !baslangic || !bitis || bitis < baslangic) throw new Error('Kampanya metnini ve geçerli bir başlangıç ve bitiş aralığını girin.');
        }
      } else delete s.vitrinDuyurusu;
    }
    s.indirimReferansGun = sayi(f, 'indirimReferansGun', 30);
    s.cokSatanEsik = sayi(f, 'cokSatanEsik', 10);
    s.fiyatSunumu = (['sade', 'kampanya', 'dengeli'] as const).find((x) => x === metin(f, 'fiyatSunumu')) ?? 'dengeli';
    const taksit = sayi(f, 'taksit');
    s.taksit = { pesinFiyatinaTaksit: taksit >= 2 ? taksit : null, genelMetin: metin(f, 'taksitMetin') };
  }
  // Önceki düzenleyicilerin açık kopyaları eski alanlarla gönderilebilir.
  if (bolumler.includes('kargo') && f.has('kargoFirma')) s.kargo = kargoFormu(f, !onizleme);
  if (bolumler.includes('anasayfa')) {
    const sira = liste(f, 'bolum_sira').map(Number);
    const acik = new Set(liste(f, 'bolum'));
    const kodlar = liste(f, 'bolum_kod');
    a.bolumler = BOLUMLER.filter((b) => acik.has(b))
      .sort((x, y) => (sira[kodlar.indexOf(x)] ?? 0) - (sira[kodlar.indexOf(y)] ?? 0));
    const urunId = metin(f, 'heroUrun');
    if (!onizleme && a.bolumler.includes('hero') && urunId !== a.hero.urunId &&
      !m.urunler.some((u) => u.id === urunId && u.durum === 'yayinda')) {
      throw new Error('Ana sayfa vitrini için yayında olan bir ürün seçin.');
    }
    a.hero = {
      urunId, ustBaslik: metin(f, 'heroUst'), baslik: metin(f, 'heroBaslik'),
      altBaslik: metin(f, 'heroAlt'), maddeler: satirlar(f, 'heroMaddeler').slice(0, 3),
    };
    a.oneCikanlarBaslik = metin(f, 'oneCikanlarBaslik');
    a.setlerBaslik = metin(f, 'setlerBaslik');
  }
  if (bolumler.includes('sss')) {
    const cevaplar = liste(f, 'sss_cevap');
    const durumlar = liste(f, 'sss_durum');
    a.sss = liste(f, 'sss_soru').flatMap((soru, i) => {
      const cevap = cevaplar[i];
      if (!soru && !cevap) return [];
      if (!onizleme && (!soru || !cevap)) throw new Error('Her soru için soru ve yanıt alanlarını doldurun.');
      return [{ soru, cevap, ...(durumlar[i] === 'gizli' ? { gizli: true } : {}) }];
    });
  }
  if (bolumler.includes('tadilat')) {
    Object.assign(s.tadilat, {
      baslik: metin(f, 'tadilat_baslik') || 'Sitemiz kısa süreliğine bakımda',
      aciklama: metin(f, 'tadilat_aciklama') || 'Sizlere daha iyi hizmet verebilmek için mağazamızı güncelliyoruz.',
      tahminiSure: metin(f, 'tadilat_sure'), whatsappGoster: evet(f, 'tadilat_wa'), siparisTakipAcik: evet(f, 'tadilat_takip'),
    });
  }
}
export const bosYasalBilgi = (v: string) => !v.trim() || /^\[.*\]$/.test(v.trim()) || /^[—-]+$/.test(v.trim());
