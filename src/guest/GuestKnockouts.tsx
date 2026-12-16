import { useApp } from '../state';
import Knockouts from '../screens/Knockouts';
import { useGroupResult } from '../workers/usePlan';

/**
 * The guest demo's group round (Brittany 2026-12-16): after submitting, a guest plays the example crew's knockouts before the
 * sample trip's reveal. The group is worked out as the voting build does (no released plan); the guest store has the crew follow
 * each guest vote (MemoryStore.vote), so every knockout settles at once. See the plan is always offered: nothing waits on anyone.
 */
export default function GuestKnockouts({ onDone }: { onDone(): void }) {
  const { state, items, legs } = useApp();
  const { data: group } = useGroupResult(state, items, legs, null);
  // Knockouts draws no heading once nothing is open, so the guest's last vote lands on a plain "all decided".
  const done = !!group && group.knockouts.length === 0;
  return (
    <>
      {done && (
        // Not flex: 1 like .body, or it splits the screen with the Knockouts section below and leaves a gap.
        <section className="body" style={{ flex: 'none', paddingBottom: 0 }} aria-label="Knockouts decided">
          <div className="kicker">Group knockouts</div>
          <div className="big display">All decided.</div>
          <div className="sub">The crew went with your votes. Next up: the trip.</div>
        </section>
      )}
      {group ? <Knockouts group={group} noWait /> : <div className="body"><div className="sub">Working out the knockouts...</div></div>}
      <div className="foot sticky"><button type="button" className="cta" onClick={onDone}>See the plan</button></div>
    </>
  );
}
