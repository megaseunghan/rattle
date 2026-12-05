/**
 * S22 급여 마감 흐름 묶음: 1단계(빠진 것)·2단계(주휴)·출퇴근 기록 시트와 그 사이의 '급여에 다시 넣기'를 잇는다.
 * - 쉰 날 답·기록 넣기 뒤: 명세가 있는 파트타이머를 다시 넣고, 주휴가 풀렸으면 주휴 예상을 새로 받는다.
 * - 주휴 '다시 확인': 다시 넣기 → 주휴 더하기를 한 번에.
 */
import { useRef } from 'react';
import type { Employee, Payroll } from '../../../types';
import type { CloseRow, GapRow } from '../../payroll/close';
import { useRecordFill } from './RecordFill';
import { useCloseGapFlow } from './useCloseGapFlow';
import { useDailyReapply } from './useDailyReapply';
import { useWeeklyRestFlow } from './useWeeklyRestFlow';

interface Options {
  yearMonth: string;
  scope: string;
  active: boolean;
  rows: readonly CloseRow[];
  slipGaps: readonly GapRow[];
  employees: readonly Employee[];
  payrolls: readonly Payroll[];
  canChange: (employee: Employee) => boolean;
  guardWrite: () => boolean;
  /** 이미 있는 명세를 revision 조건으로 다시 계산한다(usePayroll.recalculate). 새로 만드는 calculate는 쓰지 않는다(중복으로 실패). */
  recalculate: (employee: Employee, previous: Payroll) => Promise<Payroll>;
  refetchPayrolls: () => Promise<unknown>;
  /** 근무시간 패널 열기 */
  openWork: (employee: Employee) => void;
}

export function useCloseFlows(o: Options) {
  // 주휴 흐름은 빠진 것 흐름 뒤에 만들어지므로, 다시 넣기가 주휴를 새로 받을 때는 최신 함수를 ref로 부른다.
  const refetchRest = useRef<() => void>(() => {});
  // 1단계(답·다시 넣기)와 2단계(주휴) 저장이 겹치면 낡은 명세(revision)로 보내게 된다. 한쪽이 저장 중이면 다른 쪽은 기다린다.
  const restBusy = useRef(false);
  const reapply = useDailyReapply({ yearMonth: o.yearMonth, payrolls: o.payrolls, canChange: o.canChange,
    onApplied: o.refetchPayrolls, onRestReleased: () => refetchRest.current() });
  const slipOf = (employee: Employee) => o.payrolls.find(p => p.employee_id === employee.id && p.year_month === o.yearMonth) ?? null;
  const recalcRegular = (employee: Employee) => { const slip = slipOf(employee); return slip ? o.recalculate(employee, slip) : null; };
  const gap = useCloseGapFlow({ yearMonth: o.yearMonth, scope: o.scope, active: o.active, slipGaps: o.slipGaps, employees: o.employees,
    canChange: o.canChange, guardWrite: () => !restBusy.current && o.guardWrite(), recalcRegular, slipOf, refetchPayrolls: o.refetchPayrolls,
    reapplyPart: reapply.many, reapplyForced: reapply.forced, reapplyWanted: reapply.wants, openWork: o.openWork });
  const rest = useWeeklyRestFlow({ yearMonth: o.yearMonth, scope: o.scope, active: o.active, rows: o.rows, answered: gap.answered,
    canChange: o.canChange, guardWrite: () => gap.busy === null && o.guardWrite(), reapplyOne: reapply.one });
  refetchRest.current = rest.retry;
  restBusy.current = rest.busy !== null;
  const record = useRecordFill({ scope: o.scope, onSaved: gap.afterRecord });
  // 주휴 저장 중에도 1단계 버튼은 비활성으로 보인다(누르면 무시되므로).
  const gapBusy = gap.busy ?? (rest.busy !== null ? 'rest' : null);
  return { gap, gapBusy, rest, record };
}
