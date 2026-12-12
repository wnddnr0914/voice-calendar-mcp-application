import { PrepareDeleteInput, type ToolDef } from '../contracts';
import { speak } from '../speak';
import { buildValidationContext } from './context';
import { findTargets, blockedTarget } from './target';
import { validate } from '../validate';

/** T5 · prepare_delete 도구 요청을 처리한다. */
export const prepareDeleteTool: ToolDef<typeof PrepareDeleteInput> = {
  name: 'prepare_delete',
  schema: PrepareDeleteInput,
  annotations: { readOnlyHint: true },
  owner: 'T5',
  async handler({target,scope},deps) {
    const matches = await findTargets(target,deps);
    const input = {action:'delete' as const,target_matches:matches,target_query:target,scope};
    const {status,issues} = validate(await buildValidationContext(input,deps));
    const event = matches.length===1 ? matches[0] : undefined;
    if (!event || status==='blocked') return blockedTarget(matches,issues);
    const prefix = event.recurring_event_id && scope==='all' ? '반복 일정 전체를 ' : '';
    const sentence = speak.confirm('delete',prefix+speak.event(event),[]);
    const issued = await deps.tokens.issue({kind:'delete',target_id:event.id,scope:scope ?? 'this'});
    return {status:'needs_confirmation',issues,speak:sentence,confirm_token:issued.token,expires_in_sec:issued.expires_in_sec};
  },
};
