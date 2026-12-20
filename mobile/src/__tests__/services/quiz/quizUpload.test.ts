/**
 * Upload phase of a Guess Where build.
 *
 * A repeat creation is upload-bound, so the photos go up concurrently (bounded)
 * rather than one round trip after another, while keeping the resumability
 * contract: every photo that finished is persisted as uploaded, and a resume
 * never re-sends one.
 */

import { fetch as expoFetch } from 'expo/fetch';

import { api } from '@services/api';
import { saveDraftState, clearDraftState } from '@services/quiz/quizDraftStore';
import { prepareQuizUploadImageForPick } from '@services/quiz/quizImagePrep';
import { uploadAndFinalize, QUIZ_UPLOAD_CONCURRENCY } from '@services/quiz/quizUpload';

import type { QuizDraftState } from '@services/quiz/quizCreationTypes';

jest.mock('@services/api', () => ({
  api: { post: jest.fn() },
}));

jest.mock('@services/quiz/quizDraftStore', () => ({
  saveDraftState: jest.fn().mockResolvedValue(undefined),
  clearDraftState: jest.fn().mockResolvedValue(undefined),
  markAssetsUsed: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('@services/quiz/quizImagePrep', () => ({
  prepareQuizUploadImageForPick: jest.fn(),
}));

jest.mock('@services/quiz/quizAssets', () => ({
  recordQuizAssets: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('expo/fetch', () => ({
  fetch: jest.fn(),
}));

jest.mock('expo-file-system', () => ({
  File: jest.fn().mockImplementation((uri: string) => ({ uri })),
}));

const mockPost = api.post as jest.Mock;
const mockFetch = expoFetch as unknown as jest.Mock;
const mockPrepare = prepareQuizUploadImageForPick as jest.Mock;
const mockSave = saveDraftState as jest.Mock;

function draft(n: number, uploadedFirst = 0): QuizDraftState {
  return {
    quizId: 'quiz-1',
    picks: Array.from({ length: n }, (_, i) => ({
      assetId: `asset-${i}`,
      uri: `file:///photo-${i}.jpg`,
      countryCode: 'FR',
      uploaded: i < uploadedFirst,
      storagePath: i < uploadedFirst ? `quiz/quiz-1/done-${i}.jpg` : undefined,
    })),
  } as unknown as QuizDraftState;
}

function mintUrls() {
  mockPost.mockImplementation(async (url: string, body?: { count: number }) => {
    if (url.endsWith('/upload-urls')) {
      return {
        data: {
          uploads: Array.from({ length: body!.count }, (_, i) => ({
            storage_path: `quiz/quiz-1/new-${i}.jpg`,
            upload_url: `https://storage.test/new-${i}`,
            cache_control: '60',
          })),
        },
      };
    }
    return { data: {} };
  });
}

/** Resolve the next macrotask so parked promises can advance. */
const tick = () => new Promise((resolve) => setImmediate(resolve));

beforeEach(() => {
  jest.clearAllMocks();
  mockPrepare.mockImplementation(async (pick: { uri: string }) => pick.uri);
  mintUrls();
});

describe('uploadAndFinalize', () => {
  it('uploads several photos at once, never more than the concurrency cap', async () => {
    let inFlight = 0;
    let peak = 0;
    const release: Array<() => void> = [];
    mockFetch.mockImplementation(
      () =>
        new Promise((resolve) => {
          inFlight += 1;
          peak = Math.max(peak, inFlight);
          release.push(() => {
            inFlight -= 1;
            resolve({ ok: true, status: 200 });
          });
        })
    );

    const run = uploadAndFinalize(draft(10), undefined, undefined);
    // Drain: release whatever is parked until the run settles.
    let settled = false;
    run.then(() => (settled = true));
    while (!settled) {
      await tick();
      release.splice(0).forEach((done) => done());
    }

    expect(await run).toEqual({ status: 'created', quizId: 'quiz-1', photoCount: 10 });
    expect(QUIZ_UPLOAD_CONCURRENCY).toBeGreaterThan(1);
    expect(peak).toBe(QUIZ_UPLOAD_CONCURRENCY);
    expect(mockFetch).toHaveBeenCalledTimes(10);
  });

  it('finalizes with every photo in its original slot and storage path', async () => {
    // Later photos finish first: slot order must not follow completion order.
    mockFetch.mockImplementation(async (url: string) => {
      const index = Number(url.split('new-')[1]);
      await new Promise((resolve) => setTimeout(resolve, (10 - index) * 2));
      return { ok: true, status: 200 };
    });

    await uploadAndFinalize(draft(6), undefined, undefined);

    const finalize = mockPost.mock.calls.find(([url]) => url.endsWith('/finalize'));
    expect(finalize![1].photos.map((p: { storage_path: string }) => p.storage_path)).toEqual(
      Array.from({ length: 6 }, (_, i) => `quiz/quiz-1/new-${i}.jpg`)
    );
  });

  it('keeps finished photos marked uploaded when one fails, and persists them', async () => {
    mockFetch.mockImplementation(async (url: string) =>
      url.endsWith('new-3') ? { ok: false, status: 500 } : { ok: true, status: 200 }
    );
    const state = draft(6);

    const outcome = await uploadAndFinalize(state, undefined, undefined);

    expect(outcome).toMatchObject({ status: 'interrupted', totalCount: 6 });
    expect(state.picks[3].uploaded).toBe(false);
    const uploaded = state.picks.filter((p) => p.uploaded).length;
    expect((outcome as { uploadedCount: number }).uploadedCount).toBe(uploaded);
    // The last persisted snapshot agrees with memory: nothing finished is lost.
    const lastSaved = JSON.parse(JSON.stringify(mockSave.mock.calls.at(-1)![0]));
    expect(lastSaved.picks.filter((p: { uploaded: boolean }) => p.uploaded).length).toBe(uploaded);
    expect(mockPost.mock.calls.some(([url]) => url.endsWith('/finalize'))).toBe(false);
    expect(clearDraftState).not.toHaveBeenCalled();
  });

  it('never re-sends a photo a resumed draft already uploaded', async () => {
    mockFetch.mockResolvedValue({ ok: true, status: 200 });

    await uploadAndFinalize(draft(8, 5), undefined, undefined);

    expect(mockPost).toHaveBeenCalledWith('/quiz/quiz-1/upload-urls', { count: 3 });
    expect(mockFetch).toHaveBeenCalledTimes(3);
  });

  it('starts no new uploads once cancelled', async () => {
    const controller = new AbortController();
    mockFetch.mockImplementation(async () => {
      controller.abort();
      return { ok: true, status: 200 };
    });

    const outcome = await uploadAndFinalize(draft(10), undefined, controller.signal);

    expect(outcome).toEqual({ status: 'cancelled' });
    expect(mockFetch.mock.calls.length).toBeLessThanOrEqual(QUIZ_UPLOAD_CONCURRENCY);
  });
});
