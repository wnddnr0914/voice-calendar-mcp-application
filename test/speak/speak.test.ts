import { expect, it } from 'vitest';
import { ISSUE_CODES, ISSUE_SEVERITY, type Issue, type IssueCode, type CalEvent } from '../../src/contracts';
import { speak as s, josa } from '../../src/speak';

const e: CalEvent = { id:'a', title:'주간 회의', start:'2026-12-17T10:00:00+09:00', end:'2026-12-17T11:00:00+09:00',
  all_day:false, event_type:'default', untrusted:true };
const problem = (code: IssueCode, data: Issue['data'] = {}): Issue => ({
  code, severity: ISSUE_SEVERITY[code], data, detail:'', candidates:['2026-12-15','2026-12-16'],
});
function check(actual:string, expected:string) {
  expect(actual).toBe(expected);
  expect(actual).not.toMatch(/\d{4}-\d\d-\d\d|T\d\d:|\b(1[3-9]|2[0-3]):\d\d\b|[*#`_[\]()]|\p{Extended_Pictographic}/u);
}
it('조사, 날짜, 시각, 길이', () => {
  expect(['판교 미팅','디자인 리뷰','1대1','회의실 3','L','M','N'].map(x=>josa(x,'을/를'))).toEqual(['을','를','을','을','을','을','을']);
  expect(['서울','강남'].map(x=>josa(x,'으로/로'))).toEqual(['로','으로']);
  check(s.date('2026-12-15'),'12월 15일 화요일');
  check(s.date('2028-01-03',{with_year:true}),'2028년 1월 3일 월요일');
  check(['15:00','09:30','14:10','12:00','12:30','00:00'].map(s.time).join(','),'오후 3시,오전 9시 반,오후 2시 10분,낮 12시,낮 12시 반,밤 12시');
  check([30,45,60,90,120,150,180,240,75,300].map(s.duration).join(','),'30분,45분,한 시간,한 시간 반,두 시간,두 시간 반,세 시간,네 시간,1시간 15분,5시간');
});
it('일정과 반복, 역산과 음력', () => {
  check(s.event({title:'민준 님과 미팅',location:'판교',start:'2026-12-15T15:00:00+09:00',end:'2026-12-15T16:00:00+09:00'}),'12월 15일 화요일 오후 3시부터 한 시간, 민준 님과 미팅, 장소는 판교');
  check(s.event({...e,title:'연차',all_day:true,start:'2026-12-18T00:00:00+09:00'}),'12월 18일 금요일 하루 종일, 연차');
  check(s.recurrence({...e,start:'2026-12-17T09:00:00+09:00',recurrence:{freq:'weekly',interval:2,by_weekday:['TH']}},{count:8,last:'2027-03-25'}),'12월 17일 목요일부터 2주마다 목요일 오전 9시, 3월 25일까지 모두 8번');
  check(s.recurrence({...e,recurrence:{freq:'weekly',by_weekday:['TH']}},{count:null,last:null}),'12월 17일 목요일부터 매주 목요일 오전 10시, 끝나는 날 없이');
  check(s.anchored({...e,title:'분기 발표',start:'2027-01-21T14:00:00+09:00'},'-P14D',{title:'발표 리허설',start:'2027-01-07T14:00:00+09:00',end:'2027-01-07T15:00:00+09:00'}),"'분기 발표'가 1월 21일 목요일 오후 2시예요. 2주 전인 1월 7일 목요일 오후 2시부터 한 시간, 발표 리허설");
  check(s.lunarSeries('엄마 생신',Array.from({length:10},(_,i)=> (2027+i)+'-04-21')),'엄마 생신, 다음은 양력 4월 21일 수요일이고 2036년까지 해마다 10번');
  check(s.change(e,{...e,start:e.end,end:'2026-12-17T12:00:00+09:00'}),'12월 17일 목요일 오전 10시 주간 회의를 오전 11시로');
});
it('목록, 설정과 완료', () => {
  check(s.list([],0),'일정이 없어요.');
  check(s.list([{...e,start:'14:00',title:'디자인 리뷰'},{...e,start:'16:30',title:'1대1 면담'}],2,'오후 일정'),'오후 일정은 두 개예요. 오후 2시 디자인 리뷰, 오후 4시 반 1대1 면담.');
  check(s.list([e,e,e,e],6),'일정은 여섯 개예요. 오전 10시 주간 회의, 오전 10시 주간 회의, 오전 10시 주간 회의. 세 개 더 있어요. 들을까요?');
  const now = '2026-12-12T15:00:00+09:00';
  check(s.today(now,true),'오늘은 12월 12일 토요일, 오후 3시예요.');
  check(s.today(now,false),s.today(now,true)+' 아직 일정 비서 설정을 안 하셨어요. 지금 할까요?');
  check(s.rulesChanged({buffer_min:10}),'회의 사이 간격을 10분으로 바꿨어요.');
  check((['create','update','delete'] as const).map(s.done).join(' '),'등록했어요. 바꿨어요. 지웠어요.');
  check((['create','update','delete','rules'] as const).map(kind=>s.undone({kind,summary:'판교 미팅'})).join(' '),
    "방금 등록한 '판교 미팅'을 지웠어요. 방금 바꾼 '판교 미팅'을 원래대로 돌렸어요. 방금 지운 '판교 미팅'을 다시 넣었어요. 방금 바꾼 설정을 원래대로 돌렸어요.");
  check(s.error('E_AUTH'),'캘린더 연결이 끊겼어요. 커넥터를 다시 연결해 주세요.');
});
it('24개 이슈와 날짜 이견, 질문 우선순위', () => {
  const data = {stated_day:15, actual_weekday:'TU',query:'회의',matches:[e,e],date:'2026-12-15',max_year:2050,ampm:'pm',
    name:'성탄절',dates:['2026-12-25'],title:'연차',start:e.start,count:2,kinds:['work_hours','lunch','focus'],
    side:'before',gap_min:3,minutes:20,mode:'car',from_name:'본사'};
  const expected = ['끝나는 시각이 이상해요. 몇 시간짜리 일정인가요?','이미 지난 시간이에요. 언제로 할까요?',
    '15일은 화요일이에요. 15일 화요일과 16일 수요일 중 어느 날인가요?','12월 15일 화요일과 12월 16일 수요일 중 어느 날인가요?',
    "'회의' 일정을 찾지 못했어요. 날짜를 알려 주세요.","'회의' 일정이 2개예요. 12월 17일 목요일 오전 10시 주간 회의, 12월 17일 목요일 오전 10시 주간 회의 중 어느 쪽인가요?",
    "12월 15일 화요일에 '회의' 일정을 찾지 못했어요. 다른 날인가요?",'화요일 회의가 2개예요. 오전 10시 주간 회의와 오전 10시 주간 회의 중 어느 쪽인가요?',
    '반복 일정이에요. 이번만, 이후 전부, 전체 중 어떻게 할까요?','음력은 2050년까지만 바꿀 수 있어요. 그때까지만 등록할까요?',
    '오전 오후를 말씀하지 않아서 오후로 했어요.','그날은 성탄절이에요.','그중 12월 25일은 공휴일이에요.','끝나는 날 없이 계속 반복돼요.',
    '그날은 연차로 잡혀 있어요.','같은 시간에 오전 10시 연차가 있어요. 다른 회차도 1번 겹쳐요.',
    '근무 시간 밖이에요. 점심시간과 겹쳐요. 집중 시간과 겹쳐요.','그날 회의가 이미 2개예요.',
    '바로 앞 일정과 3분밖에 안 떨어져 있어요.','바로 앞이 본사 일정이라 차로 약 20분 걸려요.','','','',''];
  ISSUE_CODES.forEach((code,i)=>check(s.issue(problem(code,data)),expected[i]!));
  check(s.issue(problem('HOLIDAY',{failed:true})),'공휴일 여부는 확인하지 못했어요.');
  check(s.issue(problem('PAST_TIME',{suggested:'2026-12-22'})),'이미 지난 시간이에요. 다음 주 화요일인 12월 22일로 할까요?');
  for (const [reason,text] of Object.entries({ampm:'오전 3시인가요, 오후 3시인가요?',same_weekday:'오늘인가요, 다음 주 수요일인가요?',
    mismatch:'말씀하신 날짜가 12월 15일 화요일로 들렸어요. 맞나요?',week_start:'다음 주를 월요일부터 세면 12월 15일 화요일, 일요일부터 세면 12월 16일 수요일이에요. 어느 날인가요?'})) {
    check(s.issue(problem('PARSER_DISAGREE',{reason,hour:3})),text);
  }
  check(s.blocked([problem('PAST_TIME'),problem('INVALID_RANGE')]),expected[1]!);
  const gap = {...problem('NO_BUFFER',data),alternatives:[e.start]};
  check(s.confirm('update','회의',[gap]),'회의. '+expected[18]+' 오전 10시로 할까요, 그대로 바꿀까요?');
  check(s.confirm('create','회의',[gap,problem('RECURRENCE_HOLIDAY',data)]),'회의. '+expected[18]+' '+expected[12]+' 공휴일도 그대로 둘까요, 빼고 등록할까요?');
});
