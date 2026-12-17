import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import catalogue from '../data/catalogue.json';
import legs from '../data/legs.json';
import { groupResult } from '../lib/group';
import { emptyRanking, type AppState, type Item, type Leg, type Person, type Response } from '../types';
import * as plan from './usePlan';
import { planQueue } from './planQueue';
import { useGroupResult } from './usePlan';

const items = catalogue.items as Item[];
const L = legs as Leg[];
const resp = (name: Person, must: string[]): Response => {
  const r = emptyRanking(); r.must = must.map(m => [m]);
  return { name, days: 9, flex: false, pace: 1, ranking: r, rated: must, submitted: true, updatedAt: '' };
};
const state = (must: string[]): AppState => ({
  responses: {
    Brittany: resp('Brittany', must), Alex: resp('Alex', ['yala']), Antek: resp('Antek', ['rafting']),
    Lazza: resp('Lazza', ['train']), Saulie: resp('Saulie', ['surf']),
  }, suggestions: [], votes: [],
});

class FakeWorker {
  static all: FakeWorker[] = [];
  onmessage: ((e: { data: unknown }) => void) | null = null;
  sent: { id: number; cancel?: boolean }[] = [];
  onerror: ((e: unknown) => void) | null = null;
  constructor() { FakeWorker.all.push(this); }
  postMessage(m: { id: number; cancel?: boolean }) { this.sent.push(m); }
  terminate() {}
  reply(id: number, result: unknown) { this.onmessage?.({ data: { id, result } }); }
  fail(id: number) { this.onmessage?.({ data: { id, error: 'boom' } }); }
  die() { this.onerror?.({ message: 'script failed' }); }
}

const reqs = (w: FakeWorker) => w.sent.filter(m => !m.cancel).map(m => m.id);
const original = (globalThis as { Worker?: unknown }).Worker;
afterEach(() => { plan.resetPlanWorker(); vi.useRealTimers(); (globalThis as { Worker?: unknown }).Worker = original; FakeWorker.all = []; });

describe('useGroupResult', () => {
  it('without Worker returns the same result as groupResult', () => {
    const s = state(['sigiriya']);
    const { result } = renderHook(() => useGroupResult(s, items, L, null));
    expect(result.current.loading).toBe(false);
    expect(result.current.data).toEqual(groupResult(s, items, L));
  });

  it('ignores a stale reply and keeps last data while recomputing', () => {
    (globalThis as { Worker?: unknown }).Worker = FakeWorker;
    const a = state(['sigiriya']), b = state(['galle']);
    const { result, rerender } = renderHook(({ s }) => useGroupResult(s, items, L, null), { initialProps: { s: a } });
    const w = FakeWorker.all[0];
    expect(result.current).toEqual({ data: null, loading: true });
    const ra = groupResult(a, items, L), rb = groupResult(b, items, L);
    act(() => w.reply(1, ra));
    expect(result.current.data).toBe(ra);
    rerender({ s: b });
    expect(result.current.loading).toBe(true);
    expect(result.current.data).toBe(ra);
    // Changed deliberately (2026-12-16): the worker also gets cancel messages now, so read the requests only.
    expect(reqs(w)).toEqual([1, 2]);
    rerender({ s: a });
    expect(reqs(w)).toEqual([1, 2, 3]);
    act(() => w.reply(3, ra));
    act(() => w.reply(2, rb));
    expect(result.current.data).toBe(ra);
    expect(result.current.loading).toBe(false);
  });
  // One worker for the whole app (2026-12-16): each screen used to start its own, and each re-downloaded the script,
  // so on a slow link the guest knockouts waited behind the trip photos for a worker that never loaded.
  it('screens share one worker, and unmounting one leaves it running for the other', () => {
    (globalThis as { Worker?: unknown }).Worker = FakeWorker;
    const a = state(['sigiriya']), b = state(['galle']);
    const one = renderHook(() => useGroupResult(a, items, L, null));
    const two = renderHook(() => useGroupResult(b, items, L, null));
    expect(FakeWorker.all).toHaveLength(1);
    const w = FakeWorker.all[0];
    one.unmount();
    const rb = groupResult(b, items, L);
    act(() => w.reply(w.sent[1].id, rb));
    expect(two.result.current).toEqual({ data: rb, loading: false });
  });

  it('computes on the main thread when the worker has not answered in time, and ignores its late reply', () => {
    vi.useFakeTimers();
    (globalThis as { Worker?: unknown }).Worker = FakeWorker;
    const a = state(['sigiriya']);
    const { result } = renderHook(() => useGroupResult(a, items, L, null));
    expect(result.current).toEqual({ data: null, loading: true });
    act(() => { vi.advanceTimersByTime(1499); });
    expect(result.current.loading).toBe(true);
    act(() => { vi.advanceTimersByTime(1); });
    expect(result.current.loading).toBe(false);
    expect(result.current.data).toEqual(groupResult(a, items, L));
    const shown = result.current.data;
    const w = FakeWorker.all[0];
    act(() => w.reply(w.sent[0].id, groupResult(state(['galle']), items, L)));
    expect(result.current.data).toBe(shown);
  });
  it('screens asking the same question share one request', () => {
    (globalThis as { Worker?: unknown }).Worker = FakeWorker;
    const a = state(['sigiriya']);
    const one = renderHook(() => useGroupResult(a, items, L, null));
    const two = renderHook(() => useGroupResult(a, items, L, null));
    const w = FakeWorker.all[0];
    expect(reqs(w)).toEqual([1]);
    const ra = groupResult(a, items, L);
    act(() => w.reply(1, ra));
    expect(one.result.current.data).toBe(ra);
    expect(two.result.current.data).toBe(ra);
  });

  it('a screen that leaves before the answer cancels its request', () => {
    (globalThis as { Worker?: unknown }).Worker = FakeWorker;
    const { unmount } = renderHook(() => useGroupResult(state(['sigiriya']), items, L, null));
    unmount();
    expect(FakeWorker.all[0].sent).toEqual([expect.objectContaining({ id: 1 }), { id: 1, cancel: true }]);
  });

  it('a worker that dies answers waiting screens from the main thread at once, and later ones never wait', () => {
    vi.useFakeTimers();
    (globalThis as { Worker?: unknown }).Worker = FakeWorker;
    const a = state(['sigiriya']), b = state(['galle']);
    const first = renderHook(() => useGroupResult(a, items, L, null));
    act(() => FakeWorker.all[0].die());
    expect(first.result.current).toEqual({ data: groupResult(a, items, L), loading: false });
    const later = renderHook(() => useGroupResult(b, items, L, null));
    expect(later.result.current).toEqual({ data: groupResult(b, items, L), loading: false });
    expect(reqs(FakeWorker.all[0])).toEqual([1]);
  });

  it('a request the worker could not compute stops loading at once, without rerunning it on the main thread', () => {
    (globalThis as { Worker?: unknown }).Worker = FakeWorker;
    const { result } = renderHook(() => useGroupResult(state(['sigiriya']), items, L, null));
    act(() => FakeWorker.all[0].fail(1));
    expect(result.current).toEqual({ data: null, loading: false });
  });

  it('a request the main thread answered after the wait is cancelled in the worker too', () => {
    vi.useFakeTimers();
    (globalThis as { Worker?: unknown }).Worker = FakeWorker;
    renderHook(() => useGroupResult(state(['sigiriya']), items, L, null));
    act(() => { vi.advanceTimersByTime(1500); });
    expect(FakeWorker.all[0].sent).toContainEqual({ id: 1, cancel: true });
  });

  it('a failed new request does not show the old result as current', () => {
    vi.useFakeTimers();
    (globalThis as { Worker?: unknown }).Worker = FakeWorker;
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const a = state(['sigiriya']);
    const broken = { ...state(['galle']), responses: null } as unknown as AppState;
    const { result, rerender } = renderHook(({ s }) => useGroupResult(s, items, L, null), { initialProps: { s: a } });
    act(() => FakeWorker.all[0].reply(1, groupResult(a, items, L)));
    rerender({ s: broken });
    act(() => { vi.advanceTimersByTime(1500); });
    expect(result.current).toEqual({ data: null, loading: false });
    spy.mockRestore();
  });

  it('stops loading when the computation throws on the main thread too', () => {
    vi.useFakeTimers();
    (globalThis as { Worker?: unknown }).Worker = FakeWorker;
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken = { ...state(['sigiriya']), responses: null } as unknown as AppState;
    const { result } = renderHook(() => useGroupResult(broken, items, L, null));
    act(() => { vi.advanceTimersByTime(1500); });
    expect(result.current.loading).toBe(false);
    spy.mockRestore();
  });
});

describe('planQueue (inside the worker)', () => {
  it('skips a request cancelled before its turn, answers the rest in order, and reports a throw', async () => {
    const out: unknown[] = [];
    const q = planQueue(m => out.push(m), (req) => { if (req.id === 3) throw new Error('bad'); return `r${req.id}`; });
    q({ id: 1, kind: 'group' } as never);
    q({ id: 2, kind: 'group' } as never);
    q({ id: 2, cancel: true } as never);
    q({ id: 3, kind: 'group' } as never);
    await new Promise(r => setTimeout(r, 0));
    expect(out).toEqual([{ id: 1, result: 'r1' }, { id: 3, error: 'bad' }]);
  });
});
