/**
 * 출퇴근 휴대폰 바꾸기 승인(질문함 #48): 이 매장 직원의 승인 대기 휴대폰 목록과 승인·거절.
 * 사장·점장(본인 모드)만. 결과를 모르면 목록을 다시 받아, 목록에서 빠졌으면 처리된 것으로 본다.
 * 계정·매장·권한이 바뀌면 이전 목록을 보이지 않는다(scope).
 * 여러 매장에서 일하는 직원은 그 매장들 관리자가 모두 승인해야 새 휴대폰이 켜진다(N1, 20261205210000).
 * 그래서 승인에 성공하면 목록을 다시 받은 뒤에 결과를 정한다: 그 기기가 '다른 매장 대기'로 남았으면 approvedWaiting, 아니면 approved.
 * 목록을 못 받으면 approvedUnchecked(켜졌는지 모름)로 두고 줄을 빼지 않는다. 다음에 목록을 받으면 그때 결과를 정한다.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { approveAttendanceDevice, revokeAttendanceDevice } from '../services/attendance';
import { listPendingAttendanceDevices } from '../services/attendanceDeviceApproval';
import type { PendingAttendanceDevice } from '../types/attendanceDeviceApproval';
import { useScopedWriteGuard } from './useScopedWriteGuard';

export type DeviceDecision = 'approve' | 'decline';
export type DeviceDecisionOutcome = '' | 'approved' | 'approvedWaiting' | 'approvedUnchecked' | 'declined' | 'unknown' | 'failed';

interface State {
  scope: string;
  rows: PendingAttendanceDevice[];
  loading: boolean;
  error: boolean;
  outcome: DeviceDecisionOutcome;
  busyId: string | null;
  /** 승인은 됐는데 목록을 못 받아 결과를 아직 모르는 기기(approvedUnchecked) */
  checkId: string | null;
}

const DECLINE_REASON = '관리자가 휴대폰 변경을 승인하지 않음';

function blankState(scope: string, loading: boolean, error = false): State {
  return { scope, rows: [], loading, error, outcome: '', busyId: null, checkId: null };
}

/**
 * 승인에 성공한 뒤 새로 받은 목록으로 결과를 정한다. 빠졌으면 켜짐(approved), '다른 매장 대기'로 남았으면 approvedWaiting.
 * 대기도 아닌 채 남았으면(승인하는 사이 재직 매장이 바뀐 경합 — 서버에선 아직 승인 대기) 결과 문구를 비우고 줄은 서버가 준 대로 둔다.
 */
function outcomeAfterApprove(rows: readonly PendingAttendanceDevice[], deviceId: string): DeviceDecisionOutcome {
  const row = rows.find(r => r.device_id === deviceId);
  return !row ? 'approved' : row.waiting_other_stores ? 'approvedWaiting' : '';
}

/** 승인 뒤 결과를 모르던 기기가 있으면, 새로 받은 목록으로 결과를 정한다(outcomeAfterApprove와 같은 규칙). */
function resolveCheck(state: State, rows: readonly PendingAttendanceDevice[]): Pick<State, 'outcome' | 'checkId'> {
  if (!state.checkId) return { outcome: state.outcome, checkId: null };
  return { outcome: outcomeAfterApprove(rows, state.checkId), checkId: null };
}

export function usePendingAttendanceDevices(active = true) {
  const { store, user, canManageStore, devPreviewMode, permissionRevision } = useAuth();
  const allowed = canManageStore && devPreviewMode === 'self';
  const scope = `${user?.id}:${store?.id}:${permissionRevision}:${devPreviewMode}`;
  const identity = useRef(scope); identity.current = scope;
  const request = useRef(0); const busy = useRef(false);
  const canWrite = useScopedWriteGuard([]);
  const empty = (loading: boolean): State => blankState(scope, loading);
  const [state, setState] = useState<State>(() => empty(true));

  const load = useCallback(async (): Promise<PendingAttendanceDevice[] | null> => {
    if (!store || !allowed) { setState(blankState(scope, false)); return null; }
    const version = ++request.current;
    const current = () => identity.current === scope && request.current === version;
    try {
      const result = await listPendingAttendanceDevices(store.id);
      if (!current()) return null;
      if (result.status !== 'success') {
        setState(old => old.scope === scope ? { ...old, loading: false, error: true } : blankState(scope, false, true));
        return null;
      }
      setState(old => {
        const base = old.scope === scope ? old : blankState(scope, false);
        return { ...base, ...resolveCheck(base, result.data), rows: result.data, loading: false, error: false };
      });
      return result.data;
    } catch {
      if (current()) setState(old => old.scope === scope ? { ...old, loading: false, error: true } : blankState(scope, false, true));
      return null;
    }
  }, [scope, store?.id, allowed]);

  useEffect(() => { busy.current = false; if (!active) return; void load(); return () => { request.current++; }; }, [load, active]);

  /**
   * 결과를 모르면 목록을 다시 받아 판단한다. 목록을 못 받으면 '확인 필요'로 남기고 단추를 다시 쓸 수 있게 한다.
   * 승인했는데 '다른 매장 대기'로 남았으면 이 매장 승인은 된 것이다(승인 전에는 대기 줄에 승인 단추가 없다).
   */
  const settleUnknown = useCallback(async (deviceId: string, done: DeviceDecisionOutcome) => {
    setState(old => ({ ...old, outcome: 'unknown' }));
    const rows = await load();
    if (identity.current !== scope) return;
    const row = rows?.find(r => r.device_id === deviceId);
    const outcome: DeviceDecisionOutcome = !rows ? 'unknown' : !row ? done
      : done === 'approved' && row.waiting_other_stores ? 'approvedWaiting' : 'failed';
    setState(old => ({ ...old, busyId: null, outcome }));
  }, [load, scope]);

  /**
   * 승인 성공 뒤: 목록을 다시 받은 다음 결과 문구를 정한다('이제 새 휴대폰으로…'가 잠깐 보였다 바뀌지 않게, 그동안 단추는 '처리 중…').
   * 목록을 못 받으면 켜졌는지 모르므로(다른 매장 승인 대기일 수 있음) 줄을 빼지 않고 approvedUnchecked로 둔다.
   * 목록이 낡았으니 남은 단추는 꺼지고(error) 다시 불러오기로 결과를 확인한다.
   */
  const settleApproved = useCallback(async (deviceId: string) => {
    const rows = await load();
    if (identity.current !== scope) return;
    if (!rows) { setState(old => ({ ...old, busyId: null, outcome: 'approvedUnchecked', checkId: deviceId })); return; }
    setState(old => ({ ...old, busyId: null, outcome: outcomeAfterApprove(rows, deviceId) }));
  }, [load, scope]);

  const decide = useCallback(async (deviceId: string, decision: DeviceDecision) => {
    if (busy.current || !allowed || !canWrite() || identity.current !== scope || state.scope !== scope || state.error) return;
    const row = state.rows.find(r => r.device_id === deviceId);
    if (!row || row.waiting_other_stores || (decision === 'approve' && !row.can_approve)) return;
    busy.current = true;
    setState(old => ({ ...old, outcome: '', busyId: deviceId, checkId: null }));
    const done: DeviceDecisionOutcome = decision === 'approve' ? 'approved' : 'declined';
    try {
      const result = decision === 'approve'
        ? await approveAttendanceDevice({ p_device_id: deviceId })
        : await revokeAttendanceDevice({ p_device_id: deviceId, p_reason: DECLINE_REASON });
      if (!canWrite() || identity.current !== scope) return;
      if (result.status === 'success' && decision === 'approve') { await settleApproved(deviceId); return; }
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
  }, [allowed, canWrite, scope, state, load, settleUnknown, settleApproved]);

  const visible = state.scope === scope ? state : empty(allowed);
  return { ...visible, allowed, refetch: load, decide };
}
