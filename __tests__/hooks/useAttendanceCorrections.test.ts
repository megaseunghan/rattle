import { act, renderHook, waitFor } from '@testing-library/react-native';
import { settleUnknown, UNKNOWN_SETTLE_MS, useAttendanceCorrections } from '../../lib/hooks/useAttendanceCorrections';
let mockMode = 'self';
let mockRevision = '1';
const mockRead = jest.fn(), mockCancel = jest.fn(), mockSubmit = jest.fn();
jest.mock('../../lib/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'person' }, store: { id: 'store' }, devPreviewMode: mockMode, permissionRevision: mockRevision }) }));
jest.mock('../../lib/services/attendance', () => ({ getAttendanceCorrections: (...args: unknown[]) => mockRead(...args), cancelAttendanceCorrection: (...args: unknown[]) => mockCancel(...args), requestAttendanceCorrection: (...args: unknown[]) => mockSubmit(...args) }));
beforeEach(() => { mockMode = 'self'; mockRevision = '1'; mockRead.mockReset().mockResolvedValue({ status: 'success', data: { rows: [{ id: 'pending', status: 'pending' }] } }); mockCancel.mockReset(); mockSubmit.mockReset(); });
it('취소 결과가 불분명하면 같은 요청을 다시 취소하지 않는다', async () => {
  mockCancel.mockResolvedValue({ status: 'unknown' });
  const { result } = renderHook(() => useAttendanceCorrections('employee'));
  await waitFor(() => expect(result.current.loading).toBe(false));
  await act(async () => { await result.current.cancel('pending'); });
  expect(result.current.outcome).toBe('unknown');
  await act(async () => { await result.current.cancel('pending'); });
  expect(mockCancel).toHaveBeenCalledTimes(1);
});
it('미리보기로 바뀐 뒤 이전 확인창 콜백은 취소하지 않는다', async () => {
  const { result, rerender } = renderHook(() => useAttendanceCorrections('employee'));
  await waitFor(() => expect(result.current.loading).toBe(false));
  const oldCancel = result.current.cancel; mockMode = 'regular'; rerender({});
  await act(async () => { await oldCancel('pending'); });
  expect(mockCancel).not.toHaveBeenCalled();
});
it('새 고치기를 열면 지난 보내기 결과를 지운다', async () => {
  mockSubmit.mockResolvedValue({ status: 'success', data: { id: 'new' } });
  const { result } = renderHook(() => useAttendanceCorrections('employee'));
  await waitFor(() => expect(result.current.loading).toBe(false));
  await act(async () => { await result.current.submit({ p_action: 'add', p_target_punch_id: null, p_kind: 'clock_in', p_time: '2026-11-18T00:00:00Z', p_reason: '추가' } as any); });
  expect(result.current.outcome).toBe('saved');
  act(() => result.current.resetOutcome());
  expect(result.current.outcome).toBe('');
});

const addArgs = { p_action: 'add', p_target_punch_id: null, p_kind: 'clock_out', p_time: '2026-11-18T09:00:00.000Z', p_reason: '추가' } as any;
it('보내기 결과를 모르면 새 고치기를 열어도 잠금이 풀리지 않아 두 번 보내지 않는다', async () => {
  mockSubmit.mockResolvedValue({ status: 'unknown' });
  const { result } = renderHook(() => useAttendanceCorrections('employee'));
  await waitFor(() => expect(result.current.loading).toBe(false));
  await act(async () => { await result.current.submit(addArgs); });
  expect(result.current.outcome).toBe('unknown');
  act(() => result.current.resetOutcome());
  expect(result.current.outcome).toBe('unknown');
  await act(async () => { await result.current.submit(addArgs); });
  expect(mockSubmit).toHaveBeenCalledTimes(1);
});
it('결과를 몰랐던 요청이 다시 받은 목록에 확인 대기로 있으면 보낸 것으로 본다', async () => {
  mockSubmit.mockResolvedValue({ status: 'unknown' });
  const { result } = renderHook(() => useAttendanceCorrections('employee'));
  await waitFor(() => expect(result.current.loading).toBe(false));
  mockRead.mockResolvedValue({ status: 'success', data: { rows: [
    { id: 'landed', status: 'pending', action: 'add', target_punch_id: null, kind: 'clock_out', requested_time: '2026-11-18T18:00:00+09:00', created_at: new Date().toISOString() },
  ] } });
  await act(async () => { await result.current.submit(addArgs); });
  expect(result.current.outcome).toBe('saved');
});

describe('결과를 모르는 쓰기 판정', () => {
  const at = Date.parse('2026-12-03T08:00:00Z');
  const row = (overrides: Record<string, unknown>) => ({ id: 'r', status: 'pending', action: 'add', target_punch_id: null, kind: 'clock_out',
    requested_time: '2026-11-18T09:00:00.000Z', created_at: '2026-12-03T08:00:01Z', ...overrides }) as any;
  const write = { kind: 'submit' as const, args: addArgs, at, known: new Set<string>() };
  it('보낸 뒤 만들어진 같은 요청이 있으면 이미 승인됐어도 들어간 것으로 본다', () => {
    expect(settleUnknown(write, [row({ status: 'approved' })], at + 1000)).toBe('saved');
  });
  it('예전에 만든 같은 내용의 요청은 이번 보내기로 보지 않는다', () => {
    expect(settleUnknown(write, [row({ created_at: '2026-11-30T00:00:00Z' })], at + 1000)).toBe('unknown');
  });
  it('기다린 시간이 지나도 목록에 없으면 들어가지 않은 것으로 보고 잠금을 푼다', () => {
    expect(settleUnknown(write, [], at + UNKNOWN_SETTLE_MS - 1)).toBe('unknown');
    expect(settleUnknown(write, [], at + UNKNOWN_SETTLE_MS)).toBe('');
  });
  it('취소: 확인 대기가 아니면 취소된 것, 시간이 지나도 확인 대기면 취소되지 않은 것', () => {
    const cancel = { kind: 'cancel' as const, id: 'r', at };
    expect(settleUnknown(cancel, [row({ status: 'cancelled' })], at + 1000)).toBe('cancelled');
    expect(settleUnknown(cancel, [row({})], at + 1000)).toBe('unknown');
    expect(settleUnknown(cancel, [row({})], at + UNKNOWN_SETTLE_MS)).toBe('');
  });
});

it('결과를 모른 채 탭을 오가도, 기다린 뒤 새 고치기를 열면 다시 받아 잠금이 풀린다', async () => {
  mockSubmit.mockResolvedValue({ status: 'unknown' });
  let active = true;
  const { result, rerender } = renderHook(() => useAttendanceCorrections('employee', active));
  await waitFor(() => expect(result.current.loading).toBe(false));
  await act(async () => { await result.current.submit(addArgs); });
  expect(result.current.outcome).toBe('unknown');
  active = false; rerender({}); active = true; rerender({});
  await waitFor(() => expect(mockRead).toHaveBeenCalledTimes(3));
  expect(result.current.outcome).toBe('unknown');
  const later = Date.now() + UNKNOWN_SETTLE_MS + 1000;
  const spy = jest.spyOn(Date, 'now').mockReturnValue(later);
  await act(async () => { result.current.resetOutcome(); });
  await waitFor(() => expect(result.current.outcome).toBe(''));
  mockSubmit.mockResolvedValue({ status: 'success', data: { id: 'second' } });
  await act(async () => { await result.current.submit(addArgs); });
  expect(mockSubmit).toHaveBeenCalledTimes(2);
  spy.mockRestore();
});

describe('결과를 모르는 보내기와 섞지 않을 요청', () => {
  const at = Date.parse('2026-12-03T08:00:00Z');
  const row = (overrides: Record<string, unknown>) => ({ id: 'r', status: 'pending', action: 'add', target_punch_id: null, kind: 'clock_out',
    requested_time: '2026-11-18T09:00:00.000Z', created_at: '2026-12-03T07:59:30Z', ...overrides }) as any;
  it('방금 취소한 같은 내용의 요청은 들어간 것으로 보지 않는다', () => {
    expect(settleUnknown({ kind: 'submit', args: addArgs, at, known: new Set() }, [row({ status: 'cancelled' })], at + 1000)).toBe('unknown');
  });
  it('보내기 전에 이미 있던 요청은 들어간 것으로 보지 않는다', () => {
    expect(settleUnknown({ kind: 'submit', args: addArgs, at, known: new Set(['r']) }, [row({})], at + 1000)).toBe('unknown');
    expect(settleUnknown({ kind: 'submit', args: addArgs, at, known: new Set(['old']) }, [row({})], at + 1000)).toBe('saved');
  });
  it('취소 결과를 모를 때 그사이 승인됐으면 취소로 보지 않고 잠금만 푼다', () => {
    expect(settleUnknown({ kind: 'cancel', id: 'r', at }, [row({ status: 'approved' })], at + 1000)).toBe('');
  });
  it('30초는 조회를 시작한 시각으로 잰다', () => {
    expect(settleUnknown({ kind: 'cancel', id: 'r', at }, [row({})], at + UNKNOWN_SETTLE_MS - 1)).toBe('unknown');
  });
});

it('권한을 다시 읽어도 결과를 모르는 보내기를 잊지 않아 같은 요청을 다시 보내지 않는다', async () => {
  mockSubmit.mockResolvedValue({ status: 'unknown' });
  const { result, rerender } = renderHook(() => useAttendanceCorrections('employee'));
  await waitFor(() => expect(result.current.loading).toBe(false));
  await act(async () => { await result.current.submit(addArgs); });
  expect(result.current.outcome).toBe('unknown');
  mockRevision = '2'; rerender({});
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.outcome).toBe('unknown');
  await act(async () => { await result.current.submit(addArgs); });
  expect(mockSubmit).toHaveBeenCalledTimes(1);
});

it('보내는 중에 권한을 다시 읽어도 보내는 중에 갇히지 않고, 결과를 모르는 요청으로 판정한다', async () => {
  let resolve: (value: unknown) => void = () => {};
  mockSubmit.mockReturnValue(new Promise(done => { resolve = done; }));
  const { result, rerender } = renderHook(() => useAttendanceCorrections('employee'));
  await waitFor(() => expect(result.current.loading).toBe(false));
  let sending: Promise<void> = Promise.resolve();
  act(() => { sending = result.current.submit(addArgs); });
  await waitFor(() => expect(result.current.outcome).toBe('saving'));
  mockRevision = '2'; rerender({});
  await waitFor(() => expect(result.current.loading).toBe(false));
  await act(async () => { resolve({ status: 'success', data: { id: 'x' } }); await sending; });
  await waitFor(() => expect(result.current.outcome).toBe('unknown'));
  await act(async () => { await result.current.submit(addArgs); });
  expect(mockSubmit).toHaveBeenCalledTimes(1);
  const spy = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + UNKNOWN_SETTLE_MS + 1000);
  await act(async () => { result.current.resetOutcome(); });
  await waitFor(() => expect(result.current.outcome).toBe(''));
  spy.mockRestore();
});

it('보내는 중에 권한을 다시 읽어 범위가 바뀌는 동안에도 보내는 중을 유지한다', async () => {
  mockSubmit.mockReturnValue(new Promise(() => {}));
  const { result, rerender } = renderHook(() => useAttendanceCorrections('employee'));
  await waitFor(() => expect(result.current.loading).toBe(false));
  act(() => { void result.current.submit(addArgs); });
  await waitFor(() => expect(result.current.outcome).toBe('saving'));
  mockRead.mockReturnValue(new Promise(() => {}));
  mockRevision = '2'; rerender({});
  expect(result.current.outcome).toBe('saving');
});
