/**
 * 출퇴근 휴대폰 바꾸기 승인(질문함 #48, 20261204173000).
 * 통합 계획: types/index.ts 소유 작업에서 AttendanceRpcContracts에 두 RPC를 옮기고 서비스도 authRpc로 합친다.
 */
export interface PendingAttendanceDevice {
  device_id: string;
  employee_id: string;
  employee_name: string;
  label: string;
  requested_at: string;
  /** 본인 기기는 false(사장이나 다른 점장이 승인) */
  can_approve: boolean;
}

/**
 * 본인 기기 상태(20261204181000 get_my_attendance_device_state). null = 내 기기가 아니거나 없음.
 * declined: 관리자가 승인하지 않음(퇴사 자동 해제 포함). superseded: 본인이 다른 휴대폰에서 새로 요청해 대체됨.
 * replaced: 다른 휴대폰이 켜져 이 기기가 풀림.
 */
export type MyAttendanceDeviceState = 'pending' | 'active' | 'declined' | 'superseded' | 'replaced' | null;
