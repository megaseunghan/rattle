/**
 * 출퇴근 정정 요청 고치기(시안 ATT v1 · WORK v2 고치기 시트)의 순수 계산.
 * 화면은 무엇을 고칠지(시각·종류·지우기·추가), 시·분, 날짜(퇴근만 다음 날)를 고르고, 이 모듈이 RPC 인자와 막는 이유를 만든다.
 * 서버(request_attendance_correction)가 최종 판정하며 여기 검사는 보내기 전 안내용이다.
 */
import type { AttendanceRpcArgs } from '../../types';
import { addDays, kstDateOf, kstTime, longDateText } from './dates';

export type PunchKind = 'clock_in' | 'clock_out';
export type CorrectionMode = 'change' | 'kind' | 'void' | 'add';
export type CorrectionArgs = Omit<AttendanceRpcArgs<'request_attendance_correction'>, 'p_store_id' | 'p_employee_id'>;

/** 정정 요청 사유 최대 글자 수(서버와 같다) */
export const REASON_MAX = 500;
/** 서버가 받는 미래 여유(5분) */
const FUTURE_SLACK_MS = 5 * 60 * 1000;
/** 서버가 받는 가장 오래된 시각(1년) */
const OLDEST_MS = 365 * 24 * 60 * 60 * 1000;

export interface CorrectionTarget {
  /** 근무일(KST YYYY-MM-DD). 익일 퇴근도 전날 근무일이다 */
  workDate: string;
  kind: PunchKind;
  /** 고칠 기록. 없으면 빠진 기록 추가 요청 */
  punch: { id: string; punched_at: string } | null;
  /** 같은 근무의 짝 기록(출근이면 퇴근). 순서 안내에만 쓴다 */
  partnerAt?: string | null;
  /** 빠진 기록의 기본 시각(ISO). 없으면 출근 09:00·퇴근 18:00 */
  defaultAt?: string | null;
}

export interface CorrectionDraft {
  mode: CorrectionMode;
  /** 0 = 근무일, 1 = 다음 날(퇴근만) */
  dayOffset: 0 | 1;
  hour: number;
  minute: number;
  reason: string;
}

export const KIND_LABEL: Record<PunchKind, string> = { clock_in: '출근', clock_out: '퇴근' };
export const otherKind = (kind: PunchKind): PunchKind => kind === 'clock_in' ? 'clock_out' : 'clock_in';

/** 고를 수 있는 고치기. 기록이 있으면 시각·종류·지우기, 없으면 추가만 */
export function availableModes(target: CorrectionTarget): CorrectionMode[] {
  return target.punch ? ['change', 'kind', 'void'] : ['add'];
}

function timeParts(iso: string, workDate: string): Pick<CorrectionDraft, 'dayOffset' | 'hour' | 'minute'> {
  const [hour, minute] = kstTime(iso).split(':').map(Number);
  return { dayOffset: kstDateOf(iso) > workDate ? 1 : 0, hour, minute };
}

export function initialDraft(target: CorrectionTarget): CorrectionDraft {
  const at = target.punch?.punched_at ?? target.defaultAt;
  const parts = at ? timeParts(at, target.workDate) : { dayOffset: 0 as const, hour: target.kind === 'clock_in' ? 9 : 18, minute: 0 };
  // 출근은 다음 날을 고를 수 없다(근무일이 바뀐다).
  return { mode: target.punch ? 'change' : 'add', ...parts, dayOffset: target.kind === 'clock_in' ? 0 : parts.dayOffset, reason: '' };
}

/** 휠·날짜로 고른 시각(ISO). 종류·지우기는 원래 시각을 그대로 쓴다 */
export function draftTime(target: CorrectionTarget, draft: CorrectionDraft): string | null {
  if (draft.mode === 'void') return null;
  if (draft.mode === 'kind') return target.punch?.punched_at ?? null;
  const date = addDays(target.workDate, draft.dayOffset);
  const hh = String(draft.hour).padStart(2, '0');
  const mm = String(draft.minute).padStart(2, '0');
  return new Date(`${date}T${hh}:${mm}:00+09:00`).toISOString();
}

/** 시트 제목: '퇴근 시각 고치기' · '퇴근을 출근으로 바꾸기' · '퇴근 기록 지우기 요청' · '출근 기록 추가 요청' */
export function correctionTitle(target: CorrectionTarget, mode: CorrectionMode): string {
  const kind = KIND_LABEL[target.kind];
  if (mode === 'kind') return `${kind}을 ${KIND_LABEL[otherKind(target.kind)]}으로 바꾸기`;
  if (mode === 'void') return `${kind} 기록 지우기 요청`;
  if (mode === 'add') return `${kind} 기록 추가 요청`;
  return `${kind} 시각 고치기`;
}

export function modeLabel(target: CorrectionTarget, mode: CorrectionMode): string {
  if (mode === 'kind') return `${KIND_LABEL[otherKind(target.kind)]}이었어요`;
  if (mode === 'void') return '잘못 찍었어요';
  if (mode === 'add') return '기록 추가';
  return '시각이 달라요';
}

export function submitLabel(mode: CorrectionMode): string {
  if (mode === 'void') return '지우기 요청하기';
  if (mode === 'add') return '추가 요청하기';
  return '수정 요청하기';
}

/** '12월 1일 월요일 · 지금 기록 퇴근 17:42' 또는 '12월 2일 화요일 · 출근 기록이 없어요' */
export function currentRecordText(target: CorrectionTarget): string {
  const day = longDateText(target.workDate);
  if (!target.punch) return `${day} · ${KIND_LABEL[target.kind]} 기록이 없어요`;
  const next = kstDateOf(target.punch.punched_at) > target.workDate ? '다음 날 ' : '';
  return `${day} · 지금 기록 ${KIND_LABEL[target.kind]} ${next}${kstTime(target.punch.punched_at)}`;
}

/**
 * 보내기 전에 막는 이유. 빈 문자열이면 보낼 수 있다.
 * 사유가 비어 있으면 안내 없이 버튼만 꺼진다(`canSubmit`).
 */
export function draftProblem(target: CorrectionTarget, draft: CorrectionDraft, nowMs: number): string {
  if (draft.reason.trim().length > REASON_MAX) return `사유는 ${REASON_MAX}자까지 적을 수 있어요`;
  if (draft.mode === 'void') return '';
  const at = draftTime(target, draft);
  if (!at) return '';
  const ms = Date.parse(at);
  if (ms > nowMs + FUTURE_SLACK_MS) return '아직 오지 않은 시각이에요';
  // 종류 바꾸기도 원래 시각을 보내므로 서버의 1년 기준을 똑같이 받는다.
  if (ms < nowMs - OLDEST_MS) return '1년이 지난 기록은 고칠 수 없어요';
  if (draft.mode === 'kind') return '';
  if (draft.mode === 'change' && target.punch && kstTime(target.punch.punched_at) === kstTime(at)
    && kstDateOf(target.punch.punched_at) === kstDateOf(at)) return '지금 기록과 같은 시각이에요';
  if (target.partnerAt) {
    const partner = Date.parse(target.partnerAt);
    if (target.kind === 'clock_in' && ms > partner) return '출근 시각이 퇴근보다 늦어요';
    if (target.kind === 'clock_out' && ms < partner) return '퇴근 시각이 출근보다 빨라요';
  }
  return '';
}

export function canSubmit(target: CorrectionTarget, draft: CorrectionDraft, nowMs: number): boolean {
  return draft.reason.trim().length > 0 && draftProblem(target, draft, nowMs) === ''
    && availableModes(target).includes(draft.mode);
}

/** RPC 인자. 보낼 수 없으면 null */
export function correctionArgs(target: CorrectionTarget, draft: CorrectionDraft, nowMs: number): CorrectionArgs | null {
  if (!canSubmit(target, draft, nowMs)) return null;
  const reason = draft.reason.trim();
  if (draft.mode === 'add') {
    return { p_action: 'add', p_target_punch_id: null, p_kind: target.kind, p_time: draftTime(target, draft), p_reason: reason };
  }
  if (!target.punch) return null;
  if (draft.mode === 'void') {
    return { p_action: 'void', p_target_punch_id: target.punch.id, p_kind: null, p_time: null, p_reason: reason };
  }
  if (draft.mode === 'kind') {
    return { p_action: 'change', p_target_punch_id: target.punch.id, p_kind: otherKind(target.kind), p_time: target.punch.punched_at, p_reason: reason };
  }
  return { p_action: 'change', p_target_punch_id: target.punch.id, p_kind: target.kind, p_time: draftTime(target, draft), p_reason: reason };
}
