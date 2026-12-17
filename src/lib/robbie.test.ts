import { describe, expect, it, vi } from 'vitest';

vi.unmock('./release');
import catalogue from '../data/catalogue.json';
import genres from '../data/genres.json';
import legs from '../data/legs.json';
import type { TripModel } from '../screens/useTripModel';
import { PEOPLE, stayForkId } from '../types';
import type { AppState, Area, CrewStays, DayBooking, Genre, GroupResult, Item, Leg, Pace, Person, PlaceSuggestion, Player, Plan, Response, Suggestion, Vote } from '../types';
import { groupResult } from './group';
import { stayAreas, type MissionInput } from './missions';
import { RELEASE } from './release';
import { outcome, stayCtx } from './stayflow';
import { tasksFor } from './todo';
import live from './__fixtures__/live-2026-10-16.json';

// Robbie joined on 2026-12-16 with no rows of his own. Everything the five settled must read the same with him in PEOPLE.
const CAT = (catalogue as unknown as { items: Item[] }).items;
const L = legs as Leg[];
const G = genres as unknown as Genre[];
const FIVE: Person[] = ['Brittany', 'Alex', 'Antek', 'Lazza', 'Saulie'];
const AT = '2026-11-02T00:00:00Z';

type LiveRow = { name: Player; days: number; flex: boolean; pace: Pace; ranking: Response['ranking']; rated: string[] };
const rated = new Set((live.responses as unknown as LiveRow[]).flatMap(r => r.rated));
const ITEMS: Item[] = [...CAT, ...(live.suggestions.filter(s => s.status === 'live').map(s => ({ id: `s:${s.id}`, name: s.title, area: s.area, about: '', hours: 2, sideTrip: 0, slot: 'any', fee: '', suggestedBy: s.name, late: !rated.has(`s:${s.id}`) })) as unknown as Item[])];
const votesState = (): AppState => ({
  responses: Object.fromEntries((live.responses as unknown as LiveRow[]).map(r => [r.name, { ...structuredClone(r), submitted: true, updatedAt: 'x', final: null }])),
  suggestions: live.suggestions.map(s => ({ ...s, note: '', createdAt: 'x' })) as Suggestion[],
  votes: structuredClone(live.votes) as Vote[],
});

const summary = (g: GroupResult) => ({
  open: g.open, days: g.days, pace: g.pace, locked: g.locked, finalized: g.finalized, knocked: g.knocked,
  results: g.results.map(r => `${r.forkId}=${r.winner}`),
  knockouts: g.knockouts.map(k => `${k.forkId} a:${k.votes.a.join('+')} b:${k.votes.b.join('+')}`),
  final: g.final?.chosen ?? null,
  extras: g.extras.map(e => `${e.id}:${e.who.map(w => w.name).join('+')}`),
});

// The five's stays on top of the fixture: every area in a different state, no scouts set so the automatic split runs.
const PLAN = groupResult(votesState(), ITEMS, L, G, RELEASE).final as Plan;
const staysState = (): AppState => {
  const s = votesState();
  const areas = stayCtx({ ...s, stays: undefined }, 'Brittany', PLAN).areas;
  const [three, two, one, , unranked] = areas;
  const stay = (area: Area, n: number): PlaceSuggestion[] =>
    Array.from({ length: n }, (_, k) => ({ id: `s-${area}-${k}`, name: FIVE[k], area, kind: 'stay' as const, title: `House ${area} ${k}`, status: 'live' as const, createdAt: `${AT}${k}` }));
  const suggestions = [...stay(three, 3), ...stay(two, 2), ...stay(one, 1), ...stay(unranked, 3)];
  const crew = Object.fromEntries(FIVE.map((name, i): [Person, CrewStays] => [name, {
    name, prefs: [], quizDone: true, locked: true, bingo: [], updatedAt: AT,
    ranks: { [three]: { first: `s-${three}-0`, second: `s-${three}-1` }, ...(name === 'Lazza' ? {} : { [unranked]: { first: `s-${unranked}-${i % 3}`, second: `s-${unranked}-${(i + 1) % 3}` } }) },
  }]));
  const fork3 = stayForkId(three, `s-${three}-0`, `s-${three}-1`), fork2 = stayForkId(two, `s-${two}-0`, `s-${two}-1`);
  s.votes.push(...(['Alex', 'Antek', 'Saulie'] as Person[]).map(name => ({ forkId: fork3, name, choice: 'a' as const })));
  s.votes.push({ forkId: fork3, name: 'Lazza', choice: 'b' }, { forkId: fork2, name: 'Alex', choice: 'b' }, { forkId: fork2, name: 'Antek', choice: 'a' });
  return { ...s, stays: { crew, suggestions, admin: { pins: [], scouts: {}, closed: [] } } };
};
const BOOKINGS: DayBooking[] = [
  { id: 'book:train', label: 'Train', status: 'open', opensOn: null, bookBy: '2026-12-20', owner: 'Saulie' },
  { id: 'book:safari', label: 'Safari', status: 'open', opensOn: null, bookBy: '2026-12-28', owner: null },
  { id: 'book:boat', label: 'Boat', status: 'done', opensOn: null, bookBy: null, owner: 'Alex' },
];
const input = (): MissionInput => ({ state: staysState(), plan: PLAN, model: { bookings: BOOKINGS, missing: { flights: ['Lazza'], stays: [], bookings: 0, startDate: false } } as Pick<TripModel, 'bookings' | 'missing'> });
const staysSummary = () => {
  const i = input();
  const ctx = stayCtx(i.state, 'Brittany', PLAN);
  return {
    outcomes: ctx.areas.map(a => { const o = outcome(ctx, a); return `${a}: ${o.kind}${o.kind === 'decided' ? ` ${o.id}` : o.kind === 'vote' ? ` a:${o.a.join('+')} b:${o.b.join('+')}` : o.kind === 'wait' ? ` ${o.ranked}` : ''}`; }),
    areas: stayAreas(i).map(a => `${a.area}: ${a.decided ? 'decided' : a.duty ? 'duty' : 'open'} scout ${a.scout}`),
  };
};
const tasks = () => Object.fromEntries(FIVE.map(p => [p, tasksFor(p, input(), { bingoMade: false, awardsUnseen: false, ideasPending: 0 }).map(t => `${t.id}${t.owed ? '' : ' (fun)'}`)]));

// Recorded on 5492ff9 (before Robbie was added) by running these same summaries on the fixture; pasted as literals.
const BEFORE = {
  votes: {
    open: true, days: 9, pace: 0, locked: false, finalized: [], knocked: ['yala'],
    results: ['region:north=b', 'ko:knuckles=a'],
    knockouts: ['ko:scuba a: b:Brittany', 'ko:horton a:Brittany b:', 'ko:polonnaruwa a: b:Brittany', 'ko:anuradhapura a:Brittany b:', 'ko:diyaluma a:Saulie b:Brittany+Alex'],
    final: null,
    extras: ['horton:Brittany+Alex+Antek+Lazza+Saulie', 'knuckles:Alex+Antek+Lazza+Saulie', 'polonnaruwa:Brittany+Alex+Antek+Lazza+Saulie', 'ellarock:Brittany+Alex+Antek+Lazza+Saulie', 'udawalawe:Brittany+Alex+Antek+Lazza+Saulie'],
  },
  released: {
    open: true, days: 9, pace: 0, locked: true, finalized: ['Brittany', 'Alex', 'Antek', 'Lazza', 'Saulie'], knocked: [], results: [], knockouts: [],
    final: ['coconut', 'crab', 'dambulla', 'elephants', 'galle', 'galleface', 'knuckles', 'kottu', 'ninearch', 'pettah', 'pidurangala', 'rafting', 'rekawa', 'sigiriya', 'surf', 'tea', 'tooth', 'train'],
    extras: ['delft:Brittany+Alex+Lazza+Saulie', 'nainativu:Brittany+Alex+Lazza+Saulie', 'diyaluma:Brittany+Alex+Antek+Lazza+Saulie', 'hiriketiya:Antek+Lazza+Saulie', 'junglebeach:Brittany+Antek+Lazza+Saulie', 'jaffna:Antek+Lazza+Saulie'],
  },
  stays: {
    outcomes: ['Cultural Triangle: decided s-Cultural Triangle-0', 'Kandy and Knuckles: vote a:Antek b:Alex', 'Hill country: short', 'South coast: empty', 'Colombo: wait 4'],
    areas: ['Cultural Triangle: decided scout Alex', 'Kandy and Knuckles: open scout Antek', 'Hill country: duty scout Brittany', 'South coast: duty scout Lazza', 'Colombo: open scout Saulie'],
  },
  tasks: {
    Brittany: ['booking:book:safari', 'stay:vote:Kandy and Knuckles', 'scout:Hill country', 'bingo (fun)'],
    Alex: ['booking:book:safari', 'bingo (fun)'],
    Antek: ['booking:book:safari', 'bingo (fun)'],
    // Changed deliberately (Brittany 2026-12-16): flights are off To do, so Lazza's flights task is gone.
    Lazza: ['booking:book:safari', 'stay:rank', 'scout:South coast', 'bingo (fun)'],
    Saulie: ['booking:book:train', 'booking:book:safari', 'stay:vote:Kandy and Knuckles', 'bingo (fun)'],
  },
};

describe('Robbie joins with no rows: what the five settled is unchanged', () => {
  it('Robbie is a member', () => expect(PEOPLE).toContain('Robbie'));
  it('the vote-flow group result', () => expect(summary(groupResult(votesState(), ITEMS, L, G))).toEqual(BEFORE.votes));
  it('the released plan', () => expect(summary(groupResult(votesState(), ITEMS, L, G, RELEASE))).toEqual(BEFORE.released));
  it('every area\'s stay outcome, decision and scout', () => expect(staysSummary()).toEqual(BEFORE.stays));
  it('each of the five\'s to-do tasks', () => expect(tasks()).toEqual(BEFORE.tasks));
});
