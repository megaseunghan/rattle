/**
 * 파트타이머 매입 화면(PN2): 한 달 매입의 날짜·거래처·품목 이름(5분 재사용). 도메인이 'purchases'라 매입 저장·삭제 무효화를 함께 탄다.
 * active가 false면 받지 않는다(숨은 탭·권한 확인 전).
 */
import { useCallback, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { queryClient, queryKeys, useQueryScope } from '../query';
import { STALE_TIME } from '../query/staleTimes';
import { useAuth } from '../contexts/AuthContext';
import { getPurchaseNameRows } from '../services/purchaseNames';
import type { PurchaseNameRow } from '../types/purchaseNameRow';

const EMPTY: PurchaseNameRow[] = [];

export interface PurchaseNamesState {
  /** 이 달 목록을 한 번이라도 받았는지(다시 받다 실패해도 이전 목록을 유지) */
  loaded: boolean;
  rows: readonly PurchaseNameRow[];
  loading: boolean;
  /** 받지 못함. 원문은 화면에 내지 않는다. */
  error: boolean;
  /** 당겨서 새로고침·다시 시도. 성공하면 true. */
  refetch: () => Promise<boolean>;
}

export function usePurchaseNames(yearMonth: string, active = true): PurchaseNamesState {
  const { store } = useAuth();
  const scope = useQueryScope();
  const storeId = store?.id;
  const key = useMemo(() => queryKeys.store(scope, storeId ?? '', 'purchases', 'names', yearMonth), [scope, storeId, yearMonth]);
  const query = useQuery({ queryKey: key, queryFn: () => getPurchaseNameRows(storeId!, yearMonth),
    enabled: active && !!storeId, staleTime: STALE_TIME.entry }, queryClient);
  const { refetch: refetchQuery } = query;

  const refetch = useCallback(async () => {
    if (!storeId) return false;
    const result = await refetchQuery();
    return !result.isError;
  }, [storeId, refetchQuery]);

  const loaded = !!storeId && query.data !== undefined;
  return {
    loaded, rows: loaded ? query.data ?? EMPTY : EMPTY,
    loading: !!storeId && query.isPending && !query.isError,
    error: !!storeId && query.isError, refetch,
  };
}
