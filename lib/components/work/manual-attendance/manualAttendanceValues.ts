/**
 * 관리자 출퇴근 기록 넣기 시트(확정 시안 O1 '퇴근 시각 넣기'·O8 '출퇴근 기록 고치기')의 순수 계산.
 * 시각은 매장 기준(한국) 벽시계로 고르고 기존 도우미(correctionDraft.draftTime)로 ISO로 바꾼다.
 * 자정을 넘기는 근무는 기존 규칙(lib/utils/overnightShift: 끝 < 시작이면 다음 날 끝, 같으면 잘못된 입력)을 따른다.
 * 서버(record_manual_attendance_v2)가 최종 판정하며 여기 검사는 보내기 전 안내용이다.
 */
import { draftTime, type PunchKind } from '../../../work/correctionDraft';
import { kstDateOf, kstTime, shortDateText } from '../../../work/dates';
import { OPEN_SHIFT_MS } from '../../../work/records';
import { clockMinutes, isOvernight } from '../../../utils/overnightShift';
import { PAY_REDUCTION_CONFIRM_REQUIRED_MESSAGE } from '../../../services/payReduction';

export type ManualMode = 'clock_out' | 'day';
export interface ClockTime { hour: number; minute: number }
export interface ManualDraft {
  /** day 모드에서만 쓴다(clock_out 모드는 이미 찍힌 출근 시각을 쓴다) */
  clockIn: ClockTime | null;
  clockOut: ClockTime | null;
  reason: string;
}
export interface ManualContext {
  mode: ManualMode;
  /** 매장 기준 근무 날짜 'YYYY-MM-DD' */
  workDate: string;
  /** clock_out 모드의 찍힌 출근 시각(ISO) */
  clockInAt: string | null | undefined;
  nowMs: number;
}
export interface ManualStep { kind: PunchKind; at: string }

/** 사유 최대 글자 수(정정 요청과 같다) */
export const MANUAL_REASON_MAX = 500;
/** 서버가 받는 미래 여유(5분) */
const FUTURE_SLACK_MS = 5 * 60 * 1000;
/** 시각을 처음 고를 때 휠이 서는 곳(근무표가 없을 때) */
export const DEFAULT_CLOCK: Record<PunchKind, ClockTime> = { clock_in: { hour: 9, minute: 0 }, clock_out: { hour: 18, minute: 0 } };

export function parseClock(value: string | null | undefined): ClockTime | null {
  const minutes = clockMinutes(value);
  if (minutes == null || minutes >= 24 * 60) return null;
  return { hour: Math.floor(minutes / 60), minute: minutes % 60 };
}

export const clockText = (time: ClockTime): string => `${String(time.hour).padStart(2, '0')}:${String(time.minute).padStart(2, '0')}`;

/** 근무표 시각이 있으면 그 값, 없으면 비워 둔다. 사유는 기본 문구 없이 비운다. */
export function initialManualDraft(mode: ManualMode, scheduleStart?: string | null, scheduleEnd?: string | null): ManualDraft {
  return { clockIn: mode === 'day' ? parseClock(scheduleStart) : null, clockOut: parseClock(scheduleEnd), reason: '' };
}

/** '이도윤 님 12월 3일(목) 퇴근 시각' / '이도윤 님 12월 3일(목) 근무 기록' */
export function manualTitle(name: string, workDate: string, mode: ManualMode): string {
  return `${name} 님 ${shortDateText(workDate)} ${mode === 'clock_out' ? '퇴근 시각' : '근무 기록'}`;
}

const isoAt = (date: string, kind: PunchKind, time: ClockTime, dayOffset: 0 | 1): string =>
  draftTime({ workDate: date, kind, punch: null }, { mode: 'add', dayOffset, hour: time.hour, minute: time.minute, reason: '' }) as string;

/** 출근 시각(ISO). day 모드는 고른 시각, clock_out 모드는 찍힌 출근. 모르면 null */
function clockInIso(ctx: ManualContext, draft: ManualDraft): string | null {
  if (ctx.mode === 'clock_out') return ctx.clockInAt && Number.isFinite(Date.parse(ctx.clockInAt)) ? ctx.clockInAt : null;
  return draft.clockIn ? isoAt(ctx.workDate, 'clock_in', draft.clockIn, 0) : null;
}

/** 퇴근이 출근보다 이르면(자정을 넘긴 근무) 다음 날 퇴근이다. */
export function outIsNextDay(ctx: ManualContext, draft: ManualDraft): boolean {
  const inAt = clockInIso(ctx, draft);
  return !!inAt && !!draft.clockOut && isOvernight(kstTime(inAt), clockText(draft.clockOut));
}

interface Times { inAt: string; outAt: string }
function times(ctx: ManualContext, draft: ManualDraft): Times | null {
  const inAt = clockInIso(ctx, draft);
  if (!inAt || !draft.clockOut) return null;
  const outAt = isoAt(kstDateOf(inAt), 'clock_out', draft.clockOut, outIsNextDay(ctx, draft) ? 1 : 0);
  return { inAt, outAt };
}

/** 저장을 막는 이유. 빈 문자열이면 보낼 수 있다(시각을 아직 안 골랐거나 사유가 비었으면 안내 없이 버튼만 꺼진다). */
export function manualProblem(ctx: ManualContext, draft: ManualDraft): string {
  if (draft.reason.trim().length > MANUAL_REASON_MAX) return `사유는 ${MANUAL_REASON_MAX}자까지 적을 수 있어요.`;
  const at = times(ctx, draft);
  if (!at) return '';
  const span = Date.parse(at.outAt) - Date.parse(at.inAt);
  if (span <= 0) return '퇴근 시각이 출근과 같아요. 다시 골라 주세요.';
  // 서버는 16시간 안의 출근·퇴근만 한 근무로 묶는다(그 밖이면 근무시간이 계산되지 않는다).
  if (span > OPEN_SHIFT_MS) return '16시간이 넘는 근무는 넣을 수 없어요. 시각을 확인해 주세요.';
  if (Date.parse(at.outAt) > ctx.nowMs + FUTURE_SLACK_MS) return '아직 오지 않은 시각이에요. 지금보다 이른 시각을 골라 주세요.';
  return '';
}

/** 보낼 순서(day: 출근 → 퇴근, clock_out: 퇴근만). 보낼 수 없으면 null */
export function manualSteps(ctx: ManualContext, draft: ManualDraft): ManualStep[] | null {
  const at = times(ctx, draft);
  if (!at || manualProblem(ctx, draft)) return null;
  const out: ManualStep = { kind: 'clock_out', at: at.outAt };
  return ctx.mode === 'day' ? [{ kind: 'clock_in', at: at.inAt }, out] : [out];
}

export function canSaveManual(ctx: ManualContext, draft: ManualDraft): boolean {
  return draft.reason.trim().length > 0 && manualSteps(ctx, draft) !== null;
}

const FAILURE_TEXT: Record<string, string> = {
  ATTENDANCE_OWNER_REQUIRED: '점장 본인 기록은 사장님이 넣어요. 사장님에게 요청해 주세요.',
  ATTENDANCE_ADMIN_REQUIRED: '출퇴근 기록은 사장님이나 점장님이 넣을 수 있어요.',
  ATTENDANCE_AUTH_REQUIRED: '다시 로그인한 뒤 넣어 주세요.',
  ATTENDANCE_NOT_EMPLOYEE: '지금 일하는 직원의 기록만 넣을 수 있어요.',
  ATTENDANCE_AFTER_LAST_DAY: '마지막 근무일 뒤 날짜예요. 직원 정보에서 마지막 근무일을 먼저 확인해 주세요.',
  ATTENDANCE_REASON_REQUIRED: '사유를 적어 주세요.',
  ATTENDANCE_INPUT_INVALID: '시각을 다시 확인해 주세요. 지금보다 늦은 시각은 넣을 수 없어요.',
  ATTENDANCE_ORDER_INVALID: '출근·퇴근 순서가 맞지 않아요. 시각을 확인해 주세요.',
  ATTENDANCE_TARGET_INVALID: '출근·퇴근 순서가 맞지 않아요. 시각을 확인해 주세요.',
  PAY_REDUCTION_CONFIRM_REQUIRED: PAY_REDUCTION_CONFIRM_REQUIRED_MESSAGE,
  ATTENDANCE_OFFLINE: '인터넷이 불안정해요. 잠시 후 다시 해 주세요.',
};
const FAILURE_DEFAULT = '저장하지 못했어요. 잠시 후 다시 해 주세요.';

/** 저장 실패 안내(해요체). 서버 원문은 보이지 않는다. */
export function manualFailureText(error: { code?: unknown } | null | undefined): string {
  const code = typeof error?.code === 'string' ? error.code : '';
  return Object.prototype.hasOwnProperty.call(FAILURE_TEXT, code) ? FAILURE_TEXT[code] : FAILURE_DEFAULT;
}

export const MANUAL_UNKNOWN_TEXT = '저장됐는지 확인하지 못했어요. 새로고침해서 확인해 주세요.';
export const MANUAL_PARTIAL_TEXT = '출근 시각은 넣었어요. 퇴근 시각을 다시 넣어 주세요.';
