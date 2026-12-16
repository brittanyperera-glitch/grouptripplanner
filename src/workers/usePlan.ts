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
let shared: Worker | null = null;
let nextId = 0;
const waiting = new Map<number, (result: unknown) => void>();
function planWorker(): Worker {
  if (!shared) {
    shared = new Worker(new URL('./plan.worker.ts', import.meta.url), { type: 'module' });
    shared.onmessage = (e: MessageEvent<{ id: number; result: unknown }>) => {
      const answer = waiting.get(e.data.id);
      waiting.delete(e.data.id);
      answer?.(e.data.result);
    };
  }
  return shared;
}
/** Tests only: drop the shared worker so the next test starts a fresh one with ids from 1. */
export function resetPlanWorker() { shared?.terminate(); shared = null; nextId = 0; waiting.clear(); }

// payload null means "nothing to compute". Without a Worker (jsdom) it computes synchronously.
function useCompute<T, P>(kind: PlanRequest['kind'], payload: P | null, sync: (p: P) => T): Out<T> {
  const key = useMemo(() => JSON.stringify(payload), [payload]);
  const hasWorker = typeof Worker !== 'undefined';
  const syncData = useMemo(() => (hasWorker || payload === null ? null : sync(payload)), [key, hasWorker]); // eslint-disable-line react-hooks/exhaustive-deps
  const [done, setDone] = useState<{ key: string; data: T } | null>(null);

  useEffect(() => {
    if (!hasWorker || payload === null) return;
    const id = ++nextId;
    let settled = false;
    // Whichever answers first wins: the worker, or the main thread once FALLBACK_MS has passed. A later or superseded answer is dropped.
    const finish = (data: T) => { if (settled) return; settled = true; waiting.delete(id); setDone({ key, data }); };
    waiting.set(id, r => finish(r as T));
    planWorker().postMessage({ id, kind, payload });
    const late = setTimeout(() => finish(sync(payload)), FALLBACK_MS);
    return () => { settled = true; clearTimeout(late); waiting.delete(id); };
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
