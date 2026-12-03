/**
 * S51 출퇴근 정정 요청 내역(시안 ATT v1) 한 건을 화면 문구로 바꾼다.
 * 원래 기록은 요청할 때 남긴 스냅샷(original_snapshot)에서 읽고, 지금 기록으로 다시 맞추지 않는다.
 */
import type { AttendanceCorrectionStatus, AttendanceCorrectionWithHistory } from '../../types';
import { kstDate, kstDateOf, kstTime, longDateText } from './dates';
import { KIND_LABEL, type PunchKind } from './correctionDraft';

export interface CorrectionHistoryView {
  id: string;
  /** '12월 1일 월요일 퇴근' */
  heading: string;
  status: AttendanceCorrectionStatus;
  statusLabel: string;
  /** 줄 모양: 시각 바꾸기는 '원래 → 요청', 나머지는 시각 + 설명 */
  before: string | null;
  after: string | null;
  caption: string | null;
  reason: string;
  reply: string | null;
  /** '오늘 요청' · '11월 28일 요청' */
  requestedAt: string;
  cancellable: boolean;
}

export const STATUS_LABEL: Record<AttendanceCorrectionStatus, string> = {
  pending: '확인 대기', approved: '승인', rejected: '반려', cancelled: '취소',
};

function dayText(date: string): string {
  const [, month, day] = date.split('-').map(Number);
  return `${month}월 ${day}일`;
}

export function correctionHistoryView(row: AttendanceCorrectionWithHistory, nowMs: number): CorrectionHistoryView {
  const original = row.original_snapshot;
  const originalKind = (original?.kind ?? row.kind ?? 'clock_in') as PunchKind;
  const workDate = original?.work_date ?? (row.requested_time ? kstDateOf(row.requested_time) : kstDateOf(row.created_at));
  const originalTime = original ? kstTime(original.punched_at) : null;
  const requestedTime = row.requested_time ? kstTime(row.requested_time) : null;
  let before: string | null = null;
  let after: string | null = null;
  let caption: string | null = null;
  if (row.action === 'add') {
    after = requestedTime; caption = `${KIND_LABEL[(row.kind ?? originalKind) as PunchKind]} 기록 추가`;
  } else if (row.action === 'void') {
    before = originalTime; caption = '기록 지우기';
  } else if (row.kind && row.kind !== originalKind) {
    after = requestedTime ?? originalTime; caption = `${KIND_LABEL[originalKind]}을 ${KIND_LABEL[row.kind as PunchKind]}으로`;
  } else {
    before = originalTime; after = requestedTime;
  }
  const created = kstDateOf(row.created_at);
  return {
    id: row.id,
    heading: `${longDateText(workDate)} ${KIND_LABEL[originalKind]}`,
    status: row.status,
    statusLabel: STATUS_LABEL[row.status],
    before, after, caption,
    reason: row.reason,
    reply: row.review_note?.trim() ? row.review_note.trim() : null,
    requestedAt: created === kstDate(nowMs) ? '오늘 요청' : `${dayText(created)} 요청`,
    cancellable: row.status === 'pending',
  };
}

/** 취소 확인 창 설명: '12월 1일 퇴근 17:05 요청만 취소해요. 지금 출퇴근 기록은 그대로예요.' */
export function cancelMessage(view: CorrectionHistoryView): string {
  const time = view.after ?? view.before;
  const head = view.heading.replace(/ [일월화수목금토]요일/, '');
  return `${head}${time ? ` ${time}` : ''} 요청만 취소해요. 지금 출퇴근 기록은 그대로예요.`;
}
