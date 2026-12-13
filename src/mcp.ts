/**
 * MCP 서버 (소유: I1). 도구 10개를 등록하고, 입력 검사·오류 변환·로그를 한곳에서 한다.
 * 명세: docs/wp/I1.md
 */
import { createHash } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { McpAgent } from 'agents/mcp';
import {
  NotImplementedError,
  ToolFailure,
  notImplementedResult,
  type Clock,
  type ConsumeResult,
  type Deps,
  type PendingAction,
  type TokenStore,
  type ToolDef,
  type ToolErrorCode,
  type ToolResult,
} from './contracts';
import { createDeps, logAgentError, logTool, nowSeoul, type SessionProps } from './deps';
import { createTokenStore } from './store';
import { TOOL_DESCRIPTIONS } from './tool-descriptions';
import { calendarGuidance } from './speak/calendar';
import { TOOLS } from './tools';

/** S1이 준비되기 전에도 쓸 수 있는 고정 오류 문장 (D-21) */
const ERROR_SPEAK: Record<ToolErrorCode, string> = {
  E_NOT_IMPLEMENTED: '이 기능은 아직 준비 중이에요.',
  E_INVALID_INPUT: '요청을 이해하지 못했어요. 다시 말씀해 주세요.',
  E_TOKEN_NOT_FOUND: '확인할 일정을 찾지 못했어요. 처음부터 다시 말씀해 주세요.',
  E_TOKEN_EXPIRED: '확인 시간이 지났어요. 다시 말씀해 주세요.',
  E_TOKEN_TAMPERED: '확인한 내용과 달라서 등록하지 않았어요. 다시 말씀해 주세요.',
  E_CALENDAR: '캘린더에 연결하지 못했어요. 잠시 뒤 다시 해 주세요.',
  E_AUTH: '캘린더 연결이 끊겼어요. 커넥터를 다시 연결해 주세요.',
  E_NOTHING_TO_UNDO: '되돌릴 일이 없어요.',
  E_INTERNAL: '문제가 생겨서 처리하지 못했어요.',
};

/** 검증된 입력만 실행하고 결과를 한 줄 로그로 기록한다. */
export async function runTool(tool: ToolDef, rawInput: unknown, deps: Deps | (() => Promise<Deps>)): Promise<ToolResult> {
  let log = typeof deps === 'function' ? logTool : deps.log;
  const started = performance.now();
  let result: ToolResult;
  const parsed = tool.schema.safeParse(rawInput ?? {});
  if (!parsed.success) {
    result = {
      status: 'error',
      speak: ERROR_SPEAK.E_INVALID_INPUT,
      data: { error_code: 'E_INVALID_INPUT', detail: parsed.error.issues.map((i) => i.message) },
    };
  } else {
    try {
      const resolved = typeof deps === 'function' ? await deps() : deps;
      log = resolved.log;
      result = await tool.handler(parsed.data, resolved);
    } catch (err) {
      if (err instanceof NotImplementedError) result = notImplementedResult(err.wp);
      else if (err instanceof ToolFailure)
        result = calendarGuidance(err) ?? { status: 'error', speak: ERROR_SPEAK[err.code], data: { error_code: err.code } };
      else result = { status: 'error', speak: ERROR_SPEAK.E_INTERNAL, data: { error_code: 'E_INTERNAL' } };
    }
  }
  log({
    tool: tool.name,
    status: result.status,
    codes: (result.issues ?? []).map((i) => i.code),
    ms: Math.round(performance.now() - started),
    ...(result.data?.error_code ? { error_code: result.data.error_code } : {}),
  });
  return result;
}

function confirmationStore(env: Env, scope: string, clock: Clock): TokenStore {
  const coordinator = env.MCP_OBJECT.getByName('confirmation:' + scope) as DurableObjectStub &
    Pick<VoiceCalendarMCP, 'issueConfirmation' | 'consumeConfirmation'>;
  return {
    issue: (action) => coordinator.issueConfirmation(scope, clock.now(), action),
    consume: (token) => coordinator.consumeConfirmation(scope, clock.now(), token),
  };
}

export class VoiceCalendarMCP extends McpAgent<Env, unknown, SessionProps> {
  server = new McpServer({ name: 'voice-calendar', version: '0.1.0' });

  override async onStart(props?: SessionProps): Promise<void> {
    // 확인 전용 인스턴스에는 MCP 세션이나 연결 초기화가 필요 없다.
    if (!this.name.startsWith('confirmation:')) await super.onStart(props);
  }

  override onError(): void {
    logAgentError();
  }

  /** 한 사용자의 발급과 소비를 같은 Durable Object로 보낸다. */
  async issueConfirmation(scope: string, now: string, action: PendingAction) {
    return createTokenStore(this.env.KV, { now: () => now }, scope).issue(action);
  }

  /** KV 삭제가 지연돼도 같은 토큰이 캘린더 쓰기로 두 번 이어지지 않게 한다. */
  async consumeConfirmation(scope: string, now: string, token: string): Promise<ConsumeResult> {
    const ledger = this.ctx.storage.sql;
    const timestamp = Date.parse(nowSeoul());
    const digest = createHash('sha256').update(token).digest('hex');
    ledger.exec('CREATE TABLE IF NOT EXISTS confirmation_claims (digest TEXT PRIMARY KEY, expires INTEGER NOT NULL)');
    ledger.exec('DELETE FROM confirmation_claims WHERE expires <= ?', timestamp);
    // KV 토큰의 실제 TTL(5분)보다 오래 성공 기록을 보존한다.
    const claim = ledger.exec('INSERT OR IGNORE INTO confirmation_claims VALUES (?, ?) RETURNING digest',
      digest, timestamp + 600_000).toArray();
    if (!claim.length) return { ok: false, reason: 'not_found' };

    const result = await createTokenStore(this.env.KV, { now: () => now }, scope).consume(token);
    if (!result.ok) ledger.exec('DELETE FROM confirmation_claims WHERE digest = ?', digest);
    return result;
  }

  async init(): Promise<void> {
    for (const tool of TOOLS) {
      this.server.registerTool(
        tool.name,
        {
          description: TOOL_DESCRIPTIONS[tool.name],
          inputSchema: tool.schema as never,
          annotations: tool.annotations,
        },
        (async (input: unknown) => {
          const result = await runTool(tool, input, () =>
            createDeps(this.env, this.props, (scope, clock) => confirmationStore(this.env, scope, clock)));
          return { content: [{ type: 'text' as const, text: JSON.stringify(result) }] };
        }) as never,
      );
    }
  }
}
