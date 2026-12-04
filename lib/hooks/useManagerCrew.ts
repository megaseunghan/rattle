/**
 * 사장·점장 매장 근무 판정 자료(홈 근무표 상태·한 주 기록 시트): 재직 직원·근무표(updated_at 포함)·from~to 출퇴근 기록·
 * 출퇴근 기록을 쓰는 매장인지. 내 근무 매장판(예전 StoreWork)과 같은 조회·판정이다.
 * active가 false(직원·파트타이머, 숨은 탭, 닫힌 시트)면 아무것도 받지 않는다.
 */
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useEmployees } from './useEmployees';
import { useTracksAttendance } from './useMyWork';
import { useStoreWork } from './useStoreWork';
import { groupRecords } from '../work/records';
import { peopleFrom } from '../work/storeBoard';

export function useManagerCrew(active: boolean, from: string, to: string, today: string, nowMs: number, refreshKey = 0) {
  const { access } = useAuth();
  const employees = useEmployees(false, active);
  const work = useStoreWork(active, from, to);
  const tracking = useTracksAttendance(null, active, today);
  const people = useMemo(() => peopleFrom(employees.employees, work.schedules.data ?? [], access?.manager_employee_id ?? null),
    [employees.employees, work.schedules.data, access?.manager_employee_id]);
  const records = useMemo(() => groupRecords(work.punches.data ?? [], nowMs), [work.punches.data, nowMs]);
  const loading = employees.loading || work.schedules.isPending || work.punches.isPending || work.punches.isPlaceholderData || tracking.loading;
  const failed = !!employees.error || work.schedules.isError || (work.punches.isError && !work.punches.data);
  const { refetch: refetchEmployees } = employees;
  const { refetch: refetchSchedules } = work.schedules;
  const { refetch: refetchPunches } = work.punches;
  const retry = useCallback(() => { void refetchEmployees(true); void refetchSchedules(); void refetchPunches(); }, [refetchEmployees, refetchSchedules, refetchPunches]);
  const lastRefresh = useRef(refreshKey);
  useEffect(() => {
    if (lastRefresh.current === refreshKey) return;
    lastRefresh.current = refreshKey;
    if (active) void refetchPunches();
  }, [refreshKey, active, refetchPunches]);
  const employmentOf = useMemo(() => new Map(employees.employees.map(employee => [employee.id, employee.employment_type])), [employees.employees]);
  return { people, records, tracks: tracking.tracks, loading: active && loading, failed: active && failed, retry, employmentOf };
}
