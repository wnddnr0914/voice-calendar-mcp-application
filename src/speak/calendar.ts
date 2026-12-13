import { ToolFailure, type ToolResult } from '../contracts';

/** 신뢰할 수 있는 분류만 안내하고 외부 오류 원문은 전달하지 않는다. */
export function calendarGuidance(error: unknown): ToolResult | undefined {
  if (!(error instanceof ToolFailure) || error.code !== 'E_CALENDAR' || !('reason' in error)) return;
  const reason = error.reason;
  let speak: string;
  switch (reason) {
    case 'calendar_scope':
      speak = '캘린더 일정 권한을 확인해 주세요. Claude 커넥터를 다시 연결하고 Google에서 일정 조회와 수정을 허용해 주세요.';
      break;
    case 'api_disabled':
      speak = 'Google 캘린더 API가 꺼져 있어요. 관리자에게 사용 설정을 요청해 주세요.';
      break;
    case 'quota':
      speak = 'Google 캘린더 사용 한도에 도달했어요. 잠시 뒤 다시 시도해 주세요.';
      break;
    default: return;
  }
  return {status:'error', speak, data:{error_code:'E_CALENDAR', reason}};
}
