-- Havale/EFT siparişlerinde süreli stok rezervasyonu (QA02-009 / A2-118, A2-219).
--
-- Kartlı ödemenin rezervasyon düzeniyle aynı: sipariş oluşturulurken mağaza satırı kilitlenir, satılabilir adet = stok − süresi
-- dolmamış rezervasyonlar. Süre dolunca stok kendiliğinden serbesttir (silme/iptal işlemi yok); sonradan ödeme gelirse sipariş durur.
-- Aynı telefonla açık havale siparişi sınırlıdır (site.havale.telefonBasinaAcik). Süre panelden ayarlanır (site.havale.rezervasyonSaat).

alter table public.siparisler add column if not exists rezervasyon_bitis bigint;
create index if not exists siparisler_havale_bekleyen_idx on public.siparisler (rezervasyon_bitis)
  where durum = 'odeme-bekliyor' and paytr is null;

CREATE OR REPLACE FUNCTION public.siparisleri_oku()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  if not public.sunucu_yetkili_mi() then
    raise exception 'Yetkisiz erisim';
  end if;

  return coalesce(
    (
      select jsonb_agg(
        (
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
        )
        order by sp.tarih desc
      )
      from public.siparisler sp
    ),
    '[]'::jsonb
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.siparis_kaydet(s jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if not public.sunucu_yetkili_mi() then
    raise exception 'Yetkisiz erisim';
  end if;

  insert into public.siparisler (
    no, token, tarih, durum, musteri, teslimat, fatura, kalemler,
    urunler_toplami, set_indirimi, sepet_indirimi, kampanya_indirimi,
    kargo, toplam, kargo_takip, kargo_firma, yonetici_notu, iptal_notu,
    stok_dusuldu, paytr, sozlesme_surumu, gecmis, rezervasyon_bitis, guncelleme_tarihi
  )
  values (
    s->>'no',
    s->>'token',
    coalesce((s->>'tarih')::timestamptz, now()),
    s->>'durum',
    s->'musteri',
    s->'teslimat',
    s->'fatura',
    s->'kalemler',
    coalesce((s->>'urunlerToplami')::integer, 0),
    coalesce((s->>'setIndirimi')::integer, 0),
    coalesce((s->>'sepetIndirimi')::integer, 0),
    coalesce((s->>'kampanyaIndirimi')::integer, 0),
    coalesce((s->>'kargo')::integer, 0),
    coalesce((s->>'toplam')::integer, 0),
    s->>'kargoTakip',
    s->>'kargoFirma',
    s->>'yoneticiNotu',
    s->>'iptalNotu',
    coalesce((s->>'stokDusuldu')::boolean, false),
    case when jsonb_typeof(s->'paytr') = 'object' then s->'paytr' else null end,
    s->>'sozlesmeSurumu',
    coalesce(s->'gecmis', '[]'::jsonb),
    (s->>'rezervasyonBitis')::bigint,
    now()
  )
  on conflict (no) do update set
    token = excluded.token,
    tarih = excluded.tarih,
    durum = excluded.durum,
    musteri = excluded.musteri,
    teslimat = excluded.teslimat,
    fatura = excluded.fatura,
    kalemler = excluded.kalemler,
    urunler_toplami = excluded.urunler_toplami,
    set_indirimi = excluded.set_indirimi,
    sepet_indirimi = excluded.sepet_indirimi,
    kampanya_indirimi = excluded.kampanya_indirimi,
    kargo = excluded.kargo,
    toplam = excluded.toplam,
    kargo_takip = excluded.kargo_takip,
    kargo_firma = excluded.kargo_firma,
    yonetici_notu = excluded.yonetici_notu,
    iptal_notu = excluded.iptal_notu,
    stok_dusuldu = excluded.stok_dusuldu,
    paytr = excluded.paytr,
    sozlesme_surumu = excluded.sozlesme_surumu,
    gecmis = excluded.gecmis,
    -- Alanı tanımayan eski yayın kaydederse mevcut rezervasyon silinmez
    rezervasyon_bitis = coalesce(excluded.rezervasyon_bitis, siparisler.rezervasyon_bitis),
    guncelleme_tarihi = now();
end;
$function$;

create or replace function public.web_siparis_olustur(yeni_siparis jsonb, belge jsonb)
returns void
language plpgsql
set search_path = ''
as $function$
declare
  havale_ayar jsonb;
  odeme jsonb := yeni_siparis->'paytr';
  test_mi boolean := coalesce((odeme->>'test')::boolean, false);
  havale_mi boolean := coalesce(jsonb_typeof(yeni_siparis->'paytr'), 'null') <> 'object';
  rezervasyon bigint := (yeni_siparis->>'rezervasyonBitis')::bigint;
  simdi_ms bigint;
begin
  if not public.sunucu_yetkili_mi() then
    raise exception 'Yetkisiz işlem' using errcode = '42501';
  end if;

  -- Ürün stoğunu değiştiren RPC'ler de aynı mağaza satırını kilitler.
  select site->'havale' into havale_ayar from public.site_ayarlari where id = 1 for update;
  if not found then
    raise exception 'Mağaza hazır değil' using errcode = 'PT503';
  end if;
  if exists (select 1 from public.siparisler where no = yeni_siparis->>'no' or paytr_ref = odeme->>'ref') then
    raise exception 'Sipariş numarası kullanımda' using errcode = '23505';
  end if;

  simdi_ms := (extract(epoch from pg_catalog.clock_timestamp()) * 1000)::bigint;
  if odeme->>'sonuc' = 'bekliyor' and (odeme->>'beklemeBitis')::bigint <= simdi_ms then
    raise exception 'Ödeme süresi doldu' using errcode = 'PT422';
  end if;

  -- Havale/EFT: stok süreli ayrılır (QA02-009). Rezervasyonsuz açık sipariş kabul edilmez; aynı telefonla sınırsız stok kilitlenemez.
  if havale_mi then
    if rezervasyon is null or rezervasyon <= simdi_ms or rezervasyon > simdi_ms + 8::bigint * 86400000 then
      raise exception 'Havale rezervasyonu gerekli' using errcode = 'PT422';
    end if;
    if (select count(*) from public.siparisler s
        where s.durum = 'odeme-bekliyor' and s.paytr is null and s.rezervasyon_bitis > simdi_ms
          and s.musteri_tel = yeni_siparis->'musteri'->>'tel') >= greatest(1, coalesce((havale_ayar->>'telefonBasinaAcik')::integer, 1)) then
      raise exception 'Açık havale siparişi sınırı' using errcode = 'PT429';
    end if;
  end if;

  if exists (
    with istek as (
      select p->>'urunId' as urun, sum((k->>'adet')::integer * (p->>'adet')::integer) as adet
      from pg_catalog.jsonb_array_elements(yeni_siparis->'kalemler') as k
      cross join lateral pg_catalog.jsonb_array_elements(case
        when pg_catalog.jsonb_array_length(coalesce(k->'parcalar', '[]'::jsonb)) > 0 then k->'parcalar'
        when k->>'tip' = 'urun' then pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('urunId', k->>'id', 'adet', 1))
        else '[]'::jsonb end) as p
      group by p->>'urunId'
    ), ayrilan as (
      select p->>'urunId' as urun, sum((k->>'adet')::integer * (p->>'adet')::integer) as adet
      from public.siparisler as s
      cross join lateral pg_catalog.jsonb_array_elements(s.kalemler) as k
      cross join lateral pg_catalog.jsonb_array_elements(case
        when pg_catalog.jsonb_array_length(coalesce(k->'parcalar', '[]'::jsonb)) > 0 then k->'parcalar'
        when k->>'tip' = 'urun' then pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('urunId', k->>'id', 'adet', 1))
        else '[]'::jsonb end) as p
      where s.durum = 'odeme-bekliyor' and (
        (s.paytr->>'sonuc' = 'bekliyor'
          and (not coalesce((s.paytr->>'test')::boolean, false) or test_mi)
          and (s.paytr->>'beklemeBitis')::bigint > simdi_ms
          and not exists (select 1 from public.stok_islem_defteri d where d.anahtar = s.paytr_ref))
        or (s.paytr is null and s.rezervasyon_bitis > simdi_ms))
      group by p->>'urunId'
    )
    select 1 from istek i
    left join public.urunler u on u.id = i.urun and u.aktif and u.durum = 'yayinda'
    left join ayrilan a on a.urun = i.urun
    where u.id is null or u.stok - coalesce(a.adet, 0) < i.adet
  ) then
    raise exception 'Yetersiz stok' using errcode = 'PT422';
  end if;

  perform public.siparis_kaydet(yeni_siparis);
  if belge is not null and belge <> 'null'::jsonb then
    insert into public.sozlesmeler (no, surum, onay_tarihi, ip, tarayici, on_bilgilendirme, mesafeli_satis)
    values (yeni_siparis->>'no', belge->>'surum', (belge->>'onayTarihi')::timestamptz,
      belge->>'ip', belge->>'tarayici', belge->>'onBilgilendirme', belge->>'mesafeliSatis');
  end if;

  -- Rezervasyondan önce hazırlanmış bir stok planı yeni rezervasyonu ezemez.
  if havale_mi or (odeme->>'sonuc' = 'bekliyor' and not test_mi) then
    update public.site_ayarlari set surum = surum + 1 where id = 1;
  end if;
end;
$function$;

revoke all on function public.web_siparis_olustur(jsonb, jsonb) from public;
grant execute on function public.web_siparis_olustur(jsonb, jsonb) to anon, authenticated, service_role;
