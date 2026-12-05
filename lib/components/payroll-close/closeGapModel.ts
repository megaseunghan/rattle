/**
 * S22 급여 마감 1단계(빠진 것 채우기)의 화면용 순수 계산: 줄 묶음·답 문구·'바꾸기' 선택지·하루치 공제 미리보기.
 * 서버 호출은 하지 않는다. 금액 미리보기는 서버 답(deduct_amount)이 오기 전까지만 쓴다.
 */
import type { AnsweredRestDay, Employee, Payroll, PayrollCloseRestDay } from '../../../types';
import { closeGapKey, restDayDefaultPaid, type CloseGapRow, type RestDayGapRow } from '../../payroll/close';
import { probationFactorOn } from '../../payroll/probation';
import { regularDayDeduction } from '../../utils/regularWages';
import { formatMonthDayWeekday } from '../../utils/payday';
import { UserFacingError } from '../../utils/error';

export type AnsweredPerson = AnsweredRestDay & { employee: Employee };

/** 쉰 날 묶음 안의 한 줄: 답할 줄, 사람별로 답한 줄, 매장이 쉰 날로 답한 날짜 묶음. */
export type RestItem =
  | { type: 'gap'; key: string; date: string; gap: CloseGapRow }
  | { type: 'answered'; key: string; date: string; answer: AnsweredPerson }
  | { type: 'answered_closed'; key: string; date: string; answers: AnsweredPerson[] };

export interface GapSections {
  slips: CloseGapRow[];
  openPunches: CloseGapRow[];
  rest: RestItem[];
}

const isPart = (employee: Pick<Employee, 'employment_type'>) => employee.employment_type === 'part_time';

/** '각자 고르기'를 고른 날짜의 매장이 쉰 날 줄을 사람별 쉰 날 줄로 펼친다(근무 시각은 서버 rest_days에서). */
export function splitStoreClosed(rows: readonly CloseGapRow[], dates: ReadonlySet<string>, restDays: readonly PayrollCloseRestDay[]): CloseGapRow[] {
  if (dates.size === 0) return [...rows];
  const slot = new Map(restDays.map(d => [`${d.employee_id}:${d.work_date}`, d]));
  return rows.flatMap((row): CloseGapRow[] => {
    if (row.kind !== 'store_closed_day' || !dates.has(row.work_date)) return [row];
    return row.employees.map((employee): RestDayGapRow => {
      const day = slot.get(`${employee.id}:${row.work_date}`);
      return { kind: 'rest_day', employee, work_date: row.work_date, start_time: day?.start_time ?? null, end_time: day?.end_time ?? null };
    });
  });
}

/** 1단계 줄을 묶음으로 나눈다. 매장이 쉰 날로 답한 날은 한 줄로 묶고, dates(펼친 날짜)는 사람별로 보인다. */
export function buildGapSections(pending: readonly CloseGapRow[], answered: readonly AnsweredPerson[], dates: ReadonlySet<string>): GapSections {
  const slips = pending.filter(g => g.kind === 'regular_slip' || g.kind === 'part_minutes');
  const openPunches = pending.filter(g => g.kind === 'open_punch');
  const rest: RestItem[] = pending.flatMap((gap): RestItem[] =>
    gap.kind === 'rest_day' || gap.kind === 'store_closed_day' ? [{ type: 'gap', key: closeGapKey(gap), date: gap.work_date, gap }] : []);
  const closedByDate = new Map<string, AnsweredPerson[]>();
  for (const answer of answered) {
    if (answer.kind === 'store_closed' && !dates.has(answer.work_date)) {
      closedByDate.set(answer.work_date, [...(closedByDate.get(answer.work_date) ?? []), answer]);
    } else {
      rest.push({ type: 'answered', key: `answered:${answer.employee.id}:${answer.work_date}`, date: answer.work_date, answer });
    }
  }
  for (const [date, answers] of closedByDate) rest.push({ type: 'answered_closed', key: `answered_closed:${date}`, date, answers });
  const order = (item: RestItem) => (item.type === 'answered_closed' || (item.type === 'gap' && item.gap.kind === 'store_closed_day') ? 0 : 1);
  const nameOf = (item: RestItem) => (item.type === 'answered' ? item.answer.employee.name : item.type === 'gap' && 'employee' in item.gap ? item.gap.employee.name : '');
  return { slips, openPunches, rest: [...rest].sort((a, b) => a.date.localeCompare(b.date) || order(a) - order(b) || nameOf(a).localeCompare(nameOf(b))) };
}

/** 한 사람·한 날의 key(답하기 전 줄과 답한 줄이 같은 자리 문구를 쓴다). */
export function restDayKey(employeeId: string, date: string): string {
  return `day:${employeeId}:${date}`;
}

/** 저장 중 표시·결과 문구의 자리 key. 매장이 쉰 날은 날짜 하나. */
export function restItemKey(item: RestItem): string {
  if (item.type === 'answered') return restDayKey(item.answer.employee.id, item.date);
  if (item.type === 'answered_closed') return `closed:${item.date}`;
  if (item.gap.kind === 'store_closed_day') return `closed:${item.date}`;
  return 'employee' in item.gap ? restDayKey(item.gap.employee.id, item.date) : item.key;
}

/** '11:00–17:00'. 시각을 모르면 빈 문자열. */
export function timeRange(start: string | null, end: string | null): string {
  return start && end ? `${start.slice(0, 5)}–${end.slice(0, 5)}` : '';
}

/** 서버 시각('11:00:00')을 시트 기본값('11:00')으로. 모르면 null. */
export function hhmm(time: string | null | undefined): string | null {
  return time ? time.slice(0, 5) : null;
}

/** '1월 9일(토) 11:00–17:00' */
export function dayLine(date: string, start: string | null, end: string | null): string {
  const range = timeRange(start, end);
  return range ? `${formatMonthDayWeekday(date)} ${range}` : formatMonthDayWeekday(date);
}

/** 답한 줄의 칩 문구. */
export function answerLabel(answer: Pick<AnsweredRestDay, 'kind' | 'is_paid'>): string {
  if (answer.kind === 'store_closed') return '매장이 쉰 날';
  if (answer.kind === 'absence_unexcused') return '무단결근';
  return answer.is_paid ? '승인한 결근 · 유급' : '승인한 결근 · 무급';
}

/** '파트타이머 3명은 지급 없음 · 정규직 2명은 월급 그대로'(0명인 쪽은 뺀다). */
export function storeClosedSummary(employees: readonly Pick<Employee, 'employment_type'>[]): string {
  const part = employees.filter(isPart).length;
  const regular = employees.length - part;
  return [part ? `파트타이머 ${part}명은 지급 없음` : null, regular ? `정규직 ${regular}명은 월급 그대로` : null].filter(Boolean).join(' · ');
}

/** 정규직에게 하루치 공제를 물어야 하는 답인지(무단결근, 무급 승인 결근). 파트타이머는 묻지 않는다. */
export function needsDeductAsk(employee: Pick<Employee, 'employment_type'>, kind: AnsweredRestDay['kind'] | null, isPaid: boolean | null): boolean {
  if (isPart(employee) || kind == null) return false;
  return kind === 'absence_unexcused' || (kind === 'absence_approved' && isPaid === false);
}

/** 정규직 하루치 공제 미리보기(서버 답이 오기 전). 기본급을 모르면 null. */
export function deductPreview(employee: Employee, workDate: string): number | null {
  const base = Number(employee.base_salary);
  if (!Number.isFinite(base) || base <= 0) return null;
  try {
    return regularDayDeduction({ baseSalary: base, factor: probationFactorOn(employee, workDate), yearMonth: workDate.slice(0, 7) });
  } catch {
    return null;
  }
}

/** 그 달 달력 일수. */
export function monthDays(yearMonth: string): number {
  const [year, month] = yearMonth.split('-').map(Number);
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** 답하기 입력(누르면 바로 저장하거나, 정규직이면 공제를 먼저 묻는다). */
export interface AnswerChoice { kind: 'absence_approved' | 'absence_unexcused' | null; isPaid: boolean | null }

export interface ChangeOption { label: string; choice: AnswerChoice; askDeduct: boolean }

function option(label: string, employee: Employee, choice: AnswerChoice): ChangeOption {
  return { label, choice, askDeduct: needsDeductAsk(employee, choice.kind, choice.isPaid) };
}

/**
 * '바꾸기' 선택지. 유급↔무급, 다른 답으로 바꾸기, 답 지우기. 정규직 무단결근·무급 결근은 하루치 공제를 다시 고를 수 있다.
 * 처음 답할 때와 같은 규칙: 승인한 결근 기본값은 파트타이머 무급, 정규직 유급.
 */
export function changeOptions(answer: AnsweredPerson): ChangeOption[] {
  const { employee } = answer;
  const approved = (label: string) => option(label, employee, { kind: 'absence_approved', isPaid: restDayDefaultPaid(employee.employment_type) });
  const unexcused = (label: string) => option(label, employee, { kind: 'absence_unexcused', isPaid: false });
  const clear = option('답 지우기', employee, { kind: null, isPaid: null });
  if (answer.kind === 'store_closed') return [approved('승인한 결근'), unexcused('무단결근'), clear];
  if (answer.kind === 'absence_unexcused') {
    const again = needsDeductAsk(employee, 'absence_unexcused', false) ? [unexcused('하루치 공제 다시 고르기')] : [];
    return [...again, approved('승인한 결근으로 바꾸기'), clear];
  }
  const flip = option(answer.is_paid ? '무급으로 바꾸기' : '유급으로 바꾸기', employee, { kind: 'absence_approved', isPaid: !answer.is_paid });
  const again = !answer.is_paid && needsDeductAsk(employee, 'absence_approved', false)
    ? [option('하루치 공제 다시 고르기', employee, { kind: 'absence_approved', isPaid: false })] : [];
  return [flip, ...again, unexcused('무단결근으로 바꾸기'), clear];
}

/** 정규직의 공제한 날 줄('무단결근 1일 · 83,871원 뺌'). 공제가 없으면 null, 금액을 모르는 날이 있으면 금액을 뺀다. */
export function deductedNote(answers: readonly AnsweredRestDay[]): string | null {
  const deducted = answers.filter(a => a.deduct_pay);
  if (deducted.length === 0) return null;
  const label = deducted.every(a => a.kind === 'absence_unexcused') ? '무단결근' : '결근';
  const known = deducted.every(a => a.deduct_amount != null);
  const sum = deducted.reduce((total, a) => total + Number(a.deduct_amount ?? 0), 0);
  return known ? `${label} ${deducted.length}일 · ${sum.toLocaleString('ko-KR')}원 뺌` : `${label} ${deducted.length}일 하루치 뺌`;
}

// ─── 명세 다시 넣기·정산 거절(쉰 날 답·주휴가 명세와 어긋날 때) ─────────────────────

/** 일별 근무로 만든 그 달 명세가 이미 있는지. 없으면 다시 넣지 않는다(1단계 '명세 빠짐' 줄에서 만들 때 반영된다). */
export function hasDailySlip(payrolls: readonly Payroll[], employee: Pick<Employee, 'id'>, yearMonth: string): boolean {
  return payrolls.some(p => p.employee_id === employee.id && p.year_month === yearMonth && p.daily_work_snapshot != null);
}

export const REAPPLY_FAILED = '쉰 날은 저장했어요. 급여에 다시 넣지 못했어요.';

/** 다시 넣기 실패 문구. 고칠 수 있는 이유(근무시간 확인 전 등)가 있으면 뒤에 붙인다. */
export function reapplyFailedText(reason: string | null): string {
  return reason ? `${REAPPLY_FAILED} ${reason}` : REAPPLY_FAILED;
}

/** 오류에서 화면에 보여도 되는 이유만 꺼낸다(DB 원문은 버린다). */
export function friendlyReason(error: unknown): string | null {
  return error instanceof UserFacingError ? error.message : null;
}

/** 서버가 정산을 막은 이유와 돌아갈 단계. */
export interface SettleBlock { text: string; step: 1 | 2; back: string }

const BACK_TO_GAPS = '빠진 것 다시 보기';
const REVIEW_BLOCKS: Readonly<Record<string, SettleBlock>> = {
  DAILY_WORK_REVIEW_REQUIRED: { text: '쉰 날 답이 바뀐 명세가 있어요. 다시 넣은 뒤 정산해 주세요.', step: 1, back: BACK_TO_GAPS },
  WEEKLY_REST_CHANGED: { text: '주휴수당을 다시 확인해야 하는 명세가 있어요.', step: 2, back: '주휴수당 다시 보기' },
};

/**
 * 정산 거절을 화면 안내로. gateMessage는 퇴근 없는 날·답 안 한 쉰 날(서비스 settleBlockMessage) 문구다.
 * 쉰 날 답이 바뀐 명세는 1단계, 주휴를 다시 확인해야 하는 명세는 2단계로 돌아간다. 해당하지 않으면 null.
 */
export function settleBlockOf(error: unknown, gateMessage: string | null): SettleBlock | null {
  if (gateMessage) return { text: gateMessage, step: 1, back: BACK_TO_GAPS };
  const raw = (error as { message?: unknown } | null | undefined)?.message;
  const message = typeof raw === 'string' ? raw : '';
  const code = Object.keys(REVIEW_BLOCKS).find(key => message.includes(key));
  return code ? REVIEW_BLOCKS[code] : null;
}
