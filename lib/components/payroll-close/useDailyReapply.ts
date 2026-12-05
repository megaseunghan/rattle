/**
 * S22 급여 마감: 파트타이머 명세를 일별 근무로 다시 넣는다('급여에 다시 넣기').
 * 길은 인건비 근무시간 패널의 '급여에 넣기'(DailyWorkPanel.apply)와 같다: 지금 명세(getMyPayroll, revision 포함) →
 * 그 달 일별 근무(getDailyWork) → applyDailyPayroll(세전·공제 계산과 유급 결근·쉰 날 복사는 서비스·서버가 한다).
 * 화면에서 금액 식을 새로 만들지 않는다. 명세가 없는 사람·점장 본인(서버가 거절)·정규직은 다시 넣지 않는다.
 */
import { useCallback, useRef } from 'react';
import type { Employee, Payroll } from '../../../types';
import { applyDailyPayroll, getDailyWork } from '../../services/dailyWork';
import { getMyPayroll } from '../../services/payroll';
import { UserFacingError } from '../../utils/error';
import { friendlyReason, hasDailySlip } from './closeGapModel';

const SLIP_GONE = '명세를 다시 불러온 뒤 확인해 주세요.';

interface Options {
  yearMonth: string;
  /** 화면이 가진 그 달 명세(명세가 있는지만 본다. 다시 넣을 때는 새로 받는다) */
  payrolls: readonly Payroll[];
  canChange: (employee: Employee) => boolean;
  /** 다시 넣은 뒤 명세 목록 새로 받기 */
  onApplied: () => Promise<unknown>;
  /** 다시 넣다가 더해 둔 주휴가 풀렸을 때(2단계 주휴 줄이 '다시 확인'으로 보이게) */
  onRestReleased: () => void;
}

/** 다시 넣지 못한 사람과 보여 줄 이유(첫 실패). */
export interface ReapplyOutcome { failed: Employee[]; reason: string | null }

/**
 * 서버가 '다시 넣어야 함'(needs_reapply)으로 알린 한 명세의 결과.
 * stale: 지금 명세가 그 줄의 명세가 아니거나 이미 정산됐다(오래된 줄로 방금 정산한 것을 풀지 않는다).
 */
export type ForcedOutcome = { kind: 'done' } | { kind: 'stale' } | { kind: 'failed'; reason: string | null };

const NOT_DAILY = '일별 근무로 만든 명세가 아니에요. 근무시간을 확인해 주세요.';

/**
 * 한 사람을 다시 넣는다. 그새 명세가 없어졌으면 null. 다시 넣으면 서버가 정산 완료를 푼다.
 * skipSettled: 쉰 날 답·출퇴근 기록 뒤에는 바뀐 것이 있으면 서버가 그 달 정산을 먼저 푼다. 정산 완료가 그대로면
 * 바뀐 것이 없으니(예: 직원 확인 요청만 보냄) 다시 넣지 않는다. 주휴 '다시 확인'은 근무표·휴게 규칙 변경으로 정산 완료 명세에도
 * 생기므로 건너뛰지 않는다.
 */
async function reapplyEmployee(employee: Employee, yearMonth: string, skipSettled: boolean): Promise<{ payroll: Payroll; released: boolean } | null> {
  const current = await getMyPayroll(employee.id, yearMonth);
  if (!current?.daily_work_snapshot || (skipSettled && current.is_settled)) return null;
  return applyCurrent(employee, yearMonth, current);
}

async function applyCurrent(employee: Employee, yearMonth: string, current: Payroll): Promise<{ payroll: Payroll; released: boolean }> {
  const rows = await getDailyWork(employee.store_id, employee.id, yearMonth);
  const saved = await applyDailyPayroll(employee, yearMonth, rows, current);
  return { payroll: saved, released: !!saved.weeklyRestReleased };
}

/** 서버가 알린 명세(payrollId)만 다시 넣는다. 일별 근무 명세가 아니면 실패(근무시간을 확인하게 한다). */
async function reapplyForced(employee: Employee, yearMonth: string, payrollId: string): Promise<ForcedOutcome & { released?: boolean }> {
  try {
    const current = await getMyPayroll(employee.id, yearMonth);
    if (!current || current.id !== payrollId || current.is_settled) return { kind: 'stale' };
    if (!current.daily_work_snapshot) return { kind: 'failed', reason: NOT_DAILY };
    const { released } = await applyCurrent(employee, yearMonth, current);
    return { kind: 'done', released };
  } catch (error) {
    return { kind: 'failed', reason: friendlyReason(error) };
  }
}

export function useDailyReapply(options: Options) {
  const ref = useRef(options);
  ref.current = options;

  /** 쉰 날 답·출퇴근 기록 뒤: 명세가 있는 파트타이머만 차례로 다시 넣는다. 한 사람이 실패해도 나머지는 계속한다. */
  /** 답·기록 뒤 다시 넣을 사람인지(명세가 있는 파트타이머, 점장 본인 제외). */
  const wants = useCallback((e: Employee): boolean => {
    const { yearMonth, payrolls, canChange } = ref.current;
    return e.employment_type === 'part_time' && canChange(e) && hasDailySlip(payrolls, e, yearMonth);
  }, []);

  const many = useCallback(async (employees: readonly Employee[]): Promise<ReapplyOutcome> => {
    const { yearMonth } = ref.current;
    const targets = employees.filter(wants);
    const failed: Employee[] = [];
    let reason: string | null = null;
    let released = false;
    for (const employee of targets) {
      try { released = (await reapplyEmployee(employee, yearMonth, true))?.released || released; }
      catch (error) { failed.push(employee); reason = reason ?? friendlyReason(error); }
    }
    if (targets.length > failed.length) {
      try { await ref.current.onApplied(); } catch { /* 목록 실패는 화면 오류로 보인다 */ }
      if (released) ref.current.onRestReleased();
    }
    return { failed, reason };
  }, [wants]);

  /** 주휴 '다시 확인': 먼저 다시 넣고 새 명세(revision)를 돌려준다. 못 넣으면 이유를 담아 던진다. */
  const one = useCallback(async (employee: Employee): Promise<Payroll> => {
    let result: Awaited<ReturnType<typeof reapplyEmployee>>;
    try { result = await reapplyEmployee(employee, ref.current.yearMonth, false); }
    catch (error) {
      const reason = friendlyReason(error);
      throw new UserFacingError(`급여에 다시 넣지 못했어요.${reason ? ` ${reason}` : ' 다시 시도해 주세요.'}`);
    }
    if (!result) throw new UserFacingError(SLIP_GONE);
    return result.payroll;
  }, []);

  const forced = useCallback(async (employee: Employee, payrollId: string): Promise<ForcedOutcome> => {
    const result = await reapplyForced(employee, ref.current.yearMonth, payrollId);
    if (result.kind === 'done') {
      try { await ref.current.onApplied(); } catch { /* 목록 실패는 화면 오류로 보인다 */ }
      if (result.released) ref.current.onRestReleased();
    }
    return result;
  }, []);

  return { many, one, wants, forced };
}
