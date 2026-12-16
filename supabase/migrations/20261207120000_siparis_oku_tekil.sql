-- Tek web siparişi okuma (OPT-05 / P0-3, 07.12.2026).
-- Müşterinin sipariş takip sayfası ve paneldeki sipariş detayı tek sipariş için bütün sipariş tablosunu okuyordu (siparisleri_oku).
-- Bu işlev aynı alanları (siparisleri_oku ile birebir aynı JSON biçimi) birincil anahtarla tek satır için döndürür.
-- Uygulama tarafı işlev yoksa (migration henüz uygulanmadıysa) eski yola (siparisleri_oku) düşer: uygulama sırası önemsizdir.
-- CANLIYA UYGULAMA: işletme sahibinin onayıyla (OPT raporu). Salt okuma; mevcut veri ve işlevler değişmez.

CREATE OR REPLACE FUNCTION public.siparis_oku(p_no text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  if not public.sunucu_yetkili_mi() then
    raise exception 'Yetkisiz erisim';
  end if;

  return (
    select
      jsonb_build_object(
        'no', sp.no,
        'token', sp.token,
        'tarih', to_char(sp.tarih at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'durum', sp.durum,
        'musteri', sp.musteri,
        'teslimat', sp.teslimat,
        'fatura', sp.fatura,
        'kalemler', sp.kalemler,
        'urunlerToplami', sp.urunler_toplami,
        'setIndirimi', sp.set_indirimi,
        'sepetIndirimi', sp.sepet_indirimi,
        'kampanyaIndirimi', sp.kampanya_indirimi,
        'kargo', sp.kargo,
        'toplam', sp.toplam,
        'stokDusuldu', sp.stok_dusuldu,
        'gecmis', sp.gecmis
      ) || jsonb_strip_nulls(
        jsonb_build_object(
          'kargoTakip', sp.kargo_takip,
          'kargoFirma', sp.kargo_firma,
          'yoneticiNotu', sp.yonetici_notu,
          'iptalNotu', sp.iptal_notu,
          'paytr', sp.paytr,
          'sozlesmeSurumu', sp.sozlesme_surumu,
          'rezervasyonBitis', sp.rezervasyon_bitis
        )
      )
    from public.siparisler sp
    where sp.no = p_no
  );
end;
$function$;

revoke all on function public.siparis_oku(text) from public, anon, authenticated;
grant execute on function public.siparis_oku(text) to anon, authenticated, service_role;
