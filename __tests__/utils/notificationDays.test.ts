import { dayLabel, groupByDay, kstDayKey } from '../../lib/components/notifications/days';
import type { AppNotification } from '../../types';

const at = (id: string, created_at: string) => ({ id, created_at }) as AppNotification;
it('한국 날짜 기준으로 오늘·어제·M월 D일을 붙인다', () => {
  const now = new Date('2026-12-03T03:00:00Z'); // KST 12:00
  expect(kstDayKey('2026-12-02T15:30:00Z')).toBe('2026-12-03');
  expect(dayLabel('2026-12-03', now)).toBe('오늘');
  expect(dayLabel('2026-12-02', now)).toBe('어제');
  expect(dayLabel('2026-11-28', now)).toBe('11월 28일');
});
it('최신 순서를 지키며 같은 날을 한 묶음으로 둔다', () => {
  const now = new Date('2026-12-03T03:00:00Z');
  const groups = groupByDay([at('a', '2026-12-03T01:00:00Z'), at('b', '2026-12-02T16:00:00Z'), at('c', '2026-12-02T10:00:00Z')], now);
  expect(groups.map(group => [group.label, group.items.map(item => item.id)])).toEqual([['오늘', ['a', 'b']], ['어제', ['c']]]);
});
