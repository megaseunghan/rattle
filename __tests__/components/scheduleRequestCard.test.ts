const mockPush = jest.fn();
jest.mock('expo-router', () => ({ router: { push: (...args: unknown[]) => mockPush(...args) } }));
import { scheduleRequestCards } from '../../lib/components/home/alerts/scheduleRequestCard';

it('처리 전 신청이 있을 때만 홈 알림 카드를 만들고 누르면 근무표 편집 신청 시트로 간다', () => {
  expect(scheduleRequestCards(null)).toEqual([]);
  expect(scheduleRequestCards(0)).toEqual([]);
  const [card] = scheduleRequestCards(2);
  expect(card.title).toBe('스케줄 변경 신청 2건이 왔어요');
  expect(card.description).toBe('근무표 · 확인하기');
  expect(card.onDismiss).toBeUndefined();
  card.onPress();
  expect(mockPush).toHaveBeenCalledWith('/schedule-edit?requests=1');
});
