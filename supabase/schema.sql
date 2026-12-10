begin;

create table public.levels (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  parent_level_id uuid references public.levels(id) on delete set null,
  version int not null default 1,
  name text not null,
  entities_json jsonb not null,
  created_at timestamptz not null default now()
);

create table public.playtest_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  level_id uuid not null references public.levels(id) on delete cascade,
  bot_count int not null default 50,
  cleared_count int not null,
  death_points_json jsonb not null,
  diagnosis_text text,
  applied_patch_json jsonb,
  created_at timestamptz not null default now()
);

create index levels_user_id_created_at_idx
  on public.levels (user_id, created_at desc);

create index playtest_runs_level_id_created_at_idx
  on public.playtest_runs (level_id, created_at desc);

alter table public.levels enable row level security;
alter table public.playtest_runs enable row level security;

grant select on public.levels, public.playtest_runs to anon, authenticated;
grant insert on public.levels, public.playtest_runs to authenticated;

create policy levels_select_public on public.levels
  for select to anon, authenticated
  using (true);

create policy levels_insert_own on public.levels
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

create policy playtest_runs_select_public on public.playtest_runs
  for select to anon, authenticated
  using (true);

create policy playtest_runs_insert_own on public.playtest_runs
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

commit;
