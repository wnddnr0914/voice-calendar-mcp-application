/** T1 update_rules — 스텁. 명세: docs/wp/T1.md */
import { UpdateRulesInput, notImplementedResult, type ToolDef } from '../contracts';

export const updateRulesTool: ToolDef<typeof UpdateRulesInput> = {
  name: 'update_rules',
  schema: UpdateRulesInput,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  owner: 'T1',
  handler: async () => notImplementedResult('T1'),
};
