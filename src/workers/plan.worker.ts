import { groupResult, personPlan } from '../lib/group';
import { planQueue } from './planQueue';

const receive = planQueue(m => self.postMessage(m), req => (req.kind === 'person'
  ? personPlan(req.payload.resp, req.payload.items, req.payload.legs)
  : groupResult(req.payload.state, req.payload.items, req.payload.legs, req.payload.genres, req.payload.release)));
self.onmessage = (e: MessageEvent) => receive(e.data);
