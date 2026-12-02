-- Uygulamanın beklediği veritabanı şema sürümü (QA02-005): Servis Kontrol ekranında gösterilir; yeni özellikler (havale rezervasyonu)
-- yalnız şema hazırsa açılır. Her yeni migration'da bu fonksiyon yeniden tanımlanır.
create or replace function public.sema_surumu()
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object('surum', 20261202105000, 'ad', 'sema_surumu');
$$;
revoke all on function public.sema_surumu() from public;
grant execute on function public.sema_surumu() to anon, authenticated, service_role;
