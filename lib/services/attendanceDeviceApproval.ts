/**
 * 출퇴근 휴대폰 바꾸기 승인(질문함 #48). 승인·거절은 기존 approve/revoke_attendance_device(lib/services/attendance)를 쓴다.
 * 비밀값은 다루지 않는다.
 */
import { supabase } from '../supabase';
import { executeAttendance, type AttendanceCallOptions, type AttendanceResult } from './attendanceTransport';
import type { MyAttendanceDeviceStatus, PendingAttendanceDevice } from '../types/attendanceDeviceApproval';

const DEVICE_STATUSES = new Set(['pending', 'active', 'revoked']);

function validPendingRow(row: unknown): row is PendingAttendanceDevice {
  const value = row as Record<string, unknown> | null;
  return !!value && typeof value.device_id === 'string' && typeof value.employee_id === 'string'
    && typeof value.employee_name === 'string' && typeof value.requested_at === 'string' && typeof value.can_approve === 'boolean';
}

/** 이 매장 직원의 휴대폰 바꾸기 승인 대기 목록(사장·점장). */
export function listPendingAttendanceDevices(storeId: string, options?: AttendanceCallOptions): Promise<AttendanceResult<PendingAttendanceDevice[]>> {
  return executeAttendance<PendingAttendanceDevice[]>(() => supabase.rpc('list_pending_attendance_devices', { p_store_id: storeId }), options,
    data => Array.isArray(data) && data.every(validPendingRow));
}

/** 이 휴대폰에 저장된 내 기기의 서버 상태(승인 대기·사용 중·해제). */
export function getMyAttendanceDeviceStatus(deviceId: string, options?: AttendanceCallOptions): Promise<AttendanceResult<MyAttendanceDeviceStatus>> {
  return executeAttendance<MyAttendanceDeviceStatus>(() => supabase.rpc('get_my_attendance_device_status', { p_device_id: deviceId }), options,
    data => data === null || (typeof data === 'string' && DEVICE_STATUSES.has(data)));
}
