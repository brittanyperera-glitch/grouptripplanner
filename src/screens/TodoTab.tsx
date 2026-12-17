import './MissionHQ.css';
import './TodoTab.css';
import { useMemo } from 'react';
import MissionFile from '../components/spy/MissionFile';
import NextMove from '../components/spy/NextMove';
import SpyScreen from '../components/spy/SpyScreen';
import { NAMES } from '../lib/names';
import { crewReadiness, missionFiles } from '../lib/missions';
import type { MissionInput } from '../lib/missions';
import { routePlan } from '../lib/openItems';
import { nextTask, owedCount, youLine } from '../lib/todo';
import type { Open, Task } from '../lib/todo';
import { useApp } from '../state';
import { isGuest, isMember } from '../types';
import type { GroupResult } from '../types';
import { HqStanding } from './MissionHQ';
import { CODE } from './MissionComplete';
import TodoLists from './TodoLists';
import { useTripModel } from './useTripModel';

const COPY = { files: 'Your files', fun: 'For fun' };

/**
 * The To do tab: your next move, the countdown and crew, the Stays card ("You" and "Group"), the Bookings, Stays and General
 * checklists, then the fun tasks. Flights and the Bookings card left To do (Brittany 2026-12-16); both stay reachable from Route.
 */
export default function TodoTab({ group, tasks, onOpen, today }: { group: GroupResult; tasks: Task[]; onOpen(o: Open): void; today?: string }) {
  const { state, me } = useApp();
  const model = useTripModel(group, today);
  const input = useMemo<MissionInput>(() => ({ state, plan: model.plan, model }), [state, model]);
  if (!isMember(me) && !isGuest(me)) return null;
  const crew = crewReadiness(input);
  // The crew rows are the five members; a guest's own count comes from the tasks passed in.
  const owed = owedCount(tasks);
  const mine = crew.people.find(p => p.name === me) ?? { done: owed ? 0 : 1, total: Math.max(owed, 1) };
  const fun = tasks.filter(t => !t.owed);
  return (
    <SpyScreen code={CODE} title={NAMES.todo}>
      <NextMove me={me} move={nextTask(tasks)} done={mine.done} total={mine.total} cta="Start" onStart={t => onOpen(t.open)} />
      <HqStanding start={model.start} crew={crew} />
      <div className="spyhq-board">
        <span className="spy-code">{COPY.files}</span>
        {missionFiles(input).filter(f => f.id === 'stays').map(f => <MissionFile key={f.id} file={f} you={youLine(f.id, tasks)} onOpen={() => onOpen({ sub: 'stays' })} />)}
      </div>
      <TodoLists plan={routePlan(group, state)} bookings={model.bookings} onOpen={onOpen} />
      {fun.length > 0 && (
        <div className="spyhq-board">
          <span className="spy-code">{COPY.fun}</span>
          {fun.map(t => <button key={t.id} type="button" className="spy-btn todo-fun" onClick={() => onOpen(t.open)}>{t.label}</button>)}
        </div>
      )}
    </SpyScreen>
  );
}
