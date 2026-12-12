/**
 * A3 음력 변환. 명세: docs/wp/A3.md, 결정: D-34
 * korean-lunar-calendar(한국천문연구원 기준, 네트워크 불필요)를 감싼다. 판단 없이 변환만 하고 실패는 null로 돌려준다.
 */
import KoreanLunarCalendar from 'korean-lunar-calendar';
import type { IsoDate, LunarPort } from '../contracts';

const MAX_YEAR = 2050;
const MIN_YEAR = 1000;

const pad = (n: number): string => String(n).padStart(2, '0');

/** korean-lunar-calendar를 감싼 LunarPort. 범위 밖·없는 윤달·없는 30일은 null */
export function createLunar(): LunarPort {
  return {
    maxYear: MAX_YEAR,

    toSolar(year, month, day, leap) {
      if (![year, month, day].every(Number.isInteger)) return null;
      if (year < MIN_YEAR || year > MAX_YEAR || month < 1 || month > 12 || day < 1 || day > 30) return null;
      // 상태를 가진 객체라 호출마다 새로 만든다
      const cal = new KoreanLunarCalendar();
      if (!cal.setLunarDate(year, month, day, leap)) return null;
      // 라이브러리가 없는 윤달을 평달로, 없는 30일을 다른 날로 조용히 바꾸지 않았는지 되돌려 확인한다
      const back = cal.getLunarCalendar();
      if (back.year !== year || back.month !== month || back.day !== day || (back.intercalation ?? false) !== leap) return null;
      const s = cal.getSolarCalendar();
      if (!s.year || !s.month || !s.day) return null;
      return `${s.year}-${pad(s.month)}-${pad(s.day)}`;
    },

    toLunar(date: IsoDate) {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
      if (!m) return null;
      const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
      const cal = new KoreanLunarCalendar();
      if (!cal.setSolarDate(year, month, day)) return null;
      const l = cal.getLunarCalendar();
      if (!l.year || !l.month || !l.day || l.year > MAX_YEAR) return null;
      return { year: l.year, month: l.month, day: l.day, leap: l.intercalation ?? false };
    },
  };
}
