import { UserFacingError } from '../utils/error';
import { invalidateCachedStore } from './cacheInvalidation';
import { supabase } from '../supabase';
import { CrewSchedule, EmployeeSchedule, ScheduleDayInput, ScheduleRequest } from '../../types';

/** 서버가 시작 = 끝 근무를 거절했는지(20261130120000_schedule_same_time_check.sql). */
function isSameTimeRejection(error: { code?: string; message?: string }): boolean {
  return error.code === '23514' && !!error.message?.includes('start_end_differ_check');
}
const SAME_TIME_REQUEST_MESSAGE = '시작과 종료 시간이 같은 요일이 있어요. 종료 시간을 바꿔 다시 요청해주세요.';
const SAME_TIME_REVIEW_MESSAGE = '시작과 종료 시간이 같은 요일이 있어 승인할 수 없어요. 거절한 뒤 다시 요청받아 주세요.';

export async function getEmployeeSchedule(employeeId: string): Promise<EmployeeSchedule[]> {
  const { data, error } = await supabase
    .from('employee_schedules')
    .select('*')
    .eq('employee_id', employeeId)
    .order('day_of_week', { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []) as EmployeeSchedule[];
}

/** 매장 전체 직원 중 특정 요일에 근무하는 스케줄 (통합 대시보드 "오늘 스케줄"용) */
export async function getStoreScheduleForDay(
  storeId: string,
  dayOfWeek: number,
): Promise<(EmployeeSchedule & { employee_name: string })[]> {
  const { data, error } = await supabase
    .from('employee_schedules')
    .select('*, employees(name)')
    .eq('store_id', storeId)
    .eq('day_of_week', dayOfWeek)
    .eq('is_working', true)
    .order('start_time', { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []).map((r: any) => ({ ...r, employee_name: r.employees?.name ?? '' }));
}

/** All working weekdays for one store, fetched once rather than once per weekday. */
export async function getStoreWeeklySchedule(storeId: string): Promise<(EmployeeSchedule & { employee_name: string })[]> {
  const { data, error } = await supabase.from('employee_schedules').select('*, employees(name)')
    .eq('store_id', storeId).eq('is_working', true).order('start_time', { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []).map((row: EmployeeSchedule & { employees: { name: string } | null }) => ({
    ...row, employee_name: row.employees?.name ?? '',
  }));
}

/**
 * 홈 근무표: 같은 매장 동료의 고정 근무(이름·구분·요일·시간). 직원·파트타이머도 받는다(사용자 결정 2026-12-01).
 * 표를 직접 읽으면 본인 근무만 오므로 급여·연락처를 빼고 돌려주는 서버 함수를 쓴다(20261201120000_store_crew_schedule_read.sql).
 */
export async function getStoreCrewSchedule(storeId: string): Promise<CrewSchedule[]> {
  const { data, error } = await supabase.rpc('get_store_crew_schedule', { p_store_id: storeId });
  if (error) throw new Error(error.message);
  return (data ?? []) as CrewSchedule[];
}

/** 아직 처리되지 않은(pending) 내 스케줄 변경 요청 1건 */
export async function getMyPendingScheduleRequest(employeeId: string): Promise<ScheduleRequest | null> {
  const { data, error } = await supabase
    .from('schedule_requests')
    .select('*')
    .eq('employee_id', employeeId)
    .eq('status', 'pending')
    .order('requested_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data as ScheduleRequest | null;
}

export async function submitScheduleRequest(
  storeId: string,
  employeeId: string,
  days: ScheduleDayInput[],
): Promise<ScheduleRequest> {
  const { data, error } = await supabase
    .from('schedule_requests')
    .insert({ store_id: storeId, employee_id: employeeId, days })
    .select()
    .single();
  if (error) throw isSameTimeRejection(error) ? new UserFacingError(SAME_TIME_REQUEST_MESSAGE) : new Error(error.message);
  await invalidateCachedStore(storeId, ['schedule', 'notifications']);
  return data as ScheduleRequest;
}

/** 사장님용 — 매장의 대기 중인 스케줄 변경 요청 (직원명 포함) */
export async function getPendingScheduleRequests(
  storeId: string,
): Promise<(ScheduleRequest & { employee_name: string })[]> {
  const { data, error } = await supabase
    .from('schedule_requests')
    .select('*, employees(name)')
    .eq('store_id', storeId)
    .eq('status', 'pending')
    .order('requested_at', { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []).map((r: any) => ({ ...r, employee_name: r.employees?.name ?? '' }));
}

export async function reviewScheduleRequest(
  request: ScheduleRequest,
  approve: boolean,
): Promise<void> {
  const { data: auth } = await supabase.auth.getUser();
  const reviewerId = auth.user?.id ?? null;

  let changed = false;
  try {
    if (approve) {
      const rows = request.days.map(d => ({
        store_id: request.store_id,
        employee_id: request.employee_id,
        day_of_week: d.day_of_week,
        is_working: d.is_working,
        start_time: d.start_time,
        end_time: d.end_time,
        updated_at: new Date().toISOString(),
      }));
      const { error: upsertError } = await supabase
        .from('employee_schedules')
        .upsert(rows, { onConflict: 'employee_id,day_of_week' });
      if (upsertError) throw isSameTimeRejection(upsertError) ? new UserFacingError(SAME_TIME_REVIEW_MESSAGE) : new Error(upsertError.message);
      changed = true;
    }

    const { data, error } = await supabase
      .from('schedule_requests')
      .update({
        status: approve ? 'approved' : 'rejected',
        reviewed_at: new Date().toISOString(),
        reviewed_by: reviewerId,
      })
      .eq('id', request.id).select('id').maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) throw new UserFacingError('요청 처리 결과를 확인하지 못했어요. 요청함을 다시 불러와 확인해주세요.');
    changed = true;
  } finally {
    // Approved schedules may commit before the request-status update fails.
    if (changed) await invalidateCachedStore(request.store_id, ['schedule', 'notifications']);
  }

}

/** 사장·점장 내 근무 근무표: 매장 재직 직원의 근무 요일(저장 시각 포함). 관리 권한 RLS로만 읽힌다. */
export async function getStoreScheduleRows(storeId: string): Promise<EmployeeSchedule[]> {
  const { data, error } = await supabase.from('employee_schedules').select('*')
    .eq('store_id', storeId).eq('is_working', true).order('start_time', { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []) as EmployeeSchedule[];
}
