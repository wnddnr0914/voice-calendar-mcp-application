/** T4 prepare_event — 스텁. 명세: docs/wp/T4.md */
import { PrepareEventInput, notImplementedResult, type ToolDef } from '../contracts';

export const prepareEventTool: ToolDef<typeof PrepareEventInput> = {
  name: 'prepare_event',
  schema: PrepareEventInput,
  annotations: { readOnlyHint: true },
  owner: 'T4',
  handler: async () => notImplementedResult('T4'),
};
