/** R1 반복 변환기 — 스텁. 명세: docs/wp/R1.md */
import { NotImplementedError, type RecurApi } from '../contracts';

export const recur: RecurApi = {
  toGoogle: () => {
    throw new NotImplementedError('R1', 'toGoogle');
  },
  fromGoogle: () => {
    throw new NotImplementedError('R1', 'fromGoogle');
  },
  expand: () => {
    throw new NotImplementedError('R1', 'expand');
  },
  count: () => {
    throw new NotImplementedError('R1', 'count');
  },
  last: () => {
    throw new NotImplementedError('R1', 'last');
  },
};
