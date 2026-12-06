import { useEffect, useState, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  translateCaughtError,
  isPlatformError,
} from '../lib/translateError.ts';
import {
  Send,
  ExternalLink,
  Paperclip,
  BarChart3,
  ChevronDown,
} from 'lucide-react';
import { Button, Spinner } from './index.ts';
import { formatTime } from '../lib/formatDate.ts';
import { sameMessageAuthor } from '../lib/messageGrouping.ts';
import { DiscordIcon } from './icons/DiscordIcon.tsx';
import { useToastStore } from '../stores/useToastStore.ts';
import { useInFlight } from '../hooks/useInFlight.ts';
import { markers } from '../lib/inFlightMarkers.ts';
import { insertOnce } from '../lib/channelMessages.ts';
import { useAuthStore } from '../stores/useAuthStore.ts';
import {
  channels as channelApi,
  account as accountApi,
} from '../lib/api/endpoints.ts';
import { useEchoWebSocket } from '../hooks/useEchoWebSocket.ts';
import { useChannelMessages } from '../hooks/useChannelMessages.ts';
import type {
  Channel,
  ChannelMessage,
  WsEchoEvent,
  PollData,
} from '../types/api.ts';
import { scrollToEnd } from '../lib/scrollToEnd.ts';

const MAX_MESSAGE_LENGTH = 2000;

export function CommunitySidebar() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const addToast = useToastStore((s) => s.addToast);

  const [discordLinked, setDiscordLinked] = useState<boolean | null>(null);
  const [discordUsername, setDiscordUsername] = useState<string | null>(null);
  const [channelList, setChannelList] = useState<Channel[]>([]);
  const [activeChannel, setActiveChannel] = useState<Channel | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [messageText, setMessageText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const inFlight = useInFlight();
  const [showChannelPicker, setShowChannelPicker] = useState(false);
  const [expandedImage, setExpandedImage] = useState<string | null>(null);
  const [showPollForm, setShowPollForm] = useState(false);
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState(['', '']);

  const messagesListRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const activeChannelRef = useRef(activeChannel);
  // eslint-disable-next-line react-hooks/refs -- intentional render-time latest-value ref; the community WS handler reads .current synchronously, so moving the write into an effect would stale it
  activeChannelRef.current = activeChannel;

  const isFreeUser = user?.subscription_tier === 'Free';

  // Restore last active channel from localStorage.
  const savedChannelId = localStorage.getItem('community_sidebar_channel');

  useEffect(() => {
    void accountApi
      .discordStatus()
      .then((s) => {
        setDiscordLinked(s.linked);
        setDiscordUsername(s.discord_username ?? null);
      })
      .catch(() => setDiscordLinked(false));

    const load = async () => {
      try {
        const chs = await channelApi.list();
        setChannelList(chs);
        const saved = chs.find((c) => c.channel_id === savedChannelId);
        if (saved) {
          setActiveChannel(saved);
        } else if (chs.length > 0) {
          setActiveChannel(chs[0]!);
        }
      } finally {
        setIsLoading(false);
      }
    };
    void load();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // The shown channel's messages and the actions that read and write them,
  // shared with CommunityPage (R633): held with their channel and shown only
  // while it is shown (R371.1); the latest load writes (R381.1, R390.3a); an
  // action's answer and then its read are the newest writes, only in the
  // visit it began in (R422.2, R483.1). Unlike CommunityPage, an action does
  // not also supersede the channel's loads when it starts (useCurrentKey.ts,
  // R390.3b, R633.2): the read after the answer already supersedes every
  // read started before it and ends the loading. A load marks the channel
  // read in localStorage.
  const channelKey = activeChannel?.channel_id ?? null;
  const markSeen = useCallback((key: string, newestMessageId: string) => {
    localStorage.setItem(`community_lastSeen_${key}`, newestMessageId);
  }, []);
  const {
    messages,
    isLoadingMessages,
    isShownChannel,
    loadMessages,
    writeAnswer,
  } = useChannelMessages({
    channelKey,
    pageSize: 30,
    onLoaded: markSeen,
    startOnWrite: false,
  });

  useEffect(() => {
    void (async () => {
      await loadMessages();
    })();
  }, [loadMessages]);

  // Save active channel to localStorage.
  useEffect(() => {
    if (activeChannel) {
      localStorage.setItem(
        'community_sidebar_channel',
        activeChannel.channel_id,
      );
    }
  }, [activeChannel]);

  // Auto-scroll.
  useEffect(() => {
    scrollToEnd(messagesListRef.current, 'smooth');
  }, [messages]);

  // Per-channel WS.
  const wsPath = activeChannel
    ? `/ws/channels/${activeChannel.channel_id}/stream`
    : null;
  const handleWsEvent = useCallback(
    (event: WsEchoEvent) => {
      if (
        event.type === 'CommunityMessagePosted' ||
        event.type === 'CommunityMessageEdited' ||
        event.type === 'CommunityMessageDeleted' ||
        // A user's messages here were anonymised: reload to show it (R217.2).
        (event.type === 'ChannelMessagesAnonymised' &&
          activeChannel !== null &&
          event.channel_ids.includes(activeChannel.channel_id))
      ) {
        void loadMessages();
      }
    },
    [activeChannel, loadMessages],
  );
  useEchoWebSocket(wsPath, handleWsEvent, loadMessages);

  // Unread tracking via global community WS.
  const [unreadChannels, setUnreadChannels] = useState<Set<string>>(new Set());
  const handleCommunityEvent = useCallback((event: WsEchoEvent) => {
    if (event.type === 'CommunityMessagePosted') {
      const channelId = event.channel_id;
      const current = activeChannelRef.current;
      if (current && channelId === current.channel_id) return;
      setUnreadChannels((prev) => {
        if (prev.has(channelId)) return prev;
        const next = new Set(prev);
        next.add(channelId);
        return next;
      });
    }
  }, []);
  useEchoWebSocket('/ws/community/stream', handleCommunityEvent);

  // Clear unread when switching channels.
  useEffect(() => {
    if (activeChannel) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- intentional clear-unread when the active channel changes; a no-op-if-absent functional updater, and deriving it during render would change when the badge clears
      setUnreadChannels((prev) => {
        if (!prev.has(activeChannel.channel_id)) return prev;
        const next = new Set(prev);
        next.delete(activeChannel.channel_id);
        return next;
      });
    }
  }, [activeChannel]);

  const handleSend = async () => {
    if (!activeChannel || !messageText.trim() || isSending) return;
    const channelId = activeChannel.channel_id;
    const content = messageText.trim();
    const shown = isShownChannel(channelId);
    setIsSending(true);
    try {
      await writeAnswer(
        channelId,
        () => channelApi.sendMessage(channelId, { content }),
        insertOnce,
      );
      // The one composer serves every channel, so it is not part of a
      // visit: a sent text is cleared whichever channel is shown when it is
      // answered, so it is not sent twice, and only if the composer still
      // holds it, so text typed since stays.
      setMessageText((prev) => (prev.trim() === content ? '' : prev));
    } catch (err) {
      // A failed send keeps its text; failed in a later visit, it shows
      // nothing (R483.1).
      if (!shown()) return;
      addToast(translateCaughtError(err, t('common.error')), 'danger', {
        platformLink: isPlatformError(err),
      });
    } finally {
      setIsSending(false);
    }
  };

  // The marker holds the upload; `isSending` disables the composer while it
  // is in flight (R285.1), and the marker disables the upload button in any
  // sidebar mounted while it is held (R294.2).
  const handleImageUpload = async (file: File) => {
    if (!activeChannel) return;
    if (file.size > 5 * 1024 * 1024) {
      addToast(t('community.fileTooLarge'), 'danger');
      return;
    }
    if (!file.type.startsWith('image/')) {
      addToast(t('community.onlyImages'), 'danger');
      return;
    }
    const channelId = activeChannel.channel_id;
    const shown = isShownChannel(channelId);
    await inFlight.run(markers.upload('sidebar', channelId), async () => {
      setIsSending(true);
      try {
        await writeAnswer(
          channelId,
          () => channelApi.uploadImage(channelId, file),
          insertOnce,
        );
      } catch (err) {
        if (!shown()) return;
        addToast(translateCaughtError(err, t('common.error')), 'danger', {
          platformLink: isPlatformError(err),
        });
      } finally {
        setIsSending(false);
      }
    });
  };

  const handlePollVote = async (msg: ChannelMessage, answerId: number) => {
    if (!activeChannel || !msg.poll_data) return;
    const channelId = activeChannel.channel_id;
    const pollData = msg.poll_data;
    // Answered or failed in a later visit, the vote shows nothing (R483.1).
    const shown = isShownChannel(channelId);
    await inFlight.run(markers.vote(msg.message_id), async () => {
      try {
        const poll: PollData = JSON.parse(pollData);
        await channelApi.pollVote(channelId, {
          discord_message_id: poll.discord_message_id,
          discord_channel_id: poll.discord_channel_id,
          answer_id: answerId,
        });
        if (!shown()) return;
        addToast(t('community.voteRecorded'), 'success');
      } catch (err) {
        if (!shown()) return;
        addToast(translateCaughtError(err, t('common.error')), 'danger', {
          platformLink: isPlatformError(err),
        });
      }
    });
  };

  const handleCreatePoll = async () => {
    if (!activeChannel) return;
    const validOptions = pollOptions.filter((o) => o.trim());
    if (!pollQuestion.trim() || validOptions.length < 2) return;
    const channelId = activeChannel.channel_id;
    const shown = isShownChannel(channelId);
    setIsSending(true);
    try {
      await channelApi.createPoll(channelId, {
        question: pollQuestion.trim(),
        options: validOptions.map((o) => o.trim()),
      });
      // The form belongs to the channel it was filled in (R422.3), and the
      // poll's answer shows nothing in a later visit to it (R483.1).
      if (!shown()) return;
      closePollForm();
      // Not awaited: a later read supersedes this one, which then never
      // settles (whenCurrent), and the poll's own live event starts one.
      void loadMessages();
      addToast(t('community.pollCreated'), 'success');
    } catch (err) {
      if (!shown()) return;
      addToast(translateCaughtError(err, t('common.error')), 'danger', {
        platformLink: isPlatformError(err),
      });
    } finally {
      setIsSending(false);
    }
  };

  const closePollForm = () => {
    setShowPollForm(false);
    setPollQuestion('');
    setPollOptions(['', '']);
  };

  // ── Not linked CTA ──
  if (discordLinked === false) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center">
        <DiscordIcon size={48} />
        <h3 className="text-lg font-semibold text-text-primary">
          {t('communitySidebar.joinDiscord')}
        </h3>
        <p className="text-sm text-text-secondary">
          {t('communitySidebar.joinDiscordDesc')}
        </p>
        <button
          onClick={() => navigate('/settings?tab=account')}
          className="flex items-center gap-2 rounded-lg bg-[#5865F2] px-4 py-2.5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-[#4752C4]"
        >
          <ExternalLink size={14} />
          {t('communitySidebar.linkAccount')}
        </button>
      </div>
    );
  }

  if (isLoading || discordLinked === null) {
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner />
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      {/* Header */}
      <div className="border-be border-border px-3 py-2">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <DiscordIcon size={14} />
            <span className="text-[10px] font-medium tracking-wider text-[#5865F2] uppercase">
              {t('communitySidebar.poweredBy')}
            </span>
          </div>
          {discordUsername && (
            <span className="text-[10px] text-text-secondary">
              {discordUsername}
            </span>
          )}
        </div>

        {/* Channel selector dropdown */}
        <div className="relative mbs-1.5">
          <button
            onClick={() => setShowChannelPicker(!showChannelPicker)}
            className="flex w-full items-center justify-between rounded-md border border-border bg-surface px-2.5 py-1.5 text-sm text-text-primary transition-colors hover:border-accent/40"
          >
            <span className="truncate">
              {activeChannel?.name ?? t('communitySidebar.selectChannel')}
            </span>
            <span className="flex items-center gap-1">
              {unreadChannels.size > 0 && (
                <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-[#5865F2] px-1 text-[9px] font-bold text-white">
                  {unreadChannels.size}
                </span>
              )}
              <ChevronDown
                size={14}
                className={`text-text-muted transition-transform ${showChannelPicker ? 'rotate-180' : ''}`}
              />
            </span>
          </button>
          {showChannelPicker && (
            <div className="absolute inset-s-0 inset-e-0 inset-bs-full z-10 mbs-1 rounded-lg border border-border bg-surface py-1 shadow-lg">
              {channelList.map((ch) => (
                <button
                  key={ch.channel_id}
                  onClick={() => {
                    // The poll form belongs to the channel it was opened in
                    // and closes on a switch (R422.3, R633.3).
                    if (ch.channel_id !== channelKey) {
                      setActiveChannel(ch);
                      closePollForm();
                    }
                    setShowChannelPicker(false);
                  }}
                  className={`flex w-full items-center justify-between px-3 py-1.5 text-start text-sm transition-colors ${
                    activeChannel?.channel_id === ch.channel_id
                      ? 'bg-accent/10 text-accent'
                      : 'text-text-primary hover:bg-surface-raised'
                  }`}
                >
                  <span className="truncate">{ch.name}</span>
                  {unreadChannels.has(ch.channel_id) && (
                    <span className="ms-1 rounded-full bg-accent px-1.5 py-0.5 text-[8px] leading-none font-bold text-canvas uppercase">
                      {t('community.new')}
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Messages */}
      <div ref={messagesListRef} className="flex-1 overflow-y-auto px-3 py-2">
        {isLoadingMessages ? (
          <div className="flex items-center justify-center py-8">
            <Spinner size="sm" />
          </div>
        ) : messages.length === 0 ? (
          <p className="py-8 text-center text-xs text-text-secondary">
            {t('community.noMessagesYet')}
          </p>
        ) : (
          <div className="flex flex-col">
            {messages.map((msg, idx) => {
              const prev = idx > 0 ? messages[idx - 1] : null;
              const sameAuthor = sameMessageAuthor(prev, msg);
              const withinWindow =
                sameAuthor &&
                Math.abs(
                  new Date(msg.created_at).getTime() -
                    new Date(prev!.created_at).getTime(),
                ) <
                  7 * 60 * 1000;
              const showHeader = !withinWindow;
              const displayName = msg.author_removed
                ? t('community.formerMember')
                : msg.author_display_name || t('community.unknownUser');
              const initial = displayName[0]?.toUpperCase() ?? '?';
              const timeStr = formatTime(msg.created_at);

              return (
                <div
                  key={msg.message_id}
                  className={`group/msg text-xs ${showHeader && idx > 0 ? 'mbs-3' : ''}`}
                >
                  {showHeader ? (
                    <div className="flex items-start gap-2">
                      <div className="mbs-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-accent/20 text-[10px] font-bold text-accent">
                        {initial}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline gap-1.5">
                          <span className="font-medium text-accent">
                            {displayName}
                          </span>
                          {msg.external_author_name != null && (
                            <span className="text-[10px] text-text-muted">
                              {t('community.viaDiscord')}
                            </span>
                          )}
                          <span className="text-[10px] text-text-muted">
                            {timeStr}
                          </span>
                        </div>
                        {msg.content && (
                          <p className="text-text-primary">{msg.content}</p>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="group/line flex items-start gap-2 rounded-sm px-0 py-px hover:bg-surface-raised">
                      <span className="mbs-0.5 hidden w-6 shrink-0 text-center text-[9px] text-text-muted group-hover/line:inline">
                        {timeStr}
                      </span>
                      {msg.content && (
                        <p className="min-w-0 flex-1 text-text-primary">
                          {msg.content}
                        </p>
                      )}
                    </div>
                  )}
                  {msg.image_url && (
                    <button
                      onClick={() => setExpandedImage(msg.image_url)}
                      className="mbs-0.5 block"
                    >
                      <img
                        src={msg.image_url}
                        alt={t('community.sharedImage')}
                        className="max-h-32 max-w-full rounded-sm border border-border object-cover transition-opacity hover:opacity-90"
                      />
                    </button>
                  )}
                  {msg.poll_data &&
                    (() => {
                      try {
                        const poll: PollData = JSON.parse(msg.poll_data!);
                        return (
                          <div className="mbs-1 rounded-sm border border-accent/30 bg-accent/5 p-2">
                            <p className="mbe-1 text-xs font-semibold text-text-primary">
                              {poll.question}
                            </p>
                            <div className="flex flex-col gap-1">
                              {poll.options.map((opt) => (
                                <button
                                  key={opt.id}
                                  disabled={inFlight.isHeld(
                                    markers.vote(msg.message_id),
                                  )}
                                  onClick={() =>
                                    void handlePollVote(msg, opt.id)
                                  }
                                  className="flex items-center justify-between rounded-sm border border-border bg-surface px-2 py-1 text-xs text-text-primary transition-colors hover:border-accent"
                                >
                                  <span>{opt.text}</span>
                                  <span className="text-text-muted">
                                    {opt.votes}
                                  </span>
                                </button>
                              ))}
                            </div>
                          </div>
                        );
                      } catch {
                        return null;
                      }
                    })()}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Composer */}
      {activeChannel && !activeChannel.is_read_only && !isFreeUser && (
        <div className="border-bs border-border px-3 py-2">
          {showPollForm && (
            <div className="mbe-2 space-y-1.5 rounded-lg border border-border bg-surface p-2">
              <input
                type="text"
                value={pollQuestion}
                onChange={(e) => setPollQuestion(e.target.value)}
                placeholder={t('community.pollQuestion')}
                maxLength={300}
                className="w-full rounded-sm border border-border bg-canvas px-2 py-1 text-xs text-text-primary placeholder:text-text-secondary focus:border-accent focus:outline-none"
              />
              {pollOptions.map((opt, i) => (
                <input
                  key={i}
                  type="text"
                  value={opt}
                  onChange={(e) => {
                    const next = [...pollOptions];
                    next[i] = e.target.value;
                    setPollOptions(next);
                  }}
                  placeholder={t('community.pollOption', { n: i + 1 })}
                  maxLength={55}
                  className="w-full rounded-sm border border-border bg-canvas px-2 py-1 text-xs text-text-primary placeholder:text-text-secondary focus:border-accent focus:outline-none"
                />
              ))}
              <div className="flex items-center gap-2">
                {pollOptions.length < 4 && (
                  <button
                    type="button"
                    onClick={() => setPollOptions((prev) => [...prev, ''])}
                    className="text-[10px] font-medium text-accent hover:text-accent-hover"
                  >
                    + {t('community.addOption')}
                  </button>
                )}
                <div className="flex-1" />
                <button
                  type="button"
                  onClick={() => {
                    setShowPollForm(false);
                    setPollQuestion('');
                    setPollOptions(['', '']);
                  }}
                  className="rounded-sm px-2 py-0.5 text-[10px] text-text-secondary hover:bg-surface-raised"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="button"
                  onClick={() => void handleCreatePoll()}
                  disabled={
                    isSending ||
                    !pollQuestion.trim() ||
                    pollOptions.filter((o) => o.trim()).length < 2
                  }
                  className="rounded-sm bg-emerald-600 px-2 py-0.5 text-[10px] font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  {t('community.createPoll')}
                </button>
              </div>
            </div>
          )}
          <div className="flex items-center gap-1.5">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/gif,image/webp"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleImageUpload(file);
                e.target.value = '';
              }}
            />
            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={
                isSending ||
                inFlight.isHeld(
                  markers.upload('sidebar', activeChannel.channel_id),
                )
              }
              className="rounded-sm p-1.5 text-[#5865F2] transition-colors hover:bg-[#5865F2]/10"
              title={t('community.uploadImage')}
            >
              <Paperclip size={14} />
            </button>
            <button
              onClick={() => setShowPollForm((p) => !p)}
              disabled={isSending}
              className="rounded-sm p-1.5 text-emerald-500 transition-colors hover:bg-emerald-500/10"
              title={t('community.createPoll')}
            >
              <BarChart3 size={14} />
            </button>
            <input
              type="text"
              value={messageText}
              onChange={(e) => setMessageText(e.target.value)}
              maxLength={MAX_MESSAGE_LENGTH}
              placeholder={t('community.messagePlaceholder')}
              className="flex-1 rounded-sm border border-border bg-surface px-2 py-1.5 text-xs text-text-primary placeholder:text-text-secondary focus:border-accent focus:outline-none"
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
            />
            <Button
              onClick={() => void handleSend()}
              disabled={!messageText.trim() || isSending}
              className="px-2! py-1.5!"
              aria-label={t('community.sendMessage')}
            >
              <Send size={12} />
            </Button>
          </div>
        </div>
      )}
      {activeChannel?.is_read_only && (
        <div className="border-bs border-border px-3 py-2">
          <p className="text-center text-[10px] text-text-secondary">
            {t('community.announcementsOnly')}
          </p>
        </div>
      )}

      {/* Expanded image overlay */}
      {expandedImage && (
        <button
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80"
          onClick={() => setExpandedImage(null)}
          aria-label={t('community.closeImage')}
        >
          <img
            src={expandedImage}
            alt={t('community.sharedImage')}
            className="max-h-[90vh] max-w-[90vw] rounded-lg object-contain"
          />
        </button>
      )}
    </div>
  );
}
