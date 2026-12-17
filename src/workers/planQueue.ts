import type { PlanRequest } from './usePlan';

/** What the page sends the worker: a request, or the cancel for one a screen no longer needs. */
export type PlanMessage = PlanRequest | { id: number; cancel: true };

/**
 * The worker's inbox. Requests wait one tick, so a cancel that arrives before their turn (a screen that left, or a
 * request the page already answered itself) is seen first and the work is skipped. A later cancel finds it done. A computation that throws answers with the error, so the
 * page can fall back at once instead of waiting.
 */
export function planQueue(post: (m: unknown) => void, compute: (req: PlanRequest) => unknown) {
  const queue: PlanRequest[] = [];
  const cancelled = new Set<number>();
  let scheduled = false;
  const drain = () => {
    scheduled = false;
    for (const req of queue.splice(0)) {
      if (cancelled.delete(req.id)) continue;
      try { post({ id: req.id, result: compute(req) }); } catch (e) { post({ id: req.id, error: String(e instanceof Error ? e.message : e) }); }
    }
    cancelled.clear();
  };
  return (m: PlanMessage) => {
    if ('cancel' in m) cancelled.add(m.id);
    else queue.push(m);
    if (!scheduled) { scheduled = true; setTimeout(drain, 0); }
  };
}
