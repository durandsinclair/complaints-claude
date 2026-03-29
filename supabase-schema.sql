-- =============================================
-- THE COMPLAINT REGISTRY — Supabase Schema
-- =============================================
-- Run this in your Supabase SQL Editor (Dashboard → SQL Editor → New Query)
-- This creates the tables, indexes, and Row Level Security policies.

-- 1. SESSIONS TABLE
create table if not exists sessions (
  id uuid default gen_random_uuid() primary key,
  created_at timestamptz default now() not null,
  ended_at timestamptz,
  duration_minutes integer default 0,
  total_complaints integer default 0,
  complaints_per_hour numeric(6,1) default 0,
  notes text,
  is_active boolean default true
);

-- 2. COMPLAINTS TABLE
create table if not exists complaints (
  id uuid default gen_random_uuid() primary key,
  session_id uuid references sessions(id) on delete cascade not null,
  complaint_text text not null,
  categories text[] not null default '{}',
  source_text text,
  complained_at timestamptz default now() not null,
  created_at timestamptz default now() not null
);

-- 3. INDEXES
create index if not exists idx_complaints_session_id on complaints(session_id);
create index if not exists idx_sessions_created_at on sessions(created_at desc);
create index if not exists idx_complaints_complained_at on complaints(complained_at);

-- 4. ROW LEVEL SECURITY
-- For a personal app, we allow all operations with the anon key.
-- If you want per-user auth later, add user_id columns and tighten these policies.

alter table sessions enable row level security;
alter table complaints enable row level security;

-- Allow all operations for anon users (single-user personal app)
create policy "Allow all on sessions" on sessions
  for all using (true) with check (true);

create policy "Allow all on complaints" on complaints
  for all using (true) with check (true);

-- 5. HELPER VIEW: session summary with category counts
create or replace view session_summaries as
select
  s.id,
  s.created_at,
  s.ended_at,
  s.duration_minutes,
  s.total_complaints,
  s.complaints_per_hour,
  s.is_active,
  s.notes,
  coalesce(
    (select jsonb_object_agg(cat, cnt) from (
      select unnest(c.categories) as cat, count(*) as cnt
      from complaints c where c.session_id = s.id
      group by cat
    ) sub),
    '{}'::jsonb
  ) as category_breakdown
from sessions s
order by s.created_at desc;
