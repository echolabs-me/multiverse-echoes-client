import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import i18n from '../src/i18n.ts';
import { feedback, oracle } from '../src/lib/api/endpoints.ts';
import { useOracleStore } from '../src/stores/useOracleStore.ts';

/**
 * Rule 14, in a file #297 changes: the Oracle store's own replies (queued,
 * deep in thought, and an empty answer) are locale text, not English written
 * in code. Each key is given other text for these tests, because its English
 * equals what the code once wrote, and a test on that text could not fail.
 */

vi.mock('../src/lib/api/endpoints.ts', () => ({
  oracle: { ask: vi.fn() },
  feedback: { submit: vi.fn() },
}));

const KEYS = {
  'oracle.queued': 'Queued text from the locale.',
  'oracle.deepThought': 'Deep-thought text from the locale.',
  'oracle.emptyAnswer': 'Empty-answer text from the locale.',
};
const FAMILY = '👩‍👩‍👧';
const saved: Record<string, string> = {};

beforeEach(() => {
  for (const [key, value] of Object.entries(KEYS)) {
    saved[key] = i18n.t(key);
    i18n.addResource('en', 'translation', key, value);
  }
  vi.useFakeTimers();
  vi.mocked(oracle.ask).mockReset();
  useOracleStore.setState({
    messages: [],
    error: null,
    pendingFeedback: null,
    feedbackMode: null,
  });
});

afterEach(() => {
  vi.useRealTimers();
  for (const [key, value] of Object.entries(saved)) {
    i18n.addResource('en', 'translation', key, value);
  }
});

const reply = (answer: string) => ({
  answer,
  context_type: null,
  context_id: null,
});

const oracleTexts = () =>
  useOracleStore
    .getState()
    .messages.filter((m) => m.role === 'oracle')
    .map((m) => m.text);

describe("the Oracle store's own replies come from the locale", () => {
  it('shows the queued text, then the deep-thought text, then the empty-answer text', async () => {
    // Seven queued answers, then an empty one.
    for (let i = 0; i < 7; i++) {
      vi.mocked(oracle.ask).mockResolvedValueOnce(reply('__QUEUED__'));
    }
    vi.mocked(oracle.ask).mockResolvedValueOnce(reply(''));

    const asked = useOracleStore.getState().ask('Where is my Echo?');
    await vi.advanceTimersByTimeAsync(0);
    expect(oracleTexts()).toEqual([KEYS['oracle.queued']]);

    // The deep-thought text replaces it from the sixth retry.
    await vi.advanceTimersByTimeAsync(6 * 15_000);
    expect(oracleTexts()).toEqual([KEYS['oracle.deepThought']]);

    await vi.advanceTimersByTimeAsync(15_000);
    await asked;
    expect(oracleTexts()).toEqual([KEYS['oracle.emptyAnswer']]);
  });
});

it('the store has none of what only the removed panel read (R839.8)', () => {
  const state = useOracleStore.getState();
  for (const key of ['isOpen', 'toggle', 'open', 'close'])
    expect(state).not.toHaveProperty(key);
  state.startFeedback('Bug');
  expect(useOracleStore.getState()).not.toHaveProperty('isOpen');
});

describe('feedback sent through the Oracle (R839.2, R839.5)', () => {
  beforeEach(() => {
    saved['admin.feedbackTypeFeatureRequest'] = i18n.t(
      'admin.feedbackTypeFeatureRequest',
    );
    i18n.addResource(
      'en',
      'translation',
      'admin.feedbackTypeFeatureRequest',
      '«feature»',
    );
    // The server sends no text of its own, so the store words the reply.
    vi.mocked(feedback.submit)
      .mockReset()
      .mockResolvedValue({
        message: null,
      } as never);
  });

  it('names the type by its label, and cuts the summary at a character', async () => {
    useOracleStore.getState().startFeedback('FeatureRequest');
    const kept = 'q'.repeat(200 - FAMILY.length) + FAMILY;
    await useOracleStore.getState().ask(kept.slice(1) + FAMILY + 'tail');
    expect(feedback.submit).toHaveBeenCalledWith(
      expect.objectContaining({
        user_message: kept.slice(1) + FAMILY + 'tail',
        structured_summary: kept.slice(1),
      }),
    );
    expect(oracleTexts().at(-1)).toBe(
      i18n.t('oracle.feedbackFallback', { type: '«feature»' }),
    );
  });

  it('keeps the summary within a GitHub title however many marks each letter carries', async () => {
    useOracleStore.getState().startFeedback('FeatureRequest');
    await useOracleStore.getState().ask('e\u0301'.repeat(200));
    expect(feedback.submit).toHaveBeenCalledWith(
      expect.objectContaining({ structured_summary: 'e\u0301'.repeat(100) }),
    );
  });

  it("cuts the Oracle's own summary the same way", async () => {
    useOracleStore.setState({
      pendingFeedback: {
        type: 'Bug',
        summary: 's'.repeat(199) + FAMILY,
        userMessage: 'A message',
      },
    });
    await useOracleStore.getState().ask('yes');
    expect(feedback.submit).toHaveBeenCalledWith(
      expect.objectContaining({ structured_summary: 's'.repeat(199) }),
    );
  });

  it('names the type by its label when the Oracle proposed the feedback', async () => {
    useOracleStore.setState({
      pendingFeedback: {
        type: 'FeatureRequest',
        summary: 'A summary',
        userMessage: 'A message',
      },
    });
    await useOracleStore.getState().ask('yes');
    expect(oracleTexts().at(-1)).toBe(
      i18n.t('oracle.feedbackFallback', { type: '«feature»' }),
    );
  });
});
