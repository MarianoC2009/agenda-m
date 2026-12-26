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

-- Cambiar (o deshacer) dos semanas de mamá desde Agenda M, igual que "Cambiar" en Ekipo ML.
create or replace function public.agenda_cambia_semanas(sa text, sb text, motivo text, aviso text, deshacer boolean)
returns void language plpgsql security definer set search_path = public as $$
declare d jsonb; wa jsonb; wb jsonb; da jsonb; db jsonb; ka text; kb text; i int;
begin
  if coalesce(auth.jwt() ->> 'email', '') <> 'mariano@agendam.app' then
    raise exception 'No permitido';
  end if;
  if sa !~ '^\d{4}-\d{2}-\d{2}$' or sb !~ '^\d{4}-\d{2}-\d{2}$' or sa = sb
     or extract(isodow from sa::date) <> 1 or extract(isodow from sb::date) <> 1 then
    raise exception 'Semanas no válidas';
  end if;
  select data into d from estado where id = 1 for update;
  if d is null then raise exception 'Ekipo ML no tiene datos todavía'; end if;
  if jsonb_typeof(d -> 'weeks') is distinct from 'object' then d := d || '{"weeks":{}}'::jsonb; end if;
  if jsonb_typeof(d -> 'days') is distinct from 'object' then d := d || '{"days":{}}'::jsonb; end if;
  if jsonb_typeof(d -> 'swaps') is distinct from 'object' then d := d || '{"swaps":{}}'::jsonb; end if;
  wa := d -> 'weeks' -> sa; wb := d -> 'weeks' -> sb;
  d := d #- array['weeks', sa] #- array['weeks', sb];
  if wb is not null then d := jsonb_set(d, array['weeks', sa], wb); end if;
  if wa is not null then d := jsonb_set(d, array['weeks', sb], wa); end if;
  for i in 0..6 loop
    ka := to_char(sa::date + i, 'YYYY-MM-DD'); kb := to_char(sb::date + i, 'YYYY-MM-DD');
    da := d -> 'days' -> ka; db := d -> 'days' -> kb;
    d := d #- array['days', ka] #- array['days', kb];
    if db is not null then d := jsonb_set(d, array['days', ka], db); end if;
    if da is not null then d := jsonb_set(d, array['days', kb], da); end if;
  end loop;
  d := d #- array['swaps', sa] #- array['swaps', sb];
  if not deshacer then
    d := jsonb_set(d, array['swaps', sa], jsonb_build_object('o', sb, 'why', coalesce(motivo, '')));
    d := jsonb_set(d, array['swaps', sb], jsonb_build_object('o', sa, 'why', coalesce(motivo, '')));
  end if;
  if jsonb_typeof(d -> 'log') is distinct from 'array' then d := d || '{"log":[]}'::jsonb; end if;
  d := jsonb_set(d, '{log}', jsonb_build_array(jsonb_build_object(
          't', (extract(epoch from now()) * 1000)::bigint, 'by', 'M', 'x', jsonb_build_array(aviso), 'k', sa)) || (d -> 'log'));
  update estado set data = d, updated_at = now() where id = 1;
end $$;
revoke all on function public.agenda_cambia_semanas(text, text, text, text, boolean) from public, anon;
grant execute on function public.agenda_cambia_semanas(text, text, text, text, boolean) to authenticated;
