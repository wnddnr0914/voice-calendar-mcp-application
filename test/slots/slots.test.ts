import { expect, it } from 'vitest';
import { DEFAULT_RULES, type CalEvent, type FreeSlotsQuery } from '../../src/contracts';
import { freeSlots } from '../../src/slots';

const at = (t:string, day=15) => '2026-12-' + day + 'T' + t + ':00+09:00';
const base = { day_events:[], rules:DEFAULT_RULES, duration_min:60, from:at('00:00'), to:at('00:00',16), not_before:at('09:00',12) };
const slots = (p:Partial<FreeSlotsQuery> = {}) => freeSlots({...base,...p}).map(s=>s.slice(11,16));
const event = (start:string,end:string,location:string):CalEvent => ({
  id:location, title:location, start:at(start), end:at(end), location, untrusted:true, all_day:false,event_type:'default',
});
it('근무, 집중, 점심, 현재 시각 올림',()=>{
  expect(slots()).toEqual(['09:00','10:00','11:00']);
  expect(slots({rules:{...DEFAULT_RULES,focus_blocks:[{weekday:'TU',start:'09:00',end:'12:00'}]}})).toEqual(['13:00','14:00','15:00']);
  expect(slots({not_before:at('13:10')})).toEqual(['13:30','14:30','15:30']);
});
it('이웃 이동 시간과 완충 시간',()=>{
  const day_events = [event('10:00','11:00','본사'), event('14:00','15:00','강남')];
  expect(slots({day_events})).toEqual(['15:30','16:30']);
  expect(slots({day_events, location:'판교',travel_min:(a,b)=>[a,b].includes('본사') ? 50 : 40})).toEqual(['16:00','17:00']);
});
it('종일 부재와 일반 일정 구별, 주말만 포함한 범위',()=>{
  const full = {...event('00:00','23:59','집'),all_day:true};
  expect(slots({day_events:[full]})).toEqual(slots());
  expect(slots({day_events:[{...full,event_type:'outOfOffice'}]})).toEqual([]);
  expect(slots({from:at('00:00',19), to:at('00:00',21)})).toEqual(['10:00','11:00','13:00']);
  expect(slots({from:at('17:30',18), to:at('00:00',21)})).toEqual([]);
});
