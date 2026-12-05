import { isScheduleNotificationType, preferenceKeyOf, SCHEDULE_NOTIFICATION_TYPES, scheduleNotificationDestination } from '../../lib/services/notifications';

jest.mock('../../lib/supabase', () => ({ supabase: {} }));

test('근무 알림 종류는 서버 kind 5개와 같다(20261206110000 cover_*·140000 pay_change_*)', () => {
  expect(SCHEDULE_NOTIFICATION_TYPES).toEqual(['cover_requested', 'cover_accepted', 'cover_filled', 'pay_change_requested', 'pay_change_declined']);
  expect(isScheduleNotificationType('cover_filled')).toBe(true);
  expect(isScheduleNotificationType('board_post')).toBe(false);
  expect(isScheduleNotificationType(null)).toBe(false);
});

test('직원 본인 알림은 내 근무 탭, 사장·점장 알림은 알림 화면', () => {
  expect(scheduleNotificationDestination('cover_requested')).toBe('work');
  expect(scheduleNotificationDestination('cover_accepted')).toBe('work');
  expect(scheduleNotificationDestination('pay_change_requested')).toBe('work');
  expect(scheduleNotificationDestination('cover_filled')).toBe('notifications');
  expect(scheduleNotificationDestination('pay_change_declined')).toBe('notifications');
});

test('근무 알림은 앱 안 끄기 키가 없다(휴대폰 끄기 shift_cover는 서버만 쓴다)', () => {
  expect(preferenceKeyOf({ category: 'schedule', type: 'cover_requested' } as never)).toBeNull();
});
