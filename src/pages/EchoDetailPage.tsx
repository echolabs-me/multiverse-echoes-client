import { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  BookOpen,
  Download,
  Zap,
  Users,
  Sparkles,
  MessageCircle,
  Moon,
  Sun,
  Settings,
  ChevronDown,
  ChevronUp,
  ChevronRight,
  Search,
  X,
  MoreHorizontal,
  Navigation,
  Trash2,
  Video,
  Square,
  Loader2,
  Phone,
} from 'lucide-react';
import {
  Card,
  Badge,
  Button,
  Spinner,
  EmptyState,
  Modal,
  Input,
  StoryExportModal,
} from '../components/index.ts';
import { EchoPortrait3D } from '../components/EchoPortrait3D.tsx';
import { getMoodColor } from '../lib/moodColor.ts';
import { getMoodLabel } from '../lib/moodLabel.ts';
import { firstGraphemes } from '../lib/firstGrapheme.ts';
import { echoStatusText, shardNameText } from '../lib/serverValueLabels.ts';
import { formatSimDate } from '../lib/formatSimDate.ts';
import { useToastStore } from '../stores/useToastStore.ts';
import { useInFlight } from '../hooks/useInFlight.ts';
import { markers } from '../lib/inFlightMarkers.ts';
import { useEchoStore } from '../stores/useEchoStore.ts';
import { useShardStore } from '../stores/useShardStore.ts';
import { useFeedStore } from '../stores/useFeedStore.ts';
import { useNotificationStore } from '../stores/useNotificationStore.ts';
import { useSoundStore } from '../lib/sounds.ts';
import { useMoodAtmosphere } from '../hooks/useMoodAtmosphere.ts';
import { useMoodPaletteStore } from '../stores/useMoodPaletteStore.ts';
import { MoodHistoryStrip } from '../components/MoodHistoryStrip.tsx';
import { EchoActivityHint } from '../components/EchoActivityHint.tsx';
import { MobileEchoSwitcher } from '../components/EchoSidebar.tsx';
import { EchoConversationPanel } from '../components/EchoConversationPanel.tsx';
import { VoiceSessionModal } from '../components/VoiceSessionModal.tsx';
import { echoes as echoApi, conversations } from '../lib/api/endpoints.ts';
import { account as accountApi } from '../lib/api/endpoints.ts';
import { ApiRequestError } from '../lib/api/client.ts';
import {
  translateCaughtError,
  isPlatformError,
} from '../lib/translateError.ts';
import { useEchoWebSocket } from '../hooks/useEchoWebSocket.ts';
import { trackEvent } from '../lib/analytics.ts';
import { isTravelEvent } from '../lib/echoTravel.ts';
import {
  formatDate,
  formatDateTime,
  formatDeletionDate,
} from '../lib/formatDate.ts';
import { echoDeletionDate, isEchoHibernated } from '../lib/hibernation.ts';
import type {
  EchoRelationship,
  InfluenceBalance,
  DiaryEntry,
  Conversation,
  WsEchoEvent,
} from '../types/api.ts';

const PAGE_SIZE = 20;
const DIARY_MOODS = [
  'happy',
  'sad',
  'anxious',
  'calm',
  'excited',
  'angry',
  'contemplative',
  'neutral',
] as const;

/** Extract the day number from a simulated_date string like "Day 14 Hour 8". */
function parseDayNumber(simDate: string): number {
  const match = /Day\s+(\d+)/i.exec(simDate);
  return match ? parseInt(match[1], 10) : 0;
}

/**
 * What the menu offers for an Echo of this status: an active one hibernates
 * and a hibernated one wakes. The server refuses both for any other status,
 * such as an Echo under review.
 */
function sleepAction(status: string): 'hibernate' | 'wake' | null {
  if (status === 'Active') return 'hibernate';
  return status === 'Hibernated' ? 'wake' : null;
}

export function EchoDetailPage() {
  const { echoId } = useParams<{ echoId: string }>();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { activeEcho, fetchEcho, hibernateEcho, wakeEcho, deleteEcho } =
    useEchoStore();
  const { shardList } = useShardStore();
  const { personalFeed, fetchPersonalFeed } = useFeedStore();
  const addToast = useToastStore((s) => s.addToast);

  // Local state
  const [relationships, setRelationships] = useState<EchoRelationship[]>([]);
  const [influence, setInfluence] = useState<InfluenceBalance | null>(null);
  // Memories are internal infrastructure — not shown in user UI.
  const [diaryEntries, setDiaryEntries] = useState<DiaryEntry[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [diaryCursor, setDiaryCursor] = useState<string | null>(null);
  const [hasMoreDiary, setHasMoreDiary] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  // Days the user has explicitly toggled from their default expand/collapse state.
  const [toggledDays, setToggledDays] = useState<Set<number>>(new Set());
  const [showAllPersona, setShowAllPersona] = useState(false);

  // Diary search & filter
  const [diarySearch, setDiarySearch] = useState('');
  const [moodFilter, setMoodFilter] = useState('');

  // Modal state
  // The Echo and the action the hibernate or wake dialog was opened for.
  const [sleepDialog, setSleepDialog] = useState<{
    echoId: string;
    action: 'hibernate' | 'wake';
  } | null>(null);
  // The Echo each of these dialogs was opened for, so that what it does never
  // goes to another.
  const [exportEchoId, setExportEchoId] = useState<string | null>(null);
  const [voiceEchoId, setVoiceEchoId] = useState<string | null>(null);
  const [influenceEchoId, setInfluenceEchoId] = useState<string | null>(null);
  const [influenceType, setInfluenceType] = useState('nudge');
  const [influenceDetails, setInfluenceDetails] = useState('');
  // Whose kind and text those are: a nudge closed unsent keeps them for that
  // Echo alone.
  const [influenceDraftOf, setInfluenceDraftOf] = useState<string | null>(null);
  // Each dialog's request is sent once: a click while it runs sends nothing,
  // and the dialog is busy until it settles (R258).
  const hibernateInFlight = useRef(false);
  const [hibernating, setHibernating] = useState(false);
  const influenceInFlight = useRef(false);
  const inFlight = useInFlight();
  const [isInfluencing, setIsInfluencing] = useState(false);
  const [deleteDialog, setDeleteDialog] = useState<{
    echoId: string;
    name: string;
  } | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isPortraitExpanded, setIsPortraitExpanded] = useState(false);
  const [showConversation, setShowConversation] = useState(false);
  const [resumeConversationId, setResumeConversationId] = useState<
    string | undefined
  >();
  const [pastConversations, setPastConversations] = useState<Conversation[]>(
    [],
  );
  const [showPastConversations, setShowPastConversations] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [soloMode, setSoloMode] = useState(false);
  const [nudgeRipple, setNudgeRipple] = useState(false);
  const [nudgeConfirmed, setNudgeConfirmed] = useState(false);

  // Mood atmosphere — derive from latest diary entry or echo's current_mood.
  const moodContainerRef = useRef<HTMLDivElement>(null);
  const currentMood = diaryEntries[0]?.mood ?? activeEcho?.current_mood ?? null;
  const moodPalette = useMoodAtmosphere(moodContainerRef, currentMood);

  // Publish palette to shared store so AppLayout can render gradient + particles
  // across the full width (pulse pane, echo sidebar, and main content).
  const setPalette = useMoodPaletteStore((s) => s.setPalette);
  useEffect(() => {
    setPalette(moodPalette);
  }, [moodPalette, setPalette]);

  // Track which diary IDs were present on initial load (no animation for those).
  const knownDiaryIdsRef = useRef<Set<string>>(new Set());
  const [newDiaryIds, setNewDiaryIds] = useState<Set<string>>(new Set());
  const initialLoadDoneRef = useRef(false);
  const playSound = useSoundStore((s) => s.play);

  // Stable ref for echoId so polling doesn't depend on store function refs.
  const echoIdRef = useRef(echoId);
  // eslint-disable-next-line react-hooks/refs -- intentional render-time latest-value ref; the diary polling reads .current synchronously, so moving the write into an effect would stale it
  echoIdRef.current = echoId;

  // Debounce fetchEchoes — multiple DiaryEntryCreated events fire per tick
  // (one per Echo), but we only need one list refresh after all are done.
  const fetchEchoesTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const debouncedFetchEchoes = useCallback(() => {
    clearTimeout(fetchEchoesTimerRef.current);
    fetchEchoesTimerRef.current = setTimeout(() => {
      void useEchoStore.getState().fetchEchoes();
    }, 2000);
  }, []);

  const loadData = useCallback(async () => {
    if (!echoId) return;
    setIsLoading(true);
    // Reset animation tracking for new echo.
    initialLoadDoneRef.current = false;
    knownDiaryIdsRef.current.clear();
    setNewDiaryIds(new Set());
    setDiaryCursor(null);
    try {
      await fetchEcho(echoId);
      const [rels, inf, diaryPage] = await Promise.all([
        echoApi.relationships(echoId).catch(() => [] as EchoRelationship[]),
        echoApi.influence(echoId).catch(() => null),
        echoApi.diary(echoId, PAGE_SIZE).catch(() => ({
          data: [] as DiaryEntry[],
          next_cursor: null,
        })),
      ]);
      const diary = diaryPage.data;
      setRelationships(rels);
      setInfluence(inf);
      // Initial load — mark all existing entries as known (no animation).
      knownDiaryIdsRef.current = new Set(diary.map((d) => d.diary_id));
      initialLoadDoneRef.current = true;
      setDiaryEntries(diary);
      setDiaryCursor(diaryPage.next_cursor);
      setHasMoreDiary(diaryPage.next_cursor !== null);
      await fetchPersonalFeed(echoId);
      const convList = await conversations
        .list(echoId)
        .catch(() => [] as Conversation[]);
      setPastConversations(convList);
      // Load solo_mode
      const privacy = await accountApi
        .getPrivacy()
        .catch(() => ({ solo_mode: false }));
      setSoloMode(privacy.solo_mode);
      trackEvent('diary.viewed', { echo_id: echoId });
    } finally {
      setIsLoading(false);
    }
  }, [echoId, fetchEcho, fetchPersonalFeed]);

  const loadMoreDiary = useCallback(async () => {
    if (!echoId || isLoadingMore || !diaryCursor) return;
    setIsLoadingMore(true);
    try {
      const activeMood = moodFilter || undefined;
      const page = await echoApi.diary(
        echoId,
        PAGE_SIZE,
        diaryCursor,
        activeMood,
      );
      const more = page.data;
      if (more.length > 0) {
        const newEntries = more.filter(
          (m) => !diaryEntries.some((d) => d.diary_id === m.diary_id),
        );
        setDiaryEntries((prev) => [...prev, ...newEntries]);
      }
      setDiaryCursor(page.next_cursor);
      setHasMoreDiary(page.next_cursor !== null);
    } finally {
      setIsLoadingMore(false);
    }
  }, [echoId, diaryCursor, isLoadingMore, diaryEntries, moodFilter]);

  useEffect(() => {
    void (async () => {
      await loadData();
    })();
  }, [loadData]);

  // Reset per-echo UI state when switching echoes via the sidebar.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- intentional reset of per-echo UI state when echoId changes; a key-remount would change when and what resets
    setToggledDays(new Set());
    setDiarySearch('');
    setMoodFilter('');
    setShowAllPersona(false);
    setShowConversation(false);
    setResumeConversationId(undefined);
    setShowPastConversations(false);
    setShowMoreMenu(false);
    setSleepDialog(null);
    setExportEchoId(null);
    setVoiceEchoId(null);
  }, [echoId]);

  // Re-fetch diary when mood filter changes (without full page reload).
  // Track the max number of entries the user has loaded (for filter clear restore).
  const maxLoadedRef = useRef(PAGE_SIZE);
  useEffect(() => {
    if (diaryEntries.length > maxLoadedRef.current) {
      maxLoadedRef.current = diaryEntries.length;
    }
  }, [diaryEntries.length]);

  // Escape-to-close for the expanded portrait lightbox. Only bound while open
  // so we're not leaving a global listener attached on every Echo detail view.
  useEffect(() => {
    if (!isPortraitExpanded) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsPortraitExpanded(false);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [isPortraitExpanded]);

  const moodFilterInitRef = useRef(true);
  useEffect(() => {
    // Skip on initial mount — loadData already fetched.
    if (moodFilterInitRef.current) {
      moodFilterInitRef.current = false;
      return;
    }
    if (!echoId) return;
    const activeMood = moodFilter || undefined;
    // When clearing a filter, re-fetch all entries up to what was previously loaded.
    const limit = activeMood
      ? PAGE_SIZE
      : Math.max(PAGE_SIZE, maxLoadedRef.current);
    void echoApi
      .diary(echoId, limit, undefined, activeMood)
      .then((page) => {
        setDiaryEntries(page.data);
        setDiaryCursor(page.next_cursor);
        setHasMoreDiary(page.next_cursor !== null);
      })
      .catch(() => {});
  }, [echoId, moodFilter]);

  // WebSocket live updates — replaces 30-second polling.
  // On DiaryEntryCreated: fetch new diary and trigger arrival animation.
  // On MoodChanged: refresh echo state for mood atmosphere update.
  // Falls back to polling on disconnect.
  const wsConnectedOnceRef = useRef(false);
  const handleWsEvent = useCallback(
    (event: WsEchoEvent) => {
      // ConnectionEstablished: seed tick timer + catch up on reconnect.
      if (event.type === 'ConnectionEstablished') {
        if ('last_tick_at' in event) {
          const serverAt = event.last_tick_at as number;
          if (serverAt > 0) {
            try {
              localStorage.setItem('me_last_tick_at', String(serverAt));
            } catch {
              /* noop */
            }
          }
        }
        // On reconnect, re-fetch diary to catch missed events.
        const id = echoIdRef.current;
        if (wsConnectedOnceRef.current && id) {
          void echoApi
            .diary(id)
            .then((page) => {
              const entries = page.data;
              const arrivals = entries.filter(
                (e) => !knownDiaryIdsRef.current.has(e.diary_id),
              );
              if (arrivals.length > 0) {
                const arrivalIds = new Set(arrivals.map((e) => e.diary_id));
                setNewDiaryIds(
                  (prev) => new Set<string>([...prev, ...arrivalIds]),
                );
              }
              setDiaryEntries(entries);
            })
            .catch(() => {});
          void useEchoStore.getState().fetchEcho(id);
        }
        wsConnectedOnceRef.current = true;
      }

      const id = echoIdRef.current;
      if (!id) return;
      if (isTravelEvent(event)) {
        trackEvent('echo.travel_completed', { echo_id: id });
      }
      if (event.type === 'DiaryEntryCreated') {
        void echoApi
          .diary(id)
          .then((page) => {
            const entries = page.data;
            if (initialLoadDoneRef.current) {
              const arrivals = entries.filter(
                (e) => !knownDiaryIdsRef.current.has(e.diary_id),
              );
              if (arrivals.length > 0) {
                const arrivalIds = new Set(arrivals.map((e) => e.diary_id));
                setNewDiaryIds(
                  (prev) => new Set<string>([...prev, ...arrivalIds]),
                );
                playSound('diary_entry');
              }
            }
            setDiaryEntries(entries);
          })
          .catch(() => {});
        // Re-fetch echo metadata so current_tick and current_mood stay in sync.
        // fetchEchoes is debounced — multiple diary events per tick coalesce
        // into one list refresh after all echoes have been processed.
        void useEchoStore.getState().fetchEcho(id);
        debouncedFetchEchoes();
        void useFeedStore.getState().fetchPersonalFeed(id);
      } else if (event.type === 'DiaryImageReady') {
        // Background image generation completed — re-fetch diary to get image_url
        void echoApi
          .diary(id)
          .then((page) => setDiaryEntries(page.data))
          .catch(() => {});
      } else if (event.type === 'MoodChanged') {
        void useEchoStore.getState().fetchEcho(id);
      } else if (event.type === 'LifeEventOccurred') {
        void useFeedStore.getState().fetchPersonalFeed(id);
      } else if (event.type === 'NotificationCreated') {
        void useNotificationStore.getState().fetchNotifications();
      } else if (event.type === 'EchoAvatarReady') {
        // Portrait generated — re-fetch echo to get avatar_url
        void useEchoStore.getState().fetchEcho(id);
      }
    },
    [playSound, debouncedFetchEchoes],
  );

  const handleFallbackPoll = useCallback(() => {
    const id = echoIdRef.current;
    if (!id) return;
    void useEchoStore.getState().fetchEcho(id);
    void echoApi
      .diary(id)
      .then((page) => {
        const entries = page.data;
        if (initialLoadDoneRef.current) {
          const arrivals = entries.filter(
            (e) => !knownDiaryIdsRef.current.has(e.diary_id),
          );
          if (arrivals.length > 0) {
            const arrivalIds = new Set(arrivals.map((e) => e.diary_id));
            setNewDiaryIds((prev) => new Set<string>([...prev, ...arrivalIds]));
            playSound('diary_entry');
          }
        }
        setDiaryEntries(entries);
      })
      .catch(() => {});
    void useFeedStore.getState().fetchPersonalFeed(id);
  }, [playSound]);

  const wsPath = echoId ? `/ws/echoes/${echoId}/stream` : null;
  useEchoWebSocket(wsPath, handleWsEvent, handleFallbackPoll);

  // After glow animation finishes, move diary ID from "new" to "known".
  const handleAnimationEnd = useCallback((diaryId: string) => {
    knownDiaryIdsRef.current.add(diaryId);
    setNewDiaryIds((prev) => {
      const next = new Set(prev);
      next.delete(diaryId);
      return next;
    });
  }, []);

  // Life events come from the feed store.
  const lifeEvents = personalFeed.filter((f) => f.item_type === 'life_event');

  // Apply client-side text search filter, then group by simulated day.
  const filteredDiary = useMemo(() => {
    if (!diarySearch.trim()) return diaryEntries;
    const term = diarySearch.toLowerCase();
    return diaryEntries.filter((e) => e.content.toLowerCase().includes(term));
  }, [diaryEntries, diarySearch]);

  const diaryByDay = useMemo(() => {
    const groups: { day: number; entries: DiaryEntry[] }[] = [];
    const dayMap = new Map<number, DiaryEntry[]>();
    for (const entry of filteredDiary) {
      const day = parseDayNumber(entry.simulated_date);
      const existing = dayMap.get(day);
      if (existing) {
        existing.push(entry);
      } else {
        const arr = [entry];
        dayMap.set(day, arr);
        groups.push({ day, entries: arr });
      }
    }
    return groups;
  }, [filteredDiary]);

  // Current day is the highest day number (first group since entries are newest-first).
  const currentDay = diaryByDay.length > 0 ? diaryByDay[0].day : -1;

  const toggleDay = useCallback((day: number) => {
    setToggledDays((prev) => {
      const next = new Set(prev);
      if (next.has(day)) {
        next.delete(day);
      } else {
        next.add(day);
      }
      return next;
    });
  }, []);

  const handleDeleteEcho = async () => {
    if (!deleteDialog) return;
    const { echoId: id } = deleteDialog;
    setIsDeleting(true);
    setDeleteError(null);
    try {
      await deleteEcho(id);
      trackEvent('echo.deleted', { echo_id: id });
      setDeleteDialog(null);
      addToast(t('echoDetail.deleted'), 'success');
      // Echo no longer exists — return to the dashboard. Note: '/' is a
      // Navigate-to-login redirect (see App.tsx), NOT the dashboard route.
      navigate('/dashboard');
    } catch (err) {
      setDeleteError(translateCaughtError(err, t('echoDetail.deleteFailed')));
    } finally {
      setIsDeleting(false);
    }
  };

  const handleHibernateWake = async () => {
    if (!sleepDialog || hibernateInFlight.current) return;
    // What the person confirmed, not what the status offers by now.
    const { echoId: id, action } = sleepDialog;
    hibernateInFlight.current = true;
    setHibernating(true);
    try {
      if (action === 'hibernate') {
        await hibernateEcho(id);
        trackEvent('echo.hibernated', { reason: 'manual' });
        addToast(t('echoDetail.hibernated'), 'success');
      } else {
        await wakeEcho(id);
        trackEvent('echo.woken');
        addToast(t('echoDetail.woken'), 'success');
      }
      setSleepDialog(null);
      await fetchEcho(id);
    } catch (err) {
      // A wake refused because the Shard is full gets text written for a
      // wake, not the code's shared "choose another" text (R401.4).
      const text =
        action === 'wake' &&
        err instanceof ApiRequestError &&
        err.code === 'SHARD_AT_CAPACITY'
          ? t('echoDetail.wakeShardFull')
          : translateCaughtError(err, t('common.error'));
      addToast(text, 'danger', {
        platformLink: isPlatformError(err),
      });
    } finally {
      hibernateInFlight.current = false;
      setHibernating(false);
    }
  };

  const handleUseInfluence = async () => {
    if (!influenceEchoId || influenceInFlight.current) return;
    if (!influenceDetails.trim()) {
      addToast(t('echoDetail.influenceDetailsRequired'), 'danger');
      return;
    }
    influenceInFlight.current = true;
    setIsInfluencing(true);
    try {
      await echoApi.useInfluence(influenceEchoId, {
        influence_type: influenceType,
        suggestion: influenceDetails.trim(),
      });
      trackEvent('nudge.sent', {
        echo_id: influenceEchoId,
        influence_type: influenceType,
      });
      setInfluenceEchoId(null);
      setInfluenceDetails('');
      // Show inline confirmation (guaranteed visible, not dependent on toast z-index)
      setNudgeConfirmed(true);
      setTimeout(() => setNudgeConfirmed(false), 4000);
      // Also fire toast as backup
      addToast(t('echoDetail.influenceUsed'), 'success');
      // Trigger ripple animation + sound
      playSound('influence');
      setNudgeRipple(true);
      setTimeout(() => setNudgeRipple(false), 800);
      // Refresh influence balance
      const inf = await echoApi.influence(influenceEchoId).catch(() => null);
      setInfluence(inf);
    } catch (err) {
      // A spent nudge or Influence Points allowance is a warning, not a
      // failure: the code chooses the toast's severity, and the translator
      // its text (R264.2).
      if (
        err instanceof ApiRequestError &&
        (err.code === 'NUDGE_LIMIT' || err.code === 'INFLUENCE_LIMIT')
      ) {
        addToast(translateCaughtError(err), 'warning', {
          platformLink: isPlatformError(err),
        });
      } else {
        addToast(translateCaughtError(err, t('common.error')), 'danger', {
          platformLink: isPlatformError(err),
        });
      }
    } finally {
      influenceInFlight.current = false;
      setIsInfluencing(false);
    }
  };

  const handleSoloModeToggle = async () => {
    await inFlight.run(markers.soloMode(), async () => {
      try {
        await accountApi.updatePrivacy({ solo_mode: !soloMode });
        setSoloMode(!soloMode);
      } catch (err) {
        addToast(translateCaughtError(err, t('common.error')), 'danger', {
          platformLink: isPlatformError(err),
        });
      }
    });
  };

  const statusAction = activeEcho ? sleepAction(activeEcho.status) : null;
  // A dialog left open is closed for good when its Echo goes or its status
  // changes elsewhere, so that a confirmation never turns into the other one
  // and none opens by itself. While its request runs the store flips the
  // status, and the dialog stays with the action it sent (R258).
  if (
    sleepDialog &&
    !hibernating &&
    (sleepDialog.echoId !== activeEcho?.echo_id ||
      sleepDialog.action !== statusAction)
  ) {
    setSleepDialog(null);
  }
  // Nor do these four stay open over another Echo, or a nudge over one that
  // went to sleep, which takes none. A call ends as its dialog goes. A delete
  // that failed stays, by name, until its error is read.
  if (exportEchoId && exportEchoId !== activeEcho?.echo_id) {
    setExportEchoId(null);
  }
  if (voiceEchoId && voiceEchoId !== activeEcho?.echo_id) {
    setVoiceEchoId(null);
  }
  if (
    influenceEchoId &&
    !isInfluencing &&
    (influenceEchoId !== activeEcho?.echo_id ||
      activeEcho.status === 'Hibernated')
  ) {
    setInfluenceEchoId(null);
  }
  if (
    deleteDialog &&
    !isDeleting &&
    !deleteError &&
    deleteDialog.echoId !== activeEcho?.echo_id
  ) {
    setDeleteDialog(null);
  }

  if (isLoading) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Spinner size="lg" />
      </div>
    );
  }

  if (!activeEcho) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <EmptyState
          title={t('echoDetail.echoNotFound')}
          description={t('echoDetail.echoNotFoundDesc')}
          action={
            <Button onClick={() => navigate('/dashboard')}>
              {t('common.back')}
            </Button>
          }
        />
      </div>
    );
  }

  const personaStart = firstGraphemes(activeEcho.persona_text, 200);
  const personaIsLong = personaStart.length < activeEcho.persona_text.length;
  const personaTruncated = personaIsLong && !showAllPersona;

  return (
    <div className="flex h-full">
      {/* Main content — shrinks when conversation panel is open on desktop */}
      <div
        ref={moodContainerRef}
        className={`relative flex h-full flex-col ${showConversation ? 'w-[60%]' : 'w-full'} transition-[width] duration-300`}
      >
        <div className="relative flex-1 overflow-y-auto">
          <div className="mx-auto max-w-4xl p-6">
            {/* Mobile Echo switcher — dropdown for quick navigation */}
            <div className="relative mbe-4">
              <MobileEchoSwitcher />
            </div>

            {/* Echo header */}
            <div className="mbe-6 flex items-start gap-4">
              {activeEcho.avatar_url ? (
                <button
                  type="button"
                  onClick={() => setIsPortraitExpanded(true)}
                  aria-label={t('echoDetail.viewPortrait')}
                  className="shrink-0 rounded-xl transition-transform duration-(--duration-fast) hover:scale-105 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                >
                  <EchoPortrait3D
                    name={activeEcho.name}
                    mood={activeEcho.current_mood}
                    size="lg"
                    avatarUrl={activeEcho.avatar_url}
                  />
                </button>
              ) : (
                <EchoPortrait3D
                  name={activeEcho.name}
                  mood={activeEcho.current_mood}
                  size="lg"
                  avatarUrl={activeEcho.avatar_url}
                />
              )}
              <div className="flex-1">
                <div className="flex items-center gap-3">
                  <h1 className="text-2xl font-bold text-text-primary">
                    {activeEcho.name}
                  </h1>
                  <Badge
                    variant={
                      isEchoHibernated(activeEcho)
                        ? 'warning'
                        : activeEcho.status === 'Active'
                          ? 'success'
                          : 'default'
                    }
                  >
                    {echoStatusText(t, activeEcho.status)}
                  </Badge>
                </div>
                <p className="mbs-1 text-sm text-text-muted">
                  {t('echoDetail.createdOn', {
                    date: formatDate(activeEcho.created_at),
                  })}
                </p>
                <p className="mbs-1 text-sm text-text-secondary">
                  <span>
                    {t('dashboard.moodValue', {
                      mood: getMoodLabel(activeEcho.current_mood),
                    })}
                  </span>{' '}
                  <span aria-hidden="true">&middot;</span>{' '}
                  <span>
                    {t('dashboard.tick', { tick: activeEcho.current_tick })}
                  </span>
                </p>
              </div>
            </div>

            {/* ME-MIS-001 §5.2 hibernated Echo banner — renders the 90-day
              auto-deletion countdown while the Echo is hibernated. */}
            {(() => {
              const deletionDate = echoDeletionDate(activeEcho);
              if (!deletionDate) return null;
              return (
                <div
                  className="mbe-4 flex items-start gap-3 rounded-lg border border-warning/30 bg-warning/10 px-4 py-3 text-sm text-warning-on-tint"
                  role="status"
                  aria-live="polite"
                >
                  <Moon
                    size={18}
                    className="mbs-0.5 shrink-0"
                    aria-hidden="true"
                  />
                  <span className="flex-1">
                    {t('tiers.deletion.echoHibernatedBanner', {
                      date: formatDeletionDate(deletionDate),
                    })}
                  </span>
                </div>
              );
            })()}

            {/* What-if prompt */}
            <Card variant="compact">
              <div className="mbe-1 flex items-center gap-2">
                <Sparkles
                  size={16}
                  className="text-accent"
                  aria-hidden="true"
                />
                <h3 className="text-sm font-semibold text-text-primary">
                  {t('echoDetail.whatIf')}
                </h3>
              </div>
              <p className="text-sm text-text-secondary italic">
                &ldquo;{activeEcho.what_if_prompt}&rdquo;
              </p>
            </Card>

            {/* Persona */}
            <Card variant="compact">
              <div className="mbe-1 flex items-center gap-2">
                <Settings
                  size={16}
                  className="text-accent"
                  aria-hidden="true"
                />
                <h3 className="text-sm font-semibold text-text-primary">
                  {t('echoDetail.persona')}
                </h3>
              </div>
              <p className="text-sm text-text-secondary">
                {personaTruncated
                  ? personaStart + '...'
                  : activeEcho.persona_text}
              </p>
              {personaIsLong && (
                <button
                  onClick={() => setShowAllPersona(!showAllPersona)}
                  className="mbs-1 flex items-center gap-1 text-xs text-accent hover:text-accent-hover"
                >
                  {showAllPersona ? (
                    <ChevronUp size={12} />
                  ) : (
                    <ChevronDown size={12} />
                  )}
                  {showAllPersona ? t('common.showLess') : t('common.showMore')}
                </button>
              )}
            </Card>

            {/* Action Toolbar */}
            <div className="my-4 space-y-2">
              {/* Primary actions — Talk + Nudge (top row), Voice Call (full width bottom) */}
              <div className="flex gap-2">
                {/* Talk — primary CTA */}
                <button
                  onClick={() => {
                    if (window.innerWidth >= 768) {
                      setResumeConversationId(undefined);
                      setShowConversation((prev) => !prev);
                    } else {
                      navigate(`/echoes/${activeEcho.echo_id}/talk`);
                    }
                  }}
                  disabled={activeEcho.status === 'Hibernated'}
                  className={`action-btn-primary flex flex-1 items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold transition-all disabled:cursor-not-allowed disabled:opacity-40 ${
                    showConversation
                      ? 'bg-accent-on-tint text-canvas shadow-md shadow-accent/20'
                      : 'bg-accent-on-tint text-canvas shadow-md shadow-accent/20 hover:bg-accent-hover hover:shadow-lg hover:shadow-accent/30'
                  }`}
                >
                  <MessageCircle size={18} /> {t('echoDetail.talkToEcho')}
                </button>
                {/* Nudge */}
                <div className="relative flex-1">
                  <button
                    onClick={() => {
                      if (influenceDraftOf !== activeEcho.echo_id) {
                        setInfluenceType('nudge');
                        setInfluenceDetails('');
                        setInfluenceDraftOf(activeEcho.echo_id);
                      }
                      setInfluenceEchoId(activeEcho.echo_id);
                    }}
                    disabled={activeEcho.status === 'Hibernated'}
                    className="flex w-full items-center justify-center gap-2 rounded-xl border-2 border-warning/30 bg-warning/10 px-4 py-3 text-sm font-semibold text-warning transition-all hover:border-warning/50 hover:bg-warning/15 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <Zap size={18} className="text-warning" />{' '}
                    {t('echoDetail.useInfluence')}
                    {influence &&
                      influence.daily_limit !== null &&
                      influence.remaining !== null && (
                        <span className="ms-1 rounded-full bg-warning-on-tint px-2 py-0.5 text-[10px] font-bold text-canvas">
                          {influence.remaining}
                        </span>
                      )}
                  </button>
                  {nudgeRipple && (
                    <span
                      className="pointer-events-none absolute inset-0 animate-nudge-ripple rounded-xl"
                      aria-hidden="true"
                    />
                  )}
                </div>
              </div>
              {/* Voice Call */}
              <button
                onClick={() => setVoiceEchoId(activeEcho.echo_id)}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-accent/20 bg-accent-subtle px-4 py-2.5 text-sm font-medium text-accent-on-tint transition-colors hover:ring-1 hover:ring-accent"
              >
                <Phone size={16} />
                {t('echoDetail.voiceCall')}
              </button>
              {/* Nudge confirmation banner */}
              {nudgeConfirmed && (
                <div className="flex animate-slide-in items-center gap-1.5 rounded-lg border border-success/30 bg-success/10 px-3 py-1.5 text-xs font-medium text-success-on-tint">
                  <Zap size={12} /> {t('echoDetail.influenceUsed')}
                </div>
              )}
              {/* More actions overflow menu — secondary */}
              <div className="relative inline-flex">
                <button
                  onClick={() => setShowMoreMenu((p) => !p)}
                  className="action-btn flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-xs font-medium text-text-muted transition-all hover:border-border hover:text-text-secondary"
                  aria-label={t('common.more')}
                >
                  <MoreHorizontal size={14} /> {t('common.more')}
                </button>
                {showMoreMenu && (
                  <>
                    <button
                      className="fixed inset-0 z-40 cursor-default"
                      onClick={() => setShowMoreMenu(false)}
                      aria-label={t('echoDetail.closeMenuAriaLabel')}
                      tabIndex={-1}
                    />
                    <div className="absolute inset-s-0 z-50 mbs-1 w-48 rounded-lg border border-border bg-surface py-1 shadow-lg">
                      {statusAction && (
                        <button
                          onClick={() => {
                            setSleepDialog({
                              echoId: activeEcho.echo_id,
                              action: statusAction,
                            });
                            setShowMoreMenu(false);
                          }}
                          className="flex w-full items-center gap-2 px-3 py-2 text-xs text-text-secondary transition-colors hover:bg-surface-raised hover:text-text-primary"
                        >
                          {statusAction === 'hibernate' ? (
                            <Moon size={14} className="text-info" />
                          ) : (
                            <Sun size={14} className="text-warning" />
                          )}
                          {statusAction === 'hibernate'
                            ? t('echoDetail.hibernate')
                            : t('echoDetail.wake')}
                        </button>
                      )}
                      <button
                        onClick={() => {
                          setExportEchoId(activeEcho.echo_id);
                          setShowMoreMenu(false);
                        }}
                        className="flex w-full items-center gap-2 px-3 py-2 text-xs text-text-secondary transition-colors hover:bg-surface-raised hover:text-text-primary"
                      >
                        <Download size={14} className="text-info" />{' '}
                        {t('echoDetail.exportStory')}
                      </button>
                      <div
                        className="my-1 border-bs border-border"
                        role="separator"
                      />
                      <button
                        onClick={() => {
                          setDeleteError(null);
                          setDeleteDialog({
                            echoId: activeEcho.echo_id,
                            name: activeEcho.name,
                          });
                          setShowMoreMenu(false);
                        }}
                        className="flex w-full items-center gap-2 px-3 py-2 text-xs text-danger transition-colors hover:bg-danger/10"
                      >
                        <Trash2 size={14} /> {t('echoDetail.delete')}
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* Past Conversations */}
            {pastConversations.length > 0 && (
              <div className="mbe-4">
                <button
                  onClick={() => setShowPastConversations((p) => !p)}
                  className="flex w-full items-center gap-2 rounded-lg border border-border bg-surface px-4 py-2.5 text-start text-xs font-medium text-text-secondary transition-colors hover:bg-surface-raised"
                >
                  <MessageCircle size={14} />
                  {t('conversation.pastConversations', {
                    name: activeEcho.name,
                    count: pastConversations.length,
                  })}
                  {showPastConversations ? (
                    <ChevronUp size={14} className="ms-auto" />
                  ) : (
                    <ChevronDown size={14} className="ms-auto" />
                  )}
                </button>
                {showPastConversations && (
                  <div className="mbs-2 space-y-1.5">
                    {pastConversations.map((conv) => (
                      <button
                        key={conv.conversation_id}
                        onClick={() => {
                          setResumeConversationId(conv.conversation_id);
                          setShowConversation(true);
                        }}
                        className="flex w-full items-center justify-between rounded-lg border border-border/50 bg-surface/50 px-3 py-2 text-start text-xs transition-colors hover:bg-surface-raised"
                      >
                        <span className="text-text-primary">
                          {formatDateTime(conv.created_at, {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                        {conv.saved && (
                          <Badge variant="success">
                            {t('conversation.saved')}
                          </Badge>
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Mood history strip */}
            <MoodHistoryStrip entries={diaryEntries} className="mbe-6" />

            {/* Activity hint — ambient flavour between ticks */}
            {activeEcho.status === 'Active' && (
              <EchoActivityHint
                mood={currentMood}
                locationName={diaryEntries[0]?.location_name}
                className="mbe-3"
              />
            )}

            {/* Travel indicator — Echo moved to new shard but hasn't ticked yet */}
            {activeEcho &&
              activeEcho.status === 'Active' &&
              (diaryEntries.length === 0 ||
                diaryEntries[0]?.shard_id !== activeEcho.current_shard_id) &&
              (() => {
                const shard = shardList.find(
                  (s) => s.shard_id === activeEcho.current_shard_id,
                );
                const shardName = shard
                  ? shardNameText(t, shard)
                  : activeEcho.current_shard_id;
                return (
                  <div className="mbe-4 flex items-center gap-3 rounded-lg border border-accent/30 bg-accent/5 px-4 py-3">
                    <Navigation size={18} className="shrink-0 text-accent" />
                    <div>
                      <p className="text-sm font-medium text-text-primary">
                        {t('echoDetail.travellingTo', { shard: shardName })}
                      </p>
                      <p className="text-xs text-text-secondary">
                        {t('echoDetail.travellingDesc')}
                      </p>
                    </div>
                  </div>
                );
              })()}

            {/* Diary entries */}
            <section className="mbe-6">
              <div className="mbe-3 flex items-center gap-2">
                <BookOpen
                  size={18}
                  className="text-accent"
                  aria-hidden="true"
                />
                <h2 className="text-lg font-semibold text-text-primary">
                  {t('echoDetail.diary')}
                </h2>
              </div>
              {/* Diary search and filter bar — always visible when entries exist or a filter is active */}
              {(diaryEntries.length > 0 || moodFilter || diarySearch) && (
                <div className="mbe-3 flex flex-wrap items-center gap-2">
                  <div className="relative min-w-45 flex-1">
                    <Search
                      size={14}
                      className="absolute inset-s-2.5 inset-bs-1/2 -translate-y-1/2 text-text-muted"
                      aria-hidden="true"
                    />
                    <input
                      type="text"
                      value={diarySearch}
                      onChange={(e) => setDiarySearch(e.target.value)}
                      placeholder={t('echoDetail.searchDiary')}
                      aria-label={t('echoDetail.searchDiary')}
                      className="w-full rounded-lg border border-border bg-surface py-1.5 ps-8 pe-3 text-sm text-text-primary placeholder:text-text-muted focus:border-accent focus:ring-1 focus:ring-accent focus:outline-none"
                    />
                  </div>
                  <select
                    value={moodFilter}
                    onChange={(e) => setMoodFilter(e.target.value)}
                    className="rounded-lg border border-border bg-surface px-3 py-1.5 text-sm text-text-primary focus:border-accent focus:ring-1 focus:ring-accent focus:outline-none"
                    aria-label={t('echoDetail.filterMood')}
                  >
                    <option value="">{t('echoDetail.allMoods')}</option>
                    {DIARY_MOODS.map((mood) => (
                      <option key={mood} value={mood}>
                        {getMoodLabel(mood)}
                      </option>
                    ))}
                  </select>
                  {(diarySearch || moodFilter) && (
                    <button
                      onClick={() => {
                        setDiarySearch('');
                        setMoodFilter('');
                      }}
                      className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs text-text-muted hover:text-text-primary"
                    >
                      <X size={14} />
                      {t('echoDetail.clearFilters')}
                    </button>
                  )}
                </div>
              )}
              {diaryEntries.length === 0 && !moodFilter && !diarySearch ? (
                <EmptyState
                  title={t('echoDetail.diaryEmpty')}
                  description={t('echoDetail.diaryEmptyDesc')}
                />
              ) : filteredDiary.length === 0 ? (
                <div className="flex flex-col items-center gap-3 py-8 text-center">
                  <p className="text-sm text-text-secondary italic">
                    {t('echoDetail.noFilterMatch')}
                  </p>
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setDiarySearch('');
                      setMoodFilter('');
                    }}
                  >
                    {t('echoDetail.clearFilters')}
                  </Button>
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {diaryByDay.map(({ day, entries }) => {
                    const isCurrentDay = day === currentDay;
                    const defaultExpanded = isCurrentDay;
                    const expanded = toggledDays.has(day)
                      ? !defaultExpanded
                      : defaultExpanded;
                    return (
                      <div key={day}>
                        <button
                          onClick={() => toggleDay(day)}
                          className="mbe-2 flex w-full items-center gap-2 border-be border-accent/20 pbe-1 text-start"
                        >
                          {expanded ? (
                            <ChevronDown size={16} className="text-accent" />
                          ) : (
                            <ChevronRight size={16} className="text-accent" />
                          )}
                          <span className="text-sm font-semibold text-accent">
                            {t('echoDetail.simulatedDay', { day })}
                          </span>
                          <span className="text-xs text-text-muted">
                            {t('echoDetail.dayEntryCount', {
                              number: entries.length,
                            })}
                          </span>
                        </button>
                        {expanded && (
                          <div className="mbe-3 flex flex-col gap-3 ps-2">
                            {entries.map((entry) => (
                              <DiaryCard
                                key={entry.diary_id}
                                entry={entry}
                                isNew={newDiaryIds.has(entry.diary_id)}
                                onAnimationEnd={handleAnimationEnd}
                              />
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {hasMoreDiary && (
                    <InfiniteScrollTrigger
                      onVisible={() => void loadMoreDiary()}
                      isLoading={isLoadingMore}
                    />
                  )}
                </div>
              )}
            </section>

            {/* Life Events */}
            <section className="mbe-6">
              <div className="mbe-3 flex items-center gap-2">
                <Zap size={18} className="text-accent" aria-hidden="true" />
                <h2 className="text-lg font-semibold text-text-primary">
                  {t('echoDetail.events')}
                </h2>
              </div>
              {lifeEvents.length === 0 ? (
                <EmptyState
                  title={t('echoDetail.eventsEmpty')}
                  description={t('echoDetail.eventsEmptyDesc')}
                />
              ) : (
                <div className="flex flex-col gap-2">
                  {lifeEvents.map((event) => (
                    <Card
                      key={event.item_id}
                      variant="compact"
                      className="me-life-event-card"
                    >
                      <div className="flex items-start justify-between">
                        <div>
                          <p className="text-sm font-medium text-text-primary">
                            {event.title}
                          </p>
                          <p className="text-sm text-text-secondary">
                            {event.body}
                          </p>
                        </div>
                        <span className="shrink-0 text-xs text-text-muted">
                          {formatDate(event.created_at)}
                        </span>
                      </div>
                    </Card>
                  ))}
                </div>
              )}
            </section>

            {/* Relationships */}
            <section className="mbe-6">
              <div className="mbe-3 flex items-center gap-2">
                <Users size={18} className="text-accent" aria-hidden="true" />
                <h2 className="text-lg font-semibold text-text-primary">
                  {t('echoDetail.relationships')}
                </h2>
              </div>
              {relationships.length === 0 ? (
                <EmptyState
                  title={t('echoDetail.relationshipsEmpty')}
                  description={t('echoDetail.relationshipsEmptyDesc')}
                />
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  {relationships.map((rel) => {
                    const sentimentPct = Math.round(
                      (rel.sentiment / 1000) * 100,
                    );
                    const sentimentColor =
                      sentimentPct >= 60
                        ? 'text-success'
                        : sentimentPct >= 30
                          ? 'text-warning'
                          : 'text-danger';

                    // Sentiment glow: emerald (warm), amber (neutral), red (cold)
                    const glowRgb =
                      sentimentPct >= 60
                        ? '16,185,129' // emerald-500
                        : sentimentPct >= 30
                          ? '245,158,11' // amber-500
                          : '239,68,68'; // red-500

                    return (
                      <Card
                        key={rel.relationship_id}
                        variant="compact"
                        className="me-echo-card-mood-edge"
                        ref={(el) => {
                          if (!el) return;
                          el.style.setProperty(
                            '--me-mood-shadow',
                            `rgba(${glowRgb},0.12)`,
                          );
                          el.style.setProperty(
                            '--me-mood-edge',
                            `rgba(${glowRgb},0.4)`,
                          );
                        }}
                      >
                        <div className="flex items-start justify-between">
                          <div>
                            <p className="text-sm font-medium text-text-primary">
                              {rel.other_echo_name ??
                                t('relationships.unknownEcho')}
                            </p>
                            {rel.other_echo_owner_name && (
                              <p className="text-xs text-text-muted">
                                {t('relationships.ownedBy', {
                                  name: rel.other_echo_owner_name,
                                })}
                              </p>
                            )}
                            <p className="text-xs text-accent">
                              {t(`relationships.${rel.relationship_type}`, {
                                defaultValue: rel.relationship_type,
                              })}
                            </p>
                          </div>
                          <Badge
                            variant={
                              rel.status === 'Active' ? 'success' : 'default'
                            }
                          >
                            {t(`relationships.${rel.status}`, {
                              defaultValue: rel.status,
                            })}
                          </Badge>
                        </div>
                        <div className="mbs-2">
                          <div className="mbe-1 flex items-center justify-between text-xs text-text-secondary">
                            <span>{t('echoDetail.sentiment')}</span>
                            <span className={sentimentColor}>
                              {sentimentPct}%
                            </span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-surface-raised">
                            <div
                              ref={(el) => {
                                if (el)
                                  el.style.setProperty(
                                    '--me-progress',
                                    `${Math.min(100, Math.max(0, sentimentPct))}%`,
                                  );
                              }}
                              className={`me-progress-bar h-1.5 rounded-full ${sentimentPct >= 60 ? 'bg-success' : sentimentPct >= 30 ? 'bg-warning' : 'bg-danger'}`}
                            />
                          </div>
                        </div>
                        {rel.is_cross_user && (
                          <p className="mbs-1 text-[10px] text-text-secondary">
                            {t('echoDetail.crossUser')}
                          </p>
                        )}
                      </Card>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Memories — hidden from user UI (internal infrastructure for tick context) */}

            {/* Echo Settings */}
            <section className="mbe-6">
              <div className="mbe-3 flex items-center gap-2">
                <Settings
                  size={18}
                  className="text-accent"
                  aria-hidden="true"
                />
                <h2 className="text-lg font-semibold text-text-primary">
                  {t('echoDetail.settings')}
                </h2>
              </div>
              <Card variant="compact">
                <label className="flex items-center gap-3">
                  <input
                    type="checkbox"
                    checked={soloMode}
                    disabled={inFlight.isHeld(markers.soloMode())}
                    onChange={() => void handleSoloModeToggle()}
                    className="size-4 rounded-sm border-border accent-accent"
                  />
                  <span className="text-sm text-text-primary">
                    {t('echoDetail.soloMode')}
                  </span>
                </label>
              </Card>
            </section>
          </div>
        </div>

        {/* Portrait Lightbox — full-resolution portrait overlay */}
        {isPortraitExpanded && activeEcho.avatar_url && (
          <button
            type="button"
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-6"
            onClick={() => setIsPortraitExpanded(false)}
            aria-label={t('echoDetail.closePortrait')}
          >
            <span
              className="absolute inset-e-4 inset-bs-4 rounded-full bg-black/50 p-2 text-white hover:bg-black/70"
              aria-hidden="true"
            >
              <X size={20} />
            </span>
            <img
              src={activeEcho.avatar_url}
              alt={t('echoDetail.portraitAltFull', { name: activeEcho.name })}
              className="max-h-[90vh] max-w-[90vw] rounded-lg object-contain"
            />
          </button>
        )}

        {/* Delete Echo Modal */}
        <Modal
          open={deleteDialog !== null}
          onClose={() => {
            if (isDeleting) return;
            setDeleteDialog(null);
            setDeleteError(null);
          }}
          title={t('echoDetail.deleteConfirmTitle', {
            name: deleteDialog?.name ?? '',
          })}
          busy={isDeleting}
        >
          <p className="mbe-4 text-sm text-text-secondary">
            {t('echoDetail.deleteConfirmBody')}
          </p>
          {deleteError && (
            <p className="mbe-3 text-sm text-danger" role="alert">
              {deleteError}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              onClick={() => {
                setDeleteDialog(null);
                setDeleteError(null);
              }}
              disabled={isDeleting}
            >
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              onClick={() => void handleDeleteEcho()}
              disabled={isDeleting}
            >
              {isDeleting ? <Spinner size="sm" /> : <Trash2 size={14} />}
              {t('echoDetail.deleteConfirmAction')}
            </Button>
          </div>
        </Modal>

        {/* Hibernate/Wake Modal */}
        <Modal
          open={sleepDialog !== null}
          onClose={() => setSleepDialog(null)}
          title={
            sleepDialog?.action === 'hibernate'
              ? t('echoDetail.hibernate')
              : t('echoDetail.wake')
          }
          busy={hibernating}
        >
          <p className="mbe-4 text-sm text-text-secondary">
            {sleepDialog?.action === 'hibernate'
              ? t('echoDetail.hibernateConfirm')
              : t('echoDetail.wakeConfirm')}
          </p>
          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              onClick={() => setSleepDialog(null)}
              disabled={hibernating}
            >
              {t('common.cancel')}
            </Button>
            <Button
              onClick={() => void handleHibernateWake()}
              disabled={hibernating}
            >
              {t('common.confirm')}
            </Button>
          </div>
        </Modal>

        {/* Influence Modal */}
        <Modal
          open={influenceEchoId !== null}
          onClose={() => setInfluenceEchoId(null)}
          title={t('echoDetail.useInfluence')}
          busy={isInfluencing}
        >
          <p className="mbe-2 text-xs text-text-secondary">
            {t('echoDetail.influenceHelperText')}
          </p>
          {influence &&
            influence.daily_limit !== null &&
            influence.remaining !== null && (
              <p className="mbe-3 text-xs text-text-secondary">
                {t('echoDetail.influenceBudgetInfo', {
                  remaining: influence.remaining,
                  limit: influence.daily_limit,
                })}
              </p>
            )}
          <div className="mbe-4 flex flex-col gap-3">
            <select
              value={influenceType}
              onChange={(e) => setInfluenceType(e.target.value)}
              disabled={isInfluencing}
              className="rounded-lg border border-border bg-surface px-3 py-2 text-sm text-text-primary focus:border-accent focus:ring-1 focus:ring-accent focus:outline-none"
              aria-label={t('echoDetail.influenceType')}
            >
              <option value="nudge">{t('echoDetail.influenceNudge')}</option>
              <option value="suggest_activity">
                {t('echoDetail.influenceSuggest')}
              </option>
              <option value="hint_relationship">
                {t('echoDetail.influenceInspire')}
              </option>
            </select>
            <Input
              label={t('echoDetail.influenceDetailsLabel')}
              value={influenceDetails}
              onChange={(e) => setInfluenceDetails(e.target.value)}
              placeholder={t('echoDetail.influenceDetailsPlaceholder')}
              disabled={isInfluencing}
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              onClick={() => setInfluenceEchoId(null)}
              disabled={isInfluencing}
            >
              {t('common.cancel')}
            </Button>
            <Button
              onClick={() => void handleUseInfluence()}
              disabled={
                isInfluencing ||
                (influence !== null &&
                  influence.remaining !== null &&
                  influence.remaining <= 0)
              }
            >
              {t('echoDetail.useInfluence')}
            </Button>
          </div>
        </Modal>

        {/* Story Export Modal */}
        <StoryExportModal
          open={exportEchoId !== null}
          onClose={() => setExportEchoId(null)}
          echoName={activeEcho.name}
          echoId={activeEcho.echo_id}
        />

        {voiceEchoId && (
          <VoiceSessionModal
            echoId={voiceEchoId}
            echoName={activeEcho.name}
            avatarUrl={activeEcho.avatar_url ?? null}
            onClose={() => setVoiceEchoId(null)}
          />
        )}
      </div>

      {/* Conversation side panel — tablet landscape + desktop (>= 768px) */}
      {showConversation && activeEcho && (
        <div className="hidden h-full w-[40%] md:block">
          <EchoConversationPanel
            key={resumeConversationId ?? 'active'}
            echoId={activeEcho.echo_id}
            echoName={activeEcho.name}
            echoMood={activeEcho.current_mood}
            onClose={() => setShowConversation(false)}
            resumeConversationId={resumeConversationId}
          />
        </div>
      )}
    </div>
  );
}

function DiaryCard({
  entry,
  isNew,
  onAnimationEnd,
}: {
  entry: DiaryEntry;
  isNew?: boolean;
  onAnimationEnd?: (diaryId: string) => void;
}) {
  const { t } = useTranslation();
  const mc = getMoodColor(entry.mood);
  const r = parseInt(mc.slice(1, 3), 16);
  const g = parseInt(mc.slice(3, 5), 16);
  const b = parseInt(mc.slice(5, 7), 16);

  // Video narration playback state
  const [videoState, setVideoState] = useState<
    'idle' | 'generating' | 'ready' | 'playing' | 'paused' | 'error'
  >('idle');
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const blobUrlRef = useRef<string | null>(null);
  const [generateProgress, setGenerateProgress] = useState(0);
  const [videoErrorMsg, setVideoErrorMsg] = useState('');

  const handleWatchNarration = useCallback(async () => {
    // Playing → pause
    if (videoState === 'playing' && videoRef.current) {
      videoRef.current.pause();
      setVideoState('paused');
      return;
    }
    // Paused → resume
    if (videoState === 'paused' && videoRef.current) {
      try {
        await videoRef.current.play();
        setVideoState('playing');
      } catch (e) {
        if (import.meta.env.DEV) {
          // eslint-disable-next-line no-console -- error surface is setVideoState('error'); dev-only log exposes the underlying DOMException (autoplay policy, codec, etc.)
          console.error('Video resume failed:', e);
        }
        setVideoState('error');
      }
      return;
    }
    // Ready → play again from start
    if (videoState === 'ready' && videoRef.current) {
      videoRef.current.currentTime = 0;
      try {
        await videoRef.current.play();
        setVideoState('playing');
      } catch (e) {
        if (import.meta.env.DEV) {
          // eslint-disable-next-line no-console -- error surface is setVideoState('error'); dev-only log exposes the underlying DOMException
          console.error('Video replay failed:', e);
        }
        setVideoState('error');
      }
      return;
    }

    // Idle/error → start generation + poll
    setVideoState('generating');
    setGenerateProgress(0);
    setVideoErrorMsg('');

    try {
      // Step 1: POST to start generation (or get cached video instantly).
      const startResult = await echoApi.narrateVideoStart(
        entry.echo_id,
        entry.diary_id,
      );

      if ('cached' in startResult) {
        // Cache hit — video returned immediately.
        const blob = new Blob([startResult.cached], { type: 'video/mp4' });
        if (blobUrlRef.current) URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = URL.createObjectURL(blob);
        setGenerateProgress(100);
        setVideoState('ready');
        return;
      }

      // Step 2: Poll status every 2.5s until complete.
      const { jobId } = startResult;
      let attempts = 0;
      const maxAttempts = 120; // 120 × 2.5s = 300s max

      const poll = async (): Promise<void> => {
        while (attempts < maxAttempts) {
          await new Promise((r) => setTimeout(r, 2500));
          attempts++;

          const status = await echoApi.narrateVideoStatus(
            entry.echo_id,
            entry.diary_id,
            jobId,
          );

          if (status.status === 'generating') {
            setGenerateProgress(status.progress ?? Math.min(attempts * 2, 95));
            continue;
          }

          if (status.status === 'complete') {
            // Step 3: Fetch the video (with retry).
            setGenerateProgress(95);
            let videoBlob: Blob | null = null;
            for (let fetchAttempt = 0; fetchAttempt < 3; fetchAttempt++) {
              try {
                if (fetchAttempt > 0)
                  await new Promise((r) => setTimeout(r, 2000));
                videoBlob = await echoApi.narrateVideoResult(
                  entry.echo_id,
                  entry.diary_id,
                  jobId,
                );
                break;
              } catch (fetchErr) {
                const msg =
                  fetchErr instanceof Error
                    ? fetchErr.message
                    : String(fetchErr);
                if (import.meta.env.DEV) {
                  // eslint-disable-next-line no-console -- retry attempts are invisible to the user; dev-only trace helps diagnose transient 502s from the narration pipeline
                  console.error(
                    `[video] Fetch attempt ${fetchAttempt + 1} failed: ${msg}`,
                  );
                }
                // The last failure is thrown as it came, so a server
                // error keeps its text (R283.2).
                if (fetchAttempt === 2) throw fetchErr;
              }
            }
            if (!videoBlob) throw new Error('Video fetch returned empty');
            const blob = new Blob([videoBlob], { type: 'video/mp4' });
            if (blobUrlRef.current) URL.revokeObjectURL(blobUrlRef.current);
            blobUrlRef.current = URL.createObjectURL(blob);
            setGenerateProgress(100);
            setVideoState('ready');
            return;
          }

          if (status.status === 'failed') {
            throw new Error(status.error ?? 'Video generation failed');
          }
        }
        throw new Error('Video generation timed out');
      };

      await poll();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (import.meta.env.DEV) {
        // eslint-disable-next-line no-console -- the user sees the translated error; dev log preserves the full error for local debugging
        console.error('Video narration failed:', msg);
      }
      // Only the server's error has text for the user; any other failure
      // shows the button's own failure text (R264).
      setVideoErrorMsg(
        e instanceof ApiRequestError ? translateCaughtError(e) : '',
      );
      setVideoState('error');
    }
  }, [videoState, entry.echo_id, entry.diary_id]);

  // Auto-play when video becomes ready and ref is set
  const handleVideoReady = useCallback((el: HTMLVideoElement | null) => {
    videoRef.current = el;
    if (el && blobUrlRef.current) {
      el.src = blobUrlRef.current;
      el.onended = () => setVideoState('ready');
      el.onerror = () => setVideoState('error');
      el.play()
        .then(() => setVideoState('playing'))
        .catch(() => setVideoState('error'));
    }
  }, []);

  // Cleanup blob URL on unmount
  useEffect(() => {
    return () => {
      if (blobUrlRef.current) URL.revokeObjectURL(blobUrlRef.current);
      if (videoRef.current) {
        videoRef.current.pause();
        videoRef.current = null;
      }
    };
  }, []);

  return (
    <div
      id={`diary-${entry.diary_id}`}
      className={isNew ? 'me-diary-pre-arrival animate-diary-arrive' : ''}
    >
      <Card
        className={`me-echo-card-mood-edge ${isNew ? 'animate-diary-glow' : ''}`}
        ref={(el) => {
          if (!el) return;
          el.style.setProperty('--me-mood-shadow', `rgba(${r},${g},${b},0.12)`);
          el.style.setProperty('--me-mood-edge', `rgba(${r},${g},${b},0.35)`);
        }}
        onAnimationEnd={
          isNew ? () => onAnimationEnd?.(entry.diary_id) : undefined
        }
      >
        {entry.image_url && (
          <img
            src={entry.image_url}
            alt={t('echoDetail.sceneImageAlt')}
            loading="eager"
            className="mbe-3 aspect-video w-full animate-fade-in rounded-lg object-cover"
          />
        )}
        <div className="flex items-start justify-between">
          <div className="flex-1">
            <p className="text-sm font-medium text-text-primary">
              {t('echoDetail.dateAndMood', {
                date: formatSimDate(entry.simulated_date),
                mood: getMoodLabel(entry.mood),
              })}
            </p>
            <p className="mbs-1 text-sm text-text-secondary">{entry.content}</p>
            <p className="mbs-1 text-xs text-text-secondary">
              {entry.location_name}
            </p>
          </div>
          <div className="ms-3 flex shrink-0 flex-col items-end gap-1">
            <span className="text-xs text-text-muted">
              {formatDate(entry.created_at)}
            </span>
          </div>
        </div>
        {/* Video narration: button + inline player */}
        {(videoState === 'ready' ||
          videoState === 'playing' ||
          videoState === 'paused') && (
          // eslint-disable-next-line jsx-a11y/media-has-caption
          <video
            ref={handleVideoReady}
            className="mbs-3 w-full rounded-lg"
            controls
            playsInline
          />
        )}
        <button
          onClick={handleWatchNarration}
          disabled={videoState === 'generating'}
          className="mbs-3 flex w-full items-center justify-center gap-2 rounded-lg border border-accent/20 bg-accent-subtle px-4 py-2.5 text-sm font-medium text-accent-on-tint transition-colors hover:ring-1 hover:ring-accent disabled:opacity-50"
        >
          {videoState === 'generating' ? (
            <>
              <Loader2 size={16} className="animate-spin" />
              <span>
                {t('diary.generatingVideoProgress', {
                  progress: Math.round(generateProgress),
                })}
              </span>
            </>
          ) : videoState === 'playing' ? (
            <>
              <Square size={16} />
              <span>{t('diary.playingVideo')}</span>
            </>
          ) : videoState === 'ready' ? (
            <>
              <Video size={16} />
              <span>{t('diary.watchAgain')}</span>
            </>
          ) : videoState === 'paused' ? (
            <>
              <Video size={16} />
              <span>{t('diary.paused')}</span>
            </>
          ) : videoState === 'error' ? (
            <>
              <Video size={16} />
              <span>
                {videoErrorMsg
                  ? t('diary.videoErrorDetail', { detail: videoErrorMsg })
                  : t('diary.videoError')}
              </span>
            </>
          ) : (
            <>
              <Video size={16} />
              <span>{t('diary.watch')}</span>
            </>
          )}
        </button>
      </Card>
    </div>
  );
}

/** Sentinel element that triggers a callback when it scrolls into view. */
function InfiniteScrollTrigger({
  onVisible,
  isLoading,
}: {
  onVisible: () => void;
  isLoading: boolean;
}) {
  const onVisibleRef = useRef(onVisible);
  useEffect(() => {
    onVisibleRef.current = onVisible;
  }, [onVisible]);
  const observerRef = useRef<IntersectionObserver | null>(null);

  const sentinelCallback = useCallback((node: HTMLDivElement | null) => {
    if (observerRef.current) {
      observerRef.current.disconnect();
    }
    if (!node) return;
    observerRef.current = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          onVisibleRef.current();
        }
      },
      { rootMargin: '200px' },
    );
    observerRef.current.observe(node);
  }, []);

  return (
    <div ref={sentinelCallback} className="flex justify-center py-4">
      {isLoading && <Spinner />}
    </div>
  );
}
