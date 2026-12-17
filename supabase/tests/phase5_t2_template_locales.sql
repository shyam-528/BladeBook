-- Phase 5 T2: message template locale key.
-- Run against a freshly reset local database:
--   Get-Content -Raw supabase/tests/phase5_t2_template_locales.sql |
--     docker exec -i supabase_db_bladebook psql -U postgres -d postgres -v ON_ERROR_STOP=1
-- Everything happens in one transaction and is rolled back.

\set ON_ERROR_STOP on

begin;

-- English and Tamil variants of one code coexist.
insert into public.message_templates (code, name, channel, language, body)
values
  ('t2_locale_check', 'T2 locale check', 'whatsapp', 'en', 'Hello {{customer_name}}'),
  ('t2_locale_check', 'T2 locale check', 'whatsapp', 'ta', 'Vanakkam {{customer_name}}');

-- ...but the same code and language twice is rejected.
do $$
begin
  begin
    insert into public.message_templates (code, name, channel, language, body)
    values ('t2_locale_check', 'T2 locale check', 'whatsapp', 'en', 'Duplicate');
    raise exception 'FAIL: duplicate (code, language) was accepted';
  exception when unique_violation then
    raise notice 'PASS: duplicate (code, language) rejected';
  end;
end;
$$;

-- The lookup the application uses resolves the exact locale first.
do $$
declare
  n integer;
begin
  select count(*) into n
  from public.message_templates
  where code = 't2_locale_check' and language = 'ta' and is_active;

  if n <> 1 then
    raise exception 'FAIL: expected one active Tamil template, found %', n;
  end if;

  raise notice 'PASS: Tamil variant readable alongside English';
end;
$$;

rollback;
