import { calendarGuidance } from '../speak/calendar';
import { UndoLastInput, type ToolDef } from '../contracts';
import { speak } from '../speak';

/** 직전 작업을 복원하고 실패한 이력은 재시도할 수 있도록 되돌려 둔다. */
export const undoLastTool: ToolDef<typeof UndoLastInput> = {
  name:'undo_last', schema:UndoLastInput, owner:'T6',
  annotations:{ readOnlyHint:false, destructiveHint:true },
  async handler(_, deps) {
    const entry = await deps.history.popLast();
    if (!entry) return {status:'error', speak:speak.error('E_NOTHING_TO_UNDO'), data:{error_code:'E_NOTHING_TO_UNDO'}};
    try {
      if (entry.kind === 'rules') await deps.rules.patch(entry.rules_before ?? {});
      else await deps.calendar.restore(entry.kind === 'create' ? [] : entry.before ?? [], entry.created_ids);
    } catch (error) {
      await deps.history.push(entry);
      return calendarGuidance(error) ?? {status:'error', speak:speak.error('E_CALENDAR'), data:{error_code:'E_CALENDAR'}};
    }
    return {status:'ok', speak:speak.undone(entry)};
  },
};
