import { WEEKDAY_KO, type EventDraft, type Issue, type Rules, type Speak, type Weekday } from '../contracts';

const clean = (s: string) => s.replace(/[\r\n]+/g, ' ');
const nums = ['영','한','두','세','네','다섯','여섯','일곱','여덟','아홉','열'];
const amount = (n: number) => (nums[n] ?? n) + ' 개';
const weekday = (d: string) => '일월화수목금토'[new Date(d.slice(0,10) + 'T00:00:00Z').getUTCDay()] + '요일';
const md = (d: string) => Number(d.slice(5,7)) + '월 ' + Number(d.slice(8,10)) + '일';
const date: Speak['date'] = (d, opts) => (opts?.with_year ? d.slice(0,4) + '년 ' : '') + md(d) + ' ' + weekday(d);

/** 마지막 글자의 받침과 ㄹ 예외에 맞는 조사를 고른다. */
export function josa(word: string, pair: string) {
  const c = word.trim().slice(-1).toUpperCase();
  const jong = /[가-힣]/.test(c) ? (c.charCodeAt(0) - 44032) % 28 :
    /[178L]/.test(c) ? 8 : /[036MN]/.test(c) ? 1 : 0;
  return pair.split('/')[jong && !(pair === '으로/로' && jong === 8) ? 0 : 1]!;
}
function time(value: string) {
  const t = value.includes('T') ? value.slice(11,16) : value;
  const h = Number(t.slice(0,2)), m = Number(t.slice(3,5));
  const prefix = h === 0 ? '밤' : h === 12 ? '낮' : h < 12 ? '오전' : '오후';
  return `${prefix} ${h % 12 || 12}시` + (m === 30 ? ' 반' : m ? ` ${m}분` : '');
}
function duration(n: number) {
  const h = Math.floor(n / 60), m = n % 60;
  if (!h) return m + '분';
  if (h <= 4 && (!m || m === 30)) return nums[h] + ' 시간' + (m ? ' 반' : '');
  return h + '시간' + (m ? ' ' + m + '분' : '');
}
const lengthOf = (e: EventDraft) => duration((Date.parse(e.end) - Date.parse(e.start)) / 60000);
const at = (e: Pick<EventDraft,'start'|'all_day'>) => e.all_day ? '하루 종일' : time(e.start);
const event: Speak['event'] = (e, opts) =>
  date(e.start, opts) + ' ' + at(e) + (e.all_day ? '' : '부터 ' + lengthOf(e)) +
  ', ' + clean(e.title) + (e.location ? ', 장소는 ' + clean(e.location) : '');

function offsetText(offset: string) {
  const parts = [...offset.matchAll(/(\d+)([YMWDH])/g)].map(([,n,u]) => {
    if (u === 'D' && Number(n) % 7 === 0) return Number(n) / 7 + '주';
    return n + ({ Y:'년', M:offset.includes('T') ? '분' : '개월', W:'주', D:'일', H:'시간' }[u!] ?? '');
  });
  return parts.join(' ') + (offset.startsWith('-') ? ' 전인 ' : ' 후인 ');
}
const labels: Record<keyof Rules,string> = {
  timezone:'시간대', buffer_min:'회의 사이 간격', work_hours:'근무 시간', lunch:'점심시간',
  focus_blocks:'집중 시간', max_meetings_per_day:'하루 회의 수', week_start:'주 시작 요일', travel:'이동 수단',
  default_duration_min:'기본 일정 길이', places:'자주 가는 장소', aliases:'이름 고쳐 듣기',
  time_words:'시간대 단어', ampm_default:'오전·오후 추정', vacation_keywords:'휴가 단어',
};
function ruleText(p: Partial<Rules>, key: keyof Rules) {
  const label = labels[key];
  let value = '';
  if (key === 'buffer_min') value = p.buffer_min + '분';
  if (key === 'default_duration_min') value = duration(p.default_duration_min!);
  if (key === 'max_meetings_per_day') value = p[key] + '개';
  if (key === 'week_start') value = p[key] === 'sunday' ? '일요일' : '월요일';
  if (key === 'travel') value = p.travel?.mode === 'car' ? '차' : '대중교통';
  if (key === 'work_hours' || key === 'lunch') value = time(p[key]!.start) + '부터 ' + time(p[key]!.end);
  return label + josa(label,'을/를') + (value ? ' ' + value + josa(value,'으로/로') : '');
}

/**
 * 같은 날 시각 고르기(V1 PARSER_DISAGREE reason 'time').
 * V1은 data = {reason, date, times}, candidates = ['YYYY-MM-DDTHH:mm', …]로 준다. data가 없으면 candidates로 읽는다.
 * 날짜는 한 번만 읽고 시각은 하나도 빼지 않는다(고를 수 없는 선택지가 생기면 안 되므로 목록 3개 제한을 두지 않음).
 */
function timeChoice(i: Issue): string | null {
  const d = i.data ?? {};
  const listed = Array.isArray(d.times) ? (d.times as unknown[]).filter((t): t is string => typeof t === 'string' && /^\d{2}:\d{2}$/.test(t)) : [];
  const fromCandidates = (i.candidates ?? []).filter((c) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(c)).map((c) => c.slice(11, 16));
  const times = [...new Set(listed.length ? listed : fromCandidates)];
  const day = typeof d.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.date) ? d.date : i.candidates?.find((c) => /^\d{4}-\d{2}-\d{2}/.test(c))?.slice(0, 10);
  if (!day || times.length < 2) return null;
  const spoken = times.map(time);
  if (spoken.length === 2) return `${date(day)} ${spoken[0]}인가요, ${spoken[1]}인가요?`;
  return `${date(day)} ${spoken.slice(0, -1).join(', ')}, ${spoken.at(-1)} 중 언제인가요?`;
}

function issue(i: Issue): string {
  const d = i.data ?? {};
  const [a = '', b = ''] = i.candidates ?? [];
  const query = clean(String(d.query ?? ''));
  const when = (v: string) => date(v) + (v.includes('T') ? ' ' + time(v) : '');
  const matches = (d.matches ?? []) as { start: string; title: string }[];
  const n = i.candidates?.length || matches.length;
  const before = d.side === 'before';
  const side = before ? '앞' : '뒤';
  const title = clean(String(d.title ?? ''));
  switch (i.code) {
    case 'INVALID_RANGE': return '끝나는 시각이 이상해요. 몇 시간짜리 일정인가요?';
    case 'PAST_TIME': return d.suggested ? `이미 지난 시간이에요. 다음 주 ${weekday(String(d.suggested))}인 ${md(String(d.suggested))}로 할까요?` :
      '이미 지난 시간이에요. 언제로 할까요?';
    case 'WEEKDAY_MISMATCH': {
      const day = WEEKDAY_KO[d.actual_weekday as Weekday] + '요일';
      return `${d.stated_day}일은 ${day}이에요. ${d.stated_day}일 ${day}과 ${Number(b.slice(8,10))}일 ${weekday(b)} 중 어느 날인가요?`;
    }
    case 'PARSER_DISAGREE':
      if (d.date_required) return '날짜와 시각을 함께 말씀해 주세요.';
      if (d.lunar_required) return '매년 음력으로 등록하려면 음력 몇 월 며칠인지 알려 주세요.';
      if (d.reason === 'other' && a.includes('T') && b.includes('T') && a.slice(11) !== b.slice(11)) {
        return `${when(a)}인가요, ${when(b)}인가요?`;
      }
      switch (d.reason) {
        case 'month_end': return '매달 마지막 날 반복은 지원하지 않아요. 이번 달만 등록할까요?';
        case 'week_start': return `다음 주를 월요일부터 세면 ${date(a)}, 일요일부터 세면 ${date(b)}이에요. 어느 날인가요?`;
        case 'same_weekday': return `오늘인가요, 다음 주 ${weekday(b || a)}인가요?`;
        case 'ampm': return `오전 ${d.hour}시인가요, 오후 ${d.hour}시인가요?`;
        case 'time': return timeChoice(i) ?? '몇 시로 할까요?';
        case 'mismatch': return `말씀하신 날짜가 ${when(a)}${josa(when(a),'으로/로')} 들렸어요. 맞나요?`;
        default: return `${date(a)}과 ${date(b)} 중 어느 날인가요?`;
      }
    case 'ANCHOR_NOT_FOUND': return `'${query}' 일정을 찾지 못했어요. 날짜를 알려 주세요.`;
    case 'ANCHOR_AMBIGUOUS': return `'${query}' 일정이 ${n}개예요. ` +
      matches.slice(0,3).map(m => when(m.start) + ' ' + clean(m.title)).join(', ') + ' 중 어느 쪽인가요?';
    case 'TARGET_NOT_FOUND': return (d.date ? date(String(d.date)) + '에 ' : '') + `'${query}' 일정을 찾지 못했어요. 다른 날인가요?`;
    case 'AMBIGUOUS_TARGET': {
      const names = matches.slice(0,3).map(m => time(m.start) + ' ' + clean(m.title));
      return (d.date ? weekday(String(d.date)) + ' ' : '') + query + josa(query,'이/가') + ` ${n}개예요. ` +
        names.map((s,k) => k === names.length - 2 ? s + josa(s,'과/와') : k < names.length - 2 ? s + ',' : s).join(' ') + ' 중 어느 쪽인가요?';
    }
    case 'RECURRENCE_SCOPE': return '반복 일정이에요. 이번만, 이후 전부, 전체 중 어떻게 할까요?';
    case 'LUNAR_OUT_OF_RANGE': return `음력은 ${d.max_year}년까지만 바꿀 수 있어요. 그때까지만 등록할까요?`;
    case 'AMPM_ASSUMED': return `오전 오후를 말씀하지 않아서 ${d.ampm === 'am' ? '오전으로' : '오후로'} 했어요.`;
    case 'HOLIDAY': return d.failed ? '공휴일 여부는 확인하지 못했어요.' :
      '그날은 ' + d.name + josa(String(d.name),'이에요/예요') + '.';
    case 'RECURRENCE_HOLIDAY': {
      const dates = d.dates as string[];
      return '그중 ' + dates.slice(0,3).map(md).join(', ') + (dates.length > 3 ? ` 외 ${dates.length-3}번` : '') + '은 공휴일이에요.';
    }
    case 'RECURRENCE_NO_END': return '끝나는 날 없이 계속 반복돼요.';
    case 'VACATION': return '그날은 ' + title + josa(title,'으로/로') + ' 잡혀 있어요.';
    case 'CONFLICT': return `같은 시간에 ${time(String(d.start))} ${title}${josa(title,'이/가')} 있어요.` +
      (Number(d.count) > 1 ? ` 다른 회차도 ${Number(d.count)-1}번 겹쳐요.` : '');
    case 'OUTSIDE_RULES': return (d.kinds as string[]).map(k => ({
      work_hours:'근무 시간 밖이에요.', lunch:'점심시간과 겹쳐요.', focus:'집중 시간과 겹쳐요.',
    })[k]).join(' ');
    case 'TOO_MANY_MEETINGS': return `그날 회의가 이미 ${d.count}개예요.`;
    case 'NO_BUFFER': return `바로 ${side} 일정과 ${d.gap_min}분밖에 안 떨어져 있어요.`;
    case 'TRAVEL_TIGHT': return `바로 ${side}${before ? '이' : '가'} ${before ? d.from_name : d.to_name} 일정이라 ${d.mode === 'car' ? '차로' : '대중교통으로'} 약 ${d.minutes}분 걸려요.`;
    default: return '';
  }
}

const errors = {
  E_NOT_IMPLEMENTED: '이 기능은 아직 준비 중이에요.',
  E_INVALID_INPUT: '요청을 이해하지 못했어요. 다시 말씀해 주세요.',
  E_TOKEN_NOT_FOUND: '확인할 일정을 찾지 못했어요. 처음부터 다시 말씀해 주세요.',
  E_TOKEN_EXPIRED: '확인 시간이 지났어요. 다시 말씀해 주세요.',
  E_TOKEN_TAMPERED: '확인한 내용과 달라서 등록하지 않았어요. 다시 말씀해 주세요.',
  E_CALENDAR: '캘린더에 연결하지 못했어요. 잠시 뒤 다시 해 주세요.',
  E_AUTH: '캘린더 연결이 끊겼어요. 커넥터를 다시 연결해 주세요.',
  E_NOTHING_TO_UNDO: '되돌릴 일이 없어요.',
  E_INTERNAL: '문제가 생겨서 처리하지 못했어요.',
};

/** 검증과 실행 결과를 한국어 음성 문장으로 바꾼다. */
export const speak: Speak = {
  date, time, duration, event, issue,
  recurrence(e, {count, last}) {
    const r = e.recurrence;
    const [every, unit] = { daily:['매일','일'], weekly:['매주','주'], monthly:['매월','개월'], yearly:['매년','년'] }[r.freq];
    const parts = [date(e.start) + '부터', (r.interval ?? 1) > 1 ? `${r.interval}${unit}마다` : every];
    if (r.by_set_pos) parts.push(({ 1:'첫째',2:'둘째',3:'셋째',4:'넷째','-1':'마지막' })[r.by_set_pos]);
    if (r.by_weekday) parts.push(r.by_weekday.map(w => WEEKDAY_KO[w] + '요일').join(', '));
    if (r.by_month_day) parts.push(r.by_month_day + '일');
    parts.push(at(e));
    return parts.join(' ') + ', ' + (count === null ? '끝나는 날 없이' : (last ? md(last) + '까지 ' : '') + `모두 ${count}번`);
  },
  anchored(a, offset, draft) {
    return `'${clean(a.title)}'${josa(a.title,'이/가')} ${date(a.start)} ${at(a)}예요. ` + offsetText(offset) + event(draft);
  },
  lunarSeries(title, dates) {
    return clean(title) + ', 다음은 양력 ' + date(dates[0]!) + '이고 ' + dates.at(-1)!.slice(0,4) + `년까지 해마다 ${dates.length}번`;
  },
  change(before, after) {
    const changes: string[] = [];
    if (before.start.slice(0,10) !== after.start.slice(0,10)) changes.push(date(after.start));
    if (at(before) !== at(after)) changes.push(at(after));
    if (!after.all_day && lengthOf(before) !== lengthOf(after)) changes.push(lengthOf(after));
    if (before.title !== after.title) changes.push('제목은 ' + clean(after.title));
    if (before.location !== after.location) changes.push('장소는 ' + clean(after.location || '미정'));
    const what = changes.join(', ') || '새 반복 규칙';
    return date(before.start) + ' ' + at(before) + ' ' + clean(before.title) + josa(before.title,'을/를') + ' ' + what + josa(what,'으로/로');
  },
  list(events,total,label = '일정') {
    if (!total) return label + josa(label,'이/가') + ' 없어요.';
    const lines = events.slice(0,3).map(e => at(e) + ' ' + clean(e.title));
    return label + josa(label,'은/는') + ' ' + amount(total) + '예요. ' + lines.join(', ') + '.' +
      (total > lines.length ? ' ' + amount(total - lines.length) + ' 더 있어요. 들을까요?' : '');
  },
  today: (now,configured) => `오늘은 ${date(now)}, ${time(now)}예요.` + (configured ? '' : ' 아직 일정 비서 설정을 안 하셨어요. 지금 할까요?'),
  rulesChanged: p => (Object.keys(p) as (keyof Rules)[]).map(k => ruleText(p,k)).join(', ') + ' 바꿨어요.',
  undone({kind,summary}) {
    if (kind === 'rules') return '방금 바꾼 설정을 원래대로 돌렸어요.';
    const [verb,result] = { create:['등록한','지웠어요.'], update:['바꾼','원래대로 돌렸어요.'], delete:['지운','다시 넣었어요.'] }[kind];
    const title = clean(summary).match(/^'(.+)'/)?.[1] ?? clean(summary);
    return `방금 ${verb} '${title}'${josa(title,'을/를')} ${result}`;
  },
  confirm(kind,body,warnings) {
    let question = { create:'등록할까요?', update:'바꿀까요?', delete:'지울까요?' }[kind];
    const alt = warnings.find(w => w.alternatives?.length)?.alternatives?.[0];
    if (alt) question = time(alt) + josa(time(alt),'으로/로') + ' 할까요, 그대로 ' + question;
    if (warnings.some(w => w.code === 'RECURRENCE_HOLIDAY')) question = '공휴일도 그대로 둘까요, 빼고 등록할까요?';
    return [body + '.', ...warnings.map(issue), question].filter(Boolean).join(' ');
  },
  blocked(issues) {
    const first = issues.find(i => i.severity === 'block');
    return first ? issue(first) : '';
  },
  done: kind => ({ create:'등록했어요.', update:'바꿨어요.', delete:'지웠어요.' })[kind],
  error: code => errors[code],
};
