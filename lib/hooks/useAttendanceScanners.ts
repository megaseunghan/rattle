/**
 * S46 매장폰(시안 ATT v1 A안): 이 매장에 등록된 매장폰 목록과 해제.
 * 서버에 이미 있는 attendance_scanners 조회(RLS)와 revoke_attendance_scanner만 쓴다. 사장·점장(본인 모드)만.
 * 해제 결과를 모르면 목록을 다시 받아, 목록에서 빠졌으면 해제된 것으로 본다.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { getAttendanceScanners, revokeAttendanceScanner } from '../services/attendance';
import type { AttendanceScanner } from '../../types';
import { useScopedWriteGuard } from './useScopedWriteGuard';

/** 해제된 행도 함께 오므로 끝까지 이어 받는다(다시 등록할 때마다 행이 쌓인다) */
const PAGE_SIZE = 50;
/** 끝없이 받지 않게 막는 상한(50 × 20 = 1,000행) */
const MAX_PAGES = 20;

export type ScannerRevokeOutcome = '' | 'saving' | 'revoked' | 'unknown' | 'failed';

interface State {
  scope: string;
  rows: AttendanceScanner[];
  loading: boolean;
  error: boolean;
  outcome: ScannerRevokeOutcome;
  /** 해제 중이거나 결과를 모르는 매장폰 */
  busyId: string | null;
}

export function useAttendanceScanners(active = true) {
  const { store, user, canManageStore, devPreviewMode, permissionRevision } = useAuth();
  const allowed = canManageStore && devPreviewMode === 'self';
  const scope = `${user?.id}:${store?.id}:${permissionRevision}:${devPreviewMode}`;
  const identity = useRef(scope); identity.current = scope;
  const request = useRef(0); const busy = useRef(false);
  const canWrite = useScopedWriteGuard([]);
  const [state, setState] = useState<State>({ scope, rows: [], loading: true, error: false, outcome: '', busyId: null });

  const load = useCallback(async (): Promise<AttendanceScanner[] | null> => {
    if (!store || !allowed) { setState({ scope, rows: [], loading: false, error: false, outcome: '', busyId: null }); return null; }
    const version = ++request.current;
    // 다른 매장·계정의 목록이 남아 있으면 실패해도 보이거나 해제되지 않게 비운다.
    const fail = () => setState(old => old.scope === scope ? { ...old, loading: false, error: true }
      : { scope, rows: [], loading: false, error: true, outcome: '', busyId: null });
    try {
      const all: AttendanceScanner[] = [];
      let offset: number | null = 0;
      for (let page = 0; offset !== null && page < MAX_PAGES; page++) {
        const result = await getAttendanceScanners(store.id, { offset, pageSize: PAGE_SIZE });
        if (identity.current !== scope || request.current !== version) return null;
        if (result.status !== 'success') { fail(); return null; }
        all.push(...result.data.rows);
        offset = result.data.nextOffset;
      }
      const rows = all.filter(row => !row.revoked_at);
      setState(old => ({ ...(old.scope === scope ? old : { outcome: '', busyId: null }), scope, rows, loading: false, error: false }));
      return rows;
    } catch {
      if (identity.current === scope && request.current === version) fail();
      return null;
    }
  }, [scope, store?.id, allowed]);
  const refetch = useCallback(async () => { await load(); }, [load]);

  useEffect(() => { busy.current = false; if (!active) return; void load(); return () => { request.current++; }; }, [load, active]);

  async function revoke(id: string) {
    // 목록을 새로 받지 못한 동안(error)에는 지금 매장 목록인지 확신할 수 없으므로 해제하지 않는다.
    if (busy.current || !allowed || !canWrite() || identity.current !== scope || state.scope !== scope || state.error
      || !state.rows.some(row => row.id === id)) return;
    busy.current = true;
    setState(old => ({ ...old, outcome: 'saving', busyId: id }));
    try {
      const result = await revokeAttendanceScanner({ p_scanner_id: id });
      if (!canWrite() || identity.current !== scope) return;
      if (result.status === 'success') {
        setState(old => ({ ...old, outcome: 'revoked', busyId: null, rows: old.rows.filter(row => row.id !== id) }));
        void load();
        return;
      }
      if (result.status !== 'unknown') { setState(old => ({ ...old, outcome: 'failed', busyId: null })); return; }
      await settleUnknown(id);
    } catch {
      if (canWrite() && identity.current === scope) await settleUnknown(id);
    } finally {
      if (identity.current === scope) busy.current = false;
    }
  }

  async function settleUnknown(id: string) {
    setState(old => ({ ...old, outcome: 'unknown', busyId: id }));
    const rows = await load();
    if (rows && !rows.some(row => row.id === id)) setState(old => ({ ...old, outcome: 'revoked', busyId: null }));
  }

  /** 결과를 모를 때 '다시 불러오기' */
  async function recheck() {
    const id = state.busyId;
    const rows = await load();
    if (!rows || !id) return;
    setState(old => ({ ...old, outcome: rows.some(row => row.id === id) ? 'failed' : 'revoked', busyId: null }));
  }

  const visible = state.scope === scope ? state : { rows: [], loading: allowed, error: false, outcome: '' as const, busyId: null };
  return { ...visible, allowed, refetch, revoke, recheck };
}
