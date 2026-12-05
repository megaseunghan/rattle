/**
 * 출퇴근 휴대폰 바꾸기 승인(질문함 #48). 승인·거절은 기존 approve/revoke_attendance_device(lib/services/attendance)를 쓴다.
 * 비밀값은 다루지 않는다.
 */
import { supabase } from '../supabase';
import { executeAttendance, type AttendanceCallOptions, type AttendanceResult } from './attendanceTransport';
import type { MyAttendanceDeviceState, PendingAttendanceDevice } from '../types/attendanceDeviceApproval';

const DEVICE_STATES = new Set(['pending', 'active', 'declined', 'superseded', 'replaced']);

function validPendingRow(row: unknown): row is PendingAttendanceDevice {
  const value = row as Record<string, unknown> | null;
  return !!value && typeof value.device_id === 'string' && typeof value.employee_id === 'string'
    && typeof value.employee_name === 'string' && typeof value.requested_at === 'string' && typeof value.can_approve === 'boolean'
    // 20261205210000 적용 전 서버는 waiting_other_stores를 주지 않는다. 주면 boolean이어야 한다.
    && (value.waiting_other_stores === undefined || typeof value.waiting_other_stores === 'boolean');
}

/** 이 매장 직원의 휴대폰 바꾸기 승인 대기 목록(사장·점장). */
export function listPendingAttendanceDevices(storeId: string, options?: AttendanceCallOptions): Promise<AttendanceResult<PendingAttendanceDevice[]>> {
  return executeAttendance<PendingAttendanceDevice[]>(() => supabase.rpc('list_pending_attendance_devices', { p_store_id: storeId }), options,
    data => Array.isArray(data) && data.every(validPendingRow));
}

/** 이 휴대폰에 저장된 내 기기의 서버 상태와 풀린 이유(관리자 거절·다른 휴대폰 요청으로 대체·다른 휴대폰이 켜짐). 20261204181000 */
export function getMyAttendanceDeviceState(deviceId: string, options?: AttendanceCallOptions): Promise<AttendanceResult<MyAttendanceDeviceState>> {
  return executeAttendance<MyAttendanceDeviceState>(() => supabase.rpc('get_my_attendance_device_state', { p_device_id: deviceId }), options,
    data => data === null || (typeof data === 'string' && DEVICE_STATES.has(data)));
}
