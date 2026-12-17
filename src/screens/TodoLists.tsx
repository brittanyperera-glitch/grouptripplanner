import { useState } from 'react';
import type { FormEvent, ReactElement } from 'react';
import { IconCheck } from '../components/Icons';
import { NAMES } from '../lib/names';
import { isAdmin } from '../lib/override';
import { outcome, STAY_COPY, stayCtx } from '../lib/stayflow';
import type { Open } from '../lib/todo';
import { adminChecklist, boardRecord, boardRemove, boardText, boardTick, detailsDraft, doneBy, generalItems, newTodo, ownPrivate, SHARED_MAX, stayItemId } from '../lib/tripadmin';
import { useApp } from '../state';
import type { DayBooking, Plan, Player } from '../types';
import { BoardForm, MinePrivate, useBoardSave, Who } from './board';
import './TripAdmin.css';

const COPY = {
  general: 'General',
  newTodo: 'New to do',
  add: 'Add',
  details: 'Details',
  by: (p: Player) => `Ticked by ${p}`,
  noBookings: 'Nothing to book yet.',
  noStays: 'Stays show here once the route is set.',
  noGeneral: 'Nothing here yet. Add the first one.',
  undecided: 'Not decided yet.',
  openStays: 'Open Stays',
};

interface Item { id: string; label: string; hint?: string; fallback?: string; todo?: boolean }

/** The To do tab's three shared checklists: Bookings and decided Stays from the trip, and the crew's own General list. */
export default function TodoLists({ plan, bookings, onOpen }: { plan: Plan | null; bookings: DayBooking[]; onOpen(o: Open): void }) {
  const { state, me } = useApp();
  const save = useBoardSave();
  const [open, setOpen] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  if (!me) return null;
  const now = () => new Date().toISOString();

  const defs = adminChecklist(state, me, plan);
  const order = new Map(bookings.map((b, i) => [b.id, i]));
  const booked: Item[] = defs.filter(d => d.id.startsWith('book:'))
    .sort((a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity))
    .map(d => ({ id: d.id, label: d.label, hint: d.hint, fallback: d.label }));
  const ctx = plan ? stayCtx(state, me, plan) : null;
  const stays = (ctx?.areas ?? []).map(area => {
    const d = defs.find(x => x.id === stayItemId(area));
    if (d) return { area, item: { id: d.id, label: d.label, hint: d.hint, fallback: d.label } };
    return { area, item: null, why: outcome(ctx!, area).kind === 'replacing' ? STAY_COPY.replacing(isAdmin(me), area) : COPY.undecided };
  });
  const general: Item[] = generalItems(state).map(g => ({ id: g.id, label: g.entry.label ?? '', todo: true }));

  const row = (it: Item) => {
    const rec = boardRecord(state, it.id)?.entry;
    const label = rec?.label ?? it.label;
    const by = doneBy(state, it.id);
    const done = by.length > 0;
    const editing = open === it.id;
    const edit = () => setOpen(editing ? null : it.id);
    return (
      <li key={it.id} className="ta-row" data-done={done}>
        <button type="button" role="checkbox" aria-checked={done} aria-label={label} className="ta-box" onClick={() => save.put(it.id, { [it.id]: boardTick(state, me, it.id, !done, now()) })}>
          {done && <IconCheck size={18} />}
        </button>
        <div className="ta-main">
          <p className="ta-label"><button type="button" className="todo-name" onClick={edit}>{label}</button></p>
          {it.hint && <p className="ta-hint">{it.hint}</p>}
          {rec?.details && <p className="ta-hint ta-details">{rec.details}</p>}
          <MinePrivate bits={ownPrivate(state, me, it.id)} />
          <div className="ta-status">
            {done && <><span className="ta-by">{COPY.by(by[0])}</span><Who people={by} id={it.id} /></>}
            {save.message(it.id) && <span className="ta-saved" aria-live="polite">{save.message(it.id)}</span>}
          </div>
          {editing && (
            <BoardForm label={label} details={detailsDraft(state, me, it.id)} spy needsName={it.todo} onCancel={() => setOpen(null)}
              onSave={f => { if (save.put(it.id, { [it.id]: boardText(state, me, it.id, f, now(), it.fallback) })) setOpen(null); }}
              onRemove={it.todo ? () => { if (save.put(it.id, { [it.id]: boardRemove(state, me, it.id, now()) })) setOpen(null); } : undefined} />
          )}
        </div>
        {!editing && <button type="button" className="ta-more" aria-expanded={false} aria-label={`${COPY.details}: ${label}`} onClick={edit}>{COPY.details}</button>}
      </li>
    );
  };

  const add = (e: FormEvent) => {
    e.preventDefault();
    const t = newTodo(draft, now(), me);
    if (t && save.put('add', { [t.id]: t.entry })) setDraft('');
  };
  const list = (title: string, empty: string, rows: ReactElement[], extra?: ReactElement) => (
    <section className="spyhq-board" aria-label={title}>
      <span className="spy-code">{title}</span>
      {rows.length > 0 ? <ul className="ta-list">{rows}</ul> : <p className="ta-hint">{empty}</p>}
      {extra}
    </section>
  );

  return (
    <div className="ta ta-spy">
      {list(NAMES.bookings, COPY.noBookings, booked.map(row))}
      {list(NAMES.stays, COPY.noStays, stays.map(s => (s.item ? row(s.item) : (
        <li key={s.area} className="ta-row ta-wait" data-done="false">
          <span className="ta-box ta-nobox" aria-hidden="true" />
          <div className="ta-main"><p className="ta-label">{`Stay in ${s.area}`}</p><p className="ta-hint">{s.why}</p></div>
          <button type="button" className="ta-more" aria-label={`${COPY.openStays}: ${s.area}`} onClick={() => onOpen({ sub: 'stays', target: s.area })}>{COPY.openStays}</button>
        </li>
      ))))}
      {list(COPY.general, COPY.noGeneral, general.map(row), (
        <form className="todo-add" onSubmit={add}>
          <label className="ta-field todo-add-field">
            <span className="ta-fl">{COPY.newTodo}</span>
            <input className="field" maxLength={SHARED_MAX.label} value={draft} onChange={e => setDraft(e.target.value)} />
          </label>
          <button type="submit" className="spy-btn" disabled={!draft.trim()}>{COPY.add}</button>
          {save.message('add') && <p className="ta-saved todo-add-msg" role="status">{save.message('add')}</p>}
        </form>
      ))}
    </div>
  );
}
