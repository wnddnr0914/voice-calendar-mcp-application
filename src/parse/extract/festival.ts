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
};

/** `2028년 추석 전날`, `설 3일 전`. 명절 낱말 뒤에 다른 글자가 붙으면(`설명`) 명절이 아니다 */
const FESTIVAL_RE =
  /(?<![가-힣])(?:(\d{4})년 ?)?(설날|정월 ?대보름|대보름|추석|단오|설)(?=$|[^가-힣]|에|엔|은|는|도|이|때|날|연휴|까지|부터|로)(?: ?(전날|다음 ?날|당일)| (\d{1,2}) ?일 ?(전|뒤|후))?/g;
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

/** 명절(`추석 전날`)을 date 조각으로, 음력 날짜(`음력 3월 15일`)를 lunar 조각으로 낸다 */
export const extractFestival: Extractor = (n, ctx) => {
  const text = n.text;
  const today = new Date(Date.parse(ctx.now) + SEOUL_OFFSET_MS).toISOString().slice(0, 10);
  const parts: Part[] = [];

  for (const m of text.matchAll(FESTIVAL_RE)) {
    const fest = FESTIVALS[m[2] as string];
    if (!fest) continue;
    const base = nextSolar(ctx.lunar, today, fest.month, fest.day, false, m[1] ? Number(m[1]) : undefined);
    if (!base) continue;
    let shift = 0;
    let rule = fest.name;
    if (m[3]) {
      shift = m[3] === '전날' ? -1 : m[3] === '당일' ? 0 : 1;
      rule += m[3] === '전날' ? '.eve' : m[3] === '당일' ? '' : '.next_day';
    } else if (m[4]) {
      shift = Number(m[4]) * (m[5] === '전' ? -1 : 1);
      rule += '.offset';
    }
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
