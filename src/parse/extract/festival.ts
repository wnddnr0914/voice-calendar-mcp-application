/**
 * P6 명절·음력 추출기. 명세: docs/wp/P6.md, 결정: D-34(음력)
 * 입력은 P1이 정규화한 문장(Normalized.text)이다. 음력 변환은 ctx.lunar(LunarPort)로만 한다.
 */
import type { Extractor, IsoDate, LunarPort, Part } from '../../contracts';

const DAY_MS = 86_400_000;
const SEOUL_OFFSET_MS = 9 * 3_600_000;

const addDays = (date: IsoDate, n: number): IsoDate =>
  new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

const FESTIVALS: Record<string, { name: string; month: number; day: number }> = {
  설날: { name: 'seollal', month: 1, day: 1 },
  설: { name: 'seollal', month: 1, day: 1 },
  추석: { name: 'chuseok', month: 8, day: 15 },
  '정월 대보름': { name: 'daeboreum', month: 1, day: 15 },
  정월대보름: { name: 'daeboreum', month: 1, day: 15 },
  대보름: { name: 'daeboreum', month: 1, day: 15 },
  단오: { name: 'dano', month: 5, day: 5 },
  칠석: { name: 'chilseok', month: 7, day: 7 },
  부처님오신날: { name: 'buddha', month: 4, day: 8 },
  '부처님 오신 날': { name: 'buddha', month: 4, day: 8 },
  석가탄신일: { name: 'buddha', month: 4, day: 8 },
};

// 양력 날짜가 고정된 공휴일·기념일 이름. 대체 공휴일이나 연휴 기간은 HolidayPort가 맡는다.
const SOLAR_HOLIDAYS: Record<string, { name: string; month: number; day: number }> = {
  신정: { name: 'new_year', month: 1, day: 1 },
  '새해 첫날': { name: 'new_year', month: 1, day: 1 },
  노동절: { name: 'labor_day', month: 5, day: 1 },
  '근로자의 날': { name: 'labor_day', month: 5, day: 1 },
  어버이날: { name: 'parents_day', month: 5, day: 8 },
  '스승의 날': { name: 'teachers_day', month: 5, day: 15 },
  제헌절: { name: 'constitution_day', month: 7, day: 17 },
  삼일절: { name: 'independence_movement', month: 3, day: 1 },
  '3·1절': { name: 'independence_movement', month: 3, day: 1 },
  어린이날: { name: 'childrens_day', month: 5, day: 5 },
  현충일: { name: 'memorial_day', month: 6, day: 6 },
  광복절: { name: 'liberation_day', month: 8, day: 15 },
  개천절: { name: 'national_foundation', month: 10, day: 3 },
  한글날: { name: 'hangul_day', month: 10, day: 9 },
  성탄절: { name: 'christmas', month: 12, day: 25 },
  기독탄신일: { name: 'christmas', month: 12, day: 25 },
  크리스마스: { name: 'christmas', month: 12, day: 25 },
  크리스마스이브: { name: 'christmas_eve', month: 12, day: 24 },
  '크리스마스 이브': { name: 'christmas_eve', month: 12, day: 24 },
};

const festivalNames = [...Object.keys(FESTIVALS), ...Object.keys(SOLAR_HOLIDAYS)].sort((a, b) => b.length - a.length);
const festivalNameSet = new Set(festivalNames);

/** 역산 추출기에서 캘린더 일정 제목과 명절 이름을 구분한다. */
export const isFestivalName = (word: string): boolean => festivalNameSet.has(word);

/** 명절 낱말 뒤에 다른 글자가 붙으면 명절이 아니다. */
const FESTIVAL_RE = new RegExp(
  '(?<![가-힣])(?:(\\d{4})년 ?)?(' + festivalNames.join('|') +
    ')(?=$|[^가-힣]|에|엔|은|는|도|이(?=$|[^가-힣]|나|고|라|랑|며|다|야)|때|날|연휴|까지|부터|로)(?: ?(전날|다음 ?날|당일)| (\\d{1,2}) ?일 ?(전|뒤|후))?',
  'g',
);
/** `음력 3월 15일`, `음력 윤 4월 1일`, `음력 2027년 3월 15일` */
const LUNAR_RE = /음력 ?(?:(\d{4})년 ?)?(윤 ?)?(\d{1,2})월 ?(\d{1,2})일/g;

/** 음력 날짜를 양력으로. 연도가 없으면 오늘 이후 처음 오는 날 */
function nextSolar(lunar: LunarPort, today: IsoDate, month: number, day: number, leap: boolean, year?: number): IsoDate | null {
  if (year !== undefined) return year <= lunar.maxYear ? lunar.toSolar(year, month, day, leap) : null;
  const thisYear = Number(today.slice(0, 4));
  // 음력 연말(11~12월)은 다음 양력 해에 걸리므로 지난해부터 본다
  for (let y = thisYear - 1; y <= thisYear + 2 && y <= lunar.maxYear; y++) {
    const solar = lunar.toSolar(y, month, day, leap);
    if (solar && solar >= today) return solar;
  }
  return null;
}

function fixedDate(month: number, day: number, from: IsoDate, year?: number): IsoDate {
  const label = String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0');
  if (year !== undefined) return String(year).padStart(4, '0') + '-' + label;
  const currentYear = Number(from.slice(0, 4));
  const thisYear = currentYear + '-' + label;
  return thisYear >= from ? thisYear : (currentYear + 1) + '-' + label;
}

/** 명절·고정 양력 기념일은 날짜 조각으로, 음력 날짜는 lunar 조각으로 낸다. */
export const extractFestival: Extractor = (n, ctx) => {
  const text = n.text;
  const today = new Date(Date.parse(ctx.now) + SEOUL_OFFSET_MS).toISOString().slice(0, 10);
  const parts: Part[] = [];

  for (const m of text.matchAll(FESTIVAL_RE)) {
    const name = m[2] ?? '';
    const fixed = SOLAR_HOLIDAYS[name];
    const fest = fixed ?? FESTIVALS[name];
    if (!fest) continue;
    let shift = 0;
    let rule = fest.name;
    if (m[3]) {
      shift = m[3] === '전날' ? -1 : m[3] === '당일' ? 0 : 1;
      rule += m[3] === '전날' ? '.eve' : m[3] === '당일' ? '' : '.next_day';
    } else if (m[4]) {
      shift = Number(m[4]) * (m[5] === '전' ? -1 : 1);
      rule += '.offset';
    }
    const year = m[1] ? Number(m[1]) : undefined;
    const from = addDays(today, -shift);
    const base = fixed
      ? fixedDate(fest.month, fest.day, from, year)
      : nextSolar(ctx.lunar, from, fest.month, fest.day, false, year);
    if (!base) continue;
    parts.push({
      kind: 'date',
      dates: [addDays(base, shift)],
      span: [m.index, m.index + m[0].length],
      reason: `rule:festival.${rule}`,
    });
  }

  for (const m of text.matchAll(LUNAR_RE)) {
    const month = Number(m[3]);
    const day = Number(m[4]);
    const leap = m[2] !== undefined;
    if (month < 1 || month > 12 || day < 1 || day > 30) continue;
    const solar = nextSolar(ctx.lunar, today, month, day, leap, m[1] ? Number(m[1]) : undefined);
    if (!solar) continue;
    parts.push({
      kind: 'lunar',
      month,
      day,
      leap,
      dates: [solar],
      span: [m.index, m.index + m[0].length],
      reason: 'rule:festival.lunar',
    });
  }

  return parts.sort((a, b) => a.span[0] - b.span[0]);
};