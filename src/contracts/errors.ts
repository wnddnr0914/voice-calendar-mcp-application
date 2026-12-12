/** 공통 오류 (소유: C0) */
import type { ToolErrorCode, ToolResult } from './tools';

/** 아직 구현되지 않은 스텁. wp는 구현할 작업 단위 ID */
export class NotImplementedError extends Error {
  constructor(readonly wp: string, what = '') {
    super(`아직 구현되지 않았습니다: ${wp}${what ? ` (${what})` : ''}`);
    this.name = 'NotImplementedError';
  }
}

/** 어댑터가 복구할 수 없는 실패를 알릴 때 던진다. 도구가 잡아서 status 'error'로 바꾼다 */
export class ToolFailure extends Error {
  constructor(readonly code: ToolErrorCode, message = code) {
    super(message);
    this.name = 'ToolFailure';
  }
}

/** 스텁 도구가 돌려주는 결과. speak는 S1 없이도 읽을 수 있게 고정 문장이다 */
export function notImplementedResult(wp: string): ToolResult {
  return {
    status: 'error',
    speak: '이 기능은 아직 준비 중이에요.',
    data: { error_code: 'E_NOT_IMPLEMENTED', wp },
  };
}
