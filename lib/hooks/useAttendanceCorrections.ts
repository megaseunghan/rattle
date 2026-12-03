import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { cancelAttendanceCorrection, getAttendanceCorrections, requestAttendanceCorrection } from '../services/attendance';
import type { AttendanceCorrectionWithHistory, AttendanceRpcArgs } from '../../types';
import { useScopedWriteGuard } from './useScopedWriteGuard';

type CorrectionArgs = Omit<AttendanceRpcArgs<'request_attendance_correction'>, 'p_store_id' | 'p_employee_id'>;

/**
 * 결과를 모르는 쓰기를 판정하기까지 기다리는 시간. 요청 제한 시간(15초)보다 길게 둬,
 * 이 시간이 지난 뒤 받은 목록에 없으면 서버에 들어가지 않은 것으로 본다.
 */
export const UNKNOWN_SETTLE_MS = 30_000;
/** 서버·기기 시계 차이를 감안해 '보낸 뒤 만들어진 요청'으로 볼 여유 */
const CLOCK_SKEW_MS = 2 * 60_000;

/** 결과를 모르는 보내기(내용·시각·보내기 전에 있던 요청 ID) 또는 취소(요청 ID) */
export type UnknownWrite =
  | { kind: 'submit'; args: CorrectionArgs; at: number; known: ReadonlySet<string> }
  | { kind: 'cancel'; id: string; at: number };

/**
 * 결과를 몰랐던 요청이 실제로 들어갔는지: 보내기 전에 없던, 보낸 뒤 만들어진 같은 내용의 요청이 있으면 들어간 것이다(이미 승인·반려됐어도).
 * 취소된 요청은 보지 않는다(새로 들어간 요청은 잠금 중이라 이 앱에서 취소될 수 없다. 방금 취소한 같은 내용의 요청과 섞지 않는다).
 */
export function matchesSubmitted(row: AttendanceCorrectionWithHistory, args: CorrectionArgs, at: number, known: ReadonlySet<string> = new Set()): boolean {
  if (known.has(row.id) || row.status === 'cancelled') return false;
  if (row.action !== args.p_action || !(Date.parse(row.created_at) >= at - CLOCK_SKEW_MS)) return false;
  if ((row.target_punch_id ?? null) !== (args.p_target_punch_id ?? null)) return false;
  if (args.p_action === 'void') return true;
  if (args.p_kind && row.kind !== args.p_kind) return false;
  return !!row.requested_time && !!args.p_time && Date.parse(row.requested_time) === Date.parse(args.p_time);
}

/**
 * 다시 받은 목록으로 결과를 모르는 쓰기를 판정한다.
 * - 들어간 것이 보이면 'saved'·'cancelled'
 * - 기다린 시간이 지났는데 보이지 않으면 '' (들어가지 않았으니 다시 할 수 있다)
 * - 아직 이르면 'unknown' 유지
 */
export function settleUnknown(write: UnknownWrite, rows: readonly AttendanceCorrectionWithHistory[], nowMs: number): '' | 'saved' | 'cancelled' | 'unknown' {
  if (write.kind === 'submit') {
    if (rows.some(row => matchesSubmitted(row, write.args, write.at, write.known))) return 'saved';
  } else {
    const row = rows.find(item => item.id === write.id);
    if (row?.status === 'cancelled') return 'cancelled';
    // 그사이 관리자가 승인·반려했으면 취소는 되지 않았지만 더 기다릴 것도 없다.
    if (row && row.status !== 'pending') return '';
  }
  return nowMs - write.at >= UNKNOWN_SETTLE_MS ? '' : 'unknown';
}

/** active가 false(숨은 탭)면 조회를 시작하지 않는다 */
export function useAttendanceCorrections(employeeId?: string, active = true) {
  const canWrite = useScopedWriteGuard([employeeId]);
  const { user, store, devPreviewMode, permissionRevision } = useAuth();
  const scope = `${user?.id}:${store?.id}:${employeeId}:${devPreviewMode}:${permissionRevision}`;
  /** 결과를 모르는 쓰기를 잊는 기준: 사람·매장·직원이 바뀔 때만(권한 다시 읽기·미리보기 전환으로는 잊지 않는다) */
  const owner = `${user?.id}:${store?.id}:${employeeId}`;
  const identity = useRef(scope); identity.current = scope;
  const busy = useRef(false); const request = useRef(0);
  /** 결과를 모르는 쓰기. 매장·계정(scope)이 바뀔 때만 지운다(탭을 오가도 남는다) */
  const unknown = useRef<UnknownWrite | null>(null);
  /** 지금 결과. 화면 상태 갱신과 별도로 들고 있어 갱신 함수 안에서 부작용을 만들지 않는다 */
  const outcomeRef = useRef('');
  const [state, setState] = useState({ scope, rows: [] as AttendanceCorrectionWithHistory[], loading: true, error: '', outcome: '' });
  const setOutcome = useCallback((outcome: string) => {
    outcomeRef.current = outcome;
    if (outcome !== 'unknown') unknown.current = null;
    setState(old => ({ ...old, outcome }));
  }, []);
  const ownerRef = useRef(owner); ownerRef.current = owner;
  useEffect(() => { unknown.current = null; outcomeRef.current = ''; }, [owner]);

  const refetch = useCallback(async () => {
    if (!store || !employeeId) { outcomeRef.current = ''; setState({ scope, rows: [], loading: false, error: '', outcome: '' }); return; }
    const version = ++request.current;
    // 30초 기준은 조회를 시작한 시각으로 잰다(그 전에 읽은 목록으로 잠금을 풀지 않는다).
    const startedAt = Date.now();
    const to = new Date(Date.now() + 32400000).toISOString().slice(0, 10);
    const from = new Date(Date.now() + 32400000 - 366 * 86400000).toISOString().slice(0, 10);
    try {
      const result = await getAttendanceCorrections({ storeId: store.id, employeeId, fromDate: from, toDate: to, pageSize: 200 });
      if (identity.current !== scope || request.current !== version) return;
      if (result.status !== 'success') {
        setState(old => ({ scope, rows: [], loading: false, error: '요청한 기록을 불러오지 못했어요. 다시 확인해주세요', outcome: outcomeRef.current }));
        return;
      }
      const rows = result.data.rows;
      let outcome = outcomeRef.current;
      if (outcome === 'unknown' && unknown.current) {
        outcome = settleUnknown(unknown.current, rows, startedAt);
        outcomeRef.current = outcome;
        if (outcome !== 'unknown') unknown.current = null;
      }
      setState({ scope, rows, loading: false, error: '', outcome });
    } catch {
      if (identity.current === scope) setState(old => ({ scope, rows: [], loading: false, error: '요청한 기록을 불러오지 못했어요', outcome: outcomeRef.current }));
    }
  }, [scope, store?.id, employeeId]);
  useEffect(() => { busy.current = false; if (!active) return; void refetch(); return () => { request.current++; }; }, [refetch, active]);
  /** 최신 범위의 조회(보내는 중에 권한을 다시 읽어 범위가 바뀐 경우 새 범위로 다시 받는다) */
  const latestRefetch = useRef(refetch); latestRefetch.current = refetch;
  /**
   * 보내는 중에 권한 다시 읽기·미리보기 전환으로 범위만 바뀌어 응답을 버리는 경우.
   * 같은 사람·매장·직원이면 결과를 모르는 쓰기로 남기고 새 범위에서 다시 받아 판정한다('보내는 중'에 갇히지 않고, 다시 보내지도 않는다).
   * 사람·매장·직원이 바뀌었으면 이미 잊었으므로 아무것도 하지 않는다.
   */
  function orphaned(write: UnknownWrite, mine: string) {
    if (ownerRef.current !== mine) return;
    outcomeRef.current = 'unknown'; unknown.current = write;
    setState(old => ({ ...old, outcome: 'unknown' }));
    void latestRefetch.current();
  }

  async function submit(args: CorrectionArgs) {
    if (busy.current || !canWrite() || !store || !employeeId || devPreviewMode !== 'self' || identity.current !== scope || ['unknown', 'saving', 'saved'].includes(outcomeRef.current)) return;
    busy.current = true;
    const at = Date.now();
    const known = new Set(state.rows.map(row => row.id));
    const mine = owner; const write: UnknownWrite = { kind: 'submit', args, at, known };
    setOutcome('saving');
    try {
      const result = await requestAttendanceCorrection({ ...args, p_store_id: store.id, p_employee_id: employeeId });
      if (!canWrite() || identity.current !== scope) { orphaned(write, mine); return; }
      const outcome = result.status === 'success' ? 'saved' : result.status === 'unknown' ? 'unknown' : 'failed';
      setOutcome(outcome);
      if (outcome === 'unknown') unknown.current = write;
      // 결과를 모르면 실제로 들어갔는지 목록을 다시 받아 하루 시트의 '확인 대기'로 보이게 한다.
      if (outcome !== 'failed') await refetch();
    } catch {
      if (identity.current !== scope) { orphaned(write, mine); return; }
      setOutcome('unknown'); unknown.current = write;
      await refetch();
    } finally { if (identity.current === scope) busy.current = false; }
  }
  async function cancel(id: string) {
    if (busy.current || !canWrite() || identity.current !== scope || devPreviewMode !== 'self' || ['unknown', 'saving'].includes(outcomeRef.current) || !state.rows.some(row => row.id === id && row.status === 'pending')) return;
    busy.current = true; const at = Date.now(); setOutcome('saving');
    const mine = owner; const write: UnknownWrite = { kind: 'cancel', id, at };
    try {
      const result = await cancelAttendanceCorrection({ p_request_id: id });
      if (!canWrite() || identity.current !== scope) { orphaned(write, mine); return; }
      const outcome = result.status === 'success' ? 'cancelled' : result.status === 'unknown' ? 'unknown' : 'failed';
      setOutcome(outcome);
      if (outcome === 'unknown') unknown.current = write;
      if (outcome !== 'failed') await refetch();
    } catch {
      if (!canWrite() || identity.current !== scope) { orphaned(write, mine); return; }
      setOutcome('unknown'); unknown.current = write;
      await refetch();
    } finally { if (identity.current === scope) busy.current = false; }
  }
  /**
   * 새 고치기를 열 때 지난 결과(저장·실패·취소)를 지운다. 보내는 중에는 그대로 둔다.
   * 결과를 모르면 지우지 않고 목록을 다시 받아 판정한다(들어갔으면 저장됨, 기다린 시간이 지나도 없으면 풀림).
   */
  const resetOutcome = useCallback(() => {
    // 보내는 중('saving')만 막는다. 저장 뒤 목록을 다시 받는 동안(busy)에도 지난 결과는 지워 새 고치기가 막히지 않게 한다.
    if (outcomeRef.current === 'saving') return;
    if (outcomeRef.current === 'unknown') { void refetch(); return; }
    setOutcome('');
  }, [refetch, setOutcome]);
  // 권한 다시 읽기로 범위만 바뀌는 동안에도 '보내는 중'·'결과 모름'을 화면에 유지한다(이탈 막기가 풀리지 않게).
  // 사람·매장·직원이 바뀐 첫 렌더에는 이전 결과를 보이지 않는다.
  const switching = { rows: [], loading: true, error: '', outcome: state.scope.startsWith(`${owner}:`) ? outcomeRef.current : '' };
  return { ...(state.scope === scope ? state : switching), refetch, submit, cancel, resetOutcome };
}
