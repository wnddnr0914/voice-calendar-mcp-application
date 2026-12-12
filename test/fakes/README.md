# 메모리 포트 사용법

```ts
import { makeDeps, FakeHolidays } from '../fakes';
const { deps, clock, calendar, logs } = makeDeps({ holidays: new FakeHolidays([], { failed: true }) });
clock.set('2026-12-14T09:00:00+09:00');
const before = calendar.snapshot();
clock.advance(10);
// 도구의 handler(input, deps)를 호출하고 calendar.all()과 logs를 확인한다.
```

계약 테스트에는 매번 새 포트를 반환하는 함수를 넘긴다. 이력 계약의 세 번째 인자는 테스트 시계의 현재 ISO 시각이다.
실제 캘린더 계약은 비어 있는 전용 테스트 캘린더에서만 실행한다.
