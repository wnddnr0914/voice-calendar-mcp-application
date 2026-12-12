import { expect,it } from 'vitest';
import { recur } from '../../src/recur';
import type { Recurrence } from '../../src/contracts';

const start = '2026-12-17T09:00:00+09:00';
const weekly:Recurrence = {freq:'weekly', interval:2, by_weekday:['TH'], until:'2027-03-31'};
const skip = ['2026-12-31'];
function round(r:Recurrence, first:string, excluded:string[]=[], allDay=false) {
  const lines = recur.toGoogle(r,first,excluded,allDay);
  expect(recur.fromGoogle(lines,first)).toEqual({recurrence:r,skip_dates:excluded});
  return lines;
}
it('격주 목요일, 포함 종료일과 제외일',()=>{
  const rule = 'RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TH;UNTIL=20270331T145959Z';
  expect(round(weekly,start)).toEqual([rule]);
  expect(round(weekly,start,skip)).toEqual([rule,'EXDATE;TZID=Asia/Seoul:20261231T090000']);
  expect(recur.expand(weekly,start)).toEqual(['2026-12-17','2026-12-31','2027-01-14','2027-01-28','2027-02-11','2027-02-25','2027-03-11','2027-03-25'].map(d=>d+start.slice(10)));
  expect(recur.count(weekly,start)).toBe(8);
  expect(recur.count(weekly,start,skip)).toBe(7);
  expect(recur.last(weekly,start)).toBe('2027-03-25');
  expect(recur.fromGoogle(['RRULE:FREQ=WEEKLY;WKST=SU;BYDAY=TH;INTERVAL=2;UNTIL=20270331T145959Z'],start)?.recurrence).toEqual(weekly);
  expect(recur.fromGoogle(['RRULE:FREQ=YEARLY;BYMONTH=3'],start)).toBeNull();
});
it('마지막 금요일과 31일 없는 달',()=>{
  const fri:Recurrence={freq:'monthly',by_set_pos:-1,by_weekday:['FR'],count:3};
  const last:Recurrence={freq:'monthly',by_month_day:31,count:3};
  const a='2026-12-25T10:00:00+09:00', b='2027-01-31T10:00:00+09:00';
  expect(round(fri,a)).toEqual(['RRULE:FREQ=MONTHLY;BYDAY=-1FR;COUNT=3']);
  round(last,b);
  expect(recur.expand(fri,a).map(t=>t.slice(0,10))).toEqual(['2026-12-25','2027-01-29','2027-02-26']);
  expect(recur.expand(last,b).map(t=>t.slice(0,10))).toEqual(['2027-01-31','2027-03-31','2027-05-31']);
});
it('여러 요일, 끝 없는 반복, 종일과 시작일 불일치',()=>{
  const r:Recurrence={freq:'weekly',by_weekday:['MO','WE','FR'],until:'2026-12-25'};
  const mon='2026-12-14T21:00:00+09:00';
  round(r,mon);
  expect(recur.expand(r,mon).map(t=>t.slice(8,10))).toEqual(['14','16','18','21','23','25']);
  expect(recur.count(r,mon)).toBe(6);
  const day='2026-12-25T00:00:00+09:00';
  for (const freq of ['daily','yearly'] as const) {
    expect(round({freq},day,[],true)).toEqual(['RRULE:FREQ='+freq.toUpperCase()]);
    expect(recur.expand({freq},day)).toHaveLength(12);
    expect(recur.count({freq},day)).toBeNull();
    expect(recur.last({freq},day)).toBeNull();
  }
  const tu:Recurrence={freq:'weekly',by_weekday:['TU'],until:'2027-01-31'};
  expect(round(tu,day,['2027-01-05'],true)).toEqual(['RRULE:FREQ=WEEKLY;BYDAY=TU;UNTIL=20270131','EXDATE;VALUE=DATE:20270105']);
  expect(recur.expand(tu,day)[0]).toBe('2026-12-29T00:00:00+09:00');
});
