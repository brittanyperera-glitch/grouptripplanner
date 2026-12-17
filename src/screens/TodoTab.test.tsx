import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { useEffect } from 'react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('../lib/release');
vi.mock('../components/sound', () => ({ thud: vi.fn(), jingle: vi.fn() }));
import catalogue from '../data/catalogue.json';
import legsData from '../data/legs.json';
import { MemoryStore } from '../guest/MemoryStore';
import { guestSeed, seedState } from '../guest/seed';
import { groupResult } from '../lib/group';
import { GUEST_SAMPLE, RELEASE } from '../lib/release';
import type { Task } from '../lib/todo';
import { ADMIN_IDS } from '../lib/tripadmin';
import { AppProvider, useApp } from '../state';
import { LocalStore } from '../store/local';
import { PEOPLE } from '../types';
import type { Area, GroupResult, Item, Leg, Person, Player } from '../types';
import TodoTab from './TodoTab';

const group: GroupResult = groupResult(seedState(), (catalogue as unknown as { items: Item[] }).items, legsData as Leg[], [], RELEASE);
const areas = [...new Set(group.final!.days.flatMap(d => (d.area ? [d.area] : [])))];
const AT = '2026-11-02T00:00:00Z';
const put = (key: string, v: unknown) => localStorage.setItem(key, JSON.stringify(v));
const stay = (area: Area) => ({ id: `s-${area}-1`, name: 'Alex' as const, area, kind: 'stay' as const, title: area, status: 'live' as const, createdAt: AT });

// The stored state of a finished crew: every booking ticked, every flight in, every area pinned, unless `o` leaves one open.
function seed(o: { me?: Person; dark?: Person[]; open?: boolean } = {}) {
  localStorage.setItem('tp:me', o.me ?? 'Lazza');
  put('tp:settings', { startDate: '2026-12-08', plan: null, bookingDates: {}, overrides: [], updatedAt: AT });
  put('tp:placesug', areas.map(stay));
  put('tp:staysadmin', { pins: areas.map(a => ({ area: a, suggestionId: `s-${a}-1`, at: AT })), scouts: {}, closed: [] });
  put('tp:travellers', Object.fromEntries(PEOPLE.filter(p => !o.dark?.includes(p)).map(p => [p, { name: p, arriveLocal: '2026-12-08T09:00', arriveFlight: null, departLocal: '2026-12-16T09:00', departFlight: null, updatedAt: AT }])));
  put('tp:tripadmin:Brittany', { name: 'Brittany', items: Object.fromEntries(ADMIN_IDS.map(id => [id, { done: !o.open, doneAt: AT }])), updatedAt: AT });
}
const top2: Task = { id: 'stay:rank', kind: 'stay', file: 'stays', label: 'Pick your top 2', owed: true, open: { sub: 'stays', target: 'Hill country' } };
const bingo: Task = { id: 'bingo', kind: 'bingo', label: 'Make your travel bingo card', owed: false, open: { overlay: 'bingo' } };
const mount = (tasks: Task[], onOpen = vi.fn()) => {
  const view = render(<AppProvider store={new LocalStore()}><TodoTab group={group} tasks={tasks} onOpen={onOpen} /></AppProvider>);
  return { onOpen, view };
};

beforeEach(() => localStorage.clear());
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('To do board', () => {
  it('is titled To do, shows the next move with its level, and Start opens that task', async () => {
    seed({ open: true });
    const { onOpen } = mount([top2]);
    expect(await screen.findByRole('heading', { name: 'To do' })).toBeInTheDocument();
    expect(screen.getByText('Your next move')).toBeInTheDocument();
    expect(screen.getAllByText('Pick your top 2').length).toBeGreaterThan(0);
    expect(screen.getByText(/^Agent Lazza · Level \d/)).toBeInTheDocument();
    expect(screen.getByRole('timer')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: /^Crew readiness \d+ percent$/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Start' }));
    expect(onOpen).toHaveBeenCalledWith(top2.open);
    expect(screen.queryByRole('button', { name: 'Group trip' })).toBeNull();
  });

  // Changed deliberately (Brittany 2026-12-16): Flights is off To do and Bookings is a checklist on the tab, so the Stays card is the one file card left.
  it('the Stays card reads You: Pick your top 2 with a Group line; there is no Bookings or Flights card', async () => {
    seed({ open: true });
    mount([top2]);
    const stays = await screen.findByRole('button', { name: /Stays/ });
    expect(within(stays).getByText('You: Pick your top 2')).toBeInTheDocument();
    expect(within(stays).getByText(/^Group: \d+ of \d+ decided$/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Flights/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Bookings/ })).toBeNull();
    expect(document.body.textContent).not.toMatch(/Everyone is down|Add your flights/);
  });

  it('the Stays card reads You: nothing to do for someone locked and waiting (no stays task)', async () => {
    seed({ open: true });
    mount([]);
    expect(await within(await screen.findByRole('button', { name: /Stays/ })).findByText('You: nothing to do')).toBeInTheDocument();
    expect(screen.getByText('All clear')).toBeInTheDocument();
  });

  // Changed deliberately (Brittany 2026-12-16): only the Stays card is left to open.
  it('the Stays card opens its screen', async () => {
    seed({ open: true });
    const { onOpen } = mount([]);
    await userEvent.click(await screen.findByRole('button', { name: /Stays/ }));
    expect(onOpen.mock.calls).toEqual([[{ sub: 'stays' }]]);
  });

  it('For fun lists the not-owed tasks and opens one on tap, and is absent when there are none', async () => {
    seed({ open: true });
    const { onOpen, view } = mount([bingo]);
    expect(await screen.findByText('For fun')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Make your travel bingo card' }));
    expect(onOpen).toHaveBeenCalledWith({ overlay: 'bingo' });
    view.unmount();
    mount([]);
    await screen.findByRole('heading', { name: 'To do' });
    expect(screen.queryByText('For fun')).toBeNull();
  });

  // Changed deliberately (Brittany 2026-12-16): one file card (Stays) is left, so one Done stamp.
  it('with every mission done it stays a stamped board: a Done stamp, no plain fallback', async () => {
    seed();
    mount([]);
    expect(await screen.findByRole('heading', { name: 'To do' })).toBeInTheDocument();
    expect(document.querySelector('.spy')).not.toBeNull();
    expect(document.querySelectorAll('.spy-mission .spy-stamp')).toHaveLength(1);
    expect(screen.queryByText('Every mission is done.')).toBeNull();
    expect(document.querySelector('.spyhq-plain')).toBeNull();
  });

  it('renders nothing for someone who is not one of the five', async () => {
    seed();
    localStorage.setItem('tp:me', 'Mum');
    const { view } = mount([]);
    await waitFor(() => expect(localStorage.getItem('tp:me')).toBe('Mum'));
    expect(view.container.innerHTML).toBe('');
  });

  // Changed deliberately (D11, 24 Nov 2026, "Show the new four tabs"): a demo guest is not one of the five, and now gets the board.
  it('renders the next move and the files for a demo guest on a guest store, and for a member', async () => {
    const guestGroup = groupResult(guestSeed(), (catalogue as unknown as { items: Item[] }).items, legsData as Leg[], [], GUEST_SAMPLE);
    const Guest = ({ name }: { name: Player }) => { const { me, setMe } = useApp(); useEffect(() => { setMe(name); }, [name, setMe]); return me === name ? <TodoTab group={guestGroup} tasks={[top2, bingo]} onOpen={vi.fn()} /> : null; };
    render(<AppProvider store={new MemoryStore(guestSeed())} sandbox={{ onFinish: () => {} }}><Guest name="Aunty" /></AppProvider>);
    expect(await screen.findByRole('heading', { name: 'To do' })).toBeInTheDocument();
    expect(screen.getByText('Your next move')).toBeInTheDocument();
    expect(screen.getByText('Your files')).toBeInTheDocument();
    // Changed deliberately (Brittany 2026-12-16): the Stays checklist adds "Open Stays: <area>" buttons, so the card is matched by its leading title.
    expect(screen.getByRole('button', { name: /^Stays/ })).toBeInTheDocument();
    expect(screen.getByText(/^Agent Aunty · Level 1 · 1 task to Level 2$/)).toBeInTheDocument();
    cleanup();
    seed({ open: true });
    mount([top2]);
    expect(await screen.findByText('Your files')).toBeInTheDocument();
    expect(screen.getByText('Your next move')).toBeInTheDocument();
  });
});

// Brittany 2026-12-16: "remove flights from to dos. bookings should be us editable and us checkboxable with added details. same with stays. and have a general addable to do list".
describe('To do checklists: Bookings, Stays, General', () => {
  const stored = (name: Player) => JSON.parse(localStorage.getItem(`tp:tripadmin:${name}`) ?? 'null') as { items: Record<string, Record<string, unknown>> } | null;
  const list = (name: 'Bookings' | 'Stays' | 'General') => screen.findByRole('region', { name });
  const rowOf = (label: string) => screen.getByText(label).closest('li')!;
  const TRAIN = 'Nanu Oya to Ella train';
  const claimTrain = (owner: Person) => put('tp:claims', { 'book:train': { itemId: 'book:train', owner, updatedAt: AT } });

  it('shows the three checklists inline, with the plan\'s bookings and its decided stays, and no Flights', async () => {
    seed({ open: true });
    mount([]);
    const bookings = await list('Bookings');
    expect(within(bookings).getAllByRole('checkbox').map(b => b.getAttribute('aria-label')).sort())
      .toEqual(['Kitulgala white water rafting', 'Ministry of Crab dinner', TRAIN, 'Sigiriya Rock']);
    const stays = await list('Stays');
    expect(within(stays).getAllByRole('checkbox').map(b => b.getAttribute('aria-label'))).toEqual(areas.map(a => `Stay in ${a}`));
    expect(await list('General')).toBeInTheDocument();
    expect(screen.queryByText(/flights/i)).toBeNull();
  });

  it('anyone ticks a booking someone else claimed, and can untick it again', async () => {
    seed({ open: true });
    claimTrain('Alex');
    mount([]);
    const box = async () => within(await list('Bookings')).getByRole('checkbox', { name: TRAIN });
    await userEvent.click(await box());
    await waitFor(() => expect(stored('Lazza')?.items['book:train']).toMatchObject({ done: true, tickedBy: 'Lazza' }));
    expect(await box()).toHaveAttribute('aria-checked', 'true');
    expect(rowOf(TRAIN)).toHaveTextContent('Lazza');
    await userEvent.click(await box());
    await waitFor(() => expect(stored('Lazza')?.items['book:train']?.done).toBe(false));
    expect(await box()).toHaveAttribute('aria-checked', 'false');
  });

  it('an untick written later by someone else wins over an earlier tick in another row', async () => {
    seed({ open: true });
    put('tp:tripadmin:Alex', { name: 'Alex', items: { 'book:train': { done: true, doneAt: '2026-12-10T09:00:00Z', at: '2026-12-10T09:00:00Z', tickedBy: 'Alex' } }, updatedAt: AT });
    put('tp:tripadmin:Saulie', { name: 'Saulie', items: { 'book:train': { done: false, at: '2026-12-11T09:00:00Z' } }, updatedAt: AT });
    mount([]);
    expect(within(await list('Bookings')).getByRole('checkbox', { name: TRAIN })).toHaveAttribute('aria-checked', 'false');
  });

  it('a rename and details saved by one person are what another person sees', async () => {
    seed({ open: true, me: 'Alex' });
    const { view } = mount([]);
    await list('Bookings');
    await userEvent.click(screen.getByRole('button', { name: `Details: ${TRAIN}` }));
    const name = screen.getByLabelText('Name'), details = screen.getByLabelText('Details');
    await userEvent.clear(name);
    await userEvent.type(name, 'Early train to Ella');
    await userEvent.type(details, 'Carriage B, seats 12 to 16');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(stored('Alex')?.items['book:train']).toMatchObject({ label: 'Early train to Ella', details: 'Carriage B, seats 12 to 16' }));
    view.unmount();
    localStorage.setItem('tp:me', 'Saulie');
    mount([]);
    const bookings = await list('Bookings');
    expect(within(bookings).getByRole('checkbox', { name: 'Early train to Ella' })).toBeInTheDocument();
    expect(within(bookings).getByText('Carriage B, seats 12 to 16')).toBeInTheDocument();
  });

  // Changed deliberately (Brittany 2026-12-16, review): a private note is never put in the shared Details box; its owner sees it read-only, and a rename does not publish it.
  it('a legacy tick still shows done; a legacy private note shows only to its owner, read-only, and saving a rename does not share it', async () => {
    seed({ open: true, me: 'Alex' });
    put('tp:tripadmin:Alex', { name: 'Alex', items: { 'book:train': { done: true, doneAt: '2026-11-01T08:00:00Z', note: 'window seat', price: 'GBP 9' } }, updatedAt: AT });
    const { view } = mount([]);
    const bookings = await list('Bookings');
    expect(within(bookings).getByRole('checkbox', { name: TRAIN })).toHaveAttribute('aria-checked', 'true');
    expect(within(rowOf(TRAIN)).getByText('Only you see this: window seat · GBP 9')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: `Details: ${TRAIN}` }));
    expect(screen.getByLabelText('Details')).toHaveValue('');
    await userEvent.clear(screen.getByLabelText('Name'));
    await userEvent.type(screen.getByLabelText('Name'), 'Early train');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(stored('Alex')?.items['book:train']).toMatchObject({ label: 'Early train', details: '', note: 'window seat' }));
    expect(within(rowOf('Early train')).getByText('Only you see this: window seat · GBP 9')).toBeInTheDocument();
    view.unmount();
    localStorage.setItem('tp:me', 'Saulie');
    mount([]);
    await list('Bookings');
    await userEvent.click(screen.getByRole('button', { name: 'Details: Early train' }));
    expect(screen.getByLabelText('Details')).toHaveValue('');
    expect(document.body.textContent).not.toMatch(/window seat|GBP 9/);
  });

  // Review 2026-12-17: Remove always has room and frees it; a tick on a full row is refused with what to do about it.
  it('on a row at the size limit Remove still works, and a refused tick says what frees space', async () => {
    seed({ open: true, me: 'Alex' });
    const T = '2026-12-17T09:00:00.000Z';
    const big = (i: number) => ({ done: true, doneAt: T, at: T, tickedBy: 'Alex', kind: 'todo', label: `Big ${i} ${'x'.repeat(110)}`, details: 'y'.repeat(300), textAt: T, textBy: 'Alex', createdAt: T });
    put('tp:tripadmin:Alex', { name: 'Alex', updatedAt: AT, items: Object.fromEntries(Array.from({ length: 29 }, (_, i) => [`todo:${i}`, big(i)])) });
    mount([]);
    await list('Bookings');
    await userEvent.click(within(await list('Bookings')).getByRole('checkbox', { name: TRAIN }));
    expect(await within(rowOf(TRAIN)).findByText(/Not saved: too much is stored under your name\. Remove a to do you added or shorten details you wrote/)).toBeInTheDocument();
    expect(stored('Alex')?.items['book:train']).toBeUndefined();
    const general = await list('General');
    const first = within(general).getAllByRole('checkbox')[0].getAttribute('aria-label')!;
    await userEvent.click(within(general).getByRole('button', { name: `Details: ${first}` }));
    await userEvent.click(within(general).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(stored('Alex')?.items['todo:0']).toEqual({ done: false, removed: true }));
    await userEvent.click(within(await list('Bookings')).getByRole('checkbox', { name: TRAIN }));
    await waitFor(() => expect(stored('Alex')?.items['book:train']).toMatchObject({ done: true }));
  });

  it('a general to do is added, ticked and removed, and stays in the stored row', async () => {
    seed({ open: true });
    mount([]);
    const general = await list('General');
    await userEvent.type(within(general).getByLabelText('New to do'), 'Buy sim cards');
    await userEvent.click(within(general).getByRole('button', { name: 'Add' }));
    const box = await within(general).findByRole('checkbox', { name: 'Buy sim cards' });
    expect(within(general).getByLabelText('New to do')).toHaveValue('');
    const id = Object.keys(stored('Lazza')!.items).find(k => k.startsWith('todo:'))!;
    expect(stored('Lazza')!.items[id]).toMatchObject({ kind: 'todo', label: 'Buy sim cards', done: false });
    await userEvent.click(box);
    await waitFor(() => expect(stored('Lazza')!.items[id]).toMatchObject({ done: true }));
    await userEvent.click(within(general).getByRole('button', { name: 'Details: Buy sim cards' }));
    await userEvent.click(within(general).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(within(general).queryByRole('checkbox', { name: 'Buy sim cards' })).toBeNull());
    // Changed deliberately (Brittany 2026-12-16, review): Remove leaves a small tombstone so it frees space.
    expect(stored('Lazza')!.items[id]).toEqual({ done: false, removed: true });
  });

  it('an area with no decided stay is a waiting row that opens Stays', async () => {
    seed({ open: true });
    put('tp:staysadmin', { pins: areas.slice(1).map(a => ({ area: a, suggestionId: `s-${a}-1`, at: AT })), scouts: {}, closed: [] });
    put('tp:placesug', areas.slice(1).map(stay));
    const { onOpen } = mount([]);
    const stays = await list('Stays');
    expect(within(stays).queryByRole('checkbox', { name: `Stay in ${areas[0]}` })).toBeNull();
    await userEvent.click(within(stays).getByRole('button', { name: `Open Stays: ${areas[0]}` }));
    expect(onOpen).toHaveBeenCalledWith({ sub: 'stays', target: areas[0] });
  });
});
