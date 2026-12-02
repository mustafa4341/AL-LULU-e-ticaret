-- Zamanlayıcının hedef adresi SQL'de sabit değil, ayar satırında (QA02-013 / A2-167, A2-247).
--
-- Test/staging ya da geri yüklenmiş veritabanında zamanlayıcı KAPALI başlar: ayar satırı aktif değilse hiçbir dış istek atılmaz.
-- Canlıda kesinti olmaması için: son 1 saatte başarılı çalışmış bir "pazaryeri-senkron" işi ve Vault anahtarı varsa (yalnız canlıda)
-- ayar açık ve eski adresle başlar. Adres yalnız https, yalnız /api/pazaryeri-senkron yolu ve izinli alan adlarıdır (SSRF engeli).
-- Açma/kapatma (yalnız veritabanı yöneticisi):  select public.zamanlayici_ayarla(true, 'https://alluluhome.com/api/pazaryeri-senkron');

create table if not exists public.zamanlayici_ayari (
  id integer primary key default 1 check (id = 1),
  aktif boolean not null default false,
  adres text not null default '' check (
    adres = '' or adres ~ '^https://([a-z0-9-]+\.)?alluluhome\.com/api/pazaryeri-senkron$'
    or adres ~ '^https://al-lulu-e-ticaret[a-z0-9-]*\.vercel\.app/api/pazaryeri-senkron$'
  ),
  guncelleme timestamptz not null default now(),
  check (not aktif or adres <> '')
);
alter table public.zamanlayici_ayari enable row level security; -- politika yok: yalnız veritabanı yöneticisi
revoke all on public.zamanlayici_ayari from public, anon, authenticated;
insert into public.zamanlayici_ayari (id) values (1) on conflict (id) do nothing;

create or replace function public.zamanlayici_ayarla(p_aktif boolean, p_adres text)
returns void language sql set search_path = '' as $$
  update public.zamanlayici_ayari set aktif = p_aktif, adres = p_adres, guncelleme = now() where id = 1;
$$;
revoke all on function public.zamanlayici_ayarla(boolean, text) from public, anon, authenticated;

-- Ayar kapalıysa ya da Vault anahtarı yoksa dış istek atılmaz. Çalıştığında true döner.
create or replace function public.zamanlayici_cagir()
returns boolean
language plpgsql
set search_path = ''
as $function$
declare
  hedef text;
  anahtar text;
begin
  select adres into hedef from public.zamanlayici_ayari where id = 1 and aktif;
  if hedef is null or hedef = '' then return false; end if;
  execute 'select decrypted_secret from vault.decrypted_secrets where name = $1' into anahtar using 'zamanlayici_anahtari';
  if anahtar is null then return false; end if;
  execute 'select net.http_get(url := $1, headers := $2, timeout_milliseconds := 65000)'
    using hedef, jsonb_build_object('Authorization', 'Bearer ' || anahtar, 'User-Agent', 'allulu-supabase-zamanlayici');
  return true;
end;
$function$;
revoke all on function public.zamanlayici_cagir() from public, anon, authenticated;

do $$
begin
  if not exists (select 1 from pg_catalog.pg_extension where extname = 'pg_cron') then
    return; -- yerel/izole veritabanı: zamanlayıcı yok
  end if;
  if to_regclass('vault.decrypted_secrets') is not null
    and exists (select 1 from vault.decrypted_secrets where name = 'zamanlayici_anahtari')
    and exists (select 1 from cron.job j join cron.job_run_details d on d.jobid = j.jobid
                where j.jobname = 'pazaryeri-senkron' and d.status = 'succeeded' and d.start_time > now() - interval '1 hour') then
    update public.zamanlayici_ayari set aktif = true, adres = 'https://alluluhome.com/api/pazaryeri-senkron', guncelleme = now() where id = 1 and adres = '';
  end if;
  perform cron.unschedule(jobid) from cron.job where jobname = 'pazaryeri-senkron';
  perform cron.schedule('pazaryeri-senkron', '1-59/5 * * * *', 'select public.zamanlayici_cagir();');
end;
$$;
