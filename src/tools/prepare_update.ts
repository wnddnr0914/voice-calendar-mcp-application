/** T5 prepare_update — 스텁. 명세: docs/wp/T5.md */
import { PrepareUpdateInput, notImplementedResult, type ToolDef } from '../contracts';

export const prepareUpdateTool: ToolDef<typeof PrepareUpdateInput> = {
  name: 'prepare_update',
  schema: PrepareUpdateInput,
  annotations: { readOnlyHint: true },
  owner: 'T5',
  handler: async () => notImplementedResult('T5'),
};
