/** A5 저장소(확인 토큰, 실행 기록, 규칙) — 스텁. 명세: docs/wp/A5.md, 키 규칙 D-17 */
import {
  NotImplementedError,
  type Clock,
  type HistoryStore,
  type KvStore,
  type RulesStore,
  type TokenStore,
} from '../contracts';

/** 토큰은 발급한 사용자에게 묶인다(D-15) */
export function createTokenStore(_kv: KvStore, _clock: Clock, _userId: string): TokenStore {
  throw new NotImplementedError('A5', 'tokens');
}

export function createHistoryStore(_kv: KvStore, _userId: string, _clock: Clock): HistoryStore {
  throw new NotImplementedError('A5', 'history');
}

export function createRulesStore(_kv: KvStore, _userId: string): RulesStore {
  throw new NotImplementedError('A5', 'rules');
}
