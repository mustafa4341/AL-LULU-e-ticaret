/**
 * Ctrl K penceresinin canlı araması: sipariş, ürün, fatura ve müşteri (yalnız okur). Aynı sayı hem barkod hem fatura no ise ikisi ayrı başlıkta çıkar. Oturum denetimi ara katmandadır (/yonetim/*);
 * muhasebeci rolü bu adrese giremez. Yanıt önbelleğe alınmaz. Kaynaklardan biri okunamazsa "kayıt yok" denmez, eksik yazılır.
 */
import type { APIRoute } from 'astro';
import { magazaOku, siparisleriOku } from '../../lib/depo';
import { faturaAsamasi } from '../../lib/faturaAsama';
import { finansPara } from '../../lib/finans';
import { finansOku } from '../../lib/finansDepo';
import { musteriListesi } from '../../lib/musteriler';
import { YOL } from '../../lib/panelNavigasyon';
import { KANALLAR, PY_DURUM_ADLARI, kurusTL } from '../../lib/pazaryeri';
import { pazaryeriSiparisleriOku } from '../../lib/pazaryeriDepo';
import { SIPARIS_DURUM_ADLARI } from '../../lib/sema';
import { urunGtin } from '../../lib/urunKimlik';
import { formatTL } from '../../lib/fiyat';

const kucuk = (v: string) => v.toLocaleLowerCase('tr-TR').replace(/\s+/g, ' ').trim();

export const GET: APIRoute = async ({ url }) => {
  const q = kucuk(url.searchParams.get('q') ?? '').slice(0, 80);
  const basliklar = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
  if (q.length < 2) return new Response(JSON.stringify({ sonuclar: [] }), { headers: basliklar });
  const rakam = q.replace(/\D/g, '');
  const eksikler: string[] = [];
  const [magaza, web, pazar, finans] = await Promise.all([
    magazaOku().catch(() => { eksikler.push('ürünler'); return undefined; }),
    siparisleriOku().catch(() => { eksikler.push('web siparişleri'); return []; }),
    pazaryeriSiparisleriOku().catch(() => { eksikler.push('pazaryeri siparişleri'); return []; }),
    finansOku().catch(() => { eksikler.push('faturalar'); return undefined; }),
  ]);
  const uyar = (...alan: (string | undefined)[]) => { const m = kucuk(alan.filter(Boolean).join(' ')); return m.includes(q) || (rakam.length >= 4 && m.replace(/\D/g, '').includes(rakam)); };
  const siparisler = [
    ...web.filter((s) => uyar(s.no, s.musteri.ad + ' ' + s.musteri.soyad, s.musteri.tel, s.musteri.eposta, s.kargoTakip, ...s.kalemler.map((k) => k.ad)))
      .map((s) => ({ t: s.tarih, baslik: s.no, alt: `Web · ${s.musteri.ad} ${s.musteri.soyad} · ${SIPARIS_DURUM_ADLARI[s.durum]} · ${formatTL(s.toplam)}`, href: '/yonetim/siparisler?durum=tumu&sec=' + encodeURIComponent('web:' + s.no) })),
    ...pazar.filter((s) => uyar(s.siparisNo, s.paketNo, s.musteri, s.kargoTakip, ...s.kalemler.map((k) => k.ad)))
      .map((s) => ({ t: s.tarih, baslik: s.siparisNo, alt: `${KANALLAR[s.kanal]} · ${s.musteri ?? ''} · ${PY_DURUM_ADLARI[s.durum]} · ${kurusTL(s.toplam)}`, href: '/yonetim/siparisler?durum=tumu&sec=' + encodeURIComponent(s.id) })),
  ].sort((a, b) => b.t.localeCompare(a.t)).slice(0, 5).map(({ t: _t, ...s }) => ({ tur: 'Siparişler', ikon: 'sepet', ...s }));
  const urunler = (magaza?.urunler ?? []).filter((u) => uyar(u.ad, u.kisaAd, u.marka, u.sku, urunGtin(u))).slice(0, 5)
    .map((u) => ({ tur: 'Ürünler', ikon: 'kutu', baslik: `${u.marka} ${u.kisaAd}`, alt: `Depoda ${u.stok} adet · ${formatTL(u.fiyat)}`, href: '/yonetim/urunler/' + u.id, gorsel: u.gorseller[0]?.src }));
  const faturalar = (finans?.faturalar ?? []).filter((f) => uyar(f.no, f.siparisNo, f.alici, f.paketNo, f.ettn)).sort((a, b) => b.olusturma.localeCompare(a.olusturma)).slice(0, 4)
    .map((f) => ({ tur: 'Faturalar', ikon: 'fatura', baslik: f.no, alt: `${f.kanal === 'web' ? 'Web' : KANALLAR[f.kanal]} ${f.siparisNo} · ${f.alici} · ${finansPara(f.toplam)} · ${faturaAsamasi(f).ad}`, href: '/yonetim/finans/faturalar?sec=' + encodeURIComponent(f.kanal + ':' + f.kayit) + '#secili' }));
  const musteriler = musteriListesi(web, pazar).filter((m) => uyar(m.ad, m.telefon, m.eposta)).sort((a, b) => b.siparis - a.siparis).slice(0, 3)
    .map((m) => ({ tur: 'Müşteriler', ikon: 'kullanici', baslik: m.ad, alt: `${m.siparis} sipariş · ${kurusTL(m.tutar)} · ${m.konum}`, href: YOL.musteriler + '?q=' + encodeURIComponent(m.telefon ?? m.ad) }));
  return new Response(JSON.stringify({ sonuclar: [...siparisler, ...urunler, ...faturalar, ...musteriler], ...(eksikler.length ? { eksik: `Şu an okunamadı: ${eksikler.join(', ')}. Sonuçlar eksik olabilir.` } : {}) }), { headers: basliklar });
};
