// scripts/ingest_help_docs.mjs
// Knowledge Ingestion Pipeline for Skill-Share Help RAG.
// Usage:
//   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... GEMINI_API_KEY=... node scripts/ingest_help_docs.mjs
// Optional OpenAI mode:
//   EMBEDDING_PROVIDER=openai OPENAI_API_KEY=... node scripts/ingest_help_docs.mjs

import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';

const KNOWLEDGE_DIR = path.resolve(process.cwd(), 'knowledge');
const TARGET_MIN_TOKENS = 300;
const TARGET_MAX_TOKENS = 480;
const OVERLAP_TOKENS = 65;

function estimateTokens(text) {
  return Math.ceil((text || '').trim().split(/\s+/).filter(Boolean).length * 1.3);
}

function l2Normalize(vec) {
  const norm = Math.sqrt(vec.reduce((acc, v) => acc + v * v, 0));
  if (!norm) return vec;
  return vec.map((v) => v / norm);
}

/**
 * Parses a Markdown knowledge file into structured sections preserving headings and metadata comments.
 */
function parseMarkdownSections(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const lines = raw.split(/\r?\n/);
  let docTitle = path.basename(filePath, path.extname(filePath));
  const sections = [];
  let current = null;

  for (const line of lines) {
    if (line.startsWith('# ')) {
      docTitle = line.replace(/^#\s+/, '').trim();
      continue;
    }
    if (line.startsWith('## ')) {
      if (current && current.lines.length > 0) {
        sections.push(current);
      }
      current = {
        docTitle,
        section: line.replace(/^##\s+/, '').trim(),
        category: 'General',
        routePath: '/',
        lines: [],
      };
      continue;
    }
    if (current) {
      const metaMatch = line.match(/<!--\s*category:\s*([^|]+)\s*\|\s*path:\s*([^\s>]+)\s*-->/i);
      if (metaMatch) {
        current.category = metaMatch[1].trim();
        current.routePath = metaMatch[2].trim();
        continue;
      }
      current.lines.push(line);
    }
  }
  if (current && current.lines.length > 0) {
    sections.push(current);
  }
  return sections;
}

/**
 * Recursive semantic chunker (300-480 tokens with ~65-token overlap) preserving section headings.
 */
function chunkSection(sec) {
  const fullText = sec.lines.join('\n').trim();
  if (!fullText) return [];

  const headingPrefix = `${sec.section}\n`;
  const paragraphs = fullText.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);

  const chunks = [];
  let buffer = '';

  const flushBuffer = () => {
    const clean = buffer.trim();
    if (!clean) return;
    const content = `${headingPrefix}${clean}`;
    chunks.push({
      content,
      token_count: estimateTokens(content),
      metadata: {
        section: sec.section,
        category: sec.category,
        path: sec.routePath,
      },
    });
  };

  for (const para of paragraphs) {
    const candidate = buffer ? `${buffer}\n\n${para}` : para;
    if (estimateTokens(headingPrefix + candidate) <= TARGET_MAX_TOKENS) {
      buffer = candidate;
    } else {
      if (buffer) {
        flushBuffer();
        const words = buffer.split(/\s+/);
        const overlapWords = words.slice(-Math.min(words.length, Math.floor(OVERLAP_TOKENS / 1.3)));
        buffer = `${overlapWords.join(' ')}\n\n${para}`;
      } else {
        const sentences = para.split(/(?<=[.!?])\s+/);
        let sentBuf = '';
        for (const s of sentences) {
          const nextSent = sentBuf ? `${sentBuf} ${s}` : s;
          if (estimateTokens(headingPrefix + nextSent) <= TARGET_MAX_TOKENS) {
            sentBuf = nextSent;
          } else {
            buffer = sentBuf || s;
            flushBuffer();
            const words = buffer.split(/\s+/);
            const overlap = words.slice(-Math.floor(OVERLAP_TOKENS / 1.3)).join(' ');
            sentBuf = `${overlap} ${s}`;
            buffer = '';
          }
        }
        buffer = sentBuf;
      }
    }
  }

  if (buffer.trim()) {
    if (
      chunks.length > 0 &&
      estimateTokens(buffer) < TARGET_MIN_TOKENS / 3 &&
      chunks[chunks.length - 1].token_count + estimateTokens(buffer) <= TARGET_MAX_TOKENS
    ) {
      chunks[chunks.length - 1].content += `\n\n${buffer.trim()}`;
      chunks[chunks.length - 1].token_count = estimateTokens(chunks[chunks.length - 1].content);
    } else {
      flushBuffer();
    }
  }

  return chunks;
}

async function generateEmbedding(text) {
  const provider = (process.env.EMBEDDING_PROVIDER || 'gemini').toLowerCase();

  if (provider === 'openai') {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) throw new Error('Missing OPENAI_API_KEY for OpenAI embeddings.');
    const res = await fetch('https://api.openai.com/v1/embeddings', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: process.env.OPENAI_EMBEDDING_MODEL || 'text-embedding-3-small',
        input: text,
      }),
    });
    if (!res.ok) throw new Error(`OpenAI embedding failed (${res.status}): ${await res.text()}`);
    const json = await res.json();
    return l2Normalize(json.data[0].embedding);
  }

  // Default: Gemini gemini-embedding-001 truncated to 768 dimensions and L2-normalized
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('Missing GEMINI_API_KEY for Gemini embeddings.');
  const model = process.env.GEMINI_EMBEDDING_MODEL || 'gemini-embedding-001';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:embedContent?key=${apiKey}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: `models/${model}`,
      content: { parts: [{ text }] },
      outputDimensionality: 768,
    }),
  });
  if (!res.ok) throw new Error(`Gemini embedding failed (${res.status}): ${await res.text()}`);
  const json = await res.json();
  return l2Normalize(json.embedding.values);
}

async function main() {
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceRoleKey) {
    console.error('Error: Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in your environment.');
    process.exit(1);
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey);
  const files = fs
    .readdirSync(KNOWLEDGE_DIR)
    .filter((f) => f.endsWith('.md'))
    .map((f) => path.join(KNOWLEDGE_DIR, f));

  let totalDocs = 0;
  let totalChunks = 0;

  for (const filePath of files) {
    const sections = parseMarkdownSections(filePath);
    for (const sec of sections) {
      const slug = sec.section
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');

      const { data: docRow, error: docErr } = await supabase
        .from('help_documents')
        .upsert(
          {
            slug,
            title: sec.section,
            category: sec.category,
            section: sec.section,
            version: '1.0',
            source_path: path.relative(process.cwd(), filePath).replace(/\\/g, '/'),
          },
          { onConflict: 'slug' }
        )
        .select()
        .single();

      if (docErr) throw docErr;
      totalDocs++;

      const chunks = chunkSection(sec);
      for (let idx = 0; idx < chunks.length; idx++) {
        const ch = chunks[idx];
        const embedding = await generateEmbedding(ch.content);
        const { error: chunkErr } = await supabase.from('help_chunks').upsert(
          {
            document_id: docRow.id,
            chunk_index: idx,
            content: ch.content,
            token_count: ch.token_count,
            metadata: ch.metadata,
            embedding,
          },
          { onConflict: 'document_id,chunk_index' }
        );
        if (chunkErr) throw chunkErr;
        totalChunks++;
      }
      console.log(`Ingested "${sec.section}" (${chunks.length} chunk(s))`);
    }
  }

  console.log(`Done! Upserted ${totalDocs} documents and ${totalChunks} chunks.`);
}

main().catch((err) => {
  console.error('Ingestion failed:', err);
  process.exit(1);
});
