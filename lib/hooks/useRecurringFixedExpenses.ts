import { usePreviewWriteGuard } from './usePreviewWriteGuard';
import { useStorePermissions } from './useStorePermissions';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { getRecurringFixedExpenses, saveRecurringFixedExpense } from '../services/recurringFixedExpenses';
import { getErrorMessage, UserFacingError } from '../utils/error';
import type { RecurringFixedExpenseMonth, SaveRecurringFixedExpense } from '../types/recurringExpenses';

/** 매달 나가는 고정비 규칙(고치기용). 고정비를 적을 수 있는 사람(사장·점장·정규직, 손익 공유 매장)만 받는다 — 권한 표 ③ 2026-12-03. */
export function useRecurringFixedExpenses(yearMonth: string) {
  const { assertCanWrite } = usePreviewWriteGuard();
  const { canWriteLedger } = useStorePermissions();
  const { store, user, permissionRevision, devPreviewMode } = useAuth();
  const identity = `${permissionRevision}:${user?.id ?? ''}:${store?.id ?? ''}:${canWriteLedger}:${devPreviewMode}:${yearMonth}`;
  const scope = useRef(identity); scope.current = identity;
  const generation = useRef(0);
  const busy = useRef(false);
  const [snapshot, setSnapshot] = useState<{ identity: string; data: RecurringFixedExpenseMonth } | null>(null);
  const [state, setState] = useState({ identity, loading: true, error: null as string | null });
  const refetch = useCallback(async () => {
    if (!store || !canWriteLedger) return;
    const request = ++generation.current;
    const current = () => scope.current === identity && request === generation.current;
    setState({ identity, loading: true, error: null });
    try {
      const data = await getRecurringFixedExpenses(store.id, yearMonth);
      if (current()) { setSnapshot({ identity, data }); setState({ identity, loading: false, error: null }); }
    } catch (error) {
      if (current()) setState({ identity, loading: false, error: getErrorMessage(error) });
    }
  }, [store, canWriteLedger, yearMonth, identity]);
  useEffect(() => { void refetch(); return () => { ++generation.current; }; }, [refetch]);
  const save = useCallback(async (input: SaveRecurringFixedExpense) => {
    assertCanWrite();
    if (!store || !canWriteLedger || input.store_id !== store.id) throw new UserFacingError('이 매장 고정비는 사장·점장·직원만 고칠 수 있어요.');
    if (busy.current) throw new UserFacingError('저장 중입니다. 잠시 기다려주세요.');
    busy.current = true;
    try {
      const id = await saveRecurringFixedExpense(input);
      if (scope.current === identity) { ++generation.current; void refetch(); }
      return id;
    } finally { busy.current = false; }
  }, [store, canWriteLedger, identity, refetch]);
  return { identity, data: snapshot?.identity === identity ? snapshot.data : null,
    loading: state.identity !== identity || state.loading, error: state.identity === identity ? state.error : null,
    refetch, save };
}
