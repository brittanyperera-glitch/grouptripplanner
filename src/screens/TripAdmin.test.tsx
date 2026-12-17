import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryStore } from '../guest/MemoryStore';
import { seedState } from '../guest/seed';
import { AppProvider, useApp } from '../state';
import { LocalStore } from '../store/local';
import { emptyRanking, PEOPLE } from '../types';
import type { DayBooking, GroupResult, Person, Plan, Player, TripAdminRow } from '../types';
import catalogue from '../data/catalogue.json';
import { STAY_COPY } from '../lib/stayflow';
import { PosterWhen } from './Poster';
import TripAdmin, { SupplyBoard, TripAdminLink } from './TripAdmin';
import type { SupplyRow } from './TripAdmin';

const grp = vi.hoisted(() => ({ current: null as unknown, loading: false }));
vi.mock('../workers/usePlan', async orig => ({ ...(await orig<typeof import('../workers/usePlan')>()), useGroupResult: () => ({ data: grp.current, loading: grp.loading }) }));

const day = (n: number) => ({ n, area: 'Ella' as const, entries: [], spare: 0, rainSlack: false });
const plan: Plan = { route: ['AIR'], areas: ['Ella'], chosen: ['sigiriya', 'train'], dropped: [], travelHours: 0, fits: true, missingMusts: [], score: 0, days: [day(1), day(2)] };
const seed = (name: Player, items: TripAdminRow['items']) =>
  localStorage.setItem(`tp:tripadmin:${name}`, JSON.stringify({ name, items, updatedAt: '2026-10-17T00:00:00Z' }));
const stored = (name: Player) => JSON.parse(localStorage.getItem(`tp:tripadmin:${name}`) ?? 'null') as TripAdminRow | null;

// D8 (C3) seeded a claim before a friend could tick; since Brittany 2026-12-16 anyone ticks, and a claim is only information.
const claim = (id: string, owner: Person, updatedAt = '2026-11-02T00:00:00Z') =>
  localStorage.setItem('tp:claims', JSON.stringify({ ...JSON.parse(localStorage.getItem('tp:claims') ?? '{}'), [id]: { itemId: id, owner, updatedAt } }));

const mount = async (me: Player = 'Alex') => {
  localStorage.setItem('tp:me', me);
  const user = userEvent.setup();
  render(<AppProvider store={new LocalStore()}><TripAdmin onBack={vi.fn()} /></AppProvider>);
  await screen.findByRole('checkbox', { name: 'Sigiriya Rock' });
  return user;
};

// Changed deliberately (route decided only once locked or reopened): the group fixture carries `locked`, as a real decided route does.
const decided = { final: plan, locked: true } as unknown as GroupResult;
const saveFinals = () => PEOPLE.forEach(n => localStorage.setItem(`tp:resp:${n}`, JSON.stringify({ name: n, days: 9, flex: false, pace: 1, ranking: emptyRanking(), rated: [], submitted: true, updatedAt: 'x', final: emptyRanking() })));
beforeEach(() => { localStorage.clear(); grp.current = decided; grp.loading = false; });
afterEach(() => cleanup());

describe('TripAdmin', () => {
  it('shows only Loading while the route is still being computed, never the empty text or All done', async () => {
    localStorage.setItem('tp:me', 'Alex');
    grp.current = null; grp.loading = true;
    render(<AppProvider store={new LocalStore()}><TripAdmin onBack={vi.fn()} /></AppProvider>);
    await screen.findByRole('heading', { name: 'Bookings' });
    expect(screen.getByText('Loading')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/All done|Group bookings appear/);
  });

  // Changed deliberately (Brittany 2026-10-17): the personal flights/insurance checklist is gone, only group bookings remain.
  it('lists only the group bookings from the plan', async () => {
    await mount();
    const boxes = screen.getAllByRole('checkbox').map(b => b.getAttribute('aria-label'));
    expect(boxes).toEqual(['Sigiriya Rock', 'Nanu Oya to Ella train']);
  });

  it('ticking saves my entry and the count drops', async () => {
    const user = await mount();
    expect(screen.getByRole('status')).toHaveTextContent('2 still to do');
    await user.click(screen.getByRole('checkbox', { name: 'Sigiriya Rock' }));
    await waitFor(() => expect(stored('Alex')?.items['book:sigiriya']?.done).toBe(true));
    expect(screen.getByRole('checkbox', { name: 'Sigiriya Rock' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('status')).toHaveTextContent('1 still to do');
  });

  it('shows who has done an item, but never another person\'s price or reference', async () => {
    seed('Brittany', { 'book:sigiriya': { done: true, doneAt: 't', price: 'GBP 612', ref: 'SECRETREF', note: 'window seat' } });
    await mount('Alex');
    const row = screen.getByRole('checkbox', { name: 'Sigiriya Rock' }).closest('li')!;
    expect(within(row).getByRole('list', { name: 'Done by Brittany' })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/SECRETREF|GBP 612|window seat/);
    // Changed deliberately (Brittany 2026-12-16): a tick is the crew's, so Brittany's tick shows ticked for Alex too.
    expect(screen.getByRole('checkbox', { name: 'Sigiriya Rock' })).toHaveAttribute('aria-checked', 'true');
  });

  // Changed deliberately (A6, no money): the details form has no price field.
  // Changed deliberately (Brittany 2026-12-16): details are shared with the crew, as on To do, so the form says so and Lazza sees them.
  it('details save to the shared record, show back when reopened, and show to everyone', async () => {
    const user = await mount('Alex');
    await user.click(screen.getByRole('button', { name: 'Details: Sigiriya Rock' }));
    expect(screen.queryByLabelText('Price')).toBeNull();
    await user.type(screen.getByLabelText('Details'), 'window seat');
    // Changed deliberately (Brittany 2026-10-17): no booking reference field.
    expect(screen.queryByLabelText('Booking reference')).toBeNull();
    expect(screen.getByText(/The whole crew sees these details/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(stored('Alex')?.items['book:sigiriya']).toMatchObject({ details: 'window seat' }));
    expect(stored('Alex')?.items['book:sigiriya']?.price).toBeUndefined();
    await user.click(screen.getByRole('button', { name: 'Details: Sigiriya Rock' }));
    expect(screen.getByLabelText('Details')).toHaveValue('window seat');
    cleanup();
    await mount('Lazza');
    expect(document.body.textContent).toMatch(/window seat/);
  });

  // Review 2026-12-17: an old private note is shown to its owner read-only, never put in the shared Details box.
  it('my old private note shows to me read-only and does not prefill the shared details', async () => {
    seed('Alex', { 'book:sigiriya': { done: false, note: 'window seat' } });
    const user = await mount('Alex');
    const row = screen.getByRole('checkbox', { name: 'Sigiriya Rock' }).closest('li')!;
    expect(within(row).getByText('Only you see this: window seat')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Details: Sigiriya Rock' }));
    expect(screen.getByLabelText('Details')).toHaveValue('');
    cleanup();
    await mount('Lazza');
    expect(document.body.textContent).not.toMatch(/window seat/);
  });

  it('a group item ticked by anyone shows as done for everyone', async () => {
    seed('Brittany', { 'book:train': { done: true, doneAt: 't' } });
    await mount('Alex');
    const row = screen.getByRole('checkbox', { name: 'Nanu Oya to Ella train' }).closest('li')!;
    expect(row).toHaveAttribute('data-done', 'true');
    expect(screen.getByRole('status')).toHaveTextContent('1 still to do');
  });

  it('the link counts what I still owe and opens the page', async () => {
    localStorage.setItem('tp:me', 'Alex');
    const onOpen = vi.fn();
    const user = userEvent.setup();
    render(<AppProvider store={new LocalStore()}><TripAdminLink group={decided} onOpen={onOpen} /></AppProvider>);
    await user.click(await screen.findByRole('button', { name: /Trip admin.*2 to do/ }));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('with every booking secured and a stay still being replaced, the link says what the board says, not All done', async () => {
    seed('Brittany', { 'book:sigiriya': { done: true, doneAt: 't' }, 'book:train': { done: true, doneAt: 't' } });
    class Replacing extends LocalStore {
      async load() { const s = await super.load(); return { ...s, stays: { ...s.stays!, admin: { ...s.stays!.admin, fallen: [{ id: 'gone', area: 'Ella' as const, at: '2026-11-02T10:00' }] } } }; }
    }
    const linkAs = async (store: LocalStore) => {
      localStorage.setItem('tp:me', 'Alex');
      render(<AppProvider store={store}><TripAdminLink group={decided} onOpen={vi.fn()} /></AppProvider>);
      return (await screen.findByRole('button', { name: /Trip admin/ })).textContent;
    };
    expect(await linkAs(new Replacing())).toBe('Trip adminWaiting on replacement stays');
    cleanup();
    expect(await linkAs(new LocalStore())).toBe('Trip adminAll done');
  });

  describe('a stay that fell through after it was ticked', () => {
    const stayRow = { id: 's1', name: 'Alex', area: 'Ella', kind: 'stay', title: 'Stay s1', status: 'live', createdAt: '2026-10-10' };
    // LocalStore does not persist a fallen list yet, so the test hands the screen the state a store that does would give it.
    class FallenStore extends LocalStore {
      async load() { const s = await super.load(); return { ...s, stays: { ...s.stays!, admin: { ...s.stays!.admin, fallen: [{ id: 'gone', area: 'Ella' as const, at: '2026-11-02T10:00' }] } } }; }
    }
    const mountStay = async (doneAt: string) => {
      localStorage.setItem('tp:placesug', JSON.stringify([stayRow]));
      localStorage.setItem('tp:staysadmin', JSON.stringify({ pins: [{ area: 'Ella', suggestionId: 's1', at: '2026-11-03T09:00' }], scouts: {}, closed: [] }));
      seed('Brittany', { 'stay:Ella': { done: true, doneAt } });
      localStorage.setItem('tp:me', 'Alex');
      render(<AppProvider store={new FallenStore()}><TripAdmin onBack={vi.fn()} /></AppProvider>);
      return (await screen.findByText('Stay in Ella')).closest('li')!;
    };

    it('a tick from before the fall is not shown as done, not counted, and has no avatar', async () => {
      const row = await mountStay('2026-11-01T08:00');
      expect(row).toHaveAttribute('data-done', 'false');
      expect(within(row).queryByRole('list', { name: /Done by/ })).toBeNull();
      expect(screen.getByRole('status')).toHaveTextContent('3 still to do');
    });

    it('a tick from after the fall still counts', async () => {
      const row = await mountStay('2026-11-04T08:00');
      expect(row).toHaveAttribute('data-done', 'true');
      expect(within(row).getByRole('list', { name: 'Done by Brittany' })).toBeInTheDocument();
      expect(screen.getByRole('status')).toHaveTextContent('2 still to do');
    });
  });

  describe('the route behind the group bookings', () => {
    const reopened = { final: null, held: plan, locked: false, knockouts: [{ forkId: 'ko:s:late' }] } as unknown as GroupResult;
    const provisional = { final: plan, locked: false } as unknown as GroupResult;
    const linkText = async (g: GroupResult) => {
      localStorage.setItem('tp:me', 'Alex');
      render(<AppProvider store={new LocalStore()}><TripAdminLink group={g} onOpen={vi.fn()} /></AppProvider>);
      return (await screen.findByRole('button', { name: /Trip admin/ })).textContent;
    };

    it('a late vote reopening the locked route keeps the group bookings, on the page and in the link count', async () => {
      saveFinals();
      grp.current = reopened;
      await mount();
      expect(screen.getAllByRole('checkbox').map(b => b.getAttribute('aria-label'))).toContain('Sigiriya Rock');
      cleanup();
      expect(await linkText(reopened)).toMatch(/2 to do/);
    });

    it('a provisional route lists nothing to book, and the link is not shown', async () => {
      grp.current = provisional;
      localStorage.setItem('tp:me', 'Alex');
      render(<AppProvider store={new LocalStore()}><TripAdmin onBack={vi.fn()} /></AppProvider>);
      expect(await screen.findByText(/Group bookings appear once the route is set/)).toBeInTheDocument();
      expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
      expect(screen.queryByRole('status')).toBeNull();
      cleanup();
      localStorage.setItem('tp:me', 'Alex');
      render(<AppProvider store={new LocalStore()}><TripAdminLink group={provisional} onOpen={vi.fn()} /></AppProvider>);
      expect(screen.queryByRole('button', { name: /Trip admin/ })).toBeNull();
    });

    it('does not promise privacy it cannot keep', async () => {
      await mount();
      // Changed deliberately (A6/B6): the header no longer talks about prices; the note form says what is and is not private.
      expect(document.body.textContent).not.toMatch(/never your prices|shown only to you in the app|prices/i);
    });
  });

  describe('claims, chips and the calendar', () => {
    const e = (kind: 'activity' | 'train', itemId: string) => ({ kind, label: itemId, hours: 1, itemId });
    const dated: Plan = { ...plan, chosen: ['sigiriya', 'train', 'crab'], days: [{ ...day(1), entries: [e('activity', 'sigiriya')] }, { ...day(2), entries: [e('activity', 'crab')] }, { ...day(3), entries: [e('train', 'train')] }] };
    const startOn = (startDate: string | null) => localStorage.setItem('tp:settings', JSON.stringify({ startDate, plan: null, bookingDates: {}, overrides: [], updatedAt: '2026-11-01T00:00:00Z' }));
    const mountOn = async (today: string, me: Player = 'Alex') => {
      localStorage.setItem('tp:me', me);
      grp.current = { final: dated, locked: true } as unknown as GroupResult;
      const user = userEvent.setup();
      render(<AppProvider store={new LocalStore()}><TripAdmin onBack={vi.fn()} today={today} /></AppProvider>);
      await screen.findByText('Nanu Oya to Ella train');
      return user;
    };
    const rowOf = (name: string) => screen.getByText(name).closest('li')!;

    it('I will book this on the train row calls the claim setter with the train id and my name', async () => {
      startOn('2026-12-08');
      const spy = vi.spyOn(LocalStore.prototype, 'saveBookingClaim');
      const user = await mountOn('2026-12-01');
      await user.click(within(rowOf('Nanu Oya to Ella train')).getByRole('button', { name: "I'll book this" }));
      expect(spy).toHaveBeenCalledWith('book:train', 'Alex');
      expect(await within(rowOf('Nanu Oya to Ella train')).findByRole('button', { name: 'Unclaim: Nanu Oya to Ella train' })).toBeInTheDocument();
      spy.mockRestore();
    });

    it('the owner can unclaim, and someone else\'s claim shows their avatar with no claim button', async () => {
      startOn('2026-12-08');
      const spy = vi.spyOn(LocalStore.prototype, 'saveBookingClaim');
      localStorage.setItem('tp:claims', JSON.stringify({ 'book:crab': { itemId: 'book:crab', owner: 'Brittany', updatedAt: '2026-11-02T00:00:00Z' } }));
      const user = await mountOn('2026-12-01');
      const crab = rowOf('Ministry of Crab dinner');
      expect(within(crab).queryByRole('button', { name: "I'll book this" })).toBeNull();
      expect(within(crab).getByTitle('Brittany')).toBeInTheDocument();
      expect(within(crab).queryByRole('button', { name: /Unclaim/ })).toBeNull();
      await user.click(within(rowOf('Nanu Oya to Ella train')).getByRole('button', { name: "I'll book this" }));
      await user.click(await within(rowOf('Nanu Oya to Ella train')).findByRole('button', { name: /Unclaim/ }));
      expect(spy).toHaveBeenLastCalledWith('book:train', null);
      spy.mockRestore();
    });

    it('a booking whose book-by date is before today shows the overdue chip', async () => {
      startOn('2026-12-08');
      await mountOn('2026-12-01');
      expect(within(rowOf('Ministry of Crab dinner')).getByText('Overdue')).toBeInTheDocument();
      expect(within(rowOf('Nanu Oya to Ella train')).queryByText('Overdue')).toBeNull();
    });

    it('shows opens-on, book-by and secured chips, sorted by date with undated last', async () => {
      startOn('2026-12-08');
      seed('Brittany', { 'book:sigiriya': { done: true, doneAt: 't' } });
      for (const id of ['book:sigiriya', 'book:train', 'book:crab']) claim(id, 'Alex');
      await mountOn('2026-11-05');
      expect(within(rowOf('Nanu Oya to Ella train')).getByText('Opens 10 Nov')).toBeInTheDocument();
      expect(within(rowOf('Ministry of Crab dinner')).getByText('Book by 25 Nov')).toBeInTheDocument();
      // Changed deliberately (B4): a ticked booking says Secured, the same word as its stamp.
      expect(within(rowOf('Sigiriya Rock')).getByText('Secured')).toBeInTheDocument();
      expect(screen.getAllByRole('checkbox').map(b => b.getAttribute('aria-label'))).toEqual(['Nanu Oya to Ella train', 'Ministry of Crab dinner', 'Sigiriya Rock']);
    });

    it('Add to calendar downloads homecoming.ics from the trip model', async () => {
      startOn('2026-12-08');
      const made: Blob[] = [];
      URL.createObjectURL = vi.fn((b: Blob) => { made.push(b); return 'blob:x'; });
      URL.revokeObjectURL = vi.fn();
      let name = '';
      const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { name = this.download; });
      const user = await mountOn('2026-12-01');
      await user.click(screen.getByRole('button', { name: 'Add to calendar' }));
      expect(name).toBe('homecoming.ics');
      const text = await new Promise<string>(r => { const fr = new FileReader(); fr.onload = () => r(String(fr.result)); fr.readAsText(made[0]); });
      expect(text).toMatch(/BEGIN:VCALENDAR[\s\S]*Book by: Ministry of Crab dinner/);
      click.mockRestore();
    });

    it('where the browser cannot download, the calendar is shared under the trip month the organiser set', async () => {
      startOn('2026-12-08');
      localStorage.setItem('tp:me', 'Alex');
      grp.current = { final: dated, locked: true } as unknown as GroupResult;
      const share = vi.fn(async () => {});
      Object.assign(navigator, { share, canShare: () => true });
      const download = Object.getOwnPropertyDescriptor(HTMLAnchorElement.prototype, 'download')!;
      delete (HTMLAnchorElement.prototype as { download?: string }).download;
      try {
        render(<PosterWhen.Provider value="Jan 2027"><AppProvider store={new LocalStore()}><TripAdmin onBack={vi.fn()} today="2026-12-01" /></AppProvider></PosterWhen.Provider>);
        await userEvent.click(await screen.findByRole('button', { name: 'Add to calendar' }));
        await waitFor(() => expect(share).toHaveBeenCalledOnce());
        expect((share.mock.calls[0] as unknown as [{ title: string }])[0].title).toBe('Sri Lanka, Jan 2027');
      } finally {
        Object.defineProperty(HTMLAnchorElement.prototype, 'download', download);
        Object.assign(navigator, { share: undefined, canShare: undefined });
      }
    });

    it('a tick of mine from before that stay fell shows unticked', async () => {
      class FallenStore extends LocalStore {
        async load() { const s = await super.load(); return { ...s, stays: { ...s.stays!, admin: { ...s.stays!.admin, fallen: [{ id: 'gone', area: 'Ella' as const, at: '2026-11-02T10:00' }] } } }; }
      }
      localStorage.setItem('tp:placesug', JSON.stringify([{ id: 's1', name: 'Alex', area: 'Ella', kind: 'stay', title: 'Stay s1', status: 'live', createdAt: '2026-10-10' }]));
      localStorage.setItem('tp:staysadmin', JSON.stringify({ pins: [{ area: 'Ella', suggestionId: 's1', at: '2026-11-03T09:00' }], scouts: {}, closed: [] }));
      seed('Alex', { 'stay:Ella': { done: true, doneAt: '2026-11-01T08:00' } });
      claim('stay:Ella', 'Alex', '2026-11-03T12:00:00Z');
      localStorage.setItem('tp:me', 'Alex');
      render(<AppProvider store={new FallenStore()}><TripAdmin onBack={vi.fn()} /></AppProvider>);
      expect(await screen.findByRole('checkbox', { name: 'Stay in Ella' })).toHaveAttribute('aria-checked', 'false');
    });
  });
});

describe('Supply runs', () => {
  const e = (kind: 'activity' | 'train', itemId: string) => ({ kind, label: itemId, hours: 1, itemId });
  const dated: Plan = { ...plan, chosen: ['sigiriya', 'train', 'crab'], days: [{ ...day(1), entries: [e('activity', 'sigiriya')] }, { ...day(2), entries: [e('activity', 'crab')] }, { ...day(3), entries: [e('train', 'train')] }] };
  const settings = { startDate: '2026-12-08', plan: null, bookingDates: {}, overrides: [], updatedAt: '2026-11-01T00:00:00Z' };
  const mountAs = async (me: Player, store = new LocalStore(), g: unknown = { final: dated, locked: true }) => {
    localStorage.setItem('tp:me', me);
    localStorage.setItem('tp:settings', JSON.stringify(settings));
    grp.current = g;
    const user = userEvent.setup();
    const view = render(<AppProvider store={store}><TripAdmin onBack={vi.fn()} today="2026-12-01" /></AppProvider>);
    await screen.findByText('Nanu Oya to Ella train');
    return { user, view };
  };
  const train = () => screen.getByText('Nanu Oya to Ella train').closest('li')!;

  it('A6: no money word and no price input anywhere, over the real catalogue', async () => {
    const ids = (catalogue as unknown as { items: { id: string; book?: string }[] }).items.filter(i => i.book).map(i => i.id);
    for (const id of ids) claim(`book:${id}`, 'Alex');
    const { user, view } = await mountAs('Alex', new LocalStore(), { final: { ...dated, chosen: ids }, locked: true });
    for (const b of screen.getAllByRole('button', { name: /^Details:/ })) await user.click(b);
    expect(screen.getAllByRole('checkbox')).toHaveLength(ids.length);
    expect(view.container.textContent).not.toMatch(/£|LKR|USD|price|cost/i);
    expect(screen.queryByLabelText(/price/i)).toBeNull();
  });

  it('A2: claiming as Lazza stamps Lazza\'s name, and a claimed row never says Nobody yet', async () => {
    const { user } = await mountAs('Lazza');
    expect(within(train()).getByText('Nobody yet')).toBeInTheDocument();
    await user.click(within(train()).getByRole('button', { name: "I'll book this" }));
    const row = within(train());
    expect(await row.findByRole('button', { name: /Unclaim/ })).toHaveTextContent('Lazza');
    expect(row.queryByText('Nobody yet')).toBeNull();
  });

  it('A2: a booking someone else claimed names them beside their avatar, not Nobody yet', async () => {
    localStorage.setItem('tp:claims', JSON.stringify({ 'book:train': { itemId: 'book:train', owner: 'Alex', updatedAt: '2026-11-02T00:00:00Z' } }));
    await mountAs('Lazza');
    expect(within(train()).getByTitle('Alex')).toHaveTextContent('Alex is booking');
    expect(within(train()).queryByText('Nobody yet')).toBeNull();
  });

  it('A3: marking it secured stamps Secured and leaves no claim control on the row', async () => {
    const { user } = await mountAs('Lazza');
    await user.click(within(train()).getByRole('button', { name: "I'll book this" }));
    await user.click(await screen.findByRole('checkbox', { name: 'Nanu Oya to Ella train' }));
    const row = within(train());
    expect(await row.findByText('Secured')).toBeInTheDocument();
    expect(row.queryByRole('button', { name: /book this|Unclaim/ })).toBeNull();
    expect(row.queryByText('Nobody yet')).toBeNull();
  });

  it('A3: a booking someone already secured, with no claim, offers no claim', async () => {
    seed('Brittany', { 'book:train': { done: true, doneAt: 't' } });
    await mountAs('Lazza');
    expect(within(train()).getByText('Secured')).toBeInTheDocument();
    expect(within(train()).queryByRole('button', { name: "I'll book this" })).toBeNull();
    expect(within(train()).queryByText('Nobody yet')).toBeNull();
  });

  it('A12: a stay that fell through with no pin keeps a stay row, and nothing to tick', async () => {
    class FallenStore extends LocalStore {
      async load() { const s = await super.load(); return { ...s, stays: { ...s.stays!, admin: { ...s.stays!.admin, fallen: [{ id: 'gone', area: 'Ella' as const, at: '2026-11-02T10:00' }] } } }; }
    }
    await mountAs('Alex', new FallenStore());
    const row = screen.getByText('Stay in Ella').closest('li')!;
    expect(row).toHaveTextContent('finding a replacement');
    expect(within(row).queryByRole('checkbox')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('3 still to do');
  });

  it('A12: the replacing row says it as the Stays screen does, and Brittany is told to pin', async () => {
    class FallenStore extends LocalStore {
      async load() { const s = await super.load(); return { ...s, stays: { ...s.stays!, admin: { ...s.stays!.admin, fallen: [{ id: 'gone', area: 'Ella' as const, at: '2026-11-02T10:00' }] } } }; }
    }
    await mountAs('Alex', new FallenStore());
    expect(screen.getByText('Stay in Ella').closest('li')).toHaveTextContent('Brittany is finding a replacement for Ella');
    cleanup();
    await mountAs('Brittany', new FallenStore());
    expect(screen.getByText('Stay in Ella').closest('li')).toHaveTextContent('Pin a replacement for Ella');
  });

  it('B5: a tick and a claim say Saved beside their own control; a refused write says Not saved yet', async () => {
    claim('book:sigiriya', 'Alex');
    const { user } = await mountAs('Alex');
    await user.click(screen.getByRole('checkbox', { name: 'Sigiriya Rock' }));
    expect(await within(screen.getByRole('checkbox', { name: 'Sigiriya Rock' }).closest('li')!).findByText('Saved')).toBeInTheDocument();
    expect(within(train()).queryByText('Saved')).toBeNull();
    await user.click(within(train()).getByRole('button', { name: "I'll book this" }));
    expect(await within(train()).findByText('Saved')).toBeInTheDocument();
    cleanup();
    class Refuses extends LocalStore { async saveTripAdmin(): Promise<void> { throw new Error('offline'); } }
    const again = await mountAs('Alex', new Refuses());
    await again.user.click(screen.getByRole('checkbox', { name: 'Sigiriya Rock' }));
    expect(await screen.findByText(/Not saved yet/)).toBeInTheDocument();
  });

  it('keeps the game look once every mission is done', async () => {
    const on = await mountAs('Alex');
    expect(on.view.container.querySelector('.spy')).not.toBeNull();
    cleanup();
    for (const n of PEOPLE) localStorage.setItem('tp:travellers', JSON.stringify({ ...JSON.parse(localStorage.getItem('tp:travellers') ?? '{}'), [n]: { name: n, arriveLocal: '2026-12-08T09:00', arriveFlight: 'A', departLocal: '2026-12-16T09:00', departFlight: 'B', updatedAt: 'x' } }));
    localStorage.setItem('tp:placesug', JSON.stringify([{ id: 's1', name: 'Alex', area: 'Ella', kind: 'stay', title: 'Stay s1', status: 'live', createdAt: '2026-10-10' }]));
    localStorage.setItem('tp:staysadmin', JSON.stringify({ pins: [{ area: 'Ella', suggestionId: 's1', at: '2026-11-03T09:00' }], scouts: {}, closed: [] }));
    seed('Brittany', { 'book:sigiriya': { done: true, doneAt: 't' }, 'book:train': { done: true, doneAt: 't' }, 'book:crab': { done: true, doneAt: 't' }, 'stay:Ella': { done: true, doneAt: '2026-11-04T00:00' } });
    const off = await mountAs('Alex');
    expect(off.view.container.querySelector('.spy')).not.toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('All done');
  });
});

// Changed deliberately (Brittany 2026-12-16): "us checkboxable", so anyone in the crew ticks any row; a claim is only information.
describe('C3: anyone in the crew ticks a booking; a claim says who is on it', () => {
  const e = (kind: 'activity' | 'train', itemId: string) => ({ kind, label: itemId, hours: 1, itemId });
  const dated: Plan = { ...plan, chosen: ['sigiriya', 'train', 'crab'], days: [{ ...day(1), entries: [e('activity', 'sigiriya')] }, { ...day(2), entries: [e('activity', 'crab')] }, { ...day(3), entries: [e('train', 'train')] }] };
  const mountC3 = async (me: Player) => {
    localStorage.setItem('tp:me', me);
    localStorage.setItem('tp:settings', JSON.stringify({ startDate: '2026-12-08', plan: null, bookingDates: {}, overrides: [], updatedAt: '2026-11-01T00:00:00Z' }));
    grp.current = { final: dated, locked: true };
    const user = userEvent.setup();
    render(<AppProvider store={new LocalStore()}><TripAdmin onBack={vi.fn()} today="2026-12-01" /></AppProvider>);
    await screen.findByText('Nanu Oya to Ella train');
    return user;
  };
  const rowOf = (label: string) => screen.getByText(label).closest('li')!;
  const box = (label: string) => within(rowOf(label)).queryByRole('checkbox', { name: label });

  it("Lazza can tick and un-tick Alex's claim, and no row says who may", async () => {
    claim('book:train', 'Alex');
    const user = await mountC3('Lazza');
    expect(document.body.textContent).not.toMatch(/can mark this secured|Claim it first/);
    await user.click(box('Nanu Oya to Ella train')!);
    await waitFor(() => expect(stored('Lazza')?.items['book:train']?.done).toBe(true));
    expect(box('Nanu Oya to Ella train')).toHaveAttribute('aria-checked', 'true');
    await user.click(box('Nanu Oya to Ella train')!);
    await waitFor(() => expect(stored('Lazza')?.items['book:train']?.done).toBe(false));
  });

  it('Alex can tick and un-tick his own claim', async () => {
    claim('book:train', 'Alex');
    const user = await mountC3('Alex');
    await user.click(box('Nanu Oya to Ella train')!);
    await waitFor(() => expect(stored('Alex')?.items['book:train']?.done).toBe(true));
    expect(box('Nanu Oya to Ella train')).toHaveAttribute('aria-checked', 'true');
    await user.click(box('Nanu Oya to Ella train')!);
    await waitFor(() => expect(stored('Alex')?.items['book:train']?.done).toBe(false));
  });

  it("Brittany can tick and un-tick Alex's claim", async () => {
    claim('book:train', 'Alex');
    const user = await mountC3('Brittany');
    await user.click(box('Nanu Oya to Ella train')!);
    await waitFor(() => expect(stored('Brittany')?.items['book:train']?.done).toBe(true));
    await user.click(box('Nanu Oya to Ella train')!);
    await waitFor(() => expect(stored('Brittany')?.items['book:train']?.done).toBe(false));
  });

  it('anyone, the organiser included, can tick an unclaimed row, and claiming it is still offered', async () => {
    for (const me of ['Alex', 'Brittany'] as const) {
      const user = await mountC3(me);
      expect(within(rowOf('Nanu Oya to Ella train')).queryByText('Claim it first')).toBeNull();
      expect(within(rowOf('Nanu Oya to Ella train')).getByRole('button', { name: "I'll book this" })).toBeInTheDocument();
      await user.click(box('Nanu Oya to Ella train')!);
      await waitFor(() => expect(stored(me)?.items['book:train']?.done).toBe(true));
      cleanup(); localStorage.clear();
    }
  });

  it('a done row shows ticked and can be unticked by someone who did not tick it', async () => {
    const onTick = vi.fn();
    render(<SupplyBoard spy={false} pending={false} rows={[{ id: 'book:train', label: 'Ella train', hint: '', done: ['Lazza'], details: '', draft: '', saved: '', booking: { id: 'book:train', label: 'Ella train', status: 'done', opensOn: null, bookBy: null, owner: null } }]} left={0} me="Alex" hasCalendar={false} onBack={vi.fn()} onCalendar={vi.fn()} onTick={onTick} onClaim={vi.fn()} onDetails={vi.fn()} />);
    expect(screen.getByRole('checkbox', { name: 'Ella train' })).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Ella train' }));
    expect(onTick).toHaveBeenCalledWith('book:train', false);
  });

  it("a guest's rows are as before: a checkbox on every row, none of the new lines", async () => {
    const store = new MemoryStore(seedState());
    await store.saveBookingClaim('book:train', 'Alex');
    grp.current = { final: dated, locked: true };
    const Pick = () => { const { setMe, me } = useApp(); useEffect(() => { setMe('Tuktuk'); }, [setMe]); return me === 'Tuktuk' ? <TripAdmin onBack={vi.fn()} today="2026-12-01" /> : null; };
    render(<AppProvider store={store} sandbox={{ onFinish: () => {} }}><Pick /></AppProvider>);
    await screen.findByText('Nanu Oya to Ella train');
    expect(screen.getAllByRole('checkbox').map(b => b.getAttribute('aria-label')).sort()).toEqual(['Ministry of Crab dinner', 'Nanu Oya to Ella train', 'Sigiriya Rock']);
    expect(document.body.textContent).not.toMatch(/Claim it first|can mark this secured/);
  });

  it('a stay is ticked like any booking: unclaimed, Lazza can tick it', async () => {
    localStorage.setItem('tp:placesug', JSON.stringify([{ id: 's1', name: 'Alex', area: 'Ella', kind: 'stay', title: 'Stay s1', status: 'live', createdAt: '2026-10-10' }]));
    localStorage.setItem('tp:staysadmin', JSON.stringify({ pins: [{ area: 'Ella', suggestionId: 's1', at: '2026-11-03T09:00' }], scouts: {}, closed: [] }));
    await mountC3('Lazza');
    expect(within(rowOf('Stay in Ella')).getByRole('checkbox', { name: 'Stay in Ella' })).toBeInTheDocument();
    expect(within(rowOf('Stay in Ella')).queryByText('Claim it first')).toBeNull();
  });

  it('a row with no booking behind it, which nobody can claim, keeps its tick', () => {
    render(<SupplyBoard spy={false} pending={false} rows={[{ id: 'book:x', label: 'No booking', hint: '', done: [], details: '', draft: '', saved: '' }]} left={1} me="Lazza" hasCalendar={false} onBack={vi.fn()} onCalendar={vi.fn()} onTick={vi.fn()} onClaim={vi.fn()} onDetails={vi.fn()} />);
    expect(screen.getByRole('checkbox', { name: 'No booking' })).toBeInTheDocument();
  });
});

describe('C3 over the real catalogue', () => {
  const real = (catalogue as unknown as { items: { id: string; name: string; book?: string }[] }).items.filter(i => i.book);
  const ids = real.map(i => i.id);
  const owned = real[0];
  const mountReal = async (me: Player) => {
    localStorage.setItem('tp:me', me);
    localStorage.setItem('tp:settings', JSON.stringify({ startDate: '2026-12-08', plan: null, bookingDates: {}, overrides: [], updatedAt: '2026-11-01T00:00:00Z' }));
    const entries = ids.map(itemId => ({ kind: 'activity' as const, label: itemId, hours: 1, itemId }));
    grp.current = { final: { ...plan, chosen: ids, days: [{ ...day(1), entries }] }, locked: true };
    const user = userEvent.setup();
    render(<AppProvider store={new LocalStore()}><TripAdmin onBack={vi.fn()} today="2026-12-01" /></AppProvider>);
    await screen.findByText(owned.name);
    return user;
  };
  const rowOf = (name: string) => screen.getByText(name).closest('li')!;

  it("Alex owns one booking: Lazza, Alex and Brittany each tick and un-tick it", async () => {
    claim(`book:${owned.id}`, 'Alex');
    for (const me of ['Lazza', 'Alex', 'Brittany'] as const) {
      const user = await mountReal(me);
      const tick = () => within(rowOf(owned.name)).getByRole('checkbox', { name: owned.name });
      await user.click(tick());
      await waitFor(() => expect(tick()).toHaveAttribute('aria-checked', 'true'));
      await user.click(tick());
      await waitFor(() => expect(tick()).toHaveAttribute('aria-checked', 'false'));
      cleanup();
    }
  });

  it('with nothing claimed, each of the five sees a checkbox on every row, and no row says Claim it first', async () => {
    for (const me of PEOPLE) {
      await mountReal(me);
      expect(screen.getAllByRole('checkbox')).toHaveLength(ids.length);
      expect(screen.queryByText('Claim it first')).toBeNull();
      cleanup();
    }
  });

  it('a guest sees a checkbox on every row and none of the new lines', async () => {
    const store = new MemoryStore(seedState());
    grp.current = { final: { ...plan, chosen: ids, days: [{ ...day(1), entries: ids.map(itemId => ({ kind: 'activity' as const, label: itemId, hours: 1, itemId })) }] }, locked: true };
    const Pick = () => { const { setMe, me } = useApp(); useEffect(() => { setMe('Aunty'); }, [setMe]); return me === 'Aunty' ? <TripAdmin onBack={vi.fn()} today="2026-12-01" /> : null; };
    render(<AppProvider store={store} sandbox={{ onFinish: () => {} }}><Pick /></AppProvider>);
    await screen.findByText(owned.name);
    expect(screen.getAllByRole('checkbox')).toHaveLength(ids.length);
    expect(document.body.textContent).not.toMatch(/Claim it first|can mark this secured/);
  });
});

describe('task screen shell', () => {
  const mountWith = async (props: Record<string, unknown>) => {
    localStorage.setItem('tp:me', 'Alex');
    render(<AppProvider store={new LocalStore()}><TripAdmin {...props} /></AppProvider>);
    await screen.findByRole('checkbox', { name: 'Sigiriya Rock' });
  };
  it('renders the shared Back with the label it is given and calls back', async () => {
    const back = vi.fn();
    await mountWith({ back, backLabel: 'To do' });
    await userEvent.click(screen.getByRole('button', { name: '‹ To do' }));
    expect(back).toHaveBeenCalledTimes(1);
  });
  it('scrolls the target booking row into view', async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    await mountWith({ target: 'book:train' });
    expect(scroll.mock.contexts.some(el => el === screen.getByRole('checkbox', { name: 'Nanu Oya to Ella train' }).closest('li'))).toBe(true);
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  });
});

describe('Supply runs wording', () => {
  const book: DayBooking = { id: 'book:train', label: 'Ella train', status: 'open', opensOn: null, bookBy: null, owner: null };
  // Changed deliberately (Brittany 2026-12-16): a row carries shared details instead of my private note, and no "mine" flag.
  const row = (o: Partial<SupplyRow>): SupplyRow => ({ id: 'book:train', label: 'Ella train', hint: '', done: [], details: '', draft: '', saved: '', ...o });
  const board = (rows: SupplyRow[], left: number, me: Person | null = 'Alex', spy = false) =>
    render(<SupplyBoard spy={spy} pending={false} rows={rows} left={left} me={me} hasCalendar={false} onBack={vi.fn()} onCalendar={vi.fn()} onTick={vi.fn()} onClaim={vi.fn()} onDetails={vi.fn()} />);

  it('never says All done above a stay that is still being replaced', () => {
    board([row({ done: ['Brittany'] }), row({ id: 'stay:Ella', label: 'Stay in Ella', waiting: STAY_COPY.replacing(false, 'Ella') })], 0);
    expect(screen.queryByText('All done')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('Waiting on replacement stays');
    cleanup();
    board([row({ done: ['Brittany'] })], 0);
    expect(screen.getByRole('status')).toHaveTextContent('All done');
  });

  it('a stay being replaced reads as the Stays screen says it', () => {
    board([row({ id: 'stay:Ella', label: 'Stay in Ella', waiting: STAY_COPY.replacing(false, 'Ella') })], 0);
    expect(screen.getByText('Brittany is finding a replacement for Ella')).toBeInTheDocument();
  });

  it("the owner's own claim names them once, as someone is named: never a name and \"you\"", () => {
    for (const spy of [true, false]) {
      board([row({ booking: { ...book, owner: 'Alex' } })], 1, 'Alex', spy);
      const mine = screen.getByRole('button', { name: 'Unclaim: Ella train' });
      expect(mine).toHaveTextContent(/Alex is booking, tap to undo/);
      expect(mine.textContent).not.toMatch(/\byou\b/i);
      cleanup();
    }
    board([row({ booking: { ...book, owner: 'Lazza' } })], 1, 'Alex');
    expect(screen.getByTitle('Lazza')).toHaveTextContent(/Lazza.*is booking/i);
  });

  it('an open booking is "Open" on the card, as in the print lists', () => {
    board([row({ booking: { ...book, status: 'open' } })], 1);
    expect(screen.getByText('Open')).toBeInTheDocument();
    expect(screen.queryByText('Open now')).toBeNull();
  });
});

describe('the one wording of a stay that fell through', () => {
  it('asks and confirms in "fallen through", and the verb is the button', () => {
    expect(STAY_COPY.fall.ask('Alex', 'Ella')).toMatch(/^Mark it as fallen through\? This clears Alex's claim/);
    expect(STAY_COPY.fall.ask(null, 'Ella')).toMatch(/^Mark it as fallen through\?/);
    expect(STAY_COPY.fall.done('House')).toBe('House marked as fallen through.');
    expect(STAY_COPY.fall.yes).toBe('Yes, it fell through');
  });
});
