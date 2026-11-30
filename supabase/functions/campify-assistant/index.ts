// Campify assistant: weekly highlights and questions about the dashboard, answered by GLM-4.7-Flash.
// Secrets (set with `supabase secrets set`): GLM_PROVIDER (openrouter | zai | self-hosted), GLM_API_KEY,
// and for self-hosted GLM_BASE_URL; optional GLM_MODEL and GLM_TIMEOUT_MS. Supabase provides SUPABASE_URL,
// SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY to Edge Functions automatically.
import { createClient } from '@supabase/supabase-js';
import { answerQuestion, AssistantError, cacheKey, generateHighlights, modelConfig, parseRequest, type Highlights } from './assistant.ts';

const origin = Deno.env.get('CAMPIFY_SITE_URL') || 'https://db-campify.vercel.app';
const allowedOrigins = new Set([origin, 'https://db-campify.vercel.app', 'https://db-campify-joelihm1-5830.vercel.app', 'http://127.0.0.1:5173', 'http://localhost:5173']);
const model = modelConfig(name => Deno.env.get(name));

Deno.serve(async req => {
  const requestOrigin = req.headers.get('Origin');
  const headers = { 'Access-Control-Allow-Origin': requestOrigin && allowedOrigins.has(requestOrigin) ? requestOrigin : origin, 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Content-Type': 'application/json', 'Vary': 'Origin' };
  if (req.method === 'OPTIONS') return new Response('ok', { headers });
  const respond = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
  if (req.method !== 'POST') return respond({ error: 'Method not allowed' }, 405);
  const authorization = req.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ')) return respond({ error: 'Sign in required' }, 401);
  if (!model) return respond({ error: 'The assistant is not configured. Ask your administrator to set its API key.' }, 503);

  try {
    const request = parseRequest(await req.json().catch(() => null));
    // Metrics are computed by the database as the signed-in user, so RLS and the membership check apply.
    const asUser = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false, autoRefreshToken: false } });
    const { data: metrics, error } = await asUser.rpc('dashboard_metrics', { p_program_id: request.program_id, p_season: request.season, p_date: request.date, p_granularity: request.granularity, p_today: request.today });
    if (error) {
      if (error.code === '42501') return respond({ error: 'Program membership required' }, 403);
      if (error.code === 'PGRST202') return respond({ error: 'Dashboard metrics are not installed. Apply the dashboard V4 migration.' }, 503);
      if (error.code?.startsWith('PGRST3')) return respond({ error: 'Sign in required' }, 401);
      return respond({ error: 'Dashboard data is unavailable' }, 400);
    }

    if (request.mode === 'chat') return respond({ reply: await answerQuestion(model, fetch, metrics, request.messages) });

    // Highlights are cached per program and exact metrics; the cache is written only with the service role.
    const service = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false, autoRefreshToken: false } });
    const key = await cacheKey(model, request, metrics);
    const { data: cached } = await service.from('assistant_highlights').select('content').eq('program_id', request.program_id).eq('cache_key', key).maybeSingle();
    if (cached) return respond({ ...(cached.content as Highlights), cached: true });
    const highlights = await generateHighlights(model, fetch, metrics);
    await service.from('assistant_highlights').upsert({ program_id: request.program_id, cache_key: key, content: highlights });
    return respond({ ...highlights, cached: false });
  } catch (e) {
    const failure = e instanceof AssistantError ? e : new AssistantError('The assistant is temporarily unavailable.', 502);
    if (!(e instanceof AssistantError)) console.error('campify-assistant', e instanceof Error ? e.message : e);
    return respond({ error: failure.message }, failure.status);
  }
});
