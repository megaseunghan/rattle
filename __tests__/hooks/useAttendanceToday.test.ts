import { act, renderHook, waitFor } from '@testing-library/react-native';
import { latestAttendance, scheduleForShift, useAttendanceToday } from '../../lib/hooks/useAttendanceToday';
import type { AttendancePunchWithEmployee, EmployeeSchedule } from '../../types';
import { notifyManager } from '@tanstack/react-query';
import { queryClient as mockSharedQueryClient } from '../../lib/query/client';
// 훅이 공용 쿼리 캐시를 쓰므로 테스트마다 비우고, 화면 알림을 동기로 받아 act 안에서 반영되게 한다.
notifyManager.setScheduler(callback => callback());
beforeEach(() => { mockSharedQueryClient.clear(); });
let mockStore = { id: 'store-a' };
const mockRecords = jest.fn(); const mockSchedule = jest.fn();
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-a' }, store: mockStore, permissionRevision: '1', devPreviewMode: 'self' }) }));
jest.mock('../../lib/services/attendance', () => ({ getAttendancePunches: (...args: unknown[]) => mockRecords(...args) }));
jest.mock('../../lib/services/schedule', () => ({ getEmployeeSchedule: (...args: unknown[]) => mockSchedule(...args) }));
const punch = (id: string, kind: 'clock_in' | 'clock_out', time: string, event_order = 1) => ({ id, kind, event_order, punched_at: `2026-11-18T${time}:00+09:00` }) as AttendancePunchWithEmployee;
beforeEach(() => { mockStore = { id: 'store-a' }; mockRecords.mockReset().mockResolvedValue({ status: 'success', data: { rows: [], nextOffset: null } }); mockSchedule.mockReset().mockResolvedValue([]); });
it('재출근 뒤에는 이전 퇴근을 최신 근무와 짝짓지 않는다', () => {
  const a = punch('a', 'clock_in', '09:00'), b = punch('b', 'clock_out', '12:00'), c = punch('c', 'clock_in', '13:00');
  expect(latestAttendance([a, c, b])).toEqual({ start: c, end: undefined });
  const d = punch('d', 'clock_out', '15:00'); expect(latestAttendance([a, d, c, b])).toEqual({ start: c, end: d });
});
it('이전 매장에서 지연된 기록을 새 매장에 표시하지 않는다', async () => {
  let finish!: (value: unknown) => void;
  mockRecords.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const { result, rerender } = renderHook(() => useAttendanceToday('employee'));
  mockStore = { id: 'store-b' }; rerender({});
  await waitFor(() => expect(result.current.loading).toBe(false));
  await act(async () => { finish({ status: 'success', data: { rows: [punch('old', 'clock_in', '09:00')], nextOffset: null } }); });
  expect(result.current.rows).toEqual([]);
});
it('조회 실패를 기록 없음으로 표시하지 않고 재조회할 수 있다', async () => {
  mockRecords.mockResolvedValueOnce({ status: 'unknown', error: { code: 'ATTENDANCE_TIMEOUT' } });
  const { result } = renderHook(() => useAttendanceToday('employee'));
  await waitFor(() => expect(result.current.error).toContain('불러오지 못했어요'));
  await act(async () => { await result.current.refetch(); }); expect(result.current.error).toBe('');
});

it('동일 시각의 확인된 0분 근무는 UUID 대신 서버 event_order로 짝짓는다', () => {
  const start = punch('zzzz', 'clock_in', '09:00', 1), end = punch('aaaa', 'clock_out', '09:00', 2);
  expect(latestAttendance([start, end])).toEqual({ start, end });
});
it('동일 시각 정정·재출근은 서버 순서의 최신 근무만 보여준다', () => {
  const first = punch('zzzz', 'clock_in', '09:00', 1), firstEnd = punch('yyyy', 'clock_out', '09:00', 2);
  const reentry = punch('bbbb', 'clock_in', '09:00', 3), correctedEnd = punch('aaaa', 'clock_out', '09:00', 4);
  expect(latestAttendance([firstEnd, reentry, first])).toEqual({ start: reentry, end: undefined });
  expect(latestAttendance([correctedEnd, first, reentry, firstEnd])).toEqual({ start: reentry, end: correctedEnd });
});

describe('익일 근무와 요일 스케줄 짝짓기', () => {
  const sched = (day_of_week: number, start_time: string, end_time: string) =>
    ({ id: `s${day_of_week}`, store_id: 's', employee_id: 'e', day_of_week, is_working: true, start_time, end_time, updated_at: '' }) as EmployeeSchedule;
  const schedules = [sched(5, '22:00:00', '02:00:00'), sched(6, '10:00:00', '18:00:00')];

  it('토요일 새벽, 금요일에 출근한 근무 중에는 금요일 스케줄을 짝짓는다', () => {
    expect(scheduleForShift(schedules, '2026-11-28', { work_date: '2026-11-27' })?.day_of_week).toBe(5);
  });

  it('출근 전이면 오늘 요일 스케줄을 짝짓는다', () => {
    expect(scheduleForShift(schedules, '2026-11-28')?.day_of_week).toBe(6);
    expect(scheduleForShift(undefined, '2026-11-28')).toBeNull();
  });
});

it('토요일 새벽, 금요일에 출근한 근무 중이면 금요일 스케줄을 돌려준다', async () => {
  jest.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-28T01:00:00+09:00'));
  const start = { id: 'in', kind: 'clock_in', event_order: 1, work_date: '2026-11-27', punched_at: '2026-11-27T22:00:00+09:00' } as AttendancePunchWithEmployee;
  mockRecords.mockResolvedValue({ status: 'success', data: { rows: [start], nextOffset: null } });
  mockSchedule.mockResolvedValue([
    { id: 'fri', day_of_week: 5, is_working: true, start_time: '22:00:00', end_time: '02:00:00' },
    { id: 'sat', day_of_week: 6, is_working: true, start_time: '10:00:00', end_time: '18:00:00' },
  ]);
  const { result } = renderHook(() => useAttendanceToday('employee'));
  await waitFor(() => expect(result.current.start?.id).toBe('in'));
  await waitFor(() => expect(result.current.schedule?.id).toBe('fri'));
  jest.restoreAllMocks();
});
