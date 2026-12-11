-- Vías inundadas Guayaquil: reportes de usuarios y novedades oficiales
create table if not exists public.reportes (
  id uuid primary key default gen_random_uuid(),
  creado timestamptz not null default now(),
  expira timestamptz not null,
  nivel text not null check (nivel in ('intransitable','altos','precaucion')),
  via text not null check (char_length(via) between 2 and 80),
  detalle text check (detalle is null or char_length(detalle) <= 240),
  autor text check (autor is null or char_length(autor) <= 40),
  geom jsonb not null,
  sigue int not null default 0,
  paso int not null default 0,
  oculto boolean not null default false
);
create index if not exists reportes_expira_idx on public.reportes (expira);
alter table public.reportes enable row level security;
revoke all on public.reportes from anon, authenticated;
grant select on public.reportes to anon, authenticated;
drop policy if exists reportes_leer on public.reportes;
create policy reportes_leer on public.reportes for select to anon, authenticated
  using (expira > now() and not oculto and paso < sigue + 3);

create table if not exists public.oficiales (
  id text primary key,
  fecha date not null,
  fuente text not null,
  url text,
  via text not null,
  tramo text,
  estado text not null check (estado in ('cerrada','agua','restringida','precaucion','habilitada')),
  detalle text,
  alterna text,
  geom jsonb not null,
  aproximado boolean not null default true,
  activo boolean not null default true,
  creado timestamptz not null default now()
);
alter table public.oficiales enable row level security;
revoke all on public.oficiales from anon, authenticated;
grant select on public.oficiales to anon, authenticated;
drop policy if exists oficiales_leer on public.oficiales;
create policy oficiales_leer on public.oficiales for select to anon, authenticated using (activo);

-- valida una geometría GeoJSON Point o LineString dentro del área de Guayaquil
create or replace function public._geom_ok(g jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare t text := g->>'type'; c jsonb := g->'coordinates'; p jsonb; n int;
begin
  if t = 'Point' then
    return jsonb_typeof(c) = 'array' and jsonb_array_length(c) = 2
      and (c->>0)::float8 between -80.2 and -79.7 and (c->>1)::float8 between -2.5 and -1.9;
  elsif t = 'LineString' then
    n := jsonb_array_length(c);
    if n < 2 or n > 400 then return false; end if;
    for p in select * from jsonb_array_elements(c) loop
      if jsonb_array_length(p) <> 2 or (p->>0)::float8 not between -80.2 and -79.7
         or (p->>1)::float8 not between -2.5 and -1.9 then return false; end if;
    end loop;
    return true;
  end if;
  return false;
exception when others then return false;
end $$;

create or replace function public.reportar(p_nivel text, p_via text, p_detalle text, p_autor text, p_geom jsonb, p_horas int)
returns uuid language plpgsql security definer set search_path = '' as $$
declare nid uuid;
begin
  if p_horas not in (3, 6, 12, 24) then raise exception 'vigencia no válida'; end if;
  if not public._geom_ok(p_geom) then raise exception 'ubicación fuera de Guayaquil'; end if;
  if (select count(*) from public.reportes where creado > now() - interval '1 minute') >= 20 then
    raise exception 'demasiados reportes seguidos, intenta en un minuto';
  end if;
  insert into public.reportes (expira, nivel, via, detalle, autor, geom)
  values (now() + make_interval(hours => p_horas), p_nivel, trim(p_via),
          nullif(trim(coalesce(p_detalle, '')), ''), nullif(trim(coalesce(p_autor, '')), ''), p_geom)
  returning id into nid;
  return nid;
end $$;

create or replace function public.votar(p_id uuid, p_tipo text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_tipo = 'sigue' then
    update public.reportes set sigue = sigue + 1,
      expira = greatest(expira, least(now() + interval '6 hours', creado + interval '48 hours'))
      where id = p_id and expira > now();
  elsif p_tipo = 'paso' then
    update public.reportes set paso = paso + 1 where id = p_id and expira > now();
  else
    raise exception 'voto no válido';
  end if;
end $$;

revoke all on function public.reportar(text, text, text, text, jsonb, int) from public;
revoke all on function public.votar(uuid, text) from public;
revoke all on function public._geom_ok(jsonb) from public, anon, authenticated;
grant execute on function public.reportar(text, text, text, text, jsonb, int) to anon, authenticated;
grant execute on function public.votar(uuid, text) to anon, authenticated;
