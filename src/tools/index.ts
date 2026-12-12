/** 도구 10개 등록 목록 (소유: C0, 고정). 순서는 TOOL_NAMES와 같다 */
import type { ToolDef } from '../contracts';
import { confirmTool } from './confirm';
import { convertLunarTool } from './convert_lunar';
import { findFreeTimeTool } from './find_free_time';
import { getContextTool } from './get_context';
import { listEventsTool } from './list_events';
import { prepareDeleteTool } from './prepare_delete';
import { prepareEventTool } from './prepare_event';
import { prepareUpdateTool } from './prepare_update';
import { undoLastTool } from './undo_last';
import { updateRulesTool } from './update_rules';

export const TOOLS: readonly ToolDef[] = [
  getContextTool,
  updateRulesTool,
  listEventsTool,
  findFreeTimeTool,
  convertLunarTool,
  prepareEventTool,
  prepareUpdateTool,
  prepareDeleteTool,
  confirmTool,
  undoLastTool,
];
