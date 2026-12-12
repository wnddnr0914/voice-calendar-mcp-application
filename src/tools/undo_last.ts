/** T6 undo_last — 스텁. 명세: docs/wp/T6.md */
import { UndoLastInput, notImplementedResult, type ToolDef } from '../contracts';

export const undoLastTool: ToolDef<typeof UndoLastInput> = {
  name: 'undo_last',
  schema: UndoLastInput,
  annotations: { readOnlyHint: false, destructiveHint: true },
  owner: 'T6',
  handler: async () => notImplementedResult('T6'),
};
