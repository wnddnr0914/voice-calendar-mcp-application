/**
 * MCP 도구 계약 (소유: C0)
 * 도구 파일은 ToolDef를 export하고, src/tools/index.ts가 10개를 모아 src/mcp.ts가 등록한다.
 */
import type { z } from 'zod';
import type { Clock, CalendarPort, HistoryStore, HolidayPort, LunarPort, RulesStore, TokenStore, TravelPort } from './ports';
import type { CalEvent, EventDraft } from './types';
import type { Issue, IssueCode } from './validate';

export const TOOL_NAMES = [
  'get_context',
  'update_rules',
  'list_events',
  'find_free_time',
  'convert_lunar',
  'prepare_event',
  'prepare_update',
  'prepare_delete',
  'confirm',
  'undo_last',
] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

/**
 * - ok: 조회·저장·실행 완료
 * - needs_confirmation: 검증 통과(경고 포함 가능), confirm_token 발급
 * - blocked: 차단 이슈가 있어 토큰 없음. speak의 질문을 그대로 묻는다
 * - needs_choice: 수정·삭제 대상 후보가 여럿(AMBIGUOUS_TARGET과 함께)
 * - error: 실행 실패. data.error_code 참고
 */
export type ToolStatus = 'ok' | 'needs_confirmation' | 'blocked' | 'needs_choice' | 'error';

/** D-21 */
export type ToolErrorCode =
  | 'E_NOT_IMPLEMENTED'
  | 'E_INVALID_INPUT'
  | 'E_TOKEN_NOT_FOUND'
  | 'E_TOKEN_EXPIRED'
  | 'E_TOKEN_TAMPERED'
  | 'E_CALENDAR'
  | 'E_AUTH'
  | 'E_NOTHING_TO_UNDO'
  | 'E_INTERNAL';

export interface ToolResult {
  status: ToolStatus;
  /** 그대로 읽어 줄 문장. S1이 만든다. ISO·24시간제·마크다운 금지 */
  speak: string;
  issues?: Issue[];
  confirm_token?: string;
  expires_in_sec?: number;
  /** 확인 대상 일정(prepare_*), 만들어진 일정(confirm) */
  event?: EventDraft;
  events?: EventDraft[];
  /** list_events 결과, 수정·삭제 후보 */
  candidates?: CalEvent[];
  data?: Record<string, unknown> & { error_code?: ToolErrorCode };
}

export interface LogEntry {
  tool: ToolName;
  status: ToolStatus;
  codes: IssueCode[];
  ms: number;
  error_code?: ToolErrorCode;
}

/** 도구가 쓰는 외부 의존성. I1이 요청마다 만든다(src/deps.ts) */
export interface Deps {
  clock: Clock;
  calendar: CalendarPort;
  holidays: HolidayPort;
  lunar: LunarPort;
  travel: TravelPort;
  tokens: TokenStore;
  history: HistoryStore;
  rules: RulesStore;
  /** 로그는 이 함수로만. 일정 제목·장소·참석자를 넣지 않는다 (D-20) */
  log(entry: LogEntry): void;
  eval_mode: boolean;
}

export interface ToolAnnotations {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

export interface ToolDef<S extends z.ZodType = z.ZodType> {
  name: ToolName;
  schema: S;
  annotations: ToolAnnotations;
  /** owner WP. 아직 구현 전이면 handler가 E_NOT_IMPLEMENTED를 돌려준다 */
  owner: string;
  handler(input: z.infer<S>, deps: Deps): Promise<ToolResult>;
}
