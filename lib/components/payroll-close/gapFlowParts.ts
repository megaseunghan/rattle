/**
 * S22 급여 마감 1단계 흐름의 조각: 화면 안 상태, 쉰 날 답 저장, '급여에 다시 넣기'(답·기록 뒤·서버가 알린 명세).
 * useCloseGapFlow가 묶는다. 저장은 locked로 한 번에 하나만 한다.
 */
import { useCallback, useEffect, useState } from 'react';
import { Alert } from 'react-native';
import type { Employee, Payroll } from '../../../types';
import { restDayDefaultPaid, type GapRow, type RestDayGapRow, type StoreClosedGapRow } from '../../payroll/close';
import { PayrollRevisionConflictError } from '../../services/payroll';
import type { RestDayAnswerInput } from '../../services/payrollClose';
import type { AbsenceSaveResult } from '../../types/payrollAbsence';
import { getErrorMessage } from '../../utils/error';
import { needsDeductAsk, reapplyFailedText, reapplyKey, restDayKey, type AnsweredPerson, type ReapplyRow } from './closeGapModel';
import type { RowNotice } from './GapRows';
import type { RestSheetTarget } from './RestDaySheet';
import type { ForcedOutcome, ReapplyOutcome } from './useDailyReapply';

const SAVE_FAILED = '저장하지 못했어요. 다시 시도해 주세요.';
const RECALC_FAILED = '답은 저장했어요. 명세를 다시 계산하지 못했어요. 인건비에서 다시 계산해 주세요.';
const BUSY_ELSEWHERE = '다른 저장이 끝난 뒤 다시 넣어 주세요.';
const RECALC_CONFLICT = '답은 저장했어요. 다른 곳에서 급여가 바뀌어 명세를 다시 계산하지 못했어요.';
const FIX_CONFLICT = '다른 곳에서 급여가 바뀌었어요. 다시 눌러 주세요.';
const STALE: RowNotice = { text: '이미 처리된 명세예요. 다시 불러왔어요.', tone: 'info' };

export interface GapFlowOptions {
  yearMonth: string;
  /** 매장·월이 바뀌면 화면 안 상태를 버린다 */
  scope: string;
  active: boolean;
  slipGaps: readonly GapRow[];
  employees: readonly Employee[];
  canChange: (employee: Employee) => boolean;
  guardWrite: () => boolean;
  /** 정규직 명세가 있으면 그 명세를 다시 계산하는 약속(recalculate), 없으면 null */
  recalcRegular: (employee: Employee) => Promise<unknown> | null;
  /** 화면이 가진 그 사람의 그 달 명세 */
  slipOf: (employee: Employee) => Payroll | null;
  refetchPayrolls: () => Promise<unknown>;
  /** 명세가 있는 파트타이머를 일별 근무로 다시 넣는다(쉰 날 답·기록 뒤) */
  reapplyPart: (employees: readonly Employee[]) => Promise<ReapplyOutcome>;
  /** 서버가 알린 명세(payrollId)만 다시 넣는다 */
  reapplyForced: (employee: Employee, payrollId: string) => Promise<ForcedOutcome>;
  /** 근무시간 패널 열기(다시 넣기가 근무시간 확인 때문에 실패했을 때) */
  openWork: (employee: Employee) => void;
  /** 답·기록 뒤 다시 넣을 사람인지(명세가 있는 파트타이머) */
  reapplyWanted: (employee: Employee) => boolean;
}

export interface SaveTarget { key: string; busy: string; employee: Employee; previousDeduct: boolean; inSheet: boolean }

/** 화면 안에서만 기억하는 상태(펼친 날짜·펼쳐 보기·저장 중·줄 문구·시트). 매장·월이 바뀌면 버린다. */
export function useGapState(scope: string) {
  const [dates, setDates] = useState<ReadonlySet<string>>(new Set());
  const [reviewing, setReviewing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [notices, setNotices] = useState<Readonly<Record<string, RowNotice>>>({});
  const [sheet, setSheet] = useState<RestSheetTarget | null>(null);
  const [sheetError, setSheetError] = useState<string | null>(null);
  useEffect(() => { setDates(new Set()); setReviewing(false); setNotices({}); setSheet(null); setSheetError(null); }, [scope]);
  const setNotice = useCallback((key: string, notice: RowNotice | null) => setNotices(prev => {
    const { [key]: _removed, ...rest } = prev;
    return notice ? { ...rest, [key]: notice } : rest;
  }), []);
  return { dates, setDates, reviewing, setReviewing, busy, setBusy, notices, setNotice, sheet, setSheet, sheetError, setSheetError };
}

export type GapState = ReturnType<typeof useGapState>;
export type Locked = <T>(busy: string, write: () => Promise<T>) => Promise<T | null>;

interface GapQuery {
  answer: (input: RestDayAnswerInput) => Promise<AbsenceSaveResult<unknown>>;
  answerStoreClosed: (workDate: string) => Promise<AbsenceSaveResult<unknown>>;
  refetch: () => Promise<unknown>;
}

export interface GapCtx { o: GapFlowOptions; q: GapQuery; g: GapState; locked: Locked }

function refreshNotice(reload: () => void): RowNotice {
  return { text: '저장됐어요. 새로고침이 필요해요', tone: 'info', action: { label: '다시 불러오기', onPress: reload } };
}

async function reloadPayrolls(o: GapFlowOptions): Promise<void> {
  try { await o.refetchPayrolls(); } catch { /* 목록 실패는 화면 오류로 보인다 */ }
}

/** 정규직: 하루치 공제가 바뀌었고 명세가 있으면 다시 계산한다. 실패하면 문구, 아니면 null. revision 충돌이면 목록을 다시 받는다. */
async function recalcNotice(o: GapFlowOptions, t: SaveTarget, input: RestDayAnswerInput): Promise<RowNotice | null> {
  if ((input.deduct ?? false) === t.previousDeduct) return null;
  const recalc = o.recalcRegular(t.employee);
  if (!recalc) return null;
  try { await recalc; return null; } catch (error) {
    if (!(error instanceof PayrollRevisionConflictError)) return { text: RECALC_FAILED, tone: 'error' };
    await reloadPayrolls(o);
    return { text: RECALC_CONFLICT, tone: 'error' };
  }
}

/** 파트타이머 줄: 그 명세만 다시 넣는다. 실패하면 [근무시간 보기]로 근무시간 패널을 열 수 있게 한다. */
async function fixDaily(o: GapFlowOptions, row: ReapplyRow): Promise<RowNotice | null> {
  const result = await o.reapplyForced(row.employee, row.payrollId);
  if (result.kind === 'done') return null;
  if (result.kind === 'stale') return STALE;
  return { text: `급여에 다시 넣지 못했어요. ${result.reason ?? '다시 시도해 주세요.'}`, tone: 'error',
    action: { label: '근무시간 보기', onPress: () => o.openWork(row.employee) } };
}

/** 정규직 줄: 화면이 가진 명세가 그 줄의 명세이고 정산 전일 때만 다시 계산한다(오래된 줄로 정산을 풀지 않는다). */
async function fixRegular(o: GapFlowOptions, row: ReapplyRow): Promise<RowNotice | null> {
  const slip = o.slipOf(row.employee);
  const recalc = slip && slip.id === row.payrollId && !slip.is_settled ? o.recalcRegular(row.employee) : null;
  if (!recalc) { await reloadPayrolls(o); return STALE; }
  try { await recalc; return null; } catch (error) {
    if (!(error instanceof PayrollRevisionConflictError)) return { text: `명세를 다시 만들지 못했어요. ${getErrorMessage(error, '다시 시도해 주세요.')}`, tone: 'error' };
    await reloadPayrolls(o);
    return { text: FIX_CONFLICT, tone: 'error' };
  }
}

/** 급여에 다시 넣기: 답·기록 뒤(명세가 있는 사람), 서버가 알린 '다시 넣을 명세' 줄(끝나면 빠진 것을 새로 받아 줄이 사라진다). */
export function gapReapplyActions({ o, q, g, locked }: GapCtx) {
  /** 다시 넣고 빠진 것을 새로 받는다. 실패하면 [다시 넣기] 문구를 돌려주고, 문구가 보이게 1단계를 펼친 채 둔다. */
  async function reapplyNotice(key: string, employees: readonly Employee[]): Promise<RowNotice | null> {
    const { failed, reason } = await o.reapplyPart(employees);
    void q.refetch();
    if (!failed.length) return null;
    g.setReviewing(true);
    return { text: reapplyFailedText(reason), tone: 'error', action: { label: '다시 넣기', onPress: () => retryReapply(key, failed) } };
  }

  function retryReapply(key: string, employees: readonly Employee[]) {
    void locked(`${key}:reapply`, async () => { g.setNotice(key, null); g.setNotice(key, await reapplyNotice(key, employees)); });
  }

  /**
   * 출퇴근 기록을 넣은 뒤: 빠진 것을 새로 받고(그 줄이 사라진다) 명세가 있으면 다시 넣는다.
   * 줄이 없어지니 실패는 알림으로. 다른 저장 중이라 건너뛰었어도 실패와 같이 알리고 [다시 넣기]를 준다.
   */
  function afterRecord(employee: Employee) {
    void q.refetch();
    if (!o.reapplyWanted(employee)) return;
    void (async () => {
      const done = await locked(`record:${employee.id}`, () => o.reapplyPart([employee]));
      const outcome = done ?? { failed: [employee], reason: BUSY_ELSEWHERE };
      if (!outcome.failed.length) return;
      Alert.alert('급여에 다시 넣지 못했어요', outcome.reason ?? '잠시 뒤 다시 넣어 주세요.',
        [{ text: '닫기', style: 'cancel' }, { text: '다시 넣기', onPress: () => afterRecord(employee) }]);
    })();
  }

  function fixReapply(row: ReapplyRow) {
    const key = reapplyKey(row.employee.id);
    void locked(`${key}:0`, async () => {
      g.setNotice(key, null);
      g.setNotice(key, await (row.kind === 'daily' ? fixDaily(o, row) : fixRegular(o, row)));
      await q.refetch();
    });
  }

  return { reapplyNotice, afterRecord, fixReapply };
}

/** 쉰 날 답 저장: 파트타이머는 명세 다시 넣기, 정규직은 공제가 바뀌면 다시 계산. 답 저장 실패만 실패로 보인다. */
type ReapplyNotice = (key: string, employees: readonly Employee[]) => Promise<RowNotice | null>;

export function gapAnswerActions(ctx: GapCtx, answered: readonly AnsweredPerson[], reapplyNotice: ReapplyNotice) {
  const { o, q, g, locked } = ctx;
  const reload = () => { void q.refetch(); };

  async function save(input: RestDayAnswerInput, t: SaveTarget): Promise<boolean> {
    const ok = await locked(t.busy, async () => {
      g.setNotice(t.key, null);
      g.setSheetError(null);
      try {
        const result = await q.answer(input);
        const follow = t.employee.employment_type === 'part_time' ? await reapplyNotice(t.key, [t.employee]) : await recalcNotice(o, t, input);
        g.setNotice(t.key, follow ?? (result.refreshRequired ? refreshNotice(reload) : null));
        return true;
      } catch (error) {
        const message = getErrorMessage(error, SAVE_FAILED);
        if (t.inSheet) g.setSheetError(message); else g.setNotice(t.key, { text: message, tone: 'error' });
        return false;
      }
    });
    return ok === true;
  }

  const previousDeduct = (employeeId: string, date: string) =>
    answered.some(a => a.employee.id === employeeId && a.work_date === date && a.deduct_pay);

  /** 쉰 날 줄의 두 버튼. 정규직 무단결근은 공제를 먼저 묻는다. */
  function answerGap(gap: RestDayGapRow, index: 0 | 1) {
    const key = restDayKey(gap.employee.id, gap.work_date);
    if (index === 1 && needsDeductAsk(gap.employee, 'absence_unexcused', false)) {
      g.setSheetError(null);
      g.setSheet({ mode: 'deduct', employee: gap.employee, workDate: gap.work_date, kind: 'absence_unexcused', isPaid: null, rowKey: key });
      return;
    }
    const input: RestDayAnswerInput = index === 0
      ? { employeeId: gap.employee.id, workDate: gap.work_date, kind: 'absence_approved', isPaid: restDayDefaultPaid(gap.employee.employment_type), deduct: false }
      : { employeeId: gap.employee.id, workDate: gap.work_date, kind: 'absence_unexcused', isPaid: null, deduct: false };
    void save(input, { key, busy: `${key}:${index}`, employee: gap.employee, previousDeduct: false, inSheet: false });
  }

  return { save, previousDeduct, answerGap, answerStoreClosed: storeClosedAction(ctx, reapplyNotice) };
}

/** 매장이 쉰 날로 한 번에 답하고, 그날 근무표에 있던 파트타이머 명세를 차례로 다시 넣는다. */
function storeClosedAction({ q, g, locked }: GapCtx, reapplyNotice: ReapplyNotice) {
  return (gap: StoreClosedGapRow) => {
    const key = `closed:${gap.work_date}`;
    void locked(`${key}:0`, async () => {
      g.setNotice(key, null);
      try {
        const result = await q.answerStoreClosed(gap.work_date);
        const follow = await reapplyNotice(key, gap.employees);
        g.setNotice(key, follow ?? (result.refreshRequired ? refreshNotice(() => { void q.refetch(); }) : null));
      } catch (error) {
        g.setNotice(key, { text: getErrorMessage(error, SAVE_FAILED), tone: 'error' });
      }
    });
  };
}
