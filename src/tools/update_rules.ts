import { UpdateRulesInput, type ToolDef } from '../contracts';
import { speak } from '../speak';


/** T1 · update_rules 도구 요청을 처리한다. */
export const updateRulesTool: ToolDef<typeof UpdateRulesInput> = {
  name: 'update_rules',
  schema: UpdateRulesInput,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  owner: 'T1',
  async handler(input, deps) {
    const {changed,before} = await deps.rules.patch(input);
    if (!changed.length) return {status:'ok',speak:'이미 그렇게 되어 있어요.',data:{changed}};
    await deps.history.push({id:crypto.randomUUID(),at:deps.clock.now(),kind:'rules',summary:'설정',rules_before:before});
    const values = Object.fromEntries(changed.map(k=>[k,input[k]]));
    return {status:'ok',speak:speak.rulesChanged(values),data:{changed}};
  },
};
