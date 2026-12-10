-- =========================================================
-- Agenda de Estudios — esquema para Supabase
-- Pégalo entero en: Supabase → SQL Editor → New query → Run
-- Se puede ejecutar más de una vez sin romper nada.
-- =========================================================

-- ---------- Asignaturas ----------
create table if not exists public.subjects (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name       text not null check (length(trim(name)) > 0),
  teacher    text not null default '',
  room       text not null default '',
  color      text not null default '#4f46e5',
  created_at timestamptz not null default now(),
  -- permite que events referencie (id, user_id) y así un evento
  -- nunca pueda colgar de una asignatura de otro usuario
  unique (id, user_id)
);

-- ---------- Eventos (clases, actividades y tests) ----------
create table if not exists public.events (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  subject_id uuid not null,
  type       text not null check (type in ('clase', 'actividad', 'test')),
  title      text not null,
  topic      text not null default '',
  notes      text not null default '',
  event_date date not null,
  start_time time not null,
  end_time   time not null,
  done       boolean not null default false,
  series_id  uuid,
  created_at timestamptz not null default now(),
  check (end_time > start_time),
  foreign key (subject_id, user_id) references public.subjects (id, user_id) on delete cascade
);

create index if not exists events_user_date_idx on public.events (user_id, event_date);
create index if not exists events_subject_idx   on public.events (subject_id);
create index if not exists subjects_user_idx    on public.subjects (user_id);

-- ---------- Seguridad: cada usuario solo ve y toca lo suyo ----------
alter table public.subjects enable row level security;
alter table public.events   enable row level security;

drop policy if exists "subjects: solo el propietario" on public.subjects;
create policy "subjects: solo el propietario" on public.subjects
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "events: solo el propietario" on public.events;
create policy "events: solo el propietario" on public.events
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- ---------- Tiempo real (sincronizar entre dispositivos al instante) ----------
do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'subjects') then
    alter publication supabase_realtime add table public.subjects;
  end if;
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'events') then
    alter publication supabase_realtime add table public.events;
  end if;
end $$;
