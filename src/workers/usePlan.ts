import { useEffect, useMemo, useState } from 'react';
import genresJson from '../data/genres.json';
import { groupResult, personPlan } from '../lib/group';
import type { Release } from '../lib/release';
import type { AppState, Genre, GroupResult, Item, Leg, Plan, ReleasePlan, Response } from '../types';

const GENRES = genresJson.genres as Genre[];

export type PersonPlan = Plan & { mustFit: number | null };
export type PlanRequest =
  | { id: number; kind: 'person'; payload: { resp: Response; items: Item[]; legs: Leg[] } }
  | { id: number; kind: 'group'; payload: { state: AppState; items: Item[]; legs: Leg[]; genres: Genre[]; release: Release | ReleasePlan | null } };

interface Out<T> { data: T | null; loading: boolean }

/** How long a screen waits for the worker before computing on the main thread instead (one group result takes tens of ms). */
export const FALLBACK_MS = 1500;

// One worker for the whole app. Each screen used to start its own, and each fetched the script again: on a slow link
// that fetch queued behind the trip photos and the screen waited for a worker that never loaded (2026-12-16).
// Screens asking the same question share one job; a job nobody waits for any more is cancelled in the worker.
type Answer = { ok: true; data: unknown } | { ok: false };
interface Job { id: number; listeners: Set<(a: Answer) => void>; timer: ReturnType<typeof setTimeout> | null; fallback(): void }
let shared: Worker | null = null;
let broken = false;
let nextId = 0;
const jobs = new Map<string, Job>();
const byId = new Map<number, string>();

function settle(jobKey: string, a: Answer) {
  const job = jobs.get(jobKey);
  if (!job) return;
  if (job.timer) clearTimeout(job.timer);
  jobs.delete(jobKey);
  byId.delete(job.id);
  for (const l of job.listeners) l(a);
}
/** The main-thread answer: used when the worker is slow, broken or failed this request. */
function compute(jobKey: string, run: () => unknown) {
  let a: Answer;
  try { a = { ok: true, data: run() }; } catch (e) { console.error('plan computation failed', e); a = { ok: false }; }
  settle(jobKey, a);
}
function planWorker(): Worker | null {
  if (broken) return null;
  if (shared) return shared;
  try {
    const w = new Worker(new URL('./plan.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<{ id: number; result?: unknown; error?: string }>) => {
      const jobKey = byId.get(e.data.id);
      if (jobKey === undefined) return;
      // The computation is deterministic, so one the worker threw on would throw here too: report it, don't rerun it.
      settle(jobKey, e.data.error === undefined ? { ok: true, data: e.data.result } : { ok: false });
    };
    // A worker that fails to load or crashes stays dead: everything waiting, and everything after, runs on the main thread.
    w.onerror = () => {
      broken = true; shared = null; w.terminate();
      for (const job of [...jobs.values()]) job.fallback();
    };
    shared = w;
  } catch { broken = true; }
  return shared;
}
/** Tests only: drop the shared worker so the next test starts a fresh one with ids from 1. */
export function resetPlanWorker() {
  shared?.terminate(); shared = null; broken = false; nextId = 0;
  for (const job of jobs.values()) if (job.timer) clearTimeout(job.timer);
  jobs.clear(); byId.clear();
}

/** Ask for a result; the listener gets exactly one answer unless the returned cancel runs first. */
function ask(kind: PlanRequest['kind'], key: string, payload: unknown, run: () => unknown, listener: (a: Answer) => void): () => void {
  const jobKey = `${kind}:${key}`;
  let job = jobs.get(jobKey);
  if (!job) {
    const id = ++nextId;
    const made: Job = { id, listeners: new Set(), timer: null, fallback: () => compute(jobKey, run) };
    // Answered on the main thread after the wait: tell the worker so it skips the request if it has not reached it yet.
    const late = () => { shared?.postMessage({ id, cancel: true }); made.fallback(); };
    job = made;
    jobs.set(jobKey, made);
    byId.set(id, jobKey);
    made.listeners.add(listener);
    const w = planWorker();
    let posted = false;
    if (w) {
      made.timer = setTimeout(late, FALLBACK_MS);
      try { w.postMessage({ id, kind, payload }); posted = true; } catch { /* not cloneable: answered below */ }
    }
    if (!posted) {
      made.fallback();
      return () => {};
    }
  } else {
    job.listeners.add(listener);
  }
  const mine = job;
  return () => {
    mine.listeners.delete(listener);
    if (mine.listeners.size > 0 || jobs.get(jobKey) !== mine) return;
    if (mine.timer) clearTimeout(mine.timer);
    jobs.delete(jobKey);
    byId.delete(mine.id);
    shared?.postMessage({ id: mine.id, cancel: true });
  };
}

// payload null means "nothing to compute". Without a Worker (jsdom) it computes synchronously.
function useCompute<T, P>(kind: PlanRequest['kind'], payload: P | null, sync: (p: P) => T): Out<T> {
  const key = useMemo(() => JSON.stringify(payload), [payload]);
  const hasWorker = typeof Worker !== 'undefined';
  const syncData = useMemo(() => (hasWorker || payload === null ? null : sync(payload)), [key, hasWorker]); // eslint-disable-line react-hooks/exhaustive-deps
  const [done, setDone] = useState<{ key: string; data: T | null } | null>(null);

  useEffect(() => {
    if (!hasWorker || payload === null) return;
    // A failed computation keeps the last good data on screen and stops loading rather than spinning forever.
    // A failed computation stops loading with no data, rather than showing an older result as if it were this one.
    return ask(kind, key, payload, () => sync(payload), a => setDone({ key, data: a.ok ? (a.data as T) : null }));
  }, [key, hasWorker]); // eslint-disable-line react-hooks/exhaustive-deps

  if (payload === null) return { data: null, loading: false };
  if (!hasWorker) return { data: syncData, loading: false };
  return { data: done ? done.data : null, loading: done?.key !== key };
}

export function usePersonPlan(resp: Response | undefined, items: Item[], legs: Leg[]): Out<PersonPlan> {
  const payload = useMemo(() => (resp ? { resp, items, legs } : null), [resp, items, legs]);
  return useCompute<PersonPlan, NonNullable<typeof payload>>('person', payload, p => personPlan(p.resp, p.items, p.legs));
}

export function useGroupResult(state: AppState, items: Item[], legs: Leg[], release: Release | ReleasePlan | null): Out<GroupResult> {
  const payload = useMemo(() => ({ state, items, legs, genres: GENRES, release }), [state, items, legs, release]);
  return useCompute<GroupResult, typeof payload>('group', payload, p => groupResult(p.state, p.items, p.legs, p.genres, p.release));
}
