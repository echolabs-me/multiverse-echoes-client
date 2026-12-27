import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { VoiceAudioBridge, type VoiceTurn } from '../src/lib/voiceAudio.ts';

/**
 * R873.1: the sidecar's text message (`transcript_message` in
 * `scripts/voice_session.py`) names its speaker, and the bridge hands the page
 * each turn with it.
 */

const sockets: FakeSocket[] = [];

class FakeSocket {
  onmessage: ((event: { data: string }) => void) | null = null;
  constructor() {
    sockets.push(this);
  }
}

beforeEach(() => {
  sockets.length = 0;
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', FakeSocket);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** What the page is handed of `messages`, sent before the socket opens. */
function turnsOf(messages: unknown[]): VoiceTurn[] {
  const turns: VoiceTurn[] = [];
  const bridge = new VoiceAudioBridge({
    onConnected: () => undefined,
    onStateChange: () => undefined,
    onTurn: (turn) => turns.push(turn),
    onAudioActivity: () => undefined,
    onVideoFrame: () => undefined,
    onError: () => undefined,
    onClose: () => undefined,
  });
  void bridge.connect(
    'ws://127.0.0.1:9/voice/ws',
    {} as HTMLAudioElement,
    {} as AudioContext,
    {} as MediaStream,
  );
  expect(sockets).toHaveLength(1);
  for (const message of messages) {
    sockets[0].onmessage?.({ data: JSON.stringify(message) });
  }
  return turns;
}

describe("the bridge's turns (R873.1)", () => {
  it('hands on who spoke beside the words', () => {
    expect(
      turnsOf([
        { type: 'text', speaker: 'user', data: 'one\ntwo' },
        { type: 'text', speaker: 'echo', data: 'three' },
      ]),
    ).toEqual([
      { speaker: 'user', text: 'one\ntwo' },
      { speaker: 'echo', text: 'three' },
    ]);
  });

  it('gives no words to a speaker it was not told', () => {
    expect(
      turnsOf([
        { type: 'text', data: 'nobody' },
        { type: 'text', speaker: 'narrator', data: 'someone else' },
        { type: 'text', speaker: 'echo' },
      ]),
    ).toEqual([]);
  });

  it.each([[{ words: 'three' }], [['three']], [3], [true], [null], ['']])(
    'hands on no turn whose words are %j',
    (data) => {
      expect(turnsOf([{ type: 'text', speaker: 'echo', data }])).toEqual([]);
    },
  );
});
