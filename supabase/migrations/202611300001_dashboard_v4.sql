-- Dashboard V4: seat capacity, server-side dashboard metrics, and cached AI highlights.

-- Seats available for a camp year. The yearly goal (target) is shown as a share of capacity.
alter table public.goals add column if not exists capacity integer check (capacity between 1 and 1000000);

-- Every number on the V4 overview comes from this function. It runs with the caller's
-- rights, so RLS still applies, and it also checks membership explicitly.
--   p_season       camp year (camp start year), e.g. 2027
--   p_date         selected day; the selected period is that day or its Sunday-to-Saturday week
--   p_granularity  'day' or 'week'
--   p_today        the caller's current date (America/New_York); nothing after it is counted
-- "As of" metrics count confirmed enrollments registered on or before the period cutoff.
-- "Last year" compares camp year p_season - 1 at the same calendar date one year earlier.
create or replace function public.dashboard_metrics(p_program_id uuid, p_season integer, p_date date, p_granularity text, p_today date)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_len integer;
  v_date date;
  v_start date;
  v_end date;
  v_cutoff date;
  v_ly_cutoff date;
  v_window_start date;
  v_target integer;
  v_capacity integer;
  v_result jsonb;
begin
  if auth.uid() is null or not exists (select 1 from public.program_members where program_id = p_program_id and user_id = auth.uid()) then
    raise exception 'Program membership required' using errcode = '42501';
  end if;
  if p_granularity is null or p_granularity not in ('day', 'week') then raise exception 'Granularity must be day or week'; end if;
  if p_season is null or p_season not between 1900 and 2200 then raise exception 'Invalid camp year'; end if;
  if p_date is null or p_today is null then raise exception 'Dates are required'; end if;

  v_len := case p_granularity when 'week' then 7 else 1 end;
  v_date := least(p_date, p_today);
  v_start := case p_granularity when 'week' then v_date - extract(dow from v_date)::integer else v_date end;
  v_end := v_start + v_len - 1;
  v_cutoff := least(v_end, p_today);
  v_ly_cutoff := (v_cutoff - interval '1 year')::date;
  -- Thirteen periods ending with the current period; slides back when the selection is older.
  v_window_start := (case p_granularity when 'week' then p_today - extract(dow from p_today)::integer else p_today end) - 12 * v_len;
  if v_start < v_window_start then v_window_start := v_start; end if;

  select g.target, g.capacity into v_target, v_capacity from public.goals g where g.program_id = p_program_id and g.year = p_season;

  with e as (
    select en.participant_id, en.registered_on, en.school, en.district, en.referral_source,
           extract(year from c.starts_on)::integer as season
    from public.enrollments en
    join public.camps c on c.program_id = en.program_id and c.camp_id = en.camp_id
    where en.program_id = p_program_id and en.status = 'confirmed' and en.registered_on <= p_today
  ),
  cur as (select * from e where season = p_season and registered_on <= v_cutoff),
  prev as (select * from e where season = p_season - 1 and registered_on <= v_ly_cutoff),
  -- New players: first confirmed camp year in all imported history is p_season; dated by their first registration.
  newp as (
    select min(registered_on) as first_on from e group by participant_id having min(season) = p_season
  ),
  windows as (select g as idx, v_window_start + g * v_len as ps from generate_series(0, 12) g),
  fill as (select k, v_cutoff - 7 * (9 - k) as d from generate_series(0, 9) k),
  school_rows as (
    select school, count(*)::integer as n, mode() within group (order by district collate "C") as district
    from cur where school <> 'Unknown' group by school
  ),
  prev_schools as (select school, count(*)::integer as n from prev where school <> 'Unknown' group by school),
  best as (
    select case p_granularity when 'week' then first_on - extract(dow from first_on)::integer else first_on end as ps, count(*)::integer as n
    from newp where first_on <= v_cutoff group by 1 order by 2 desc, 1 limit 1
  )
  select jsonb_build_object(
    'season', p_season,
    'granularity', p_granularity,
    'today', p_today,
    'period', jsonb_build_object('start', v_start, 'end', v_end, 'cutoff', v_cutoff, 'last_year_cutoff', v_ly_cutoff),
    'enrollment', jsonb_build_object(
      'filled', (select count(*) from cur),
      'last_year_filled', (select count(*) from prev),
      'period_added', (select count(*) from cur where registered_on >= v_start),
      'target', v_target,
      'capacity', v_capacity
    ),
    'fill_series', (select jsonb_agg(jsonb_build_object(
        'date', f.d,
        'this_year', (select count(*) from e where season = p_season and registered_on <= f.d),
        'last_year', (select count(*) from e where season = p_season - 1 and registered_on <= (f.d - interval '1 year')::date)
      ) order by f.k) from fill f),
    'new_players', jsonb_build_object(
      'selected', (select count(*) from newp where first_on between v_start and v_cutoff),
      'previous', (select count(*) from newp where first_on between v_start - v_len and v_start - 1),
      'periods', (select jsonb_agg(jsonb_build_object(
          'start', w.ps,
          'count', (select count(*) from newp where first_on between w.ps and w.ps + v_len - 1)
        ) order by w.idx) from windows w),
      'best', (select jsonb_build_object('start', b.ps, 'count', b.n) from best b)
    ),
    'referrals', coalesce((select jsonb_agg(jsonb_build_object('name', r.referral_source, 'count', r.n) order by r.n desc, r.referral_source collate "C")
      from (select referral_source, count(*)::integer as n from cur group by referral_source) r), '[]'::jsonb),
    'schools', coalesce((select jsonb_agg(jsonb_build_object('name', s.school, 'district', s.district, 'count', s.n, 'last_year_count', coalesce(p.n, 0)) order by s.n desc, s.school collate "C")
      from (select * from school_rows order by n desc, school collate "C" limit 15) s left join prev_schools p using (school)), '[]'::jsonb),
    'school_count', (select count(*) from school_rows)
  ) into v_result;
  return v_result;
end;
$$;

revoke all on function public.dashboard_metrics(uuid, integer, date, text, date) from public;
grant execute on function public.dashboard_metrics(uuid, integer, date, text, date) to authenticated;

-- AI weekly highlights, cached per program, period, and exact metrics so unchanged data is never re-billed.
-- Written only by the campify-assistant Edge Function (service role), never by browsers.
create table if not exists public.assistant_highlights (
  program_id uuid not null references public.programs on delete cascade,
  cache_key text not null check (length(cache_key) between 1 and 200),
  content jsonb not null,
  created_at timestamptz not null default now(),
  primary key (program_id, cache_key)
);
alter table public.assistant_highlights enable row level security;
revoke all on public.assistant_highlights from anon, authenticated;
grant select, insert, update, delete on public.assistant_highlights to service_role;
