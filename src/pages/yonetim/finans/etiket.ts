import { topluYanit, type CiktiDurumu } from '../../../lib/topluCikti';
import type { APIRoute } from 'astro';
import { magazaOku, siparisleriOku } from '../../../lib/depo';
import { dosyaYaniti } from '../../../lib/finansDisari';
import { barkod, pdfUret, type PdfSayfasi } from '../../../lib/finansPdf';
import { iadeEdildi } from '../../../lib/siparisAkisi';

export const GET: APIRoute = async ({ url }) => {
  const no = [...new Set(url.searchParams.getAll('no'))];
  const sku = url.searchParams.get('sku');
  const bicim = url.searchParams.get('bicim') === 'etiket' ? 'etiket' : 'a4';
  const tur = url.searchParams.get('tur');
  const rapor = !sku && url.searchParams.get('sonuc') === '1';
  const durumlar = new Map<string, CiktiDurumu>();
  const sayfalar: PdfSayfasi[] = [];
  if (sku) {
    const urun = (await magazaOku()).urunler.find((u) => u.sku === sku);
    if (!urun || !barkod(sku)) return new Response('Bu SKU için barkod oluşturulamadı.', { status: 422 });
    sayfalar.push({ baslik: 'Ürün SKU etiketi', satirlar: [{ metin: urun.marka + ' ' + urun.kisaAd }], barkodlar: [sku], etiket: 'Mağaza içi stok etiketi' });
  } else {
    if (no.length < 1 || no.length > 30) return new Response('1–30 sipariş seçin.', { status: 400 });
    const kayitlar = new Map((await siparisleriOku()).filter(s => !s.paytr?.test).map(s => [s.no,s]));
    const siparisler = no.flatMap(n => {
      const s = kayitlar.get(n);
      if (!s) durumlar.set(n, 'bulunamadi');
      else if (s.durum === 'iptal' || iadeEdildi(s)) durumlar.set(n, 'iptal');
      else { durumlar.set(n, 'hazir'); return [s]; }
      return [];
    });
    if (!rapor && durumlar.size !== siparisler.length) {
      if ([...durumlar.values()].includes('bulunamadi')) return new Response('Sipariş bulunamadı.', { status:404 });
      return new Response('İptal veya iade kaydı olan siparişler hazırlık etiketine eklenemez.', { status:409 });
    }
    if (!siparisler.length) return topluYanit(no, durumlar);
    if (tur === 'toplama') {
      const m = await magazaOku();
      const adetler = new Map<string, number>();
      for (const s of siparisler) for (const k of s.kalemler) {
        const parcalar = k.parcalar.length ? k.parcalar : [{ urunId: k.id, adet: 1 }];
        for (const p of parcalar) adetler.set(p.urunId, (adetler.get(p.urunId) ?? 0) + p.adet * k.adet);
      }
      sayfalar.push({
        baslik: 'Ürün Toplama Listesi', alt: siparisler.length + ' sipariş', etiket: 'Mağaza içi hazırlık listesi',
        satirlar: [...adetler].map(([id, adet]) => {
          const u = m.urunler.find((u) => u.id === id);
          return { metin: '□   ' + adet + ' × ' + (u?.kisaAd || id) + (u?.sku ? ' · ' + u.sku : '') };
        }),
      });
    } else {
      // Paketleyen kişi doğru ürünü ve doğru adresi etiketten görebilsin: açık adres, telefon ve ürün/SKU listesi (denetim AUD-023)
      for (const s of siparisler) sayfalar.push({
        baslik: 'Sipariş Hazırlık Etiketi', alt: s.no,
        satirlar: [
          { metin: s.musteri.ad + ' ' + s.musteri.soyad },
          { metin: s.teslimat.adres },
          { metin: s.teslimat.ilce + ' / ' + s.teslimat.il },
          { metin: 'Tel: ' + s.musteri.tel },
          { metin: '— Paket içeriği —' },
          ...s.kalemler.map((k) => ({ metin: '□ ' + k.adet + ' × ' + k.ad + (k.sku ? ' · ' + k.sku : '') })),
        ],
        barkodlar: [s.no], etiket: 'Mağaza içi etiket · Taşıma etiketi değildir.',
      });
    }
  }
  const veri = await pdfUret(sayfalar, tur === 'toplama' ? 'a4' : bicim);
  const cikti = dosyaYaniti(veri, 'application/pdf', tur === 'toplama' ? 'urun-toplama-listesi.pdf' : 'magaza-etiketi.pdf', true);
  return rapor ? topluYanit(no, durumlar, cikti) : cikti;
};
