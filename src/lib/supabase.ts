import { createClient, FunctionsHttpError } from '@supabase/supabase-js';
import type { DashboardMetrics, Granularity } from './dashboard';
import type { Dataset, Enrollment, Goal, ImportRecord, Profile } from './types';
const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
export const supabase = url && key ? createClient(url, key) : null;

export async function loadProgram() {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase.from('program_members').select('program_id, programs(name)').limit(2);
  if (error) throw error;
  if (!data?.length) throw new Error('Your account has no program access. Ask an administrator to add your program membership.');
  if (data.length > 1) throw new Error('This version supports one program per staff account. Ask an administrator to select your program.');
  return data[0].program_id as string;
}
export async function loadDataset(programId: string): Promise<Dataset> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const enrollments: Enrollment[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await supabase.from('enrollment_details').select('*').eq('program_id', programId).order('registration_id').range(offset, offset + 999);
    if (error) throw error;
    enrollments.push(...data as Enrollment[]);
    if (data.length < 1000) break;
  }
  const [imports, goals] = await Promise.all([
    supabase.from('imports').select('id,file_name,imported_at,row_count,file_hash').eq('program_id', programId).order('imported_at', { ascending: false }).limit(50),
    supabase.from('goals').select('year,target,capacity').eq('program_id', programId),
  ]);
  if (imports.error) throw imports.error;
  // Before the dashboard V4 migration, goals have no capacity column.
  const goalRows = goals.error?.code === '42703' ? await supabase.from('goals').select('year,target').eq('program_id', programId) : goals;
  if (goalRows.error) throw goalRows.error;
  return { enrollments, imports: imports.data as ImportRecord[], goals: goalRows.data as Goal[] };
}
// Before the onboarding migration, profiles have no tour_completed_at column; the browser remembers instead.
const tourKey = (userId: string) => `campify:tour-completed:${userId}`;
const localTour = (userId: string) => { try { return localStorage.getItem(tourKey(userId)); } catch { return null; } };
export async function loadProfile(userId: string): Promise<Profile | null> {
  const { data, error } = await supabase!.from('profiles').select('display_name,features,tour_completed_at').eq('user_id', userId).maybeSingle();
  if (error?.code === '42703') {
    const legacy = await supabase!.from('profiles').select('display_name,features').eq('user_id', userId).maybeSingle();
    if (legacy.error) throw legacy.error;
    return legacy.data && { ...legacy.data, tour_completed_at: localTour(userId) };
  }
  if (error) throw error;
  return data && { ...data, tour_completed_at: data.tour_completed_at ?? localTour(userId) };
}
export async function saveProfile(userId: string, profile: Profile) {
  // Only the editable fields; the tour flag is saved separately so this works on any schema version.
  const { error } = await supabase!.from('profiles').upsert({ user_id: userId, display_name: profile.display_name, features: profile.features });
  if (error) throw error;
}
/** Records that the onboarding tour was finished or skipped, so it does not open again. */
export async function saveTourCompleted(userId: string, profile: Profile, at: string) {
  try { localStorage.setItem(tourKey(userId), at); } catch { /* storage unavailable: the database copy is enough */ }
  const { error } = await supabase!.from('profiles').upsert({ user_id: userId, display_name: profile.display_name, features: profile.features, tour_completed_at: at });
  if (error && error.code !== 'PGRST204' && error.code !== '42703') throw error;
}
export async function importRows(programId: string, fileName: string, hash: string, rows: Enrollment[]) {
  const { data, error } = await supabase!.rpc('import_enrollments', { p_program_id: programId, p_file_name: fileName, p_file_hash: hash, p_rows: rows });
  if (error) throw error;
  return data as { duplicate: boolean; row_count: number };
}
export async function saveGoal(programId: string, goal: Goal) {
  const { error } = await supabase!.from('goals').upsert({ program_id: programId, ...goal });
  if (error?.code === 'PGRST204') throw new Error('Seat capacity is not installed yet. Ask your administrator to apply the dashboard V4 migration.');
  if (error) throw error;
}
/** Server-side dashboard numbers (public.dashboard_metrics). Returns null when the migration is not applied yet. */
export async function loadDashboardMetrics(programId: string, season: number, date: string, granularity: Granularity, today: string): Promise<DashboardMetrics | null> {
  const { data, error } = await supabase!.rpc('dashboard_metrics', { p_program_id: programId, p_season: season, p_date: date, p_granularity: granularity, p_today: today });
  if (error?.code === 'PGRST202') return null;
  if (error) throw error;
  return data as DashboardMetrics;
}
export type AssistantRequest = { program_id: string; season: number; date: string; granularity: Granularity; today: string };
export type AssistantHighlights = { highlights: { lead: string; detail: string }[]; questions: string[] };
async function callAssistant<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase!.functions.invoke('campify-assistant', { body });
  if (error) {
    let detail = 'The assistant is unavailable right now.';
    if (error instanceof FunctionsHttpError) { const payload = await error.context.json().catch(() => null); if (typeof payload?.error === 'string') detail = payload.error; }
    throw new Error(detail);
  }
  if (data?.error) throw new Error(data.error);
  return data as T;
}
export const loadHighlights = (request: AssistantRequest) => callAssistant<AssistantHighlights>({ ...request, mode: 'highlights' });
export const askAssistant = (request: AssistantRequest, messages: { role: 'user' | 'assistant'; content: string }[]) =>
  callAssistant<{ reply: string }>({ ...request, mode: 'chat', messages }).then(r => r.reply);
export async function reportIssue(programId: string, description: string, page: string) {
  const { error } = await supabase!.from('issues').insert({ program_id: programId, description, page });
  if (error) throw error;
}

export async function clearSampleData(programId: string) {
  const { data, error } = await supabase!.rpc('clear_sample_data', { p_program_id: programId });
  if (error) {
    if (error.code === 'PGRST202') throw new Error('Sample cleanup is not installed yet. Ask your administrator to apply the sample cleanup migration.');
    throw error;
  }
  return data as { removed: number };
}
