// src/services/realtimeService.js
// Lightweight Supabase Realtime subscriptions with guaranteed cleanup on unmount.
import { supabase, isSupabaseConfigured } from '../lib/supabase';

export const realtimeService = {
  /**
   * Subscribes to live notifications and session status updates for a signed-in user.
   * Returns a cleanup function that removes the channel cleanly.
   */
  subscribeToUserRealtime(userId, { onNotificationInsert, onSessionChange } = {}) {
    if (!isSupabaseConfigured || !supabase || !userId) {
      return () => {};
    }

    const channel = supabase
      .channel(`user-realtime:${userId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'notifications',
          filter: `user_id=eq.${userId}`,
        },
        (payload) => {
          if (payload?.new && onNotificationInsert) {
            onNotificationInsert(payload.new);
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'session_requests',
          filter: `student_id=eq.${userId}`,
        },
        (payload) => {
          if (onSessionChange) onSessionChange(payload);
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'session_requests',
          filter: `mentor_id=eq.${userId}`,
        },
        (payload) => {
          if (onSessionChange) onSessionChange(payload);
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  },

  /**
   * Subscribes to live messages for a single open session thread.
   * Returns a cleanup function that removes the channel cleanly when the dialog closes.
   */
  subscribeToThreadMessages(requestId, { onMessageInsert } = {}) {
    if (!isSupabaseConfigured || !supabase || !requestId) {
      return () => {};
    }

    const channel = supabase
      .channel(`thread-messages:${requestId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'messages',
          filter: `request_id=eq.${requestId}`,
        },
        (payload) => {
          if (payload?.new && onMessageInsert) {
            onMessageInsert(payload.new);
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  },
};
