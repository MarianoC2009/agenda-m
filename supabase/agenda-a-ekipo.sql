-- Agenda M → Ekipo ML: deja que Mariano pase una cita de su agenda a las citas de mamá de Ekipo ML.
-- Solo puede añadir citas (no borra ni cambia nada más) y solo desde su usuario de Agenda M.
-- Pegar en Supabase → SQL Editor → Run (una sola vez).
create or replace function public.agenda_a_ekipo(dia text, hora text, texto text, aviso text)
returns void language plpgsql security definer set search_path = public as $$
declare d jsonb;
begin
  if coalesce(auth.jwt() ->> 'email', '') <> 'mariano@agendam.app' then
    raise exception 'No permitido';
  end if;
  if dia !~ '^\d{4}-\d{2}-\d{2}$' or length(coalesce(texto, '')) = 0 or length(texto) > 300 then
    raise exception 'Datos no válidos';
  end if;
  select data into d from estado where id = 1 for update;
  if d is null then raise exception 'Ekipo ML no tiene datos todavía'; end if;
  if jsonb_typeof(d -> 'events') is distinct from 'object' then d := d || '{"events":{}}'::jsonb; end if;
  d := jsonb_set(d, array['events', dia],
        coalesce(d -> 'events' -> dia, '[]'::jsonb) || jsonb_build_array(jsonb_build_object('t', coalesce(hora, ''), 'x', texto)), true);
  if jsonb_typeof(d -> 'log') is distinct from 'array' then d := d || '{"log":[]}'::jsonb; end if;
  d := jsonb_set(d, '{log}', jsonb_build_array(jsonb_build_object(
          't', (extract(epoch from now()) * 1000)::bigint, 'by', 'M', 'x', jsonb_build_array(aviso), 'k', dia)) || (d -> 'log'));
  update estado set data = d, updated_at = now() where id = 1;
end $$;
revoke all on function public.agenda_a_ekipo(text, text, text, text) from public, anon;
grant execute on function public.agenda_a_ekipo(text, text, text, text) to authenticated;
