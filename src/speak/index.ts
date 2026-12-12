/** S1 음성 문장 생성기 — 스텁. 명세: docs/wp/S1.md */
import { NotImplementedError, type Speak } from '../contracts';

const todo = (what: string) => (): never => {
  throw new NotImplementedError('S1', what);
};

export const speak: Speak = {
  date: todo('date'),
  time: todo('time'),
  duration: todo('duration'),
  event: todo('event'),
  recurrence: todo('recurrence'),
  anchored: todo('anchored'),
  lunarSeries: todo('lunarSeries'),
  change: todo('change'),
  list: todo('list'),
  today: todo('today'),
  rulesChanged: todo('rulesChanged'),
  undone: todo('undone'),
  issue: todo('issue'),
  confirm: todo('confirm'),
  blocked: todo('blocked'),
  done: todo('done'),
  error: todo('error'),
};
