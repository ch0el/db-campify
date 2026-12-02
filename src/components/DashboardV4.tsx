import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { addDays, addYears, dashboardMetrics, ruleHighlights, type DashboardMetrics, type Granularity } from '../lib/dashboard';
import { askAssistant, loadDashboardMetrics, loadHighlights, type AssistantRequest } from '../lib/supabase';
import type { Dataset, Profile } from '../lib/types';

// Date labels use UTC so YYYY-MM-DD strings never shift with the browser's time zone.
const fmt = (iso: string, opts: Intl.DateTimeFormatOptions) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', ...opts });
const shortDate = (iso: string) => fmt(iso, { month: 'short', day: 'numeric' });
const slashDate = (iso: string) => fmt(iso, { month: 'numeric', day: 'numeric' });
function rangeLabel(m: Pick<DashboardMetrics, 'granularity' | 'period'>) {
  const { start, end } = m.period;
  if (m.granularity === 'day') return shortDate(start);
  return start.slice(5, 7) === end.slice(5, 7) ? `${shortDate(start)}–${fmt(end, { day: 'numeric' })}` : `${shortDate(start)}–${shortDate(end)}`;
}
const pct = (n: number, d: number) => d ? Math.round(n / d * 100) : 0;
export const teamworksSurveyUrl = import.meta.env.VITE_TEAMWORKS_SURVEY_URL as string | undefined;

interface Props {
  data: Dataset; profile: Profile; season: number; seasons: number[]; onSeason: (season: number) => void;
  today: string; programId: string; demo: boolean; onOpen: (page: string) => void;
}

export function DashboardV4({ data, profile, season, seasons, onSeason, today, programId, demo, onOpen }: Props) {
  const [granularity, setGranularity] = useState<Granularity>('week');
  // Comparisons stay aligned: a camp year opens on today's calendar date in that year (never after today).
  const anchor = (s: number) => { const d = addYears(today, s - Number(today.slice(0, 4))); return d > today ? today : d; };
  const [date, setDate] = useState(() => anchor(season));
  const [server, setServer] = useState<{ key: string; metrics: DashboardMetrics | null } | null>(null);
  const [serverError, setServerError] = useState('');
  useEffect(() => setDate(anchor(season)), [season, today]);

  // Live workspaces read every number from public.dashboard_metrics; the demo (and a database
  // without the V4 migration) uses the identical browser calculation.
  const local = useMemo(() => dashboardMetrics(data.enrollments, data.goals, season, date, granularity, today), [data, season, date, granularity, today]);
  const key = `${programId}:${season}:${date}:${granularity}:${today}:${data.enrollments.length}:${JSON.stringify(data.goals)}`;
  useEffect(() => {
    if (demo || !programId) return;
    let active = true; setServerError('');
    loadDashboardMetrics(programId, season, date, granularity, today)
      .then(metrics => { if (active) setServer({ key, metrics }); })
      .catch(e => { if (active) { setServer({ key, metrics: null }); setServerError(e instanceof Error ? e.message : 'Dashboard metrics could not be loaded.'); } });
    return () => { active = false; };
  }, [key, demo]);
  const live = !demo && server?.key === key ? server.metrics : null;
  const m = live ?? local;
  const has = (feature: Profile['features'][number]) => profile.features.includes(feature);
  const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
  const request: AssistantRequest = { program_id: programId, season, date, granularity, today };

  return <div className="v4-layout">
    <div className="v4-left">
      <h1 className="greeting">Good {hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening'}, {profile.display_name.split(' ')[0] || 'Mickey'}!</h1>
      {!demo && server?.key === key && !server.metrics && <p className="v4-notice" role="status">{serverError ? `Server metrics failed (${serverError}). ` : 'Server metrics are not installed yet. '}Showing the same numbers calculated in your browser.</p>}
      <div className="v4-row v4-row-top">
        {has('enrollment') && <EnrollmentCard m={m} />}
        {has('players') && <NewPlayers m={m} onGranularity={setGranularity} onDate={setDate} />}
      </div>
      <div className="v4-row v4-row-bottom">
        {has('enrollment') && <Distribution m={m} seasons={seasons} onSeason={onSeason} onOpen={onOpen} />}
        {has('demographics') && <FeederSchools m={m} onOpen={onOpen} />}
      </div>
    </div>
    <div className="v4-right">
      {has('calendar') && <StatsCalendar m={m} today={today} onGranularity={setGranularity} onDate={setDate} />}
      <Highlights m={m} demo={demo} ready={demo || server?.key === key} request={request} />
    </div>
  </div>;
}

function Arrow({ up, className = '' }: { up: boolean; className?: string }) {
  return <svg className={`v4-arrow ${className}`} viewBox="0 0 36 54" aria-hidden="true" style={up ? undefined : { transform: 'rotate(180deg)' }}><path d="M18 52V4M33 19L18 4L3 19" fill="none" stroke="currentColor" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

function EnrollmentCard({ m }: { m: DashboardMetrics }) {
  const { filled, last_year_filled: last, period_added: added, capacity, target } = m.enrollment;
  const seats = capacity ?? target;
  const change = last ? Math.round((filled - last) / last * 100) : null;
  const value = (n: number) => seats ? n / seats * 100 : n;
  const series = m.fill_series;
  const max = Math.max(1, ...series.flatMap(p => [value(p.this_year), value(p.last_year)])) * 1.08;
  const W = 184, H = 82;
  const pt = (i: number, v: number) => `${(i / (series.length - 1) * W).toFixed(1)},${(H - v / max * H).toFixed(1)}`;
  const now = series.map((p, i) => pt(i, value(p.this_year))).join(' ');
  const before = series.map((p, i) => pt(i, value(p.last_year))).join(' ');
  const endY = H - value(filled) / max * H;
  const unit = m.granularity === 'week' ? 'this week' : 'today';
  return <section data-tour="enrollment" className="panel v4-red v4-enrollment" aria-label="Enrollment compared with this time last year">
    <div className="v4-heading"><h2>Enrollment</h2><span className="v4-chip-dark" title={`Confirmed enrollments registered ${unit === 'today' ? 'on the selected day' : 'in the selected week'}`}>{added >= 0 ? '+' : ''}{added} {seats ? 'seats' : 'enrolled'}</span></div>
    <div className="v4-big">{change !== null && change !== 0 && <Arrow up={change > 0} />}<strong>{change === null ? filled : `${Math.abs(change)}%`}</strong></div>
    <p className="v4-sub">{change === null ? 'enrolled so far · no data last year' : `${change > 0 ? 'ahead of' : change < 0 ? 'behind' : 'level with'} this time last year`}</p>
    <div className="v4-fill-chart">
      <span className="v4-fill-label" style={{ top: `${Math.max(0, endY - 26)}px` }}>{seats ? `${pct(filled, seats)}% full` : `${filled} enrolled`}</span>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`${seats ? 'Percent of seats filled' : 'Enrollments'} by week, this year versus last year. Now ${filled} this year and ${last} last year.`}>
        <polygon points={`0,${H} ${now} ${W},${H}`} fill="rgba(255,255,255,.22)" />
        <polyline points={before} fill="none" stroke="rgba(255,255,255,.85)" strokeWidth="1.5" strokeDasharray="4 3" vectorEffect="non-scaling-stroke" />
        <polyline points={now} fill="none" stroke="#fff" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
      </svg>
      <i className="v4-fill-dot" style={{ top: `${endY}px` }} />
    </div>
    <div className="v4-axis"><span>{shortDate(series[0].date)}</span><span>{shortDate(series.at(-1)!.date)}</span></div>
    <div className="v4-legend-line"><span><i className="solid" />{filled} this yr</span><span><i className="dashed" />{last} last yr</span></div>
  </section>;
}

function Segments({ value, onChange, labels }: { value: Granularity; onChange: (g: Granularity) => void; labels: [string, string] }) {
  return <div className="v4-segments" role="group" aria-label="View stats by">
    <button aria-pressed={value === 'day'} className={value === 'day' ? 'active' : ''} onClick={() => onChange('day')}>{labels[0]}</button>
    <button aria-pressed={value === 'week'} className={value === 'week' ? 'active' : ''} onClick={() => onChange('week')}>{labels[1]}</button>
  </div>;
}

function NewPlayers({ m, onGranularity, onDate }: { m: DashboardMetrics; onGranularity: (g: Granularity) => void; onDate: (d: string) => void }) {
  const { periods, selected, previous } = m.new_players;
  const sel = Math.max(0, periods.findIndex(p => p.start === m.period.start));
  const max = Math.max(1, ...periods.map(p => p.count));
  const W = 414, B = 104, T = 122, step = (W - 20) / 12;
  const cx = (i: number) => i * step + 10;
  const h = (n: number) => n ? 14 + n / max * 78 : 4;
  const diff = selected - previous;
  const isWeek = m.granularity === 'week';
  const labelled = periods.map((_, i) => i).filter(i => (i % 2 === 0 || i === periods.length - 1) && Math.abs(i - sel) > 1);
  return <section data-tour="new-players" className="panel v4-players" aria-label="New players">
    <div className="v4-heading"><h2>New players</h2><Segments value={m.granularity} onChange={onGranularity} labels={['Day', 'Week']} /></div>
    <div className="v4-readout"><strong>{selected}</strong><div><span>new player{selected === 1 ? '' : 's'}</span><small>{isWeek ? `Week of ${shortDate(m.period.start)}` : shortDate(m.period.start)} · {diff === 0 ? '–' : diff > 0 ? '▲' : '▼'} {Math.abs(diff)} vs {isWeek ? 'last week' : 'previous day'}</small></div></div>
    <div className="v4-timeline">
      <svg viewBox={`0 0 ${W} 160`} role="img" aria-label={`New players per ${isWeek ? 'week' : 'day'}: ${periods.map(p => `${shortDate(p.start)} ${p.count}`).join(', ')}`}>
        {periods.map((p, i) => <rect key={p.start} className={`v4-bar ${i < sel ? 'past' : i === sel ? 'chosen' : 'later'}`} x={cx(i) - 10} y={B - h(p.count)} width="20" height={h(p.count)} rx={Math.min(10, h(p.count) / 2)} onClick={() => onDate(p.start)}><title>{`${isWeek ? 'Week of ' : ''}${shortDate(p.start)}: ${p.count} new`}</title></rect>)}
        <line x1={cx(sel)} x2={cx(sel)} y1={B - h(periods[sel]?.count ?? 0) - 12} y2={T} stroke="#121212" strokeWidth="2" />
        <circle cx={cx(sel)} cy={B - h(periods[sel]?.count ?? 0) - 14} r="7" fill="#121212" />
        <line x1="0" x2={W} y1={T} y2={T} stroke="#b0a89c" strokeWidth="2" />
        <line x1="0" x2={cx(sel)} y1={T} y2={T} stroke="#c14242" strokeWidth="2" />
        <circle cx={cx(sel)} cy={T} r="8" fill="#fff" stroke="#121212" strokeWidth="1.5" />
        {labelled.map(i => <text key={i} x={i === periods.length - 1 ? W : cx(i) - 10} y="150" textAnchor={i === periods.length - 1 ? 'end' : 'start'} className="v4-tick">{slashDate(periods[i].start)}</text>)}
        <rect x={Math.min(W - 56, Math.max(0, cx(sel) - 27))} y="136" width="54" height="19" rx="9.5" fill="#121212" />
        <text x={Math.min(W - 29, Math.max(27, cx(sel)))} y="149" textAnchor="middle" className="v4-tick selected">{shortDate(periods[sel]?.start ?? m.period.start).toUpperCase()}</text>
      </svg>
      <input className="v4-slider" type="range" min={0} max={periods.length - 1} value={sel} aria-label={`Select ${isWeek ? 'week' : 'day'}`} aria-valuetext={`${shortDate(periods[sel]?.start ?? m.period.start)}: ${selected} new players`} onChange={e => onDate(periods[Number(e.target.value)].start)} />
    </div>
  </section>;
}

function StatsCalendar({ m, today, onGranularity, onDate }: { m: DashboardMetrics; today: string; onGranularity: (g: Granularity) => void; onDate: (d: string) => void }) {
  const weekStart = addDays(m.period.start, -new Date(`${m.period.start}T00:00:00Z`).getUTCDay());
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
  const isWeek = m.granularity === 'week';
  return <section data-tour="stats-by" className="panel v4-red v4-calendar" aria-label="Choose the period for dashboard stats">
    <div className="v4-heading"><h2>View stats by</h2><div className="v4-range"><button aria-label={`Previous ${isWeek ? 'week' : 'day'}`} onClick={() => onDate(addDays(m.period.start, isWeek ? -7 : -1))}>‹</button><span>{isWeek ? 'Week' : 'Day'} · {rangeLabel(m)}</span><button aria-label={`Next ${isWeek ? 'week' : 'day'}`} disabled={m.period.end >= today} onClick={() => onDate(addDays(m.period.start, isWeek ? 7 : 1))}>›</button></div></div>
    <Segments value={m.granularity} onChange={onGranularity} labels={['Daily', 'Weekly']} />
    <div className="v4-weekdays" aria-hidden="true">{['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(d => <span key={d}>{d}</span>)}</div>
    <div className={`v4-week ${isWeek ? 'banded' : ''}`}>{days.map(d => {
      const future = d > today; const chosen = !isWeek && d === m.period.start;
      return <button key={d} className={`v4-day ${future ? 'future' : ''} ${chosen ? 'chosen' : ''} ${d === today ? 'today' : ''}`} disabled={future} aria-pressed={isWeek ? undefined : chosen} aria-label={`${fmt(d, { weekday: 'long', month: 'long', day: 'numeric' })}${d === today ? ', today' : ''}`} onClick={() => onDate(d)}>
        {d === today ? <><img src="/figma/32-69-imgMascotBaseballPlaceholder.svg" alt="" /><span className="v4-today-badge">{Number(d.slice(8))}</span></> : Number(d.slice(8))}
      </button>;
    })}</div>
  </section>;
}

const sliceColors = ['#c94a46', '#8f887b', '#121212', '#f5f2ec'];
function Distribution({ m, seasons, onSeason, onOpen }: { m: DashboardMetrics; seasons: number[]; onSeason: (s: number) => void; onOpen: (page: string) => void }) {
  const { filled, capacity, target } = m.enrollment;
  const seats = Math.max(capacity ?? target ?? filled, filled);
  const sources = m.referrals.length > 4 ? [...m.referrals.slice(0, 3), { name: 'Other', count: m.referrals.slice(3).reduce((s, r) => s + r.count, 0) }] : m.referrals;
  const open = seats - filled;
  const slices = [...sources.map((s, i) => ({ ...s, color: sliceColors[i] })), ...(open > 0 ? [{ name: 'Open seats', count: open, color: '#bdb6aa' }] : [])];
  const R = 95, C = 2 * Math.PI * R, gap = slices.length > 1 ? 1.5 : 0;
  let offset = 0;
  const goalAngle = target && seats ? Math.min(1, target / seats) * 2 * Math.PI - Math.PI / 2 : null;
  const goalLabel = capacity && target ? `Goal (${pct(target, capacity)}%)` : 'Goal';
  // Clicking a legend row highlights its slice and shows it in the centre; clicking again resets.
  const [chosen, setChosen] = useState<string | null>(null);
  const picked = slices.find(s => s.name === chosen) ?? null;
  useEffect(() => setChosen(null), [m.season, m.period.start, m.granularity]);
  const isOpen = picked?.name === 'Open seats';
  return <section data-tour="distribution" className="panel v4-distribution" aria-label="Enrollment distribution">
    <div className="v4-heading"><h2>Enrollment distribution</h2><label className="v4-season"><span className="sr-only">Camp year</span><select value={m.season} onChange={e => onSeason(Number(e.target.value))}>{seasons.map(s => <option key={s} value={s}>{s} camps</option>)}</select></label></div>
    <div className="v4-survey"><span className="v4-tag">Survey Q</span><span className="v4-question">“How did you hear about us?”</span>{teamworksSurveyUrl && <a className="v4-teamworks" href={teamworksSurveyUrl} target="_blank" rel="noreferrer">Edit in Teamworks ↗</a>}</div>
    <div className="v4-donut-layout">
      <div className="v4-donut">
        <svg viewBox="0 0 229 229" role="img" aria-label={`${filled} of ${seats} seats filled. ${slices.map(s => `${s.name}: ${s.count}`).join(', ')}${target ? `. Goal ${target}.` : ''}`}>
          <g transform="rotate(-90 114.5 114.5)">{filled + open === 0 ? <circle cx="114.5" cy="114.5" r={R} fill="none" stroke="#bdb6aa" strokeWidth="30" /> : slices.map(s => {
            const len = Math.max(0, s.count / (filled + open) * C - gap);
            const faded = picked && picked !== s;
            const round = picked === s && len > 12; // rounded ends need room inside the slice
            const shown = round ? len - 30 : len;
            const el = <circle key={s.name} className="v4-slice" cx="114.5" cy="114.5" r={R} fill="none" stroke={faded ? '#e2dcd2' : s.color} strokeWidth="30" strokeLinecap={round ? 'round' : 'butt'} strokeDasharray={`${shown} ${C - shown}`} strokeDashoffset={-(offset + (round ? 15 : 0))}><title>{`${s.name}: ${s.count}`}</title></circle>;
            offset += s.count / (filled + open) * C; return el;
          })}</g>
          {goalAngle !== null && <circle cx={114.5 + R * Math.cos(goalAngle)} cy={114.5 + R * Math.sin(goalAngle)} r="8" fill="#121212" stroke="#d1cbc0" strokeWidth="3"><title>{`Goal: ${target}`}</title></circle>}
        </svg>
        {picked
          ? <div className="v4-donut-center" aria-live="polite"><span>{picked.name}</span><div><strong>{picked.count}</strong><em>/{isOpen ? seats : filled}</em></div><small>{isOpen ? `${pct(picked.count, seats)}% still open` : `${pct(picked.count, filled)}% of sign-ups`}</small></div>
          : <div className="v4-donut-center"><span>Seats filled</span><div><strong>{filled}</strong>{seats > filled || capacity ? <em>/{seats}</em> : null}</div><small>{capacity || target ? `${pct(filled, seats)}% full` : 'set seats on Goals'}</small></div>}
      </div>
      <div className="v4-legend">
        {slices.map(s => <button key={s.name} className={`v4-legend-row v4-legend-button ${picked && picked !== s ? 'faded' : ''}`} aria-pressed={picked === s} onClick={() => setChosen(picked === s ? null : s.name)}><i style={{ background: s.color }} /><span>{s.name}</span><b>{s.count}</b></button>)}
        {!slices.length && <p className="v4-empty">No enrollments yet for this camp year.</p>}
        {target ? <><hr /><div className="v4-legend-row goal"><i /><span>{goalLabel}</span><b>{target}</b></div><small>{filled >= target ? 'Goal reached' : `${target - filled} more to reach the goal`}</small></> : <button className="v4-link" onClick={() => onOpen('goals')}>Set a goal and seat count</button>}
      </div>
    </div>
  </section>;
}

function schoolParts(name: string) {
  const level = /middle/i.test(name) && /high/i.test(name) ? 'Middle + High' : /middle/i.test(name) ? 'Middle' : /high/i.test(name) ? 'High' : /elementary/i.test(name) ? 'Elementary' : '';
  return { short: name.replace(/\s+(Middle|High|Elementary)(\s+School)?$/i, '').replace(/\s+School$/i, '') || name, level };
}
function FeederSchools({ m, onOpen }: { m: DashboardMetrics; onOpen: (page: string) => void }) {
  const { filled, last_year_filled: last } = m.enrollment;
  const top = m.schools.slice(0, 5);
  const others = m.school_count - top.length;
  const otherShare = pct(filled - top.reduce((s, r) => s + r.count, 0), filled);
  return <section data-tour="feeder-schools" className="panel v4-red v4-schools" aria-label="Feeder schools">
    <div className="v4-schools-head"><h2><button className="v4-heading-link" onClick={() => onOpen('demographics')}>Feeder schools</button></h2><p>% of total enrollment</p></div>
    <ol>{top.map(s => {
      const share = pct(s.count, filled); const before = last ? s.last_year_count / last * 100 : 0; const nowShare = filled ? s.count / filled * 100 : 0;
      const { short, level } = schoolParts(s.name);
      return <li key={s.name} title={`${s.name}: ${s.count} of ${filled} (${share}%); ${s.last_year_count} of ${last} at this time last year`}>
        <span className="v4-share">{Math.abs(nowShare - before) < 0.5 ? <span className="v4-flat">–</span> : <Arrow up={nowShare > before} className="small" />}{share}%</span>
        <span className="v4-school"><b>{short}</b><small>{[level, s.district].filter(Boolean).join(' · ')}</small></span>
      </li>;
    })}</ol>
    {!top.length && <p className="v4-empty">No school data for this period.</p>}
    {others > 0 && <small className="v4-schools-foot">+ {others} other school{others === 1 ? '' : 's'} · {otherShare}%</small>}
  </section>;
}

type Turn = { role: 'user' | 'assistant'; content: string; error?: boolean };
function Highlights({ m, demo, ready, request }: { m: DashboardMetrics; demo: boolean; ready: boolean; request: AssistantRequest }) {
  const fallback = useMemo(() => ruleHighlights(m), [m]);
  const [ai, setAi] = useState<{ highlights: { lead: string; detail: string }[]; questions: string[] } | null>(null);
  const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const [aiError, setAiError] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState(''); const [asking, setAsking] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  // One model call at a time: a question waits for an in-flight summary, so the free tier is not hit with a burst.
  const inflight = useRef<Promise<unknown>>(Promise.resolve());
  const context = JSON.stringify(request);
  const metricsKey = JSON.stringify(m);

  useEffect(() => { setTurns([]); }, [context]);
  useEffect(() => {
    if (demo || !request.program_id) { setAi(null); return; }
    // Wait for the server's metrics so a summary is requested once per period, not again when they replace the browser estimate.
    if (!ready) return;
    let active = true; setStatus('loading');
    // Wait briefly so dragging the slider does not request a summary for every period passed.
    const timer = window.setTimeout(() => {
      const call = inflight.current.then(() => loadHighlights(request));
      inflight.current = call.catch(() => undefined);
      call.then(r => { if (active) { setAi(r); setStatus('idle'); } })
        .catch(e => { if (active) { setAi(null); setAiError(e instanceof Error ? e.message : ''); setStatus('error'); } });
    }, 450);
    return () => { active = false; window.clearTimeout(timer); };
  }, [context, metricsKey, demo, ready]);
  useEffect(() => { scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' }); }, [turns, asking]);

  const items = ai?.highlights.length ? ai.highlights : fallback;
  const topSchool = m.schools[0] ? schoolParts(m.schools[0].name).short : null;
  const questions = ai?.questions.length ? ai.questions : [topSchool ? `Why is ${topSchool} our top school?` : 'Where do players come from?', 'Which schools should we visit?', 'Compare to last summer'];
  const unit = m.granularity === 'week' ? 'week' : 'day';

  async function ask(question: string) {
    const q = question.trim(); if (!q || asking) return;
    const next: Turn[] = [...turns, { role: 'user', content: q }]; setTurns(next); setDraft('');
    if (demo) { setTurns([...next, { role: 'assistant', content: 'The demo has no assistant connection. Sign in to a connected Campify workspace to ask the assistant about your camps.', error: true }]); return; }
    setAsking(true);
    try {
      const history = next.filter(t => !t.error).slice(-12);
      while (history[0]?.role === 'assistant') history.shift();
      const call = inflight.current.then(() => askAssistant(request, history.map(({ role, content }) => ({ role, content }))));
      inflight.current = call.catch(() => undefined);
      const reply = await call;
      setTurns([...next, { role: 'assistant', content: reply }]);
    } catch (e) { setTurns([...next, { role: 'assistant', content: e instanceof Error ? e.message : 'The assistant is unavailable right now.', error: true }]); }
    finally { setAsking(false); }
  }

  return <section data-tour="highlights" className="panel v4-highlights" aria-label={`${unit === 'week' ? 'Weekly' : 'Daily'} highlights and assistant`}>
    <div className="v4-heading"><h2><span className="v4-sparkle" aria-hidden="true">✦</span>{unit === 'week' ? 'Weekly' : 'Daily'} highlights</h2><span className="v4-chip-dark">{rangeLabel(m)}</span></div>
    <p className="v4-caption">{demo ? `Summary of what changed this ${unit} · demo data` : status === 'error' ? `AI summary unavailable${aiError ? ` (${aiError})` : ''} · showing calculated highlights` : `AI summary of what changed this ${unit}`}</p>
    <div className="v4-thread" ref={scroller} aria-live="polite">
      <ul className={`v4-bullets ${status === 'loading' ? 'loading' : ''}`} aria-busy={status === 'loading'}>{items.map((h, i) => <li key={i}><b>{h.lead}</b>{/^[(,;]/.test(h.detail) ? ' ' : ' — '}{h.detail}</li>)}</ul>
      {turns.map((t, i) => <p key={i} className={`v4-turn ${t.role} ${t.error ? 'error' : ''}`}>{t.content}</p>)}
      {asking && <p className="v4-turn assistant pending">Thinking…</p>}
    </div>
    <div className="v4-suggestions">{questions.map(q => <button key={q} disabled={asking} onClick={() => ask(q)}>{q}</button>)}</div>
    <form className="v4-ask" onSubmit={(e: FormEvent) => { e.preventDefault(); void ask(draft); }}>
      <label className="sr-only" htmlFor="v4-ask-input">Ask about your camps</label>
      <input id="v4-ask-input" value={draft} maxLength={1000} onChange={e => setDraft(e.target.value)} placeholder="Ask anything about your camps…" autoComplete="off" />
      <button type="submit" aria-label="Send question" disabled={asking || !draft.trim()}><Arrow up /></button>
    </form>
  </section>;
}
