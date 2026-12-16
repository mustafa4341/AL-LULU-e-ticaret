-- ============================================================================
-- AL LULU HOME · Kalıcı otomasyon çalışma günlüğü (15.12.2026 bölüm 7.8 · taslak 002'nin yalnız günlük kısmı)
-- DURUM: CANLI VERİTABANINA KULLANICI ONAYI OLMADAN UYGULANMAZ. Uygulanmazsa panel eski hâliyle çalışır:
--        yazıcı (src/lib/otomasyonGunlugu.ts) tablo yoksa sessizce atlar, Otomasyon Merkezi "tablo yok" notu gösterir.
-- KVKK: kaynak_kaniti ve hata_ozeti alanlarına müşteri adı, telefon, e-posta, adres, TCKN/VKN, IBAN yazılmaz
--       (gunlukKanitiTemizle). Yalnız kimlik, durum kodu ve sayı tutulur.
-- Büyüme: 5 dk zamanlayıcı ≈ günde ~300 satır; 90 gün ≈ 27.000 satır ≈ 25 MB (indeksler dahil).
-- İş Merkezi kalıcı ertelemesi (taslak 002'nin ikinci tablosu) bu dosyada YOKTUR; ayrı onay gerektirir.
-- ============================================================================
BEGIN;

CREATE TABLE IF NOT EXISTS public.otomasyon_calisma_gunlugu (
  islem_id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  otomasyon_id          text NOT NULL CHECK (length(otomasyon_id) BETWEEN 1 AND 60),
  tetikleyici           text NOT NULL CHECK (tetikleyici IN ('zamanlayici', 'webhook', 'olay', 'manuel')),
  baslangic             timestamptz NOT NULL DEFAULT now(),
  bitis                 timestamptz,
  etkilenen_kayitlar    integer NOT NULL DEFAULT 0 CHECK (etkilenen_kayitlar >= 0),
  basarili_sayi         integer NOT NULL DEFAULT 0 CHECK (basarili_sayi >= 0),
  hatali_sayi           integer NOT NULL DEFAULT 0 CHECK (hatali_sayi >= 0),
  yeniden_deneme_sayisi integer NOT NULL DEFAULT 0 CHECK (yeniden_deneme_sayisi >= 0),
  sonuc                 text NOT NULL CHECK (sonuc IN ('basarili', 'kismi-basari', 'gecici-hata', 'kalici-hata', 'belirsiz', 'atlandi')),
  hata_ozeti            text CHECK (hata_ozeti IS NULL OR length(hata_ozeti) <= 300),
  kaynak_kaniti         jsonb NOT NULL DEFAULT '{}'::jsonb,
  CONSTRAINT chk_bitis_sirasi CHECK (bitis IS NULL OR bitis >= baslangic)
);

CREATE INDEX IF NOT EXISTS idx_ocg_otomasyon_zaman ON public.otomasyon_calisma_gunlugu (otomasyon_id, baslangic DESC);
CREATE INDEX IF NOT EXISTS idx_ocg_sonuc_zaman ON public.otomasyon_calisma_gunlugu (sonuc, baslangic DESC)
  WHERE sonuc IN ('gecici-hata', 'kalici-hata', 'belirsiz');

-- Yalnız sunucu (x-sunucu-anahtari / sunucu_yetkili_mi veya service_role) yazar/okur; güncelleme ve silme kapalıdır
ALTER TABLE public.otomasyon_calisma_gunlugu ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS otomasyon_calisma_gunlugu_sunucu ON public.otomasyon_calisma_gunlugu;
CREATE POLICY otomasyon_calisma_gunlugu_sunucu ON public.otomasyon_calisma_gunlugu
  FOR ALL USING ((SELECT public.sunucu_yetkili_mi())) WITH CHECK ((SELECT public.sunucu_yetkili_mi()));
REVOKE ALL ON public.otomasyon_calisma_gunlugu FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.otomasyon_calisma_gunlugu TO anon, authenticated, service_role;

-- Saklama: başarılı/atlanan 90 gün, hata/belirsiz 365 gün (zamanlayıcıdan günde bir çağrılabilir)
CREATE OR REPLACE FUNCTION public.otomasyon_gunlugu_temizle() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE silinen integer;
BEGIN
  IF NOT public.sunucu_yetkili_mi() THEN
    RAISE EXCEPTION 'Yetkisiz işlem' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.otomasyon_calisma_gunlugu
  WHERE (sonuc IN ('basarili', 'atlandi') AND baslangic < now() - interval '90 days')
     OR (sonuc IN ('kismi-basari', 'gecici-hata', 'kalici-hata', 'belirsiz') AND baslangic < now() - interval '365 days');
  GET DIAGNOSTICS silinen = ROW_COUNT;
  RETURN silinen;
END;
$$;
REVOKE ALL ON FUNCTION public.otomasyon_gunlugu_temizle() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.otomasyon_gunlugu_temizle() TO service_role;

COMMIT;

-- GERİ ALMA:
-- DROP FUNCTION IF EXISTS public.otomasyon_gunlugu_temizle();
-- DROP TABLE IF EXISTS public.otomasyon_calisma_gunlugu;
