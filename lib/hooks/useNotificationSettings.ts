/**
 * S21 알림 설정: 내가 받을 알림만 켜고 끈다(질문함 #32, 권한 표 ④ — 모든 역할).
 * 스위치마다 바로 저장하고, 저장 중·저장함·실패(다시 시도)를 그 줄에만 보인다.
 * 저장하면 알림 목록·탭 배지가 다시 읽도록 알림 목록 캐시를 무효화한다.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../contexts/AuthContext';
import { queryClient, queryKeys, useQueryScope } from '../query';
import {
  getNotificationPreferences, NOTIFICATION_PREFERENCE_DEFS, NotificationPreferenceDef, NotificationPreferenceKey,
  NotificationPreferences, setNotificationPreference,
} from '../services/notifications';
import { getErrorMessage } from '../utils/error';

export type PreferenceRowStatus = { status: 'saving' | 'saved' } | { status: 'failed'; enabled: boolean };

export interface NotificationSettingsState {
  defs: readonly NotificationPreferenceDef[];
  preferences: NotificationPreferences | null;
  loading: boolean;
  error: string | null;
  rows: Partial<Record<NotificationPreferenceKey, PreferenceRowStatus>>;
  /** 역할 미리보기 중에는 남의 화면을 보는 것이라 저장하지 않는다. */
  canSave: boolean;
  refetch: () => Promise<unknown>;
  toggle: (key: NotificationPreferenceKey, enabled: boolean) => Promise<void>;
}

export function useNotificationSettings(): NotificationSettingsState {
  const { store, user, canManageStore, devPreviewMode } = useAuth();
  const scope = useQueryScope();
  const storeId = store?.id ?? '';
  const userId = user?.id ?? '';
  const scopeId = `${scope}:${storeId}`;
  const queryKey = useMemo(() => queryKeys.store(scope, storeId, 'notifications', 'preferences'), [scope, storeId]);
  const query = useQuery({
    queryKey, queryFn: () => getNotificationPreferences(storeId, userId),
    enabled: !!storeId && !!userId, staleTime: 0,
  }, queryClient);

  const scopeRef = useRef(scopeId);
  scopeRef.current = scopeId;
  useEffect(() => () => { scopeRef.current = ''; }, []);
  const inFlight = useRef(new Set<string>());
  const [rowState, setRowState] = useState<{ scope: string; rows: NotificationSettingsState['rows'] }>({ scope: scopeId, rows: {} });
  const rows = rowState.scope === scopeId ? rowState.rows : {};
  const setRow = useCallback((forScope: string, key: NotificationPreferenceKey, status: PreferenceRowStatus) => {
    if (scopeRef.current !== forScope) return;
    setRowState(prev => ({ scope: forScope, rows: { ...(prev.scope === forScope ? prev.rows : {}), [key]: status } }));
  }, []);

  const canSave = devPreviewMode === 'self' && !!storeId && !!userId;
  const toggle = useCallback(async (key: NotificationPreferenceKey, enabled: boolean) => {
    const forScope = scopeId;
    const lock = `${forScope}:${key}`;
    if (!canSave || !query.data || inFlight.current.has(lock)) return;
    inFlight.current.add(lock);
    setRow(forScope, key, { status: 'saving' });
    await queryClient.cancelQueries({ queryKey, exact: true });
    queryClient.setQueryData<NotificationPreferences>(queryKey, prev => (prev ? { ...prev, [key]: enabled } : prev));
    try {
      await setNotificationPreference(storeId, userId, key, enabled);
      setRow(forScope, key, { status: 'saved' });
      // 목록·배지는 다음에 화면이 보일 때 다시 읽는다(진행 중 응답은 버린다).
      for (const part of ['list', 'unread'] as const) {
        const key = queryKeys.store(scope, storeId, 'notifications', part);
        await queryClient.cancelQueries({ queryKey: key, exact: true });
        await queryClient.invalidateQueries({ queryKey: key, exact: true });
      }
    } catch {
      setRow(forScope, key, { status: 'failed', enabled });
      // 저장됐는지 알 수 없으니 실제 값을 다시 읽어 스위치에 보인다.
      void queryClient.invalidateQueries({ queryKey, exact: true });
    } finally {
      inFlight.current.delete(lock);
    }
  }, [scopeId, canSave, query.data, queryKey, setRow, storeId, userId, scope]);

  const defs = useMemo(() => NOTIFICATION_PREFERENCE_DEFS.filter(def => !def.managersOnly || canManageStore), [canManageStore]);
  const available = !!storeId && !!userId;
  return {
    defs,
    preferences: available ? query.data ?? null : null,
    loading: available && query.isPending,
    error: available && query.error && !query.data ? getErrorMessage(query.error, '알림 설정을 불러오지 못했어요.') : null,
    rows, canSave, refetch: query.refetch, toggle,
  };
}
