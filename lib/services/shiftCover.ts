/**
 * 대타 신청·수락·취소와 날짜별 근무표 예외 조회(20261206100000·20261206110000, docs/intent/결원-대타-주휴-인건비.md 「대타」).
 * 누가 무엇을 할 수 있는지는 서버가 정한다(같은 매장·같은 고용 형태·근무 시작 전·먼저 수락한 한 명).
 * 휴대폰 알림은 lib/push/schedulePush.ts로 따로 요청한다(이 파일은 RPC만 부른다).
 */
import type { ScheduleDayException, ShiftCoverAcceptResult, ShiftCoverState } from '../../types';
import { UserFacingError } from '../utils/error';
import { callReadRpc, callWriteRpc, type ErrorTable } from './absenceRpc';

export const SHIFT_COVER_ERROR_MESSAGES: ErrorTable = {
  SHIFT_COVER_FORBIDDEN: '할 수 없는 요청이에요. 화면을 새로고침한 뒤 다시 확인해 주세요.',
  SHIFT_COVER_NOT_SCHEDULED: '근무표에 없는 날이에요. 근무가 있는 날을 골라 주세요.',
  SHIFT_COVER_PAST: '이미 시작했거나 지난 근무라 대타를 주고받을 수 없어요.',
  SHIFT_COVER_EXISTS: '이미 대타를 구하고 있거나 쉬는 날로 정한 날이에요.',
  SHIFT_COVER_CLOSED: '이미 다른 분이 수락했거나 취소된 요청이에요.',
  SHIFT_COVER_OVERLAP: '그 시간에 내 근무가 있어서 맡을 수 없어요.',
  SHIFT_COVER_TYPE_MISMATCH: '같은 근무 형태끼리만 대타를 주고받을 수 있어요.',
  STORE_ACCESS_DENIED: '이 매장의 근무를 볼 수 없어요. 매장을 다시 골라 주세요.',
  DAY_EXCEPTIONS_RANGE_INVALID: '날짜 범위를 다시 골라 주세요.',
};

/** 서버가 한 번에 돌려주는 기간(시작·끝 포함 62일). */
export const DAY_EXCEPTIONS_MAX_DAYS = 62;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const dayNumber = (date: string): number => Date.parse(`${date}T00:00:00Z`) / 86_400_000;

function assertRange(from: string, to: string): void {
  const valid = ISO_DATE.test(from) && ISO_DATE.test(to) && Number.isFinite(dayNumber(from)) && Number.isFinite(dayNumber(to))
    && to >= from && dayNumber(to) - dayNumber(from) < DAY_EXCEPTIONS_MAX_DAYS;
  if (!valid) throw new UserFacingError(SHIFT_COVER_ERROR_MESSAGES.DAY_EXCEPTIONS_RANGE_INVALID);
}

/**
 * 기간 안의 살아 있는 근무표 예외(대타로 쉼·대타 근무·결근·매장이 쉰 날). 금액 칸은 없다.
 * 동료에게는 대타 줄만, 본인·사장·점장에게는 전부 온다. 서버 적용 전이면 빈 목록.
 */
export async function getStoreDayExceptions(storeId: string, from: string, to: string): Promise<ScheduleDayException[]> {
  assertRange(from, to);
  return callReadRpc<ScheduleDayException[]>('get_store_day_exceptions', { p_store_id: storeId, p_from: from, p_to: to },
    () => [], SHIFT_COVER_ERROR_MESSAGES, data => (Array.isArray(data) ? data as ScheduleDayException[] : []));
}

const EMPTY_STATE = (): ShiftCoverState => ({ mine: [], open_for_me: [] });

/** 내 근무 탭 카드용: 내가 낸 요청(mine), 내가 받을 수 있는 요청(open_for_me). 서버 적용 전이면 대타 없음. */
export function getMyShiftCoverState(storeId: string): Promise<ShiftCoverState> {
  return callReadRpc<ShiftCoverState>('get_my_shift_cover_state', { p_store_id: storeId }, EMPTY_STATE, SHIFT_COVER_ERROR_MESSAGES,
    data => {
      const value = data as Partial<ShiftCoverState>;
      return { mine: Array.isArray(value.mine) ? value.mine : [], open_for_me: Array.isArray(value.open_for_me) ? value.open_for_me : [] };
    });
}

/** 본인의 다가오는 근무를 대타 요청으로 올린다. 요청 id를 돌려준다(휴대폰 알림 요청에 쓴다). */
export function requestShiftCover(storeId: string, workDate: string): Promise<string> {
  return callWriteRpc<string>('request_shift_cover', { p_store_id: storeId, p_work_date: workDate }, SHIFT_COVER_ERROR_MESSAGES);
}

/** 동료의 대타 요청을 수락한다(먼저 수락한 한 명만 성공). */
export function acceptShiftCover(requestId: string): Promise<ShiftCoverAcceptResult> {
  return callWriteRpc<ShiftCoverAcceptResult>('accept_shift_cover', { p_request_id: requestId }, SHIFT_COVER_ERROR_MESSAGES);
}

/** 수락 전 본인 요청을 취소한다. */
export async function cancelShiftCover(requestId: string): Promise<void> {
  await callWriteRpc<null>('cancel_shift_cover', { p_request_id: requestId }, SHIFT_COVER_ERROR_MESSAGES);
}
