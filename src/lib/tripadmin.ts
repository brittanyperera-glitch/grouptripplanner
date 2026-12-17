import catalogue from '../data/catalogue.json';
import { AREAS } from '../types';
import { mergeAdminItems } from '../types';
import type { AdminEntry, AdminItems, AppState, Area, BookingClaim, Fallen, Item, Plan, Player } from '../types';
import { outcome, stayCtx } from './stayflow';
import { instant } from './stays';

export interface AdminDef { id: string; label: string; hint: string }
export interface AdminDue { id: string; label: string }

const BOOKABLE = (catalogue as unknown as { items: Item[] }).items.filter(i => i.book);
/** Catalogue places that carry a booking note. Group item ids are `book:<item id>`. */
export const BOOK_IDS: string[] = BOOKABLE.map(i => `book:${i.id}`);
export const stayItemId = (area: Area) => `stay:${area}`;
/** Every item id that can ever appear, in a stable order: bookable places, one stay per area. */
export const ADMIN_IDS: string[] = [...BOOK_IDS, ...AREAS.map(stayItemId)];

/** The group bookings that apply to this trip: places only if the plan holds them; a stay only once decided. */
export function adminChecklist(state: AppState, me: Player, plan: Plan | null): AdminDef[] {
  const out: AdminDef[] = [];
  if (!plan) return out;
  for (const i of BOOKABLE) {
    if (plan.chosen.includes(i.id)) {
      out.push({ id: `book:${i.id}`, label: i.name, hint: i.book ?? '' });
    }
  }
  const ctx = stayCtx(state, me, plan);
  for (const area of ctx.areas) {
    const o = outcome(ctx, area);
    if (o.kind !== 'decided') continue;
    const s = ctx.suggestions.find(x => x.id === o.id);
    out.push({ id: stayItemId(area), label: `Stay in ${area}`, hint: s ? `Book ${s.title}.` : 'Book the chosen stay.' });
  }
  return out;
}

const entryOf = (state: AppState, who: Player, id: string): AdminEntry | undefined => state.tripAdmin?.[who]?.items[id];

/** A time counts only if it is later than the latest fall in that area; with no fall, anything counts. A stamp that cannot be read does not. */
const afterFall = (at: string | undefined, fallen: Fallen[], area: Area): boolean => {
  const falls = fallen.filter(f => f.area === area).map(f => instant(f.at));
  return falls.length === 0 || (at !== undefined && instant(at) > Math.max(...falls));
};
/** A booking owner set before the stay fell through no longer applies to its replacement. */
export const claimIsFresh = (claim: BookingClaim | undefined, fallen: Fallen[], area: Area): boolean =>
  claim !== undefined && afterFall(claim.updatedAt, fallen, area);

const PRIVATE = ['price', 'ref', 'note'] as const;
const shared = (e: AdminEntry): AdminEntry => {
  const out = { ...e };
  for (const k of PRIVATE) delete out[k];
  return out;
};
// A legacy entry has no `at`: a tick ranks at its tick time, anything else below everything. A stamp that cannot be read ranks lowest too.
const rank = (e: AdminEntry): number => {
  const t = e.at ?? (e.done ? e.doneAt : undefined);
  const n = t === undefined ? NaN : instant(t);
  return Number.isNaN(n) ? Number.NEGATIVE_INFINITY : n;
};

/**
 * The crew's one view of an item: the entry with the latest write time across everyone's rows, private fields removed,
 * and who wrote it. On a tie a tick beats no tick, so two legacy entries with no time keep the old "anyone ticked" rule.
 */
export function boardRecord(state: AppState, id: string): { entry: AdminEntry; writer: Player } | undefined {
  let best: { entry: AdminEntry; writer: Player } | undefined;
  for (const p of Object.keys(state.tripAdmin ?? {}) as Player[]) {
    const e = entryOf(state, p, id);
    if (!e) continue;
    const better = !best || rank(e) > rank(best.entry) || (rank(e) === rank(best.entry) && e.done && !best.entry.done);
    if (better) best = { entry: e, writer: p };
  }
  return best && { entry: shared(best.entry), writer: best.writer };
}

/** Who ticked the item, as one name, or nobody. A stay tick only counts if it is newer than that area's latest fall (the stored list unless one is given). */
export const doneBy = (state: AppState, id: string, fallen: Fallen[] = state.stays?.admin.fallen ?? []): Player[] => {
  const r = boardRecord(state, id);
  const area = AREAS.find(a => stayItemId(a) === id);
  if (!r?.entry.done || (area !== undefined && !afterFall(r.entry.doneAt, fallen, area))) return [];
  return [r.entry.tickedBy ?? r.writer];
};

/** The entry `me` writes: the shared record as it stands (who ticked made explicit), my own private fields, then the change, stamped now. */
function boardWrite(state: AppState, me: Player, id: string, now: string, change: (e: AdminEntry) => AdminEntry): AdminEntry {
  const r = boardRecord(state, id);
  const base: AdminEntry = r ? { ...r.entry, ...(r.entry.done && !r.entry.tickedBy ? { tickedBy: r.writer } : {}) } : { done: false };
  const own = entryOf(state, me, id) ?? { done: false };
  const mine = Object.fromEntries(PRIVATE.flatMap(k => (own[k] === undefined ? [] : [[k, own[k]]])));
  return { ...change({ ...base, ...mine }), at: now };
}

export const SHARED_MAX = { label: 120, details: 300 } as const;
const clip = (v: string, k: keyof typeof SHARED_MAX) => v.trim().slice(0, SHARED_MAX[k]);

export const boardTick = (state: AppState, me: Player, id: string, done: boolean, now: string): AdminEntry =>
  boardWrite(state, me, id, now, e => {
    const { tickedBy: _by, ...rest } = toggleDone(e, done, now);
    return done ? { ...rest, tickedBy: me } : rest;
  });

/** A rename and the details, trimmed and capped. An empty name, or the item's own name, goes back to that name; details are kept even when empty, so an old private note is not offered again. */
export const boardText = (state: AppState, me: Player, id: string, f: { label: string; details: string }, now: string, fallback?: string): AdminEntry =>
  boardWrite(state, me, id, now, e => {
    const { label: _l, ...rest } = e;
    const label = clip(f.label, 'label');
    return { ...rest, ...(label && label !== fallback ? { label } : {}), details: clip(f.details, 'details') };
  });

export const boardRemove = (state: AppState, me: Player, id: string, now: string): AdminEntry =>
  boardWrite(state, me, id, now, e => ({ ...e, removed: true }));

/** Where my details edit starts: the shared details, or the first time, my own old private note. */
export const detailsDraft = (state: AppState, me: Player, id: string): string =>
  boardRecord(state, id)?.entry.details ?? entryOf(state, me, id)?.note ?? '';

const randomId = () => (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
  ? crypto.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`);
/** A new item on the General list, or null for a blank name. */
export function newTodo(label: string, now: string): { id: string; entry: AdminEntry } | null {
  const l = clip(label, 'label');
  return l ? { id: `todo:${randomId()}`, entry: { done: false, kind: 'todo', label: l, createdAt: now, at: now } } : null;
}

/** The General list as the crew sees it: every to do anyone wrote, not removed, oldest first. */
export function generalItems(state: AppState): { id: string; entry: AdminEntry; writer: Player }[] {
  const ids = new Set(Object.values(state.tripAdmin ?? {}).flatMap(r => Object.keys(r?.items ?? {}).filter(k => k.startsWith('todo:'))));
  return [...ids]
    .flatMap(id => { const r = boardRecord(state, id); return r && r.entry.kind === 'todo' && !r.entry.removed ? [{ id, ...r }] : []; })
    .sort((a, b) => (a.entry.createdAt ?? '').localeCompare(b.entry.createdAt ?? '') || a.id.localeCompare(b.id));
}

/** supabase/schema.sql caps a row at octet_length(items::text) <= 20000. */
export const ROW_MAX_BYTES = 20000;
// Postgres prints jsonb with a space after every ':' and ',', so this counts those on top of the compact JSON.
const jsonbBytes = (v: unknown): number => {
  if (Array.isArray(v)) return 2 + v.reduce((n: number, x, i) => n + jsonbBytes(x) + (i ? 2 : 0), 0);
  if (v && typeof v === 'object') {
    const kv = Object.entries(v).filter(([, x]) => x !== undefined);
    return 2 + kv.reduce((n, [k, x], i) => n + new TextEncoder().encode(JSON.stringify(k)).length + 2 + jsonbBytes(x) + (i ? 2 : 0), 0);
  }
  return new TextEncoder().encode(JSON.stringify(v) ?? 'null').length;
};
/** Whether my row still fits the table once this patch is merged in. */
export const rowFits = (state: AppState, me: Player, patch: AdminItems): boolean =>
  jsonbBytes(mergeAdminItems(state.tripAdmin?.[me]?.items ?? {}, patch)) <= ROW_MAX_BYTES;

/** The bookings nobody has ticked yet. Needs the locked plan: without one there is nothing to book. */
export function adminOutstanding(me: Player, state: AppState, plan: Plan | null = null, fallen?: Fallen[]): AdminDue[] {
  return adminChecklist(state, me, plan)
    .filter(d => doneBy(state, d.id, fallen).length === 0)
    .map(({ id, label }) => ({ id, label }));
}

/**
 * What the viewer may see of someone's entry. Others get only whether it is done and when; price, reference and note
 * are hidden. This is the UI contract only: the table is readable by anyone holding the one shared trip password.
 */
export function visibleEntry(viewer: Player | null, owner: Player, entry: AdminEntry | undefined): AdminEntry | undefined {
  if (!entry) return undefined;
  if (viewer === owner) return entry;
  return entry.doneAt === undefined ? { done: entry.done } : { done: entry.done, doneAt: entry.doneAt };
}

export const FIELD_MAX = { price: 30, note: 200 } as const;
/** The patch for ticking or unticking one item; details already entered are kept. */
export function toggleDone(prev: AdminEntry | undefined, done: boolean, now: string): AdminEntry {
  const { doneAt: _at, ...rest } = prev ?? { done: false };
  return done ? { ...rest, done: true, doneAt: now } : { ...rest, done: false };
}
/** The patch for saving the details of one item: trimmed, capped, and empty fields dropped. A booking reference from before it was removed is dropped too. */
export function withDetails(prev: AdminEntry | undefined, f: { price: string; note: string }): AdminEntry {
  const { price: _p, ref: _r, note: _n, ...rest } = prev ?? { done: false };
  const out: AdminEntry = { ...rest };
  for (const k of ['price', 'note'] as const) {
    const v = f[k].trim().slice(0, FIELD_MAX[k]);
    if (v) out[k] = v;
  }
  return out;
}
