-- Agenda M · avisos. Pegar en Supabase → SQL Editor → Run (una sola vez).
-- Usa las mismas claves de avisos que Ekipo ML; si no existen, se crean solas.
create table if not exists public.push_keys (id int primary key, pub text not null, priv text not null);
alter table public.push_keys add column if not exists cron text;
alter table public.push_keys enable row level security;
update public.push_keys set cron = gen_random_uuid()::text where cron is null;
create table if not exists public.push_sent (k text primary key, at timestamptz default now());
alter table public.push_sent enable row level security;
create table if not exists public.agenda_subs (
  endpoint text primary key,
  user_id uuid not null references auth.users on delete cascade,
  sub jsonb not null,
  cfg jsonb not null default '{}'::jsonb,
  created_at timestamptz default now()
);
alter table public.agenda_subs enable row level security;
-- Sin políticas: solo la función "agenda-avisos" las lee y escribe.
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.schedule('agenda-avisos', '*/5 * * * *', $$
  select net.http_post(
    url := 'https://gvtfeklgfnbabjgapvov.supabase.co/functions/v1/agenda-avisos',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron', (select cron from public.push_keys where id = 1)),
    body := '{"action":"cron"}'::jsonb
  )
$$);
