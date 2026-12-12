/** T6 confirm — 스텁. 명세: docs/wp/T6.md */
import { ConfirmInput, notImplementedResult, type ToolDef } from '../contracts';

export const confirmTool: ToolDef<typeof ConfirmInput> = {
  name: 'confirm',
  schema: ConfirmInput,
  annotations: { readOnlyHint: false, destructiveHint: true },
  owner: 'T6',
  handler: async () => notImplementedResult('T6'),
};
