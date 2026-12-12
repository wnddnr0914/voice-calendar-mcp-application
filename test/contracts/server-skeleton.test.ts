// C0 골격 테스트: 도구 10개가 등록되고, 스텁은 E_NOT_IMPLEMENTED를 돌려준다
import { describe, expect, it } from 'vitest';
import { TOOL_NAMES } from '../../src/contracts';
import { TOOLS } from '../../src/tools';
import { TOOL_DESCRIPTIONS } from '../../src/tool-descriptions';

describe('도구 등록 목록', () => {
  it('TOOL_NAMES와 같은 순서로 10개', () => {
    expect(TOOLS.map((t) => t.name)).toEqual([...TOOL_NAMES]);
  });
  it('모든 도구에 설명이 있다', () => {
    for (const name of TOOL_NAMES) expect(TOOL_DESCRIPTIONS[name].length).toBeGreaterThan(10);
  });
  it('캘린더에 쓰는 도구는 confirm과 undo_last뿐이다', () => {
    const writers = TOOLS.filter((t) => t.annotations.destructiveHint).map((t) => t.name);
    expect(writers).toEqual(['confirm', 'undo_last']);
  });
});
