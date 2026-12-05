import { getErrorMessage, UserFacingError } from '../utils/error';
import { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../contexts/AuthContext';
import { queryClient, queryKeys, useQueryScope } from '../query';
import { STALE_TIME } from '../query/staleTimes';
import {
  getPayrollByMonth,
  getMyPayroll,
  upsertPayroll,
  replaceRegularPayroll,
  REGULAR_PAYROLL_SAVE_MESSAGES,
  deletePayroll,
  calculatePayroll,
  updatePayrollDeductions,
  PayrollDeductions,
  saveWorkedMinutes,
  WorkedMinutesInput,
} from '../services/payroll';
import { Employee, Payroll } from '../../types';
import { getWageHistory } from '../services/wageHistory';
import { buildRegularWageSnapshot, regularSnapshotGross, regularSnapshotNonTaxable } from '../utils/regularWages';
import { probationDayFactor } from '../services/payroll';
import { getDeductedDates } from '../services/payrollClose';

const PART_TIME_RECALC_MESSAGE = '파트타이머 급여는 근무시간에서 다시 넣어 주세요.';

/** 공제 날짜가 그 달 재직 날짜에 없거나(입사 전·퇴사 뒤) 퇴사한 뒤의 달이면 계산을 멈추고 안내한다. */
function buildSnapshotWithDeductions(employee: Employee, history: Parameters<typeof buildRegularWageSnapshot>[1], yearMonth: string, deductedDates: string[]) {
  try {
    return buildRegularWageSnapshot(employee, history, yearMonth, probationDayFactor(employee), deductedDates.length ? { deductedDates } : undefined);
  } catch (error) {
    if (error instanceof Error && error.message.includes('INVALID_DEDUCTED_DATE')) {
      throw new UserFacingError('근무하지 않는 날에 공제가 있어요. 급여 마감에서 쉰 날 답을 다시 확인해 주세요.');
    }
    if (error instanceof Error && error.message.includes('EMPLOYMENT_ENDED')) {
      throw new UserFacingError('퇴사한 뒤의 달이라 명세를 만들지 않아요. 퇴사한 달 명세를 확인해 주세요.');
    }
    throw error;
  }
}

async function insertRegularPayroll(...args: Parameters<typeof upsertPayroll>) {
  try {
    return await upsertPayroll(...args);
  } catch (error) {
    const code = error instanceof Error ? Object.keys(REGULAR_PAYROLL_SAVE_MESSAGES).find(key => error.message.includes(key)) : undefined;
    if (code) throw new UserFacingError(REGULAR_PAYROLL_SAVE_MESSAGES[code]);
    throw error;
  }
}

const SCOPE_CHANGED = '선택한 매장과 권한을 다시 확인해주세요.';

/**
 * 정규직 명세 계산(명세 만들기·다시 만들기 공통). 저장할 계산 결과와 스냅샷을 돌려준다. 매장·권한 범위가 바뀌면 멈춘다.
 * 쉰 날 답에서 '하루치 빼기'를 고른 날(deduct_pay)은 그 날짜를 스냅샷에서 공제한다(docs/intent/결원-대타-주휴-인건비.md).
 * 직전 달 고용보험 가입 여부(calculatePayroll의 coveredLastMonth)는 2027 규칙 값이 아직 비어 있어 연결하지 않는다.
 */
async function regularPayrollResult(employee: Employee, yearMonth: string, isCurrent: () => boolean) {
  // Recalculation is explicit; the stored timeline never follows later employee edits.
  const [history, deductedDates] = await Promise.all([getWageHistory(employee.id), getDeductedDates(employee.id, yearMonth)]);
  if (!isCurrent()) throw new UserFacingError(SCOPE_CHANGED);
  const snapshot = buildSnapshotWithDeductions(employee, history, yearMonth, deductedDates);
  const calculated = await calculatePayroll({ ...employee, non_taxable: regularSnapshotNonTaxable(snapshot) }, undefined, yearMonth, regularSnapshotGross(snapshot));
  if (!isCurrent()) throw new UserFacingError(SCOPE_CHANGED);
  return { ...calculated, regular_wage_snapshot: snapshot };
}

type PayrollKey = readonly unknown[];

/**
 * 월 급여 명세(인건비 상세, 1분 재사용). active가 false면 자동으로 받지 않고 refetch로만 받는다.
 * 저장 결과는 캐시에 바로 반영하고, 저장 전에 시작한 조회는 취소해 새 금액을 덮지 못하게 한다.
 */
export function usePayroll(yearMonth: string, active = false) {
  const { store, user, access, canManageStore } = useAuth();
  const accessScope = useQueryScope();
  const storeId = store?.id;
  const key = useMemo<PayrollKey>(() => queryKeys.store(accessScope, storeId ?? '', 'payroll', yearMonth), [accessScope, storeId, yearMonth]);
  const currentKey = useRef(key);
  currentKey.current = key;
  const [calculating, setCalculating] = useState<string | null>(null); // employeeId
  const [savingDeductions, setSavingDeductions] = useState<string | null>(null); // employeeId
  const deductionSave = useRef<PayrollKey | null>(null);
  useEffect(() => { setSavingDeductions(null); }, [key]);

  const query = useQuery({ queryKey: key, queryFn: () => getPayrollByMonth(storeId!, yearMonth),
    enabled: active && !!storeId, staleTime: STALE_TIME.moneyDetail }, queryClient);
  const { refetch: refetchQuery } = query;

  /** 당겨서 새로고침·다시 시도. 공제 저장 중에는 저장 결과를 기다린다. */
  const refetch = useCallback(async () => {
    if (!storeId || deductionSave.current === key) return;
    await refetchQuery();
  }, [storeId, key, refetchQuery]);

  /** 같은 화면 범위일 때만 저장 결과를 캐시에 반영한다. 저장 전에 시작한 조회는 취소한다. */
  const applySaved = useCallback(async (mutationKey: PayrollKey, change: (rows: Payroll[]) => Payroll[]) => {
    if (currentKey.current !== mutationKey) return;
    await queryClient.cancelQueries({ queryKey: mutationKey, exact: true });
    if (currentKey.current !== mutationKey) return;
    // 아직 받지 않은 월에 한 건만 넣으면 부분 합계가 확정값처럼 보인다. 그때는 서비스 무효화 재조회에 맡긴다.
    if (queryClient.getQueryData<Payroll[]>(mutationKey) === undefined) return;
    queryClient.setQueryData<Payroll[]>(mutationKey, previous => previous ? change(previous) : previous);
  }, []);

  const calculate = useCallback(async (employee: Employee) => {
    if (!store || !canManageStore || currentKey.current !== key) throw new UserFacingError('사장님이나 점장님에게 요청해주세요.');
    setCalculating(employee.id);
    try {
      const result = await regularPayrollResult(employee, yearMonth, () => currentKey.current === key);
      const saved = await insertRegularPayroll(store.id, employee.id, yearMonth, result);
      await applySaved(key, rows => [...rows.filter(p => p.employee_id !== employee.id), saved]);
      return saved;
    } finally {
      if (currentKey.current === key) setCalculating(null);
    }
  }, [store, yearMonth, key, canManageStore, applySaved]);

  /**
   * 이미 있는 정규직 명세 다시 만들기(쉰 날 답 뒤 다시 계산 등). calculate와 같은 계산으로 그 명세를 바꾼다(revision 조건).
   * 손으로 고친 공제도 다시 계산한 값으로 바뀐다(파트타이머 '급여에 다시 넣기'와 같은 동작).
   */
  const recalculate = useCallback(async (employee: Employee, previous: Payroll) => {
    if (!store || !canManageStore || currentKey.current !== key) throw new UserFacingError('사장님이나 점장님에게 요청해주세요.');
    if (previous.employee_id !== employee.id || previous.store_id !== store.id || previous.year_month !== yearMonth) {
      throw new UserFacingError('선택한 매장과 월의 급여를 다시 확인해주세요.');
    }
    // 파트타이머·일별 근무 명세는 월급 계산으로 덮지 않는다(서버도 거절한다). 근무시간의 '급여에 넣기'가 그 길이다.
    if (employee.employment_type === 'part_time' || previous.daily_work_snapshot) throw new UserFacingError(PART_TIME_RECALC_MESSAGE);
    setCalculating(employee.id);
    try {
      const result = await regularPayrollResult(employee, yearMonth, () => currentKey.current === key);
      const saved = await replaceRegularPayroll(previous, result);
      await applySaved(key, rows => rows.map(row => (row.id === saved.id ? saved : row)));
      return saved;
    } finally {
      if (currentKey.current === key) setCalculating(null);
    }
  }, [store, yearMonth, key, canManageStore, applySaved]);

  /**
   * 최신 명세를 다시 읽어 그 revision으로 다시 계산한다(쉰 날 답 저장으로 서버가 정산을 풀며 revision을 올린 뒤 등).
   * 명세가 없으면 null. payrollId를 주면 그 명세가 아니거나 이미 정산된 명세일 때도 null(오래된 줄로 정산을 풀지 않는다).
   */
  const recalculateLatest = useCallback(async (employee: Employee, payrollId?: string): Promise<Payroll | null> => {
    if (!store || !canManageStore || currentKey.current !== key) throw new UserFacingError('사장님이나 점장님에게 요청해주세요.');
    const latest = await getMyPayroll(employee.id, yearMonth);
    if (!latest || latest.store_id !== store.id) return null;
    if (payrollId !== undefined && (latest.id !== payrollId || latest.is_settled)) return null;
    return recalculate(employee, latest);
  }, [store, yearMonth, key, canManageStore, recalculate]);

  const remove = useCallback(async (id: string) => {
    if (!canManageStore || currentKey.current !== key) throw new UserFacingError('사장님이나 점장님에게 요청해주세요.');
    await deletePayroll(id);
    await applySaved(key, rows => rows.filter(p => p.id !== id));
  }, [canManageStore, key, applySaved]);

  const saveWork = useCallback(async (employee: Employee, input: WorkedMinutesInput, previous?: Payroll) => {
    if (!access.is_owner && (employee.user_id === user?.id || employee.id === access.employee_id)) throw new UserFacingError('본인 근무시간은 사장님에게 요청해주세요.');
    if (!store || !canManageStore || currentKey.current !== key) throw new UserFacingError('사장님이나 점장님에게 요청해주세요.');
    setCalculating(employee.id);
    try {
      const saved = await saveWorkedMinutes(store.id, employee, yearMonth, input, previous);
      await applySaved(key, rows => [...rows.filter(row => row.employee_id !== employee.id), saved]);
      return saved;
    } finally {
      if (currentKey.current === key) setCalculating(null);
    }
  }, [store, yearMonth, key, canManageStore, access, user?.id, applySaved]);

  const saveDeductions = useCallback(async (payroll: Payroll, deductions: PayrollDeductions) => {
    if (!canManageStore || !store || payroll.store_id !== store.id || payroll.year_month !== yearMonth || currentKey.current !== key) {
      throw new UserFacingError('선택한 매장과 월의 급여를 다시 확인해주세요.');
    }
    if (deductionSave.current === key) throw new UserFacingError('공제 저장이 진행 중이에요.');
    deductionSave.current = key;
    setSavingDeductions(payroll.employee_id);
    try {
      const saved = await updatePayrollDeductions(payroll, deductions);
      // A pre-save read must not overwrite the committed result.
      await applySaved(key, rows => [...rows.filter(row => row.id !== saved.id), saved]);
      return saved;
    } finally {
      if (deductionSave.current === key) deductionSave.current = null;
      if (currentKey.current === key) setSavingDeductions(null);
    }
  }, [canManageStore, store?.id, yearMonth, key, applySaved]);

  // 아직 받지 못한 월은 합계를 0원이 아니라 null(미확인)로 둔다.
  const payrolls = storeId ? query.data : undefined;
  const visiblePayrolls = payrolls ?? [];
  const sum = (pick: (p: Payroll) => number) => payrolls ? payrolls.reduce((total, p) => total + pick(p), 0) : null;

  return {
    payrolls: visiblePayrolls, loading: !!storeId && query.isFetching && query.data === undefined, calculating, savingDeductions,
    error: storeId && query.isError ? getErrorMessage(query.error) : null,
    refetch, calculate, recalculate, recalculateLatest, saveWork, saveDeductions, remove,
    totalLaborCost: sum(p => p.gross),
    totalNetPay: sum(p => p.net_pay),
    totalInsurance: sum(p => p.national_pension + p.health_insurance + p.long_term_care + p.employment_insurance),
  };
}
