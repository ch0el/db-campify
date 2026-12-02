import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { demoDataset, DEMO_TODAY } from '../src/lib/demo';
import { addDays, dashboardMetrics, minusYear, ruleHighlights, type DashboardMetrics, type Granularity } from '../src/lib/dashboard';

const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const PROGRAM = '33333333-3333-4333-8333-333333333333';
const data = demoDataset();
let db: PGlite;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`create role authenticated; create role anon; create role service_role bypassrls; create schema auth; create table auth.users(id uuid primary key); create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid$$; grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated;`);
  for (const file of ['202611190001_campify', '202611190002_clear_sample_data', '202611190003_staff_invitations', '202611240001_invitation_service_permissions', '202611300001_dashboard_v4', '202612020001_onboarding'])
    await db.exec(readFileSync(new URL(`../supabase/migrations/${file}.sql`, import.meta.url), 'utf8'));
  await db.exec(`insert into auth.users values ('${USER}'), ('${OTHER}'); insert into public.programs values ('${PROGRAM}', 'Test'); insert into public.program_members values ('${PROGRAM}', '${USER}'); set role authenticated; set request.jwt.claim.sub = '${USER}';`);
  for (let i = 0; i < data.enrollments.length; i += 400)
    await db.query('select public.import_enrollments($1,$2,$3,$4::jsonb)', [PROGRAM, `demo-${i}.csv`, String(i).padStart(64, '0').replace(/[^0-9a-f]/g, 'a'), JSON.stringify(data.enrollments.slice(i, i + 400))]);
  for (const g of data.goals) await db.query('insert into public.goals(program_id, year, target, capacity) values ($1,$2,$3,$4)', [PROGRAM, g.year, g.target, g.capacity]);
}, 60000);
afterAll(async () => { await db?.close(); });

const server = async (season: number, date: string, granularity: Granularity, today: string) =>
  (await db.query<{ m: DashboardMetrics }>('select public.dashboard_metrics($1,$2,$3,$4,$5) as m', [PROGRAM, season, date, granularity, today])).rows[0].m;

describe('dashboard_metrics', () => {
  const cases: [number, string, Granularity, string][] = [
    [2026, DEMO_TODAY, 'week', DEMO_TODAY],
    [2026, DEMO_TODAY, 'day', DEMO_TODAY],
    [2026, '2026-02-10', 'week', DEMO_TODAY],
    [2026, '2026-05-30', 'week', DEMO_TODAY], // selection after "today" clamps to today
    [2025, '2025-06-01', 'week', '2026-11-30'],
    [2026, '2026-11-30', 'day', '2026-11-30'],
    [2023, '2023-03-15', 'day', '2026-11-30'],
    [2027, '2026-11-30', 'week', '2026-11-30'], // season with no data
  ];
  it.each(cases)('matches the browser calculation for %i on %s by %s (today %s)', async (season, date, granularity, today) => {
    expect(await server(season, date, granularity, today)).toEqual(dashboardMetrics(data.enrollments, data.goals, season, date, granularity, today));
  });

  it('computes the V4 widget numbers for the demo clock', async () => {
    const m = await server(2026, DEMO_TODAY, 'week', DEMO_TODAY);
    expect(m.period).toEqual({ start: '2026-04-19', end: '2026-04-25', cutoff: DEMO_TODAY, last_year_cutoff: '2025-04-22' });
    expect(m.enrollment.capacity).toBe(230);
    expect(m.enrollment.filled).toBeGreaterThan(m.enrollment.last_year_filled);
    expect(m.new_players.periods).toHaveLength(13);
    expect(m.new_players.periods.at(-1)!.start).toBe('2026-04-19');
    expect(m.fill_series.at(-1)).toMatchObject({ date: DEMO_TODAY, this_year: m.enrollment.filled, last_year: m.enrollment.last_year_filled });
    expect(m.referrals.reduce((s, r) => s + r.count, 0)).toBe(m.enrollment.filled);
    const confirmed = data.enrollments.filter(r => r.status === 'confirmed' && r.starts_on.startsWith('2026') && r.registered_on <= DEMO_TODAY);
    expect(m.enrollment.filled).toBe(confirmed.length);
    expect(ruleHighlights(m).length).toBeGreaterThanOrEqual(4);
  });

  it('slides the new-player window back for older selections', async () => {
    const m = await server(2026, '2025-12-01', 'week', DEMO_TODAY);
    expect(m.new_players.periods[0].start).toBe('2025-11-30');
  });

  it('rejects non-members, anonymous callers and bad input', async () => {
    await expect(server(2026, DEMO_TODAY, 'month' as Granularity, DEMO_TODAY)).rejects.toThrow('Granularity');
    await db.exec(`set request.jwt.claim.sub = '${OTHER}'`);
    await expect(server(2026, DEMO_TODAY, 'week', DEMO_TODAY)).rejects.toThrow('Program membership required');
    await db.exec(`set request.jwt.claim.sub = ''`);
    await expect(server(2026, DEMO_TODAY, 'week', DEMO_TODAY)).rejects.toThrow('Program membership required');
    await db.exec(`set request.jwt.claim.sub = '${USER}'`);
  });

  it('keeps the highlight cache unreachable from browsers', async () => {
    await expect(db.query('select * from public.assistant_highlights')).rejects.toThrow();
  });
});

describe('onboarding tour flag', () => {
  it('lets staff record their own tour completion but not anyone else’s', async () => {
    await db.query('insert into public.profiles(user_id, display_name, tour_completed_at) values ($1, $2, now())', [USER, 'Mickey']);
    expect((await db.query<{ t: string | null }>('select tour_completed_at as t from public.profiles where user_id = $1', [USER])).rows[0].t).not.toBeNull();
    await expect(db.query('insert into public.profiles(user_id, display_name, tour_completed_at) values ($1, $2, now())', [OTHER, 'Someone'])).rejects.toThrow();
    await db.exec(`set request.jwt.claim.sub = '${OTHER}'`);
    expect((await db.query('select * from public.profiles')).rows).toHaveLength(0);
    await db.query('update public.profiles set tour_completed_at = null');
    await db.exec(`set request.jwt.claim.sub = '${USER}'`);
    expect((await db.query<{ t: string | null }>('select tour_completed_at as t from public.profiles where user_id = $1', [USER])).rows[0].t).not.toBeNull();
  });
});

describe('date helpers', () => {
  it('matches PostgreSQL year arithmetic and week boundaries', () => {
    expect(minusYear('2024-02-29')).toBe('2023-02-28');
    expect(minusYear('2026-04-22')).toBe('2025-04-22');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });
});
