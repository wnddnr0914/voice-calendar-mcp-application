// P6 역산 추출기 테스트 (D-12). 입력은 정규화된 문장이다
import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES, type ParseContext } from '../../src/contracts';
import { extractAnchor } from '../../src/parse/extract/anchor';

const ctx: ParseContext = {
  now: '2026-12-12T09:00:00+09:00',
  rules: { ...DEFAULT_RULES },
  explicit: [],
  lunar: { toSolar: () => null, toLunar: () => null, maxYear: 2050 },
};

const anchors = (text: string) =>
  extractAnchor({ text, corrections: [] }, ctx).flatMap((p) => (p.kind === 'anchor' ? [p.anchor] : []));

describe('extractAnchor', () => {
  it.each([
    ['발표 2주 전에 리허설', [{ query: '발표', offset: '-P14D' }]],
    ['분기 발표 2주 전', [{ query: '분기 발표', offset: '-P14D' }]],
    ['출장 다음 날', [{ query: '출장', offset: 'P1D' }]],
    ['교육 2주일 뒤', [{ query: '교육', offset: 'P14D' }]],
    ['현충일 2일 전', []],
    ['성탄절 전날', []],
    // 안전 개선: 두 낱말 이름(엉뚱한 일정과 덜 맞음), 동사 명사형, 옮기기 표현
    ['내일 팀 회의 1시간 전에 준비', [{ query: '팀 회의', offset: '-PT1H' }]],
    ['부산 출장 가기 전날', [{ query: '출장', offset: '-P1D' }]],
    ['다음 주 발표 2일 전', [{ query: '발표', offset: '-P2D' }]],
    ['주간 회의 1시간 뒤로 미뤄 줘', []],
    ['회의 30분 전으로 당겨', []],
    ['워크숍 3일 전', [{ query: '워크숍', offset: '-P3D' }]],
    ['회의 1시간 전', [{ query: '회의', offset: '-PT1H' }]],
    ['결혼식 전날', [{ query: '결혼식', offset: '-P1D' }]],
    ['졸업식 2일 뒤', [{ query: '졸업식', offset: 'P2D' }]],
    ['오늘 3일 전', []],
    ['3일 전', []],
    // 추가
    ['출장 다음날 오전 10시', [{ query: '출장', offset: 'P1D' }]],
    ['면접 당일 아침', [{ query: '면접', offset: 'P0D' }]],
    ['회의 30분 전', [{ query: '회의', offset: '-PT30M' }]],
    ['회의 1시간 반 후', [{ query: '회의', offset: 'PT1H30M' }]],
    ['발표 1달 전', []],
    ['그 다음 날', []],
    ['금요일 2일 뒤', []],
    ['3시 1시간 전', []],
    ['추석 전날', []],
  ] as [string, { query: string; offset: string }[]][])('%s', (text, expected) => {
    expect(anchors(text)).toEqual(expected);
  });

  it('span은 명사부터 기간 끝까지, reason은 rule:anchor.*', () => {
    const [p] = extractAnchor({ text: '분기 발표 2주 전', corrections: [] }, ctx);
    expect(p).toMatchObject({ span: [0, 10], reason: 'rule:anchor.offset' });
  });
});