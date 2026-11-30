import type { Enrollment, Goal } from './types';

export type Granularity = 'day' | 'week';
export interface DashboardMetrics {
  season: number;
  granularity: Granularity;
  today: string;
  period: { start: string; end: string; cutoff: string; last_year_cutoff: string };
  enrollment: { filled: number; last_year_filled: number; period_added: number; target: number | null; capacity: number | null };
  fill_series: { date: string; this_year: number; last_year: number }[];
  new_players: { selected: number; previous: number; periods: { start: string; count: number }[]; best: { start: string; count: number } | null };
  referrals: { name: string; count: number }[];
  schools: { name: string; district: string; count: number; last_year_count: number }[];
  school_count: number;
}

// Date helpers on YYYY-MM-DD strings, in UTC so the result never depends on the browser's time zone.
const parse = (iso: string) => new Date(`${iso}T00:00:00Z`);
export const addDays = (iso: string, days: number) => { const d = parse(iso); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
export const dayOfWeek = (iso: string) => parse(iso).getUTCDay();
export const periodStart = (iso: string, granularity: Granularity) => granularity === 'week' ? addDays(iso, -dayOfWeek(iso)) : iso;
/** Same calendar date one year earlier; Feb 29 becomes Feb 28, matching PostgreSQL's `date - interval '1 year'`. */
export function minusYear(iso: string) {
  const [y, m, d] = iso.split('-').map(Number);
  const last = new Date(Date.UTC(y - 1, m, 0)).getUTCDate();
  return `${y - 1}-${String(m).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}
/** Same calendar date n years later (n may be negative), clamping Feb 29 to Feb 28. */
export function addYears(iso: string, n: number) {
  const [y, m, d] = iso.split('-').map(Number);
  const last = new Date(Date.UTC(y + n, m, 0)).getUTCDate();
  return `${y + n}-${String(m).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}
const byte = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0; // PostgreSQL COLLATE "C"

/**
 * Browser copy of public.dashboard_metrics (supabase/migrations/202611300001_dashboard_v4.sql).
 * Used for the in-memory demo; tests/dashboard.test.ts checks both produce identical results.
 */
export function dashboardMetrics(rows: Enrollment[], goals: Goal[], season: number, date: string, granularity: Granularity, today: string): DashboardMetrics {
  const len = granularity === 'week' ? 7 : 1;
  const selected = date < today ? date : today;
  const start = periodStart(selected, granularity);
  const end = addDays(start, len - 1);
  const cutoff = end < today ? end : today;
  const lyCutoff = minusYear(cutoff);
  let windowStart = addDays(periodStart(today, granularity), -12 * len);
  if (start < windowStart) windowStart = start;
  const goal = goals.find(g => g.year === season);

  const e = rows.filter(r => r.status === 'confirmed' && r.registered_on <= today).map(r => ({ ...r, season: Number(r.starts_on.slice(0, 4)) }));
  const cur = e.filter(r => r.season === season && r.registered_on <= cutoff);
  const prev = e.filter(r => r.season === season - 1 && r.registered_on <= lyCutoff);
  // New players: first confirmed camp year in all imported history is this season; dated by their first registration.
  const first = new Map<string, { season: number; on: string }>();
  for (const r of e) { const f = first.get(r.participant_id); first.set(r.participant_id, { season: Math.min(f?.season ?? Infinity, r.season), on: f && f.on < r.registered_on ? f.on : r.registered_on }); }
  const newp = [...first.values()].filter(f => f.season === season).map(f => f.on);
  const countBetween = (from: string, to: string) => newp.filter(d => d >= from && d <= to).length;

  const bestCounts = new Map<string, number>();
  for (const d of newp) if (d <= cutoff) { const ps = periodStart(d, granularity); bestCounts.set(ps, (bestCounts.get(ps) ?? 0) + 1); }
  const best = [...bestCounts].sort((a, b) => b[1] - a[1] || byte(a[0], b[0]))[0];

  const tally = (list: typeof e, key: 'referral_source' | 'school') => { const m = new Map<string, number>(); for (const r of list) m.set(r[key], (m.get(r[key]) ?? 0) + 1); return m; };
  const referrals = [...tally(cur, 'referral_source')].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || byte(a.name, b.name));
  const known = cur.filter(r => r.school !== 'Unknown');
  const prevSchools = tally(prev.filter(r => r.school !== 'Unknown'), 'school');
  const schoolRows = [...tally(known, 'school')].map(([name, count]) => {
    const districts = new Map<string, number>();
    for (const r of known) if (r.school === name) districts.set(r.district, (districts.get(r.district) ?? 0) + 1);
    const district = [...districts].sort((a, b) => b[1] - a[1] || byte(a[0], b[0]))[0][0];
    return { name, district, count, last_year_count: prevSchools.get(name) ?? 0 };
  }).sort((a, b) => b.count - a.count || byte(a.name, b.name));

  return {
    season, granularity, today,
    period: { start, end, cutoff, last_year_cutoff: lyCutoff },
    enrollment: { filled: cur.length, last_year_filled: prev.length, period_added: cur.filter(r => r.registered_on >= start).length, target: goal?.target ?? null, capacity: goal?.capacity ?? null },
    fill_series: Array.from({ length: 10 }, (_, k) => {
      const d = addDays(cutoff, -7 * (9 - k)); const ly = minusYear(d);
      return { date: d, this_year: e.filter(r => r.season === season && r.registered_on <= d).length, last_year: e.filter(r => r.season === season - 1 && r.registered_on <= ly).length };
    }),
    new_players: {
      selected: countBetween(start, cutoff),
      previous: countBetween(addDays(start, -len), addDays(start, -1)),
      periods: Array.from({ length: 13 }, (_, i) => { const ps = addDays(windowStart, i * len); return { start: ps, count: countBetween(ps, addDays(ps, len - 1)) }; }),
      best: best ? { start: best[0], count: best[1] } : null,
    },
    referrals,
    schools: schoolRows.slice(0, 15),
    school_count: schoolRows.length,
  };
}

/** Plain-language highlights computed from the metrics. Shown in demo mode and whenever the AI assistant is unavailable. */
export function ruleHighlights(m: DashboardMetrics): { lead: string; detail: string }[] {
  const out: { lead: string; detail: string }[] = [];
  const unit = m.granularity === 'week' ? 'week' : 'day';
  const before = unit === 'week' ? 'last week' : 'the previous day';
  const np = m.new_players; const diff = np.selected - np.previous;
  const isBest = np.best && np.best.start === m.period.start && np.selected > 0;
  out.push({ lead: `${np.selected} new player${np.selected === 1 ? '' : 's'}`, detail: `${isBest ? `best ${unit} of the season, ` : ''}${diff === 0 ? `same as ${before}` : `${diff > 0 ? 'up' : 'down'} ${Math.abs(diff)} from ${before}`}.` });
  const { filled, last_year_filled, capacity, target } = m.enrollment;
  const seats = capacity ?? target;
  const change = last_year_filled ? Math.round((filled - last_year_filled) / last_year_filled * 100) : null;
  out.push({ lead: seats ? `${Math.round(filled / seats * 100)}% of seats filled` : `${filled} enrolled`, detail: `${seats ? `(${filled}/${seats}), ` : ''}${change === null ? 'no enrollments at this point last year to compare.' : `running ${Math.abs(change)}% ${change >= 0 ? 'ahead of' : 'behind'} this time last year.`}` });
  const [top, second] = m.schools;
  if (top) out.push({ lead: `${top.name}`, detail: `leads feeder schools at ${Math.round(top.count / Math.max(1, filled) * 100)}% of enrollment${second ? `; ${second.name} follows at ${Math.round(second.count / Math.max(1, filled) * 100)}%` : ''}.` });
  const [ref] = m.referrals;
  if (ref) out.push({ lead: ref.name, detail: `accounts for ${ref.count} of ${filled} sign-ups.` });
  if (target) {
    const left = Math.max(0, target - filled);
    out.push({ lead: left ? `${left} seats to goal` : 'Goal reached', detail: left ? `of ${target} for the ${m.season} camp year.` : `${filled} enrolled against a goal of ${target}.` });
  }
  return out;
}
