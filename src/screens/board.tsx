import { useRef, useState } from 'react';
import Avatar from '../components/Avatar';
import { rowFits, SHARED_MAX } from '../lib/tripadmin';
import { useApp } from '../state';
import type { AdminItems, Player } from '../types';
import { useSaveStatus } from './saveStatus';

/** The shared checklist pieces the Bookings screen and the To do tab both draw, so the two places say and save the same. */
export const BOARD_COPY = {
  name: 'Name',
  details: 'Details',
  shared: 'The whole crew sees these details.',
  save: 'Save',
  cancel: 'Cancel',
  remove: 'Remove',
  full: 'Not saved: too much is stored under your name. Remove a to do you added or shorten details you wrote, then try again.',
  mine: (bits: string[]) => `Only you see this: ${bits.join(' · ')}`,
};

/** What I saved privately on an item before details were shared, shown back to me alone so nothing I saved disappears. */
export function MinePrivate({ bits }: { bits: string[] }) {
  return bits.length > 0 ? <p className="ta-priv">{BOARD_COPY.mine(bits)}</p> : null;
}

export function Who({ people, id }: { people: Player[]; id: string }) {
  return (
    <ul className="ta-who" aria-label={`Done by ${people.join(', ')}`}>
      {people.map(p => <li key={`${id}:${p}`} title={p}><Avatar name={p} size={22} /></li>)}
    </ul>
  );
}

/** Rename and details for one item, edited in place. A to do needs a name; a booking or stay with no name goes back to its own. */
export function BoardForm({ label, details, spy, needsName, onSave, onCancel, onRemove }: {
  label: string; details: string; spy: boolean; needsName?: boolean;
  onSave(f: { label: string; details: string }): void; onCancel(): void; onRemove?(): void;
}) {
  const [name, setName] = useState(label);
  const [text, setText] = useState(details);
  const btn = spy ? 'spy-btn' : 'cta';
  return (
    <form className="ta-form" onSubmit={e => { e.preventDefault(); onSave({ label: name, details: text }); }}>
      <label className="ta-field">
        <span className="ta-fl">{BOARD_COPY.name}</span>
        <input className="field" maxLength={SHARED_MAX.label} value={name} onChange={e => setName(e.target.value)} />
      </label>
      <label className="ta-field">
        <span className="ta-fl">{BOARD_COPY.details}</span>
        <textarea className="field" rows={3} maxLength={SHARED_MAX.details} value={text} onChange={e => setText(e.target.value)} />
      </label>
      <p className="ta-priv">{BOARD_COPY.shared}</p>
      <div className="ta-actions">
        <button type="submit" className={btn} disabled={needsName && !name.trim()}>{BOARD_COPY.save}</button>
        <button type="button" className="ta-more" onClick={onCancel}>{BOARD_COPY.cancel}</button>
        {onRemove && <button type="button" className="ta-more" onClick={onRemove}>{BOARD_COPY.remove}</button>}
      </div>
    </form>
  );
}

/**
 * Saves into my own trip_admin row and reports per control: Saved, Not saved yet, or refused because the row would pass the
 * table's size limit. `key` names the control the message shows beside.
 */
export function useBoardSave() {
  const { state, me, store, error } = useApp();
  const save = useSaveStatus(error);
  const [last, setLast] = useState({ key: '', full: false });
  const errRef = useRef(error);
  errRef.current = error;
  // The queue resolves a failed write too and raises the app error a moment later, so the error is read after a tick.
  const landed = (p: Promise<void>) => p.then(() => new Promise<boolean>(r => setTimeout(() => r(errRef.current === null), 0)));
  const track = (key: string, p: Promise<boolean>) => { setLast({ key, full: false }); save.run(p); };
  const put = (key: string, items: AdminItems): boolean => {
    if (!me) return false;
    if (!rowFits(state, me, items)) { save.clear(); setLast({ key, full: true }); return false; }
    track(key, landed(store.saveTripAdmin(me, items)));
    return true;
  };
  const message = (key: string) => (last.key !== key ? '' : last.full ? BOARD_COPY.full : save.message);
  return { put, track, message };
}
