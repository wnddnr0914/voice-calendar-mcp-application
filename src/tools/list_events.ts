/** T2 list_events — 스텁. 명세: docs/wp/T2.md */
import { ListEventsInput, notImplementedResult, type ToolDef } from '../contracts';

export const listEventsTool: ToolDef<typeof ListEventsInput> = {
  name: 'list_events',
  schema: ListEventsInput,
  annotations: { readOnlyHint: true },
  owner: 'T2',
  handler: async () => notImplementedResult('T2'),
};
