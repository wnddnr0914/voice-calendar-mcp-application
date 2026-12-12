/** T1 get_context — 스텁. 명세: docs/wp/T1.md */
import { GetContextInput, notImplementedResult, type ToolDef } from '../contracts';

export const getContextTool: ToolDef<typeof GetContextInput> = {
  name: 'get_context',
  schema: GetContextInput,
  annotations: { readOnlyHint: true },
  owner: 'T1',
  handler: async () => notImplementedResult('T1'),
};
