import { PrepareUpdateInput, type ToolDef } from '../contracts';
import { speak } from '../speak';
import type { CalEvent, EventDraft } from '../contracts';
import { buildValidationContext } from './context';
import { findTargets, blockedTarget } from './target';
import { validate } from '../validate';
const kst = (ms:number)=>new Date(ms+32400000).toISOString().slice(0,19)+'+09:00';

function applyChanges(before:CalEvent,c:PrepareUpdateInput['changes']):EventDraft {
  const start = c.start ?? (c.shift_min ? kst(Date.parse(before.start)+c.shift_min*60000) : before.start);
  const length = c.duration_min !== undefined ? c.duration_min*60000 : Date.parse(before.end)-Date.parse(before.start);
  const end = c.end ?? (start===before.start && !c.duration_min ? before.end : kst(Date.parse(start)+length));
  return {start,end,title:c.title ?? before.title,location:c.location ?? before.location,all_day:before.all_day};
}
/** T5 · prepare_update 도구 요청을 처리한다. */
export const prepareUpdateTool: ToolDef<typeof PrepareUpdateInput> = {
  name: 'prepare_update',
  schema: PrepareUpdateInput,
  annotations: { readOnlyHint: true },
  owner: 'T5',
  async handler({target,changes,scope,utterance},deps) {
    const matches = await findTargets(target,deps);
    const before = matches.length === 1 ? matches[0] : undefined;
    const proposed = before && applyChanges(before,changes);
    const input = {action:'update' as const, proposed, utterance, target_matches:matches,
      target_query:target, scope, exclude_event_id:before?.id};
    const {status,issues} = validate(await buildValidationContext(input,deps));
    if (!before || !proposed || status==='blocked') return blockedTarget(matches,issues);
    const patch:Partial<EventDraft> = {};
    for (const key of ['start','end','title','location'] as const) {
      if (before[key] !== proposed[key]) patch[key] = proposed[key];
    }
    const sentence = speak.confirm('update',speak.change(before,proposed),issues.filter(i=>i.severity==='warn'));
    const issued = await deps.tokens.issue({kind:'update',target_id:before.id,changes:patch,scope:scope ?? 'this'});
    return {status:'needs_confirmation',speak:sentence,event:proposed,issues,
      confirm_token:issued.token,expires_in_sec:issued.expires_in_sec};
  },
};
