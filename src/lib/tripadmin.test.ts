import { describe, expect, it } from 'vitest';
import catalogue from '../data/catalogue.json';
import { AREAS } from '../types';
import type { AppState, Fallen, Item, Plan, PlaceSuggestion } from '../types';
import { ADMIN_IDS, adminChecklist, adminOutstanding, boardRecord, boardRemove, boardText, boardTick, BOOK_IDS, claimIsFresh, detailsDraft, doneBy, generalItems, newTodo, ownPrivate, rowFits, stayItemId, toggleDone, visibleEntry, withDetails } from './tripadmin';

const day = (n: number, area: Plan['days'][number]['area']) => ({ n, area, entries: [], spare: 0, rainSlack: false });
const plan = (chosen: string[]): Plan => ({
  route: ['AIR'], areas: ['Ella'], chosen, dropped: [], travelHours: 0, fits: true, missingMusts: [], score: 0, days: [day(1, 'Ella'), day(2, 'Ella')],
});
const stay: PlaceSuggestion = { id: 's1', name: 'Alex', area: 'Ella', kind: 'stay', title: 'Hill hut', priceGbp: 40, status: 'live', createdAt: '2026-10-16' };
const base = (over: Partial<AppState> = {}): AppState => ({ responses: {}, suggestions: [], votes: [], ...over });
// Changed deliberately (her 17 Nov decision: 2+ options then a vote): a lone stay is short, so this decided stop is decided by her pin.
const withStay = (): AppState => base({ stays: { crew: {}, suggestions: [stay], admin: { pins: [{ area: 'Ella', suggestionId: 's1', at: '2026-11-01T09:00' }], scouts: {}, closed: [] } } });
const lone = (): AppState => base({ stays: { crew: {}, suggestions: [stay], admin: { pins: [], scouts: {}, closed: [] } } });
const tick = (who: 'Alex' | 'Brittany', ids: string[]): AppState['tripAdmin'] =>
  ({ [who]: { name: who, updatedAt: 't', items: Object.fromEntries(ids.map(i => [i, { done: true }])) } });

describe('item ids', () => {
  // Changed deliberately (Brittany 2026-10-17: remove the flights/insurance checklist, she does not want to babysit): no personal items remain.
  it('are a stable list: bookable places from the catalogue, one stay per area', () => {
    expect(BOOK_IDS).toEqual(['book:crab', 'book:sigiriya', 'book:rafting', 'book:train']);
    expect(ADMIN_IDS).toEqual([...BOOK_IDS, ...AREAS.map(a => `stay:${a}`)]);
    expect(new Set(ADMIN_IDS).size).toBe(ADMIN_IDS.length);
  });

  it('bookable places are exactly the catalogue items with a booking note', () => {
    const withBook = (catalogue as unknown as { items: Item[] }).items.filter(i => i.book).map(i => `book:${i.id}`);
    expect(BOOK_IDS).toEqual(withBook);
  });

  it('every shown string is plain: under 25 words, no em dash, no emoji', () => {
    const all = adminChecklist(withStay(), 'Alex', plan(['crab', 'sigiriya', 'rafting', 'train']));
    expect(all.length).toBeGreaterThan(0);
    for (const d of all) {
      for (const text of [d.label, d.hint]) {
        expect(text.split(/\s+/).filter(Boolean).length, text).toBeLessThanOrEqual(25);
        expect(text).not.toMatch(/\u2014|\p{Extended_Pictographic}/u);
      }
    }
  });
});

describe('adminChecklist', () => {
  it('without a plan there is nothing to book', () => {
    expect(adminChecklist(base(), 'Alex', null)).toEqual([]);
  });

  it('group places appear only when the plan holds them', () => {
    const ids = adminChecklist(base(), 'Alex', plan(['sigiriya', 'train'])).map(d => d.id);
    expect(ids).toEqual(['book:sigiriya', 'book:train']);
  });

  it('a stay item appears only once that stop is decided, and names the stay', () => {
    expect(adminChecklist(base(), 'Alex', plan([])).some(d => d.id === stayItemId('Ella'))).toBe(false);
    const d = adminChecklist(withStay(), 'Alex', plan([])).find(x => x.id === 'stay:Ella');
    expect(d).toMatchObject({ label: 'Stay in Ella', hint: 'Book Hill hut.' });
  });

  it('a lone unpinned stay is short of an option, so there is nothing to book yet', () => {
    expect(adminChecklist(lone(), 'Alex', plan([])).some(d => d.id === stayItemId('Ella'))).toBe(false);
  });
});

describe('adminOutstanding', () => {
  it('a group item is owed until anyone ticks it, then nobody owes it', () => {
    const p = plan(['sigiriya']);
    expect(adminOutstanding('Alex', base(), p).find(d => d.id === 'book:sigiriya')).toEqual({ id: 'book:sigiriya', label: 'Sigiriya Rock' });
    const s = base({ tripAdmin: tick('Brittany', ['book:sigiriya']) });
    expect(adminOutstanding('Alex', s, p).some(d => d.id === 'book:sigiriya')).toBe(false);
    expect(doneBy(s, 'book:sigiriya')).toEqual(['Brittany']);
  });

  it('is empty once everything applicable is ticked', () => {
    expect(adminOutstanding('Alex', base())).toEqual([]);
    expect(adminOutstanding('Alex', base({ tripAdmin: tick('Brittany', BOOK_IDS) }), plan(['crab', 'sigiriya', 'rafting', 'train']))).toEqual([]);
  });
});

describe('privacy in the UI contract', () => {
  const e = { done: true, doneAt: 't1', price: 'USD 35', ref: 'ABC123', note: 'back door' };
  it('the owner sees everything; anyone else sees only done and when', () => {
    expect(visibleEntry('Alex', 'Alex', e)).toEqual(e);
    expect(visibleEntry('Brittany', 'Alex', e)).toEqual({ done: true, doneAt: 't1' });
    expect(visibleEntry(null, 'Alex', e)).toEqual({ done: true, doneAt: 't1' });
    expect(visibleEntry('Alex', 'Alex', undefined)).toBeUndefined();
  });
});

describe('entry patches', () => {
  it('ticking stamps doneAt and keeps details; unticking drops the stamp but keeps details', () => {
    const on = toggleDone({ done: false, price: '£5' }, true, 'now');
    expect(on).toEqual({ done: true, doneAt: 'now', price: '£5' });
    expect(toggleDone(on, false, 'later')).toEqual({ done: false, price: '£5' });
  });

  it('details are trimmed, capped and dropped when empty, and keep the tick', () => {
    // Changed deliberately (Brittany 2026-10-17): the booking reference is gone; an old stored one is dropped on the next save.
    const out = withDetails({ done: true, doneAt: 't', price: 'old', ref: 'OLD-REF' }, { price: '  ', note: 'x'.repeat(500) });
    expect(out).toEqual({ done: true, doneAt: 't', note: 'x'.repeat(200) });
  });
});

describe('freshness after a stay falls through', () => {
  const stay2: PlaceSuggestion = { ...stay, id: 's2', title: 'Tea cabin' };
  const fell = (at: string, id = 's1', area: Fallen['area'] = 'Ella'): Fallen => ({ id, area, at });
  const stateWith = (doneAt: string | undefined, fallen: Fallen[], pin = 's2'): AppState => base({
    stays: { crew: {}, suggestions: [stay, stay2], admin: { pins: [{ area: 'Ella', suggestionId: pin, at: '2026-11-03T09:00' }], scouts: {}, closed: [], fallen } },
    tripAdmin: { Brittany: { name: 'Brittany', updatedAt: 't', items: { 'stay:Ella': { done: true, ...(doneAt ? { doneAt } : {}) } } } },
  });
  const owed = (s: AppState) => adminOutstanding('Alex', s, plan([])).some(d => d.id === 'stay:Ella');

  it('a tick dated before the fall does not count, one after does', () => {
    expect(owed(stateWith('2026-11-01T08:00', [fell('2026-11-02T10:00')]))).toBe(true);
    expect(owed(stateWith('2026-11-04T08:00', [fell('2026-11-02T10:00')]))).toBe(false);
    expect(owed(stateWith('2026-11-01T08:00', []))).toBe(false);
  });
  it('ticks stamped in UTC are read as the same instant as Sri Lanka local falls', () => {
    expect(owed(stateWith('2026-11-02T04:00:00.000Z', [fell('2026-11-02T10:00')]))).toBe(true);
    expect(owed(stateWith('2026-11-02T05:00:00.000Z', [fell('2026-11-02T10:00')]))).toBe(false);
  });
  it('with two falls in one area the latest wins', () => {
    const both = [fell('2026-11-02T10:00'), fell('2026-11-05T10:00', 's9')];
    expect(owed(stateWith('2026-11-04T08:00', both))).toBe(true);
    expect(owed(stateWith('2026-11-06T08:00', both))).toBe(false);
  });
  it('a fall in another area does not matter; a tick with no time does not count once something fell', () => {
    expect(owed(stateWith('2026-11-01T08:00', [fell('2026-11-02T10:00', 'x', 'Kitulgala')]))).toBe(false);
    expect(owed(stateWith(undefined, [fell('2026-11-02T10:00')]))).toBe(true);
  });
  it('doneBy takes the fallen list directly and leaves other items alone', () => {
    const s = stateWith('2026-11-01T08:00', []);
    expect(doneBy(s, 'stay:Ella', [fell('2026-11-02T10:00')])).toEqual([]);
    expect(doneBy(s, 'stay:Ella')).toEqual(['Brittany']);
    expect(doneBy(base({ tripAdmin: tick('Brittany', ['book:crab']) }), 'book:crab', [fell('2026-11-02T10:00')])).toEqual(['Brittany']);
  });
});

describe('claimIsFresh', () => {
  const claim = (updatedAt: string) => ({ itemId: 'stay:Ella', owner: 'Alex' as const, updatedAt });
  const fallen: Fallen[] = [{ id: 's1', area: 'Ella', at: '2026-11-02T10:00' }, { id: 's0', area: 'Ella', at: '2026-11-05T10:00' }, { id: 'k', area: 'Kitulgala', at: '2026-11-09T10:00' }];
  it('counts only after the latest fall in that area', () => {
    expect(claimIsFresh(claim('2026-11-04T10:00'), fallen, 'Ella')).toBe(false);
    expect(claimIsFresh(claim('2026-11-06T10:00'), fallen, 'Ella')).toBe(true);
    expect(claimIsFresh(claim('2026-11-04T10:00'), fallen, 'Colombo')).toBe(true);
  });
  it('no claim is never fresh, and no fallen data leaves a claim as it was', () => {
    expect(claimIsFresh(undefined, [], 'Ella')).toBe(false);
    expect(claimIsFresh(claim('2020-01-01T00:00'), [], 'Ella')).toBe(true);
  });
});

describe('no money in what the checklist says', () => {
  it('over the real catalogue, no label or hint mentions a price', () => {
    const ids = (catalogue as unknown as { items: Item[] }).items.filter(i => i.book).map(i => i.id);
    const all = adminChecklist(withStay(), 'Alex', plan(ids));
    expect(all.length).toBe(ids.length + 1);
    for (const d of all) for (const text of [d.label, d.hint]) expect(text).not.toMatch(/£|\bLKR\b|\bUSD\b|\$\d|\brs\.?\s?\d|cost|price/i);
  });
});

// Brittany 2026-12-16: "bookings should be us editable and us checkboxable with added details. same with stays. and have a general addable to do list".
describe('the shared board: one record per item, the latest write across everyone\'s rows wins', () => {
  type Row = Record<string, Parameters<typeof toggleDone>[0]>;
  const rows = (r: Partial<Record<'Brittany' | 'Alex' | 'Lazza' | 'Saulie', Row>>): AppState['tripAdmin'] =>
    Object.fromEntries(Object.entries(r).map(([name, items]) => [name, { name, updatedAt: 't', items }])) as AppState['tripAdmin'];
  // Applies a write the way the store does: the item replaces that person's entry whole.
  const write = (s: AppState, who: 'Brittany' | 'Alex' | 'Lazza' | 'Saulie', id: string, e: NonNullable<Row[string]>): AppState =>
    ({ ...s, tripAdmin: { ...s.tripAdmin, [who]: { name: who, updatedAt: 't', items: { ...s.tripAdmin?.[who]?.items, [id]: e } } } });
  const T1 = '2026-12-16T09:00:00.000Z', T2 = '2026-12-16T10:00:00.000Z', T3 = '2026-12-16T11:00:00.000Z';

  it('anyone ticks a booking, claimed or not, and it counts for everyone', () => {
    const s = write(base(), 'Lazza', 'book:train', boardTick(base(), 'Lazza', 'book:train', true, T1));
    expect(doneBy(s, 'book:train')).toEqual(['Lazza']);
    expect(adminOutstanding('Alex', s, plan(['train']))).toEqual([]);
  });

  it('an untick by someone else, written later, wins over the tick in another row; a later tick wins again', () => {
    let s = write(base(), 'Alex', 'book:train', boardTick(base(), 'Alex', 'book:train', true, T1));
    s = write(s, 'Lazza', 'book:train', boardTick(s, 'Lazza', 'book:train', false, T2));
    expect(doneBy(s, 'book:train')).toEqual([]);
    expect(s.tripAdmin?.Alex?.items['book:train']?.done).toBe(true);
    s = write(s, 'Saulie', 'book:train', boardTick(s, 'Saulie', 'book:train', true, T3));
    expect(doneBy(s, 'book:train')).toEqual(['Saulie']);
  });

  it('a rename and details written by one person are what everyone reads, and keep the tick and who ticked', () => {
    let s = write(base(), 'Alex', 'book:train', boardTick(base(), 'Alex', 'book:train', true, T1));
    s = write(s, 'Lazza', 'book:train', boardText(s, 'Lazza', 'book:train', { label: ' Early train ', details: 'Seats 12 to 16, carriage B' }, T2));
    expect(boardRecord(s, 'book:train')?.entry).toMatchObject({ label: 'Early train', details: 'Seats 12 to 16, carriage B', done: true });
    expect(doneBy(s, 'book:train')).toEqual(['Alex']);
    const long = boardText(s, 'Alex', 'book:train', { label: 'x'.repeat(500), details: 'y'.repeat(500) }, T3);
    expect([long.label?.length, long.details?.length]).toEqual([120, 300]);
  });

  it('a legacy tick still counts and keeps its ticker after someone else edits the details', () => {
    let s = base({ tripAdmin: rows({ Brittany: { 'book:train': { done: true, doneAt: '2026-11-01T08:00' } } }) });
    expect(doneBy(s, 'book:train')).toEqual(['Brittany']);
    s = write(s, 'Lazza', 'book:train', boardText(s, 'Lazza', 'book:train', { label: '', details: 'Seats 12 to 16' }, T2));
    expect(doneBy(s, 'book:train')).toEqual(['Brittany']);
    // Two legacy ticks with no time at all: the item is still done.
    expect(doneBy(base({ tripAdmin: rows({ Alex: { 'book:crab': { done: false } }, Saulie: { 'book:crab': { done: true } } }) }), 'book:crab')).toEqual(['Saulie']);
  });

  // Changed deliberately (Brittany 2026-12-16, review): a private note is never put into the shared Details box; its owner sees it read-only.
  it('a legacy private note stays in its owner\'s row, is shown only to its owner, never prefills shared details, and never leaks into the shared record', () => {
    let s = base({ tripAdmin: rows({ Alex: { 'book:train': { done: true, doneAt: '2026-11-01T08:00', note: 'window seat', price: 'GBP 9' } } }) });
    expect(detailsDraft(s, 'Alex', 'book:train')).toBe('');
    expect(detailsDraft(s, 'Lazza', 'book:train')).toBe('');
    expect(ownPrivate(s, 'Alex', 'book:train')).toEqual(['window seat', 'GBP 9']);
    expect(ownPrivate(s, 'Lazza', 'book:train')).toEqual([]);
    expect(boardRecord(s, 'book:train')?.entry).not.toHaveProperty('note');
    s = write(s, 'Alex', 'book:train', boardText(s, 'Alex', 'book:train', { label: '', details: 'Carriage B' }, T2));
    expect(s.tripAdmin?.Alex?.items['book:train']).toMatchObject({ note: 'window seat', price: 'GBP 9', details: 'Carriage B', done: true });
    expect(detailsDraft(s, 'Alex', 'book:train')).toBe('Carriage B');
    expect(ownPrivate(s, 'Alex', 'book:train')).toEqual(['window seat', 'GBP 9']);
    const copied = boardTick(s, 'Lazza', 'book:train', false, T3);
    expect(copied).not.toHaveProperty('note');
    expect(copied).not.toHaveProperty('price');
  });

  // Changed deliberately (Brittany 2026-12-16, review): a new to do stamps its name with textAt, and Remove leaves only a small tombstone in the remover's row.
  it('a general to do is added, ticked by another person, and removed with a tombstone that keeps other rows intact', () => {
    expect(newTodo('   ', T1, 'Alex')).toBeNull();
    const a = newTodo(' Buy sim cards ', T1, 'Alex')!;
    const b = newTodo('Book airport taxi', T2, 'Lazza')!;
    expect(a.id).toMatch(/^todo:./);
    expect(a.id).not.toBe(b.id);
    expect(a.entry).toMatchObject({ kind: 'todo', label: 'Buy sim cards', createdAt: T1, textAt: T1, textBy: 'Alex', done: false });
    let s = write(write(base(), 'Lazza', b.id, b.entry), 'Alex', a.id, a.entry);
    expect(generalItems(s).map(g => g.entry.label)).toEqual(['Buy sim cards', 'Book airport taxi']);
    s = write(s, 'Saulie', a.id, boardTick(s, 'Saulie', a.id, true, T2));
    expect(generalItems(s)[0]).toMatchObject({ id: a.id, entry: { done: true, label: 'Buy sim cards' } });
    expect(doneBy(s, a.id)).toEqual(['Saulie']);
    s = write(s, 'Brittany', a.id, boardRemove(s, 'Brittany', a.id, T3));
    expect(generalItems(s).map(g => g.entry.label)).toEqual(['Book airport taxi']);
    expect(s.tripAdmin?.Alex?.items[a.id]).toBeDefined();
    expect(s.tripAdmin?.Brittany?.items[a.id]).toEqual({ done: false, removed: true });
  });

  it('the stay-fall rule holds on the shared record: a tick from before the fall does not count, even after a later details edit', () => {
    const stays = { crew: {}, suggestions: [stay], admin: { pins: [{ area: 'Ella' as const, suggestionId: 's1', at: '2026-11-03T09:00' }], scouts: {}, closed: [], fallen: [{ id: 's0', area: 'Ella' as const, at: '2026-11-02T10:00' }] } };
    let s = base({ stays, tripAdmin: rows({ Alex: { 'stay:Ella': { done: true, doneAt: '2026-11-01T08:00' } } }) });
    expect(doneBy(s, 'stay:Ella')).toEqual([]);
    s = write(s, 'Lazza', 'stay:Ella', boardText(s, 'Lazza', 'stay:Ella', { label: '', details: 'Check in after 2' }, T2));
    expect(doneBy(s, 'stay:Ella')).toEqual([]);
    s = write(s, 'Lazza', 'stay:Ella', boardTick(s, 'Lazza', 'stay:Ella', true, T3));
    expect(doneBy(s, 'stay:Ella')).toEqual(['Lazza']);
  });

  it('a write that would push a row past the 20000 byte table limit is refused', () => {
    const s = base({ tripAdmin: rows({ Alex: Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`todo:${i}`, { done: false, kind: 'todo' as const, label: 'x'.repeat(120), details: 'y'.repeat(200), createdAt: T1, at: T1 }])) }) });
    expect(rowFits(s, 'Alex', { 'todo:new': newTodo('One more', T2, 'Alex')!.entry })).toBe(true);
    const big = { done: false, kind: 'todo' as const, label: 'x'.repeat(120), details: 'y'.repeat(300), createdAt: T1, at: T1 };
    const full = base({ tripAdmin: rows({ Alex: Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`todo:${i}`, big])) }) });
    expect(rowFits(full, 'Alex', { 'todo:new': big })).toBe(false);
    expect(rowFits(full, 'Lazza', { 'todo:new': big })).toBe(true);
  });
});

// Review 2026-12-17 of Brittany's 2026-12-16 board: the tick and the text are each the latest write on their own, a private
// note is never shared, and a removal frees space.
describe('the shared board after review', () => {
  type Who = 'Brittany' | 'Alex' | 'Lazza' | 'Saulie';
  const write = (s: AppState, who: Who, id: string, e: Parameters<typeof toggleDone>[0] & object): AppState =>
    ({ ...s, tripAdmin: { ...s.tripAdmin, [who]: { name: who, updatedAt: 't', items: { ...s.tripAdmin?.[who]?.items, [id]: e } } } });
  const T0 = '2026-12-17T11:00:00.000Z', T1 = '2026-12-17T12:00:00.000Z', T2 = '2026-12-17T12:00:05.000Z';

  it('B1: details saved by someone who has not seen a newer tick keep that tick', () => {
    const stale = base();
    let s = write(base(), 'Saulie', 'book:train', boardTick(base(), 'Saulie', 'book:train', true, T1));
    s = write(s, 'Alex', 'book:train', boardText(stale, 'Alex', 'book:train', { label: '', details: 'Carriage B' }, T2));
    expect(doneBy(s, 'book:train')).toEqual(['Saulie']);
    expect(boardRecord(s, 'book:train')?.entry.details).toBe('Carriage B');
  });

  it('B1: a tick by someone who has not seen a newer rename keeps that rename', () => {
    let s = write(base(), 'Alex', 'book:train', boardText(base(), 'Alex', 'book:train', { label: 'Early train', details: 'Carriage B' }, T1));
    const stale = base();
    s = write(s, 'Saulie', 'book:train', boardTick(stale, 'Saulie', 'book:train', true, T2));
    expect(boardRecord(s, 'book:train')?.entry).toMatchObject({ label: 'Early train', details: 'Carriage B', done: true });
    // and a tick written later by me does not roll back my own older text, nor carry someone else's text into my row
    s = write(s, 'Lazza', 'book:train', boardTick(s, 'Lazza', 'book:train', false, '2026-12-17T12:01:00.000Z'));
    expect(boardRecord(s, 'book:train')?.entry).toMatchObject({ label: 'Early train', done: false });
    expect(s.tripAdmin?.Lazza?.items['book:train']).not.toHaveProperty('label');
  });

  it('C1: on a row at the size limit, Remove and untick are allowed, removing frees space, and a tick is refused', () => {
    const big = { done: true, doneAt: T0, at: T0, tickedBy: 'Alex' as const, kind: 'todo' as const, label: 'x'.repeat(120), details: 'y'.repeat(300), textAt: T0, textBy: 'Alex' as const, createdAt: T0 };
    const items = Object.fromEntries(Array.from({ length: 29 }, (_, i) => [`todo:${i}`, big]));
    const full = base({ tripAdmin: { Alex: { name: 'Alex', updatedAt: 't', items: { ...items, 'book:train': { done: false } } } } });
    expect(rowFits(full, 'Alex', {})).toBe(true);
    const tick = { 'book:train': boardTick(full, 'Alex', 'book:train', true, T1) };
    expect(rowFits(full, 'Alex', tick)).toBe(false);
    const untick = { 'todo:1': boardTick(full, 'Alex', 'todo:1', false, T1) };
    expect(rowFits(full, 'Alex', untick)).toBe(true);
    const removal = { 'todo:2': boardRemove(full, 'Alex', 'todo:2', T1) };
    expect(rowFits(full, 'Alex', removal)).toBe(true);
    expect(rowFits(write(full, 'Alex', 'todo:2', removal['todo:2']), 'Alex', tick)).toBe(true);
  });

  // Review 2026-12-17: unticking or removing someone else's item adds a key to my row, and must still fit up to the hard limit.
  describe('on my row at about 19500 bytes', () => {
    const big = { done: true, doneAt: T0, at: T0, tickedBy: 'Alex' as const, kind: 'todo' as const, label: 'x'.repeat(120), details: 'y'.repeat(300), textAt: T0, textBy: 'Alex' as const, createdAt: T0 };
    const mine = { ...Object.fromEntries(Array.from({ length: 28 }, (_, i) => [`todo:${i}`, big])), 'book:pad': { done: false, note: 'z'.repeat(480) } };
    let near = base({ tripAdmin: { Alex: { name: 'Alex', updatedAt: 't', items: mine } } });
    near = write(near, 'Lazza', 'todo:lazza', { done: false, kind: 'todo', label: 'Buy sim cards', createdAt: T0, textAt: T0, textBy: 'Lazza' });
    near = write(near, 'Saulie', 'book:train', boardTick(near, 'Saulie', 'book:train', true, T0));

    it('a tick or a new to do of my own is refused', () => {
      expect(rowFits(near, 'Alex', {})).toBe(true);
      expect(rowFits(near, 'Alex', { 'book:sigiriya': boardTick(near, 'Alex', 'book:sigiriya', true, T1) })).toBe(false);
      const t = newTodo('One more', T1, 'Alex')!;
      expect(rowFits(near, 'Alex', { [t.id]: t.entry })).toBe(false);
    });

    it('removeOthers: removing Lazza\'s to do fits, and hides it', () => {
      const patch = { 'todo:lazza': boardRemove(near, 'Alex', 'todo:lazza', T1) };
      expect(rowFits(near, 'Alex', patch)).toBe(true);
      expect(generalItems(write(near, 'Alex', 'todo:lazza', patch['todo:lazza'])).map(g => g.id)).not.toContain('todo:lazza');
    });

    it('untickOthers: unticking Saulie\'s tick fits, and unticks it', () => {
      const patch = { 'book:train': boardTick(near, 'Alex', 'book:train', false, T1) };
      expect(rowFits(near, 'Alex', patch)).toBe(true);
      expect(doneBy(write(near, 'Alex', 'book:train', patch['book:train']), 'book:train')).toEqual([]);
    });

    it('a text write dressed as an untick, or anything past 20000 bytes, is still refused', () => {
      expect(rowFits(near, 'Alex', { 'book:train': { ...boardTick(near, 'Alex', 'book:train', false, T1), details: 'd'.repeat(300) } })).toBe(false);
      const over = { 'todo:a': { done: false, removed: true, label: 'l'.repeat(500) } };
      expect(rowFits(near, 'Alex', over)).toBe(false);
    });
  });
});
