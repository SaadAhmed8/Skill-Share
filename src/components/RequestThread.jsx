// src/components/RequestThread.jsx
import React, { useState, useEffect, useRef } from 'react';
import {
  Dialog,
  DialogContent,
} from './ui/dialog';
import {
  PaperPlaneRight,
  ShieldCheck,
  Warning,
  Clock,
  VideoCamera,
  Lock,
  LockOpen,
  Flag,
} from '@phosphor-icons/react';
import { ReportMentorDialog } from './ReportMentorDialog';
import { useApp } from '../context/AppContext';
import { hasSensitiveContent, getSafeExternalUrl } from '../lib/validators';
import { realtimeService } from '../services';
import { toast } from 'sonner';

export function RequestThread({
  session,
  isMentor = false,
  open,
  onOpenChange,
  onAcceptClick,
}) {
  const {
    currentUser,
    sessionRequests,
    getThread,
    sendMessage,
    getContact,
    contactCache,
    isSupabaseConfigured,
  } = useApp();

  const [inputText, setInputText] = useState('');
  const [showWarning, setShowWarning] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [threadMessages, setThreadMessages] = useState([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [messagesError, setMessagesError] = useState('');
  const [sending, setSending] = useState(false);
  const [contact, setContact] = useState(null);
  const [loadingContact, setLoadingContact] = useState(false);
  const messagesEndRef = useRef(null);

  // Always resolve the latest session object from context state
  const liveSession =
    (session?.id && sessionRequests.find((s) => s.id === session.id)) || session;

  const sessionId = liveSession?.id;
  const status = liveSession?.status;
  const isConfirmed = status === 'accepted';
  const isCompleted = status === 'completed';
  const isCancelled = status === 'cancelled';
  const isRequested = status === 'requested';

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  // Load messages when thread opens and poll every 5 seconds while open
  useEffect(() => {
    if (!open || !sessionId) return;

    let cancelled = false;

    const loadMessages = async (isInitial = false) => {
      if (isInitial) {
        setLoadingMessages(true);
        setMessagesError('');
      }
      try {
        const msgs = await getThread(sessionId, { silent: !isInitial });
        if (!cancelled) {
          setThreadMessages(Array.isArray(msgs) ? msgs : []);
          setMessagesError('');
        }
      } catch (err) {
        if (!cancelled && isInitial) {
          setMessagesError(err?.message || 'Could not load messages.');
        }
      } finally {
        if (!cancelled && isInitial) {
          setLoadingMessages(false);
        }
      }
    };

    loadMessages(true);

    // Subscribe to Supabase Realtime for instant new messages while thread is open
    const unsubscribeRealtime = realtimeService.subscribeToThreadMessages(sessionId, {
      onMessageInsert: () => {
        loadMessages(false);
      },
    });

    // Fallback poll every 15 seconds in case Realtime publication is not yet enabled
    const intervalId = setInterval(() => {
      loadMessages(false);
    }, 15000);

    return () => {
      cancelled = true;
      unsubscribeRealtime();
      clearInterval(intervalId);
    };
  }, [open, sessionId, getThread]);

  // Keep offline messages in sync if liveSession.messages updates
  useEffect(() => {
    if (!isSupabaseConfigured && Array.isArray(liveSession?.messages)) {
      setThreadMessages(liveSession.messages);
    }
  }, [isSupabaseConfigured, liveSession?.messages]);

  // Unlock contact details via get_contact RPC only for accepted or completed sessions
  useEffect(() => {
    if (!open || !sessionId) return;
    if (!isConfirmed && !isCompleted) {
      setContact(null);
      return;
    }

    if (contactCache[sessionId]) {
      setContact(contactCache[sessionId]);
      return;
    }

    let cancelled = false;
    setLoadingContact(true);
    getContact(sessionId)
      .then((res) => {
        if (!cancelled) setContact(res);
      })
      .finally(() => {
        if (!cancelled) setLoadingContact(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, sessionId, isConfirmed, isCompleted, contactCache, getContact]);

  useEffect(() => {
    if (open) {
      setTimeout(scrollToBottom, 100);
    }
  }, [open, threadMessages.length]);

  if (!liveSession) return null;

  const otherPersonName = isMentor
    ? liveSession.studentName || 'NED Student'
    : liveSession.mentorName || 'NED Mentor';

  const handleInputChange = (e) => {
    const val = e.target.value;
    setInputText(val);
    setShowWarning(hasSensitiveContent(val));
  };

  const handleSend = async (e) => {
    e.preventDefault();
    if (!inputText.trim() || !currentUser || sending) return;

    const textToSend = inputText.trim();
    const flagged = hasSensitiveContent(textToSend);

    setSending(true);
    try {
      const sent = await sendMessage(liveSession.id, {
        text: textToSend,
        flagged,
      });
      if (sent) {
        setThreadMessages((prev) =>
          prev.some((m) => m.id === sent.id) ? prev : [...prev, sent]
        );
      }
      setInputText('');
      setShowWarning(false);
    } catch (err) {
      toast.error(err?.message || 'Failed to send message.');
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend(e);
    }
  };

  const displayMessages =
    threadMessages.length > 0 ? threadMessages : liveSession.messages || [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl bg-white border border-[var(--line)] text-[var(--ink)] max-h-[90vh] flex flex-col p-0 rounded-[28px] overflow-hidden shadow-none">
        {/* Header Bar */}
        <div className="p-4 sm:p-5 border-b border-[var(--line)] flex items-center justify-between bg-[var(--snow)]">
          <div className="flex items-center gap-3">
            <div className="size-10 rounded-full bg-[var(--green-900)] text-white flex items-center justify-center font-bold text-xs uppercase shrink-0">
              {otherPersonName.slice(0, 2)}
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-bold text-base text-[var(--ink)]">{otherPersonName}</h3>
                <span className="text-[10px] px-2.5 py-0.5 rounded-full bg-white border border-[var(--line)] text-[var(--gray-600)] font-bold uppercase">
                  {isMentor ? 'Student Learner' : 'Senior Mentor'}
                </span>
              </div>
              <p className="text-xs text-[var(--gray-600)]">
                Subject: <strong className="text-[var(--ink)]">{liveSession.subject}</strong> ({liveSession.durationMinutes} mins)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 pr-6">
            <button
              type="button"
              onClick={() => setReportOpen(true)}
              className="p-2 rounded-full text-[var(--gray-600)] hover:text-[var(--error)] border border-[var(--line)] hover:bg-white transition-colors cursor-pointer"
              title="Report conversation to admin"
            >
              <Flag className="size-4" weight="bold" />
            </button>
          </div>
        </div>

        {/* Pinned Original Request Banner */}
        <div className="p-3.5 bg-white border-b border-[var(--line)] text-xs text-[var(--ink)] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <p className="font-bold text-[var(--ink)] flex items-center gap-1.5">
              <Clock className="size-3.5 text-[var(--green-600)]" weight="bold" />
              <span>Requested Slot: {liveSession.preferredSlot}</span>
            </p>
            <p className="text-[11px] text-[var(--gray-600)] italic line-clamp-2">
              "{liveSession.description}"
            </p>
          </div>

          {isMentor && isRequested && onAcceptClick && (
            <button
              type="button"
              onClick={() => {
                onOpenChange(false);
                onAcceptClick(liveSession);
              }}
              className="px-4 py-1.5 rounded-full text-xs font-bold bg-[var(--ink)] text-white hover:bg-[var(--green-900)] transition-colors shrink-0 cursor-pointer"
            >
              Accept and Set Time
            </button>
          )}
        </div>

        {/* Contact Unlock Status Strip */}
        <div className="px-4 py-2 bg-[var(--snow)] border-b border-[var(--line)] flex items-center justify-between text-[11px]">
          {isConfirmed || isCompleted ? (
            <div className="flex items-center gap-2 text-[var(--green-600)] font-semibold">
              <LockOpen className="size-3.5" weight="bold" />
              {loadingContact ? (
                <span className="text-[var(--gray-600)]">Loading contact...</span>
              ) : contact && (contact.email || contact.phone) ? (
                <span>
                  Contact Unlocked:{' '}
                  {contact.email && <strong className="text-[var(--ink)]">{contact.email}</strong>}
                  {contact.phone && <span> • {contact.phone}</span>}
                </span>
              ) : (
                <span className="text-[var(--gray-600)]">Contact details unavailable</span>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-2 text-[var(--gray-600)]">
              <Lock className="size-3.5 text-[var(--ink)]" weight="bold" />
              <span>Hidden until confirmed</span>
            </div>
          )}

          {getSafeExternalUrl(liveSession.meetingLink) && (
            <a
              href={getSafeExternalUrl(liveSession.meetingLink)}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[var(--green-600)] font-bold hover:underline flex items-center gap-1"
            >
              <VideoCamera className="size-3.5" weight="bold" />
              <span>Open Meeting</span>
            </a>
          )}
        </div>

        {/* Scrollable Message History Area */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-3 max-h-[50vh]">
          {loadingMessages && displayMessages.length === 0 ? (
            <div className="py-12 text-center text-[var(--gray-600)] text-xs">
              Loading messages...
            </div>
          ) : messagesError && displayMessages.length === 0 ? (
            <div className="py-12 text-center text-[var(--error)] text-xs">
              {messagesError}
            </div>
          ) : displayMessages.length > 0 ? (
            displayMessages.map((msg) => {
              if (msg.isSystem) {
                return (
                  <div key={msg.id} className="text-center my-3">
                    <span className="inline-block px-3 py-1 rounded-full bg-[var(--snow)] border border-[var(--line)] text-[11px] text-[var(--gray-600)] leading-relaxed max-w-md">
                      {msg.text}
                    </span>
                  </div>
                );
              }

              const isMe = msg.senderId === currentUser?.id;

              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`max-w-[80%] rounded-[20px] p-3 text-xs leading-relaxed ${isMe
                        ? 'bg-[var(--ink)] text-white'
                        : 'bg-[var(--snow)] text-[var(--ink)] border border-[var(--line)]'
                      }`}
                  >
                    <p className="font-bold text-[10px] mb-1 opacity-70">
                      {isMe ? 'You' : msg.senderName}
                    </p>
                    <p className="whitespace-pre-wrap">{msg.text}</p>
                    {msg.flagged && (
                      <div className="mt-1.5 pt-1.5 border-t border-[var(--line)] flex items-center gap-1 text-[10px] text-[var(--error)] font-bold">
                        <ShieldCheck className="size-3" weight="bold" />
                        <span>Off-platform communication flag</span>
                      </div>
                    )}
                  </div>
                  <span className="text-[10px] text-[var(--gray-400)] mt-1 px-2">
                    {new Date(msg.createdAt).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
              );
            })
          ) : (
            <div className="py-12 text-center text-[var(--gray-400)] space-y-1">
              <Clock className="size-6 opacity-40 mx-auto" weight="bold" />
              <p className="text-xs">No chat messages yet.</p>
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>

        {/* Sensitive Keyword / Phone Number Warning Banner */}
        {showWarning && (
          <div className="p-2.5 bg-red-50 border-t border-red-200 text-xs text-[var(--error)] flex items-center gap-2 px-4 font-semibold">
            <Warning className="size-4 shrink-0" weight="bold" />
            <span className="text-[11px] leading-snug">
              Keep communication on Skill Share. Contact details unlock automatically after confirmation.
            </span>
          </div>
        )}

        {/* Input Bar */}
        <div className="p-3 sm:p-4 bg-[var(--snow)] border-t border-[var(--line)]">
          {isCompleted || isCancelled ? (
            <div className="p-3 text-center rounded-[14px] bg-white border border-[var(--line)] text-xs text-[var(--gray-600)]">
              This session is {liveSession.status}. The request thread is now archived for reference.
            </div>
          ) : (
            <form onSubmit={handleSend} className="flex items-center gap-2">
              <textarea
                rows={1}
                value={inputText}
                onChange={handleInputChange}
                onKeyDown={handleKeyDown}
                placeholder="Type a message (Shift+Enter for newline)..."
                className="flex-1 bg-white border border-[var(--line)] focus:border-[var(--ink)] rounded-[14px] px-3.5 py-2 text-xs text-[var(--ink)] outline-none resize-none leading-normal placeholder:text-[var(--gray-400)]"
              />
              <button
                type="submit"
                disabled={!inputText.trim() || sending}
                className="p-2.5 rounded-full bg-[var(--ink)] text-white hover:bg-[var(--green-900)] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer shrink-0 transition-colors"
                aria-label="Send message"
              >
                <PaperPlaneRight weight="fill" className="size-4" />
              </button>
            </form>
          )}
        </div>

        <ReportMentorDialog
          mentor={
            isMentor
              ? { id: liveSession.studentId, name: liveSession.studentName }
              : { id: liveSession.mentorId, name: liveSession.mentorName }
          }
          requestId={liveSession.id}
          open={reportOpen}
          onOpenChange={setReportOpen}
        />
      </DialogContent>
    </Dialog>
  );
}
