/** T1 convert_lunar — 스텁. 명세: docs/wp/T1.md */
import { ConvertLunarInput, notImplementedResult, type ToolDef } from '../contracts';

export const convertLunarTool: ToolDef<typeof ConvertLunarInput> = {
  name: 'convert_lunar',
  schema: ConvertLunarInput,
  annotations: { readOnlyHint: true },
  owner: 'T1',
  handler: async () => notImplementedResult('T1'),
};
