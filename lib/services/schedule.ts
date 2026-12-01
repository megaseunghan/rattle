import { UserFacingError } from '../utils/error';
import { invalidateCachedStore } from './cacheInvalidation';
import { supabase } from '../supabase';
import { CrewSchedule, EmployeeSchedule, ScheduleChangeInput, ScheduleDayInput, ScheduleRequest } from '../../types';

/** 서버가 시작 = 끝 근무를 거절했는지(20261130120000_schedule_same_time_check.sql). */
function isSameTimeRejection(error: { code?: string; message?: string }): boolean {
  return error.code === '23514' && !!error.message?.includes('start_end_differ_check');
}
/** 직원당 대기 신청 한 건 제약(20261201140000) 위반. */
function isPendingDuplicate(error: { code?: string; message?: string }): boolean {
  return error.code === '23505' && !!error.message?.includes('schedule_requests_one_pending');
}
const PENDING_DUPLICATE_MESSAGE = '이미 승인 대기 중인 요청이 있어요. 처리된 뒤 다시 보내주세요.';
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
  if (error) {
    if (isSameTimeRejection(error)) throw new UserFacingError(SAME_TIME_REQUEST_MESSAGE);
    if (isPendingDuplicate(error)) throw new UserFacingError(PENDING_DUPLICATE_MESSAGE);
    throw new Error(error.message);
  }
  await invalidateCachedStore(storeId, ['schedule', 'notifications']);
  return data as ScheduleRequest;
}

/** 사장님용 — 매장의 대기 중인 스케줄 변경 요청 (직원명 포함) */
export async function getPendingScheduleRequests(
  storeId: string,
): Promise<(ScheduleRequest & { employee_name: string })[]> {
  const { data, error } = await supabase
    .from('schedule_requests')
    // 직원이 같은 매장 소속인 신청만(예전 자료 중 매장이 엇갈린 행은 누구도 처리할 수 없어 목록에서 뺀다).
    .select('*, employees!inner(name, store_id)')
    .eq('store_id', storeId)
    .eq('employees.store_id', storeId)
    .eq('status', 'pending')
    .order('requested_at', { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []).map((r: any) => ({ ...r, employee_name: r.employees?.name ?? '' }));
}

/**
 * @deprecated 근무표 반영과 신청 상태를 따로 저장한다(중간 실패 가능). 앱 화면 호출처 없음 — 다시 연결하지 말고
 * reviewScheduleRequestAtomic을 쓴다. 기존 테스트와 함께 삭제 예정.
 */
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

// ─── 근무표 편집(SCHED) — 20261201131000·20261201132000 RPC ───────────────

/** 서버 고정 코드. 원문 메시지는 화면에 보이지 않는다. */
export type ScheduleWriteErrorCode =
  | 'SCHEDULE_ADMIN_REQUIRED' | 'SCHEDULE_REVIEW_FORBIDDEN' | 'SCHEDULE_OWNER_REQUIRED'
  | 'SCHEDULE_EMPLOYEE_NOT_FOUND' | 'SCHEDULE_EMPLOYEE_INACTIVE' | 'SCHEDULE_REQUEST_ALREADY_REVIEWED'
  | 'SCHEDULE_REJECT_NOTE_REQUIRED' | 'SCHEDULE_INVALID_DAYS' | 'SCHEDULE_INVALID_CHANGES'
  /** 서버에 함수가 아직 없다(마이그레이션 미적용) */
  | 'SCHEDULE_NOT_READY'
  /** 고정 코드가 아닌 서버 거절 */
  | 'SCHEDULE_SERVER_REJECTED';

/** success: 반영됨 / rejected: 서버가 거절해 아무것도 바뀌지 않음 / unknown: 응답을 받지 못해 반영 여부를 모름 */
export type ScheduleWriteResult =
  | { status: 'success' }
  | { status: 'rejected'; code: ScheduleWriteErrorCode }
  | { status: 'unknown' };

const SCHEDULE_CODES: readonly ScheduleWriteErrorCode[] = [
  'SCHEDULE_ADMIN_REQUIRED', 'SCHEDULE_REVIEW_FORBIDDEN', 'SCHEDULE_OWNER_REQUIRED', 'SCHEDULE_EMPLOYEE_NOT_FOUND',
  'SCHEDULE_EMPLOYEE_INACTIVE', 'SCHEDULE_REQUEST_ALREADY_REVIEWED', 'SCHEDULE_REJECT_NOTE_REQUIRED',
  'SCHEDULE_INVALID_DAYS', 'SCHEDULE_INVALID_CHANGES',
];

/** PostgREST 오류를 고정 코드로. code가 없으면(네트워크·시간 초과) 반영 여부를 모르는 것으로 본다. */
export function classifyScheduleWriteError(error: { code?: string; message?: string } | null | undefined): ScheduleWriteResult {
  const message = error?.message ?? '';
  const known = SCHEDULE_CODES.find(code => message.includes(code));
  if (known) return { status: 'rejected', code: known };
  if (error?.code === 'PGRST202' || error?.code === '42883') return { status: 'rejected', code: 'SCHEDULE_NOT_READY' };
  if (error?.code === '23514') return { status: 'rejected', code: 'SCHEDULE_INVALID_CHANGES' };
  if (error?.code && /^(\d{5}|PGRST\d+)$/.test(error.code) && !error.code.startsWith('08') && error.code !== '57014') {
    return { status: 'rejected', code: 'SCHEDULE_SERVER_REJECTED' };
  }
  return { status: 'unknown' };
}

async function callScheduleRpc(name: string, args: Record<string, unknown>, storeId: string): Promise<ScheduleWriteResult> {
  let result: ScheduleWriteResult;
  try {
    const { error } = await supabase.rpc(name, args);
    result = error ? classifyScheduleWriteError(error) : { status: 'success' };
  } catch {
    result = { status: 'unknown' };
  }
  // 반영됐거나 반영 여부를 모르면 근무표·신청·알림 캐시를 다시 받게 한다.
  if (result.status !== 'rejected') await invalidateCachedStore(storeId, ['schedule', 'notifications']).catch(() => undefined);
  return result;
}

/** 신청 승인(근무표 반영 + 상태)·반려(사유 필수 + 상태)를 서버에서 한 번에. */
export function reviewScheduleRequestAtomic(request: Pick<ScheduleRequest, 'id' | 'store_id'>, approve: boolean, note: string): Promise<ScheduleWriteResult> {
  return callScheduleRpc('review_schedule_request', { p_request_id: request.id, p_approve: approve, p_note: approve ? null : note.trim() }, request.store_id);
}

/**
 * 관리자 근무표 일괄 저장(일부만 저장되지 않는다). 같은 값을 다시 써도 결과가 같아서,
 * 반영 여부를 모를 때 '다시 저장하기'로 같은 내용을 다시 보내도 안전하다.
 */
export function saveStoreSchedules(storeId: string, changes: readonly ScheduleChangeInput[]): Promise<ScheduleWriteResult> {
  return callScheduleRpc('save_store_schedules', { p_store_id: storeId, p_changes: changes }, storeId);
}

/** 직원 본인: 가장 최근에 처리된 스케줄 변경 신청 1건(반려 사유 표시용). */
export async function getMyLastReviewedScheduleRequest(employeeId: string): Promise<ScheduleRequest | null> {
  const { data, error } = await supabase
    .from('schedule_requests')
    .select('*')
    .eq('employee_id', employeeId)
    .neq('status', 'pending')
    .order('reviewed_at', { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data as ScheduleRequest | null;
}
