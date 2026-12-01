/**
 * 근무표 편집(SCHED A안) 자료와 동작: 재직 직원·근무표·처리 전 신청, 고친 내용(저장 전), 일괄 저장, 신청 승인·반려.
 * 화면 분기와 별개로 서버 RPC가 권한을 검사한다(점장 본인 행·본인 신청은 서버가 거절).
 * 근무표·신청 쿼리 키는 '내 근무'·요청함과 같아 저장 뒤 무효화가 함께 반영된다.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  applyOverrides, changedDays, changesApplied, dropDays, invalidCount, mergeSavedRows, overridesFor, pruneOverrides, toSaveChanges, toWeekMap,
  type OverrideMap, type Week,
} from '../work/scheduleEdit';
import type { EmployeeSchedule, ScheduleChangeInput, ScheduleRequest } from '../../types';

export interface EditPerson {
  employeeId: string;
  name: string;
  /** '점장' | '정규직' | '파트타이머' */
  roleLabel: string;
  /** 점장 본인 — 직접 고치지 않고 변경 신청으로 보낸다 */
  isSelfLocked: boolean;
}
export type PendingRequest = ScheduleRequest & { employee_name: string };
/** needsRefresh: 저장은 됐지만 근무표를 다시 받지 못함 — 다시 저장이 아니라 다시 불러오기를 안내한다. */
export type SaveState = { kind: 'idle' } | { kind: 'saving' } | { kind: 'saved' } | { kind: 'needsRefresh' } | { kind: 'failed'; result: ScheduleWriteResult; sent: readonly ScheduleChangeInput[] };
export type ReviewState = { id: string; kind: 'saving' | 'approved' | 'rejected' | 'unknown' | 'failed'; result?: ScheduleWriteResult } | null;

const EMPTY_REQUESTS: PendingRequest[] = [];

export function useScheduleEdit(active = true) {
  const { store, access, canManageStore } = useAuth();
  const scope = useQueryScope();
  const storeId = store?.id ?? '';
  const enabled = active && !!store && canManageStore;
  const employees = useEmployees(false, enabled);
  const schedulesKey = queryKeys.store(scope, storeId, 'schedule', 'store-rows');
  const schedules = useQuery({
    queryKey: schedulesKey,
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

  // 고친 내용: 손댄 요일만 따로 둔다. 서버 근무표가 새로 와도 손대지 않은 요일은 새 값을 그대로 본다.
  const [overrides, setOverrides] = useState<OverrideMap>({});
  const draft = useMemo(() => applyOverrides(base, overrides), [base, overrides]);
  const changes = useMemo(() => changedDays(base, draft, editableIds), [base, draft, editableIds]);
  const invalid = useMemo(() => invalidCount(draft, changes), [draft, changes]);
  const [save, setSave] = useState<SaveState>({ kind: 'idle' });
  const [review, setReview] = useState<ReviewState>(null);
  const busy = useRef(false);
  // 다시 받는 중(저장 뒤 다시 불러오기·신청 처리 뒤 목록 갱신)에는 시트 입력도 잠근다.
  const [working, setWorking] = useState(false);

  // 계정·권한·매장이 바뀌면 고치던 내용과 진행 상태를 버린다(다른 범위로 이어지지 않게).
  useEffect(() => {
    setOverrides({}); setSave({ kind: 'idle' }); setReview(null);
  }, [scope, storeId]);

  // 서버 근무표가 새로 오면 그 값과 같아진 고친 요일은 버린다(저장된 것을 '고침'으로 남기지 않게).
  useEffect(() => { setOverrides(previous => pruneOverrides(base, previous)); }, [base]);
  // 결과를 모르던 저장이 실제로 반영됐으면(보낸 칸이 모두 서버 값과 같으면) 저장된 것으로 본다.
  // 사용자가 직접 되돌려 고친 곳이 0개가 된 것과 구분한다.
  useEffect(() => {
    if (save.kind === 'failed' && save.result.status === 'unknown' && !schedules.isError && changesApplied(base, save.sent)) setSave({ kind: 'saved' });
  }, [save, base, schedules.isError]);

  const editWeek = useCallback((employeeId: string, week: Week) => {
    if (busy.current) return;
    setOverrides(previous => ({ ...previous, [employeeId]: overridesFor(base[employeeId], week) }));
    // 저장 완료나 '다시 불러오기' 안내 뒤에 새로 고치면 다시 저장할 수 있게 한다.
    setSave(previous => previous.kind === 'saved' || previous.kind === 'needsRefresh' ? { kind: 'idle' } : previous);
  }, [base]);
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
      const sent = toSaveChanges(draft, changes);
      const result = await saveStoreSchedules(store.id, sent);
      // 범위가 바뀌었으면 새 범위 쿼리가 다시 받는다. 잠금만 푼다.
      if (!canWrite()) { setSave({ kind: 'idle' }); return false; }
      if (result.status !== 'success') { setSave({ kind: 'failed', result, sent }); return false; }
      // 서버 근무표를 새로 받은 뒤 고친 내용을 비운다(원래 값이 잠깐 보이지 않게). 못 받으면 고친 값을 그대로 보인다.
      const fresh = await schedules.refetch();
      if (!canWrite()) { setSave({ kind: 'idle' }); return false; }
      if (fresh.isError) {
        // 저장된 값을 받아 둔 근무표에 합쳐 원래 값이 저장한 값이 되게 한다(이후 고칠 때 옛 근무표와 비교하지 않게).
        // 합친 자료는 오래된 것으로 표시해 다음 진입·다시 불러오기에서 서버 값으로 바뀐다.
        queryClient.setQueryData<EmployeeSchedule[]>(schedulesKey, rows => mergeSavedRows(rows ?? [], sent, store.id, new Date().toISOString()));
        void queryClient.invalidateQueries({ queryKey: schedulesKey, exact: true, refetchType: 'none' });
        setOverrides({});
        setSave({ kind: 'needsRefresh' });
        return true;
      }
      setOverrides({});
      setSave({ kind: 'saved' });
      return true;
    } finally {
      busy.current = false;
    }
  }, [store, changes, invalid, draft, canWrite, schedules.refetch, schedulesKey]);

  const reviewRequest = useCallback(async (request: PendingRequest, approve: boolean, note: string) => {
    if (busy.current || !canWrite() || (!approve && !note.trim())) return;
    busy.current = true;
    setWorking(true);
    setReview({ id: request.id, kind: 'saving' });
    try {
      const result = await reviewScheduleRequestAtomic(request, approve, note);
      if (!canWrite()) { setReview(null); return; }
      if (result.status === 'success') {
        // 승인한 요일은 신청한 시간이 새 원본이 된다. 그 사람의 다른 고친 요일은 그대로 둔다.
        if (approve) setOverrides(previous => dropDays(previous, request.employee_id, request.days.map(day => day.day_of_week)));
        setReview({ id: request.id, kind: approve ? 'approved' : 'rejected' });
      } else {
        setReview({ id: request.id, kind: result.status === 'unknown' ? 'unknown' : 'failed', result });
      }
      // 처리했거나 결과를 모르면 쓰기를 다시 하지 않고 목록·근무표를 다시 받는다.
      const [freshRequests] = await Promise.all([requests.refetch(), schedules.refetch()]);
      // 결과를 몰랐는데 다시 받아 보니 아직 처리 전이면 다시 처리할 수 있게 푼다.
      if (result.status === 'unknown' && canWrite() && !freshRequests.isError && freshRequests.data?.some(row => row.id === request.id)) setReview(null);
    } finally {
      busy.current = false;
      setWorking(false);
    }
  }, [canWrite, requests.refetch, schedules.refetch]);

  const loading = employees.loading || schedules.isPending;
  // 다시 받기만 실패했으면(받아 둔 근무표가 있으면) 목록을 지우지 않는다 — 저장 뒤엔 '다시 불러오기'로 안내한다.
  const failed = !!employees.error || (schedules.isError && !schedules.data);
  const retry = useCallback(() => { void employees.refetch(true); void schedules.refetch(); void requests.refetch(); },
    [employees.refetch, schedules.refetch, requests.refetch]);
  // 저장은 됐는데 다시 받지 못했을 때: 다시 받으면 서버 값과 같아진 곳만 비우고 저장 완료로 본다.
  const refreshSaved = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setWorking(true);
    try {
      const fresh = await schedules.refetch();
      if (fresh.isError || !canWrite()) return;
      setOverrides(previous => pruneOverrides(toWeekMap(ids, fresh.data ?? []), previous));
      setSave(previous => previous.kind === 'needsRefresh' ? { kind: 'saved' } : previous);
    } finally { busy.current = false; setWorking(false); }
  }, [schedules.refetch, canWrite, ids]);

  return {
    people, base, draft, changes, invalid, pending,
    requestsFailed: requests.isError, requestsLoading: requests.isPending && enabled,
    // 받아 둔 근무표는 있는데 새로 받지 못함(저장 직후 안내와 겹치지 않게).
    schedulesStale: schedules.isError && !!schedules.data && save.kind !== 'needsRefresh',
    working,
    loading, failed, retry, save, review, saving: save.kind === 'saving',
    editWeek, undoAll, undoPerson, saveAll, reviewRequest, refreshSaved,
    resetReview: () => setReview(null), clearSaved: () => setSave(previous => previous.kind === 'saved' ? { kind: 'idle' } : previous),
  };
}

export type ScheduleEditModel = ReturnType<typeof useScheduleEdit>;
