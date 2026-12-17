-- Phase 5 T2: message templates are per code and locale.
--
-- The original table made `code` unique, so an English template and its Tamil
-- translation could not coexist. Locale lookup with an English fallback
-- (lib/data/templates.ts) needs both rows: the unique key becomes
-- (code, language). `automation_rules.template_id` and the outbox's
-- `template_id` still reference one concrete row, so nothing else changes.
--
-- Existing rows are all unique by code already, so the new key accepts them
-- unchanged. Old inserts that used `on conflict (code)` ran before this
-- migration on a fresh database; new code must use `(code, language)`.

alter table public.message_templates
  drop constraint message_templates_code_key;

alter table public.message_templates
  add constraint message_templates_code_language_key unique (code, language);

comment on constraint message_templates_code_language_key on public.message_templates is
  'One template per code and locale; lookups fall back to en';
