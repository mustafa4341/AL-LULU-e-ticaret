-- Finans kaydı (_finans/kayitlar.json) için veritabanı düzeyinde sürüm koruması (QA02-003 / E30).
--
-- NEDEN: Finans verisi tek JSON kaydındadır. Eski bir yayın (Vercel geri alma, eski çalışma klasörü) tanımadığı alanları
-- (tedarikçiler, alış faturaları, tahsilatlar…) okurken atar ve kaydederken SİLER. Eski yayının koduna sonradan ekleme
-- yapılamayacağı için engel veritabanındadır: kayıt "semaSurumu" taşır, daha düşük sürümle (ya da sürümsüz) yazma reddedilir.
-- Yol ne olursa olsun çalışır (medya_kosullu_yaz, doğrudan UPDATE, upsert). Okuma etkilenmez: eski yayın finansı görür, yazamaz.
-- Geri alma: yalnız bu tetikleyiciyi kaldırmak veri kaybettirmez; ama o andan sonra eski yayın yeniden ezebilir.

create or replace function public.finans_sema_koruma()
returns trigger
language plpgsql
set search_path = ''
as $function$
declare
  hedef constant text := '_finans/kayitlar.json';
  yeni_surum integer;
  eski_surum integer := 0;
begin
  if tg_op = 'DELETE' then
    if old.yol = hedef then
      raise exception 'finans-kaydi-silinemez' using errcode = 'PT409';
    end if;
    return old;
  end if;
  if new.yol is distinct from hedef and (tg_op = 'INSERT' or old.yol is distinct from hedef) then
    return new;
  end if;

  begin
    yeni_surum := coalesce((pg_catalog.convert_from(pg_catalog.decode(new.veri_base64, 'base64'), 'UTF8')::jsonb ->> 'semaSurumu')::integer, 0);
  exception when others then
    raise exception 'finans-kaydi-bozuk' using errcode = 'PT422';
  end;

  if tg_op = 'UPDATE' and old.yol = hedef then
    if new.yol is distinct from old.yol or not new.aktif then
      raise exception 'finans-kaydi-silinemez' using errcode = 'PT409';
    end if;
    begin
      eski_surum := coalesce((pg_catalog.convert_from(pg_catalog.decode(old.veri_base64, 'base64'), 'UTF8')::jsonb ->> 'semaSurumu')::integer, 0);
    exception when others then
      eski_surum := 0; -- okunamayan eski içerik yeni yazmayı engellemesin
    end;
    if yeni_surum < eski_surum then
      raise exception 'finans-sema-eski: kayıt % sürümünde, yazan % sürümünde', eski_surum, yeni_surum using errcode = 'PT426';
    end if;
  end if;
  return new;
end;
$function$;

drop trigger if exists trg_finans_sema_koruma on public.medya_dosyalari;
create trigger trg_finans_sema_koruma
  before insert or update or delete on public.medya_dosyalari
  for each row execute function public.finans_sema_koruma();

revoke all on function public.finans_sema_koruma() from public;
