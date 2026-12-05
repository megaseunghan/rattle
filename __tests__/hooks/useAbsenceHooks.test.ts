/**
 * 결원·대타·주휴 훅 계약: 어떤 서비스를 어떤 인자로 부르는지, 저장 뒤 무효화하는 도메인, 휴대폰 알림 요청.
 * 서비스·캐시 무효화·푸시는 mock이다. 실제 서버·네이티브 화면을 보증하지 않는다.
 */
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { notifyManager } from '@tanstack/react-query';
import { clearQueryData } from '../../lib/query/client';
import {
  BREAK_RULE_DOMAINS, BREAK_WAIVE_DOMAINS, PAY_REDUCTION_DOMAINS, REST_DAY_DOMAINS, SHIFT_COVER_DOMAINS, WEEKLY_REST_DOMAINS,
} from '../../lib/query/absenceKeys';
import { AbsenceServiceError } from '../../lib/services/absenceRpc';
import { useAbsenceSave } from '../../lib/hooks/useAbsenceSave';
import { usePayrollCloseGaps, useWeeklyRest, usePayrollCloseNotices, useHeadcountReference } from '../../lib/hooks/usePayrollClose';
import { useShiftCover, useStoreDayExceptions } from '../../lib/hooks/useShiftCover';
import { useBreakRules } from '../../lib/hooks/useBreakRules';
import { useAttendanceChangeV2, usePayReductions } from '../../lib/hooks/usePayReductions';

const mockInvalidate = jest.fn(), mockPush = jest.fn();
const mockClose = { getPayrollCloseGaps: jest.fn(), answerRestDay: jest.fn(), answerStoreClosedDay: jest.fn(), getWeeklyRestEstimates: jest.fn(),
  confirmWeeklyRest: jest.fn(), confirmAllWeeklyRest: jest.fn(), getPayrollCloseNotices: jest.fn(), getHeadcountReference: jest.fn() };
const mockCover = { getMyShiftCoverState: jest.fn(), requestShiftCover: jest.fn(), acceptShiftCover: jest.fn(), cancelShiftCover: jest.fn(), getStoreDayExceptions: jest.fn() };
const mockBreak = { getStoreBreakRules: jest.fn(), setStoreBreakRule: jest.fn(), setDailyBreakWaived: jest.fn() };
const mockReduction = { getPayReductionRequests: jest.fn(), respondPayReduction: jest.fn(), recordPayReductionConsent: jest.fn() };
const mockAttendance = { reviewAttendanceCorrectionV2: jest.fn(), recordManualAttendanceV2: jest.fn() };
let mockPreview = 'self';
let mockStore: { id: string } | null = { id: 'store-1' };

jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({ store: mockStore, user: { id: 'u' }, realRole: 'owner', currentRole: 'owner', devPreviewMode: mockPreview, canReadFinancials: true, permissionRevision: 0 }) }));
jest.mock('../../lib/services/cacheInvalidation', () => ({ invalidateCachedStore: (...args: unknown[]) => mockInvalidate(...args) }));
jest.mock('../../lib/push/schedulePush', () => ({ requestSchedulePush: (...args: unknown[]) => mockPush(...args) }));
jest.mock('../../lib/services/payrollClose', () => ({
  getPayrollCloseGaps: (...args: unknown[]) => mockClose.getPayrollCloseGaps(...args),
  answerRestDay: (...args: unknown[]) => mockClose.answerRestDay(...args),
  answerStoreClosedDay: (...args: unknown[]) => mockClose.answerStoreClosedDay(...args),
  getWeeklyRestEstimates: (...args: unknown[]) => mockClose.getWeeklyRestEstimates(...args),
  confirmWeeklyRest: (...args: unknown[]) => mockClose.confirmWeeklyRest(...args),
  confirmAllWeeklyRest: (...args: unknown[]) => mockClose.confirmAllWeeklyRest(...args),
  getPayrollCloseNotices: (...args: unknown[]) => mockClose.getPayrollCloseNotices(...args),
  getHeadcountReference: (...args: unknown[]) => mockClose.getHeadcountReference(...args),
  isWeeklyRestChanged: (error: { serverCode?: string } | null) => error?.serverCode === 'WEEKLY_REST_CHANGED',
}));
jest.mock('../../lib/services/shiftCover', () => ({
  getMyShiftCoverState: (...args: unknown[]) => mockCover.getMyShiftCoverState(...args),
  requestShiftCover: (...args: unknown[]) => mockCover.requestShiftCover(...args),
  acceptShiftCover: (...args: unknown[]) => mockCover.acceptShiftCover(...args),
  cancelShiftCover: (...args: unknown[]) => mockCover.cancelShiftCover(...args),
  getStoreDayExceptions: (...args: unknown[]) => mockCover.getStoreDayExceptions(...args),
}));
jest.mock('../../lib/services/breakRules', () => ({
  ...jest.requireActual('../../lib/services/breakRules'),
  getStoreBreakRules: (...args: unknown[]) => mockBreak.getStoreBreakRules(...args),
  setStoreBreakRule: (...args: unknown[]) => mockBreak.setStoreBreakRule(...args),
  setDailyBreakWaived: (...args: unknown[]) => mockBreak.setDailyBreakWaived(...args),
}));
jest.mock('../../lib/services/payReduction', () => ({
  getPayReductionRequests: (...args: unknown[]) => mockReduction.getPayReductionRequests(...args),
  respondPayReduction: (...args: unknown[]) => mockReduction.respondPayReduction(...args),
  recordPayReductionConsent: (...args: unknown[]) => mockReduction.recordPayReductionConsent(...args),
}));
jest.mock('../../lib/services/attendance', () => ({
  reviewAttendanceCorrectionV2: (...args: unknown[]) => mockAttendance.reviewAttendanceCorrectionV2(...args),
  recordManualAttendanceV2: (...args: unknown[]) => mockAttendance.recordManualAttendanceV2(...args),
}));

beforeAll(() => { notifyManager.setNotifyFunction(callback => { act(() => callback()); }); });
afterAll(() => { notifyManager.setNotifyFunction(callback => callback()); });
beforeEach(async () => {
  await act(async () => { await clearQueryData(); });
  jest.clearAllMocks(); mockPreview = 'self'; mockStore = { id: 'store-1' };
  mockInvalidate.mockResolvedValue(undefined);
  mockPush.mockResolvedValue(undefined);
});
afterEach(async () => { await act(async () => { await clearQueryData(); }); });

describe('공통 저장', () => {
  test('저장 뒤 이 매장 도메인을 무효화하고, 새로고침만 실패하면 refreshRequired', async () => {
    const { result } = renderHook(() => useAbsenceSave());
    let saved: unknown;
    await act(async () => { saved = await result.current.run(async () => 'ok', ['a', 'b']); });
    expect(saved).toEqual({ data: 'ok', refreshRequired: false });
    expect(mockInvalidate).toHaveBeenCalledWith('store-1', ['a', 'b']);
    mockInvalidate.mockRejectedValueOnce(new Error('x'));
    await act(async () => { saved = await result.current.run(async () => 1, ['a']); });
    expect(saved).toEqual({ data: 1, refreshRequired: true });
  });

  test('결과를 모르면 새로 받게 한 뒤 던지고, 거절이면 무효화하지 않고 던진다', async () => {
    const { result } = renderHook(() => useAbsenceSave());
    const unknown = new AbsenceServiceError('저장됐는지 확인하지 못했어요. 새로고침해서 확인해 주세요.', { outcome: 'unknown' } as never);
    await act(async () => { await expect(result.current.run(() => Promise.reject(unknown), ['a'])).rejects.toBe(unknown); });
    expect(mockInvalidate).toHaveBeenCalledTimes(1);
    const rejected = new AbsenceServiceError('안 돼요', { outcome: 'rejected' } as never);
    await act(async () => { await expect(result.current.run(() => Promise.reject(rejected), ['a'])).rejects.toBe(rejected); });
    expect(mockInvalidate).toHaveBeenCalledTimes(1);
  });

  test('미리보기에서는 저장하지 않는다', async () => {
    mockPreview = 'employee';
    const write = jest.fn();
    const { result } = renderHook(() => useAbsenceSave());
    await act(async () => { await expect(result.current.run(write, ['a'])).rejects.toThrow(); });
    expect(write).not.toHaveBeenCalled();
  });
});

describe('급여 마감', () => {
  test('빠진 것은 매장·달로 조회하고, 쉰 날 답·매장이 쉰 날은 금액·예외 줄을 무효화한다', async () => {
    mockClose.getPayrollCloseGaps.mockResolvedValue({ open_punches: [], rest_days: [], store_closed_candidates: [], answered: [] });
    mockClose.answerRestDay.mockResolvedValue(null);
    mockClose.answerStoreClosedDay.mockResolvedValue(3);
    const { result } = renderHook(() => usePayrollCloseGaps('2027-01'));
    await waitFor(() => expect(result.current.gaps).not.toBeNull());
    expect(mockClose.getPayrollCloseGaps).toHaveBeenCalledWith('store-1', '2027-01');
    const input = { employeeId: 'e', workDate: '2027-01-05', kind: 'personal' as never, deduct: true };
    await act(async () => { await result.current.answer(input); });
    expect(mockClose.answerRestDay).toHaveBeenCalledWith(input);
    expect(mockInvalidate).toHaveBeenLastCalledWith('store-1', [...REST_DAY_DOMAINS]);
    let closed: unknown;
    await act(async () => { closed = await result.current.answerStoreClosed('2027-01-01'); });
    expect(mockClose.answerStoreClosedDay).toHaveBeenCalledWith('store-1', '2027-01-01');
    expect(closed).toEqual({ data: 3, refreshRequired: false });
  });

  test('주휴 확인·모두 더하기는 금액 도메인을 무효화한다', async () => {
    mockClose.getWeeklyRestEstimates.mockResolvedValue([]);
    mockClose.confirmAllWeeklyRest.mockResolvedValue({ succeeded: ['e1'], failed: [{ employeeId: 'e2', message: 'x' }], unknown: [] });
    const { result } = renderHook(() => useWeeklyRest('2027-01'));
    await waitFor(() => expect(result.current.estimates).toEqual([]));
    let batch: unknown;
    await act(async () => { batch = await result.current.confirmAll([]); });
    expect(batch).toEqual({ data: { succeeded: ['e1'], failed: [{ employeeId: 'e2', message: 'x' }], unknown: [] }, refreshRequired: false });
    expect(mockInvalidate).toHaveBeenLastCalledWith('store-1', [...WEEKLY_REST_DOMAINS]);
  });

  test('active=false면 조회하지 않는다', async () => {
    renderHook(() => usePayrollCloseNotices('2027-01', false));
    renderHook(() => useHeadcountReference(false));
    await act(async () => { await Promise.resolve(); });
    expect(mockClose.getPayrollCloseNotices).not.toHaveBeenCalled();
    expect(mockClose.getHeadcountReference).not.toHaveBeenCalled();
  });
});

describe('대타', () => {
  test('신청·수락 뒤 알림을 요청하고, 취소는 요청하지 않는다. 모두 대타 도메인을 무효화한다', async () => {
    mockCover.getMyShiftCoverState.mockResolvedValue({ mine: [], open_for_me: [] });
    mockCover.requestShiftCover.mockResolvedValue('req-1');
    mockCover.acceptShiftCover.mockResolvedValue({ request_id: 'req-2', work_date: '2027-01-05', start_time: null, end_time: null, requester_name: '김' });
    mockCover.cancelShiftCover.mockResolvedValue(undefined);
    const { result } = renderHook(() => useShiftCover());
    await waitFor(() => expect(result.current.state).toEqual({ mine: [], open_for_me: [] }));
    await act(async () => { await result.current.request('2027-01-05'); });
    expect(mockCover.requestShiftCover).toHaveBeenCalledWith('store-1', '2027-01-05');
    expect(mockPush).toHaveBeenLastCalledWith({ coverRequestId: 'req-1' });
    await act(async () => { await result.current.accept('req-2'); });
    expect(mockPush).toHaveBeenLastCalledWith({ coverRequestId: 'req-2' });
    await act(async () => { await result.current.cancel('req-1'); });
    expect(mockPush).toHaveBeenCalledTimes(2);
    expect(mockInvalidate.mock.calls.every(call => JSON.stringify(call) === JSON.stringify(['store-1', [...SHIFT_COVER_DOMAINS]]))).toBe(true);
  });

  test('신청이 실패하면 알림을 요청하지 않는다', async () => {
    mockCover.getMyShiftCoverState.mockResolvedValue({ mine: [], open_for_me: [] });
    mockCover.requestShiftCover.mockRejectedValue(new AbsenceServiceError('이미 대타를 구하고 있거나 쉬는 날로 정한 날이에요.', { outcome: 'rejected' } as never));
    const { result } = renderHook(() => useShiftCover());
    await act(async () => { await expect(result.current.request('2027-01-05')).rejects.toThrow('이미 대타를'); });
    expect(mockPush).not.toHaveBeenCalled();
  });

  test('날짜별 예외는 매장·기간으로 조회한다', async () => {
    mockCover.getStoreDayExceptions.mockResolvedValue([]);
    const { result } = renderHook(() => useStoreDayExceptions('2027-01-01', '2027-01-31'));
    await waitFor(() => expect(result.current.exceptions).toEqual([]));
    expect(mockCover.getStoreDayExceptions).toHaveBeenCalledWith('store-1', '2027-01-01', '2027-01-31');
  });
});

describe('휴게', () => {
  test('기준 저장은 기준만, 휴게 못 줬어요는 금액 도메인을 무효화한다', async () => {
    mockBreak.getStoreBreakRules.mockResolvedValue([{ pay_type: 'hourly', enabled: true, min4_minutes: 30, min8_minutes: 60, effective_from: '2027-01-01' }]);
    mockBreak.setStoreBreakRule.mockResolvedValue(undefined);
    mockBreak.setDailyBreakWaived.mockResolvedValue(undefined);
    const { result } = renderHook(() => useBreakRules());
    await waitFor(() => expect(result.current.rules).not.toBeNull());
    expect(result.current.ruleFor('hourly')?.min4_minutes).toBe(30);
    expect(result.current.ruleFor('monthly')).toBeNull();
    const input = { payType: 'hourly' as const, enabled: true, min4: 30, min8: 60 };
    await act(async () => { await result.current.setRule(input); });
    expect(mockBreak.setStoreBreakRule).toHaveBeenCalledWith('store-1', input);
    expect(mockInvalidate).toHaveBeenLastCalledWith('store-1', [...BREAK_RULE_DOMAINS]);
    await act(async () => { await result.current.setWaived('e', '2027-01-05', true); });
    expect(mockBreak.setDailyBreakWaived).toHaveBeenCalledWith('e', '2027-01-05', true);
    expect(mockInvalidate).toHaveBeenLastCalledWith('store-1', [...BREAK_WAIVE_DOMAINS]);
  });
});

describe('감액 정정', () => {
  test('직원 응답 뒤 알림을 요청하고, 관리자 기록은 요청하지 않는다', async () => {
    mockReduction.getPayReductionRequests.mockResolvedValue([]);
    mockReduction.respondPayReduction.mockResolvedValue({ status: 'declined' });
    mockReduction.recordPayReductionConsent.mockResolvedValue({ status: 'admin_recorded' });
    const { result } = renderHook(() => usePayReductions());
    await waitFor(() => expect(result.current.requests).toEqual([]));
    await act(async () => { await result.current.respond('c1', false); });
    expect(mockReduction.respondPayReduction).toHaveBeenCalledWith('c1', false);
    expect(mockPush).toHaveBeenCalledWith({ payReductionId: 'c1' });
    expect(mockInvalidate).toHaveBeenLastCalledWith('store-1', [...PAY_REDUCTION_DOMAINS]);
    await act(async () => { await result.current.recordConsent('c2', '전화로 동의받음'); });
    expect(mockReduction.recordPayReductionConsent).toHaveBeenCalledWith('c2', '전화로 동의받음');
    expect(mockPush).toHaveBeenCalledTimes(1);
  });

  test('정정 v2: 확인 요청을 보냈을 때만 알림을 요청한다', async () => {
    const base = { applied_punch_id: null, before_minutes: 300, after_minutes: 240, before_gross: 5, after_gross: 4 };
    mockAttendance.reviewAttendanceCorrectionV2.mockResolvedValueOnce({ status: 'success', data: { ...base, status: 'confirm_required', confirmation_id: null } });
    mockAttendance.reviewAttendanceCorrectionV2.mockResolvedValueOnce({ status: 'success', data: { ...base, status: 'confirm_sent', confirmation_id: 'c9' } });
    const { result } = renderHook(() => useAttendanceChangeV2());
    const args = { p_request_id: 'r', p_approve: true, p_note: null, p_send_confirm: false };
    await act(async () => { await result.current.review(args); });
    expect(mockPush).not.toHaveBeenCalled();
    await act(async () => { await result.current.review({ ...args, p_send_confirm: true }); });
    expect(mockPush).toHaveBeenCalledWith({ payReductionId: 'c9' });
  });
});

describe('검증 뒤 보완', () => {
  test('직원이 동의하면(confirmed) 보낼 알림이 없어 푸시를 요청하지 않는다', async () => {
    mockReduction.getPayReductionRequests.mockResolvedValue([]);
    mockReduction.respondPayReduction.mockResolvedValue({ status: 'confirmed' });
    const { result } = renderHook(() => usePayReductions());
    await waitFor(() => expect(result.current.requests).toEqual([]));
    await act(async () => { await result.current.respond('c1', true); });
    expect(mockPush).not.toHaveBeenCalled();
  });

  test('주휴 확인이 WEEKLY_REST_CHANGED로 거절되면 화면 자료를 새로 받게 하고 그대로 던진다', async () => {
    mockClose.getWeeklyRestEstimates.mockResolvedValue([]);
    const changed = new AbsenceServiceError('x', { outcome: 'rejected', serverCode: 'WEEKLY_REST_CHANGED' });
    mockClose.confirmWeeklyRest.mockRejectedValue(changed);
    const { result } = renderHook(() => useWeeklyRest('2027-01'));
    await waitFor(() => expect(result.current.estimates).toEqual([]));
    await act(async () => { await expect(result.current.confirm({} as never)).rejects.toBe(changed); });
    expect(mockInvalidate).toHaveBeenCalledWith('store-1', [...WEEKLY_REST_DOMAINS]);
  });
});
