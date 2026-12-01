import { usePreviewWriteGuard } from './usePreviewWriteGuard';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../contexts/AuthContext';
import { isAccessDenied, queryClient, queryKeys, useQueryScope } from '../query';
import { STALE_TIME } from '../query/staleTimes';
import { getErrorMessage } from '../utils/error';
import { getManualSalesByMonth, deleteManualSale } from '../services/manualSales';
import { ManualSale } from '../../types';
const EMPTY: ManualSale[] = [];
export type ManualSaleRemoveResult = 'deleted' | 'skipped' | 'uncertain';
/** 수기 매출(5분 재사용). enabled가 false면 자동으로 받지 않는다(POS 미연동 확인 전·숨은 탭). */
export function useManualSales(yearMonth: string, enabled = false) {
  const { assertCanWrite } = usePreviewWriteGuard();
  const { store } = useAuth();
  const accessScope = useQueryScope();
  const storeId = store?.id;
  const scope = `${accessScope}:${storeId}:${yearMonth}`;
  const active = useRef(scope); active.current = scope;
  useEffect(() => { active.current = scope; return () => { active.current = ''; }; }, [scope]);
  const lock = useRef<string | null>(null);
  const uncertain = useRef(new Set<string>());
  const reads = useRef(new Map<string, number>());
  const [action, setAction] = useState<{ scope: string; id: string | null; error: string | null } | null>(null);
  const key = queryKeys.store(accessScope, storeId ?? '', 'sales', 'manual', yearMonth);
  const query = useQuery({ queryKey: key, queryFn: () => getManualSalesByMonth(storeId!, yearMonth),
    enabled: enabled && !!storeId, staleTime: STALE_TIME.entry }, queryClient);
  const sales = storeId && !isAccessDenied(query.error) ? query.data ?? EMPTY : EMPTY;
  const readError = query.error ? getErrorMessage(query.error) : null;
  const actionError = action?.scope === scope ? action.error : null;
  const refetch = useCallback(async () => {
    if (!storeId || lock.current === scope) return;
    reads.current.set(scope, (reads.current.get(scope) ?? 0) + 1);
    try {
      const result = await query.refetch();
      if (!result.error) {
        uncertain.current.delete(scope);
        if (active.current === scope) setAction(null);
      }
    } finally { reads.current.set(scope, Math.max(0, (reads.current.get(scope) ?? 1) - 1)); }
  }, [storeId, scope, query.refetch]);
  /** 삭제 결과: 'deleted' 지워짐, 'skipped' 잠금·조회 중이라 보내지 않음, 'uncertain' 결과를 모름(다시 불러오기 전까지 막음). */
  const remove = useCallback(async (id: string): Promise<ManualSaleRemoveResult> => {
    assertCanWrite();
    if (!storeId || active.current !== scope || lock.current || uncertain.current.has(scope) || (reads.current.get(scope) ?? 0) > 0 || !query.isSuccess || query.isFetching || actionError || !sales.some(row => row.id === id)) return 'skipped';
    lock.current = scope; setAction({ scope, id, error: null });
    try {
      await deleteManualSale(id);
      await queryClient.cancelQueries({ queryKey: key, exact: true });
      queryClient.setQueryData<ManualSale[]>(key, previous => (previous ?? []).filter(row => row.id !== id));
      if (active.current === scope) setAction(null);
      return 'deleted';
    } catch {
      uncertain.current.add(scope);
      if (active.current === scope) setAction({ scope, id: null, error: '삭제 여부를 확인하지 못했어요. 다시 불러와 실제 내역을 확인해 주세요.' });
      return 'uncertain';
    } finally { if (lock.current === scope) lock.current = null; }
  }, [storeId, scope, key, query.isSuccess, query.isFetching, actionError, sales]);
  return { sales, loading: !!storeId && query.isPending && !query.error, refreshing: query.isFetching,
    ready: !!storeId && query.isSuccess, error: readError, actionError,
    removingId: action?.scope === scope ? action.id : null, refetch, remove,
    total: readError || actionError ? null : sales.reduce((sum, row) => sum + Number(row.cash_amount) + Number(row.card_amount), 0) };
}
