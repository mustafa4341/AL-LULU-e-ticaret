-- Mağaza yedek tablosu için GÜVENLİ budama işlevi (OPT-05 / P2-2, 07.12.2026).
--
-- POLİTİKA (işletme sahibinin onayı gerekir):
--   * Son 50 anlık yedek her zaman kalır.
--   * Son 30 günün her günü için o günün EN SON yedeği kalır.
--   * 30 günden eski dönem için her ayın EN SON yedeği kalır (uzun dönem geri dönüş noktası).
--   * Bunların dışındaki ara kopyalar silinebilir.
-- GÜVENLİK:
--   * İşlev KENDİLİĞİNDEN ÇALIŞMAZ: zamanlayıcıya (pg_cron) bağlanmaz, tetikleyici yoktur.
--   * Varsayılan PROVADIR (p_uygula = false): hiçbir satır silinmez, yalnız kaç satırın kalacağı / silinebileceği raporlanır.
--   * Silme yalnız işletme sahibi açıkça p_uygula = true ile çağırırsa ve önce tam yedek (scripts/tam-yedek.mjs) alındıysa yapılmalıdır.
--   * Yalnız sunucu yetkisiyle çağrılabilir.
-- CANLIYA UYGULAMA: onayla. Uygulamak yalnız işlevi tanımlar; hiçbir yedeği silmez.

CREATE OR REPLACE FUNCTION public.magaza_yedekleri_buda(p_uygula boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_toplam bigint;
  v_kalacak bigint;
  v_silinen bigint := 0;
begin
  if not public.sunucu_yetkili_mi() then
    raise exception 'Yetkisiz erisim';
  end if;

  create temporary table if not exists _kalacak_yedek (id bigint primary key) on commit drop;
  truncate _kalacak_yedek;

  -- 1) son 50 anlık
  insert into _kalacak_yedek (id)
    select id from public.magaza_yedekler order by kayit_tarihi desc, id desc limit 50
  on conflict do nothing;
  -- 2) son 30 günün her günü için günün en son yedeği (İstanbul günü)
  insert into _kalacak_yedek (id)
    select distinct on ((kayit_tarihi at time zone 'Europe/Istanbul')::date) id
    from public.magaza_yedekler
    where kayit_tarihi >= now() - interval '30 days'
    order by (kayit_tarihi at time zone 'Europe/Istanbul')::date, kayit_tarihi desc, id desc
  on conflict do nothing;
  -- 3) daha eski dönem: her ayın en son yedeği
  insert into _kalacak_yedek (id)
    select distinct on (date_trunc('month', kayit_tarihi at time zone 'Europe/Istanbul')) id
    from public.magaza_yedekler
    where kayit_tarihi < now() - interval '30 days'
    order by date_trunc('month', kayit_tarihi at time zone 'Europe/Istanbul'), kayit_tarihi desc, id desc
  on conflict do nothing;

  select count(*) into v_toplam from public.magaza_yedekler;
  select count(*) into v_kalacak from _kalacak_yedek;

  if p_uygula then
    delete from public.magaza_yedekler y where not exists (select 1 from _kalacak_yedek k where k.id = y.id);
    get diagnostics v_silinen = row_count;
  end if;

  return jsonb_build_object(
    'prova', not p_uygula,
    'toplam', v_toplam,
    'kalacak', v_kalacak,
    'silinebilir', v_toplam - v_kalacak,
    'silinen', v_silinen
  );
end;
$function$;

revoke all on function public.magaza_yedekleri_buda(boolean) from public, anon, authenticated;
grant execute on function public.magaza_yedekleri_buda(boolean) to service_role;
