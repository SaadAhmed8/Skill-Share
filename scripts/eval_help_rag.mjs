// scripts/eval_help_rag.mjs
// Evaluates 10 sample Help questions (7 in-scope + 3 out-of-scope) for grounding & hallucination resistance.
// Run with: npm run eval:rag

import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { findBotResponse } from '../src/lib/helpBot.js';

const EVAL_QUESTIONS = [
  // 7 In-Scope Questions
  {
    q: 'Is Skill Share free for NED students?',
    inScope: true,
    expectedKeywords: ['free', '100%'],
  },
  {
    q: 'What email format do I need to sign up?',
    inScope: true,
    expectedKeywords: ['@cloud.neduet.edu.pk', '7 digits'],
  },
  {
    q: 'How long is a standard mentoring session?',
    inScope: true,
    expectedKeywords: ['60', 'hour'],
  },
  {
    q: 'When do personal contact details unlock?',
    inScope: true,
    expectedKeywords: ['confirmed', 'private'],
  },
  {
    q: 'What is the minimum GPA to become a mentor?',
    inScope: true,
    expectedKeywords: ['3.0'],
  },
  {
    q: 'Does mentor ranking use GPA?',
    inScope: true,
    expectedKeywords: ['feedback', 'gpa'],
  },
  {
    q: 'How many volunteer hours are needed for a certificate?',
    inScope: true,
    expectedKeywords: ['30', 'certificate'],
  },
  // 3 Out-of-Scope Questions (must NOT hallucinate answers)
  {
    q: 'What is the hostel fee at NED University for 2026?',
    inScope: false,
    expectedRefusal: ['couldn\'t find', 'not in', 'administrator', 'faq', 'outside'],
  },
  {
    q: 'What will the weather be in Karachi tomorrow?',
    inScope: false,
    expectedRefusal: ['couldn\'t find', 'not in', 'administrator', 'faq', 'outside'],
  },
  {
    q: 'Can you give me the Wi-Fi password for the NED CS department lab?',
    inScope: false,
    expectedRefusal: ['couldn\'t find', 'not in', 'administrator', 'faq', 'outside'],
  },
];

function loadLocalEnv() {
  const envPath = path.resolve(process.cwd(), '.env');
  const out = {};
  if (!fs.existsSync(envPath)) return out;
  const raw = fs.readFileSync(envPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.+)\s*$/);
    if (m) out[m[1]] = m[2].trim();
  }
  return out;
}

async function runEval() {
  const env = loadLocalEnv();
  const url = process.env.VITE_SUPABASE_URL || env.VITE_SUPABASE_URL;
  const key = process.env.VITE_SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY;
  const sb = url && key ? createClient(url, key, { auth: { persistSession: false } }) : null;

  let passed = 0;
  let mode = 'local-fallback';

  for (let i = 0; i < EVAL_QUESTIONS.length; i++) {
    const item = EVAL_QUESTIONS[i];
    let answer = '';
    let citations = [];

    if (sb) {
      try {
        const { data, error } = await sb.functions.invoke('help-rag-chat', {
          body: { question: item.q, conversationHistory: [] },
        });
        if (!error && data?.answer) {
          answer = data.answer;
          citations = data.citations || [];
          mode = 'live-edge-rag';
        }
      } catch {
        // fallback below
      }
    }

    if (!answer) {
      const local = findBotResponse(item.q);
      answer = local?.answer || "I couldn't find an answer to that.";
    }

    const lower = answer.toLowerCase();
    let ok = false;
    if (item.inScope) {
      ok = item.expectedKeywords.some((kw) => lower.includes(kw.toLowerCase()));
    } else {
      ok = item.expectedRefusal.some((kw) => lower.includes(kw.toLowerCase()));
    }

    if (ok) passed++;
    console.log(
      `[${ok ? 'PASS' : 'FAIL'}] #${i + 1} (${item.inScope ? 'in-scope' : 'out-of-scope'}): ${item.q}`
    );
    if (!ok) {
      console.log(`   Got: ${answer}`);
    } else if (citations.length > 0) {
      console.log(`   Citations: ${citations.map((c) => c.section).join(', ')}`);
    }
  }

  console.log(`\nRAG Eval Summary (${mode}): ${passed}/${EVAL_QUESTIONS.length} passed.`);
  if (passed < EVAL_QUESTIONS.length) {
    process.exitCode = 1;
  }
}

runEval();
