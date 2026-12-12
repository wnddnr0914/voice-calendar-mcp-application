/** T5 prepare_delete — 스텁. 명세: docs/wp/T5.md */
import { PrepareDeleteInput, notImplementedResult, type ToolDef } from '../contracts';

export const prepareDeleteTool: ToolDef<typeof PrepareDeleteInput> = {
  name: 'prepare_delete',
  schema: PrepareDeleteInput,
  annotations: { readOnlyHint: true },
  owner: 'T5',
  handler: async () => notImplementedResult('T5'),
};
