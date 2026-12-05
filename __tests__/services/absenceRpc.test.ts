import {
  AbsenceServiceError, callReadRpc, callWriteRpc, isFunctionMissing, isOutcomeUnknown, NOT_READY_MESSAGE, SAVE_UNKNOWN_MESSAGE, userMessageFor,
  WRITE_TIMEOUT_MS,
} from '../../lib/services/absenceRpc';
import { getErrorMessage, UserFacingError } from '../../lib/utils/error';
import { isAccessDenied } from '../../lib/query/client';

const mockRpc = jest.fn();
jest.mock('../../lib/supabase', () => ({ supabase: { rpc: (...args: unknown[]) => mockRpc(...args) } }));

const TABLE = { THING_CLOSED: '이미 끝난 일이에요.', STORE_ACCESS_DENIED: '이 매장을 볼 수 없어요.' };
const missing = { code: 'PGRST202', message: 'Could not find the function public.get_x' };

beforeEach(() => { mockRpc.mockReset(); });

test('함수가 아직 없는 서버(PGRST202)만 알아본다', () => {
  expect(isFunctionMissing(missing)).toBe(true);
  expect(isFunctionMissing({ code: '42501', message: 'PGRST202' })).toBe(false);
  expect(isFunctionMissing(null)).toBe(false);
});

test('조회: PGRST202면 빈 결과, 권한 거절·다른 오류는 문구로 바꿔 그대로 던진다', async () => {
  mockRpc.mockResolvedValueOnce({ data: null, error: missing });
  await expect(callReadRpc('get_x', { p: 1 }, () => [], TABLE)).resolves.toEqual([]);
  expect(mockRpc).toHaveBeenCalledWith('get_x', { p: 1 });

  mockRpc.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'STORE_ACCESS_DENIED' } });
  const denied = await callReadRpc('get_x', {}, () => [], TABLE).catch(e => e);
  expect(denied).toBeInstanceOf(AbsenceServiceError);
  expect(denied.serverCode).toBe('STORE_ACCESS_DENIED');
  expect(isAccessDenied(denied)).toBe(true);
  expect(getErrorMessage(denied)).not.toContain('STORE_ACCESS_DENIED');

  mockRpc.mockResolvedValueOnce({ data: null, error: { code: 'XX000', message: 'boom details' } });
  const other = await callReadRpc('get_x', {}, () => [], TABLE).catch(e => e);
  expect(getErrorMessage(other)).toBe('불러오지 못했어요. 잠시 뒤 다시 시도해 주세요.');
});

test('조회 성공은 변환 함수를 거친다(빈 응답은 빈 결과)', async () => {
  mockRpc.mockResolvedValueOnce({ data: null, error: null });
  await expect(callReadRpc('get_x', {}, () => ({ rows: [] as number[] }), TABLE)).resolves.toEqual({ rows: [] });
  mockRpc.mockResolvedValueOnce({ data: [1, 2], error: null });
  await expect(callReadRpc('get_x', {}, () => [], TABLE, data => (data as number[]).map(n => n * 2))).resolves.toEqual([2, 4]);
});

/** 실패한 저장의 오류를 꺼낸다(성공하면 테스트 실패). */
const failure = (promise: Promise<unknown>): Promise<AbsenceServiceError> =>
  promise.then(() => { throw new Error('expected failure'); }, (error: AbsenceServiceError) => error);

test('저장: PGRST202는 "아직 쓸 수 없어요", 고정 코드는 표의 문구, 응답 없음은 결과 모름', async () => {
  mockRpc.mockResolvedValueOnce({ data: null, error: missing });
  const notReady = await failure(callWriteRpc('set_x', {}, TABLE));
  expect(notReady.message).toBe(NOT_READY_MESSAGE);
  expect(notReady.serverCode).toBe('NOT_READY');
  expect(notReady.outcome).toBe('rejected');

  mockRpc.mockResolvedValueOnce({ data: null, error: { code: 'P0001', message: 'THING_CLOSED' } });
  const closed = await failure(callWriteRpc('set_x', {}, TABLE));
  expect(closed.message).toBe('이미 끝난 일이에요.');
  expect(closed.outcome).toBe('rejected');

  mockRpc.mockRejectedValueOnce(new TypeError('Network request failed'));
  const lost = await failure(callWriteRpc('set_x', {}, TABLE));
  expect(lost.message).toBe(SAVE_UNKNOWN_MESSAGE);
  expect(lost.outcome).toBe('unknown');

  mockRpc.mockResolvedValueOnce({ data: null, error: { code: '', message: 'TypeError: Network request failed' } });
  expect((await failure(callWriteRpc('set_x', {}, TABLE))).outcome).toBe('unknown');

  mockRpc.mockResolvedValueOnce({ data: 'id-1', error: null });
  await expect(callWriteRpc<string>('set_x', {}, TABLE)).resolves.toBe('id-1');
});

test('문구 찾기: 메시지 안에 코드가 있어도 찾고, 모르면 기본 안내', () => {
  expect(userMessageFor({ message: 'new row violates: THING_CLOSED' }, TABLE, '기본')).toBe('이미 끝난 일이에요.');
  expect(userMessageFor({ message: 'relation "x" does not exist' }, TABLE, '기본')).toBe('기본');
  expect(userMessageFor(undefined, TABLE, '기본')).toBe('기본');
});

test('결과 모름은 응답을 못 받은 저장과 알 수 없는 오류뿐, 보내기 전 검증은 거절로 본다', () => {
  expect(isOutcomeUnknown(new AbsenceServiceError('x', { outcome: 'unknown' }))).toBe(true);
  expect(isOutcomeUnknown(new AbsenceServiceError('x', { outcome: 'rejected' }))).toBe(false);
  expect(isOutcomeUnknown(new UserFacingError('휴게 시간은 0분에서 180분 사이로 적어 주세요.'))).toBe(false);
  expect(isOutcomeUnknown(new TypeError('Network request failed'))).toBe(true);
});

describe('저장 시간 제한(출퇴근 저장과 같은 15초)', () => {
  afterEach(() => { jest.useRealTimers(); });

  test('응답이 15초 안에 없으면 결과 모름으로 멈추고 요청을 취소한다', async () => {
    jest.useFakeTimers();
    const mockAbort = jest.fn((signal: AbortSignal) => new Promise(resolve => signal.addEventListener('abort', () => resolve({ data: null, error: null }))));
    mockRpc.mockReturnValueOnce({ then: () => new Promise(() => undefined), abortSignal: mockAbort });
    const pending = failure(callWriteRpc('set_x', {}, TABLE));
    await jest.advanceTimersByTimeAsync(WRITE_TIMEOUT_MS);
    const error = await pending;
    expect(error.outcome).toBe('unknown');
    expect(error.message).toBe(SAVE_UNKNOWN_MESSAGE);
    expect(mockAbort).toHaveBeenCalledTimes(1);
    expect(mockAbort.mock.calls[0][0].aborted).toBe(true);
  });

  test('취소 기능이 없는 응답도 시간이 지나면 멈춘다', async () => {
    jest.useFakeTimers();
    mockRpc.mockReturnValueOnce(new Promise(() => undefined));
    const pending = failure(callWriteRpc('set_x', {}, TABLE));
    await jest.advanceTimersByTimeAsync(WRITE_TIMEOUT_MS);
    expect((await pending).outcome).toBe('unknown');
  });
});
