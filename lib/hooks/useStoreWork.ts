/**
 * 사장·점장 '내 근무' 자료: 재직 직원·근무표·기간 출퇴근 기록·확인 대기 정정 요청, 정정 승인·반려.
 * 화면 분기와 별개로 서버 RLS·RPC가 권한을 검사한다(관리 권한 없는 조회는 거절된다).
 */
import { useCallback, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../contexts/AuthContext';
import { queryClient, queryKeys, useQueryScope } from '../query';
import { STALE_TIME } from '../query/staleTimes';
import { getAllAttendancePunches, getAttendanceCorrections, reviewAttendanceCorrection } from '../services/attendance';
import { getStoreScheduleRows } from '../services/schedule';
import { addDays } from '../work/dates';
import { useScopedWriteGuard } from './useScopedWriteGuard';

const READ_ERROR = 'STORE_WORK_READ_FAILED';

export function useStoreWork(active: boolean, from: string, to: string, today: string) {
  const { store } = useAuth();
  const scope = useQueryScope();
  const storeId = store?.id ?? '';
  const enabled = active && !!store;
  const schedules = useQuery({
    queryKey: queryKeys.store(scope, storeId, 'schedule', 'store-rows'),
    queryFn: () => getStoreScheduleRows(storeId), enabled, staleTime: STALE_TIME.config,
  }, queryClient);
  const punches = useQuery({
    queryKey: queryKeys.store(scope, storeId, 'attendance-punches', 'store-range', from, to),
    queryFn: async ({ signal }) => {
      const rows = await getAllAttendancePunches({ storeId, fromDate: from, toDate: to, signal });
      if (!rows) throw new Error(READ_ERROR);
      return rows;
    },
    enabled, staleTime: STALE_TIME.homeStatus,
  }, queryClient);
  const corrections = useQuery({
    queryKey: queryKeys.store(scope, storeId, 'attendance-corrections', 'pending', today),
    queryFn: async ({ signal }) => {
      const result = await getAttendanceCorrections({ storeId, fromDate: addDays(today, -366), toDate: today, status: 'pending', pageSize: 200, signal });
      if (result.status !== 'success') throw new Error(READ_ERROR);
      return result.data.rows;
    },
    enabled, staleTime: STALE_TIME.homeStatus,
  }, queryClient);
  return { schedules, punches, corrections };
}

export type ReviewOutcome = '' | 'saving' | 'approved' | 'rejected' | 'unknown' | 'failed' | 'forbidden';

/** 정정 요청 승인·반려. 결과를 모르면 다시 시도하지 않고 목록을 다시 받아 확인하게 한다. */
export function useCorrectionReview(refresh: () => Promise<unknown>) {
  const { store } = useAuth();
  const canWrite = useScopedWriteGuard([store?.id]);
  const busy = useRef(false);
  const [state, setState] = useState<{ id: string; outcome: ReviewOutcome }>({ id: '', outcome: '' });
  const review = useCallback(async (id: string, approve: boolean, note: string) => {
    if (busy.current || !canWrite()) return;
    busy.current = true;
    setState({ id, outcome: 'saving' });
    try {
      const result = await reviewAttendanceCorrection({ p_request_id: id, p_approve: approve, p_note: note.trim() || null });
      if (!canWrite()) return;
      if (result.status === 'success') setState({ id, outcome: approve ? 'approved' : 'rejected' });
      else if (result.status === 'unknown') setState({ id, outcome: 'unknown' });
      else setState({ id, outcome: result.error.code === 'ATTENDANCE_OWNER_REQUIRED' ? 'forbidden' : 'failed' });
      // 결과 불명이거나 저장 후 갱신에 실패했으면 쓰기를 다시 하지 않고 목록·기록만 다시 받는다.
      if (result.status === 'unknown' || (result.status === 'success' && result.refreshRequired)) await refresh().catch(() => undefined);
    } catch {
      if (canWrite()) setState({ id, outcome: 'unknown' });
      await refresh().catch(() => undefined);
    } finally {
      busy.current = false;
    }
  }, [canWrite, refresh]);
  const reset = useCallback(() => setState({ id: '', outcome: '' }), []);
  return { ...state, review, reset };
}
