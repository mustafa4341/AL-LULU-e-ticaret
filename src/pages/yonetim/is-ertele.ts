import type { APIRoute } from 'astro';
import { supabaseDurumu } from '../../lib/depo';
import { gunlukKanitiTemizle } from '../../lib/otomasyonGunlukSema';
import { envanterAyarlariGuncelle, envanterAyarlariOku } from '../../lib/pazaryeriDepo';

const json = (veri: unknown, status = 200) =>
  new Response(JSON.stringify(veri), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });

export const GET: APIRoute = async ({ locals }) => {
  if (!locals.yonetici) return json({ tamam: false, hata: 'Bu işlem için yönetici yetkisi gerekli.' }, 403);
  const ayar = await envanterAyarlariOku();
  const simdi = Date.now();
  const aktif = (ayar.isErtelemeleri ?? []).filter(
    (x) => x.durum === 'aktif' && Number.isFinite(Date.parse(x.geriDonusZamani)) && Date.parse(x.geriDonusZamani) > simdi,
  );
  return json({ tamam: true, aktif });
};

export const POST: APIRoute = async ({ request, locals }) => {
  if (!locals.yonetici) return json({ tamam: false, hata: 'Bu işlem için yönetici yetkisi gerekli.' }, 403);
  let govde: Record<string, unknown> = {};
  try {
    govde = (await request.json()) as Record<string, unknown>;
  } catch {
    return json({ tamam: false, hata: 'Geçersiz istek gövdesi.' }, 400);
  }
  if (!govde || typeof govde !== 'object') return json({ tamam: false }, 400);
  const eylem = typeof govde.eylem === 'string' ? govde.eylem : '';
  const gorevAnahtari = typeof govde.gorevAnahtari === 'string' ? govde.gorevAnahtari.trim().slice(0, 200) : '';
  if (!gorevAnahtari) return json({ tamam: false, hata: 'Görev anahtarı eksik.' }, 400);

  if (!['ertele', 'geri-al'].includes(eylem)) return json({ tamam: false }, 400);
  if (eylem === 'ertele' && (!Number.isSafeInteger(govde.bitis) || Number(govde.bitis) <= Date.now() || Number(govde.bitis) > Date.now() + 30 * 86_400_000)) return json({ tamam: false }, 400);
  if (supabaseDurumu() === 'hata') return json({ tamam: false }, 503);
  if (supabaseDurumu() === 'yerel') {
    return json({ tamam: true, yerel: true, aktif: [] });
  }

  const simdi = Date.now();
  const simdiIso = new Date(simdi).toISOString();
  try {
    const guncel = await envanterAyarlariGuncelle((ayar) => {
      const mevcut = (ayar.isErtelemeleri ?? []).filter((x) => {
        const bitis = Date.parse(x.geriDonusZamani);
        return x.durum === 'aktif' && Number.isFinite(bitis) && bitis > simdi;
      });
      if (eylem === 'geri-al') {
        ayar.isErtelemeleri = mevcut.filter((x) => x.gorevAnahtari !== gorevAnahtari);
        return;
      }
      if (eylem === 'ertele') {
        const bitisMs = Number(govde.bitis);
        if (!Number.isFinite(bitisMs) || bitisMs <= simdi || bitisMs > simdi + 30 * 86_400_000) {
          throw new Error('Geçerli bir geri dönüş zamanı seçin.');
        }
        // KVKK maskelemesi: erteleme nedeninde telefon, e-posta veya TCKN varsa temizlenir
        const temiz = gunlukKanitiTemizle({
          is_ad: typeof govde.ad === 'string' ? govde.ad.trim().slice(0, 200) : gorevAnahtari,
          aciklama_neden: typeof govde.neden === 'string' ? govde.neden.trim().slice(0, 160) : 'Daha sonra incelenecek',
        });
        const kalanlar = mevcut.filter((x) => x.gorevAnahtari !== gorevAnahtari);
        kalanlar.push({
          id: 'ert-' + simdi.toString(36) + '-' + Math.random().toString(36).slice(2, 6),
          gorevAnahtari,
          ad: String(temiz.is_ad || gorevAnahtari).slice(0, 200),
          erteleyen: locals.rol ?? 'yonetici',
          neden: String(temiz.aciklama_neden || 'Daha sonra incelenecek').slice(0, 160),
          ertelemeTarihi: simdiIso,
          geriDonusZamani: new Date(bitisMs).toISOString(),
          durum: 'aktif',
        });
        ayar.isErtelemeleri = kalanlar.slice(-200);
        return;
      }
      throw new Error('Tanınmayan erteleme işlemi.');
    });
    return json({ tamam: true, aktif: guncel.isErtelemeleri });
  } catch (e) {
    return json({ tamam: false, hata: e instanceof Error ? e.message : 'Erteleme kaydedilemedi.' }, 400);
  }
};
