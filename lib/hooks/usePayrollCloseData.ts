/**
 * S22 급여 마감 화면 자료 묶음: 그 달 명세·직원·일용근로자·급여 날짜를 모아 단계·합계·빠진 것을 만든다.
 * 금액 계산은 하지 않는다(명세에 저장된 값). 불러오지 못한 값은 0원으로 채우지 않고 실패로 둔다.
 */
import { useMemo } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useEmployees } from './useEmployees';
import { usePayroll } from './usePayroll';
import { useDailyLaborers } from './useDailyLaborers';
import { useStoreFill } from '../components/store-fill/useStoreFill';
import { dailyLaborSummary, netTotal, splitCloseRows } from '../payroll/close';
import { paydayFor } from '../utils/payday';

export function usePayrollCloseData(yearMonth: string) {
  const { store, currentRole } = useAuth();
  const isAdmin = currentRole === 'admin';
  const storeId = store?.id;
  const pay = usePayroll(yearMonth, isAdmin);
  const emp = useEmployees(true, isAdmin);
  const daily = useDailyLaborers(isAdmin ? storeId : undefined, yearMonth);
  const fill = useStoreFill(storeId ?? null, isAdmin);

  const { rows, gaps } = useMemo(() => splitCloseRows(emp.employees, pay.payrolls.filter(p => p.store_id === storeId), yearMonth),
    [emp.employees, pay.payrolls, storeId, yearMonth]);

  const values = fill.query.data ?? null;
  const payday = useMemo(() => {
    if (!values || values.payroll_close_day == null || values.payday_day == null || values.payday_month_offset == null) return null;
    const [year, month] = yearMonth.split('-').map(Number);
    return paydayFor({ closeDay: values.payroll_close_day, monthOffset: values.payday_month_offset, payDay: values.payday_day,
      holidayRule: values.payday_holiday_rule ?? 'before' }, year, month).date;
  }, [values, yearMonth]);

  return {
    isAdmin,
    loading: pay.loading || emp.loading,
    error: pay.error || emp.error,
    retry: () => Promise.all([pay.refetch(), emp.refetch(true)]),
    rows, gaps, total: netTotal(rows),
    pay, emp,
    daily: daily.loading || daily.error ? null : dailyLaborSummary(daily.entries),
    dailyFailed: !!daily.error,
    /** 급여 날짜를 읽었을 때만 판단한다(읽는 중·실패면 undefined). */
    closeDaySet: values ? values.payroll_close_day != null : undefined,
    payday,
  };
}
