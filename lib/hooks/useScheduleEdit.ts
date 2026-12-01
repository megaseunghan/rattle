/**
 * 근무표 편집(SCHED A안) 자료와 동작: 재직 직원·근무표·처리 전 신청, 고친 내용(저장 전), 일괄 저장, 신청 승인·반려.
 * 화면 분기와 별개로 서버 RPC가 권한을 검사한다(점장 본인 행·본인 신청은 서버가 거절).
 * 근무표·신청 쿼리 키는 '내 근무'·요청함과 같아 저장 뒤 무효화가 함께 반영된다.
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../contexts/AuthContext';
import { queryClient, queryKeys, useQueryScope } from '../query';
import { STALE_TIME } from '../query/staleTimes';
import {
  getPendingScheduleRequests, getStoreScheduleRows, reviewScheduleRequestAtomic, saveStoreSchedules,
  type ScheduleWriteResult,
} from '../services/schedule';
import { useEmployees } from './useEmployees';
import { useScopedWriteGuard } from './useScopedWriteGuard';
import {
  applyRequest, changedDays, draftAfterApproval, EMPTY_WEEK, invalidCount, toSaveChanges, toWeekMap,
  type Week, type WeekMap,
} from '../work/scheduleEdit';
import type { ScheduleRequest } from '../../types';

export interface EditPerson {
  employeeId: string;
  name: string;
  /** '점장' | '정규직' | '파트타이머' */
  roleLabel: string;
  /** 점장 본인 — 직접 고치지 않고 변경 신청으로 보낸다 */
  isSelfLocked: boolean;
}
export type PendingRequest = ScheduleRequest & { employee_name: string };
export type SaveState = { kind: 'idle' } | { kind: 'saving' } | { kind: 'saved' } | { kind: 'failed'; result: ScheduleWriteResult };
export type ReviewState = { id: string; kind: 'saving' | 'approved' | 'rejected' | 'unknown' | 'failed'; result?: ScheduleWriteResult } | null;

const EMPTY_REQUESTS: PendingRequest[] = [];

export function useScheduleEdit(active = true) {
  const { store, access, canManageStore } = useAuth();
  const scope = useQueryScope();
  const storeId = store?.id ?? '';
  const enabled = active && !!store && canManageStore;
  const employees = useEmployees(false, enabled);
  const schedules = useQuery({
    queryKey: queryKeys.store(scope, storeId, 'schedule', 'store-rows'),
    queryFn: () => getStoreScheduleRows(storeId), enabled, staleTime: STALE_TIME.config,
  }, queryClient);
  const requests = useQuery({
    queryKey: queryKeys.store(scope, storeId, 'schedule', 'requests'),
    queryFn: () => getPendingScheduleRequests(storeId), enabled, staleTime: STALE_TIME.homeStatus,
  }, queryClient);
  const canWrite = useScopedWriteGuard([storeId]);

  const isOwner = access.is_owner;
  const selfEmployeeId = access.employee_id;
  const people = useMemo<EditPerson[]>(() => employees.employees.filter(employee => employee.is_active).map(employee => ({
    employeeId: employee.id, name: employee.name,
    roleLabel: employee.id === access.manager_employee_id ? '점장' : employee.employment_type === 'part_time' ? '파트타이머' : '정규직',
    isSelfLocked: !isOwner && !!selfEmployeeId && employee.id === selfEmployeeId,
  })), [employees.employees, access.manager_employee_id, isOwner, selfEmployeeId]);
  const ids = useMemo(() => people.map(person => person.employeeId), [people]);
  const editableIds = useMemo(() => people.filter(person => !person.isSelfLocked).map(person => person.employeeId), [people]);
  const base = useMemo(() => toWeekMap(ids, schedules.data ?? []), [ids, schedules.data]);

  // 점장 본인 신청은 사장님만 처리한다(서버 SCHEDULE_OWNER_REQUIRED) — 점장 화면에서 뺀다.
  const pending = useMemo(() => (requests.data ?? EMPTY_REQUESTS)
    .filter(row => isOwner || !selfEmployeeId || row.employee_id !== selfEmployeeId), [requests.data, isOwner, selfEmployeeId]);

  // 고친 내용: 손댄 사람만 한 주 전체를 따로 둔다. 손대지 않은 사람은 서버 근무표를 그대로 본다.
  const [overrides, setOverrides] = useState<WeekMap>({});
  const draft = useMemo<WeekMap>(() => ({ ...base, ...overrides }), [base, overrides]);
  const changes = useMemo(() => changedDays(base, draft, editableIds), [base, draft, editableIds]);
  const invalid = useMemo(() => invalidCount(draft, changes), [draft, changes]);
  const [save, setSave] = useState<SaveState>({ kind: 'idle' });
  const [review, setReview] = useState<ReviewState>(null);
  const busy = useRef(false);

  const editWeek = useCallback((employeeId: string, week: Week) => {
    if (busy.current) return;
    setOverrides(previous => ({ ...previous, [employeeId]: week }));
    setSave(previous => previous.kind === 'saved' ? { kind: 'idle' } : previous);
  }, []);
  const undoAll = useCallback(() => { if (!busy.current) { setOverrides({}); setSave({ kind: 'idle' }); } }, []);
  const undoPerson = useCallback((employeeId: string) => {
    if (busy.current) return;
    setOverrides(previous => Object.fromEntries(Object.entries(previous).filter(([id]) => id !== employeeId)));
  }, []);

  const saveAll = useCallback(async (): Promise<boolean> => {
    if (busy.current || !store || !changes.length || invalid > 0 || !canWrite()) return false;
    busy.current = true;
    setSave({ kind: 'saving' });
    try {
      const result = await saveStoreSchedules(store.id, toSaveChanges(draft, changes));
      if (!canWrite()) return false;
      if (result.status !== 'success') { setSave({ kind: 'failed', result }); return false; }
      // 서버 근무표를 새로 받은 뒤 고친 내용을 비운다(원래 값이 잠깐 보이지 않게).
      await schedules.refetch().catch(() => undefined);
      setOverrides({});
      setSave({ kind: 'saved' });
      return true;
    } finally {
      busy.current = false;
    }
  }, [store, changes, invalid, draft, canWrite, schedules.refetch]);

  const reviewRequest = useCallback(async (request: PendingRequest, approve: boolean, note: string) => {
    if (busy.current || !canWrite() || (!approve && !note.trim())) return;
    busy.current = true;
    setReview({ id: request.id, kind: 'saving' });
    try {
      const result = await reviewScheduleRequestAtomic(request, approve, note);
      if (!canWrite()) return;
      if (result.status === 'success') {
        if (approve) {
          // 승인한 요일은 신청한 시간이 새 원본이 된다. 그 사람의 다른 고친 요일은 그대로 둔다.
          const approved = applyRequest(base[request.employee_id] ?? EMPTY_WEEK, request.days);
          setOverrides(previous => previous[request.employee_id]
            ? { ...previous, [request.employee_id]: draftAfterApproval(previous[request.employee_id], approved, request.days) }
            : previous);
        }
        setReview({ id: request.id, kind: approve ? 'approved' : 'rejected' });
      } else {
        setReview({ id: request.id, kind: result.status === 'unknown' ? 'unknown' : 'failed', result });
      }
      // 처리했거나 결과를 모르면 쓰기를 다시 하지 않고 목록·근무표를 다시 받는다.
      await Promise.all([requests.refetch(), schedules.refetch()]).catch(() => undefined);
    } finally {
      busy.current = false;
    }
  }, [canWrite, base, requests.refetch, schedules.refetch]);

  const loading = employees.loading || schedules.isPending;
  const failed = !!employees.error || schedules.isError;
  const retry = useCallback(() => { void employees.refetch(true); void schedules.refetch(); void requests.refetch(); },
    [employees.refetch, schedules.refetch, requests.refetch]);

  return {
    people, base, draft, changes, invalid, pending,
    requestsFailed: requests.isError, requestsLoading: requests.isPending && enabled,
    loading, failed, retry, save, review, saving: save.kind === 'saving',
    editWeek, undoAll, undoPerson, saveAll, reviewRequest,
    resetReview: () => setReview(null), clearSaved: () => setSave(previous => previous.kind === 'saved' ? { kind: 'idle' } : previous),
  };
}

export type ScheduleEditModel = ReturnType<typeof useScheduleEdit>;
