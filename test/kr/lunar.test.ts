// A3 음력 변환 테스트 (D-34). 기대값은 널리 알려진 날짜(설날·추석)
// 명세 정정: docs/wp/A3.md의 2027·2028 설날(02-06, 01-26)은 중국 춘절 날짜다. 한국천문연구원·월력요항 기준
// 한국 설날은 2027-02-07(일), 2028-01-27(목)이다(서울 기준 합삭 시각 차이). 라이브러리 값이 맞다.
import { describe, expect, it } from 'vitest';
import { createLunar } from '../../src/kr/lunar';

const lunar = createLunar();

describe('toSolar', () => {
  it.each([
    [2026, 1, 1, false, '2026-02-17'],
    [2027, 1, 1, false, '2027-02-07'],
    [2028, 1, 1, false, '2028-01-27'],
    [2026, 8, 15, false, '2026-09-25'],
    [2027, 8, 15, false, '2027-09-15'],
    [2024, 2, 1, true, null], // 2024년엔 윤2월이 없음
    [2051, 1, 1, false, null], // 범위 밖
    [2026, 13, 1, false, null],
    [2026, 1, 31, false, null],
    [2026, 1, 0, false, null],
  ] as [number, number, number, boolean, string | null][])('toSolar(%i, %i, %i, %s) → %s', (y, m, d, leap, expected) => {
    expect(lunar.toSolar(y, m, d, leap)).toBe(expected);
  });

  it('2023년 윤2월 1일은 값이 있고 평2월 1일과 다르다', () => {
    const leap = lunar.toSolar(2023, 2, 1, true);
    const normal = lunar.toSolar(2023, 2, 1, false);
    expect(leap).toMatch(/^2023-\d{2}-\d{2}$/);
    expect(leap).not.toBe(normal);
    expect(lunar.toLunar(leap as string)).toEqual({ year: 2023, month: 2, day: 1, leap: true });
  });

  it('29일까지인 달의 30일은 null(말일 보정은 T4가 한다)', () => {
    // 1~12월 중 29일까지인 달을 하나 찾는다: 29일은 있고 30일은 없다
    const short = Array.from({ length: 12 }, (_, i) => i + 1).find((m) => lunar.toSolar(2027, m, 30, false) === null);
    expect(short).toBeDefined();
    expect(lunar.toSolar(2027, short as number, 29, false)).not.toBeNull();
  });

  it('2050년은 변환되고 maxYear = 2050', () => {
    expect(lunar.maxYear).toBe(2050);
    expect(lunar.toSolar(2050, 1, 1, false)).toMatch(/^2050-/);
  });
});

describe('toLunar', () => {
  it("toLunar('2027-02-07') → 2027년 1월 1일 (명세의 02-06은 음력 2026년 12월 30일)", () => {
    expect(lunar.toLunar('2027-02-07')).toEqual({ year: 2027, month: 1, day: 1, leap: false });
    expect(lunar.toLunar('2027-02-06')).toEqual({ year: 2026, month: 12, day: 30, leap: false });
  });
  it('추석 왕복', () => {
    expect(lunar.toLunar('2026-09-25')).toEqual({ year: 2026, month: 8, day: 15, leap: false });
  });
  it('형식이 틀리면 null', () => {
    expect(lunar.toLunar('2026/09/25')).toBeNull();
    expect(lunar.toLunar('2026-02-30')).toBeNull();
  });
  it('한 해 동안 양력 → 음력 → 양력 왕복이 같다', () => {
    for (let i = 0; i < 365; i += 7) {
      const date = new Date(Date.UTC(2027, 0, 1) + i * 86_400_000).toISOString().slice(0, 10);
      const l = lunar.toLunar(date);
      expect(l).not.toBeNull();
      expect(lunar.toSolar(l!.year, l!.month, l!.day, l!.leap)).toBe(date);
    }
  });
});
