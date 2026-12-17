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

const PRIVATE = ['note', 'price', 'ref'] as const;
const TICK = ['done', 'doneAt', 'tickedBy', 'at'] as const;
const TEXT = ['label', 'details', 'textAt', 'textBy'] as const;
const pick = <K extends keyof AdminEntry>(e: AdminEntry, keys: readonly K[]): Partial<AdminEntry> =>
  Object.fromEntries(keys.flatMap(k => (e[k] === undefined ? [] : [[k, e[k]]])));
const time = (t: string | undefined): number => {
  const n = t === undefined ? NaN : instant(t);
  return Number.isNaN(n) ? Number.NEGATIVE_INFINITY : n;
};
// A legacy entry has no `at`: a tick ranks at its tick time, anything else below everything.
const tickRank = (e: AdminEntry): number => time(e.at ?? (e.done ? e.doneAt : undefined));

/**
 * The crew's one view of an item. The tick (done, when, by whom) and the text (name, details) are each the latest write of
 * that kind across everyone's rows, so saving one never undoes the other. Private fields are never part of it. `writer` is
 * the row the tick came from. On a tick tie a tick beats no tick, so two legacy entries with no time keep "anyone ticked".
 */
export function boardRecord(state: AppState, id: string): { entry: AdminEntry; writer: Player } | undefined {
  let tick: { e: AdminEntry; p: Player } | undefined;
  let text: AdminEntry | undefined;
  let ident: Partial<AdminEntry> = {};
  let removedBy: Player | undefined;
  for (const p of Object.keys(state.tripAdmin ?? {}) as Player[]) {
    const e = entryOf(state, p, id);
    if (!e) continue;
    if (e.removed) removedBy ??= p;
    ident = { ...pick(e, ['kind', 'createdAt']), ...ident };
    if (e.removed) continue;
    if (!tick || tickRank(e) > tickRank(tick.e) || (tickRank(e) === tickRank(tick.e) && e.done && !tick.e.done)) tick = { e, p };
    if (e.textAt !== undefined && (!text || time(e.textAt) > time(text.textAt))) text = e;
  }
  if (!tick) return removedBy && { entry: { done: false, ...ident, removed: true }, writer: removedBy };
  const entry = { ...pick(tick.e, TICK), ...(text ? pick(text, TEXT) : {}), ...ident, ...(removedBy ? { removed: true } : {}) } as AdminEntry;
  return { entry, writer: tick.p };
}

/** Who ticked the item, as one name, or nobody. A stay tick only counts if it is newer than that area's latest fall (the stored list unless one is given). */
export const doneBy = (state: AppState, id: string, fallen: Fallen[] = state.stays?.admin.fallen ?? []): Player[] => {
  const r = boardRecord(state, id);
  const area = AREAS.find(a => stayItemId(a) === id);
  if (!r?.entry.done || (area !== undefined && !afterFall(r.entry.doneAt, fallen, area))) return [];
  return [r.entry.tickedBy ?? r.writer];
};

const own = (state: AppState, me: Player, id: string): AdminEntry => entryOf(state, me, id) ?? { done: false };

export const SHARED_MAX = { label: 120, details: 300 } as const;
const clip = (v: string, k: keyof typeof SHARED_MAX) => v.trim().slice(0, SHARED_MAX[k]);

/** My tick or untick, written over my own entry only: my text and private fields stay as they were, nobody else's are copied in. */
export const boardTick = (state: AppState, me: Player, id: string, done: boolean, now: string): AdminEntry => {
  const { tickedBy: _by, ...rest } = toggleDone(own(state, me, id), done, now);
  return { ...rest, ...(done ? { tickedBy: me } : {}), at: now };
};

/** My rename and details, trimmed and capped, over my own entry only. An empty name, or the item's own name, goes back to that name. */
export const boardText = (state: AppState, me: Player, id: string, f: { label: string; details: string }, now: string, fallback?: string): AdminEntry => {
  const { label: _l, ...rest } = own(state, me, id);
  const label = clip(f.label, 'label');
  return { ...rest, ...(label && label !== fallback ? { label } : {}), details: clip(f.details, 'details'), textAt: now, textBy: me };
};

/** A removal is a small tombstone in place of my own entry, so it frees space; any one tombstone hides the item for everyone. */
export const boardRemove = (_state: AppState, _me: Player, _id: string, _now: string): AdminEntry => ({ done: false, removed: true });

/** Where a shared details edit starts: the shared details only. A private note is never put in the shared box. */
export const detailsDraft = (state: AppState, _me: Player, id: string): string => boardRecord(state, id)?.entry.details ?? '';

/** What I saved privately on this item before the board was shared (note, price, reference), for my eyes only. */
export const ownPrivate = (state: AppState, me: Player, id: string): string[] => {
  const e = entryOf(state, me, id);
  return e ? PRIVATE.flatMap(k => (e[k]?.trim() ? [e[k]!.trim()] : [])) : [];
};

const randomId = () => (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
  ? crypto.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`);
/** A new item on the General list, or null for a blank name. */
export function newTodo(label: string, now: string, me: Player): { id: string; entry: AdminEntry } | null {
  const l = clip(label, 'label');
  return l ? { id: `todo:${randomId()}`, entry: { done: false, kind: 'todo', label: l, createdAt: now, textAt: now, textBy: me } } : null;
}

/** The General list as the crew sees it: every to do anyone wrote, not removed, oldest first. */
export function generalItems(state: AppState): { id: string; entry: AdminEntry; writer: Player }[] {
  const ids = new Set(Object.values(state.tripAdmin ?? {}).flatMap(r => Object.keys(r?.items ?? {}).filter(k => k.startsWith('todo:'))));
  return [...ids]
    .flatMap(id => { const r = boardRecord(state, id); return r && r.entry.kind === 'todo' && !r.entry.removed ? [{ id, ...r }] : []; })
    .sort((a, b) => (a.entry.createdAt ?? '').localeCompare(b.entry.createdAt ?? '') || a.id.localeCompare(b.id));
}

/** Whether any General to do is still open: the To do tab stays for it, though it never holds back Mission complete. */
export const generalOpen = (state: AppState): boolean => generalItems(state).some(g => !g.entry.done);

/** supabase/schema.sql caps a row at octet_length(items::text) <= 20000. */
export const ROW_MAX_BYTES = 20000;
// Writes that grow a row stop this far short of the limit, so an untick or a removal always has room.
const ROW_RESERVE = 500;
// Postgres prints jsonb with a space after every ':' and ',', so this counts those on top of the compact JSON.
const jsonbBytes = (v: unknown): number => {
  if (Array.isArray(v)) return 2 + v.reduce((n: number, x, i) => n + jsonbBytes(x) + (i ? 2 : 0), 0);
  if (v && typeof v === 'object') {
    const kv = Object.entries(v).filter(([, x]) => x !== undefined);
    return 2 + kv.reduce((n, [k, x], i) => n + new TextEncoder().encode(JSON.stringify(k)).length + 2 + jsonbBytes(x) + (i ? 2 : 0), 0);
  }
  return new TextEncoder().encode(JSON.stringify(v) ?? 'null').length;
};
const KEPT = ['label', 'details', 'textAt', 'textBy', 'kind', 'createdAt', ...PRIVATE] as const;
// An untick or a tombstone: nothing set but done, its times and removed, so it only ever clears something.
const clears = (prev: AdminEntry | undefined, e: AdminEntry): boolean =>
  !e.done && (e.removed === true || KEPT.every(k => e[k] === prev?.[k]));
/** Whether my row can take this patch: anything within the reserve line; up to the hard limit, a patch that shrinks the row or only unticks and removes. */
export function rowFits(state: AppState, me: Player, patch: AdminItems): boolean {
  const before = state.tripAdmin?.[me]?.items ?? {};
  const after = jsonbBytes(mergeAdminItems(before, patch));
  if (after <= ROW_MAX_BYTES - ROW_RESERVE) return true;
  return after <= ROW_MAX_BYTES && (after <= jsonbBytes(before) || Object.entries(patch).every(([id, e]) => clears(before[id], e)));
}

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
