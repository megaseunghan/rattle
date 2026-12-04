/**
 * 출퇴근 휴대폰 바꾸기 승인(질문함 #48): 이 매장 직원의 승인 대기 휴대폰 목록과 승인·거절.
 * 사장·점장(본인 모드)만. 결과를 모르면 목록을 다시 받아, 목록에서 빠졌으면 처리된 것으로 본다.
 * 계정·매장·권한이 바뀌면 이전 목록을 보이지 않는다(scope).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { approveAttendanceDevice, revokeAttendanceDevice } from '../services/attendance';
import { listPendingAttendanceDevices } from '../services/attendanceDeviceApproval';
import type { PendingAttendanceDevice } from '../types/attendanceDeviceApproval';
import { useScopedWriteGuard } from './useScopedWriteGuard';

export type DeviceDecision = 'approve' | 'decline';
export type DeviceDecisionOutcome = '' | 'approved' | 'declined' | 'unknown' | 'failed';

interface State {
  scope: string;
  rows: PendingAttendanceDevice[];
  loading: boolean;
  error: boolean;
  outcome: DeviceDecisionOutcome;
  busyId: string | null;
}

const DECLINE_REASON = '관리자가 휴대폰 변경을 승인하지 않음';

export function usePendingAttendanceDevices(active = true) {
  const { store, user, canManageStore, devPreviewMode, permissionRevision } = useAuth();
  const allowed = canManageStore && devPreviewMode === 'self';
  const scope = `${user?.id}:${store?.id}:${permissionRevision}:${devPreviewMode}`;
  const identity = useRef(scope); identity.current = scope;
  const request = useRef(0); const busy = useRef(false);
  const canWrite = useScopedWriteGuard([]);
  const empty = (loading: boolean): State => ({ scope, rows: [], loading, error: false, outcome: '', busyId: null });
  const [state, setState] = useState<State>(() => empty(true));

  const load = useCallback(async (): Promise<PendingAttendanceDevice[] | null> => {
    if (!store || !allowed) { setState({ scope, rows: [], loading: false, error: false, outcome: '', busyId: null }); return null; }
    const version = ++request.current;
    const current = () => identity.current === scope && request.current === version;
    try {
      const result = await listPendingAttendanceDevices(store.id);
      if (!current()) return null;
      if (result.status !== 'success') {
        setState(old => old.scope === scope ? { ...old, loading: false, error: true } : { scope, rows: [], loading: false, error: true, outcome: '', busyId: null });
        return null;
      }
      setState(old => ({ ...(old.scope === scope ? old : { outcome: '' as const, busyId: null }), scope, rows: result.data, loading: false, error: false }));
      return result.data;
    } catch {
      if (current()) setState(old => old.scope === scope ? { ...old, loading: false, error: true } : { scope, rows: [], loading: false, error: true, outcome: '', busyId: null });
      return null;
    }
  }, [scope, store?.id, allowed]);

  useEffect(() => { busy.current = false; if (!active) return; void load(); return () => { request.current++; }; }, [load, active]);

  /** 결과를 모르면 목록을 다시 받아 판단한다. 목록을 못 받으면 '확인 필요'로 남기고 단추를 다시 쓸 수 있게 한다. */
  const settleUnknown = useCallback(async (deviceId: string, done: DeviceDecisionOutcome) => {
    setState(old => ({ ...old, outcome: 'unknown' }));
    const rows = await load();
    if (identity.current !== scope) return;
    setState(old => ({ ...old, busyId: null, outcome: !rows ? 'unknown' : rows.some(r => r.device_id === deviceId) ? 'failed' : done }));
  }, [load, scope]);

  const decide = useCallback(async (deviceId: string, decision: DeviceDecision) => {
    if (busy.current || !allowed || !canWrite() || identity.current !== scope || state.scope !== scope || state.error) return;
    const row = state.rows.find(r => r.device_id === deviceId);
    if (!row || (decision === 'approve' && !row.can_approve)) return;
    busy.current = true;
    setState(old => ({ ...old, outcome: '', busyId: deviceId }));
    const done: DeviceDecisionOutcome = decision === 'approve' ? 'approved' : 'declined';
    try {
      const result = decision === 'approve'
        ? await approveAttendanceDevice({ p_device_id: deviceId })
        : await revokeAttendanceDevice({ p_device_id: deviceId, p_reason: DECLINE_REASON });
      if (!canWrite() || identity.current !== scope) return;
      if (result.status === 'success') {
        setState(old => ({ ...old, outcome: done, busyId: null, rows: old.rows.filter(r => r.device_id !== deviceId) }));
        void load();
        return;
      }
      if (result.status !== 'unknown') { setState(old => ({ ...old, outcome: 'failed', busyId: null })); void load(); return; }
      await settleUnknown(deviceId, done);
    } catch {
      if (canWrite() && identity.current === scope) await settleUnknown(deviceId, done);
    } finally {
      if (identity.current === scope) busy.current = false;
    }
  }, [allowed, canWrite, scope, state, load, settleUnknown]);

  const visible = state.scope === scope ? state : empty(allowed);
  return { ...visible, allowed, refetch: load, decide };
}
