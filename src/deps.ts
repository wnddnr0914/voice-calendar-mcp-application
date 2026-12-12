/**
 * 요청마다 Deps를 만든다 (소유: I1). 지금은 C0의 개발용 버전이다:
 * 어댑터(A1~A5)가 아직 없으므로 포트를 부르면 NotImplementedError가 난다.
 * I1이 실제 어댑터와 평가 모드(D-19)를 연결한다. 명세: docs/wp/I1.md
 */
import { NotImplementedError, type Deps } from './contracts';
import type { AuthProps } from './auth';

/** 현재 시각을 +09:00 ISO 문자열로. 이 파일 밖에서는 new Date()를 쓰지 않는다 (D-01) */
export function nowSeoul(): string {
  return new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 19) + '+09:00';
}

function unimplemented<T extends object>(wp: string): T {
  return new Proxy({} as T, {
    get: (_t, prop) => () => {
      throw new NotImplementedError(wp, String(prop));
    },
  });
}

export function createDeps(env: Env, _props: AuthProps | undefined): Deps {
  return {
    clock: { now: nowSeoul },
    calendar: unimplemented('A1'),
    holidays: unimplemented('A2'),
    lunar: unimplemented('A3'),
    travel: unimplemented('A4'),
    tokens: unimplemented('A5'),
    history: unimplemented('A5'),
    rules: unimplemented('A5'),
    log: (entry) => console.log(JSON.stringify(entry)),
    eval_mode: env.EVAL_MODE === '1',
  };
}
