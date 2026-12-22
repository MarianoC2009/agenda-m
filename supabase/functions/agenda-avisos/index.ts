// Agenda M · función "agenda-avisos": guarda los dispositivos que quieren avisos y, cada 5 minutos
// (llamada desde pg_cron), manda los recordatorios de tus planes, periodos, tomas del pastillero y el resumen de la mañana.
// Usa las mismas claves de avisos que Ekipo ML (tabla push_keys) y su propia tabla de dispositivos (agenda_subs).
import webpush from 'npm:web-push@3.6.7';
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (o: unknown, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const pad = (n: number) => String(n).padStart(2, '0');
const TOMA: Record<string, string> = { m: 'mañana', t: 'tarde', n: 'noche' };
const MES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

// Hora de Madrid → instante real (UTC)
function madrid(day: string, time: string): Date {
  const [y, m, d] = day.split('-').map(Number);
  const [hh, mm] = (time || '09:00').split(':').map(Number);
  const guess = new Date(Date.UTC(y, m - 1, d, hh, mm));
  const off = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Madrid', timeZoneName: 'shortOffset' })
    .formatToParts(guess).find((p) => p.type === 'timeZoneName')?.value || 'GMT+1';
  const h = Number((off.match(/GMT([+-]\d+)/) || [])[1] || 1);
  return new Date(guess.getTime() - h * 3600000);
}
const addDay = (day: string, n: number) => {
  const [y, m, d] = day.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
};
// Quién tiene a mamá ese día (igual que en Ekipo ML)
function ownerOf(data: any, day: string): string {
  const days = data.days || {}, free = data.free || {}, weeks = data.weeks || {};
  if (day in days) return days[day] || '';
  if (free[day.slice(0, 7)]) return '';
  const [y, m, d] = day.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() - ((dt.getUTCDay() + 6) % 7));
  return weeks[`${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`] || '';
}
const falta = (min: number) => min >= 1440 ? `en ${Math.round(min / 1440)} día(s)` : min >= 60 ? `en ${Math.round(min / 60)} h` : `en ${Math.max(1, min)} min`;

// Lo que hay un día: lo apuntado ese día + lo que se repite + tareas sin hacer de días anteriores (solo hoy).
function repOn(k0: string, k: string, r: string) {
  if (k <= k0) return false;
  const a = new Date(k0 + 'T12:00:00Z'), b = new Date(k + 'T12:00:00Z');
  return r === 'd' || (r === 'w' && a.getUTCDay() === b.getUTCDay()) || (r === 'm' && a.getUTCDate() === b.getUTCDate()) || (r === 'y' && k0.slice(5) === k.slice(5));
}
function occ(D: any, k: string, today?: string): any[] {
  const ev = D.ev || {};
  const L: any[] = (ev[k] || []).map((e: any) => ({ ...e, _k: k }));
  for (const [k0, list] of Object.entries<any[]>(ev)) for (const e of list || []) {
    if (e.rep && repOn(k0, k, e.rep)) L.push({ ...e, _k: k0 });
    if (today && k === today && k0 < k && e.ty === 'tarea' && !e.done) L.push({ ...e, _k: k0 });
  }
  return L.sort((a, b) => (a.t || '').localeCompare(b.t || ''));
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  let { data: k } = await db.from('push_keys').select('pub,priv,cron').eq('id', 1).maybeSingle();
  const b = await req.json().catch(() => ({}));

  if (b.action === 'cron') {
    if (!k || !k.cron || req.headers.get('x-cron') !== k.cron) return json({ error: 'no autorizado' }, 401);
    webpush.setVapidDetails('mailto:avisos@agendam.app', k.pub, k.priv);
    const now = Date.now();
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date(now));
    const dayNum = Number(today.slice(8));
    const wd = (new Date(today + 'T12:00:00Z').getUTCDay() + 6) % 7;
    const { data: subs } = await db.from('agenda_subs').select('endpoint,user_id,sub,cfg');
    if (!subs || !subs.length) return json({ ok: true, sent: 0 });
    const { data: st } = await db.from('estado').select('data').eq('id', 1).maybeSingle();
    const mom = st?.data || {};
    const cache: Record<string, any> = {};
    let sent = 0;
    const send = async (s: any, key: string, payload: Record<string, unknown>) => {
      const { error } = await db.from('push_sent').insert({ k: ('am|' + s.endpoint + '|' + key).slice(0, 900) });
      if (error) return; // ya avisado
      await webpush.sendNotification(s.sub, JSON.stringify({ ...payload, badge: dayNum }))
        .then(() => sent++)
        .catch(async (e: { statusCode?: number }) => {
          if (e.statusCode === 404 || e.statusCode === 410) await db.from('agenda_subs').delete().eq('endpoint', s.endpoint);
        });
    };
    for (const s of subs) {
      const cfg = s.cfg || {};
      if (!(s.user_id in cache)) {
        const { data: row } = await db.from('agenda').select('data').eq('user_id', s.user_id).maybeSingle();
        cache[s.user_id] = row?.data || {};
      }
      const D = cache[s.user_id];
      // 1) Planes y eventos con antelación; recordatorios a su hora; cumpleaños el día antes y el mismo día.
      //    Incluye lo que se repite (cada día, semana, mes o año). Los bloqueos y las tareas no avisan aquí.
      const leads: number[] = (Array.isArray(cfg.leads) ? cfg.leads : [60]).map(Number).filter((n: number) => n > 0);
      for (let i = 0; i <= 8; i++) {
        const day = addDay(today, i);
        const [, m, d] = day.split('-');
        for (const ev of occ(D, day)) {
          const ty = ev.ty || 'plan';
          if (ty === 'blk' || ty === 'tarea') continue;
          if (ty === 'cump') {
            const who = (ev.sub === 'a' ? 'Aniversario: ' : 'Cumpleaños de ') + ev.x;
            const y = Number(day.slice(0, 4)) - Number(ev._k.slice(0, 4)), age = !ev.ny && y > 0 ? ` (${y})` : '';
            for (const [lead, when] of [[1, 'Mañana'], [0, 'Hoy']] as [number, string][]) {
              const at = madrid(addDay(day, -lead), lead ? (cfg.per || '20:00') : (cfg.am || '09:00')).getTime();
              if (now >= at && now - at < 3 * 3600000) await send(s, `cu|${day}|${ev.id}|${lead}`, { title: '🎂 ' + when + ': ' + who + age, body: `${Number(d)} ${MES[Number(m) - 1]}`, k: 'day:' + day });
            }
            continue;
          }
          const at = madrid(day, ev.t || '09:00').getTime();
          if (ty === 'rec') {
            if (now >= at && now - at < 3 * 3600000) await send(s, `rc|${day}|${ev.id}`, { title: '⏰ ' + ev.x, body: `${Number(d)} ${MES[Number(m) - 1]}${ev.t ? ' · ' + ev.t : ''}`, k: 'day:' + day });
            continue;
          }
          if (!leads.length || at < now) continue;
          const due = leads.filter((mm) => now >= at - mm * 60000).sort((a, b) => a - b)[0];
          if (!due) continue;
          const body = `${ev.x} · ${falta(Math.round((at - now) / 60000))}\n${Number(d)} ${MES[Number(m) - 1]}${ev.t ? ' a las ' + ev.t + (ev.e ? '–' + ev.e : '') : ''}${ev.l ? '\n📍 ' + ev.l : ''}`;
          await send(s, `ev|${day}|${ev.id || ev.x}|${due}`, { title: '📅 ' + ev.x, body, k: 'day:' + day });
        }
      }
      // 1b) Recordatorios (pestaña Recordatorios): aviso a su hora (o X min antes). Los urgentes insisten
      //     cada 5 minutos hasta 2 horas o hasta que se marquen como hechos.
      for (const r of (Array.isArray(D.rem) ? D.rem : [])) {
        if (r.dn || !r.d || r.d > addDay(today, 2)) continue;
        const at = madrid(r.d, r.t || '09:00').getTime();
        const lead = Number(r.lead) || 0;
        const [, m, d] = r.d.split('-');
        const when = `${Number(d)} ${MES[Number(m) - 1]}${r.t ? ' · ' + r.t : ''}`;
        if (lead >= 0 && now >= at - lead * 60000 && now - (at - lead * 60000) < 3 * 3600000) {
          await send(s, `rm|${r.id}|${r.d}|${r.t || ''}|${lead}`, { title: (r.urg ? '🚨 ' : '⏰ ') + r.x, body: lead ? `${when} (${falta(Math.round((at - now) / 60000))})` : when + (r.n ? '\n' + r.n : ''), k: 'rem:' + r.id, tag: 'rem-' + r.id });
        }
        if (r.urg && now >= at && now - at <= 2 * 3600000) {
          const slot = Math.floor((now - at) / 300000);
          if (slot > 0) await send(s, `rmu|${r.id}|${r.d}|${r.t || ''}|${slot}`, { title: '🚨 ' + r.x, body: `Urgente · sin marcar desde las ${r.t || '09:00'}`, k: 'rem:' + r.id, tag: 'rem-' + r.id });
        }
      }
      // 2) Periodos: el día antes a la hora elegida (cfg.per = "20:00"), "Mañana empieza…"
      if (cfg.per) {
        const tomorrow = addDay(today, 1);
        const at = madrid(today, cfg.per).getTime();
        if (now >= at && now - at < 3 * 3600000) for (const p of (D.per || [])) {
          if (p.a !== tomorrow) continue;
          const [, m, d] = p.b.split('-');
          await send(s, `per|${p.id}|${p.a}`, { title: '🗓️ Mañana empieza: ' + (p.t || 'periodo'), body: p.a === p.b ? 'Solo mañana' : `Hasta el ${Number(d)} ${MES[Number(m) - 1]}`, k: 'day:' + p.a });
        }
      }
      // 3) Resumen de la mañana (cfg.am = "08:00"): planes de hoy, periodo y quién tiene a mamá
      if (cfg.am) {
        const at = madrid(today, cfg.am).getTime();
        if (now >= at && now - at < 3 * 3600000) {
          const evs = occ(D, today, today).filter((e: any) => !(e.ty === 'tarea' && e.done));
          const pers = (D.per || []).filter((p: any) => today >= p.a && today <= p.b);
          const o = ownerOf(mom, today);
          const lines = [
            ...pers.map((p: any) => '• ' + (p.st === 'block' ? '🔒 ' : '') + (p.t || 'Periodo')),
            ...evs.map((e: any) => '• ' + (e.t ? e.t + ' ' : '') + (e.ty === 'tarea' ? '☐ ' : e.ty === 'cump' ? '🎂 ' : e.ty === 'blk' ? '🔒 ' : '') + e.x),
            ...(cfg.momc !== false ? ((mom.events || {})[today] || []).map((e: any) => '• ' + (e.t ? e.t + ' ' : '') + 'Mamá: ' + e.x) : []),
          ];
          const rs = (Array.isArray(D.rem) ? D.rem : []).filter((r: any) => !r.dn && r.d && r.d <= today);
          for (const r of rs) lines.push('• ' + (r.d < today ? '⚠️ ' : '☐ ') + (r.t && r.d === today ? r.t + ' ' : '') + r.x);
          const who = o === 'M' ? 'Esta semana mamá está contigo.' : o ? `Mamá está con ${o === 'A' ? 'Agustín' : o === 'N' ? 'Natalia' : o}.` : '';
          await send(s, `am|${today}`, { title: `☀️ Hoy, ${dayNum} ${MES[Number(today.slice(5, 7)) - 1]}`, body: (lines.length ? lines.join('\n') : 'Nada apuntado para hoy.') + (who ? '\n' + who : ''), k: 'day:' + today, tag: 'am-' + today });
        }
      }
      // 4) Tomas del pastillero (cfg.med = {m,t,n,r,p,x}) — igual que en Ekipo ML
      const M = cfg.med;
      const meds: any[] = Array.isArray(D.meds) ? D.meds : [];
      const taken = D.taken || {};
      if (M && meds.length) {
        const pre = Math.max(0, Number(M.p) || 0), noFirst = Number(M.p) === -1, max = Number(M.x) || 0, every = Number(M.r) || 0;
        const horas: Record<string, string> = { m: M.m || '', t: M.t || '', n: M.n || '' };
        for (const kk of ['m', 't', 'n']) {
          const hora = horas[kk];
          if (!hora || taken[`${today}|${kk}`]) continue;
          const list = meds
            .map((m, ix) => [m, m.o && m.o[kk] != null ? m.o[kk] : 1000 + ix])
            .filter(([m]) => (m.q || {})[kk] > 0 && (!m.days || !m.days.length || m.days.includes(wd)))
            .sort((a, b) => a[1] - b[1]).map(([m]) => m);
          if (!list.length) continue;
          const at = madrid(today, hora).getTime();
          if (now < at - pre * 60000) continue;
          let slot: number;
          if (now < at) slot = -1;
          else {
            if (!every && now - at > 3600000) continue;
            slot = every ? Math.floor((now - at) / (every * 60000)) : 0;
            if (noFirst && slot === 0) continue;
            if (max > 0 && slot >= max + (noFirst ? 1 : 0)) continue;
            if (max === -1) {
              const next = (['m', 't', 'n']).slice(['m', 't', 'n'].indexOf(kk) + 1).map((x) => horas[x]).filter(Boolean)[0];
              if (next && now >= madrid(today, next).getTime()) continue;
            }
          }
          const left = list.filter((m) => !taken[`${today}|${kk}|${m.id}`]);
          if (!left.length) continue;
          const names = left.map((m) => m.com).filter(Boolean).join(', ');
          const body = `${slot < 0 ? 'Dentro de ' + Math.max(1, Math.round((at - now) / 60000)) + ' min' : slot ? 'Sigue sin marcar' : 'Es la hora'} (${hora}): ${names}.\n${slot < 0 ? 'Prepara las pastillas.' : 'Toca para marcarla como tomada.'}`;
          await send(s, `med|${today}|${kk}|${slot}`, { title: `💊 Tu toma de la ${TOMA[kk]}`, body, k: `med:${today}|${kk}`, tag: `med-${today}-${kk}` });
        }
      }
    }
    await db.from('push_sent').delete().like('k', 'am|%').lt('at', new Date(now - 30 * 86400000).toISOString());
    return json({ ok: true, sent });
  }

  // Resto: solo un usuario con sesión iniciada en Agenda M
  const jwt = (req.headers.get('Authorization') || '').replace('Bearer ', '');
  const { data: { user } } = await db.auth.getUser(jwt);
  if (!user) return json({ error: 'no autorizado' }, 401);
  if (!k) {
    const v = webpush.generateVAPIDKeys();
    await db.from('push_keys').insert({ id: 1, pub: v.publicKey, priv: v.privateKey, cron: crypto.randomUUID() });
    ({ data: k } = await db.from('push_keys').select('pub,priv,cron').eq('id', 1).maybeSingle());
  }
  if (b.action === 'key') return json({ key: k!.pub });
  if (b.action === 'sub' && b.sub?.endpoint) {
    const { error } = await db.from('agenda_subs').upsert({ endpoint: b.sub.endpoint, user_id: user.id, sub: b.sub, cfg: b.cfg || {} });
    return json({ ok: !error, error: error?.message });
  }
  if (b.action === 'unsub' && b.endpoint) {
    await db.from('agenda_subs').delete().eq('endpoint', b.endpoint).eq('user_id', user.id);
    return json({ ok: true });
  }
  if (b.action === 'test') {
    webpush.setVapidDetails('mailto:avisos@agendam.app', k!.pub, k!.priv);
    const { data: subs } = await db.from('agenda_subs').select('endpoint,sub').eq('user_id', user.id);
    const s = (subs || []).find((x) => x.endpoint === b.endpoint);
    if (!s) return json({ ok: false, error: 'dispositivo no apuntado' });
    const r = await webpush.sendNotification(s.sub, JSON.stringify({ title: '🔔 Agenda M', body: 'Los avisos funcionan en este dispositivo.' })).then(() => true).catch(() => false);
    return json({ ok: r });
  }
  return json({ ok: false });
});
