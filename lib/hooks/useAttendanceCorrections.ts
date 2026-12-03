import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { cancelAttendanceCorrection, getAttendanceCorrections, requestAttendanceCorrection } from '../services/attendance';
import type { AttendanceCorrectionWithHistory, AttendanceRpcArgs } from '../../types';
import { useScopedWriteGuard } from './useScopedWriteGuard';

type CorrectionArgs = Omit<AttendanceRpcArgs<'request_attendance_correction'>, 'p_store_id' | 'p_employee_id'>;

/** 결과를 몰랐던 요청이 실제로 들어갔는지: 같은 내용의 확인 대기 요청이 목록에 있으면 들어간 것이다 */
export function matchesPendingRequest(row: AttendanceCorrectionWithHistory, args: CorrectionArgs): boolean {
  if (row.status !== 'pending' || row.action !== args.p_action) return false;
  if ((row.target_punch_id ?? null) !== (args.p_target_punch_id ?? null)) return false;
  if (args.p_action === 'void') return true;
  if (args.p_kind && row.kind !== args.p_kind) return false;
  return !!row.requested_time && !!args.p_time && Date.parse(row.requested_time) === Date.parse(args.p_time);
}

/** 결과를 모르는 동안('unknown')에는 다시 보내거나 취소하지 않는다. 다시 받은 목록으로 들어갔는지 확인되면 풀린다 */
function settle(outcome: string, rows: AttendanceCorrectionWithHistory[], submitted: CorrectionArgs | null, cancelling: string | null): string {
  if (outcome !== 'unknown') return outcome;
  if (submitted && rows.some(row => matchesPendingRequest(row, submitted))) return 'saved';
  if (cancelling && rows.some(row => row.id === cancelling && row.status !== 'pending')) return 'cancelled';
  return outcome;
}

/** active가 false(숨은 탭)면 조회를 시작하지 않는다 */
export function useAttendanceCorrections(employeeId?: string, active = true) {
  const canWrite = useScopedWriteGuard([employeeId]);
  const { user, store, devPreviewMode, permissionRevision } = useAuth();
  const scope = `${user?.id}:${store?.id}:${employeeId}:${devPreviewMode}:${permissionRevision}`;
  const identity = useRef(scope); identity.current = scope;
  const busy = useRef(false); const request = useRef(0);
  /** 결과를 모르는 보내기·취소(목록으로 확인되면 지운다) */
  const unknownSubmit = useRef<CorrectionArgs | null>(null); const unknownCancel = useRef<string | null>(null);
  const [state, setState] = useState({ scope, rows: [] as AttendanceCorrectionWithHistory[], loading: true, error: '', outcome: '' });
  const refetch = useCallback(async () => {
    if (!store || !employeeId) { setState({ scope, rows: [], loading: false, error: '', outcome: '' }); return; }
    const version = ++request.current;
    const to = new Date(Date.now() + 32400000).toISOString().slice(0, 10);
    const from = new Date(Date.now() + 32400000 - 366 * 86400000).toISOString().slice(0, 10);
    try {
      const result = await getAttendanceCorrections({ storeId: store.id, employeeId, fromDate: from, toDate: to, pageSize: 200 });
      if (identity.current !== scope || request.current !== version) return;
      const rows = result.status === 'success' ? result.data.rows : [];
      setState(old => {
        const previous = old.scope === scope ? old.outcome : '';
        const outcome = result.status === 'success' ? settle(previous, rows, unknownSubmit.current, unknownCancel.current) : previous;
        if (outcome !== 'unknown') { unknownSubmit.current = null; unknownCancel.current = null; }
        return { scope, rows, loading: false, error: result.status === 'success' ? '' : '요청한 기록을 불러오지 못했어요. 다시 확인해주세요', outcome };
      });
    } catch { if (identity.current === scope) setState(old => ({ scope, rows: [], loading: false, error: '요청한 기록을 불러오지 못했어요', outcome: old.scope === scope ? old.outcome : '' })); }
  }, [scope, store?.id, employeeId]);
  useEffect(() => { busy.current = false; unknownSubmit.current = null; unknownCancel.current = null; if (!active) return; void refetch(); return () => { request.current++; }; }, [refetch, active]);
  async function submit(args: CorrectionArgs) {
    if (busy.current || !canWrite() || !store || !employeeId || devPreviewMode !== 'self' || identity.current !== scope || ['unknown', 'saving', 'saved'].includes(state.outcome)) return;
    busy.current = true;
    setState(old => ({ ...old, outcome: 'saving' }));
    try {
      const result = await requestAttendanceCorrection({ ...args, p_store_id: store.id, p_employee_id: employeeId });
      if (!canWrite() || identity.current !== scope) return;
      const outcome = result.status === 'success' ? 'saved' : result.status === 'unknown' ? 'unknown' : 'failed';
      unknownSubmit.current = outcome === 'unknown' ? args : null;
      setState(old => ({ ...old, outcome }));
      // 결과를 모르면 실제로 들어갔는지 목록을 다시 받아 하루 시트의 '확인 대기'로 보이게 한다.
      if (outcome !== 'failed') await refetch();
    } catch {
      if (identity.current !== scope) return;
      unknownSubmit.current = args; setState(old => ({ ...old, outcome: 'unknown' }));
      await refetch();
    } finally { if (identity.current === scope) busy.current = false; }
  }
  async function cancel(id: string) {
    if (busy.current || !canWrite() || identity.current !== scope || devPreviewMode !== 'self' || ['unknown', 'saving'].includes(state.outcome) || !state.rows.some(row => row.id === id && row.status === 'pending')) return;
    busy.current = true; setState(old => ({ ...old, outcome: 'saving' }));
    try {
      const result = await cancelAttendanceCorrection({ p_request_id: id });
      if (!canWrite() || identity.current !== scope) return;
      unknownCancel.current = result.status === 'unknown' ? id : null;
      setState(old => ({ ...old, outcome: result.status === 'success' ? 'cancelled' : result.status === 'unknown' ? 'unknown' : 'failed' }));
      if (result.status === 'success') await refetch();
    } catch { if (canWrite() && identity.current === scope) { unknownCancel.current = id; setState(old => ({ ...old, outcome: 'unknown' })); } }
    finally { if (identity.current === scope) busy.current = false; }
  }
  /** 새 고치기를 열 때 지난 결과(저장·실패·취소)를 지운다. 보내는 중·결과를 모르는 동안은 그대로 둬 두 번 보내지 않게 한다 */
  const resetOutcome = useCallback(() => {
    if (busy.current) return;
    setState(old => old.outcome === 'saving' || old.outcome === 'unknown' ? old : { ...old, outcome: '' });
  }, []);
  return { ...(state.scope === scope ? state : { rows: [], loading: true, error: '', outcome: '' }), refetch, submit, cancel, resetOutcome };
}
