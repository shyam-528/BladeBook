#!/bin/sh
# Run inside a freshly migrated, unseeded Supabase test container only.
# Never connect this job to an existing shop database.
set -eu
export PGUSER=postgres PGDATABASE=postgres
sql() { psql -X -q -v ON_ERROR_STOP=1 "$@"; }
test "$(sql -Atc 'select not exists (select from auth.users) and not exists (select from public.staff) and not exists (select from public.customers) and not exists (select from public.services)')" = t || {
  echo 'Restore drill requires a fresh, unseeded test database' >&2
  exit 1
}

target=bladebook_restore_check
createdb --template=template0 "$target"
# Stand-ins for managed dependencies. This tests only the application schema.
sql -d "$target" <<'SQL'
-- template0 supplies an empty public schema. The archive creates its own.
drop schema public;
create schema extensions;
create extension pgcrypto with schema extensions;
create extension btree_gist with schema extensions;
create schema auth;
create table auth.users (id uuid primary key);
create function auth.uid() returns uuid language sql stable as 'select null::uuid';
SQL

sql <<'SQL'
insert into public.services (slug, name, price_paise, duration_minutes, is_published)
values ('restore-canary', 'Synthetic restore fixture', 12345, 20, false);
SQL
archive=$(mktemp)
pg_dump -Fc --schema=public --schema=private --file="$archive"
# Hosted roles, grants and default privileges require a separate platform drill.
pg_restore --exit-on-error --no-owner --no-acl --dbname="$target" "$archive"
sql -d "$target" <<'SQL'
do $$
begin
  if not exists (select from public.services where slug = 'restore-canary'
    and price_paise = 12345 and duration_minutes = 20 and not is_published)
    or not exists (select from pg_constraint where conrelid = 'public.appointments'::regclass
      and contype = 'x' and convalidated)
    or not (select relrowsecurity from pg_class where oid = 'public.customers'::regclass) then
    raise exception 'Restore verification failed';
  end if;
end $$;
SQL
echo 'Verified restored service, appointment exclusion constraint and customer RLS'
# Both databases and the archive disappear with the disposable container.
exit 0
