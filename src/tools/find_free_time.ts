/** T2 find_free_time — 스텁. 명세: docs/wp/T2.md */
import { FindFreeTimeInput, notImplementedResult, type ToolDef } from '../contracts';

export const findFreeTimeTool: ToolDef<typeof FindFreeTimeInput> = {
  name: 'find_free_time',
  schema: FindFreeTimeInput,
  annotations: { readOnlyHint: true },
  owner: 'T2',
  handler: async () => notImplementedResult('T2'),
};
