/**
 * VoiceSessionModal — Turn-based voice conversation with an Echo.
 *
 * Pipeline: User speaks → Whisper STT → Gemma 4 → Kokoro TTS → LivePortrait
 *
 * UI States:
 *   connecting → listening → thinking → speaking → listening → ...
 *   error (on failure)
 *   duration_warning (2 minutes before limit)
 */

import { useState, useEffect, useRef, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { translateCaughtError } from '../lib/translateError.ts';
import { Mic, MicOff, PhoneOff, Loader2, X, Clock, Send } from 'lucide-react';
import { Button } from './index.ts';
import { getBaseUrl } from '../lib/api/client.ts';
import { echoes as echoApi } from '../lib/api/endpoints.ts';
import { useInFlight } from '../hooks/useInFlight.ts';
import { markers } from '../lib/inFlightMarkers.ts';
import { VoiceAudioBridge } from '../lib/voiceAudio.ts';
import type { VoicePipelineState, VoiceTurn } from '../lib/voiceAudio.ts';
import { asSeen, firstGrapheme } from '../lib/firstGrapheme.ts';

type SessionState =
  'idle' | 'connecting' | 'listening' | 'thinking' | 'speaking' | 'error';

interface VoiceSessionModalProps {
  echoId: string;
  echoName: string;
  avatarUrl: string | null;
  onClose: () => void;
}

export function VoiceSessionModal({
  echoId,
  echoName,
  avatarUrl,
  onClose,
}: VoiceSessionModalProps) {
  const { t, i18n } = useTranslation();
  const [state, setState] = useState<SessionState>('idle');
  const [error, setError] = useState<string | null>(null);
  const inFlight = useInFlight();
  const [isMuted, setIsMuted] = useState(false);
  const [transcript, setTranscript] = useState<VoiceTurn[]>([]);
  const transcriptRef = useRef<HTMLDivElement>(null);

  // Auto-scroll transcript to bottom on every update
  useEffect(() => {
    const el = transcriptRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [transcript]);

  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(null);
  const [showDurationWarning, setShowDurationWarning] = useState(false);

  // Video frame from LivePortrait
  const [videoFrame, setVideoFrame] = useState<string | null>(null);
  const videoFrameRef = useRef<string | null>(null);

  const bridgeRef = useRef<VoiceAudioBridge | null>(null);
  const sessionNonceRef = useRef<number | undefined>(undefined);
  const cleanupDoneRef = useRef(false);
  const durationTimerRef = useRef<ReturnType<typeof setInterval> | undefined>(
    undefined,
  );
  const sessionDurationRef = useRef<number>(900);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  // Pre-bridge resources — held here so cleanup() can release the mic and
  // AudioContext if startSession fails before the bridge adopts them.
  const preMicStreamRef = useRef<MediaStream | null>(null);
  const preAudioCtxRef = useRef<AudioContext | null>(null);

  useEffect(() => {
    videoFrameRef.current = videoFrame;
  }, [videoFrame]);

  const cleanup = useCallback(async () => {
    if (cleanupDoneRef.current) return;
    cleanupDoneRef.current = true;

    if (durationTimerRef.current) {
      clearInterval(durationTimerRef.current);
      durationTimerRef.current = undefined;
    }

    if (bridgeRef.current) {
      await bridgeRef.current.disconnect();
      bridgeRef.current = null;
    }

    // Release any pre-bridge resources the bridge never adopted (e.g. startup
    // failed before connect() ran). Once the bridge takes ownership, startSession
    // clears these refs so disconnect() is the sole releaser.
    if (preMicStreamRef.current) {
      preMicStreamRef.current.getTracks().forEach((track) => track.stop());
      preMicStreamRef.current = null;
    }
    if (preAudioCtxRef.current) {
      if (preAudioCtxRef.current.state !== 'closed') {
        await preAudioCtxRef.current.close().catch(() => {});
      }
      preAudioCtxRef.current = null;
    }

    if (videoFrameRef.current) {
      URL.revokeObjectURL(videoFrameRef.current);
    }

    try {
      await echoApi.stopVoiceSession(echoId, sessionNonceRef.current);
    } catch {
      /* best effort */
    }
    sessionNonceRef.current = undefined;

    // cleanupDoneRef stays true — the guard at the top of cleanup() is meant
    // to mean "we already released resources, don't double-release". It is
    // reset to false by startSession() when a genuinely new call begins.
  }, [echoId]);

  useEffect(() => {
    return () => {
      void cleanup();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Every way out (the close button, End Call, the duration limit) holds one
  // marker, so a second trigger neither stops the session again nor closes
  // the modal twice (R265.4).
  const endSession = useCallback(
    () =>
      inFlight.run(markers.endVoiceSession(echoId), async () => {
        setState('idle');
        await cleanup();
        onClose();
      }),
    [cleanup, onClose, inFlight, echoId],
  );

  const startSession = useCallback(async () => {
    // A genuinely new call begins — arm cleanup() to run again on this session.
    cleanupDoneRef.current = false;

    setState('connecting');
    setError(null);
    setTranscript([]);
    setVideoFrame(null);
    setShowDurationWarning(false);

    try {
      const preAudioCtx = new AudioContext({ sampleRate: 24000 });
      preAudioCtxRef.current = preAudioCtx;
      if (preAudioCtx.state === 'suspended') {
        await preAudioCtx.resume();
      }
      let preMicStream: MediaStream;
      try {
        preMicStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
      } catch (err) {
        // The browser refusing the microphone has its own text; any other
        // failure is the connection error below (R284.4).
        if (err instanceof DOMException && err.name === 'NotAllowedError') {
          setError(t('voice.micRefused'));
          setState('error');
          void cleanup();
          return;
        }
        throw err;
      }
      preMicStreamRef.current = preMicStream;

      // Start server-side session
      const { voice_ws_url, session_nonce, session_duration_seconds } =
        await echoApi.startVoiceSession(echoId);
      sessionNonceRef.current = session_nonce;
      sessionDurationRef.current = session_duration_seconds;
      setRemainingSeconds(session_duration_seconds);

      // Poll sidecar health
      const baseUrl = getBaseUrl();
      let ready = false;
      for (let i = 0; i < 30; i++) {
        try {
          const resp = await fetch(`${baseUrl}/voice/health`);
          if (resp.ok) {
            ready = true;
            break;
          }
        } catch {
          /* not ready */
        }
        await new Promise((r) => setTimeout(r, 500));
      }
      if (!ready) {
        setError(t('voice.serverTimeout'));
        setState('error');
        void cleanup();
        return;
      }

      // Create audio bridge
      const bridge = new VoiceAudioBridge({
        onConnected: () => setState('listening'),
        onStateChange: (pipelineState: VoicePipelineState) => {
          if (pipelineState === 'listening') setState('listening');
          else if (pipelineState === 'thinking') setState('thinking');
          else if (pipelineState === 'speaking') setState('speaking');
        },
        onTurn: (turn) => setTranscript((prev) => [...prev, turn]),
        onAudioActivity: () => {
          // Keep in speaking state while audio plays
        },
        onVideoFrame: (blob) => {
          const url = URL.createObjectURL(blob);
          setVideoFrame((prev) => {
            if (prev) URL.revokeObjectURL(prev);
            return url;
          });
        },
        // The bridge's own message is a diagnostic in English, so the
        // user sees the translated connection error.
        onError: () => {
          setError(t('voice.error'));
          setState('error');
        },
        onClose: () => {},
      });

      bridgeRef.current = bridge;

      const wsBase = baseUrl.replace(/^http/, 'ws');
      await bridge.connect(
        `${wsBase}${voice_ws_url}`,
        remoteAudioRef.current!,
        preAudioCtx,
        preMicStream,
      );

      // Bridge now owns these — disconnect() will release them.
      preMicStreamRef.current = null;
      preAudioCtxRef.current = null;

      // Start duration countdown
      let elapsed = 0;
      durationTimerRef.current = setInterval(() => {
        elapsed++;
        const remaining = session_duration_seconds - elapsed;
        setRemainingSeconds(remaining);
        if (remaining <= 120 && remaining > 0) {
          setShowDurationWarning(true);
        }
        if (remaining <= 0) {
          void endSession();
        }
      }, 1000);
    } catch (err) {
      setError(translateCaughtError(err, t('voice.error')));
      setState('error');
      void cleanup();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [echoId, cleanup, t]);

  const toggleMute = useCallback(() => {
    const newMuted = !isMuted;
    setIsMuted(newMuted);
    bridgeRef.current?.setMuted(newMuted);
  }, [isMuted]);

  const sendEndOfUtterance = useCallback(() => {
    bridgeRef.current?.sendEndOfUtterance();
  }, []);

  const formatTime = (seconds: number): string => {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  // An Echo whose name shows nothing goes by what it is. Who speaks is named
  // before each turn, and there an Echo whose name looks like the reader's
  // word for themselves does too, so that the two differ.
  const you = t('voice.you');
  const spoken = (name: string) =>
    asSeen(name).normalize('NFC').toLocaleLowerCase(i18n.language);
  const shownName = asSeen(echoName) === '' ? t('conversation.echo') : echoName;
  const echoLabel =
    spoken(shownName) === spoken(you) ? t('conversation.echo') : shownName;

  const stateLabel = {
    idle: t('voice.tapToStart'),
    connecting: t('voice.connecting'),
    listening: t('voice.listening'),
    thinking: t('voice.thinking'),
    speaking: t('voice.speaking'),
    error: error || t('voice.error'),
  }[state];

  const stateColor = {
    idle: 'border-border',
    connecting: 'border-border',
    listening: 'border-success shadow-lg shadow-success/30',
    thinking: 'border-warning shadow-md shadow-warning/20 animate-pulse',
    speaking: 'border-accent shadow-lg shadow-accent/40 scale-105',
    error: 'border-danger',
  }[state];

  return (
    <div className="fixed inset-0 z-50 flex touch-manipulation flex-col items-center justify-center bg-canvas/95 backdrop-blur-sm">
      {/* Hidden audio element for WebRTC remote audio playback */}
      {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
      <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />
      {/* Close button — always visible so user can dismiss at any state */}
      {(state === 'idle' || state === 'error' || state === 'connecting') && (
        <button
          disabled={inFlight.isHeld(markers.endVoiceSession(echoId))}
          onClick={() => void endSession()}
          className="absolute inset-e-4 inset-bs-4 rounded-full p-2 text-text-secondary hover:bg-surface-raised hover:text-text-primary"
          aria-label={t('voice.close')}
        >
          <X size={24} />
        </button>
      )}

      {/* Duration warning */}
      {showDurationWarning &&
        remainingSeconds !== null &&
        remainingSeconds > 0 && (
          <div className="absolute inset-s-4 inset-bs-4 flex items-center gap-2 rounded-lg bg-warning/15 px-3 py-2 text-sm text-warning">
            <Clock size={16} />
            {t('voice.durationWarning', {
              time: formatTime(remainingSeconds),
            })}
          </div>
        )}

      {/* Timer (always visible during call) */}
      {remainingSeconds !== null &&
        state !== 'idle' &&
        state !== 'error' &&
        !showDurationWarning && (
          <div className="absolute inset-s-4 inset-bs-4 flex items-center gap-2 text-sm">
            <Clock size={14} />
            {formatTime(remainingSeconds)}
          </div>
        )}

      {/* Echo name */}
      <h2 className="mbe-6 text-xl font-semibold text-text-primary">
        {shownName}
      </h2>

      {/* Portrait / LivePortrait video */}
      <div
        className={`relative mbe-6 size-48 overflow-hidden rounded-full border-4 transition-all duration-300 ${stateColor}`}
      >
        {videoFrame ? (
          <img
            src={videoFrame}
            alt={shownName}
            className="size-full object-cover"
          />
        ) : avatarUrl ? (
          <img
            src={avatarUrl}
            alt={shownName}
            className="size-full object-cover"
            loading="eager"
          />
        ) : (
          <div className="flex size-full items-center justify-center bg-surface-raised text-4xl font-bold text-text-secondary">
            {firstGrapheme(echoName) ?? '?'}
          </div>
        )}

        {/* Loading overlay */}
        {state === 'connecting' && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/50">
            <Loader2 className="size-12 animate-spin text-white" />
          </div>
        )}

        {/* Thinking indicator */}
        {state === 'thinking' && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/30">
            <div className="flex gap-1">
              <span className="me-bounce-delay-0 size-2 animate-bounce rounded-full bg-white" />
              <span className="me-bounce-delay-150 size-2 animate-bounce rounded-full bg-white" />
              <span className="me-bounce-delay-300 size-2 animate-bounce rounded-full bg-white" />
            </div>
          </div>
        )}
      </div>

      {/* State label */}
      <p
        className={`mbe-4 text-sm ${state === 'error' ? 'text-danger' : 'text-text-secondary'}`}
      >
        {stateLabel}
      </p>

      {/* Transcript / subtitles */}
      {transcript.length > 0 &&
        (state === 'listening' ||
          state === 'thinking' ||
          state === 'speaking') && (
          <div
            ref={transcriptRef}
            className="mbe-4 max-h-48 max-w-md overflow-y-auto rounded-lg bg-surface-raised px-4 py-2 text-sm text-text-secondary"
          >
            {transcript.map((turn, i) => (
              <p
                key={i}
                className={turn.speaker === 'echo' ? 'text-accent' : undefined}
              >
                <span className="block font-semibold">
                  {turn.speaker === 'echo' ? echoLabel : you}
                </span>{' '}
                <span className="whitespace-pre-line">{turn.text}</span>
              </p>
            ))}
          </div>
        )}

      {/* Controls */}
      <div className="flex items-center gap-4">
        {state === 'idle' || state === 'error' ? (
          <Button
            onClick={() => void startSession()}
            className="flex items-center gap-2 rounded-full bg-accent-on-tint px-6 py-3 text-canvas"
          >
            <Mic size={20} />
            {t('voice.startCall')}
          </Button>
        ) : state === 'connecting' ? (
          <Button
            disabled
            className="flex items-center gap-2 rounded-full px-6 py-3 opacity-50"
          >
            <Loader2 size={20} className="animate-spin" />
            {t('voice.connectingShort')}
          </Button>
        ) : (
          <>
            <button
              onClick={toggleMute}
              className={`rounded-full p-4 ${
                isMuted
                  ? 'bg-danger/15 text-danger'
                  : 'bg-surface-raised text-text-primary'
              }`}
              aria-label={isMuted ? t('voice.unmute') : t('voice.mute')}
            >
              {isMuted ? <MicOff size={24} /> : <Mic size={24} />}
            </button>
            {/* Send button — manually trigger end-of-utterance */}
            {state === 'listening' && (
              <button
                onClick={sendEndOfUtterance}
                className="rounded-full bg-accent-subtle p-4 text-accent-on-tint hover:ring-1 hover:ring-accent"
                aria-label={t('voice.send')}
              >
                <Send size={24} />
              </button>
            )}
            <button
              disabled={inFlight.isHeld(markers.endVoiceSession(echoId))}
              onClick={() => void endSession()}
              className="rounded-full bg-danger-on-tint p-4 text-canvas"
              aria-label={t('voice.endCall')}
            >
              <PhoneOff size={24} />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
