-- Stok hareket defterine denetim sütunları (QA02-014 / A2-102, A2-356): kanal, sipariş, paket, yapan, işlem türü, ortam, olay kimliği.
--
-- Eski satırlar uydurma değerle doldurulmaz (bilinmeyen alan NULL kalır). "yapan" ve "ortam" sunucunun gönderdiği başlıktan okunur
-- (x-islem-yapan / x-islem-ortam); yetkisiz istemci stok yazamadığı için bu başlık yalnız sunucudan gelir.
-- Birim maliyet burada tutulmaz: maliyetin tek kaynağı finans maliyet geçmişidir.

alter table public.stok_hareketleri
  add column if not exists degisim integer generated always as (sonraki - onceki) stored,
  add column if not exists kanal text,
  add column if not exists siparis_id text,
  add column if not exists paket_id text,
  add column if not exists referans_id text,
  add column if not exists yapan text,
  add column if not exists islem text,
  add column if not exists ortam text,
  add column if not exists olay_id uuid default gen_random_uuid(),
  add column if not exists islem_no text;
create unique index if not exists stok_hareketleri_olay_uidx on public.stok_hareketleri (olay_id) where olay_id is not null;
create index if not exists stok_hareketleri_siparis_idx on public.stok_hareketleri (siparis_id) where siparis_id is not null;

create or replace function public.stok_hareketi_tetikleyici()
returns trigger
language plpgsql
set search_path = ''
as $function$
declare
  sebep text := nullif(pg_catalog.current_setting('app.stok_sebep', true), '');
  basliklar jsonb := coalesce(nullif(pg_catalog.current_setting('request.headers', true), '')::jsonb, '{}'::jsonb);
  eski integer := 0;
begin
  if tg_op = 'INSERT' then
    if new.stok = 0 then return null; end if;
    sebep := coalesce(sebep, 'Yeni ürün');
  else
    if new.stok is not distinct from old.stok then return null; end if;
    eski := old.stok;
    sebep := coalesce(sebep, 'Panel');
  end if;
  insert into public.stok_hareketleri (urun_id, onceki, sonraki, sebep, kanal, siparis_id, paket_id, referans_id, yapan, islem, ortam, islem_no)
  values (new.id, eski, new.stok, left(sebep, 200),
    left(nullif(pg_catalog.current_setting('app.stok_kanal', true), ''), 40),
    left(nullif(pg_catalog.current_setting('app.stok_siparis', true), ''), 120),
    left(nullif(pg_catalog.current_setting('app.stok_paket', true), ''), 120),
    left(nullif(pg_catalog.current_setting('app.stok_referans', true), ''), 160),
    left(nullif(basliklar->>'x-islem-yapan', ''), 60),
    left(nullif(pg_catalog.current_setting('app.stok_islem', true), ''), 60),
    left(nullif(basliklar->>'x-islem-ortam', ''), 40),
    pg_catalog.pg_current_xact_id()::text);
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.panel_siparis_kaydet(yeni_siparis jsonb, eski_siparis jsonb, yeni_magaza jsonb, beklenen_surum integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  kayit public.siparisler%rowtype;
  sonuc jsonb;
begin
  if not public.sunucu_yetkili_mi() then
    raise exception 'Yetkisiz işlem' using errcode = '42501';
  end if;

  -- Stok hareket defterinde görünecek sebep: "Web siparişi AL261119-1234 · iptal"
  perform pg_catalog.set_config('app.stok_sebep', left('Web siparişi ' || coalesce(yeni_siparis->>'no', '') || ' · ' ||
    case when (yeni_siparis->'gecmis'->-1->>'islem') = 'iade-tamamlandi' then 'iade' else coalesce(yeni_siparis->>'durum', '') end, 200), true);

  perform pg_catalog.set_config('app.stok_kanal', 'web', true);
  perform pg_catalog.set_config('app.stok_siparis', coalesce(yeni_siparis->>'no', ''), true);
  perform pg_catalog.set_config('app.stok_islem', case when (yeni_siparis->'gecmis'->-1->>'islem') is not null then yeni_siparis->'gecmis'->-1->>'islem' else coalesce(yeni_siparis->>'durum', '') end, true);

  -- Mağaza kilidi önce alınır. Alttaki kontrollerden biri başarısız olursa
  -- katalog ve stok dahil olmak üzere bu işlemin tamamı geri alınır.
  if yeni_magaza is not null and yeni_magaza <> 'null'::jsonb then
    sonuc := public.panel_magaza_kaydet(yeni_magaza, beklenen_surum);
  end if;

  select * into kayit from public.siparisler where no = eski_siparis->>'no' for update;
  if not found
    or kayit.no is distinct from (yeni_siparis->>'no')
    or kayit.durum is distinct from (eski_siparis->>'durum')
    or kayit.stok_dusuldu is distinct from (eski_siparis->>'stokDusuldu')::boolean
    or kayit.gecmis is distinct from (eski_siparis->'gecmis')
    or kayit.paytr is distinct from nullif(eski_siparis->'paytr', 'null'::jsonb)
    or kayit.yonetici_notu is distinct from (eski_siparis->>'yoneticiNotu')
    or kayit.kargo_firma is distinct from (eski_siparis->>'kargoFirma')
    or kayit.kargo_takip is distinct from (eski_siparis->>'kargoTakip')
  then
    raise exception 'Sipariş değişti' using errcode = 'PT409';
  end if;

  perform public.siparis_kaydet(yeni_siparis);
  return sonuc;
end;
$function$;

create or replace function public.pazaryeri_kaydet(
  kayitlar jsonb, beklenen jsonb, yeni_magaza jsonb, beklenen_surum integer,
  ayarlar jsonb, ayar_surum integer, sebep text
)
returns jsonb
language plpgsql
set search_path = ''
as $function$
declare
  k jsonb;
  mevcut public.pazaryeri_siparisleri%rowtype;
  mevcut_ayar_surum integer;
  mevcut_magaza_surum integer;
  sonuc jsonb;
begin
  if not public.sunucu_yetkili_mi() then
    raise exception 'Yetkisiz işlem' using errcode = '42501';
  end if;
  if pg_catalog.jsonb_typeof(kayitlar) is distinct from 'array' or pg_catalog.jsonb_array_length(kayitlar) > 5000 then
    raise exception 'Geçersiz kayıt listesi' using errcode = '22023';
  end if;

  -- Aynı anda iki aktarım birbirini ezmesin: ayar satırı tüm aktarımlar için kilit görevi görür
  select surum into mevcut_ayar_surum from public.envanter_ayarlari where id = 1 for update;
  if mevcut_ayar_surum is null or mevcut_ayar_surum is distinct from ayar_surum then
    raise exception 'Ayarlar değişti' using errcode = 'PT409';
  end if;
  if ayarlar is not null and ayarlar <> 'null'::jsonb then
    if pg_catalog.jsonb_typeof(ayarlar) is distinct from 'object' then
      raise exception 'Geçersiz ayar' using errcode = '22023';
    end if;
    update public.envanter_ayarlari set veri = ayarlar, surum = surum + 1, guncelleme = now() where id = 1;
  end if;

  perform pg_catalog.set_config('app.stok_sebep', left(coalesce(nullif(sebep, ''), 'Pazaryeri'), 200), true);
  perform pg_catalog.set_config('app.stok_kanal', coalesce(kayitlar->0->>'kanal', ''), true);
  perform pg_catalog.set_config('app.stok_islem', 'pazaryeri-aktarim', true);
  -- Tek siparişlik kayıtta sipariş/paket numarası kesin bilinir; toplu aktarımda hangi siparişin hangi ürünü düşürdüğü sebep metnindedir
  if pg_catalog.jsonb_array_length(kayitlar) = 1 then
    perform pg_catalog.set_config('app.stok_siparis', coalesce(kayitlar->0->'veri'->>'siparisNo', ''), true);
    perform pg_catalog.set_config('app.stok_paket', coalesce(kayitlar->0->'veri'->>'paketNo', ''), true);
  end if;
  if yeni_magaza is not null and yeni_magaza <> 'null'::jsonb then
    sonuc := public.panel_magaza_kaydet(yeni_magaza, beklenen_surum);
  else
    -- Stoğu değişmeyen bir kaydın eşleşmesi veya stok açığı da bu katalog görünümüne dayanır.
    select surum into mevcut_magaza_surum from public.site_ayarlari where id = 1 for update;
    if mevcut_magaza_surum is null or mevcut_magaza_surum is distinct from beklenen_surum then
      raise exception 'Mağaza sürümü değişti' using errcode = 'PT409';
    end if;
  end if;

  for k in select value from pg_catalog.jsonb_array_elements(kayitlar) loop
    if (k->>'id') is distinct from (k->'veri'->>'id')
      or (k->>'kanal') is distinct from (k->'veri'->>'kanal')
      or nullif(k->'veri'->>'siparisNo', '') is null then
      raise exception 'Geçersiz sipariş kimliği' using errcode = '22023';
    end if;
    select * into mevcut from public.pazaryeri_siparisleri where id = k->>'id' for update;
    if coalesce(mevcut.surum, 0) is distinct from (beklenen->>(k->>'id'))::integer then
      raise exception 'Pazaryeri siparişi bu sırada değişti: %', k->>'id' using errcode = 'PT409';
    end if;
    if mevcut.id is not null and (mevcut.kanal <> k->>'kanal' or mevcut.siparis_no <> k->'veri'->>'siparisNo') then
      raise exception 'Pazaryeri sipariş kimliği çakıştı' using errcode = '22023';
    end if;
    insert into public.pazaryeri_siparisleri (id, kanal, tarih, durum, surum, veri, guncelleme)
    values (k->>'id', k->>'kanal', (k->>'tarih')::timestamptz, k->>'durum', coalesce(mevcut.surum, 0) + 1, k->'veri', now())
    on conflict (id) do update set
      tarih = excluded.tarih, durum = excluded.durum, surum = excluded.surum, veri = excluded.veri, guncelleme = now();
  end loop;

  return sonuc;
end;
$function$;

revoke all on function public.stok_hareketi_tetikleyici() from public;
revoke all on function public.panel_siparis_kaydet(jsonb, jsonb, jsonb, integer) from public;
revoke all on function public.pazaryeri_kaydet(jsonb, jsonb, jsonb, integer, jsonb, integer, text) from public;
grant execute on function public.panel_siparis_kaydet(jsonb, jsonb, jsonb, integer) to anon, authenticated, service_role;
grant execute on function public.pazaryeri_kaydet(jsonb, jsonb, jsonb, integer, jsonb, integer, text) to anon, authenticated, service_role;
