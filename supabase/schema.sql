-- EEG Recorder database setup.
-- Run this once in Supabase: Dashboard -> SQL Editor -> New query -> paste -> Run.
--
-- Each recording belongs to the account that made it. Row Level Security (RLS)
-- makes the database itself refuse to show or change anyone else's rows,
-- even though the website's "anon" key is public.

create table if not exists public.recordings (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at        timestamptz not null default now(),
  subject_name      text not null check (char_length(subject_name) between 1 and 100),
  handedness        text check (handedness in ('left', 'right', '')),
  label             text check (char_length(label) <= 100),
  notes             text check (char_length(notes) <= 500),
  duration_seconds  real,
  sample_count      integer,
  avg_attention     real,
  avg_meditation    real,
  source            text not null default 'headset' check (source in ('headset', 'simulator', 'import')),
  -- one object per second: {time, poorSignal, attention, meditation,
  --   delta, theta, lowAlpha, highAlpha, lowBeta, highBeta, lowGamma, highGamma, blinkStrength}
  samples           jsonb not null default '[]'::jsonb,
  -- keep single rows reasonable (about 1 hour of data is well under this)
  constraint samples_size check (pg_column_size(samples) < 5000000)
);

create index if not exists recordings_user_created_idx
  on public.recordings (user_id, created_at desc);

alter table public.recordings enable row level security;

drop policy if exists "Users read own recordings"   on public.recordings;
drop policy if exists "Users insert own recordings" on public.recordings;
drop policy if exists "Users update own recordings" on public.recordings;
drop policy if exists "Users delete own recordings" on public.recordings;

create policy "Users read own recordings"
  on public.recordings for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users insert own recordings"
  on public.recordings for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Users update own recordings"
  on public.recordings for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Users delete own recordings"
  on public.recordings for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- Logged-out visitors get nothing at all.
revoke all on public.recordings from anon;
grant select, insert, update, delete on public.recordings to authenticated;
