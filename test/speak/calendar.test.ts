import { expect, it } from 'vitest';
import { ToolFailure } from '../../src/contracts';
import { calendarGuidance } from '../../src/speak/calendar';

it.each([['calendar_scope', '커넥터'], ['api_disabled', '사용 설정'], ['quota', '한도']])(
  '캘린더 오류 %s에 맞는 문장을 반환한다', (reason, expected) => {
    const result = calendarGuidance(Object.assign(new ToolFailure('E_CALENDAR'), {reason}));
    expect(result?.speak).toContain(expected);
    expect(result?.data).toEqual({error_code:'E_CALENDAR', reason});
  });

it('분류되지 않은 오류는 기존 처리에 맡긴다', () => {
  expect(calendarGuidance(Object.assign(new ToolFailure('E_CALENDAR'), {reason:'private'}))).toBeUndefined();
});
