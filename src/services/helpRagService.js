// src/services/helpRagService.js
// Frontend client for the `help-rag-chat` Supabase Edge Function.
// Never contains or references any LLM or embedding API keys.
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { findBotResponse } from '../lib/helpBot';

export const helpRagService = {
  /**
   * Sends a question + recent conversation history to `help-rag-chat`.
   * Gracefully falls back to local `findBotResponse` if offline or if the Edge Function is not yet deployed.
   */
  async ask({ question, conversationHistory = [] }) {
    const cleanQuestion = (question || '').trim();
    if (!cleanQuestion) {
      return {
        answer: 'Please enter a question.',
        citations: [],
        actions: [],
        analyticsId: null,
        source: 'local',
      };
    }

    if (isSupabaseConfigured && supabase) {
      try {
        const { data, error } = await supabase.functions.invoke('help-rag-chat', {
          body: {
            question: cleanQuestion,
            conversationHistory: conversationHistory.slice(-8).map((m) => ({
              from: m.from,
              text: m.text,
            })),
          },
        });

        if (!error && data?.answer) {
          return {
            answer: data.answer,
            citations: Array.isArray(data.citations) ? data.citations : [],
            actions: [],
            analyticsId: data.analyticsId || null,
            source: 'rag',
          };
        }

        // Surface explicit rate-limit or validation messages returned by the Edge Function
        if (data?.error) {
          return {
            answer: data.error,
            citations: [],
            actions: [],
            analyticsId: null,
            source: 'rag',
          };
        }
      } catch (err) {
        console.warn('[Help RAG] Falling back to local help guide:', err?.message || err);
      }
    }

    // Local fallback when offline or Edge Function not deployed yet
    const local = findBotResponse(cleanQuestion);
    return {
      answer: local
        ? local.answer
        : "I couldn't find an answer to that. Please check our FAQ or contact admin.",
      citations: [],
      actions: local?.actions || [],
      analyticsId: null,
      source: 'local',
    };
  },

  /**
   * Submits thumbs-up / thumbs-down feedback (`helpful: true | false`) to `help_analytics`.
   */
  async submitFeedback({ analyticsId, helpful }) {
    if (!isSupabaseConfigured || !supabase || !analyticsId) return false;
    try {
      const { error } = await supabase.functions.invoke('help-rag-chat', {
        body: {
          action: 'feedback',
          analyticsId,
          helpful: Boolean(helpful),
        },
      });
      return !error;
    } catch {
      return false;
    }
  },
};
