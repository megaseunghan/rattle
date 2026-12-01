/**
 * 직원·파트타이머 '내 근무' 자료: 이번 달 내 출퇴근, 내 근무표, 일별 근무(파트타이머), 급여 예상 공제·올해 받은 급여.
 * 캐시 도메인은 기존 무효화('attendance-punches'·'schedule'·'daily-work'·'payroll')를 그대로 받는다.
 * active가 false면 받지 않는다(숨은 탭).
 */
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../contexts/AuthContext';
import { queryClient, queryKeys, useQueryScope } from '../query';
import { STALE_TIME } from '../query/staleTimes';
import { getAllAttendancePunches, hasAttendancePunches } from '../services/attendance';
import { getEmployeeSchedule } from '../services/schedule';
import { getDailyWork } from '../services/dailyWork';
import { calculatePayroll, getMySettledPayrolls } from '../services/payroll';
import { addDays, daysInMonth, kstDate } from '../work/dates';
import type { Employee } from '../../types';

const READ_ERROR = 'PUNCHES_READ_FAILED';

/** 1분마다(앱 복귀 때도) 지금 시각을 다시 잰다. 날짜가 바뀌면 오늘 칸·달이 따라간다. */
export function useNowTick(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    const listener = AppState.addEventListener('change', state => { if (state === 'active') setNow(Date.now()); });
    return () => { clearInterval(timer); listener.remove(); };
  }, [active]);
  return now;
}

/** withPunches가 false면 출퇴근 기록은 받지 않는다(급여 요약용 이번 달 조회) */
export function useMyWorkMonth(employee: Employee | null, month: string, active: boolean, withPunches = true) {
  const { store } = useAuth();
  const scope = useQueryScope();
  const storeId = store?.id ?? '';
  const employeeId = employee?.id ?? '';
  const enabled = active && !!store && !!employee;
  const punches = useQuery({
    queryKey: queryKeys.store(scope, storeId, 'attendance-punches', 'month', employeeId, month),
    queryFn: async ({ signal }) => {
      const rows = await getAllAttendancePunches({ storeId, employeeId, fromDate: `${month}-01`, toDate: `${month}-${String(daysInMonth(month)).padStart(2, '0')}`, signal });
      if (!rows) throw new Error(READ_ERROR);
      return rows;
    },
    enabled: enabled && withPunches, staleTime: STALE_TIME.homeStatus,
  }, queryClient);
  const schedules = useQuery({
    queryKey: queryKeys.store(scope, storeId, 'schedule', 'employee', employeeId),
    queryFn: () => getEmployeeSchedule(employeeId), enabled, staleTime: STALE_TIME.config,
  }, queryClient);
  const isPartTime = employee?.employment_type === 'part_time';
  const dailyWork = useQuery({
    queryKey: queryKeys.store(scope, storeId, 'daily-work', 'month', employeeId, month),
    queryFn: () => getDailyWork(storeId, employeeId, month),
    enabled: enabled && isPartTime, staleTime: STALE_TIME.moneyDetail,
  }, queryClient);
  return { punches, schedules, dailyWork, isPartTime };
}

/** 예상 명세 시트: 월말 예상 세전으로 공제를 계산한다(세액표 조회 실패 시 계산을 멈춘다). */
export function useMyPayslipEstimate(employee: Employee | null, month: string, monthEndGross: number | null, open: boolean) {
  const { store } = useAuth();
  const scope = useQueryScope();
  const storeId = store?.id ?? '';
  const year = Number(month.slice(0, 4));
  const enabled = open && !!store && !!employee;
  const estimate = useQuery({
    queryKey: queryKeys.store(scope, storeId, 'payroll', 'my-estimate', employee?.id ?? '', month, monthEndGross ?? -1),
    queryFn: () => calculatePayroll(employee!, undefined, month, monthEndGross!),
    enabled: enabled && monthEndGross != null, staleTime: STALE_TIME.moneyDetail, retry: false,
  }, queryClient);
  const settled = useQuery({
    queryKey: queryKeys.store(scope, storeId, 'payroll', 'my-settled', employee?.id ?? '', year),
    queryFn: () => getMySettledPayrolls(employee!.id, year),
    enabled, staleTime: STALE_TIME.moneyDetail,
  }, queryClient);
  return { estimate, settled };
}

export const todayMonth = (nowMs: number): string => kstDate(nowMs).slice(0, 7);

/** 출퇴근 기록을 쓰는지 판단하는 기간(최근 5주) */
export const ATTENDANCE_LOOKBACK_DAYS = 35;

/**
 * 최근 5주 안에 출퇴근 기록이 있으면 QR 출퇴근을 쓰는 것으로 본다. 기록이 없으면 지난 근무표를 '빠짐·기록 없음'으로 보이지 않는다.
 * employeeId가 없으면 매장 전체(사장·점장), 있으면 본인. 모르는 동안(불러오는 중·실패)은 기존처럼 기록을 쓰는 것으로 본다.
 */
export function useTracksAttendance(employeeId: string | null, active: boolean, today: string): { tracks: boolean; loading: boolean } {
  const { store } = useAuth();
  const scope = useQueryScope();
  const storeId = store?.id ?? '';
  const query = useQuery({
    queryKey: queryKeys.store(scope, storeId, 'attendance-punches', 'recent-any', employeeId ?? 'store', today),
    queryFn: async ({ signal }) => {
      const found = await hasAttendancePunches({ storeId, employeeId: employeeId ?? undefined, fromDate: addDays(today, -ATTENDANCE_LOOKBACK_DAYS), toDate: today, signal });
      if (found == null) throw new Error(READ_ERROR);
      return found;
    },
    enabled: active && !!store, staleTime: STALE_TIME.config,
  }, queryClient);
  return { tracks: query.data ?? true, loading: query.isPending && !query.isError && active };
}
