-- Guests are still deduplicated by phone. Accounts are identified by Auth.
alter table public.customers
  add column login_id text unique check (login_id ~ '^[a-z][a-z0-9_]{3,23}$'),
  drop constraint customers_mobile_key;
create unique index customers_guest_mobile_key on public.customers (mobile) where login_id is null;
create index customers_contact_mobile_idx on public.customers (mobile);

-- Only server-created Auth users have this app metadata. Profile creation and
-- Auth registration commit together. Staff and existing customers are untouched.
create function private.register_honeyglow_customer()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.raw_app_meta_data ->> 'hg_login' is not null then
    insert into public.customers (auth_user_id, login_id, full_name, mobile)
    values (new.id, new.raw_app_meta_data ->> 'hg_login',
      new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'mobile');
  end if;
  return new;
end;
$$;
revoke all on function private.register_honeyglow_customer() from public, anon, authenticated;
create trigger honeyglow_customer_signup after insert on auth.users
  for each row execute function private.register_honeyglow_customer();

-- Account holders may change ordinary profile fields but may never turn an
-- account into a phone-matched guest or take someone else's login.
create function private.keep_customer_login()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.login_id is distinct from old.login_id then
    raise exception 'Customer login is immutable';
  end if;
  return new;
end;
$$;
create trigger customers_keep_login before update of login_id on public.customers
  for each row execute function private.keep_customer_login();

-- GoTrue may attach server-owned metadata in a second write during signup.
create trigger honeyglow_customer_metadata after update of raw_app_meta_data on auth.users
  for each row when (old.raw_app_meta_data ->> 'hg_login' is null
    and new.raw_app_meta_data ->> 'hg_login' is not null)
  execute function private.register_honeyglow_customer();
