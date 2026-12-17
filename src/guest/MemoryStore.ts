import genresJson from '../data/genres.json';
import legsData from '../data/legs.json';
import { groupResult, VOTES_TO_RESOLVE } from '../lib/group';
import { finalListFrom } from '../lib/ranking';
import { liveItems } from '../state';
import { applyAdmin, blankCrew, mergeAdminItems, EMPTY_STAYS, emptyRanking, FOUNDERS, isGuest } from '../types';
import type { AdminItems, AppState, ChoiceEntry, ChoiceInput, Complaint, CrewStays, FinalStore, Genre, Leg, Person, PlaceDraft, PlaceSuggestion, Player, Response, StaysAdmin, StaysState, Store, Suggestion, TripSettings, Traveller, Vote } from '../types';
import { seedState } from './seed';

const defaultRow = (name: Player): Response => ({
  name, days: null, flex: false, pace: null, ranking: emptyRanking(),
  rated: [], submitted: false, updatedAt: new Date().toISOString(),
});

export class MemoryStore implements Store, FinalStore {
  private state: AppState;
  private log: ChoiceEntry[] = [];
  private complaints: Complaint[] = [];
  private listeners = new Set<(s: AppState) => void>();

  // Crew rows start empty unless the caller passes some: the guest takes the quiz themselves.
  constructor(initial: AppState = seedState()) {
    this.state = structuredClone({ ...initial, stays: initial.stays ?? EMPTY_STAYS, tripSettings: initial.tripSettings ?? null, travellers: initial.travellers ?? {}, bookingClaims: initial.bookingClaims ?? {} });
  }

  async load(): Promise<AppState> {
    return structuredClone(this.state);
  }

  async saveResponse(name: Player, patch: Partial<Omit<Response, 'name'>>): Promise<void> {
    const existing = this.state.responses[name] ?? defaultRow(name);
    this.state.responses[name] = structuredClone({ ...existing, ...patch, name, updatedAt: new Date().toISOString() });
    if (isGuest(name) && patch.final) {
      // The example crew finalizes with the guest, so the route locks and the demo reaches Stays. Each starts from the
      // same list the Finalize screen opens with, so a place the group voted out is not handed back.
      const { knocked } = groupResult(this.state, liveItems(this.state), legsData as unknown as Leg[], genresJson.genres as Genre[]);
      for (const p of FOUNDERS) { const r = this.state.responses[p]; if (r && !r.final) r.final = finalListFrom(r.ranking, knocked); }
    }
    this.emit();
  }

  private stays(): StaysState {
    return this.state.stays ?? (this.state.stays = structuredClone(EMPTY_STAYS));
  }

  async saveCrewStays(name: Player, patch: Partial<Omit<CrewStays, 'name'>>): Promise<void> {
    const stays = this.stays();
    stays.crew[name] = structuredClone({ ...(stays.crew[name] ?? blankCrew(name)), ...patch, name, updatedAt: new Date().toISOString() });
    this.emit();
  }

  async saveTripAdmin(name: Player, patch: AdminItems): Promise<void> {
    const rows = (this.state.tripAdmin ??= {});
    rows[name] = structuredClone({ name, items: mergeAdminItems(rows[name]?.items ?? {}, patch), updatedAt: new Date().toISOString() });
    this.emit();
  }

  async addPlaceSuggestion(s: PlaceDraft): Promise<void> {
    this.stays().suggestions.push(structuredClone({ ...s, id: crypto.randomUUID(), status: 'live' as const, createdAt: new Date().toISOString() }));
    this.emit();
  }

  async setPlaceStatus(id: string, status: PlaceSuggestion['status']): Promise<void> {
    const stays = this.stays();
    stays.suggestions = stays.suggestions.map(x => (x.id === id ? { ...x, status } : x));
    this.emit();
  }

  async saveStaysAdmin(patch: Partial<StaysAdmin>): Promise<void> {
    const stays = this.stays();
    const fallen = patch.fallen ?? stays.admin.fallen;
    stays.admin = structuredClone({ ...applyAdmin(stays.admin, patch), ...(fallen ? { fallen } : {}) });
    this.emit();
  }

  // The sandbox has no organiser key to check: the guest plays the organiser too.
  async saveTripSettings(patch: Partial<Omit<TripSettings, 'updatedAt'>>): Promise<void> {
    const stored = this.state.tripSettings ?? { startDate: null, lastDayStart: null, plan: null, bookingDates: {}, overrides: [], updatedAt: '' };
    this.state.tripSettings = structuredClone({ ...stored, ...patch, updatedAt: new Date().toISOString() });
    this.emit();
  }

  async saveTraveller(name: Person, patch: Partial<Omit<Traveller, 'name' | 'updatedAt'>>): Promise<void> {
    const rows = (this.state.travellers ??= {});
    const blank: Traveller = { name, arriveLocal: null, arriveFlight: null, departLocal: null, departFlight: null, updatedAt: '' };
    rows[name] = structuredClone({ ...blank, ...rows[name], ...patch, name, updatedAt: new Date().toISOString() });
    this.emit();
  }

  async saveBookingClaim(itemId: string, owner: Person | null): Promise<void> {
    (this.state.bookingClaims ??= {})[itemId] = { itemId, owner, updatedAt: new Date().toISOString() };
    this.emit();
  }

  async addSuggestion(s: { name: Player; title: string; area: Suggestion['area']; note: string }): Promise<void> {
    this.state.suggestions.push({ ...s, id: crypto.randomUUID(), status: isGuest(s.name) ? 'live' : 'pending', createdAt: new Date().toISOString() });
    this.emit();
  }

  async setSuggestionStatus(id: string, status: Suggestion['status']): Promise<void> {
    this.state.suggestions = this.state.suggestions.map(x => (x.id === id ? { ...x, status } : x));
    this.emit();
  }

  async vote(v: Vote): Promise<void> {
    this.state.votes = [...this.state.votes.filter(x => !(x.forkId === v.forkId && x.name === v.name)), { ...v }];
    if (isGuest(v.name) && (v.forkId.startsWith('ko:') || v.forkId.startsWith('genre:'))) {
      // The example crew follows the guest so the demo can finish.
      const voted = new Set(this.state.votes.filter(x => x.forkId === v.forkId).map(x => x.name));
      // The example crew is the five the vote engine counts (FOUNDERS), so a fill vote always lands.
      for (const p of FOUNDERS.filter(p => !voted.has(p)).slice(0, VOTES_TO_RESOLVE)) this.state.votes.push({ forkId: v.forkId, name: p, choice: v.choice });
    }
    this.emit();
  }

  async logChoice(c: ChoiceInput): Promise<void> {
    this.log.push(structuredClone({ ...c, id: crypto.randomUUID(), at: new Date().toISOString() }));
  }

  async addComplaint(c: { name: Player; text: string }): Promise<void> {
    this.complaints.push({ ...c, id: crypto.randomUUID(), createdAt: new Date().toISOString() });
  }

  async loadComplaints(): Promise<Complaint[]> {
    return structuredClone(this.complaints);
  }

  async loadLog(): Promise<ChoiceEntry[]> {
    return structuredClone(this.log);
  }

  subscribe(cb: (s: AppState) => void): () => void {
    this.listeners.add(cb);
    return () => { this.listeners.delete(cb); };
  }

  private emit(): void {
    this.listeners.forEach(cb => cb(structuredClone(this.state)));
  }
}
