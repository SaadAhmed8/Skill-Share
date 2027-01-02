// supabase/functions/help-rag-chat/index.ts
// Retrieval-Augmented Generation (RAG) endpoint for the Skill-Share Help Assistant.
// Keeps all LLM and embedding API keys strictly in Supabase Edge Function secrets.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import {
  UUID_REGEX,
  handleCorsPreflight,
  jsonResponse,
  readJsonWithLimit,
} from '../_shared/cors.ts';

const MAX_PAYLOAD_BYTES = 16_384;
const MAX_QUESTION_CHARS = 600;
const MAX_HISTORY_TURNS = 6;
const MAX_HISTORY_ITEM_CHARS = 500;
const UPSTREAM_TIMEOUT_MS = 15_000;
const RATE_LIMIT_WINDOW_MINUTES = 10;
const RATE_LIMIT_MAX_REQUESTS = 20;

interface HistoryTurn {
  from: 'user' | 'bot';
  text: string;
}

interface RagChunk {
  chunk_id: string;
  document_id: string;
  title: string;
  category: string;
  section: string;
  content: string;
  metadata: { section?: string; category?: string; path?: string } | null;
  similarity: number;
  keyword_rank: number;
  combined_score: number;
}

function l2Normalize(vec: number[]): number[] {
  const norm = Math.sqrt(vec.reduce((acc, v) => acc + v * v, 0));
  if (!norm) return vec;
  return vec.map((v) => v / norm);
}

async function embedQuestion(text: string): Promise<number[]> {
  const provider = (Deno.env.get('EMBEDDING_PROVIDER') || 'gemini').toLowerCase();

  if (provider === 'openai') {
    const apiKey = Deno.env.get('OPENAI_API_KEY');
    if (!apiKey) throw new Error('Missing OPENAI_API_KEY secret.');
    const res = await fetch('https://api.openai.com/v1/embeddings', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      body: JSON.stringify({
        model: Deno.env.get('OPENAI_EMBEDDING_MODEL') || 'text-embedding-3-small',
        input: text,
      }),
    });
    if (!res.ok) throw new Error(`Embedding error (${res.status})`);
    const json = await res.json();
    return l2Normalize(json.data[0].embedding);
  }

  const apiKey = Deno.env.get('GEMINI_API_KEY');
  if (!apiKey) throw new Error('Missing GEMINI_API_KEY secret.');
  const model = Deno.env.get('GEMINI_EMBEDDING_MODEL') || 'gemini-embedding-001';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:embedContent?key=${apiKey}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    body: JSON.stringify({
      model: `models/${model}`,
      content: { parts: [{ text }] },
      outputDimensionality: 768,
    }),
  });
  if (!res.ok) throw new Error(`Embedding error (${res.status})`);
  const json = await res.json();
  return l2Normalize(json.embedding.values);
}

async function generateGroundedAnswer(
  question: string,
  chunks: RagChunk[],
  history: HistoryTurn[]
): Promise<string> {
  if (chunks.length === 0) {
    return "I couldn't find that information in the Skill Share Help knowledge base. Please check the FAQ or contact your NED campus administrator for specific policy questions.";
  }

  const contextBlock = chunks
    .map(
      (c, i) =>
        `[Source ${i + 1}: ${c.title} | Section: ${c.section}]\n${c.content}`
    )
    .join('\n\n---\n\n');

  const systemPrompt = [
    'You are the official Skill Share Help Guide for NED University of Engineering & Technology.',
    'Answer the user question STRICTLY using the retrieved Help context below.',
    'Rules:',
    '1. Never invent policies, fees, email formats, or features not present in the context.',
    '2. Cite the exact Help section title(s) you used in plain text (e.g., "See: Registration and NED Email Format").',
    '3. If the answer is not in the retrieved context, clearly say so and recommend contacting the campus administrator.',
    '4. Keep answers concise (2 to 4 sentences), friendly, and plain text (no markdown tables or em dashes).',
    '',
    'RETRIEVED HELP CONTEXT:',
    contextBlock,
  ].join('\n');

  const historyText = history
    .slice(-MAX_HISTORY_TURNS)
    .map((h) => `${h.from === 'user' ? 'Student' : 'Guide'}: ${h.text.slice(0, MAX_HISTORY_ITEM_CHARS)}`)
    .join('\n');

  const userPrompt = historyText
    ? `Recent conversation:\n${historyText}\n\nCurrent question: ${question}`
    : question;

  const llmProvider = (Deno.env.get('LLM_PROVIDER') || 'gemini').toLowerCase();

  if (llmProvider === 'openai' && Deno.env.get('OPENAI_API_KEY')) {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${Deno.env.get('OPENAI_API_KEY')}`,
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      body: JSON.stringify({
        model: Deno.env.get('OPENAI_CHAT_MODEL') || 'gpt-4o-mini',
        temperature: 0.1,
        max_tokens: 300,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    });
    if (!res.ok) throw new Error(`LLM error (${res.status})`);
    const json = await res.json();
    return json.choices?.[0]?.message?.content?.trim() || chunks[0].content;
  }

  const geminiKey = Deno.env.get('GEMINI_API_KEY');
  if (geminiKey) {
    const model = Deno.env.get('GEMINI_CHAT_MODEL') || 'gemini-3.6-flash';
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${geminiKey}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      body: JSON.stringify({
        system_instruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        generationConfig: {
          temperature: 0.1,
          maxOutputTokens: 512,
          thinkingConfig: { thinkingBudget: 0 },
        },
      }),
    });
    if (!res.ok) throw new Error(`LLM error (${res.status})`);
    const json = await res.json();
    const out = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    if (out) return out;
  }

  // Deterministic extractive fallback if LLM key is not set
  return `${chunks[0].content.slice(0, 420)} (Source: ${chunks[0].title})`;
}

Deno.serve(async (req: Request) => {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405, req);
  }

  const startedAt = Date.now();

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

    if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
      return jsonResponse({ error: 'RAG service environment is not configured.' }, 500, req);
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey);

    // Resolve optional authenticated user (Help works both logged-in and logged-out)
    let userId: string | null = null;
    const authHeader = req.headers.get('Authorization');
    if (authHeader) {
      const userClient = createClient(supabaseUrl, supabaseAnonKey, {
        global: { headers: { Authorization: authHeader } },
      });
      const { data } = await userClient.auth.getUser();
      userId = data?.user?.id ?? null;
    }

    const clientIp =
      req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      req.headers.get('cf-connecting-ip') ||
      'unknown';
    const clientKey = userId ? `user:${userId}` : `ip:${clientIp}`;

    // Parse bounded request body (max 16 KB)
    const parsed = await readJsonWithLimit<Record<string, unknown>>(req, MAX_PAYLOAD_BYTES);
    if (!parsed.ok) {
      return jsonResponse({ error: parsed.error }, parsed.status, req);
    }
    const body = parsed.data;

    // Feedback update endpoint: { action: 'feedback', analyticsId, helpful: true/false }
    if (body?.action === 'feedback') {
      const analyticsId = String(body.analyticsId || '').trim();
      if (!UUID_REGEX.test(analyticsId)) {
        return jsonResponse({ error: 'Valid analyticsId is required.' }, 400, req);
      }
      if (typeof body.helpful !== 'boolean') {
        return jsonResponse({ error: 'helpful must be a boolean.' }, 400, req);
      }
      const helpful = body.helpful;

      // Only allow the owner of the analytics row to submit feedback once (helpful must still be null)
      const { data: updatedRow, error: fbErr } = await adminClient
        .from('help_analytics')
        .update({ helpful })
        .eq('id', analyticsId)
        .eq('client_key', clientKey)
        .is('helpful', null)
        .select('id')
        .maybeSingle();

      if (fbErr) {
        console.error('[help-rag-chat] feedback update failed:', fbErr.message);
        return jsonResponse({ error: 'Unable to save feedback.' }, 400, req);
      }
      if (!updatedRow) {
        return jsonResponse(
          { error: 'Feedback already recorded or item not found.' },
          409,
          req
        );
      }
      return jsonResponse({ ok: true, analyticsId, helpful }, 200, req);
    }

    // Validate & sanitize question & history
    const question = String(body?.question || '')
      .replace(/[\u0000-\u001F\u007F]/g, '')
      .replace(/[<>]/g, '')
      .trim();
    if (question.length < 2) {
      return jsonResponse({ error: 'Please enter a question (at least 2 characters).' }, 400, req);
    }
    if (question.length > MAX_QUESTION_CHARS) {
      return jsonResponse(
        { error: `Question must be ${MAX_QUESTION_CHARS} characters or fewer.` },
        400,
        req
      );
    }

    const conversationHistory: HistoryTurn[] = Array.isArray(body?.conversationHistory)
      ? body.conversationHistory
        .filter(
          (h: unknown): h is HistoryTurn =>
            Boolean(h) &&
            typeof h === 'object' &&
            ((h as HistoryTurn).from === 'user' || (h as HistoryTurn).from === 'bot') &&
            typeof (h as HistoryTurn).text === 'string'
        )
        .slice(-MAX_HISTORY_TURNS)
        .map((h) => ({
          from: h.from,
          text: h.text
            .replace(/[\u0000-\u001F\u007F]/g, '')
            .trim()
            .slice(0, MAX_HISTORY_ITEM_CHARS),
        }))
      : [];

    // Per-user / per-IP rate limiting via help_analytics sliding window
    const windowStart = new Date(Date.now() - RATE_LIMIT_WINDOW_MINUTES * 60 * 1000).toISOString();
    const { count: recentCount } = await adminClient
      .from('help_analytics')
      .select('id', { count: 'exact', head: true })
      .eq('client_key', clientKey)
      .gte('created_at', windowStart);

    if ((recentCount ?? 0) >= RATE_LIMIT_MAX_REQUESTS) {
      return jsonResponse(
        { error: 'Too many Help requests. Please wait a few minutes and try again.' },
        429,
        req
      );
    }

    // Embed question & run hybrid vector + keyword retrieval
    const queryEmbedding = await embedQuestion(question);
    const { data: matchedChunks, error: matchErr } = await adminClient.rpc('match_help_chunks', {
      query_embedding: queryEmbedding,
      query_text: question,
      match_threshold: 0.45,
      match_count: 5,
    });

    if (matchErr) {
      console.error('[help-rag-chat] retrieval failed:', matchErr.message);
      return jsonResponse({ error: 'Unable to search help articles right now.' }, 500, req);
    }

    const chunks: RagChunk[] = Array.isArray(matchedChunks) ? matchedChunks : [];
    const answer = await generateGroundedAnswer(question, chunks, conversationHistory);

    // Deduplicate source citations
    const seenSections = new Set<string>();
    const citations: Array<{
      title: string;
      section: string;
      category: string;
      path: string;
      score: number;
    }> = [];
    for (const c of chunks) {
      const key = `${c.title}:${c.section}`;
      if (!seenSections.has(key)) {
        seenSections.add(key);
        citations.push({
          title: c.title,
          section: c.section,
          category: c.category,
          path: c.metadata?.path || '/',
          score: Number((c.combined_score || 0).toFixed(2)),
        });
      }
    }

    const latencyMs = Date.now() - startedAt;

    // Log query & retrieved chunk IDs to help_analytics
    const { data: analyticsRow } = await adminClient
      .from('help_analytics')
      .insert({
        user_id: userId,
        client_key: clientKey,
        question,
        answer,
        retrieved_chunk_ids: chunks.map((c) => c.chunk_id),
        citations,
        latency_ms: latencyMs,
      })
      .select('id')
      .single();

    return jsonResponse(
      {
        answer,
        citations,
        analyticsId: analyticsRow?.id || null,
        latencyMs,
      },
      200,
      req
    );
  } catch (err) {
    console.error('[help-rag-chat] unexpected error:', err);
    return jsonResponse({ error: 'Unable to process help request right now.' }, 500, req);
  }
});
