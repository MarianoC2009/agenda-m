-- Agenda M · el reloj de los avisos apunta a la función "swift-service" (el nombre que le puso Supabase).
-- Pegar en Supabase → SQL Editor → Run.
select cron.schedule('agenda-avisos', '*/5 * * * *', $$
  select net.http_post(
    url := 'https://gvtfeklgfnbabjgapvov.supabase.co/functions/v1/swift-service',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron', (select cron from public.push_keys where id = 1)),
    body := '{"action":"cron"}'::jsonb
  )
$$);
